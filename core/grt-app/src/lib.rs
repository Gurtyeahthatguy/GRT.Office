//! What every GRT program's backend shares: the close guard, recovery copies and packages.

pub mod backup;
pub mod clipboard;
pub mod close;
pub mod commands;
pub mod disk;
#[cfg(feature = "everywhere")]
pub mod everywhere;
#[cfg(feature = "hyphenation")]
pub mod hyphenation;
#[cfg(any(feature = "spelling", feature = "hyphenation"))]
mod br;
#[cfg(feature = "writing-tools")]
mod gz;
#[cfg(feature = "spelling")]
pub mod spelling;
#[cfg(feature = "writing-tools")]
pub mod wordtools;
pub mod notes_graph;
pub mod package;
pub mod print;
pub mod recovery;
pub mod settings;
pub mod snapshot;
pub mod style;
pub mod tabs;
pub mod templates;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Instant;

use tauri::{AppHandle, Emitter, EventTarget, Manager, Runtime, Window, WindowEvent};

/// The event the page receives when the user asks to close a window it holds.
pub const CLOSE_REQUESTED: &str = "grt://close-requested";

/// The document window; other windows, such as a presenter view, close freely.
const MAIN: &str = "main";

/// Run once at start-up by every program: GTK keeps no list of recently used files for it,
/// since GRT leaves no recents; the file chooser and the print-to-file printer would add to it.
pub fn setup<R: Runtime>(app: &mut tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    app.manage(Tabs::default());
    forget_recent_files();
    style::follow_desktop();
    Ok(())
}

/// Turns GTK's list of recently used files off for this process.
pub fn forget_recent_files() {
    #[cfg(target_os = "linux")]
    {
        use gtk::prelude::*;
        if let Some(settings) = gtk::Settings::default() {
            settings.set_gtk_recent_files_enabled(false);
            settings.set_gtk_recent_files_max_age(0);
        }
    }
}

/// Whether the program was started with `--ephemeral`.
pub fn is_ephemeral() -> bool {
    std::env::args().any(|arg| arg == "--ephemeral")
}

/// The close guard of each tab, managed by every program that keeps documents.
#[derive(Default)]
pub struct CloseGuard(Mutex<HashMap<String, close::Guard>>);

/// The recovery slot of each tab, claimed on first use.
#[derive(Default)]
pub struct Recovery(Mutex<HashMap<String, recovery::Slot>>);

/// The tabs of the document window.
#[derive(Default)]
pub struct Tabs(Mutex<tabs::Strip>);

/// Handles the main window's close request and its destruction.
pub fn on_window_event<R: Runtime>(window: &Window<R>, event: &WindowEvent) {
    if window.label() != MAIN {
        return;
    }
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            if let Some(label) = next_to_ask(window) {
                api.prevent_close();
                lock(&window.state::<Tabs>().0).closing = true;
                ask_to_close(window, &label);
            }
        }
        WindowEvent::Destroyed => {
            if let Some(state) = window.try_state::<Recovery>() {
                release_all(&state);
            }
        }
        _ => {}
    }
}

/// The first tab, the one in front first, whose unsaved work must be asked about before the window closes.
pub(crate) fn next_to_ask<R: Runtime>(window: &Window<R>) -> Option<String> {
    let guards = window.try_state::<CloseGuard>()?;
    let tabs = window.state::<Tabs>();
    let order = {
        let mut strip = lock(&tabs.0);
        let mut order = strip.labels();
        if let Some(active) = strip.active() {
            order.retain(|label| label != &active);
            order.insert(0, active);
        }
        order
    };
    let now = Instant::now();
    let mut guards = lock(&guards.0);
    // Only the tab asked is marked as asked; one whose page stopped answering is let go, as a single window is.
    order
        .into_iter()
        .find(|label| guards.get_mut(label).is_some_and(|guard| guard.request(now) == close::Decision::Ask))
}

/// Brings a tab to the front and asks its page to close.
pub(crate) fn ask_to_close<R: Runtime>(window: &Window<R>, label: &str) {
    tabs_show(window, label);
    let _ = window.emit_to(EventTarget::webview(label), CLOSE_REQUESTED, ());
}

/// Shows one tab and hides the others, and tells every page.
pub(crate) fn tabs_show<R: Runtime>(window: &Window<R>, label: &str) {
    let state = window.state::<Tabs>();
    let (labels, title, described) = {
        let mut strip = lock(&state.0);
        if !strip.activate(label) {
            return;
        }
        (strip.labels(), strip.title_of(label), strip.describe())
    };
    let app = window.app_handle();
    if let Some(front) = app.get_webview(label) {
        let _ = front.show();
        let _ = front.set_focus();
    }
    for other in labels.iter().filter(|other| *other != label) {
        if let Some(webview) = app.get_webview(other) {
            let _ = webview.hide();
        }
    }
    if !title.is_empty() {
        let _ = window.set_title(&title);
    }
    let _ = app.emit(tabs::TABS_CHANGED, described);
}

pub(crate) fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Gives up one tab's recovery slot.
pub(crate) fn release(state: &Recovery, label: &str) {
    if let Some(slot) = lock(&state.0).remove(label) {
        let _ = recovery::release(slot);
    }
}

/// Gives up every tab's recovery slot, as the window goes.
pub(crate) fn release_all(state: &Recovery) {
    for (_, slot) in lock(&state.0).drain() {
        let _ = recovery::release(slot);
    }
}

pub(crate) fn recovery_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map(|dir| dir.join("recovery"))
        .map_err(|e| format!("No cache directory available: {e}"))
}
