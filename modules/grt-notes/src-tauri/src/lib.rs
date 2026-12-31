//! Rust backend for GRT Notes.

mod history;
mod index;

use std::fs;
use std::path::{Path, PathBuf};

use percent_encoding::percent_decode_str;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, State};

use index::Index;

/// Whether the program was started with `--ephemeral`.
fn is_ephemeral() -> bool {
    std::env::args().any(|arg| arg == "--ephemeral")
}

// Files.

#[tauri::command(async)]
fn read_file(webview: tauri::Webview, path: String) -> Result<Response, String> {
    let bytes = grt_app::disk::read_whole(&path)?;
    grt_app::disk::opened(webview.label(), Path::new(&path));
    Ok(Response::new(bytes))
}

/// Writes a file that must not be there yet, leaving nothing behind when the write fails.
fn write_new(target: &Path, bytes: &[u8]) -> Result<(), String> {
    grt_app::disk::claim(target)?;
    atomic_write(target, bytes).inspect_err(|_| {
        let _ = fs::remove_file(target);
    })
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
    if let Some(dir) = target.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    }
    if grt_app::disk::new_asked(&request) {
        write_new(target, bytes)?;
    } else {
        grt_app::disk::before_write(webview.label(), target, grt_app::disk::overwrite_asked(&request))?;
        atomic_write(target, bytes)?;
    }
    grt_app::disk::written(webview.label(), target);
    Ok(())
}

#[tauri::command]
fn file_exists(path: String) -> bool {
    Path::new(&path).is_file()
}

// The archive.

/// Where notebooks live by default.
fn default_root(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .document_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(|e| format!("No usable directory for the archive: {e}"))?;
    Ok(base.join("GRT Notes"))
}

fn modified_seconds(path: &Path) -> i64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn page_entry(path: &Path) -> Option<serde_json::Value> {
    if path.extension().and_then(|e| e.to_str()) != Some("grt") {
        return None;
    }
    let stem = path.file_stem()?.to_str()?.to_string();
    Some(serde_json::json!({
        "path": path.to_string_lossy(),
        "file": stem,
        "modified": modified_seconds(path),
    }))
}

/// Reads the archive: notebooks, their sections, and the notes in each.
#[tauri::command]
fn read_archive(app: AppHandle, root: Option<String>) -> Result<serde_json::Value, String> {
    let root = match root {
        Some(path) => PathBuf::from(path),
        None => default_root(&app)?,
    };

    let mut notebooks = Vec::new();

    if root.is_dir() {
        let mut entries: Vec<PathBuf> = fs::read_dir(&root)
            .map_err(|e| format!("Cannot read {}: {e}", root.display()))?
            .flatten()
            .map(|entry| entry.path())
            .collect();
        entries.sort();

        for notebook in entries {
            let name = match notebook.file_name().and_then(|n| n.to_str()) {
                Some(name) if !name.starts_with('.') => name.to_string(),
                _ => continue,
            };
            if !notebook.is_dir() {
                continue;
            }

            let mut sections = Vec::new();
            let mut pages = Vec::new();

            let mut inner: Vec<PathBuf> = fs::read_dir(&notebook)
                .map_err(|e| format!("Cannot read {}: {e}", notebook.display()))?
                .flatten()
                .map(|entry| entry.path())
                .collect();
            inner.sort();

            for child in inner {
                let child_name = match child.file_name().and_then(|n| n.to_str()) {
                    Some(name) if !name.starts_with('.') => name.to_string(),
                    _ => continue,
                };

                if child.is_dir() {
                    let mut section_pages = Vec::new();
                    let mut leaves: Vec<PathBuf> = fs::read_dir(&child)
                        .map_err(|e| format!("Cannot read {}: {e}", child.display()))?
                        .flatten()
                        .map(|entry| entry.path())
                        .collect();
                    leaves.sort();

                    for leaf in leaves {
                        if let Some(entry) = page_entry(&leaf) {
                            section_pages.push(entry);
                        }
                    }

                    sections.push(serde_json::json!({
                        "name": child_name,
                        "path": child.to_string_lossy(),
                        "pages": section_pages,
                    }));
                } else if let Some(entry) = page_entry(&child) {
                    pages.push(entry);
                }
            }

            notebooks.push(serde_json::json!({
                "name": name,
                "path": notebook.to_string_lossy(),
                "sections": sections,
                "pages": pages,
                "protected": notebook.join(".protected.grt").is_file(),
            }));
        }
    }

    Ok(serde_json::json!({
        "root": root.to_string_lossy(),
        "notebooks": notebooks,
    }))
}

