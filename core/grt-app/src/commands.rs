//! The commands every program registers.

use std::path::Path;

use grt_container::encryption::Protection;
use percent_encoding::percent_decode_str;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, PhysicalPosition, Runtime, State, Webview, WebviewBuilder, WebviewUrl};

use tauri::Manager;

use crate::{
    ask_to_close, is_ephemeral, lock, next_to_ask, package, recovery, recovery_dir, release, release_all, tabs,
    tabs_show, templates, CloseGuard, Recovery, Tabs,
};

/// Holds this tab open while it has unsaved work, or lets it go.
#[tauri::command]
pub fn set_close_guard<R: Runtime>(webview: Webview<R>, guard: State<'_, CloseGuard>, held: bool) {
    lock(&guard.0).entry(webview.label().to_string()).or_default().hold(held);
}

/// The page received a close request and is dealing with it.
#[tauri::command]
pub fn close_ack<R: Runtime>(webview: Webview<R>, guard: State<'_, CloseGuard>) {
    lock(&guard.0).entry(webview.label().to_string()).or_default().answer();
}

/// The person chose to keep the document: a window closing tab by tab stops here.
#[tauri::command]
pub fn close_stay<R: Runtime>(webview: Webview<R>) {
    if let Some(tabs) = webview.try_state::<Tabs>() {
        lock(&tabs.0).closing = false;
    }
}

/// Closes this tab, giving up its recovery slot first; the last tab closes the window.
#[tauri::command]
pub fn close_window<R: Runtime>(webview: Webview<R>, state: State<'_, Recovery>) -> Result<(), String> {
    let window = webview.window();
    let label = webview.label().to_string();
    let tabs = webview.state::<Tabs>();
    if lock(&tabs.0).len() <= 1 {
        release_all(&state);
        return window.destroy().map_err(|e| format!("Cannot close the window: {e}"));
    }
    release(&state, &label);
    if let Some(guards) = webview.try_state::<CloseGuard>() {
        lock(&guards.0).remove(&label);
    }
    let (next, closing) = {
        let mut strip = lock(&tabs.0);
        (strip.remove(&label), strip.closing)
    };
    webview.close().map_err(|e| format!("Cannot close the tab: {e}"))?;
    {
        use tauri::Emitter;
        let _ = webview.app_handle().emit_to(tauri::EventTarget::App, tabs::TAB_CLOSED, &label);
    }
    if closing {
        // The window is closing: the next tab with unsaved work is asked, or the window goes.
        return match next_to_ask(&window) {
            Some(other) => {
                ask_to_close(&window, &other);
                Ok(())
            }
            None => {
                release_all(&state);
                window.destroy().map_err(|e| format!("Cannot close the window: {e}"))
            }
        };
    }
    let front = next.or_else(|| lock(&tabs.0).active());
    if let Some(front) = front {
        tabs_show(&window, &front);
    }
    Ok(())
}

/// Opens a new tab, empty or with a file, after the one in front, and brings it to the front.
#[tauri::command]
pub async fn tab_open<R: Runtime>(webview: Webview<R>, path: Option<String>) -> Result<(), String> {
    let window = webview.window();
    let label = lock(&webview.state::<Tabs>().0)
        .add(path)
        .ok_or_else(|| format!("A window holds at most {} tabs", tabs::MOST))?;
    let size = window.inner_size().map_err(|e| format!("Cannot open a tab: {e}"))?;
    let builder = WebviewBuilder::new(&label, WebviewUrl::App("index.html".into()));
    if let Err(e) = window.add_child(builder, PhysicalPosition::new(0, 0), size) {
        lock(&webview.state::<Tabs>().0).remove(&label);
        return Err(format!("Cannot open a tab: {e}"));
    }
    tabs_show(&window, &label);
    Ok(())
}

/// Brings a tab to the front.
#[tauri::command]
pub fn tab_show<R: Runtime>(webview: Webview<R>, label: String) {
    tabs_show(&webview.window(), &label);
}

