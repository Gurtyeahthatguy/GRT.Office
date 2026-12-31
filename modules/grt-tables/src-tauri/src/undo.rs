//! Undo: every change is written at once and recorded to be played backwards.

use std::collections::{BTreeMap, HashSet};
use std::ffi::CStr;
use std::os::raw::{c_char, c_int, c_void};
use std::ptr;

use rusqlite::config::DbConfig;
use rusqlite::{ffi, Connection, OptionalExtension};

use crate::db::{quote_ident, Database};

/// How many changes can be taken back.
const LIMIT: usize = 100;

/// The column a table copy keeps each row's rowid in.
const ROWID: &str = "__grt_rowid";

/// One change, and what takes it back.
pub struct Step {
    /// The rows it changed, as a changeset that puts them back.
    inverse: Vec<u8>,
    /// The schema as it was, for a change that could alter it.
    schema: Option<Schema>,
    /// The schema as the change left it, to know its own work from another program's.
    after: Objects,
    /// The rows without a key as they were, in the tables where the change touched them.
    keyless: Vec<Keyless>,
    /// SQLite's count of what other programs had written by then.
    seen: i64,
}

/// The rows of a table whose key holds a NULL, which SQLite records nothing about.
struct Keyless {
    table: String,
    columns: Vec<String>,
    /// What tells them from the rows with a key.
    test: String,
    /// Where they are kept, or nothing when there were none.
    copy: Option<String>,
}

/// Every object in the schema, keyed by type and name, with its table and SQL.
type Objects = BTreeMap<(String, String), (String, Option<String>)>;

struct Schema {
    objects: Objects,
    /// Tables the change could drop or alter, copied whole beforehand.
    copies: Vec<Copy>,
}

struct Copy {
    table: String,
    copy: String,
    columns: Vec<String>,
    rowid: bool,
    /// The AUTOINCREMENT counter, which outlives the rows it numbered.
    counter: Option<i64>,
}

/// Records what a change does to the rows of every table, through SQLite's session extension.
struct Recorder {
    session: *mut ffi::sqlite3_session,
    /// Boxed, as SQLite keeps its address.
    skipped: Box<Skipped>,
}

/// The tables left out of a recording, in lower case.
struct Skipped(HashSet<String>);

/// Whether a table's rows are recorded.
unsafe extern "C" fn recorded(skipped: *mut c_void, table: *const c_char) -> c_int {
    // SAFETY: the set belongs to the recorder, and SQLite gives a name ended by a zero.
    let (skipped, table) = unsafe { (&*skipped.cast::<Skipped>(), CStr::from_ptr(table)) };
    c_int::from(!skipped.0.contains(&table.to_string_lossy().to_lowercase()))
}

impl Recorder {
    /// Tables the change drops or alters are left out: they are copied whole, and SQLite cannot describe the rows of one gone or remade by the end.
    fn start(connection: &Connection, skipped: HashSet<String>) -> Result<Self, String> {
        let mut session = ptr::null_mut();
        // SAFETY: the handle belongs to the connection, which outlives the recorder.
        let code = unsafe { ffi::sqlite3session_create(connection.handle(), c"main".as_ptr(), &mut session) };
        if code != ffi::SQLITE_OK {
            return Err(format!("Cannot record the change (SQLite error {code})"));
        }
        let recorder = Recorder { session, skipped: Box::new(Skipped(skipped)) };
        // SAFETY: the set is freed only after the session, in Drop.
        unsafe { ffi::sqlite3session_table_filter(session, Some(recorded), ptr::from_ref(&*recorder.skipped).cast_mut().cast::<c_void>()) };
        // Tables without a primary key are followed by rowid.
        let mut on: c_int = 1;
        let code = unsafe {
            ffi::sqlite3session_object_config(session, ffi::SQLITE_SESSION_OBJCONFIG_ROWID, ptr::addr_of_mut!(on).cast::<c_void>())
        };
        if code != ffi::SQLITE_OK {
            return Err(format!("Cannot record the change (SQLite error {code})"));
        }
        let code = unsafe { ffi::sqlite3session_attach(session, ptr::null()) };
        if code != ffi::SQLITE_OK {
            return Err(format!("Cannot record the change (SQLite error {code})"));
        }
        Ok(recorder)
    }

