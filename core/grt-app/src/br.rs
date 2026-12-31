//! Dictionaries kept in brotli inside the program, which Tauri's own decoder opens the first time they are needed.

use std::io::Read;

/// The text of a brotli file built into the program; the size is bounded so a damaged build cannot run away.
pub fn text(bytes: &[u8]) -> Result<String, String> {
    let mut out = String::new();
    brotli_decompressor::Decompressor::new(bytes, 4096)
        .take(64 << 20)
        .read_to_string(&mut out)
        .map_err(|e| format!("A dictionary could not be read: {e}"))?;
    Ok(out)
}
