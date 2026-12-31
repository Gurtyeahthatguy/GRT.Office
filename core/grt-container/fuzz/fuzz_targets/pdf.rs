//! A PDF opened as Read opens one: without a password, then with one.
#![no_main]
use grt_container::encryption::unlock_pdf;
use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    let _ = unlock_pdf(data, None);
    let _ = unlock_pdf(data, Some("grt"));
});