    /// The recorded changes, turned round.
    fn inverse(self) -> Result<Vec<u8>, String> {
        let mut size: c_int = 0;
        let mut changes: *mut c_void = ptr::null_mut();
        let code = unsafe { ffi::sqlite3session_changeset(self.session, &mut size, &mut changes) };
        let result = if code != ffi::SQLITE_OK {
            Err(format!("Cannot record the change (SQLite error {code})"))
        } else if size == 0 {
            Ok(Vec::new())
        } else {
            let mut turned_size: c_int = 0;
            let mut turned: *mut c_void = ptr::null_mut();
            let code = unsafe { ffi::sqlite3changeset_invert(size, changes, &mut turned_size, &mut turned) };
            let out = if code == ffi::SQLITE_OK {
                // SAFETY: SQLite returned a buffer of exactly this size.
                Ok(unsafe { std::slice::from_raw_parts(turned.cast::<u8>(), turned_size as usize) }.to_vec())
            } else {
                Err(format!("Cannot record the change (SQLite error {code})"))
            };
            unsafe { ffi::sqlite3_free(turned) };
            out
        };
        unsafe { ffi::sqlite3_free(changes) };
        result
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        // SAFETY: created by sqlite3session_create and deleted once, here.
        unsafe { ffi::sqlite3session_delete(self.session) };
    }
}

/// A row that is not as expected is left as it is, and counted.
unsafe extern "C" fn leave_it(left: *mut c_void, _: c_int, _: *mut ffi::sqlite3_changeset_iter) -> c_int {
    // SAFETY: apply passes its own counter, which outlives the call.
    unsafe { *left.cast::<usize>() += 1 };
    ffi::SQLITE_CHANGESET_OMIT
}

/// Plays the changes back, and answers how many rows were no longer as the change left them.
fn apply(connection: &Connection, inverse: &mut [u8]) -> Result<usize, String> {
    let mut left = 0_usize;
    if inverse.is_empty() {
        return Ok(left);
    }
    let size = c_int::try_from(inverse.len()).map_err(|_| "That change is too large to undo".to_string())?;
    let code = unsafe {
        ffi::sqlite3changeset_apply(connection.handle(), size, inverse.as_mut_ptr().cast::<c_void>(), None, Some(leave_it), ptr::addr_of_mut!(left).cast::<c_void>())
    };
    if code == ffi::SQLITE_OK {
        Ok(left)
    } else {
        Err(format!("Cannot undo (SQLite error {code})"))
    }
}

fn objects(connection: &Connection) -> Result<Objects, String> {
    let mut statement = connection
        .prepare("SELECT type, name, tbl_name, sql FROM main.sqlite_schema WHERE name NOT LIKE 'sqlite\\_%' ESCAPE '\\'")
        .map_err(|e| format!("{e}"))?;
    let rows = statement
        .query_map([], |row| Ok(((row.get::<_, String>(0)?, row.get::<_, String>(1)?), (row.get::<_, String>(2)?, row.get::<_, Option<String>>(3)?))))
        .map_err(|e| format!("{e}"))?;
    rows.collect::<Result<Objects, _>>().map_err(|e| format!("{e}"))
}

/// The words of a statement, with strings and comments left out and quoted names unquoted.
pub(crate) fn words(sql: &str) -> Vec<String> {
    let chars: Vec<char> = sql.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        if c == '-' && chars.get(i + 1) == Some(&'-') {
            while i < chars.len() && chars[i] != '\n' {
                i += 1;
            }
        } else if c == '/' && chars.get(i + 1) == Some(&'*') {
            i += 2;
            while i < chars.len() && !(chars[i] == '*' && chars.get(i + 1) == Some(&'/')) {
                i += 1;
            }
            i += 2;
        } else if c == '\'' {
            i += 1;
            while i < chars.len() {
                if chars[i] == '\'' && chars.get(i + 1) == Some(&'\'') {
                    i += 2;
                } else if chars[i] == '\'' {
                    break;
                } else {
                    i += 1;
                }
            }
            i += 1;
            out.push("'".to_string());
        } else if c == '"' || c == '`' || c == '[' {
            let close = if c == '[' { ']' } else { c };
            let mut word = String::new();
            i += 1;
            while i < chars.len() {
                if chars[i] == close && close != ']' && chars.get(i + 1) == Some(&close) {
                    word.push(close);
                    i += 2;
                } else if chars[i] == close {
                    break;
                } else {
                    word.push(chars[i]);
                    i += 1;
                }
            }
            i += 1;
            out.push(word);
        } else if c.is_alphanumeric() || c == '_' {
            let mut word = String::new();
            while i < chars.len() && (chars[i].is_alphanumeric() || chars[i] == '_' || chars[i] == '$') {
                word.push(chars[i]);
                i += 1;
            }
            out.push(word);
        } else {
            if !c.is_whitespace() {
                out.push(c.to_string());
            }
            i += 1;
        }
    }
    out
}

