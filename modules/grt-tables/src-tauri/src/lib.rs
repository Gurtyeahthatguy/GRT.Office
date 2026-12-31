//! Rust backend for GRT Tables.

pub mod db;
pub mod export;
pub mod undo;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use percent_encoding::percent_decode_str;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Listener, Manager, State};

use db::Database;

#[derive(Default)]
/// The database each tab has open.
struct Open(Mutex<HashMap<String, Database>>);

fn is_ephemeral() -> bool {
    std::env::args().any(|arg| arg == "--ephemeral")
}

/// Runs an action against the open database.
fn with_db<T>(
    state: &State<'_, Open>,
    webview: &tauri::Webview,
    action: impl FnOnce(&mut Database) -> Result<T, String>,
) -> Result<T, String> {
    let mut held = state
        .0
        .lock()
        .map_err(|_| "The database is unavailable".to_string())?;
    let database = held
        .get_mut(webview.label())
        .ok_or_else(|| "No database is open".to_string())?;
    action(database)
}

// Opening and creating.

fn describe(database: &Database) -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({
        "path": database.path.as_ref().map(|p| p.to_string_lossy().to_string()),
        "readOnly": database.read_only,
        "tables": db::list_tables(&database.connection)?,
        "inMemory": database.path.is_none(),
    }))
}

/// A new database.
#[tauri::command]
fn create_database(
    webview: tauri::Webview, state: State<'_, Open>,
    path: Option<String>,
) -> Result<serde_json::Value, String> {
    let target = if is_ephemeral() { None } else { path };
    let database = Database::create(target.as_deref().map(Path::new))?;
    let described = describe(&database)?;

    state
        .0
        .lock()
        .map_err(|_| "The database is unavailable".to_string())?
        .insert(webview.label().to_string(), database);

    Ok(described)
}

/// Opens an existing database.
#[tauri::command]
fn open_database(webview: tauri::Webview, state: State<'_, Open>, path: String) -> Result<serde_json::Value, String> {
    let database = Database::open(Path::new(&path))?;
    let described = describe(&database)?;

    state
        .0
        .lock()
        .map_err(|_| "The database is unavailable".to_string())?
        .insert(webview.label().to_string(), database);

    Ok(described)
}

/// Lets the user write to a database that was opened rather than created.
#[tauri::command]
fn unlock_database(webview: tauri::Webview, state: State<'_, Open>) -> Result<bool, String> {
    with_db(&state, &webview, |database| {
        database.read_only = false;
        Ok(true)
    })
}

/// Closes the database, removing the journal files SQLite leaves beside it.
#[tauri::command]
fn close_database(webview: tauri::Webview, state: State<'_, Open>) -> Result<serde_json::Value, String> {
    let mut held = state
        .0
        .lock()
        .map_err(|_| "The database is unavailable".to_string())?;

    let Some(database) = held.remove(webview.label()) else {
        return Ok(serde_json::json!({ "removed": [] }));
    };

    let path = database.path.clone();
    drop(database);

    let removed = match path {
        Some(path) => db::remove_side_files(&path),
        None => Vec::new(),
    };

    Ok(serde_json::json!({ "removed": removed }))
}

#[tauri::command]
fn database_info(webview: tauri::Webview, state: State<'_, Open>) -> Result<serde_json::Value, String> {
    with_db(&state, &webview, |database| describe(database))
}

// Reading.