#[tauri::command]
fn create_folder(path: String) -> Result<(), String> {
    fs::create_dir_all(&path).map_err(|e| format!("Cannot create {path}: {e}"))
}

/// Renames or moves a note or a folder.
#[tauri::command]
fn rename_entry(from: String, to: String) -> Result<(), String> {
    let target = Path::new(&to);
    if target.exists() {
        return Err(format!("{to} already exists"));
    }
    if let Some(dir) = target.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    }
    fs::rename(&from, &to).map_err(|e| format!("Cannot move {from}: {e}"))
}

/// Deletes a note, or an empty folder.
#[tauri::command]
fn delete_entry(path: String) -> Result<(), String> {
    let target = Path::new(&path);

    if target.is_dir() {
        let empty = fs::read_dir(target)
            .map_err(|e| format!("Cannot read {path}: {e}"))?
            .flatten()
            .all(|entry| {
                let hidden = entry
                    .file_name()
                    .to_str()
                    .map(|n| n.starts_with('.'))
                    .unwrap_or(false);
                hidden && !entry.path().is_dir()
            });
        if !empty {
            return Err("That folder still has notes in it".to_string());
        }
        return fs::remove_dir_all(target).map_err(|e| format!("Cannot remove {path}: {e}"));
    }

    if !matches!(
        target.extension().and_then(|e| e.to_str()),
        Some("grt" | "md")
    ) {
        return Err("Only notes and folders can be removed".to_string());
    }

    match fs::remove_file(target) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("Cannot remove {path}: {e}")),
    }
}

// A vault of Markdown notes.

/// The folder as the system names it, when it is in Documents or Downloads.
#[tauri::command]
fn check_vault(app: AppHandle, path: String) -> Result<String, String> {
    let wanted = fs::canonicalize(&path).map_err(|e| format!("Cannot open {path}: {e}"))?;
    if !wanted.is_dir() {
        return Err(format!("{path} is not a folder"));
    }
    let allowed: Vec<PathBuf> = [app.path().document_dir(), app.path().download_dir()]
        .into_iter()
        .flatten()
        .filter_map(|dir| fs::canonicalize(dir).ok())
        .collect();
    if allowed.iter().any(|root| wanted.starts_with(root)) {
        return Ok(wanted.to_string_lossy().into_owned());
    }
    let names: Vec<String> = allowed
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    Err(format!(
        "GRT Notes opens vaults kept in {}. This folder is elsewhere, where the program is not allowed to write; move the vault there and open it again.",
        if names.is_empty() { "your Documents or Downloads folder".to_string() } else { names.join(" or ") }
    ))
}

fn markdown_entry(path: &Path) -> Option<serde_json::Value> {
    // Notes, and Obsidian's views over them, which are files of their own.
    let extension = path.extension().and_then(|e| e.to_str())?;
    if extension != "md" && extension != "base" {
        return None;
    }
    let stem = path.file_stem()?.to_str()?.to_string();
    let mut entry = serde_json::json!({
        "path": path.to_string_lossy(),
        "file": stem,
        "modified": modified_seconds(path),
    });
    if extension == "base" {
        entry["base"] = serde_json::Value::Bool(true);
    }
    Some(entry)
}

/// The most folders a vault is read with.
const MAX_FOLDERS: usize = 10_000;

