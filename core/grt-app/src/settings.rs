//! The preferences file of every program, with the version of its layout.

use serde_json::{json, Value};
use std::fs;
use std::path::Path;

/// The layout of the preferences this GRT writes.
pub const SETTINGS_VERSION: u64 = 1;
const KEY: &str = "settings_version";

fn stored(path: &Path) -> Option<Value> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str::<Value>(&text).ok().filter(Value::is_object)
}

/// The stored preferences without their version, or an empty object if there are none.
pub fn read(path: &Path) -> Value {
    let mut value = stored(path).unwrap_or_else(|| json!({}));
    if let Some(map) = value.as_object_mut() {
        map.remove(KEY);
    }
    value
}

/// Stores the preferences. A file a newer GRT left is read but never overwritten: then nothing is stored and the answer is false.
pub fn write(path: &Path, mut settings: Value) -> Result<bool, String> {
    if stored(path).and_then(|v| v.get(KEY)?.as_u64()).is_some_and(|v| v > SETTINGS_VERSION) {
        return Ok(false);
    }
    let map = settings.as_object_mut().ok_or_else(|| "Settings must be an object".to_string())?;
    map.insert(KEY.to_string(), json!(SETTINGS_VERSION));
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("Cannot create {}: {e}", dir.display()))?;
    }
    let text = serde_json::to_string_pretty(&settings).map_err(|e| format!("Cannot serialise settings: {e}"))?;
    crate::package::write_atomically(path, text.as_bytes()).map_err(|e| format!("Cannot write {}: {e}", path.display()))?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("grt-app-settings-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        dir.join("settings.json")
    }

    #[test]
    fn settings_carry_their_version_and_come_back_without_it() {
        let path = scratch("round");
        assert_eq!(read(&path), json!({}));
        assert!(write(&path, json!({ "theme": "dark" })).unwrap());
        let text = fs::read_to_string(&path).unwrap();
        assert!(text.contains("\"settings_version\": 1"));
        assert_eq!(read(&path), json!({ "theme": "dark" }));
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn settings_of_a_newer_grt_are_read_and_left_alone() {
        let path = scratch("newer");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        let newer = "{\n  \"settings_version\": 2,\n  \"theme\": \"gold\",\n  \"later\": true\n}";
        fs::write(&path, newer).unwrap();
        assert_eq!(read(&path), json!({ "theme": "gold", "later": true }));
        assert!(!write(&path, json!({ "theme": "dark" })).unwrap());
        assert_eq!(fs::read_to_string(&path).unwrap(), newer);
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }

    #[test]
    fn settings_written_before_versions_are_version_one() {
        let path = scratch("older");
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, "{ \"theme\": \"sepia\" }").unwrap();
        assert_eq!(read(&path), json!({ "theme": "sepia" }));
        assert!(write(&path, json!({ "theme": "dark" })).unwrap());
        fs::remove_dir_all(path.parent().unwrap()).unwrap();
    }
}
