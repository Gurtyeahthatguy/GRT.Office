# Fidelity bench

How close GRT's PDF of a document is to LibreOffice's PDF of the same document.

## Method

Each corpus file is opened in its GRT program, exported to PDF through the
program's own menu, and converted to PDF by LibreOffice (`scripts/oracle.mjs`).
`score.mjs` then compares the two PDFs page by page:

- each page is drawn in grey at 40 dpi and cut into 24 by 34 cells, and the
  ink of each cell is spread to its neighbours, so a line moved by a few
  points still counts;
- the ink score is the sum of the smaller ink over the sum of the larger;
  pages whose shapes differ by more than 2% score 0;
- the word score compares the words `pdftotext` finds on each page;
- a page scores the mean of the two, or the ink score alone when neither page
  has words; a page only one PDF has scores 0;
- a file scores the mean of its pages, counted over the longer PDF.

A PDF scores 1 against itself. Different pages of one document score
between 0.03 and 0.55.

## Running it

The export is driven through the real program with the live harness, kept
outside the repository with the other real-use tests. Each result row holds
the program, the file type, the file, its score and both page counts.

```bash
node scripts/fidelity/score.mjs grt.pdf libreoffice.pdf
node scripts/fidelity/compare.mjs results.json
```

`compare.mjs` prints each type's mean beside the baseline and fails when one
fell by more than 0.02.

## Baseline

`baseline.json` is the first measure, of 7 December 2026: the first 8 files
by name of ten corpus folders, 80 files.

| Type | Files | Mean |
|------|------:|-----:|
| odt  | 8  | 0.514 |
| docx | 16 | 0.628 |
| ods  | 8  | 0.351 |
| xlsx | 16 | 0.358 |
| odp  | 8  | 0.553 |
| pptx | 16 | 0.532 |
| odg  | 8  | 0.236 |

The 1.0 exit asks for 0.90 on every type.

## Limits

- LibreOffice is the reference, so where LibreOffice itself is wrong GRT is
  scored down for being right.
- Colour is not compared, only where the ink lies.
- Graphs exports the drawing's own bounds as the page, not the document's
  page, so half the `.odg` files score 0 for their page shape alone.
- Grid and LibreOffice cut large sheets into pages differently; a different
  page count weighs more than the content of each page.
- Eight files per folder is a sample, chosen by name and not by content.
