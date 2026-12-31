//! Protects a file as GRT does on saving: `lock <in> <office|odf> <password> <out>`, for checks in other programs.

use grt_container::encryption::{lock, Protection};

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.len() != 5 {
        eprintln!("Usage: lock <in> <office|odf> <password> <out>");
        std::process::exit(2);
    }
    let protection = Protection::from_name(&args[2]).unwrap_or_else(|| {
        eprintln!("Unknown protection: {}", args[2]);
        std::process::exit(2);
    });
    let plain = std::fs::read(&args[1]).expect("read the file");
    let sealed = lock(&plain, protection, &args[3]).unwrap_or_else(|e| {
        eprintln!("Cannot protect {}: {e}", args[1]);
        std::process::exit(1);
    });
    std::fs::write(&args[4], sealed).expect("write the protected file");
}
