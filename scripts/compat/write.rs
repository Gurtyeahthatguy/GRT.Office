//! Packs parts into a .grt with the container of the checkout it is copied into, as that GRT's programs did.
use std::collections::BTreeMap;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let parts: BTreeMap<String, String> = serde_json::from_slice(&std::fs::read(&args[0]).unwrap()).unwrap();
    let mut entries = vec![grt_container::Entry::new(grt_container::README_NAME, grt_container::README_TEXT.as_bytes().to_vec())];
    entries.extend(parts.into_iter().map(|(name, text)| grt_container::Entry::new(name, text.into_bytes())));
    std::fs::write(&args[1], grt_container::write_archive(entries).unwrap()).unwrap();
}
