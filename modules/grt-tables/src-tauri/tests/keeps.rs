//! What a database must keep through undo, a failed commit, another program's hands, and the ways out of the program.

use std::fs;
use std::path::PathBuf;

use grt_tables_lib::db::{self, is_unbounded_write, is_write, select_page, Database};
use grt_tables_lib::{export, undo};

fn memory() -> Database {
    Database::create(None).expect("a database in memory")
}

fn made(sql: &str) -> Database {
    let database = memory();
    database.connection.execute_batch(sql).expect("the schema");
    database
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("grt-tables-{name}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// Runs a statement as the SQL editor does.
fn typed(database: &mut Database, sql: &str) -> Result<serde_json::Value, String> {
    db::as_user(database, sql, |database| {
        if is_write(sql) {
            undo::step(database, Some(sql), |connection| db::run(connection, sql, &[]))
        } else {
            db::run(&database.connection, sql, &[])
        }
    })
}

/// Everything a query finds, a line for each row.
fn all(database: &Database, sql: &str) -> Vec<String> {
    let mut statement = database.connection.prepare(sql).unwrap();
    let width = statement.column_count();
    let rows = statement
        .query_map([], |row| {
            Ok((0..width).map(|i| format!("{:?}", row.get::<_, rusqlite::types::Value>(i).unwrap())).collect::<Vec<_>>().join(" "))
        })
        .unwrap();
    rows.map(Result::unwrap).collect()
}

/// The archive of a database read back into a new one.
fn round_trip(database: &Database) -> Database {
    let parts = export::parts_of(&database.connection).unwrap();
    let part = |wanted: &str| parts.iter().find(|(name, _)| name == wanted).unwrap().1.clone();
    let back = memory();
    export::restore(&back.connection, &part(export::SCHEMA), &part(export::DATA)).unwrap();
    back
}

const FAMILY: &str = "CREATE TABLE parent (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE child (id INTEGER PRIMARY KEY, parent_id INTEGER REFERENCES parent(id));
    INSERT INTO parent VALUES (1, 'Ada'), (2, 'Bea'); INSERT INTO child VALUES (10, 1), (11, 2);";

// Undo.

#[test]
fn undoing_a_renamed_table_keeps_the_rows_of_the_tables_pointing_at_it() {
    let mut database = made(FAMILY);
    let before = all(&database, "SELECT * FROM sqlite_schema ORDER BY name");
    typed(&mut database, "ALTER TABLE parent RENAME TO people").unwrap();
    assert!(undo::undo(&mut database).unwrap());
    assert_eq!(all(&database, "SELECT * FROM child").len(), 2);
    assert_eq!(all(&database, "SELECT * FROM parent").len(), 2);
    let strip = |rows: Vec<String>| rows.len();
    assert_eq!(strip(all(&database, "SELECT * FROM sqlite_schema ORDER BY name")), before.len());
    assert_eq!(all(&database, "SELECT \"table\", \"to\" FROM pragma_foreign_key_list('child')"), vec!["Text(\"parent\") Text(\"id\")"]);
}

#[test]
fn undoing_a_renamed_column_keeps_the_rows_of_the_tables_pointing_at_it() {
    let mut database = made(FAMILY);
    typed(&mut database, "ALTER TABLE parent RENAME COLUMN id TO number").unwrap();
    assert!(undo::undo(&mut database).unwrap());
    assert_eq!(all(&database, "SELECT * FROM child"), vec!["Integer(10) Integer(1)", "Integer(11) Integer(2)"]);
}

#[test]
fn undo_does_not_run_the_triggers_of_the_rows_it_puts_back() {
    let mut database = made("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); CREATE TABLE log (what TEXT);
        CREATE TRIGGER added AFTER INSERT ON t BEGIN INSERT INTO log VALUES ('added ' || new.id); END;
        INSERT INTO t VALUES (1, 'one');");
    let before = all(&database, "SELECT * FROM log");
    typed(&mut database, "DELETE FROM t WHERE id = 1").unwrap();
    undo::undo(&mut database).unwrap();
    assert_eq!(all(&database, "SELECT * FROM t").len(), 1);
    assert_eq!(all(&database, "SELECT * FROM log"), before);
}

#[test]
fn undo_puts_a_counter_back_so_no_number_is_given_twice() {
    let mut database = made("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT);
        INSERT INTO t (v) VALUES ('a'), ('b'), ('c'); DELETE FROM t WHERE id = 3;");
    typed(&mut database, "DROP TABLE t").unwrap();
    undo::undo(&mut database).unwrap();
    assert_eq!(all(&database, "SELECT * FROM sqlite_sequence"), vec!["Text(\"t\") Integer(3)"]);
}

#[test]
fn a_change_that_changed_nothing_is_not_a_step_to_undo() {
    let mut database = made(FAMILY);
    typed(&mut database, "UPDATE parent SET name = 'Eva' WHERE id = 1").unwrap();
    typed(&mut database, "CREATE TABLE IF NOT EXISTS parent (id INTEGER PRIMARY KEY)").unwrap();
    typed(&mut database, "DELETE FROM parent WHERE id = 99").unwrap();
    assert!(undo::undo(&mut database).unwrap());
    assert_eq!(all(&database, "SELECT name FROM parent WHERE id = 1"), vec!["Text(\"Ada\")"]);
}

// A commit that fails.

#[test]
fn a_change_refused_as_it_is_committed_is_taken_back_and_the_next_one_is_written() {
    let dir = scratch("deferred");
    let path = dir.join("d.sqlite");
    let mut database = Database::create(Some(&path)).unwrap();
    database.connection.execute_batch("CREATE TABLE p (id INTEGER PRIMARY KEY);
        CREATE TABLE c (id INTEGER PRIMARY KEY, p INTEGER REFERENCES p(id) DEFERRABLE INITIALLY DEFERRED);").unwrap();
    assert!(typed(&mut database, "INSERT INTO c VALUES (1, 99)").is_err());
    assert!(database.connection.is_autocommit(), "a transaction is left open");
    typed(&mut database, "INSERT INTO p VALUES (5)").unwrap();
    drop(database);
    let after = Database::open(&path).unwrap();
    assert_eq!(all(&after, "SELECT * FROM p"), vec!["Integer(5)"]);
    assert!(all(&after, "SELECT * FROM c").is_empty());
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_file_another_program_is_reading_is_not_left_locked_and_later_changes_are_written() {
    let dir = scratch("busy");
    let path = dir.join("b.sqlite");
    let mut database = Database::create(Some(&path)).unwrap();
    database.connection.execute_batch(FAMILY).unwrap();
    database.connection.busy_timeout(std::time::Duration::from_millis(20)).unwrap();
    typed(&mut database, "UPDATE parent SET name = 'Eva' WHERE id = 1").unwrap();

    let other = rusqlite::Connection::open(&path).unwrap();
    other.execute_batch("BEGIN; SELECT * FROM parent;").unwrap();
    assert!(typed(&mut database, "INSERT INTO parent VALUES (3, 'Cleo')").is_err());
    assert!(undo::undo(&mut database).is_err());
    other.execute_batch("COMMIT;").unwrap();

    assert!(database.connection.is_autocommit(), "a transaction is left open");
    assert_eq!(all(&database, "PRAGMA foreign_keys"), vec!["Integer(1)"]);
    typed(&mut database, "INSERT INTO parent VALUES (4, 'Dora')").unwrap();
    assert_eq!(other.query_row("SELECT count(*) FROM parent", [], |row| row.get::<_, i64>(0)).unwrap(), 3);
    assert!(undo::undo(&mut database).unwrap());
    assert!(undo::undo(&mut database).unwrap());
    assert_eq!(all(&database, "SELECT name FROM parent"), vec!["Text(\"Ada\")", "Text(\"Bea\")"]);
    drop(database);
    fs::remove_dir_all(&dir).unwrap();
}

// What writes.

#[test]
fn a_delete_after_with_is_a_change_refused_when_read_only_and_undone() {
    let sql = "WITH old AS (SELECT 1 AS id) DELETE FROM parent WHERE id IN (SELECT id FROM old)";
    let mut database = made(FAMILY);
    database.connection.execute_batch("DELETE FROM child").unwrap();
    database.read_only = true;
    assert!(typed(&mut database, sql).is_err());
    assert_eq!(all(&database, "SELECT * FROM parent").len(), 2);
    database.read_only = false;
    typed(&mut database, sql).unwrap();
    assert_eq!(all(&database, "SELECT * FROM parent").len(), 1);
    assert!(undo::undo(&mut database).unwrap());
    assert_eq!(all(&database, "SELECT * FROM parent").len(), 2);
}

#[test]
fn a_query_that_starts_with_a_comment_or_values_reads() {
    let mut database = made(FAMILY);
    database.read_only = true;
    for sql in ["-- every parent\nSELECT * FROM parent", "/* all */ SELECT * FROM parent", "VALUES (1), (2)", "WITH x AS (SELECT replace('a', 'a', 'b') AS v) SELECT * FROM x, parent"] {
        assert_eq!(typed(&mut database, sql).unwrap()["rows"].as_array().unwrap().len(), 2, "{sql}");
    }
}

#[test]
fn a_where_on_its_own_line_is_a_where_and_a_comment_hides_nothing() {
    assert!(!is_unbounded_write("DELETE FROM t\nWHERE id = 1"));
    assert!(!is_unbounded_write("UPDATE t SET a = 1 WHERE(id = 1)"));
    assert!(is_unbounded_write("-- tidy\nDELETE FROM t"));
    assert!(is_unbounded_write("UPDATE t SET a = 'x WHERE y'"));
    assert!(is_unbounded_write("DROP\tTABLE t"));
}

#[test]
fn a_statement_that_changes_no_row_does_not_count_the_rows_of_the_last_one() {
    let mut database = made(FAMILY);
    typed(&mut database, "UPDATE parent SET name = 'x'").unwrap();
    assert_eq!(typed(&mut database, "CREATE TABLE more (a)").unwrap()["changed"], 0);
}

// Tables without a rowid, views, and what a page shows.

#[test]
fn a_table_without_a_rowid_and_a_view_are_shown_and_exported() {
    let database = made("CREATE TABLE codes (code TEXT PRIMARY KEY, name TEXT) WITHOUT ROWID;
        INSERT INTO codes VALUES ('b', 'two'), ('a', 'one'); CREATE VIEW short AS SELECT name FROM codes;");
    let page = |table: &str| select_page(&database.connection, table, 10, 0, None, false, None, None).unwrap();
    assert_eq!(page("codes")["rows"][0].as_array().unwrap()[1..], [serde_json::json!("a"), serde_json::json!("one")]);
    assert_eq!(page("short")["columns"].as_array().unwrap().len(), 2);
    assert_eq!(page("short")["total"], 2);
    assert_eq!(db::all_rows(&database.connection, "codes").unwrap()["rows"].as_array().unwrap().len(), 2);
    assert_eq!(all(&round_trip(&database), "SELECT * FROM codes"), all(&database, "SELECT * FROM codes"));
}

#[test]
fn a_filter_looks_for_a_percent_sign_and_an_underscore_as_they_are() {
    let database = made("CREATE TABLE t (v TEXT); INSERT INTO t VALUES ('50%'), ('500'), ('a_b'), ('axb');");
    let found = |text: &str| select_page(&database.connection, "t", 10, 0, None, false, Some("v"), Some(text)).unwrap()["total"].clone();
    assert_eq!(found("50%"), 1);
    assert_eq!(found("a_b"), 1);
    assert_eq!(found("\\"), 0);
}

#[test]
fn whole_numbers_past_what_a_window_counts_exactly_go_as_digits() {
    let database = made("CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER); INSERT INTO t VALUES (9007199254740993, 9223372036854775807), (1, -5);");
    let page = select_page(&database.connection, "t", 10, 0, None, false, None, None).unwrap();
    assert_eq!(page["rows"][1], serde_json::json!(["9007199254740993", "9007199254740993", "9223372036854775807"]));
    assert_eq!(page["rows"][0], serde_json::json!([1, 1, -5]));
    // Digits go back into the column as a whole number.
    let values = std::collections::HashMap::from([("n".to_string(), serde_json::json!("9007199254740995"))]);
    db::update_row(&database.connection, "t", 9_007_199_254_740_993, &values).unwrap();
    assert_eq!(all(&database, "SELECT n FROM t WHERE id > 1"), vec!["Integer(9007199254740995)"]);
}

// The archive.

#[test]
fn an_archive_keeps_every_kind_of_value() {
    let database = made("CREATE TABLE t (id INTEGER PRIMARY KEY, v);
        INSERT INTO t VALUES (1, 9e999), (2, -9e999), (3, 'a' || char(0) || 'b'), (4, CAST(X'C3' AS TEXT)), (5, 9223372036854775807), (6, 0.1), (7, X'00FF'), (8, NULL), (9, 5.0), (10, -9223372036854775807 - 1), (11, 1e300);");
    let query = "SELECT id, typeof(v), hex(v) FROM t";
    assert_eq!(all(&round_trip(&database), query), all(&database, query));
}

#[test]
fn an_archive_keeps_triggers_counters_and_does_not_run_the_triggers_as_it_is_read() {
    let database = made("CREATE TABLE t (id INTEGER PRIMARY KEY AUTOINCREMENT, v TEXT); CREATE TABLE log (what TEXT);
        INSERT INTO t (v) VALUES ('a'), ('b'), ('c'); DELETE FROM t WHERE id = 3;
        CREATE TRIGGER added AFTER INSERT ON t BEGIN INSERT INTO log VALUES ('added'); END;");
    let back = round_trip(&database);
    assert!(all(&back, "SELECT * FROM log").is_empty());
    assert_eq!(all(&back, "SELECT name FROM sqlite_schema WHERE type = 'trigger'"), vec!["Text(\"added\")"]);
    assert_eq!(all(&back, "SELECT * FROM sqlite_sequence"), vec!["Text(\"t\") Integer(3)"]);
}

#[test]
fn an_archive_of_a_database_with_a_text_index_is_read_back() {
    let database = made("CREATE VIRTUAL TABLE pages USING fts5(title); INSERT INTO pages VALUES ('one page'), ('another');");
    assert_eq!(all(&round_trip(&database), "SELECT title FROM pages WHERE pages MATCH 'page'"), vec!["Text(\"one page\")"]);
}

// Files beside the database.

#[test]
fn a_journal_another_program_is_using_is_left_alone() {
    let dir = scratch("journal");
    let path = dir.join("shared.sqlite");
    drop({
        let database = Database::create(Some(&path)).unwrap();
        database.connection.execute_batch("CREATE TABLE t (v)").unwrap();
        database
    });
    let journal = dir.join("shared.sqlite-journal");
    let database = Database::open(&path).unwrap();
    let other = rusqlite::Connection::open(&path).unwrap();
    other.execute_batch("BEGIN IMMEDIATE; INSERT INTO t VALUES (1);").unwrap();
    assert!(journal.exists());
    drop(database);
    assert!(db::remove_side_files(&path).is_empty());
    assert!(journal.exists(), "the other program can no longer take its change back");
    other.execute_batch("ROLLBACK").unwrap();

    other.execute_batch("PRAGMA journal_mode = WAL; INSERT INTO t VALUES (2);").unwrap();
    db::remove_side_files(&path);
    assert!(dir.join("shared.sqlite-wal").exists());
    drop(other);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_database_made_over_another_replaces_it_and_a_failure_leaves_the_old_one() {
    let dir = scratch("over");
    let path = dir.join("old.sqlite");
    drop({
        let database = Database::create(Some(&path)).unwrap();
        database.connection.execute_batch("CREATE TABLE t (v); INSERT INTO t VALUES ('old');").unwrap();
        database
    });
    assert!(export::rebuild(Some(&path), "CREATE TABLE fresh (v);", "INSERT INTO nowhere VALUES (1);").is_err());
    assert_eq!(all(&Database::open(&path).unwrap(), "SELECT * FROM t"), vec!["Text(\"old\")"]);
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);

    let database = export::rebuild(Some(&path), "CREATE TABLE t (v);", "INSERT INTO t VALUES ('new');").unwrap();
    assert_eq!(all(&database, "SELECT * FROM t"), vec!["Text(\"new\")"]);
    drop(database);
    assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn undo_puts_back_a_row_and_its_place_in_a_text_index_kept_by_triggers() {
    let mut database = made("CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT); CREATE VIRTUAL TABLE f USING fts5(v, content='t', content_rowid='id');
        CREATE TRIGGER a AFTER INSERT ON t BEGIN INSERT INTO f(rowid, v) VALUES (new.id, new.v); END;
        CREATE TRIGGER d AFTER DELETE ON t BEGIN INSERT INTO f(f, rowid, v) VALUES ('delete', old.id, old.v); END;
        INSERT INTO t VALUES (1, 'one'), (2, 'two');");
    typed(&mut database, "DELETE FROM t WHERE id = 1").unwrap();
    assert!(all(&database, "SELECT rowid FROM f WHERE f MATCH 'one'").is_empty());
    undo::undo(&mut database).unwrap();
    assert_eq!(all(&database, "SELECT rowid FROM f WHERE f MATCH 'one'"), vec!["Integer(1)"]);
    typed(&mut database, "INSERT INTO t VALUES (3, 'three')").unwrap();
    undo::undo(&mut database).unwrap();
    assert!(all(&database, "SELECT rowid FROM f WHERE f MATCH 'three'").is_empty());
    assert_eq!(all(&database, "PRAGMA integrity_check"), vec!["Text(\"ok\")"]);
}

#[test]
fn an_archive_from_elsewhere_writes_no_other_file() {
    let dir = scratch("archive");
    let outside = dir.join("out.sqlite");
    let database = memory();
    for sql in [format!("ATTACH DATABASE '{}' AS o;", outside.display()), format!("VACUUM INTO '{}';", outside.display()), format!("COMMIT; VACUUM INTO '{}'; BEGIN;", outside.display())] {
        assert!(export::restore(&database.connection, &sql, "").is_err(), "{sql} ran");
        assert!(!outside.exists());
    }
    fs::remove_dir_all(&dir).unwrap();
}
