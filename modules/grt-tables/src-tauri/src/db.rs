//! The database itself.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use rusqlite::config::DbConfig;
use rusqlite::hooks::{AuthAction, AuthContext, Authorization};
use rusqlite::types::{Value, ValueRef};
use rusqlite::{Connection, OpenFlags};

/// The longest a statement typed by the user may run.
pub const MAX_QUERY: Duration = Duration::from_secs(20);

/// Pragmas the user may run, because they only read; those with a table name are allowed one.
const READING_PRAGMAS: &[&str] = &[
    "table_info", "table_xinfo", "index_list", "index_info", "index_xinfo", "foreign_key_list",
    "foreign_key_check", "integrity_check", "quick_check", "user_version", "application_id",
    "page_count", "page_size", "freelist_count", "encoding", "schema_version", "data_version",
    "collation_list", "database_list", "function_list", "pragma_list", "foreign_keys",
    "table_list",
];
const NAMED_PRAGMAS: &[&str] = &[
    "table_info", "table_xinfo", "index_list", "index_info", "index_xinfo", "foreign_key_list",
    "foreign_key_check", "integrity_check", "quick_check", "table_list",
];

pub struct Database {
    pub connection: Connection,
    pub path: Option<PathBuf>,
    pub read_only: bool,
    /// The changes that can be taken back, newest last.
    pub undo: Vec<crate::undo::Step>,
    /// How many table copies undo has made, to name the next one.
    pub copies: u64,
    /// Set while a statement the user wrote is prepared and run.
    pub from_user: Arc<AtomicBool>,
}

impl Database {
    /// A new database, writable from the start because this program made it.
    pub fn create(path: Option<&Path>) -> Result<Self, String> {
        let mut connection = match path {
            Some(path) => Connection::open(path)
                .map_err(|e| format!("Cannot create {}: {e}", path.display()))?,
            // Ephemeral mode gets a database that never touches the disk.
            None => Connection::open_in_memory()
                .map_err(|e| format!("Cannot create a database in memory: {e}"))?,
        };

        let from_user = prepare(&mut connection)?;

        Ok(Database {
            connection,
            path: path.map(Path::to_path_buf),
            read_only: false,
            undo: Vec::new(),
            copies: 0,
            from_user,
        })
    }

    /// An existing database.
    pub fn open(path: &Path) -> Result<Self, String> {
        let mut connection = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_URI,
        )
        .map_err(|e| format!("Cannot open {}: {e}", path.display()))?;

        let from_user = prepare(&mut connection)?;

        Ok(Database {
            connection,
            path: Some(path.to_path_buf()),
            read_only: true,
            undo: Vec::new(),
            copies: 0,
            from_user,
        })
    }

    pub fn refuse_if_read_only(&self) -> Result<(), String> {
        if self.read_only {
            return Err("This database is open for reading only. Unlock it first.".to_string());
        }
        Ok(())
    }
}

/// Settings applied to every connection, and the guard on what a database from elsewhere may do.
fn prepare(connection: &mut Connection) -> Result<Arc<AtomicBool>, String> {
    // Foreign keys are off by default in SQLite, which makes every foreign
    // key in the schema decorative until this runs.
    connection
        .execute_batch(
            "PRAGMA foreign_keys = ON;
             PRAGMA journal_mode = DELETE;
             PRAGMA secure_delete = ON;
             PRAGMA temp_store = MEMORY;
             PRAGMA trusted_schema = OFF;
             PRAGMA cell_size_check = ON;
             PRAGMA mmap_size = 0;",
        )
        .map_err(|e| format!("Cannot prepare the database: {e}"))?;
    connection
        .set_db_config(DbConfig::SQLITE_DBCONFIG_DEFENSIVE, true)
        .map_err(|e| format!("Cannot prepare the database: {e}"))?;

    let from_user = Arc::new(AtomicBool::new(false));
    let user = Arc::clone(&from_user);
    connection.authorizer(Some(move |context: AuthContext<'_>| match context.action {
        // VACUUM attaches a nameless scratch database; any file with a name is refused.
        AuthAction::Attach { filename } if !filename.is_empty() => Authorization::Deny,
        AuthAction::Function { function_name } if function_name.eq_ignore_ascii_case("load_extension")
            || function_name.eq_ignore_ascii_case("fts3_tokenizer") => Authorization::Deny,
        AuthAction::Pragma { pragma_name, pragma_value } if user.load(Ordering::SeqCst) => {
            let name = pragma_name.to_ascii_lowercase();
            let reads = READING_PRAGMAS.contains(&name.as_str());
            if reads && (pragma_value.is_none() || NAMED_PRAGMAS.contains(&name.as_str())) {
                Authorization::Allow
            } else {
                Authorization::Deny
            }
        }
        _ => Authorization::Allow,
    }))
    // Without the guard the file is not opened at all.
    .map_err(|e| format!("Cannot guard the database: {e}"))?;
    Ok(from_user)
}

