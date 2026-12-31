//! The clipboard read for a Paste button: the page cannot read it itself, so the program does, only when asked.

use tauri::{Runtime, Webview};

const MAX_TEXT: usize = 20 * 1024 * 1024;

/// The text and HTML on the clipboard, or its picture when it holds nothing else, read on the main thread where GTK keeps it.
#[tauri::command]
pub async fn clipboard_read<R: Runtime>(webview: Webview<R>) -> Result<serde_json::Value, String> {
    #[cfg(target_os = "linux")]
    {
        let (send, wait) = std::sync::mpsc::channel::<(Option<String>, Option<String>, Option<Vec<u8>>)>();
        webview
            .with_webview(move |_| {
                let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
                let text = Some(())
                    .filter(|()| clipboard.wait_is_text_available())
                    .and_then(|()| clipboard.wait_for_text())
                    .map(|t| t.to_string());
                let html_kind = gtk::gdk::Atom::intern("text/html");
                let html = Some(html_kind)
                    .filter(|kind| clipboard.wait_is_target_available(kind))
                    .and_then(|kind| clipboard.wait_for_contents(&kind))
                    .map(|data| String::from_utf8_lossy(&data.data()).into_owned());
                // A picture alone, such as a screenshot, comes as a PNG.
                let picture = if text.is_none() && html.is_none() {
                    clipboard
                        .wait_for_image()
                        .and_then(|p| p.save_to_bufferv("png", &[]).ok())
                } else {
                    None
                };
                let _ = send.send((text, html, picture));
            })
            .map_err(|e| e.to_string())?;
        let (text, html, picture) = wait
            .recv_timeout(std::time::Duration::from_secs(5))
            .map_err(|_| "The clipboard did not answer".to_string())?;
        let cut = |s: Option<String>| s.filter(|s| s.len() <= MAX_TEXT);
        let picture = picture.filter(|p| p.len() <= MAX_TEXT);
        Ok(serde_json::json!({ "text": cut(text), "html": cut(html), "picture": picture.map(|p| gtk::glib::base64_encode(&p).to_string()) }))
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = webview;
        Err("Paste with Ctrl+V here".to_string())
    }
}

/// Puts text, and its HTML when given, on the clipboard for a command that copies, on the main thread where GTK keeps it.
#[tauri::command]
pub async fn clipboard_write<R: Runtime>(webview: Webview<R>, text: String, html: Option<String>) -> Result<(), String> {
    if text.len() > MAX_TEXT || html.as_ref().is_some_and(|h| h.len() > MAX_TEXT) {
        return Err("Too much text for the clipboard".to_string());
    }
    #[cfg(target_os = "linux")]
    {
        let (send, wait) = std::sync::mpsc::channel::<()>();
        webview
            .with_webview(move |_| {
                let clipboard = gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD);
                match html {
                    None => clipboard.set_text(&text),
                    Some(html) => {
                        let kind = |name: &str, info| gtk::TargetEntry::new(name, gtk::TargetFlags::empty(), info);
                        let kinds = [kind("text/html", 1), kind("UTF8_STRING", 0), kind("text/plain;charset=utf-8", 0), kind("text/plain", 0), kind("STRING", 0)];
                        clipboard.set_with_data(&kinds, move |_, asked, info| {
                            if info == 1 {
                                asked.set(&gtk::gdk::Atom::intern("text/html"), 8, html.as_bytes());
                            } else {
                                asked.set_text(&text);
                            }
                        });
                    }
                }
                clipboard.store();
                let _ = send.send(());
            })
            .map_err(|e| e.to_string())?;
        wait.recv_timeout(std::time::Duration::from_secs(5)).map_err(|_| "The clipboard did not answer".to_string())
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (webview, text, html);
        Err("Copy with Ctrl+C here".to_string())
    }
}