#[tauri::command]
fn table_schema(webview: tauri::Webview, state: State<'_, Open>, table: String) -> Result<serde_json::Value, String> {
    with_db(&state, &webview, |database| {
        db::describe_table(&database.connection, &table)
    })
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
fn table_page(
    webview: tauri::Webview, state: State<'_, Open>,
    table: String,
    limit: Option<i64>,
    offset: Option<i64>,
    order_by: Option<String>,
    descending: Option<bool>,
    filter_column: Option<String>,
    filter_value: Option<String>,
) -> Result<serde_json::Value, String> {
    with_db(&state, &webview, |database| {
        db::select_page(
            &database.connection,
            &table,
            limit.unwrap_or(100).clamp(1, 1000),
            offset.unwrap_or(0).max(0),
            order_by.as_deref(),
            descending.unwrap_or(false),
            filter_column.as_deref(),
            filter_value.as_deref(),
        )
    })
}

// Writing.

#[tauri::command]
fn insert_row(
    webview: tauri::Webview, state: State<'_, Open>,
    table: String,
    values: HashMap<String, serde_json::Value>,
) -> Result<serde_json::Value, String> {
    with_db(&state, &webview, |database| {
        undo::step(database, None, |connection| db::insert_row(connection, &table, &values)).map(db::whole)
    })
}

#[tauri::command]
fn update_row(
    webview: tauri::Webview, state: State<'_, Open>,
    table: String,
    rowid: serde_json::Value,
    values: HashMap<String, serde_json::Value>,
) -> Result<usize, String> {
    with_db(&state, &webview, |database| {
        let rowid = db::rowid_of(&rowid)?;
        undo::step(database, None, |connection| db::update_row(connection, &table, rowid, &values))
    })
}

#[tauri::command]
fn delete_row(webview: tauri::Webview, state: State<'_, Open>, table: String, rowid: serde_json::Value) -> Result<usize, String> {
    with_db(&state, &webview, |database| {
        let rowid = db::rowid_of(&rowid)?;
        undo::step(database, None, |connection| db::delete_row(connection, &table, rowid))
    })
}

/// A table made and filled from a file, as one step.
#[tauri::command(async)]
fn import_rows(
    webview: tauri::Webview, state: State<'_, Open>,
    create: String,
    table: String,
    columns: Vec<String>,
    rows: Vec<Vec<serde_json::Value>>,
) -> Result<usize, String> {
    with_db(&state, &webview, |database| {
        undo::step(database, Some(&create), |connection| db::import_rows(connection, &create, &table, &columns, &rows))
    })
}

// Schema.

/// Runs a schema statement written by the designer.
#[tauri::command(async)]
fn run_schema(webview: tauri::Webview, state: State<'_, Open>, sql: String) -> Result<serde_json::Value, String> {
    with_db(&state, &webview, |database| {
        db::as_user(database, &sql, |database| {
            undo::step(database, Some(&sql), |connection| connection.execute_batch(&sql).map_err(|e| format!("{e}")))
        })?;
        Ok(serde_json::json!({ "ok": true }))
    })
}

// Queries.

/// What a statement is, before it is run.
#[tauri::command]
fn inspect_sql(sql: String) -> serde_json::Value {
    serde_json::json!({
        "writes": db::is_write(&sql),
        "unbounded": db::is_unbounded_write(&sql),
    })
}

#[tauri::command(async)]
fn run_query(
    webview: tauri::Webview, state: State<'_, Open>,
    sql: String,
    params: Option<Vec<serde_json::Value>>,
) -> Result<serde_json::Value, String> {
    with_db(&state, &webview, |database| {
        let bound = params.unwrap_or_default();
        db::as_user(database, &sql, |database| {
            if !db::is_write(&sql) {
                return db::run(&database.connection, &sql, &bound);
            }
            undo::step(database, Some(&sql), |connection| db::run(connection, &sql, &bound))
        })
    })
}

// Undo.

#[tauri::command]
fn undo(webview: tauri::Webview, state: State<'_, Open>) -> Result<bool, String> {
    with_db(&state, &webview, undo::undo)
}

#[tauri::command]
fn undo_depth(webview: tauri::Webview, state: State<'_, Open>) -> Result<usize, String> {
    with_db(&state, &webview, |database| Ok(database.undo.len()))
}

// Sharing.

/// "Prepare for sharing": compact the file and remove what is beside it.
#[tauri::command]
fn prepare_for_sharing(webview: tauri::Webview, state: State<'_, Open>) -> Result<serde_json::Value, String> {
    with_db(&state, &webview, |database| {
        database.refuse_if_read_only()?;

        undo::clear(database);

        db::vacuum(&database.connection)?;

        let removed = match &database.path {
            Some(path) => db::remove_side_files(path),
            None => Vec::new(),
        };

        Ok(serde_json::json!({ "removed": removed }))
    })
}

// The readable archive.

#[tauri::command(async)]
fn export_grt(webview: tauri::Webview, state: State<'_, Open>, path: String, password: Option<String>) -> Result<(), String> {
    let parts = with_db(&state, &webview, |database| export::parts_of(&database.connection))?;

    let mut entries = vec![grt_container::Entry::new(
        grt_container::README_NAME,
        grt_container::README_TEXT.as_bytes().to_vec(),
    )];

    for (name, text) in parts {
        entries.push(grt_container::Entry::new(name, text.into_bytes()));
    }

    let bytes = grt_app::package::seal_document(entries, password.as_deref())?;

    atomic_write(Path::new(&path), &bytes)
}

#[tauri::command(async)]
fn import_grt(
    webview: tauri::Webview, state: State<'_, Open>,
    archive: String,
    into: Option<String>,
    password: Option<String>,
) -> Result<serde_json::Value, String> {
    let parts = grt_app::package::read_document(Path::new(&archive), password.as_deref())?;

    let text_of = |wanted: &str| -> Option<String> {
        parts
            .iter()
            .find(|entry| entry.name == wanted)
            .and_then(|entry| String::from_utf8(entry.data.clone()).ok())
    };

    let schema = text_of(export::SCHEMA)
        .ok_or_else(|| "That archive has no schema in it".to_string())?;
    let data = text_of(export::DATA).unwrap_or_default();

    let target = if is_ephemeral() { None } else { into };
    let database = export::rebuild(target.as_deref().map(Path::new), &schema, &data)?;

    let described = describe(&database)?;
    state
        .0
        .lock()
        .map_err(|_| "The database is unavailable".to_string())?
        .insert(webview.label().to_string(), database);

    Ok(described)
}

// Other formats: rows read whole, and a database built from SQL that GRT wrote itself.

#[tauri::command(async)]
fn all_rows(webview: tauri::Webview, state: State<'_, Open>, table: String) -> Result<serde_json::Value, String> {
    with_db(&state, &webview, |database| db::all_rows(&database.connection, &table))
}

#[tauri::command(async)]
fn import_sql(
    webview: tauri::Webview, state: State<'_, Open>,
    schema: String,
    data: String,
    into: Option<String>,
) -> Result<serde_json::Value, String> {
    let target = if is_ephemeral() { None } else { into };
    let database = export::rebuild(target.as_deref().map(Path::new), &schema, &data)?;
    let described = describe(&database)?;
    state
        .0
        .lock()
        .map_err(|_| "The database is unavailable".to_string())?
        .insert(webview.label().to_string(), database);
    Ok(described)
}

// Files.

#[tauri::command(async)]
fn read_file(webview: tauri::Webview, path: String) -> Result<Response, String> {
    let bytes = grt_app::disk::read_whole(&path)?;
    grt_app::disk::opened(webview.label(), Path::new(&path));
    Ok(Response::new(bytes))
}

#[tauri::command(async)]
fn write_file_atomic(webview: tauri::Webview, request: Request<'_>) -> Result<(), String> {
    let encoded = request
        .headers()
        .get("x-grt-path")
        .ok_or_else(|| "Missing destination path".to_string())?
        .to_str()
        .map_err(|e| format!("Malformed destination path: {e}"))?;

    let decoded = percent_decode_str(encoded)
        .decode_utf8()
        .map_err(|e| format!("Destination path is not valid UTF-8: {e}"))?
        .to_string();

    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => bytes,
        InvokeBody::Json(_) => return Err("Expected a raw byte payload, got JSON".to_string()),
    };

    let target = Path::new(&decoded);
    grt_app::disk::before_write(webview.label(), target, grt_app::disk::overwrite_asked(&request))?;
    atomic_write(target, bytes)?;
    grt_app::disk::written(webview.label(), target);
    Ok(())
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).is_file()
}