/// The tables a statement names after DROP TABLE or ALTER TABLE, in lower case.
pub fn dropped_or_altered(sql: &str) -> HashSet<String> {
    named_after(sql, &["drop", "alter"])
}

/// The tables a statement names after TABLE and one of these verbs, in lower case.
fn named_after(sql: &str, verbs: &[&str]) -> HashSet<String> {
    let words = words(sql);
    let is = |at: usize, wanted: &str| words.get(at).is_some_and(|w| w.eq_ignore_ascii_case(wanted));
    let mut found = HashSet::new();
    for at in 0..words.len() {
        if !(verbs.iter().any(|verb| is(at, verb)) && is(at + 1, "table")) {
            continue;
        }
        let mut name = at + 2;
        if is(at, "drop") && is(name, "if") && is(name + 1, "exists") {
            name += 2;
        }
        // A schema name comes first when there is a dot after it.
        if words.get(name + 1).is_some_and(|w| w == ".") {
            name += 2;
        }
        if let Some(table) = words.get(name) {
            found.insert(table.to_lowercase());
        }
    }
    found
}

fn copy_table(database: &mut Database, table: &str, sql: &str) -> Result<Copy, String> {
    let copy = format!("grt_undo_{}", database.copies);
    database.copies += 1;
    let connection = &database.connection;

    let mut statement = connection
        .prepare(&format!("SELECT name, hidden FROM main.pragma_table_xinfo({})", quote_literal(table)))
        .map_err(|e| format!("{e}"))?;
    let columns: Vec<String> = statement
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?)))
        .map_err(|e| format!("{e}"))?
        .filter_map(Result::ok)
        .filter(|(_, hidden)| *hidden == 0)
        .map(|(name, _)| name)
        .collect();
    let rowid = !sql.to_uppercase().contains("WITHOUT ROWID");

    let list = columns.iter().map(|c| quote_ident(c)).collect::<Vec<_>>().join(", ");
    let select = if rowid {
        format!("SELECT rowid AS {ROWID}, {list} FROM main.{}", quote_ident(table))
    } else {
        format!("SELECT {list} FROM main.{}", quote_ident(table))
    };
    connection
        .execute_batch(&format!("CREATE TEMP TABLE {copy} AS {select};"))
        .map_err(|e| format!("Cannot keep a copy for undo: {e}"))?;

    // The table of counters is there only once a table has one.
    let counter = connection
        .query_row("SELECT seq FROM main.sqlite_sequence WHERE name = ?1", [table], |row| row.get::<_, i64>(0))
        .optional()
        .unwrap_or(None);

    Ok(Copy { table: table.to_string(), copy, columns, rowid, counter })
}

/// The tables with a foreign key to one of these, whose definitions SQLite rewrites when it renames the table or its key.
fn pointing_at(connection: &Connection, objects: &Objects, targets: &HashSet<String>) -> Result<HashSet<String>, String> {
    let mut found = HashSet::new();
    if targets.is_empty() {
        return Ok(found);
    }
    let mut statement = connection
        .prepare("SELECT \"table\" FROM pragma_foreign_key_list(?1)")
        .map_err(|e| format!("{e}"))?;
    for (_, name) in objects.keys().filter(|(kind, _)| kind == "table") {
        let parents = statement
            .query_map([name], |row| row.get::<_, String>(0))
            .and_then(Iterator::collect::<Result<Vec<_>, _>>)
            .map_err(|e| format!("{e}"))?;
        if parents.iter().any(|parent| targets.contains(&parent.to_lowercase())) {
            found.insert(name.to_lowercase());
        }
    }
    Ok(found)
}