/// Brings the next or the previous tab to the front.
#[tauri::command]
pub fn tab_step<R: Runtime>(webview: Webview<R>, forward: bool) {
    let next = lock(&webview.state::<Tabs>().0).step(forward);
    if let Some(next) = next {
        tabs_show(&webview.window(), &next);
    }
}

/// Closes a tab: one with unsaved work is brought to the front and asked first.
#[tauri::command]
pub fn tab_close<R: Runtime>(webview: Webview<R>, label: String) -> Result<(), String> {
    let window = webview.window();
    let held = match webview.try_state::<CloseGuard>() {
        Some(guards) => lock(&guards.0).get(&label).is_some_and(crate::close::Guard::is_held),
        None => false,
    };
    if held {
        ask_to_close(&window, &label);
        return Ok(());
    }
    match webview.app_handle().get_webview(&label) {
        Some(other) => close_window(other, webview.state::<Recovery>()),
        None => Ok(()),
    }
}

/// Records the title a tab's page shows; the one in front names the window.
#[tauri::command]
pub fn tab_title<R: Runtime>(webview: Webview<R>, title: String) {
    let window = webview.window();
    let tabs = webview.state::<Tabs>();
    let (front, described) = {
        let mut strip = lock(&tabs.0);
        (strip.title(webview.label(), &title), strip.describe())
    };
    if front && !title.is_empty() {
        let _ = window.set_title(&title);
    }
    use tauri::Emitter;
    let _ = webview.app_handle().emit(tabs::TABS_CHANGED, described);
}

/// The tabs of the window, the one in front, and which one is asking.
#[tauri::command]
pub fn tab_list<R: Runtime>(webview: Webview<R>) -> serde_json::Value {
    let mut described = lock(&webview.state::<Tabs>().0).describe();
    described["me"] = serde_json::Value::String(webview.label().to_string());
    described
}

/// The file a page opens with: the one on the command line for the first tab, the one it was opened for in others.
pub fn start_file<R: Runtime>(webview: &Webview<R>, command_line: impl FnOnce() -> Option<String>) -> Option<String> {
    if webview.label() == tabs::FIRST {
        return command_line();
    }
    lock(&webview.state::<Tabs>().0).take_file(webview.label())
}

/// Claims this program's slot and returns where its copy goes, or nothing in
/// ephemeral mode, which never writes one.
#[tauri::command]
pub fn recovery_begin<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    state: State<'_, Recovery>,
    extension: String,
) -> Result<Option<serde_json::Value>, String> {
    if is_ephemeral() {
        return Ok(None);
    }
    let mut held = lock(&state.0);
    let label = webview.label().to_string();
    if !held.contains_key(&label) {
        let slot = recovery::begin(&recovery_dir(&app)?, &extension)
            .map_err(|e| format!("Cannot prepare a recovery copy: {e}"))?;
        held.insert(label.clone(), slot);
    }
    let slot = held.get(&label).expect("claimed above");
    Ok(Some(serde_json::json!({
        "id": slot.id,
        "path": slot.data.to_string_lossy(),
    })))
}

/// Records which document the copy holds, once the copy is written.
#[tauri::command]
pub fn recovery_saved<R: Runtime>(
    webview: Webview<R>,
    state: State<'_, Recovery>,
    meta: serde_json::Value,
) -> Result<(), String> {
    match lock(&state.0).get(webview.label()) {
        Some(slot) => recovery::note(slot, &meta).map_err(|e| format!("Cannot note the recovery copy: {e}")),
        None => Ok(()),
    }
}

/// Deletes this program's copy, after a save or when changes are thrown away.
#[tauri::command]
pub fn recovery_discard<R: Runtime>(webview: Webview<R>, state: State<'_, Recovery>) -> Result<(), String> {
    match lock(&state.0).get(webview.label()) {
        Some(slot) => recovery::discard(slot).map_err(|e| format!("Cannot remove the recovery copy: {e}")),
        None => Ok(()),
    }
}

