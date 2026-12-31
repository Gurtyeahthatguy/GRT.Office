//! A zip read as GRT opens a document: whole if it can be, recovered if it is damaged.
#![no_main]
use grt_container::{read_archive, recover_archive};
use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    if let Err(error) = read_archive(data) {
        let _ = recover_archive(data, &error);
    }
});