fn quote_literal(text: &str) -> String {
    format!("'{}'", text.replace('\'', "''"))
}

/// Notes the schema, and copies what the statement could drop or alter.
fn snapshot(database: &mut Database, sql: &str) -> Result<Schema, String> {
    let objects = objects(&database.connection)?;
    let mut wanted = dropped_or_altered(sql);
    wanted.extend(pointing_at(&database.connection, &objects, &named_after(sql, &["alter"]))?);
    let tables: Vec<(String, String)> = objects
        .iter()
        .filter(|((kind, name), _)| kind == "table" && wanted.contains(&name.to_lowercase()))
        .map(|((_, name), (_, sql))| (name.clone(), sql.clone().unwrap_or_default()))
        .collect();
    let mut copies = Vec::new();
    for (table, sql) in tables {
        match copy_table(database, &table, &sql) {
            Ok(copy) => copies.push(copy),
            Err(problem) => {
                forget_copies(&database.connection, &copies);
                return Err(problem);
            }
        }
    }
    Ok(Schema { objects, copies })
}

fn forget_copies(connection: &Connection, copies: &[Copy]) {
    for copy in copies {
        let _ = connection.execute_batch(&format!("DROP TABLE IF EXISTS temp.{};", copy.copy));
    }
}

/// Changes whenever another program or tab writes to the file, and never for what this one writes.
fn others(connection: &Connection) -> i64 {
    connection.query_row("PRAGMA main.data_version", [], |row| row.get(0)).unwrap_or(0)
}

/// A table's columns, and those of its key with whether each always holds a value.
type Shape = (Vec<String>, Vec<(String, bool)>);

/// Keeps the rows without a key of every table that can hold one: SQLite lets a key be NULL unless it is a whole number or says NOT NULL.
fn keep_keyless(database: &mut Database, skipped: &HashSet<String>) -> Result<Vec<Keyless>, String> {
    let connection = &database.connection;
    let cannot = |e: rusqlite::Error| format!("Cannot keep a copy for undo: {e}");
    let mut found: BTreeMap<String, Shape> = BTreeMap::new();
    let mut statement = connection
        .prepare(
            "SELECT t.name, x.name, x.pk > 0, x.\"notnull\" OR upper(x.type) = 'INTEGER' FROM pragma_table_list AS t, pragma_table_xinfo(t.name) AS x
             WHERE t.schema = 'main' AND t.type = 'table' AND t.wr = 0 AND t.name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND x.hidden = 0",
        )
        .map_err(cannot)?;
    let rows = statement
        .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?, row.get::<_, bool>(2)?, row.get::<_, bool>(3)?)))
        .map_err(cannot)?;
    for row in rows {
        let (table, column, key, filled) = row.map_err(cannot)?;
        let (columns, keys) = found.entry(table).or_default();
        if key {
            keys.push((quote_ident(&column), filled));
        }
        columns.push(column);
    }
    drop(statement);
    let mut out = Vec::new();
    for (table, (columns, keys)) in found {
        if keys.iter().all(|(_, filled)| *filled) || skipped.contains(&table.to_lowercase()) {
            continue;
        }
        let test = keys.iter().map(|(key, _)| format!("{key} IS NULL")).collect::<Vec<_>>().join(" OR ");
        let mut kept = Keyless { table, columns, test, copy: None };
        if kept.any(connection)? {
            let copy = format!("grt_undo_{}", database.copies);
            database.copies += 1;
            connection
                .execute_batch(&format!("CREATE TEMP TABLE {copy} AS {};", kept.select()))
                .map_err(cannot)?;
            kept.copy = Some(copy);
        }
        out.push(kept);
    }
    Ok(out)
}

impl Keyless {
    fn list(&self) -> String {
        self.columns.iter().map(|c| quote_ident(c)).collect::<Vec<_>>().join(", ")
    }

    fn select(&self) -> String {
        format!("SELECT rowid AS {ROWID}, {} FROM main.{} WHERE {}", self.list(), quote_ident(&self.table), self.test)
    }

    fn any(&self, connection: &Connection) -> Result<bool, String> {
        connection
            .query_row(&format!("SELECT EXISTS ({})", self.select()), [], |row| row.get(0))
            .map_err(|e| format!("Cannot read {}: {e}", self.table))
    }

