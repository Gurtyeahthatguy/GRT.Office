//! A picture of part of the window as WebKitGTK draws it, for exporting a page as an image.

use tauri::{Runtime, Webview};

/// The pixels of a rectangle of the visible window, given in CSS pixels: its width and height as little-endian words, then RGBA rows.
pub fn snapshot<R: Runtime>(webview: &Webview<R>, x: f64, y: f64, width: f64, height: f64) -> Result<Vec<u8>, String> {
    #[cfg(target_os = "linux")]
    {
        let (done, wait) = std::sync::mpsc::channel::<Result<Vec<u8>, String>>();
        webview
            .with_webview(move |platform| linux::snapshot(&platform.inner(), x, y, width, height, done))
            .map_err(|e| e.to_string())?;
        wait.recv_timeout(std::time::Duration::from_secs(30))
            .map_err(|_| "The picture of the page took too long".to_string())?
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = (webview, x, y, width, height);
        Err("Pictures of pages are not available here".to_string())
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use gtk::cairo::{Context, Format, ImageSurface, Surface};
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebView, WebViewExt};

    /// Largest side of a picture, in device pixels.
    const LIMIT: f64 = 16384.0;

    pub fn snapshot(webview: &WebView, x: f64, y: f64, width: f64, height: f64, done: std::sync::mpsc::Sender<Result<Vec<u8>, String>>) {
        webview.snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&gtk::gio::Cancellable>, move |result| {
            let picture = result
                .map_err(|e| format!("The page could not be pictured: {e}"))
                .and_then(|surface| crop(&surface, x, y, width, height));
            let _ = done.send(picture);
        });
    }

    fn crop(surface: &Surface, x: f64, y: f64, width: f64, height: f64) -> Result<Vec<u8>, String> {
        let (scale, _) = surface.device_scale();
        let (w, h) = ((width * scale).ceil(), (height * scale).ceil());
        if !(w >= 1.0 && h >= 1.0 && w <= LIMIT && h <= LIMIT) {
            return Err("The picture has no size, or too large a one".to_string());
        }
        let (w, h) = (w as i32, h as i32);
        let out = ImageSurface::create(Format::ARgb32, w, h).map_err(|e| e.to_string())?;
        out.set_device_scale(scale, scale);
        {
            // White under the page, as paper is; the cairo context is dropped before the pixels are read.
            let ctx = Context::new(&out).map_err(|e| e.to_string())?;
            ctx.set_source_rgb(1.0, 1.0, 1.0);
            ctx.paint().map_err(|e| e.to_string())?;
            ctx.set_source_surface(surface, -x, -y).map_err(|e| e.to_string())?;
            ctx.paint().map_err(|e| e.to_string())?;
        }
        out.flush();
        let stride = out.stride() as usize;
        let (w, h) = (w as usize, h as usize);
        let mut bytes = Vec::with_capacity(8 + w * h * 4);
        bytes.extend_from_slice(&(w as u32).to_le_bytes());
        bytes.extend_from_slice(&(h as u32).to_le_bytes());
        out.with_data(|data| {
            for row in 0..h {
                for col in 0..w {
                    let at = row * stride + col * 4;
                    // Cairo keeps each pixel as one native-endian word, alpha red green blue; on white every pixel is opaque.
                    let pixel = u32::from_ne_bytes([data[at], data[at + 1], data[at + 2], data[at + 3]]);
                    bytes.extend_from_slice(&[(pixel >> 16) as u8, (pixel >> 8) as u8, pixel as u8, 255]);
                }
            }
        })
        .map_err(|e| e.to_string())?;
        Ok(bytes)
    }
}
