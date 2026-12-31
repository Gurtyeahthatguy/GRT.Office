# GRT Suite

A personal productivity suite that runs entirely on the local machine.

- **Local.** No cloud, no account, no network. Ever.
- **Light.** Binaries measured in megabytes, not gigabytes.
- **Traceless.** Nothing identifying is added to the software or to the files
  it produces.
- **Open.** A privacy tool nobody can inspect does not deserve trust.

It is made to replace LibreOffice for daily work: almost every command of
LibreOffice's menus is here, except what would need the network or run code
that comes inside a file. What is still missing is under
[Known limits](#known-limits). The measure of each module is whether it gets
used instead of the alternative.

Ready-made programs for Linux and Windows are attached to each release.
Building and installing: [INSTALL.md](INSTALL.md).
Each module carries its own design document beside its source.

## Modules

| Module | Purpose | State |
|---|---|---|
| [GRT Read](modules/grt-read) | PDF reading and editing | **working** |
| [GRT Graphs](modules/grt-graphs) | Diagrams, graphs, nodes | **working** |
| [GRT Slides](modules/grt-slides) | Presentations | **working** |
| [GRT Paper](modules/grt-paper) | Word processing | **working** |
| [GRT Dates](modules/grt-dates) | Calendar and tasks | **working** |
| [GRT Notes](modules/grt-notes) | Notes and notebooks | **working** |
| [GRT Grid](modules/grt-grid) | Spreadsheets | **working** |
| [GRT Tables](modules/grt-tables) | Databases | **working** |

## Known limits

- **Layout.** Documents from Microsoft Office and LibreOffice open with their
  content, but not always with the same line and page breaks. Files with many
  floating objects, or fonts this computer does not have, differ most. What a
  file holds that a program cannot keep is listed when it opens or saves.
- **Formats for later versions.** `.pptm`, `.ppsx`, Keynote and Visio files, and
  the old formats of Lotus 1-2-3, Quattro Pro, Works spreadsheets, Microsoft
  Write, Word for DOS, WinWord 1 and 2, Palm, Sun Raster and Photo CD.
- **RTF** is read, not written.
- **Slides and Graphs** have spelling but no thesaurus, and no Chinese or
  Hangul/Hanja conversion. Paper and Grid have all of them.
- **Large files.** No file over 1 GB is opened. A sheet of 100,000 rows takes
  two to three seconds to open in Grid.
- **Windows** builds come from the same source and pass the same tests, made by
  the release workflow; nobody has used them for daily work yet.
- **Screen readers** have been tried little; every command can be reached from
  the keyboard and from `Ctrl+K`.

## Checking the claims

Every claim above is meant to be verifiable, not taken on trust.

```bash
./scripts/check-build.sh modules/grt-read/src-tauri/target/release/grt-read
```

Scans a release binary for absolute build paths, contactable addresses,
telemetry libraries and debug symbols. The list of strings it tolerates is
[scripts/allowed-strings.txt](scripts/allowed-strings.txt), plain text, with a
written reason beside each one. Release builds go through
`scripts/tauri-build.mjs`, which rewrites every build path so that no user name
is left in the binary.

```bash
./scripts/check-weight.sh grt-read
```

Weighs a module's binary and packages against
[scripts/weight-budget.txt](scripts/weight-budget.txt). A version that goes over
its budget does not ship.

```bash
cd modules/grt-read
./scripts/check-network.sh src-tauri/target/release/grt-read
node scripts/show-metadata.mjs before.pdf
node scripts/show-metadata.mjs after.pdf
npm test
```

The first traces the running program and reports every socket it opens. The
next two print everything identifying a PDF carries, so a file can be compared
before and after the program touched it. The last runs the test suite, whose
central case is that content removed from a document cannot be recovered from
the bytes that get written.

```bash
./scripts/check-reproducible.sh grt-read
```

Builds a program twice from the same source folder and compares the results byte
for byte.
Each release also has the list of what every program is built from, in
CycloneDX form, and its checksums, whose signature is made away from GitHub and
may be attached later: [INSTALL.md](INSTALL.md#checking-the-download) explains
how to check them.

## Looking at it

```bash
./scripts/preview.sh grt-read
```

Serves a module's real interface in a browser with the backend stubbed, so the
window can be looked at without building anything. jsdom has no layout engine,
so no test can see that something is in the wrong place: this is how that gets
checked. It has already found four faults that passing test suites had missed.

## Building

Requires Node, Rust and the WebKitGTK development libraries. Per-module
instructions are in each module's README.

## People

- Max Hughes ([MaxHughesAnCap](https://github.com/MaxHughesAnCap)), creative collaborator.
- [sofialas](https://github.com/sofialas), design.

## Security

Reporting a vulnerability, and the versions that get fixes: [SECURITY.md](SECURITY.md).

## Licence

MIT. See [LICENSE](LICENSE). The libraries and data from elsewhere keep
their own licences: [THIRD-PARTY.md](THIRD-PARTY.md).
