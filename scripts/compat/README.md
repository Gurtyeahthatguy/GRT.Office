# Documents from earlier releases

`core/grt-app/tests/compat/<version>/` keeps one document per program saved
by that release's own code. To add a release's, from a checkout of its tag
with `node scripts/sync-core.mjs modules/grt-<program>` run for each
program:

1. `node <this folder>/documents.mjs <checkout> <version> <out>` builds the
   documents with that release's models and lays them out as its programs
   save them.
2. Copy `write.rs` into the checkout as
   `core/grt-container/examples/compat-write.rs` and run it on each
   `<program>.parts.json` to pack it with that release's container.
3. Tables' archive: append `tables-fixture.rs` to that release's
   `export.rs` and run it as it says. The table is
   `cities` with Torino and Modena and a view `big`: see
   `modules/grt-tables/src-tauri/tests/compat.rs` for what is checked.

Then add the version to `RELEASES` in `fixtures.mjs` and to the lists in the
two Rust tests.
