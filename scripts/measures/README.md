# Baseline measures

Start time, memory, two large files and the 30 tasks, measured once in stage A
so that the final budgets of 1.0 have numbers to start from.

## What is measured

- **Start**: from the moment the program's process starts to the end of its
  page's load event, read from `/proc` and the page's own performance timing.
  Median of five starts, with no document.
- **Memory**: proportional memory (PSS) of the program and every process under
  it, WebKit's included, five seconds after it started or opened a file.
- **Large files**: `large-files.mjs` makes a 300-page `.docx` and a
  100,000-row `.xlsx` from a fixed seed, through LibreOffice. A file counts as
  open when the window's title names it; Paper also when its status bar counts
  every page, since it lays the pages out after a short pause. LibreOffice's
  own load time, hidden, through UNO, is the reference.
- **The 30 tasks**: the steps of `GRT Roadmap/compiti.md`, timed with the
  Keystroke-Level Model in GRT and in LibreOffice, and run for real by the
  live battery.

The programs are driven with the live harness, kept outside the repository with
the other real-use tests, on an invisible GNOME Shell.

```bash
node scripts/measures/large-files.mjs ~/.cache/grt-dev/measures
```

## Baseline

`baseline.json` holds the numbers of 20 December 2026, measured on the release
builds of that day.

| | GRT | LibreOffice | Proposed budget |
|---|---|---|---|
| Start, slowest program | 886 ms (Slides) | | 1000 ms |
| Memory at rest, highest | 287 MB (Grid) | | 300 MB |
| 300-page `.docx` in Paper | 1.30 s, 456 MB | 1.26 s | 1.3 s, 500 MB |
| 100,000-row `.xlsx` in Grid | 6.4 s, 539 MB | 0.76 s | 2.0 s, 600 MB |
| The 30 tasks | 144.9 s | 184.1 s | 30% faster |

The first measure of the 100,000-row sheet found Grid unable to open it in
fifteen minutes: the grid counted the used rows again for every row it laid
out. Counted once, the sheet opens in 6.4 s.

LibreOffice's times were taken on a quiet machine; under load they doubled.
Measures are compared only when taken in the same conditions.
