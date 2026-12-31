# Fuzzing

`scripts/fuzz.sh` runs every fuzzer, or the ones named in `PARTS`, with a fixed seed, 2026 unless `SEED`
says otherwise, and fails if any finds a bug. It runs at the end of every
stage of the road to 1.0, and before a release.

```sh
GRT_CORPUS=/path/to/corpus RUST_SECONDS=60 scripts/fuzz.sh
```

`GRT_CORPUS` is a folder of public test documents laid out as
`libreoffice/<ext>/` and `poi/<ext>/`: files from the LibreOffice source
tree (`sw/qa`, `sc/qa`, `sd/qa`, MPL-2.0) and from Apache POI's
`test-data` (Apache-2.0). They are not in this repository. Without it the
fuzzers that need it are skipped and say so.

| Fuzzer | Reads | Needs |
|---|---|---|
| `modules/grt-paper/tests/fuzz/` | `.odt`, `.docx`: read, modelled, written both ways | corpus |
| `modules/grt-grid/tests/fuzz/` | `.ods`, `.xlsx`: read, calculated, written both ways | corpus |
| `modules/grt-slides/tests/fuzz/` | `.odp`, `.pptx`: read, modelled, written both ways | corpus |
| `modules/grt-dates/tests/fuzz/` | `.ics` with hostile repeat rules, dates and offsets | nothing |
| `modules/grt-tables/tests/fuzz/` | `.odb` from HSQLDB and Firebird, database parts changed | LibreOffice |
| `scripts/fuzz/binary.mjs` | `.doc`, `.xls`, `.ppt` | corpus |
| `core/grt-container/fuzz/` | zip, encryption of ODF, Office and `.grt`, PDF encryption, the manifest | nightly Rust, cargo-fuzz |

A finding is an error that is not a plain `Error` (readers refuse a bad file
with a plain `Error`, never a `TypeError` or `RangeError`), a round slower
than `SLOW_MS` (3000 ms), or a crash, hang or memory blow-up under libFuzzer.
Each JavaScript finding names the round, the change and the two frames that
threw; `ONLY=<file> ROUNDS=<n>` repeats one file's rounds exactly. A Rust
crash is saved in `core/grt-container/fuzz/artifacts/` and replays with
`cargo +nightly fuzz run <target> <file>`.

A fixed bug keeps its case as a test beside the reader, not in the fuzzer.