/// The visible entries of a folder, sorted, without hidden ones, the vault's trash and links to folders.
fn visible(dir: &Path) -> Vec<PathBuf> {
    let mut entries: Vec<PathBuf> = fs::read_dir(dir)
        .map(|read| {
            read.flatten()
                .filter(|entry| {
                    !(entry.file_type().is_ok_and(|t| t.is_symlink()) && entry.path().is_dir())
                })
                .map(|entry| entry.path())
                .collect()
        })
        .unwrap_or_default();
    entries.retain(|path| {
        path.file_name()
            .and_then(|n| n.to_str())
            .map(|n| !n.starts_with('.'))
            .unwrap_or(false)
    });
    entries.sort();
    entries
}

/// Every folder below one, at any depth, named by its path from the top folder.
fn nested_sections(top: &Path, dir: &Path, depth: usize, out: &mut Vec<serde_json::Value>) {
    if depth > 32 {
        return;
    }
    for child in visible(dir) {
        if !child.is_dir() {
            continue;
        }
        if out.len() >= MAX_FOLDERS {
            return;
        }
        let name = child
            .strip_prefix(top)
            .map(|p| p.to_string_lossy().replace('\\', "/"))
            .unwrap_or_default();
        let pages: Vec<serde_json::Value> = visible(&child)
            .iter()
            .filter_map(|p| markdown_entry(p))
            .collect();
        out.push(
            serde_json::json!({ "name": name, "path": child.to_string_lossy(), "pages": pages }),
        );
        nested_sections(top, &child, depth + 1, out);
    }
}

/// Reads a vault in the shape the archive has: the notes at its top, then each
/// folder with every folder below it.
#[tauri::command(async)]
fn read_vault(root: String) -> Result<serde_json::Value, String> {
    let root = PathBuf::from(&root);
    if !root.is_dir() {
        return Err(format!("{} is not a folder", root.display()));
    }
    let name = root
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Vault")
        .to_string();
    let mut notebooks = vec![serde_json::json!({
        "name": name,
        "path": root.to_string_lossy(),
        "sections": [],
        "pages": visible(&root).iter().filter_map(|p| markdown_entry(p)).collect::<Vec<_>>(),
    })];
    for folder in visible(&root) {
        if !folder.is_dir() {
            continue;
        }
        let mut sections = Vec::new();
        nested_sections(&folder, &folder, 0, &mut sections);
        notebooks.push(serde_json::json!({
            "name": folder.file_name().and_then(|n| n.to_str()).unwrap_or(""),
            "path": folder.to_string_lossy(),
            "sections": sections,
            "pages": visible(&folder).iter().filter_map(|p| markdown_entry(p)).collect::<Vec<_>>(),
        }));
    }
    Ok(serde_json::json!({ "root": root.to_string_lossy(), "notebooks": notebooks, "vault": true }))
}

// Documents.

#[tauri::command(async)]
fn read_grt(webview: tauri::Webview, path: String, password: Option<String>) -> Result<serde_json::Value, String> {
    let parts = grt_parts(&path, password)?;
    grt_app::disk::opened(webview.label(), Path::new(&path));
    Ok(parts)
}

/// The text parts of a `.grt` document, and the names of the others.
fn grt_parts(path: &str, password: Option<String>) -> Result<serde_json::Value, String> {
    let entries = grt_app::package::read_document(Path::new(path), password.as_deref())?;

    let mut parts = serde_json::Map::new();
    let mut resources = Vec::new();

    for entry in entries {
        match std::str::from_utf8(&entry.data) {
            Ok(text) if !entry.name.starts_with("resources/") => {
                parts.insert(entry.name, serde_json::Value::String(text.to_string()));
            }
            _ => resources.push(serde_json::Value::String(entry.name)),
        }
    }

    Ok(serde_json::json!({ "parts": parts, "resources": resources }))
}

#[tauri::command(async)]
fn read_resource(path: String, name: String, password: Option<String>) -> Result<Response, String> {
    let entries = grt_app::package::read_document(Path::new(&path), password.as_deref())?;

    entries
        .into_iter()
        .find(|entry| entry.name == name)
        .map(|entry| Response::new(entry.data))
        .ok_or_else(|| format!("{name} is not in this document"))
}

