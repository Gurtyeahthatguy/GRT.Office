//! The readable archive beside the opaque working file.

use std::collections::HashSet;
use std::ffi::OsString;
use std::fs;
use std::path::Path;

use rusqlite::types::ValueRef;
use rusqlite::Connection;

use crate::db::{has_rowid, list_tables, quote_ident, stable_order, Database};

pub const MANIFEST: &str = "manifest.json";
pub const SCHEMA: &str = "content/schema.sql";
pub const DATA: &str = "content/data.sql";

/// Builds the text parts of an archive from a live database.
pub fn parts_of(connection: &Connection) -> Result<Vec<(String, String)>, String> {
    let tables = list_tables(connection)?;
    // A text index makes the tables it works with by itself, so writing them too would make them twice.
    let made_by_others: HashSet<String> = column(connection, "SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow'")?.into_iter().collect();

    let mut names: Vec<String> = tables
        .iter()
        .filter(|entry| entry["kind"] == "table")
        .filter_map(|entry| entry["name"].as_str().map(str::to_string))
        .filter(|name| !made_by_others.contains(name))
        .collect();
    names.sort();

    let mut views: Vec<String> = tables
        .iter()
        .filter(|entry| entry["kind"] == "view")
        .filter_map(|entry| entry["name"].as_str().map(str::to_string))
        .collect();
    views.sort();

    let mut schema = String::from(
        "-- Schema, written by GRT Tables.\n\
         -- Tables in alphabetical order, so two exports of the same database\n\
         -- produce the same bytes.\n\n",
    );

    for name in names.iter().chain(views.iter()) {
        let sql: Option<String> = connection
            .query_row(
                "SELECT sql FROM sqlite_master WHERE name = ?1",
                [name.as_str()],
                |row| row.get(0),
            )
            .map_err(|e| format!("Cannot read the definition of {name}: {e}"))?;

        if let Some(sql) = sql {
            schema.push_str(&closed(&sql));
            schema.push_str("\n\n");
        }
    }

    // Indexes, after the tables they belong to.
    {
        let mut statement = connection
            .prepare(
                "SELECT sql, tbl_name FROM sqlite_master
                 WHERE type = 'index' AND sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
                 ORDER BY name",
            )
            .map_err(|e| format!("Cannot read the indexes: {e}"))?;
        let rows = statement
            .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
            .map_err(|e| format!("Cannot read the indexes: {e}"))?;
        for row in rows {
            let (sql, table) = row.map_err(|e| format!("Cannot read the indexes: {e}"))?;
            if made_by_others.contains(&table) {
                continue;
            }
            schema.push_str(&closed(&sql));
            schema.push('\n');
        }
    }

    let mut data = String::from(
        "-- Data, written by GRT Tables.\n\
         -- Rows in primary-key order, for the same reason.\n\n",
    );

    for name in &names {
        data.push_str(&format!("-- {name}\n"));
        data.push_str(&rows_of(connection, name)?);
        data.push('\n');
    }

    // The counters after the rows, which would move them.
    // Only when a table read back will make that table of counters again: it outlives the last table that had one.
    let counted = column(connection, "SELECT sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL")?
        .iter()
        .any(|sql| crate::undo::words(sql).iter().any(|word| word.eq_ignore_ascii_case("autoincrement")));
    if counted {
        data.push_str("-- Counters\nDELETE FROM sqlite_sequence;\n");
        for counter in column(connection, "SELECT quote(name) || ', ' || seq FROM sqlite_sequence WHERE seq IS NOT NULL ORDER BY name")? {
            data.push_str(&format!("INSERT INTO sqlite_sequence (name, seq) VALUES ({counter});\n"));
        }
        data.push('\n');
    }

    // The triggers last, so none runs on the rows as they are read back.
    let triggers = column(connection, "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL ORDER BY name")?;
    if !triggers.is_empty() {
        data.push_str("-- Triggers\n");
        for trigger in triggers {
            data.push_str(&closed(&trigger));
            data.push('\n');
        }
    }

    // "version" and "type" are what GRT 0.5 and before read; "kind" and "format_version" are what every .grt has.
    let manifest = serde_json::json!({
        "kind": "tables",
        "format_version": 1,
        "version": 1,
        "type": "tables",
        "tables": names,
        "views": views,
    });

    Ok(vec![
        (
            MANIFEST.to_string(),
            format!("{}\n", serde_json::to_string_pretty(&manifest)
                .map_err(|e| format!("Cannot write the manifest: {e}"))?),
        ),
        (SCHEMA.to_string(), schema),
        (DATA.to_string(), data),
    ])
}

/// A statement closed: on a line of its own when it may end in a comment, which would hide the semicolon.
fn closed(sql: &str) -> String {
    let sql = sql.trim();
    if sql.contains("--") { format!("{sql}\n;") } else { format!("{sql};") }
}

/// The first column of a query, as text.
fn column(connection: &Connection, sql: &str) -> Result<Vec<String>, String> {
    let mut statement = connection.prepare(sql).map_err(|e| format!("Cannot read the schema: {e}"))?;
    let rows = statement.query_map([], |row| row.get(0)).map_err(|e| format!("Cannot read the schema: {e}"))?;
    rows.collect::<Result<_, _>>().map_err(|e| format!("Cannot read the schema: {e}"))
}