    /// Whether the rows are other than they were.
    fn changed(&self, connection: &Connection) -> Result<bool, String> {
        let Some(copy) = &self.copy else { return self.any(connection) };
        let (now, was) = (self.select(), format!("SELECT * FROM temp.{copy}"));
        connection
            .query_row(&format!("SELECT EXISTS (SELECT * FROM ({now}) EXCEPT {was}) OR EXISTS ({was} EXCEPT SELECT * FROM ({now}))"), [], |row| row.get(0))
            .map_err(|e| format!("Cannot read {}: {e}", self.table))
    }

    fn put_back(&self, connection: &Connection) -> Result<(), String> {
        let table = quote_ident(&self.table);
        let mut sql = format!("DELETE FROM main.{table} WHERE {};", self.test);
        if let Some(copy) = &self.copy {
            let list = self.list();
            // A number taken meanwhile by a row put back is not taken from it.
            sql.push_str(&format!(
                "INSERT INTO main.{table} (rowid, {list}) SELECT CASE WHEN {ROWID} IN (SELECT rowid FROM main.{table}) THEN NULL ELSE {ROWID} END, {list} FROM temp.{copy};"
            ));
        }
        connection.execute_batch(&sql).map_err(|e| format!("Cannot undo: {e}"))
    }
}

fn forget_keyless(connection: &Connection, keyless: &[Keyless]) {
    for copy in keyless.iter().filter_map(|kept| kept.copy.as_ref()) {
        let _ = connection.execute_batch(&format!("DROP TABLE IF EXISTS temp.{copy};"));
    }
}

fn forget(connection: &Connection, step: &Step) {
    forget_keyless(connection, &step.keyless);
    if let Some(schema) = &step.schema {
        forget_copies(connection, &schema.copies);
    }
}

/// Runs a change as one step that can be undone. `sql` is given when the change may alter the schema.
pub fn step<T>(
    database: &mut Database,
    sql: Option<&str>,
    change: impl FnOnce(&Connection) -> Result<T, String>,
) -> Result<T, String> {
    database.refuse_if_read_only()?;
    let schema = match sql {
        Some(sql) => Some(snapshot(database, sql)?),
        None => None,
    };

    let copied: HashSet<String> = schema.iter().flat_map(|schema| &schema.copies).map(|copy| copy.table.to_lowercase()).collect();
    let keyless = match keep_keyless(database, &copied) {
        Ok(keyless) => keyless,
        Err(problem) => {
            if let Some(schema) = &schema {
                forget_copies(&database.connection, &schema.copies);
            }
            return Err(problem);
        }
    };

    let connection = &database.connection;
    if let Err(e) = connection.execute_batch("SAVEPOINT grt_step;") {
        forget_keyless(connection, &keyless);
        if let Some(schema) = &schema {
            forget_copies(connection, &schema.copies);
        }
        return Err(format!("Cannot start a change: {e}"));
    }

    let mut skipped = sql.map(dropped_or_altered).unwrap_or_default();
    skipped.extend(schema.iter().flat_map(|schema| &schema.copies).map(|copy| copy.table.to_lowercase()));
    skipped.extend(shadows(connection));
    let outcome = Recorder::start(connection, skipped).and_then(|recorder| {
        let value = change(connection)?;
        let inverse = recorder.inverse()?;
        let touched = keyless.iter().map(|kept| kept.changed(connection)).collect::<Result<Vec<_>, _>>()?;
        Ok((value, inverse, touched))
    });

    match outcome {
        Ok((value, inverse, touched)) => {
            if let Err(e) = connection.execute_batch("RELEASE grt_step;") {
                // A commit refused leaves the transaction open, with the file locked and every later change inside it.
                let _ = connection.execute_batch("ROLLBACK;");
                forget_keyless(connection, &keyless);
                if let Some(schema) = &schema {
                    forget_copies(connection, &schema.copies);
                }
                return Err(format!("Cannot finish a change: {e}"));
            }
            let mut touched = touched.into_iter();
            let (keyless, same): (Vec<_>, Vec<_>) = keyless.into_iter().partition(|_| touched.next().unwrap_or(false));
            forget_keyless(connection, &same);
            let after = objects(connection).unwrap_or_default();
            let nothing = inverse.is_empty() && keyless.is_empty()
                && schema.as_ref().is_none_or(|before| before.copies.is_empty() && after == before.objects);
            if nothing {
                return Ok(value);
            }
            let seen = others(connection);
            database.undo.push(Step { inverse, schema, after, keyless, seen });
            if database.undo.len() > LIMIT {
                let oldest = database.undo.remove(0);
                forget(&database.connection, &oldest);
            }
            Ok(value)
        }
        Err(problem) => {
            let _ = connection.execute_batch("ROLLBACK TO grt_step; RELEASE grt_step;");
            forget_keyless(connection, &keyless);
            if let Some(schema) = &schema {
                forget_copies(connection, &schema.copies);
            }
            Err(problem)
        }
    }
}

