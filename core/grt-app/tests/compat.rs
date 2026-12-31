//! Documents saved by every release since 0.2 open through the reader all programs use, and a newer format is refused.

use grt_app::package::{read_document, write_document};
use grt_container::Entry;
use std::path::Path;

#[test]
fn every_release_since_0_2_opens() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/compat");
    let mut opened = 0;
    for release in ["0.2.0", "0.3.0", "0.4.0", "0.5.0"] {
        for program in ["paper", "grid", "slides", "graphs", "notes", "tables"] {
            let path = root.join(release).join(format!("{program}.grt"));
            let entries = read_document(&path, None).unwrap_or_else(|e| panic!("{release} {program}: {e}"));
            assert!(entries.iter().any(|e| e.name == "README.txt"), "{release} {program}");
            opened += 1;
        }
    }
    assert_eq!(opened, 24);
}

#[test]
fn a_document_from_a_newer_format_is_refused_with_a_reason() {
    let dir = std::env::temp_dir().join(format!("grt-app-compat-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let newer = dir.join("newer.grt");
    let manifest = r#"{ "kind": "paper", "format_version": 2, "parts": [], "links": [] }"#;
    write_document(&newer, vec![Entry::new("manifest.json", manifest.as_bytes().to_vec()), Entry::new("content/main.json", b"{}".to_vec())], None).unwrap();
    let error = read_document(&newer, None).unwrap_err();
    assert!(error.contains("newer GRT") && error.contains("version 2"), "{error}");
    // Tables named its version "version" before every manifest had "format_version".
    let tables = dir.join("tables.grt");
    write_document(&tables, vec![Entry::new("manifest.json", br#"{ "version": 3, "type": "tables" }"#.to_vec())], None).unwrap();
    assert!(read_document(&tables, None).unwrap_err().contains("version 3"));
    // A manifest that cannot be read does not stop the document from opening.
    let odd = dir.join("odd.grt");
    write_document(&odd, vec![Entry::new("manifest.json", b"not json".to_vec())], None).unwrap();
    assert!(read_document(&odd, None).is_ok());
    std::fs::remove_dir_all(&dir).unwrap();
}
