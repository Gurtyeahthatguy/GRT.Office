//! A saved document is always the old one or the new one, whole: when the program is killed while
//! saving, when the disk is full, and when two windows save the same file.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::Duration;

const SIZE: usize = 4 << 20;

/// The version a file holds, if it is one of the documents the example writes, whole.
fn whole_version(path: &Path) -> Option<u64> {
    let bytes = std::fs::read(path).ok()?;
    let end = bytes.iter().position(|&b| b == b'\n')?;
    let version: u64 = std::str::from_utf8(&bytes[..end]).ok()?.strip_prefix("GRT-SAVE-")?.parse().ok()?;
    let fill = b'a' + (version % 26) as u8;
    (bytes.len() == SIZE && bytes[end + 1..].iter().all(|&b| b == fill)).then_some(version)
}

fn save(target: &Path, count: u64, first: u64) -> Command {
    let mut command = Command::new(example());
    command.args([target.to_str().unwrap(), &SIZE.to_string(), &count.to_string(), &first.to_string()]);
    command.stderr(Stdio::piped());
    command
}

/// The example program, built once by cargo for these tests.
fn example() -> PathBuf {
    let dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let status = Command::new(env!("CARGO")).args(["build", "--quiet", "--example", "save"]).current_dir(&dir).status().unwrap();
    assert!(status.success());
    let target = std::env::var_os("CARGO_TARGET_DIR").map(PathBuf::from).unwrap_or_else(|| dir.join("target"));
    target.join("debug").join("examples").join(if cfg!(windows) { "save.exe" } else { "save" })
}

/// A folder on the same disk as the build, not in a memory file system.
fn scratch(name: &str) -> PathBuf {
    let dir = Path::new(env!("CARGO_TARGET_TMPDIR")).join(format!("never-lose-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn leftovers(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir).unwrap().filter_map(|e| e.ok()?.file_name().into_string().ok()).filter(|n| n.starts_with(".grt-write-")).collect()
}

#[test]
fn a_program_killed_while_saving_leaves_the_old_file_or_the_new_one() {
    let dir = scratch("kill");
    let target = dir.join("document.grt");
    assert!(save(&target, 1, 0).status().unwrap().success());
    let mut delay: u64 = 7;
    let mut last = 0;
    for round in 0..40 {
        let mut child = save(&target, 0, last + 1).spawn().unwrap();
        // Delays from 5 to 124 ms, the same on every run, land at every stage of a save.
        delay = (delay * 37 + 11) % 120;
        std::thread::sleep(Duration::from_millis(5 + delay));
        child.kill().unwrap();
        child.wait().unwrap();
        let version = whole_version(&target).unwrap_or_else(|| panic!("round {round}: the document is damaged"));
        assert!(version >= last, "round {round}: an older version came back");
        last = version;
        // A save cut short may leave its temporary file beside the document, never in its place.
        for name in leftovers(&dir) {
            std::fs::remove_file(dir.join(name)).unwrap();
        }
    }
    assert!(last > 0, "no save ever finished, so the test proved nothing");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[cfg(unix)]
#[test]
fn a_full_disk_fails_the_save_and_keeps_the_old_file() {
    let dir = scratch("full");
    let target = dir.join("document.grt");
    assert!(save(&target, 1, 3).status().unwrap().success());
    // A limit of 1 MB on any file the program writes stands for a full disk; the signal is ignored so the write fails instead.
    let program = example();
    let output = Command::new("sh")
        .args(["-c", "trap '' XFSZ; ulimit -f 2048; exec \"$0\" \"$@\""])
        .arg(&program)
        .args([target.to_str().unwrap(), &SIZE.to_string(), "1", "4"])
        .output()
        .unwrap();
    assert!(!output.status.success(), "the save should have failed");
    assert!(String::from_utf8_lossy(&output.stderr).contains("too large"), "{}", String::from_utf8_lossy(&output.stderr));
    assert_eq!(whole_version(&target), Some(3));
    assert_eq!(leftovers(&dir), Vec::<String>::new(), "a failed save cleans up after itself");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn two_windows_saving_the_same_file_leave_one_of_them_whole() {
    let dir = scratch("twice");
    let target = dir.join("document.grt");
    assert!(save(&target, 1, 0).status().unwrap().success());
    let mut first = save(&target, 30, 100).spawn().unwrap();
    let mut second = save(&target, 30, 200).spawn().unwrap();
    // Whoever reads the file meanwhile, as a third window opening it would, finds it whole every time.
    let mut reads = 0;
    while first.try_wait().unwrap().is_none() || second.try_wait().unwrap().is_none() {
        assert!(whole_version(&target).is_some(), "a reader found the document half written");
        reads += 1;
    }
    assert!(first.wait().unwrap().success() && second.wait().unwrap().success());
    let version = whole_version(&target).expect("the document is damaged");
    assert!(version == 129 || version == 229, "the last save of one window wins, got {version}");
    assert!(reads > 0);
    assert_eq!(leftovers(&dir), Vec::<String>::new());
    std::fs::remove_dir_all(&dir).unwrap();
}

/// Every program writes through the shared writer, so the tests above speak for all eight: a direct
/// write in a backend's own code, outside its tests, fails here.
#[test]
fn no_program_writes_a_file_any_other_way() {
    let modules = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../modules");
    let mut found = Vec::new();
    for module in std::fs::read_dir(&modules).unwrap().filter_map(|e| e.ok()) {
        let src = module.path().join("src-tauri/src");
        let Ok(files) = std::fs::read_dir(&src) else { continue };
        for file in files.filter_map(|e| e.ok()).map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "rs")) {
            let text = std::fs::read_to_string(&file).unwrap();
            let code = text.split("#[cfg(test)]").next().unwrap();
            for (n, line) in code.lines().enumerate() {
                if ["fs::write(", "File::create(", "OpenOptions", "File::options()"].iter().any(|w| line.contains(w)) {
                    found.push(format!("{}:{}: {}", file.display(), n + 1, line.trim()));
                }
            }
        }
    }
    assert!(modules.is_dir(), "the programs are not where the test looks");
    assert_eq!(found, Vec::<String>::new());
}
