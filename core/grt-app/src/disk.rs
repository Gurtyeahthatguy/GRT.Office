//! What each tab last read or wrote of each file, so a save over a file another window or program changed since asks first,
//! and the temporary files a write cut short by a crash left beside a document.

use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

/// The error a write gives back when the file changed on disk since this tab read or wrote it.
pub const CHANGED: &str = "grt:changed-on-disk";

/// The error a write of a new file gives back when its name is taken already.
pub const TAKEN: &str = "grt:name-taken";

/// The most files remembered at once; past it the oldest knowledge is dropped, and a save no longer asks.
const MOST: usize = 10_000;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
struct Stamp {
    modified: Option<SystemTime>,
    len: u64,
}

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = fs::metadata(path).ok()?;
    Some(Stamp { modified: meta.modified().ok(), len: meta.len() })
}

type Key = (String, PathBuf);
static STAMPS: Mutex<Option<HashMap<Key, Stamp>>> = Mutex::new(None);

fn remember(label: &str, path: &Path) {
    let Some(now) = stamp(path) else { return };
    let mut held = STAMPS.lock().unwrap_or_else(|e| e.into_inner());
    let map = held.get_or_insert_with(HashMap::new);
    if map.len() >= MOST {
        map.clear();
    }
    map.insert((label.to_string(), path.to_path_buf()), now);
}

/// The largest file read whole into a window, which holds it again as it opens it.
const LARGEST: u64 = 1 << 30;

/// A file's bytes, refused by its size before any of it is read.
pub fn read_whole(path: &str) -> Result<Vec<u8>, String> {
    let cannot = |e: std::io::Error| format!("Cannot read {path}: {e}");
    if fs::metadata(path).map_err(cannot)?.len() > LARGEST {
        return Err(format!("Cannot read {path}: it is larger than 1 GB"));
    }
    fs::read(path).map_err(cannot)
}

/// Called after a tab reads a file: remembers it as it is, and clears stray temporary writes from its folder.
pub fn opened(label: &str, path: &Path) {
    remember(label, path);
    sweep_stray_writes(path);
}

/// Called before a tab writes a file: refuses with [`CHANGED`] when the file changed since the tab last read or wrote it, unless told to write over it.
pub fn before_write(label: &str, path: &Path, overwrite: bool) -> Result<(), String> {
    if overwrite {
        return Ok(());
    }
    let held = STAMPS.lock().unwrap_or_else(|e| e.into_inner());
    let Some(known) = held.as_ref().and_then(|map| map.get(&(label.to_string(), path.to_path_buf()))) else { return Ok(()) };
    match stamp(path) {
        Some(now) if now != *known => Err(CHANGED.to_string()),
        _ => Ok(()),
    }
}

/// Takes a name for a new file, refusing with [`TAKEN`] when a file has it already; the empty file it makes is replaced by the write.
pub fn claim(path: &Path) -> Result<(), String> {
    match fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err(TAKEN.to_string()),
        Err(e) => Err(format!("Cannot create {}: {e}", path.display())),
    }
}

/// Whether the page said the file is a new one, never to be written over another.
pub fn new_asked(request: &tauri::ipc::Request<'_>) -> bool {
    request.headers().get("x-grt-new").is_some_and(|v| v.as_bytes() == b"1")
}

/// Whether the page said to write over a file that changed on disk since it read it.
pub fn overwrite_asked(request: &tauri::ipc::Request<'_>) -> bool {
    request.headers().get("x-grt-overwrite").is_some_and(|v| v.as_bytes() == b"1")
}

/// Called after a tab writes a file, so its own save is not taken for someone else's.
pub fn written(label: &str, path: &Path) {
    remember(label, path);
}

/// Folders already cleared in this run.
static SWEPT: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);

/// The process id in a temporary write's name, `.grt-write-<pid>-<n>`.
fn stray_pid(name: &str) -> Option<u32> {
    let (pid, n) = name.strip_prefix(".grt-write-")?.split_once('-')?;
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if !digits(pid) || !digits(n) {
        return None;
    }
    pid.parse().ok()
}

/// A temporary write is abandoned when it has been still for a minute and its program is gone, or for an hour where that cannot be told.
fn abandoned(pid: u32, age: Duration) -> bool {
    if age > Duration::from_secs(3600) {
        return true;
    }
    if age < Duration::from_secs(60) || pid == std::process::id() {
        return false;
    }
    if cfg!(target_os = "linux") {
        return !Path::new(&format!("/proc/{pid}")).exists();
    }
    false
}