/// Whether a statement would write the database to another file.
pub fn writes_elsewhere(sql: &str) -> bool {
    let mut plain = String::new();
    let mut rest = sql;
    while !rest.is_empty() {
        if let Some(after) = rest.strip_prefix("--") {
            rest = after.split_once('\n').map_or("", |(_, tail)| tail);
        } else if let Some(after) = rest.strip_prefix("/*") {
            rest = after.split_once("*/").map_or("", |(_, tail)| tail);
        } else {
            let c = rest.chars().next().expect("not empty");
            plain.push(c);
            rest = &rest[c.len_utf8()..];
        }
    }
    plain.split(';').any(|statement| {
        let words: Vec<String> = statement
            .split(|c: char| !c.is_alphanumeric() && c != '_')
            .filter(|word| !word.is_empty())
            .map(str::to_ascii_uppercase)
            .collect();
        // VACUUM INTO, or VACUUM with a schema name before INTO.
        words.iter().enumerate().any(|(at, word)| {
            word == "VACUUM" && (words.get(at + 1).map(String::as_str) == Some("INTO") || words.get(at + 2).map(String::as_str) == Some("INTO"))
        })
    })
}

/// Runs what the user wrote under the guard: refused pragmas and attachments, and a time limit.
pub fn as_user<T>(
    database: &mut Database,
    sql: &str,
    work: impl FnOnce(&mut Database) -> Result<T, String>,
) -> Result<T, String> {
    if writes_elsewhere(sql) {
        return Err("VACUUM INTO writes the database to another file, which GRT Tables does not do".to_string());
    }
    let deadline = Instant::now() + MAX_QUERY;
    database.connection.progress_handler(1000, Some(move || Instant::now() > deadline))
        .map_err(|e| format!("Cannot set the time limit: {e}"))?;
    database.from_user.store(true, Ordering::SeqCst);
    let out = work(database);
    let _ = database.connection.progress_handler(0, None::<fn() -> bool>);
    database.from_user.store(false, Ordering::SeqCst);
    out.map_err(|e| {
        if e.contains("interrupted") {
            format!("The query ran past {} seconds and was stopped", MAX_QUERY.as_secs())
        } else if e.contains("not authorized") {
            "GRT Tables does not run this: it attaches other files, loads code, or changes how the database works".to_string()
        } else {
            e
        }
    })
}

// Identifiers.

/// The only place a name is put into SQL text.
pub fn quote_ident(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

/// Refuses a name that could not possibly be a real one.
pub fn check_ident(name: &str) -> Result<(), String> {
    if name.is_empty() {
        return Err("A name cannot be empty".to_string());
    }
    if name.len() > 128 {
        return Err("That name is too long".to_string());
    }
    if name.contains('\0') || name.contains('\n') || name.contains('\r') {
        return Err("That name contains characters a name cannot have".to_string());
    }
    Ok(())
}

// Reading.

/// The tables in the database, alphabetically.
pub fn list_tables(connection: &Connection) -> Result<Vec<serde_json::Value>, String> {
    let mut statement = connection
        .prepare(
            "SELECT name, type FROM sqlite_master
             WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
             ORDER BY name",
        )
        .map_err(|e| format!("Cannot read the schema: {e}"))?;

    let rows = statement
        .query_map([], |row| {
            Ok(serde_json::json!({
                "name": row.get::<_, String>(0)?,
                "kind": row.get::<_, String>(1)?,
            }))
        })
        .map_err(|e| format!("Cannot read the schema: {e}"))?;

    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Cannot read the schema: {e}"))?);
    }
    Ok(out)
}