/// Copies left by runs of this program that ended without closing properly.
#[tauri::command]
pub fn recovery_list<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    state: State<'_, Recovery>,
) -> Result<Vec<serde_json::Value>, String> {
    if is_ephemeral() {
        return Ok(Vec::new());
    }
    // Other tabs' slots are locked by this program, so they never show as left behind.
    let own = lock(&state.0).get(webview.label()).map(|slot| slot.id.clone());
    let found = recovery::orphans(&recovery_dir(&app)?, own.as_deref())
        .map_err(|e| format!("Cannot look for recovery copies: {e}"))?;
    Ok(found
        .into_iter()
        .map(|orphan| {
            serde_json::json!({
                "id": orphan.id,
                "path": orphan.data.to_string_lossy(),
                "meta": orphan.meta,
            })
        })
        .collect())
}

/// Deletes a copy left by an earlier run.
#[tauri::command]
pub fn recovery_remove<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    state: State<'_, Recovery>,
    id: String,
) -> Result<(), String> {
    let own = lock(&state.0).get(webview.label()).map(|slot| slot.id.clone());
    recovery::remove(&recovery_dir(&app)?, &id, own.as_deref())
        .map_err(|e| format!("Cannot remove the recovery copy: {e}"))
}

/// Reads a ZIP package (ODF, OOXML, .grt) whole, as one raw block, opening it with the password if it has one;
/// with `packed`, large parts come still deflated, for the page to inflate.
#[tauri::command(async)]
pub fn read_package<R: Runtime>(webview: Webview<R>, path: String, password: Option<String>, packed: Option<bool>) -> Result<Response, String> {
    let block = package::read_block_packed(Path::new(&path), password.as_deref(), packed.unwrap_or(false))
        .map_err(|e| if e.starts_with("grt:") { e } else { format!("Cannot read {path}: {e}") })?;
    crate::disk::opened(webview.label(), Path::new(&path));
    Ok(Response::new(block))
}

fn header(request: &Request<'_>, name: &str) -> Result<Option<String>, String> {
    let Some(value) = request.headers().get(name) else { return Ok(None) };
    let raw = value.to_str().map_err(|e| format!("Malformed {name}: {e}"))?;
    percent_decode_str(raw)
        .decode_utf8()
        .map(|text| Some(text.to_string()))
        .map_err(|e| format!("{name} is not valid UTF-8: {e}"))
}

/// Writes a ZIP package from a raw block, its path in `x-grt-path`, sealed with `x-grt-protection` and `x-grt-password` when they are given.
#[tauri::command(async)]
pub fn write_package<R: Runtime>(webview: Webview<R>, request: Request<'_>) -> Result<(), String> {
    let path = header(&request, "x-grt-path")?.ok_or_else(|| "Missing destination path".to_string())?;
    crate::disk::before_write(webview.label(), Path::new(&path), crate::disk::overwrite_asked(&request))?;
    let protection = header(&request, "x-grt-protection")?;
    let password = header(&request, "x-grt-password")?;
    let seal = match (protection.as_deref(), password.as_deref()) {
        (Some(kind), Some(password)) if !password.is_empty() => {
            let kind = Protection::from_name(kind).ok_or_else(|| format!("Unknown protection {kind}"))?;
            Some((kind, password))
        }
        _ => None,
    };
    let InvokeBody::Raw(block) = request.body() else {
        return Err("Expected a raw byte payload, got JSON".to_string());
    };
    package::write_block(Path::new(&path), block, seal).map_err(|e| if e.starts_with("grt:") { e } else { format!("Cannot write {path}: {e}") })?;
    crate::disk::written(webview.label(), Path::new(&path));
    Ok(())
}

/// Opens a ZIP the page holds, such as a version kept inside a document, as a block.
#[tauri::command(async)]
pub fn unzip_block(request: Request<'_>) -> Result<Response, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected a raw byte payload, got JSON".to_string());
    };
    package::zip_block(bytes, None).map(Response::new).map_err(|e| if e.starts_with("grt:") { "A version kept in the document is sealed".to_string() } else { e })
}