// Settings and startup.

#[tauri::command]
fn runtime_info(webview: tauri::Webview) -> serde_json::Value {
    serde_json::json!({
        "ephemeral": is_ephemeral(),
        "version": env!("CARGO_PKG_VERSION"),
        "initialFile": grt_app::commands::start_file(&webview, initial_file),
    })
}

fn initial_file() -> Option<String> {
    std::env::args()
        .skip(1)
        .find(|arg| !arg.starts_with('-') && Path::new(arg).is_file())
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("No configuration directory available: {e}"))?;
    Ok(dir.join("settings.json"))
}

#[tauri::command]
fn read_settings(app: AppHandle) -> serde_json::Value {
    if is_ephemeral() {
        return serde_json::json!({});
    }
    settings_path(&app).map(|path| grt_app::settings::read(&path)).unwrap_or_else(|_| serde_json::json!({}))
}

#[tauri::command]
fn write_settings(app: AppHandle, settings: serde_json::Value) -> Result<bool, String> {
    if is_ephemeral() {
        return Ok(false);
    }
    grt_app::settings::write(&settings_path(&app)?, settings)
}

#[tauri::command]
fn forget_settings(app: AppHandle) -> Result<(), String> {
    let path = settings_path(&app)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Cannot remove {}: {e}", path.display())),
    }
}