#[tauri::command(async)]
fn write_grt(
    path: String,
    parts: serde_json::Value,
    password: Option<String>,
    overwrite: Option<bool>,
    new: Option<bool>,
    webview: tauri::Webview,
) -> Result<(), String> {
    let map = parts
        .as_object()
        .ok_or_else(|| "Document parts must be an object".to_string())?;

    let mut entries = vec![grt_container::Entry::new(
        grt_container::README_NAME,
        grt_container::README_TEXT.as_bytes().to_vec(),
    )];

    for (name, value) in map {
        let text = value
            .as_str()
            .ok_or_else(|| format!("Part {name} is not text"))?;
        entries.push(grt_container::Entry::new(
            name.clone(),
            text.as_bytes().to_vec(),
        ));
    }

    let bytes = grt_app::package::seal_document(entries, password.as_deref())?;

    let target = Path::new(&path);
    if let Some(dir) = target.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    }
    if new.unwrap_or(false) {
        write_new(target, &bytes)?;
    } else {
        grt_app::disk::before_write(webview.label(), target, overwrite.unwrap_or(false))?;
        atomic_write(target, &bytes)?;
    }
    grt_app::disk::written(webview.label(), target);
    Ok(())
}

// Earlier versions of notes.

fn history_data(app: &AppHandle) -> Result<PathBuf, String> {
    if is_ephemeral() {
        return Err("Nothing is kept in ephemeral mode".to_string());
    }
    app.path()
        .app_data_dir()
        .map_err(|e| format!("No data directory available: {e}"))
}

/// Keeps a version of a note, sealed with its notebook's password when it has one; false when one was kept moments ago.
#[tauri::command(async)]
fn history_save(
    app: AppHandle,
    notebook: String,
    note: String,
    parts: serde_json::Value,
    password: Option<String>,
    force: bool,
) -> Result<bool, String> {
    let dir = history::note_dir(&history_data(&app)?, &notebook, &note)?;
    let map = parts
        .as_object()
        .ok_or_else(|| "Document parts must be an object".to_string())?;
    let mut entries = vec![grt_container::Entry::new(
        grt_container::README_NAME,
        grt_container::README_TEXT.as_bytes().to_vec(),
    )];
    for (name, value) in map {
        let text = value
            .as_str()
            .ok_or_else(|| format!("Part {name} is not text"))?;
        entries.push(grt_container::Entry::new(
            name.clone(),
            text.as_bytes().to_vec(),
        ));
    }
    let bytes = grt_app::package::seal_document(entries, password.as_deref())?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_millis() as u64;
    history::keep(&dir, now, &bytes, force, atomic_write)
}

#[tauri::command]
fn history_list(
    app: AppHandle,
    notebook: String,
    note: String,
) -> Result<serde_json::Value, String> {
    let dir = history::note_dir(&history_data(&app)?, &notebook, &note)?;
    Ok(serde_json::json!(history::list(&dir)
        .into_iter()
        .map(|(id, size)| serde_json::json!({ "id": id.to_string(), "size": size }))
        .collect::<Vec<_>>()))
}

#[tauri::command(async)]
fn history_read(
    app: AppHandle,
    notebook: String,
    note: String,
    id: String,
    password: Option<String>,
) -> Result<serde_json::Value, String> {
    let path = history::version_path(
        &history::note_dir(&history_data(&app)?, &notebook, &note)?,
        &id,
    )?;
    grt_parts(&path.to_string_lossy(), password)
}

/// Moves a note's versions with it, or drops them when it goes where none are kept.
#[tauri::command]
fn history_move(app: AppHandle, from: [String; 2], to: Option<[String; 2]>) -> Result<(), String> {
    let data = history_data(&app)?;
    let source = history::note_dir(&data, &from[0], &from[1])?;
    let Some(to) = to else {
        return history::remove(&source);
    };
    let target = history::note_dir(&data, &to[0], &to[1])?;
    if !source.exists() || source == target {
        return Ok(());
    }
    history::remove(&target)?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Cannot create the history folder: {e}"))?;
    }
    fs::rename(&source, &target).map_err(|e| format!("Cannot move the history: {e}"))
}

