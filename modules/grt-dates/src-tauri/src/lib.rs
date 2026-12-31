//! Rust backend for GRT Dates.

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
        InvokeBody::Json(_) => return Err("Expected a raw byte payload, got JSON".to_string()),
    };

    let target = Path::new(&decoded);
    if let Some(dir) = target.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    }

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

/// The reminders already shown, so two tabs with the same calendars show each once.
#[cfg(target_os = "linux")]
static SHOWN: std::sync::Mutex<Option<std::collections::HashSet<String>>> = std::sync::Mutex::new(None);

/// Takes a reminder's key; false when another tab has it already.
#[cfg(target_os = "linux")]
fn first_to_show(key: &str) -> bool {
    let mut held = SHOWN.lock().unwrap_or_else(|e| e.into_inner());
    let keys = held.get_or_insert_with(Default::default);
    if keys.len() >= 10_000 {
        keys.clear();
    }
    keys.insert(key.to_string())
}

/// Shows a desktop notification through the notification service on the session bus.
/// The text is the calendar's own, so it is cut short and its markup escaped: a reminder cannot carry links or pictures.
#[cfg(target_os = "linux")]
#[tauri::command(async)]
fn notify_desktop(summary: String, body: String, key: String) -> Result<(), String> {
    use std::collections::HashMap;
    use glib::prelude::*;

    if !first_to_show(&key) {
        return Ok(());
    }

    let summary: String = summary.chars().filter(|c| !c.is_control()).take(200).collect();
    let body: String = body.chars().take(1000).collect();
    let body = glib::markup_escape_text(&body).to_string();
    let connection = gio::bus_get_sync(gio::BusType::Session, gio::Cancellable::NONE)
        .map_err(|e| format!("No session bus: {e}"))?;
    let hints: HashMap<String, glib::Variant> = HashMap::new();
    let actions: Vec<String> = Vec::new();
    let parameters = ("GRT Dates", 0u32, "x-office-calendar", summary, body, actions, hints, -1i32).to_variant();
    connection
        .call_sync(
            Some("org.freedesktop.Notifications"),
            "/org/freedesktop/Notifications",
            "org.freedesktop.Notifications",
            "Notify",
            Some(&parameters),
            glib::VariantTy::new("(u)").ok(),
            gio::DBusCallFlags::NONE,
            5000,
            gio::Cancellable::NONE,
        )
        .map(|_| ())
        .map_err(|e| format!("The desktop did not show the reminder: {e}"))
}

#[cfg(not(target_os = "linux"))]
#[tauri::command]
fn notify_desktop(_summary: String, _body: String, _key: String) -> Result<(), String> {
    Err("Desktop notifications are not available here".to_string())
}

/// Deletes a calendar file.
#[tauri::command]
fn remove_calendar(path: String) -> Result<(), String> {
    let target = Path::new(&path);
    if target.extension().and_then(|e| e.to_str()) != Some("ics") {
        return Err("Only calendar files can be removed".to_string());
    }
    match fs::remove_file(target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Cannot remove {}: {e}", target.display())),
    }
}

/// The directory calendars live in by default.
fn default_directory(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| format!("No usable directory for calendars: {e}"))?;
    Ok(base.join("GRT Calendar"))
}

/// Lists the calendars in a directory, or in the default one.
#[tauri::command]
fn list_calendars(app: AppHandle, directory: Option<String>) -> Result<serde_json::Value, String> {
    let dir = match directory {
        Some(path) => PathBuf::from(path),
        None => default_directory(&app)?,
    };

    let mut files = Vec::new();

    if dir.is_dir() {
        let entries =
            fs::read_dir(&dir).map_err(|e| format!("Cannot read {}: {e}", dir.display()))?;
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("ics") {
                continue;
            }
            let name = match path.file_stem().and_then(|s| s.to_str()) {
                Some(name) => name.to_string(),
                None => continue,
            };
            files.push(serde_json::json!({
                "name": name,
                "path": path.to_string_lossy(),
            }));
        }
    }

    // Sorted by name so the order on screen does not depend on the order the
    // filesystem happens to hand entries back in.
    files.sort_by(|a, b| a["name"].as_str().cmp(&b["name"].as_str()));

    Ok(serde_json::json!({
        "directory": dir.to_string_lossy(),
        "calendars": files,
    }))
}

/// Startup facts the frontend needs.
#[tauri::command]
fn runtime_info(webview: tauri::Webview, app: AppHandle) -> serde_json::Value {
    serde_json::json!({
        "ephemeral": is_ephemeral(),
        "version": env!("CARGO_PKG_VERSION"),
        "initialFile": grt_app::commands::start_file(&webview, initial_file),
        "defaultDirectory": default_directory(&app).ok().map(|p| p.to_string_lossy().to_string()),
    })
}

/// The calendar named on the command line, if there is one.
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
            grt_app::backup::backup_create,
            grt_app::backup::backup_restore,
            grt_app::commands::close_ack,
            grt_app::commands::close_window,
            grt_app::commands::print_page,
            grt_app::clipboard::clipboard_read,
            grt_app::clipboard::clipboard_write,
            read_file,
            write_file_atomic,
            file_exists,
            remove_calendar,
            notify_desktop,
            list_calendars,
            runtime_info,
            read_settings,
            write_settings,
            forget_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn a_reminder_is_shown_by_the_first_tab_only() {
        assert!(first_to_show("a|2027-01-01|09:00|15"));
        assert!(!first_to_show("a|2027-01-01|09:00|15"));
        assert!(first_to_show("a|2027-01-02|09:00|15"));
    }
}