/// Columns, foreign keys and indexes for one table.
pub fn describe_table(connection: &Connection, table: &str) -> Result<serde_json::Value, String> {
    check_ident(table)?;
    let quoted = quote_ident(table);

    let mut columns = Vec::new();
    {
        let mut statement = connection
            .prepare(&format!("PRAGMA table_info({quoted})"))
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        let rows = statement
            .query_map([], |row| {
                Ok(serde_json::json!({
                    "name": row.get::<_, String>(1)?,
                    "type": row.get::<_, String>(2)?,
                    "notNull": row.get::<_, i64>(3)? != 0,
                    "default": row.get::<_, Option<String>>(4)?,
                    "primaryKey": row.get::<_, i64>(5)? != 0,
                }))
            })
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        for row in rows {
            columns.push(row.map_err(|e| format!("Cannot read {table}: {e}"))?);
        }
    }

    let mut foreign_keys = Vec::new();
    {
        let mut statement = connection
            .prepare(&format!("PRAGMA foreign_key_list({quoted})"))
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        let rows = statement
            .query_map([], |row| {
                Ok(serde_json::json!({
                    "column": row.get::<_, String>(3)?,
                    "table": row.get::<_, String>(2)?,
                    "toColumn": row.get::<_, Option<String>>(4)?,
                    "onUpdate": row.get::<_, String>(5)?,
                    "onDelete": row.get::<_, String>(6)?,
                }))
            })
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        for row in rows {
            foreign_keys.push(row.map_err(|e| format!("Cannot read {table}: {e}"))?);
        }
    }

    let mut indexes = Vec::new();
    {
        let mut statement = connection
            .prepare(&format!("PRAGMA index_list({quoted})"))
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        let rows = statement
            .query_map([], |row| {
                Ok(serde_json::json!({
                    "name": row.get::<_, String>(1)?,
                    "unique": row.get::<_, i64>(2)? != 0,
                    "origin": row.get::<_, String>(3)?,
                }))
            })
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        for row in rows {
            indexes.push(row.map_err(|e| format!("Cannot read {table}: {e}"))?);
        }
    }
    for index in indexes.iter_mut() {
        let name = index["name"].as_str().unwrap_or_default().to_string();
        let mut statement = connection
            .prepare("SELECT name FROM pragma_index_info(?1) ORDER BY seqno")
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        let names = statement
            .query_map([name.as_str()], |row| row.get::<_, Option<String>>(0))
            .map_err(|e| format!("Cannot read {table}: {e}"))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| format!("Cannot read {table}: {e}"))?;
        index["columns"] = serde_json::json!(names);
    }

    let sql: Option<String> = connection
        .query_row(
            "SELECT sql FROM sqlite_master WHERE name = ?1",
            [table],
            |row| row.get(0),
        )
        .ok();

    Ok(serde_json::json!({
        "name": table,
        "columns": columns,
        "foreignKeys": foreign_keys,
        "indexes": indexes,
        "sql": sql,
    }))
}

fn column_names(connection: &Connection, table: &str) -> Result<Vec<String>, String> {
    let mut statement = connection
        .prepare("SELECT name FROM pragma_table_info(?1)")
        .map_err(|e| format!("Cannot read {table}: {e}"))?;
    let names = statement
        .query_map([table], |row| row.get::<_, String>(0))
        .map_err(|e| format!("Cannot read {table}: {e}"))?;
    names.collect::<Result<_, _>>().map_err(|e| format!("Cannot read {table}: {e}"))
}

/// Whether the rows of a table have a rowid, which a view and a WITHOUT ROWID table do not.
pub fn has_rowid(connection: &Connection, table: &str) -> bool {
    connection.prepare(&format!("SELECT rowid FROM {} LIMIT 0", quote_ident(table))).is_ok()
}