/// Said when going back would take another program's rows with it.
const ELSEWHERE: &str = "Cannot undo: another program or tab has changed this database since, and its work would be lost";

/// Puts the schema back as it was, and the copied tables with their rows. What another program made or changed since is left alone.
fn restore(connection: &Connection, schema: &Schema, after: &Objects, elsewhere: bool) -> Result<(), String> {
    if elsewhere && !schema.copies.is_empty() {
        return Err(ELSEWHERE.to_string());
    }
    let run = |sql: String| connection.execute_batch(&sql).map_err(|e| format!("Cannot undo: {e}"));
    let copied: HashSet<String> = schema.copies.iter().map(|c| c.table.to_lowercase()).collect();

    // What the change added or rewrote goes, triggers and views before the tables they read.
    let mut gone = copied.clone();
    let now = objects(connection)?;
    for kind in ["trigger", "view", "index", "table"] {
        for ((t, name), found) in &now {
            let sql = &found.1;
            if t != kind || (kind == "table" && copied.contains(&name.to_lowercase())) {
                continue;
            }
            let before = schema.objects.get(&(t.clone(), name.clone()));
            let unchanged = before.is_some_and(|(_, before)| before == sql);
            if !unchanged && after.get(&(t.clone(), name.clone())) != Some(found) {
                continue;
            }
            if !unchanged && kind == "table" && elsewhere {
                return Err(ELSEWHERE.to_string());
            }
            if !unchanged && kind == "table" && before.is_some() {
                return Err(format!("Cannot undo: {name} was changed with no copy of its rows kept"));
            }
            if !unchanged {
                run(format!("DROP {} IF EXISTS main.{};", kind.to_uppercase(), quote_ident(name)))?;
                gone.insert(name.to_lowercase());
            }
        }
    }

    for copy in &schema.copies {
        let Some((_, Some(create))) = schema.objects.get(&("table".to_string(), copy.table.clone())) else {
            continue;
        };
        run(format!("DROP TABLE IF EXISTS main.{};", quote_ident(&copy.table)))?;
        run(format!("{create};"))?;
        let list = copy.columns.iter().map(|c| quote_ident(c)).collect::<Vec<_>>().join(", ");
        if copy.rowid {
            run(format!(
                "INSERT INTO main.{} (rowid, {list}) SELECT {ROWID}, {list} FROM temp.{};",
                quote_ident(&copy.table),
                copy.copy
            ))?;
        } else {
            run(format!("INSERT INTO main.{} ({list}) SELECT {list} FROM temp.{};", quote_ident(&copy.table), copy.copy))?;
        }
        if let Some(counter) = copy.counter {
            let name = quote_literal(&copy.table);
            run(format!(
                "DELETE FROM main.sqlite_sequence WHERE name = {name}; INSERT INTO main.sqlite_sequence (name, seq) VALUES ({name}, {counter});"
            ))?;
        }
    }

    // What the change removed comes back, tables before what is built on them.
    let now = objects(connection)?;
    for kind in ["table", "index", "view", "trigger"] {
        for ((t, name), (_, sql)) in &schema.objects {
            let key = (t.clone(), name.clone());
            if t != kind || now.contains_key(&key) {
                continue;
            }
            // One the change had left, and not taken away just now with its table, was removed by another program.
            if after.contains_key(&key) && !gone.contains(&name.to_lowercase()) && !gone.contains(&schema.objects[&key].0.to_lowercase()) {
                continue;
            }
            if let Some(sql) = sql {
                run(format!("{sql};"))?;
            }
        }
    }
    Ok(())
}

