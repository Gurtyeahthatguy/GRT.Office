//! Saves a recognisable document again and again through the shared writer, for the tests that kill it or fill its disk.

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let [target, size, count, first] = &args[..] else {
        eprintln!("usage: save <file> <size> <count, 0 for ever> <first version>");
        std::process::exit(2);
    };
    let (size, count, first): (usize, u64, u64) = (size.parse().unwrap(), count.parse().unwrap(), first.parse().unwrap());
    let mut version = first;
    loop {
        if let Err(e) = grt_app::package::write_atomically(std::path::Path::new(target), &grt_app_document(version, size)) {
            eprintln!("{e}");
            std::process::exit(1);
        }
        version += 1;
        if count != 0 && version >= first + count {
            return;
        }
    }
}

/// Version n of the document: a first line naming it, then one letter repeated to the size.
fn grt_app_document(version: u64, size: usize) -> Vec<u8> {
    let mut bytes = format!("GRT-SAVE-{version}\n").into_bytes();
    bytes.resize(size, b'a' + (version % 26) as u8);
    bytes
}