/// The order a table's rows are written out in: by rowid, or by primary key where there is none.
pub fn stable_order(connection: &Connection, table: &str) -> Result<String, String> {
    if has_rowid(connection, table) {
        return Ok(" ORDER BY rowid".to_string());
    }
    let cannot = |e: rusqlite::Error| format!("Cannot read {table}: {e}");
    let mut statement = connection
        .prepare("SELECT name FROM pragma_table_info(?1) WHERE pk > 0 ORDER BY pk")
        .map_err(cannot)?;
    let keys = statement
        .query_map([table], |row| row.get::<_, String>(0))
        .and_then(Iterator::collect::<Result<Vec<_>, _>>)
        .map_err(cannot)?;
    if keys.is_empty() {
        return Ok(String::new());
    }
    Ok(format!(" ORDER BY {}", keys.iter().map(|key| quote_ident(key)).collect::<Vec<_>>().join(", ")))
}

/// One page of a table.
#[allow(clippy::too_many_arguments)] // Each is one part of the page asked for; a struct would only name them twice.
pub fn select_page(
    connection: &Connection,
    table: &str,
    limit: i64,
    offset: i64,
    order_by: Option<&str>,
    descending: bool,
    filter_column: Option<&str>,
    filter_value: Option<&str>,
) -> Result<serde_json::Value, String> {
    check_ident(table)?;
    let quoted = quote_ident(table);

    let mut where_clause = String::new();
    let mut params: Vec<Value> = Vec::new();

    // An empty value filters nothing; no column means any of them, and % and _ are looked for as they are.
    if let Some(value) = filter_value.filter(|value| !value.is_empty()) {
        let columns = match filter_column {
            Some(column) => {
                check_ident(column)?;
                vec![column.to_string()]
            }
            None => column_names(connection, table)?,
        };
        // The column names are quoted; the value is bound.
        let tests: Vec<String> = columns
            .iter()
            .map(|column| format!("CAST({} AS TEXT) LIKE ?1 ESCAPE '\\'", quote_ident(column)))
            .collect();
        where_clause = if tests.is_empty() { " WHERE 0".to_string() } else { format!(" WHERE {}", tests.join(" OR ")) };
        let plain = value.replace('\\', "\\\\").replace('%', "\\%").replace('_', "\\_");
        params.push(Value::Text(format!("%{plain}%")));
    }

    let order = match order_by {
        Some(column) => {
            check_ident(column)?;
            format!(
                " ORDER BY {} {}",
                quote_ident(column),
                if descending { "DESC" } else { "ASC" }
            )
        }
        None => String::new(),
    };

    let total: i64 = {
        let sql = format!("SELECT COUNT(*) FROM {quoted}{where_clause}");
        let mut statement = connection
            .prepare(&sql)
            .map_err(|e| format!("Cannot count {table}: {e}"))?;
        statement
            .query_row(rusqlite::params_from_iter(params.iter()), |row| row.get(0))
            .map_err(|e| format!("Cannot count {table}: {e}"))?
    };

    let first = if has_rowid(connection, table) { "rowid" } else { "NULL AS rowid" };
    let sql = format!("SELECT {first}, * FROM {quoted}{where_clause}{order} LIMIT ?{} OFFSET ?{}",
        params.len() + 1, params.len() + 2);

    let mut statement = connection
        .prepare(&sql)
        .map_err(|e| format!("Cannot read {table}: {e}"))?;

    let names: Vec<String> = statement
        .column_names()
        .map(str::to_string)
        .collect();

    let mut all = params.clone();
    all.push(Value::Integer(limit));
    all.push(Value::Integer(offset));

    let rows = statement
        .query_map(rusqlite::params_from_iter(all.iter()), |row| {
            let mut values = Vec::new();
            for i in 0..names.len() {
                values.push(json_of(row.get_ref(i)?));
            }
            Ok(serde_json::Value::Array(values))
        })
        .map_err(|e| format!("Cannot read {table}: {e}"))?;

    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("Cannot read {table}: {e}"))?);
    }

    Ok(serde_json::json!({
        "columns": names,
        "rows": out,
        "total": total,
        "offset": offset,
        "limit": limit,
    }))
}

