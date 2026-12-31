// Appended to modules/grt-tables/src-tauri/src/export.rs in a checkout of a release, then run with
// GRT_COMPAT_OUT=<file> cargo test --lib write_compat_fixture, to save that release's archive.

#[cfg(test)]
mod compat_fixture {
    #[test]
    fn write_compat_fixture() {
        let Ok(path) = std::env::var("GRT_COMPAT_OUT") else { return };
        let connection = rusqlite::Connection::open_in_memory().unwrap();
        connection.execute_batch("CREATE TABLE cities (id INTEGER PRIMARY KEY, name TEXT NOT NULL, people INTEGER); INSERT INTO cities VALUES (1, 'Torino', 841600), (2, 'Modena', 184700); CREATE VIEW big AS SELECT name FROM cities WHERE people > 500000;").unwrap();
        let mut entries = vec![grt_container::Entry::new(grt_container::README_NAME, grt_container::README_TEXT.as_bytes().to_vec())];
        for (name, text) in super::parts_of(&connection).unwrap() {
            entries.push(grt_container::Entry::new(name, text.into_bytes()));
        }
        std::fs::write(path, grt_container::write_archive(entries).unwrap()).unwrap();
    }
}
