//! A protected file of any kind GRT reads, ODF, Office or GRT's own, opened with a wrong password.
#![no_main]
use grt_container::encryption::{protection_of, unlock};
use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    if protection_of(data).is_some() {
        let _ = unlock(data, "grt");
    }
});
