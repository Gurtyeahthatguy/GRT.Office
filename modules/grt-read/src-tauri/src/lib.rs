//! Rust backend for GRT Read.

use std::fs;
use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

/// Whether the program was started with `--ephemeral`.
fn is_ephemeral() -> bool {
    std::env::args().any(|arg| arg == "--ephemeral")
}

/// Reads a file and hands the bytes back as a raw ArrayBuffer.
#[tauri::command(async)]
fn read_file(webview: tauri::Webview, path: String) -> Result<Response, String> {
    let bytes = grt_app::disk::read_whole(&path)?;
    grt_app::disk::opened(webview.label(), Path::new(&path));
    Ok(Response::new(bytes))
}

/// Writes a file atomically.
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
        InvokeBody::Json(_) => {
            return Err("Expected a raw byte payload, got JSON".to_string())
        }
    };

    let target = Path::new(&decoded);
    grt_app::disk::before_write(webview.label(), target, grt_app::disk::overwrite_asked(&request))?;
    atomic_write(target, bytes)?;
    grt_app::disk::written(webview.label(), target);
    Ok(())
}

/// Reports whether the file exists, so the UI can warn before overwriting.
#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).is_file()
}

/// Startup facts the frontend needs.
#[tauri::command]
fn runtime_info(webview: tauri::Webview) -> serde_json::Value {
    serde_json::json!({
        "ephemeral": is_ephemeral(),
        "version": env!("CARGO_PKG_VERSION"),
        "initialFile": grt_app::commands::start_file(&webview, initial_file),
    })
}

/// The document named on the command line, if there is one.
fn initial_file() -> Option<String> {
    std::env::args()
        .skip(1)
        .find(|arg| !arg.starts_with('-') && Path::new(arg).is_file())
}

/// Where preferences live.
fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("No configuration directory available: {e}"))?;
    Ok(dir.join("settings.json"))
}

/// Reads the stored preferences, or an empty object if there are none.
#[tauri::command]
fn read_settings(app: AppHandle) -> serde_json::Value {
    if is_ephemeral() {
        return serde_json::json!({});
    }

    settings_path(&app).map(|path| grt_app::settings::read(&path)).unwrap_or_else(|_| serde_json::json!({}))
}

/// Stores the preferences.
#[tauri::command]
fn write_settings(app: AppHandle, settings: serde_json::Value) -> Result<bool, String> {
    if is_ephemeral() {
        return Ok(false);
    }

    grt_app::settings::write(&settings_path(&app)?, settings)
}

/// Deletes the settings file, returning the program to its first-run state.
#[tauri::command]
fn forget_settings(app: AppHandle) -> Result<(), String> {
    let path = settings_path(&app)?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        // Already absent is the desired end state, not a failure.
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Cannot remove {}: {e}", path.display())),
    }
}

/// Replaces a file whole or not at all, through the one writer every GRT program shares.
fn atomic_write(target: &Path, bytes: &[u8]) -> Result<(), String> {
    grt_app::package::write_atomically(target, bytes).map_err(|e| format!("Cannot write {}: {e}", target.display()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(grt_app::setup)
        .manage(grt_app::CloseGuard::default())
        .manage(grt_app::Recovery::default())
        .on_window_event(grt_app::on_window_event)
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            grt_app::commands::close_stay,
            grt_app::commands::tab_open,
            grt_app::commands::tab_show,
            grt_app::commands::tab_step,
            grt_app::commands::tab_close,
            grt_app::commands::tab_title,
            grt_app::commands::tab_list,
            grt_app::commands::set_close_guard,
            grt_app::commands::close_ack,
            grt_app::commands::close_window,
            grt_app::commands::print_page,
            grt_app::commands::recovery_begin,
            grt_app::commands::recovery_saved,
            grt_app::commands::recovery_discard,
            grt_app::commands::recovery_list,
            grt_app::commands::recovery_remove,
            grt_app::commands::read_package,
            grt_app::commands::write_package,
            grt_app::commands::read_pdf,
            grt_app::commands::write_pdf,
            grt_app::clipboard::clipboard_read,
            grt_app::clipboard::clipboard_write,
            read_file,
            write_file_atomic,
            file_exists,
            runtime_info,
            read_settings,
            write_settings,
            forget_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