/// Removes the temporary files a crash left beside a document, once per folder and run; a write still going on is never touched.
pub fn sweep_stray_writes(document: &Path) {
    let dir = match document.parent() {
        Some(dir) if !dir.as_os_str().is_empty() => dir,
        _ => Path::new("."),
    };
    {
        let mut swept = SWEPT.lock().unwrap_or_else(|e| e.into_inner());
        if !swept.get_or_insert_with(HashSet::new).insert(dir.to_path_buf()) {
            return;
        }
    }
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(pid) = name.to_str().and_then(stray_pid) else { continue };
        // The entry's own kind, without following a link: only plain files go.
        let Ok(kind) = entry.file_type() else { continue };
        if !kind.is_file() {
            continue;
        }
        let age = entry.metadata().ok().and_then(|m| m.modified().ok()).and_then(|t| t.elapsed().ok()).unwrap_or_default();
        if abandoned(pid, age) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("grt-disk-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_save_over_a_file_changed_since_asks_first() {
        let dir = scratch("changed");
        let file = dir.join("a.txt");
        fs::write(&file, b"one").unwrap();
        opened("tab-1", &file);
        opened("tab-2", &file);
        assert!(before_write("tab-1", &file, false).is_ok());
        fs::write(&file, b"one and two").unwrap();
        written("tab-1", &file);
        // The other tab read the file before this save, so its own save asks.
        assert_eq!(before_write("tab-2", &file, false), Err(CHANGED.to_string()));
        assert!(before_write("tab-2", &file, true).is_ok());
        assert!(before_write("tab-1", &file, false).is_ok());
        // A file the tab never read is written without asking.
        assert!(before_write("tab-3", &file, false).is_ok());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_new_file_never_takes_a_name_in_use() {
        let dir = scratch("claim");
        let file = dir.join("a.md");
        assert!(claim(&file).is_ok());
        fs::write(&file, b"mine").unwrap();
        assert_eq!(claim(&file), Err(TAKEN.to_string()));
        assert_eq!(fs::read(&file).unwrap(), b"mine");
        assert_ne!(claim(&dir.join("none/a.md")), Err(TAKEN.to_string()));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn only_abandoned_temporary_writes_go() {
        assert_eq!(stray_pid(".grt-write-123-4"), Some(123));
        for name in [".grt-write-123", ".grt-write--4", ".grt-write-1x-2", "grt-write-1-2", ".grt-write-1-2.odt"] {
            assert_eq!(stray_pid(name), None, "{name}");
        }
        let me = std::process::id();
        assert!(!abandoned(me, Duration::from_secs(120)));
        assert!(!abandoned(u32::MAX - 1, Duration::from_secs(5)));
        assert!(abandoned(me, Duration::from_secs(7200)));
        if cfg!(target_os = "linux") {
            assert!(abandoned(u32::MAX - 1, Duration::from_secs(120)));
        }
        let dir = scratch("sweep");
        let doc = dir.join("doc.odt");
        fs::write(&doc, b"doc").unwrap();
        let fresh = dir.join(format!(".grt-write-{me}-0"));
        fs::write(&fresh, b"x").unwrap();
        let old = dir.join(".grt-write-1-0");
        fs::write(&old, b"x").unwrap();
        let hour_ago = SystemTime::now() - Duration::from_secs(7200);
        fs::File::options().write(true).open(&old).unwrap().set_modified(hour_ago).unwrap();
        fs::create_dir(dir.join(".grt-write-2-0")).unwrap();
        sweep_stray_writes(&doc);
        assert!(!old.exists());
        assert!(fresh.exists());
        assert!(doc.exists());
        assert!(dir.join(".grt-write-2-0").is_dir());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_too_large_is_refused_before_it_is_read() {
        let dir = std::env::temp_dir().join(format!("grt-large-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("large.pdf");
        fs::File::create(&path).unwrap().set_len(LARGEST + 1).unwrap();
        assert!(read_whole(path.to_str().unwrap()).unwrap_err().contains("larger than 1 GB"));
        fs::write(&path, b"small").unwrap();
        assert_eq!(read_whole(path.to_str().unwrap()).unwrap(), b"small");
        fs::remove_dir_all(&dir).unwrap();
    }
}