/// Takes back the last change. False when there is nothing to take back.
pub fn undo(database: &mut Database) -> Result<bool, String> {
    database.refuse_if_read_only()?;
    let Some(mut last) = database.undo.pop() else {
        return Ok(false);
    };
    let connection = &database.connection;

    // Rebuilding a table must not cascade into the tables that refer to it.
    let keys: i64 = connection
        .query_row("PRAGMA foreign_keys", [], |row| row.get(0))
        .map_err(|e| format!("{e}"))?;
    if let Err(e) = connection.execute_batch("PRAGMA foreign_keys = OFF; BEGIN;") {
        let _ = connection.execute_batch(&format!("PRAGMA foreign_keys = {keys};"));
        database.undo.push(last);
        return Err(format!("Cannot undo: {e}"));
    }
    // What the triggers did is in the changes too, so they must not do it again; only a text index is written by its triggers alone.
    let _ = connection.set_db_config(DbConfig::SQLITE_DBCONFIG_ENABLE_TRIGGER, !shadows(connection).is_empty());

    let elsewhere = others(connection) != last.seen;
    let result = quiet(connection).and_then(|silenced| {
        if apply(connection, &mut last.inverse)? > 0 && elsewhere {
            return Err("Cannot undo: another program or tab has changed those rows since".to_string());
        }
        for kept in &last.keyless {
            kept.put_back(connection)?;
        }
        for trigger in silenced {
            connection.execute_batch(&format!("{trigger}\n;")).map_err(|e| format!("Cannot undo: {e}"))?;
        }
        match &last.schema {
            Some(schema) => restore(connection, schema, &last.after, elsewhere),
            None => Ok(()),
        }
    });

    let finished = match &result {
        Ok(()) => connection.execute_batch("COMMIT;"),
        Err(_) => connection.execute_batch("ROLLBACK;"),
    };
    // A commit refused leaves the transaction open, where the keys cannot be switched back on.
    if !connection.is_autocommit() {
        let _ = connection.execute_batch("ROLLBACK;");
    }
    let _ = connection.set_db_config(DbConfig::SQLITE_DBCONFIG_ENABLE_TRIGGER, true);
    let _ = connection.execute_batch(&format!("PRAGMA foreign_keys = {keys};"));

    match result.and_then(|()| finished.map_err(|e| format!("Cannot undo: {e}"))) {
        Ok(()) => {
            forget(connection, &last);
            Ok(true)
        }
        Err(problem) => {
            database.undo.push(last);
            Err(problem)
        }
    }
}

/// Takes away, for the length of an undo, the triggers that write no text index, when there is one that needs its own to run.
fn quiet(connection: &Connection) -> Result<Vec<String>, String> {
    let indexes: HashSet<String> = connection
        .prepare("SELECT lower(name) FROM pragma_table_list WHERE schema = 'main' AND type = 'virtual'")
        .and_then(|mut statement| statement.query_map([], |row| row.get(0))?.collect())
        .map_err(|e| format!("Cannot undo: {e}"))?;
    let mut silenced = Vec::new();
    if indexes.is_empty() {
        return Ok(silenced);
    }
    for ((kind, name), (_, sql)) in objects(connection)? {
        let Some(sql) = sql.filter(|_| kind == "trigger") else { continue };
        if words(&sql).iter().any(|word| indexes.contains(&word.to_lowercase())) {
            continue;
        }
        connection.execute_batch(&format!("DROP TRIGGER main.{};", quote_ident(&name))).map_err(|e| format!("Cannot undo: {e}"))?;
        silenced.push(sql);
    }
    Ok(silenced)
}

/// The tables a text index keeps for itself, in lower case: only the index may write them.
fn shadows(connection: &Connection) -> HashSet<String> {
    connection
        .prepare("SELECT lower(name) FROM pragma_table_list WHERE schema = 'main' AND type = 'shadow'")
        .and_then(|mut statement| statement.query_map([], |row| row.get(0))?.collect())
        .unwrap_or_default()
}

/// Forgets every change, as compacting the file renumbers rows.
pub fn clear(database: &mut Database) {
    for step in std::mem::take(&mut database.undo) {
        forget(&database.connection, &step);
    }
}