/// Makes the ZIP of a block without writing it, for a version kept inside a document.
#[tauri::command(async)]
pub fn zip_block(request: Request<'_>) -> Result<Response, String> {
    let InvokeBody::Raw(block) = request.body() else {
        return Err("Expected a raw byte payload, got JSON".to_string());
    };
    package::block_zip(block).map(Response::new)
}

/// Reads a PDF in the clear, opening it with the password if it has one.
#[tauri::command(async)]
pub fn read_pdf<R: Runtime>(webview: Webview<R>, path: String, password: Option<String>) -> Result<Response, String> {
    let bytes = package::read_pdf(Path::new(&path), password.as_deref())?;
    crate::disk::opened(webview.label(), Path::new(&path));
    Ok(Response::new(bytes))
}

/// Writes a PDF from raw bytes, its path in `x-grt-path`, sealed when `x-grt-password` is given.
#[tauri::command(async)]
pub fn write_pdf<R: Runtime>(webview: Webview<R>, request: Request<'_>) -> Result<(), String> {
    let path = header(&request, "x-grt-path")?.ok_or_else(|| "Missing destination path".to_string())?;
    crate::disk::before_write(webview.label(), Path::new(&path), crate::disk::overwrite_asked(&request))?;
    let password = header(&request, "x-grt-password")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("Expected a raw byte payload, got JSON".to_string());
    };
    package::write_pdf(Path::new(&path), bytes, password.as_deref())?;
    crate::disk::written(webview.label(), Path::new(&path));
    Ok(())
}

/// Prints the page straight to a PDF file, on paper of the given width and height in millimetres.
#[tauri::command]
pub async fn print_to_pdf<R: Runtime>(webview: Webview<R>, width: f64, height: f64, path: String) -> Result<(), String> {
    if !(width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0) {
        return Err("The paper has no size".to_string());
    }
    crate::print::print_to_pdf(&webview, width, height, Path::new(&path))
}

/// A picture of a rectangle of the window, in CSS pixels, for exporting a page as an image.
#[tauri::command]
pub async fn snapshot_view<R: Runtime>(webview: Webview<R>, x: f64, y: f64, width: f64, height: f64) -> Result<Response, String> {
    if ![x, y, width, height].iter().all(|v| v.is_finite()) || width <= 0.0 || height <= 0.0 {
        return Err("The picture has no size".to_string());
    }
    crate::snapshot::snapshot(&webview, x, y, width, height).map(Response::new)
}

/// Prints the page, on paper of the given width and height in millimetres.
#[tauri::command]
pub async fn print_page<R: Runtime>(webview: Webview<R>, width: f64, height: f64) -> Result<(), String> {
    if !(width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0) {
        return Err("The paper has no size".to_string());
    }
    crate::print::print(&webview, width, height).map_err(|e| format!("Cannot print: {e}"))
}

/// The templates folder, Templates in the user's Documents, and the templates in it with one of the extensions given.
#[tauri::command(async)]
pub fn list_templates<R: Runtime>(app: AppHandle<R>, extensions: Vec<String>) -> Result<serde_json::Value, String> {
    let folder = app.path().document_dir().map_err(|e| format!("No Documents folder: {e}"))?.join("Templates");
    let items = templates::list(&folder, &extensions);
    Ok(serde_json::json!({ "folder": folder.to_string_lossy(), "items": items }))
}

/// Makes the templates folder if it is not there, and says where it is.
#[tauri::command(async)]
pub fn templates_folder<R: Runtime>(app: AppHandle<R>) -> Result<String, String> {
    let folder = app.path().document_dir().map_err(|e| format!("No Documents folder: {e}"))?.join("Templates");
    std::fs::create_dir_all(&folder).map_err(|e| format!("Cannot make {}: {e}", folder.display()))?;
    Ok(folder.to_string_lossy().into_owned())
}