/// The largest whole number a window holds exactly.
const EXACT: i64 = (1 << 53) - 1;

/// A whole number as JSON: one a window would round goes as its digits.
pub fn whole(n: i64) -> serde_json::Value {
    if (-EXACT..=EXACT).contains(&n) {
        serde_json::json!(n)
    } else {
        serde_json::json!(n.to_string())
    }
}

/// An infinity by the name JavaScript reads, as JSON has no number for it.
fn endless(n: f64) -> &'static str {
    if n < 0.0 { "-Infinity" } else { "Infinity" }
}

/// A rowid as the window sends it back: a number, or the digits of one it could not hold.
pub fn rowid_of(value: &serde_json::Value) -> Result<i64, String> {
    value
        .as_i64()
        .or_else(|| value.as_str().and_then(|digits| digits.parse().ok()))
        .ok_or_else(|| "That row has no number to find it by".to_string())
}

/// A SQLite value as JSON.
fn json_of(value: ValueRef<'_>) -> serde_json::Value {
    match value {
        ValueRef::Null => serde_json::Value::Null,
        ValueRef::Integer(n) => whole(n),
        ValueRef::Real(n) if !n.is_finite() => serde_json::json!(endless(n)),
        ValueRef::Real(n) => serde_json::json!(n),
        ValueRef::Text(bytes) => {
            serde_json::Value::String(String::from_utf8_lossy(bytes).to_string())
        }
        // Sending a megabyte of image through the interface to draw one cell
        // would be the pagination mistake in a different costume.
        ValueRef::Blob(bytes) => serde_json::json!(format!("«{} bytes»", bytes.len())),
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Every row of a table in a stable order, for writing it into another format: files as their bytes in hex, and what JSON or a window would change as an object that says what it is.
pub fn all_rows(connection: &Connection, table: &str) -> Result<serde_json::Value, String> {
    check_ident(table)?;
    let columns = column_names(connection, table)?;
    let names: Vec<String> = columns.iter().map(|c| quote_ident(c)).collect();
    let sql = format!("SELECT {} FROM {}{}", names.join(", "), quote_ident(table), stable_order(connection, table)?);
    let mut statement = connection.prepare(&sql).map_err(|e| format!("Cannot read {table}: {e}"))?;
    let rows = statement
        .query_map([], |row| {
            let mut values = Vec::new();
            for i in 0..columns.len() {
                values.push(match row.get_ref(i)? {
                    ValueRef::Blob(bytes) => serde_json::json!({ "hex": hex(bytes) }),
                    ValueRef::Integer(n) if whole(n).is_string() => serde_json::json!({ "number": n.to_string() }),
                    ValueRef::Real(n) if !n.is_finite() => serde_json::json!({ "number": endless(n) }),
                    // A window has one kind of number, so 5.0 would go back as the whole number 5.
                    ValueRef::Real(n) if n.fract() == 0.0 => serde_json::json!({ "number": format!("{n:?}") }),
                    ValueRef::Text(bytes) if std::str::from_utf8(bytes).is_err() => serde_json::json!({ "text": hex(bytes) }),
                    other => json_of(other),
                });
            }
            Ok(serde_json::Value::Array(values))
        })
        .map_err(|e| format!("Cannot read {table}: {e}"))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| format!("Cannot read {table}: {e}"))?;
    Ok(serde_json::json!({ "columns": columns, "rows": rows }))
}

/// Turns a JSON value from the interface into something SQLite can bind.
pub fn value_of(value: &serde_json::Value) -> Value {
    match value {
        serde_json::Value::Null => Value::Null,
        serde_json::Value::Bool(b) => Value::Integer(i64::from(*b)),
        serde_json::Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                Value::Integer(i)
            } else {
                Value::Real(n.as_f64().unwrap_or(0.0))
            }
        }
        serde_json::Value::String(s) => Value::Text(s.clone()),
        other => Value::Text(other.to_string()),
    }
}

// Writing.

