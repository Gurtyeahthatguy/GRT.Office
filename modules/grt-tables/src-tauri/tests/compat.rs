//! Archives saved by every release since 0.2 restore into a database with their tables, view and rows.

use grt_tables_lib::db::Database;
use grt_tables_lib::export;
use std::path::Path;

#[test]
fn archives_from_every_release_since_0_2_restore() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../core/grt-app/tests/compat");
    for release in ["0.2.0", "0.3.0", "0.4.0", "0.5.0"] {
        let entries = grt_app::package::read_document(&root.join(release).join("tables.grt"), None).unwrap();
        let text = |name: &str| String::from_utf8(entries.iter().find(|e| e.name == name).unwrap().data.clone()).unwrap();
        let database = Database::create(None).unwrap();
        export::restore(&database.connection, &text(export::SCHEMA), &text(export::DATA)).unwrap();
        let names: Vec<String> = database.connection.prepare("SELECT name FROM big").unwrap()
            .query_map([], |row| row.get(0)).unwrap().map(Result::unwrap).collect();
        assert_eq!(names, ["Torino"], "{release}");
        let count: i64 = database.connection.query_row("SELECT COUNT(*) FROM cities", [], |row| row.get(0)).unwrap();
        assert_eq!(count, 2, "{release}");
    }
}