/// Forgets the versions of one notebook, or of every note when none is named.
#[tauri::command]
fn history_forget(app: AppHandle, notebook: Option<String>) -> Result<(), String> {
    let data = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("No data directory available: {e}"))?;
    match notebook {
        Some(key) => history::remove(&history::notebook_dir(&data, &key)?),
        None => history::remove(&history::root_in(&data)),
    }
}

/// Forgets the versions of every notebook but those named; returns how many notebooks had some.
#[tauri::command]
fn history_prune(app: AppHandle, keep: Vec<String>) -> Result<usize, String> {
    history::prune(&history::root_in(&history_data(&app)?), &keep)
}

// Search.

fn with_index<T>(
    app: &AppHandle,
    state: &State<'_, Index>,
    action: impl FnOnce(&rusqlite::Connection) -> Result<T, String>,
) -> Result<T, String> {
    let mut held = state
        .0
        .lock()
        .map_err(|_| "The index is unavailable".to_string())?;

    if held.is_none() {
        let connection = if is_ephemeral() {
            index::open(None)?
        } else {
            let dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("No data directory available: {e}"))?;
            index::open(Some(&index::path_in(&dir)))?
        };
        *held = Some(connection);
    }

    action(held.as_ref().expect("just opened"))
}

#[tauri::command]
fn index_state(app: AppHandle, state: State<'_, Index>) -> Result<serde_json::Value, String> {
    let rows = with_index(&app, &state, index::state)?;
    Ok(serde_json::json!(rows
        .into_iter()
        .map(|(path, modified)| serde_json::json!({ "path": path, "modified": modified }))
        .collect::<Vec<_>>()))
}

#[tauri::command]
fn index_upsert(
    app: AppHandle,
    state: State<'_, Index>,
    path: String,
    title: String,
    tags: String,
    body: String,
    modified: i64,
) -> Result<(), String> {
    with_index(&app, &state, |connection| {
        index::upsert(connection, &path, &title, &tags, &body, modified)
    })
}

#[tauri::command]
fn index_remove(app: AppHandle, state: State<'_, Index>, path: String) -> Result<(), String> {
    with_index(&app, &state, |connection| index::remove(connection, &path))
}

#[tauri::command]
fn index_purge(app: AppHandle, state: State<'_, Index>) -> Result<(), String> {
    with_index(&app, &state, index::purge)
}

#[tauri::command]
fn index_search(
    app: AppHandle,
    state: State<'_, Index>,
    query: String,
    limit: Option<i64>,
) -> Result<serde_json::Value, String> {
    let hits = with_index(&app, &state, |connection| {
        index::search(connection, &query, limit.unwrap_or(60))
    })?;

    Ok(serde_json::json!(hits
        .into_iter()
        .map(|hit| serde_json::json!({
            "path": hit.path,
            "title": hit.title,
            "tags": hit.tags,
            "snippet": hit.snippet,
        }))
        .collect::<Vec<_>>()))
}

#[tauri::command]
fn index_dump(app: AppHandle, state: State<'_, Index>) -> Result<serde_json::Value, String> {
    let rows = with_index(&app, &state, index::dump)?;
    Ok(serde_json::json!(rows
        .into_iter()
        .map(|(path, title, body, tags)| serde_json::json!({
            "path": path, "title": title, "body": body, "tags": tags,
        }))
        .collect::<Vec<_>>()))
}

/// Empties the index.
#[tauri::command]
fn index_forget(app: AppHandle, state: State<'_, Index>) -> Result<(), String> {
    with_index(&app, &state, index::clear)
}

// Settings and startup.