/// Every row of one table, as INSERT statements in a stable order.
fn rows_of(connection: &Connection, table: &str) -> Result<String, String> {
    let quoted = quote_ident(table);

    let columns: Vec<String> = {
        let mut statement = connection
            .prepare(&format!("PRAGMA table_info({quoted})"))
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        let rows = statement
            .query_map([], |row| row.get::<_, String>(1))
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        let mut out = Vec::new();
        for row in rows {
            out.push(row.map_err(|e| format!("Cannot read {table}: {e}"))?);
        }
        out
    };

    if columns.is_empty() {
        return Ok(String::new());
    }

    let mut names: Vec<String> = columns.iter().map(|c| quote_ident(c)).collect();
    // A text index finds its rows by number, so the number goes with them.
    let numbered = !column(connection, &format!("SELECT name FROM pragma_table_list WHERE schema = 'main' AND type = 'virtual' AND name = '{}'", table.replace('\'', "''")))?.is_empty()
        && has_rowid(connection, table);
    if numbered {
        names.insert(0, "rowid".to_string());
    }

    // Ordered by rowid, which for a table with an INTEGER PRIMARY KEY is the
    // primary key itself and otherwise is a stable insertion order.
    let sql = format!("SELECT {} FROM {quoted}{}", names.join(", "), stable_order(connection, table)?);
    let mut statement = connection
        .prepare(&sql)
        .map_err(|e| format!("Cannot read {table}: {e}"))?;

    let rows = statement
        .query_map([], |row| {
            let mut values = Vec::new();
            for i in 0..names.len() {
                values.push(literal(row.get_ref(i)?));
            }
            Ok(values.join(", "))
        })
        .map_err(|e| format!("Cannot read {table}: {e}"))?;

    let mut out = String::new();
    for row in rows {
        let values = row.map_err(|e| format!("Cannot read {table}: {e}"))?;
        out.push_str(&format!(
            "INSERT INTO {quoted} ({}) VALUES ({values});\n",
            names.join(", ")
        ));
    }

    Ok(out)
}

/// A value as a SQL literal.
fn literal(value: ValueRef<'_>) -> String {
    match value {
        ValueRef::Null => "NULL".to_string(),
        ValueRef::Integer(n) => n.to_string(),
        // SQL has no word for infinity, and a number too large to hold is read as one.
        ValueRef::Real(n) if n.is_infinite() => if n < 0.0 { "-9e999" } else { "9e999" }.to_string(),
        ValueRef::Real(n) => {
            // `{:?}` on a float round-trips exactly, which `{}` does not.
            let text = format!("{n:?}");
            if text.contains('.') || text.contains('e') {
                text
            } else {
                format!("{text}.0")
            }
        }
        ValueRef::Text(bytes) => match std::str::from_utf8(bytes) {
            // A zero would end the statement where it stands.
            Ok(text) if !text.contains('\0') => format!("'{}'", text.replace('\'', "''")),
            _ => format!("CAST({} AS TEXT)", hex(bytes)),
        },
        ValueRef::Blob(bytes) => hex(bytes),
    }
}

fn hex(bytes: &[u8]) -> String {
    let mut hex = String::with_capacity(bytes.len() * 2 + 3);
    hex.push_str("X'");
    for byte in bytes {
        hex.push_str(&format!("{byte:02X}"));
    }
    hex.push('\'');
    hex
}

/// A database made whole from SQL and then put in place, so a failure leaves a file already there as it was and nothing is added to it.
pub fn rebuild(into: Option<&Path>, schema: &str, data: &str) -> Result<Database, String> {
    let Some(target) = into else {
        let database = Database::create(None)?;
        restore(&database.connection, schema, data)?;
        return Ok(database);
    };
    // A link leads to the file to replace, and stays a link.
    let real = fs::canonicalize(target).unwrap_or_else(|_| target.to_path_buf());
    let beside = |before: &str, after: &str| {
        let mut name = OsString::from(before);
        name.push(real.file_name().unwrap_or_default());
        name.push(after);
        real.with_file_name(name)
    };
    let made = beside(".", &format!(".grt-new-{}", std::process::id()));
    let _ = fs::remove_file(&made);
    let built = Database::create(Some(&made))
        .and_then(|database| restore(&database.connection, schema, data))
        .and_then(|()| {
            // A journal left by the file replaced would be played into the new one.
            for suffix in ["-wal", "-shm", "-journal"] {
                let _ = fs::remove_file(beside("", suffix));
            }
            // The new file is opened to no one the old one was closed to.
            if let Ok(old) = fs::metadata(&real) {
                let _ = fs::set_permissions(&made, old.permissions());
            }
            fs::rename(&made, &real).map_err(|e| format!("Cannot write {}: {e}", target.display()))
        });
    if let Err(problem) = built {
        let _ = fs::remove_file(&made);
        return Err(problem);
    }
    Database::create(Some(target))
}

/// Rebuilds a database from the text parts of an archive.
pub fn restore(connection: &Connection, schema: &str, data: &str) -> Result<(), String> {
    // One transaction, as a commit for every row takes minutes on a disk.
    connection
        .execute_batch("PRAGMA foreign_keys = OFF; BEGIN;")
        .map_err(|e| format!("Cannot prepare the import: {e}"))?;

    let applied = connection
        .execute_batch(schema)
        .map_err(|e| format!("The schema in that archive could not be applied: {e}"))
        .and_then(|()| {
            connection
                .execute_batch(data)
                .map_err(|e| format!("The data in that archive could not be applied: {e}"))
        })
        .and_then(|()| connection.execute_batch("COMMIT;").map_err(|e| format!("Cannot finish the import: {e}")));
    if applied.is_err() && !connection.is_autocommit() {
        let _ = connection.execute_batch("ROLLBACK;");
    }
    applied?;

    connection
        .execute_batch("PRAGMA foreign_keys = ON;")
        .map_err(|e| format!("Cannot finish the import: {e}"))?;

    Ok(())
}