/// Inserts a row. Column names are quoted, every value is bound.
pub fn insert_row(
    connection: &Connection,
    table: &str,
    values: &HashMap<String, serde_json::Value>,
) -> Result<i64, String> {
    check_ident(table)?;
    if values.is_empty() {
        return Err("Nothing to insert".to_string());
    }

    let mut names: Vec<&String> = values.keys().collect();
    names.sort();
    for name in &names {
        check_ident(name)?;
    }

    let columns: Vec<String> = names.iter().map(|n| quote_ident(n)).collect();
    let holes: Vec<String> = (1..=names.len()).map(|i| format!("?{i}")).collect();
    let bound: Vec<Value> = names.iter().map(|n| value_of(&values[*n])).collect();

    let sql = format!(
        "INSERT INTO {} ({}) VALUES ({})",
        quote_ident(table),
        columns.join(", "),
        holes.join(", ")
    );

    connection
        .execute(&sql, rusqlite::params_from_iter(bound.iter()))
        .map_err(|e| format!("Cannot insert into {table}: {e}"))?;

    Ok(connection.last_insert_rowid())
}

/// Makes a table and fills it, for an import: all of it or nothing.
pub fn import_rows(connection: &Connection, create: &str, table: &str, columns: &[String], rows: &[Vec<serde_json::Value>]) -> Result<usize, String> {
    check_ident(table)?;
    connection.execute_batch(create).map_err(|e| format!("{e}"))?;
    let names: Vec<String> = columns.iter().map(|name| quote_ident(name)).collect();
    let holes: Vec<String> = (1..=columns.len()).map(|i| format!("?{i}")).collect();
    let mut statement = connection
        .prepare(&format!("INSERT INTO {} ({}) VALUES ({})", quote_ident(table), names.join(", "), holes.join(", ")))
        .map_err(|e| format!("Cannot insert into {table}: {e}"))?;
    for (at, row) in rows.iter().enumerate() {
        statement
            .execute(rusqlite::params_from_iter(row.iter().map(value_of)))
            .map_err(|e| format!("Row {} was refused, so nothing was imported: {e}", at + 1))?;
    }
    Ok(rows.len())
}

/// Updates one row, found by rowid.
pub fn update_row(
    connection: &Connection,
    table: &str,
    rowid: i64,
    values: &HashMap<String, serde_json::Value>,
) -> Result<usize, String> {
    check_ident(table)?;
    if values.is_empty() {
        return Ok(0);
    }

    let mut names: Vec<&String> = values.keys().collect();
    names.sort();
    for name in &names {
        check_ident(name)?;
    }

    let sets: Vec<String> = names
        .iter()
        .enumerate()
        .map(|(i, name)| format!("{} = ?{}", quote_ident(name), i + 1))
        .collect();

    let mut bound: Vec<Value> = names.iter().map(|n| value_of(&values[*n])).collect();
    bound.push(Value::Integer(rowid));

    let sql = format!(
        "UPDATE {} SET {} WHERE rowid = ?{}",
        quote_ident(table),
        sets.join(", "),
        bound.len()
    );

    connection
        .execute(&sql, rusqlite::params_from_iter(bound.iter()))
        .map_err(|e| format!("Cannot update {table}: {e}"))
}

pub fn delete_row(connection: &Connection, table: &str, rowid: i64) -> Result<usize, String> {
    check_ident(table)?;
    connection
        .execute(
            &format!("DELETE FROM {} WHERE rowid = ?1", quote_ident(table)),
            [rowid],
        )
        .map_err(|e| format!("Cannot delete from {table}: {e}"))
}

// Running what the user wrote.

/// The verb of a statement in capitals: its first word, or the one after the queries a WITH names.
fn verb(sql: &str) -> String {
    let words = crate::undo::words(sql);
    let first = words.first().map(|word| word.to_uppercase()).unwrap_or_default();
    if first != "WITH" {
        return first;
    }
    let mut depth = 0;
    for word in &words {
        match word.as_str() {
            "(" => depth += 1,
            ")" => depth -= 1,
            _ if depth == 0 => {
                let word = word.to_uppercase();
                if matches!(word.as_str(), "SELECT" | "VALUES" | "INSERT" | "REPLACE" | "UPDATE" | "DELETE") {
                    return word;
                }
            }
            _ => {}
        }
    }
    "SELECT".to_string()
}