#[tauri::command]
fn runtime_info(webview: tauri::Webview, app: AppHandle) -> serde_json::Value {
    serde_json::json!({
        "ephemeral": is_ephemeral(),
        "version": env!("CARGO_PKG_VERSION"),
        "initialFile": grt_app::commands::start_file(&webview, initial_file),
        "defaultRoot": default_root(&app).ok().map(|p| p.to_string_lossy().to_string()),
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

/// Deletes the settings **and** the search index.
#[tauri::command]
fn forget_settings(app: AppHandle, state: State<'_, Index>) -> Result<(), String> {
    let path = settings_path(&app)?;
    match fs::remove_file(&path) {
        Ok(()) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Cannot remove {}: {e}", path.display())),
    }

    with_index(&app, &state, index::clear)?;

    if let Ok(dir) = app.path().app_data_dir() {
        let _ = fs::remove_file(index::path_in(&dir));
        history::remove(&history::root_in(&dir))?;
    }

    Ok(())
}

// Atomic writing.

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
        .manage(Index::default())
        .plugin(tauri_plugin_dialog::init())
        .manage(grt_app::everywhere::Everywhere::default())
        .manage(grt_app::spelling::Spelling::default())
        .invoke_handler(tauri::generate_handler![
            grt_app::commands::close_stay,
            grt_app::commands::tab_open,
            grt_app::commands::tab_show,
            grt_app::commands::tab_step,
            grt_app::commands::tab_close,
            grt_app::commands::tab_title,
            grt_app::commands::tab_list,
            grt_app::spelling::spell_check,
            grt_app::spelling::spell_suggest,
            grt_app::spelling::spell_languages,
            grt_app::spelling::spell_added,
            grt_app::spelling::spell_add,
            grt_app::spelling::spell_remove,
            grt_app::everywhere::everywhere_folder,
            grt_app::everywhere::everywhere_search,
            grt_app::everywhere::everywhere_search_locked,
            grt_app::everywhere::everywhere_forget,
            grt_app::commands::set_close_guard,
            grt_app::commands::close_ack,
            grt_app::commands::close_window,
            grt_app::commands::print_page,
            grt_app::commands::read_package,
            grt_app::commands::write_package,
            grt_app::backup::backup_create,
            grt_app::backup::backup_restore,
            grt_app::clipboard::clipboard_write,
            grt_app::clipboard::clipboard_read,
            read_file,
            write_file_atomic,
            file_exists,
            read_archive,
            check_vault,
            read_vault,
            create_folder,
            rename_entry,
            delete_entry,
            read_grt,
            read_resource,
            write_grt,
            index_state,
            index_upsert,
            index_remove,
            index_purge,
            index_search,
            index_dump,
            index_forget,
            history_save,
            history_list,
            history_read,
            history_move,
            history_forget,
            history_prune,
            runtime_info,
            read_settings,
            write_settings,
            forget_settings
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn a_vault_whose_folders_link_back_to_themselves_is_read_once() {
        let root = std::env::temp_dir().join(format!("grt-notes-loop-{}", std::process::id()));
        let inner = root.join("Projects");
        fs::create_dir_all(&inner).unwrap();
        fs::write(inner.join("Note.md"), "x").unwrap();
        for name in ["again", "and again"] {
            std::os::unix::fs::symlink(&root, inner.join(name)).unwrap();
        }
        let start = std::time::Instant::now();
        let vault = read_vault(root.to_string_lossy().to_string()).unwrap();
        assert!(start.elapsed() < std::time::Duration::from_secs(5));
        assert_eq!(vault["notebooks"].as_array().unwrap().len(), 2);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_note_taken_out_of_the_index_leaves_no_words_in_its_file() {
        let dir = std::env::temp_dir().join(format!("grt-notes-purge-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = index::path_in(&dir);
        {
            let connection = index::open(Some(&path)).unwrap();
            for i in 0..50 {
                index::upsert(
                    &connection,
                    &format!("/n/{i}.grt"),
                    "filler",
                    "",
                    &"ordinary words ".repeat(40),
                    1,
                )
                .unwrap();
            }
            index::upsert(
                &connection,
                "/secret.grt",
                "Diagnosi",
                "",
                "zebrafishsecret medical results",
                1,
            )
            .unwrap();
            index::remove(&connection, "/secret.grt").unwrap();
            index::purge(&connection).unwrap();
        }
        let bytes = fs::read(&path).unwrap();
        assert!(!bytes.windows(15).any(|w| w == b"zebrafishsecret"));
        assert!(!bytes.windows(8).any(|w| w == b"Diagnosi"));
        fs::remove_dir_all(&dir).unwrap();
    }
}