// Atomic writing.

/// Replaces a file whole or not at all, through the one writer every GRT program shares.
fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    grt_app::package::write_atomically(target, bytes).map_err(|e| format!("Cannot write {}: {e}", target.display()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            grt_app::setup(app)?;
            // A tab that closes lets its database go, with the journal files SQLite left beside it.
            let handle = app.handle().clone();
            app.listen_any(grt_app::tabs::TAB_CLOSED, move |event| {
                let Ok(label) = serde_json::from_str::<String>(event.payload()) else { return };
                let gone = handle.state::<Open>().0.lock().ok().and_then(|mut open| open.remove(&label));
                if let Some(path) = gone.and_then(|database| database.path.clone()) {
                    db::remove_side_files(&path);
                }
            });
            Ok(())
        })
        .manage(Open::default())
        .manage(grt_app::CloseGuard::default())
        .manage(grt_app::Recovery::default())
        .plugin(tauri_plugin_dialog::init())
        .manage(grt_app::everywhere::Everywhere::default())
        .invoke_handler(tauri::generate_handler![
            grt_app::commands::close_stay,
            grt_app::commands::tab_open,
            grt_app::commands::tab_show,
            grt_app::commands::tab_step,
            grt_app::commands::tab_close,
            grt_app::commands::tab_title,
            grt_app::commands::tab_list,
            grt_app::everywhere::everywhere_folder,
            grt_app::everywhere::everywhere_search,
            grt_app::everywhere::everywhere_search_locked,
            grt_app::everywhere::everywhere_forget,
            create_database,
            open_database,
            unlock_database,
            close_database,
            database_info,
            table_schema,
            table_page,
            insert_row,
            update_row,
            delete_row,
            import_rows,
            run_schema,
            inspect_sql,
            run_query,
            undo,
            undo_depth,
            prepare_for_sharing,
            export_grt,
            import_grt,
            all_rows,
            import_sql,
            grt_app::clipboard::clipboard_read,
            grt_app::clipboard::clipboard_write,
            read_file,
            write_file_atomic,
            file_exists,
            runtime_info,
            read_settings,
            write_settings,
            forget_settings,
            grt_app::commands::print_page,
            grt_app::commands::read_package,
            grt_app::commands::write_package
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