/// Whether a statement changes anything.
pub fn is_write(sql: &str) -> bool {
    let verb = verb(sql);
    let reading_pragma = verb == "PRAGMA" && !sql.contains('=');
    !(matches!(verb.as_str(), "SELECT" | "VALUES" | "EXPLAIN") || reading_pragma)
}

/// Whether a statement would change every row, which deserves a warning.
pub fn is_unbounded_write(sql: &str) -> bool {
    match verb(sql).as_str() {
        "DELETE" | "UPDATE" => !crate::undo::words(sql).iter().any(|word| word.eq_ignore_ascii_case("where")),
        "DROP" | "TRUNCATE" => true,
        _ => false,
    }
}

/// Runs a statement and returns either rows or a count.
pub fn run(
    connection: &Connection,
    sql: &str,
    params: &[serde_json::Value],
) -> Result<serde_json::Value, String> {
    let bound: Vec<Value> = params.iter().map(value_of).collect();

    if is_write(sql) {
        let before = connection.total_changes();
        let mut changed = connection
            .execute(sql, rusqlite::params_from_iter(bound.iter()))
            .map_err(|e| format!("{e}"))?;
        // SQLite answers for the last statement that changed rows, whichever that was.
        if connection.total_changes() == before {
            changed = 0;
        }
        return Ok(serde_json::json!({ "changed": changed, "columns": [], "rows": [] }));
    }

    let mut statement = connection.prepare(sql).map_err(|e| format!("{e}"))?;
    // Whatever it was taken for, a statement that writes never runs outside a step.
    if !statement.readonly() && statement.is_explain() == 0 {
        return Err("That statement changes the database, and was read as one that does not".to_string());
    }
    let names: Vec<String> = statement
        .column_names()
        .map(str::to_string)
        .collect();

    let rows = statement
        .query_map(rusqlite::params_from_iter(bound.iter()), |row| {
            let mut values = Vec::new();
            for i in 0..names.len() {
                values.push(json_of(row.get_ref(i)?));
            }
            Ok(serde_json::Value::Array(values))
        })
        .map_err(|e| format!("{e}"))?;

    let mut out = Vec::new();
    for row in rows {
        out.push(row.map_err(|e| format!("{e}"))?);
    }

    Ok(serde_json::json!({ "columns": names, "rows": out, "changed": 0 }))
}

// Preparing to share.

/// Rewrites the file so that deleted rows are gone from its bytes.
pub fn vacuum(connection: &Connection) -> Result<(), String> {
    connection
        .execute_batch("VACUUM;")
        .map_err(|e| format!("Cannot compact the database: {e}"))
}

/// Removes the journal files SQLite may have left beside the database, unless another program is using them.
pub fn remove_side_files(path: &Path) -> Vec<String> {
    let beside: Vec<PathBuf> = ["-wal", "-shm", "-journal"]
        .iter()
        .map(|suffix| {
            let mut name = path.as_os_str().to_os_string();
            name.push(suffix);
            PathBuf::from(name)
        })
        .collect();
    if !beside.iter().any(|file| file.exists()) || !settled(path) {
        return Vec::new();
    }
    let mut removed = Vec::new();
    for file in beside {
        if file.exists() && std::fs::remove_file(&file).is_ok() {
            removed.push(file.to_string_lossy().to_string());
        }
    }
    removed
}

/// Whether nobody else has the database open for a change, with whatever its journals held put into the file or taken back.
fn settled(path: &Path) -> bool {
    let Ok(connection) = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE) else { return false };
    connection.busy_timeout(Duration::ZERO).is_ok()
        && connection
            .query_row("PRAGMA journal_mode = DELETE", [], |row| row.get::<_, String>(0))
            .is_ok_and(|mode| mode.eq_ignore_ascii_case("delete"))
        && connection.execute_batch("BEGIN EXCLUSIVE; COMMIT;").is_ok()
}
