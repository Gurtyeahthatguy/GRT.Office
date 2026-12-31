# The .grt format

Version 1 of the format, as GRT 0.2 to 1.0 write it. Every program of the
suite saves its own documents as `.grt`; other formats are imports and
exports.

## The container

A `.grt` file is an ordinary ZIP archive that any archiving tool opens.

- `README.txt` comes first and says what the file is, in English.
- The other entries follow in alphabetical order of their names.
- Every entry is deflated, at level 6, without ZIP64, encryption or
  extra fields.
- Every entry has the same timestamp, 1 January 1980 at midnight, so the
  same document always gives the same bytes and no file records when it
  was made.
- Nothing records who made the file, on what machine or with which
  program version.

## The entries

| Entry | What it holds |
|---|---|
| `README.txt` | The note above. Readers ignore it. |
| `manifest.json` | What kind of document this is and which version of the format. |
| `content/main.json` | The document, as indented JSON in UTF-8. |
| `resources/<name>` | Images, fonts and other files the document uses, as they are. |
| `embedded/<name>` | Reserved for objects from another GRT program; no program writes it yet. |

The manifest:

```json
{
  "kind": "paper",
  "format_version": 1,
  "parts": [{ "path": "content/main.json", "media_type": "application/json" }],
  "links": []
}
```

`kind` is `paper`, `grid`, `slides`, `graphs`, `notes` or `tables`. `links`
lists references into other documents, such as
`grt://balance.grt#cell:B12`, which are read only when the user asks.

`content/main.json` carries its own `version` and `type` too, which the
program reads.

## Each program

| Program | Content | Notes |
|---|---|---|
| Paper | `content/main.json`: page, styles, fonts, blocks | Images in `resources/`. |
| Grid | `content/main.json`: sheets, cells, styles, charts | |
| Slides | `content/main.json`: canvas, theme, masters, slides | Images and fonts in `resources/`. |
| Graphs | `content/main.json`: nodes, edges, styles | |
| Notes | one note per file: title, tags, properties, blocks | A notebook is a folder of these, or of Markdown files. |
| Tables | `schema.sql` and `data.sql`, written by GRT, rows in key order | The working database is SQLite; this is its readable archive. |
| Dates | none | Calendars are `.ics` files. |
| Read | none | Read opens PDFs and does not save `.grt`. |

## With a password

A protected `.grt` is a ZIP with three entries:

- `README.txt`, saying the document is protected and how;
- `protection.json`, with the cipher (`aes-256-gcm`), the key derivation
  (`argon2id`), its passes, memory and lanes, and a random salt of 16 bytes
  in base64;
- `document.sealed`, which is the whole unprotected `.grt` archive,
  deflated, then sealed with AES-256-GCM under the key Argon2id derives from
  the password: a random 12-byte nonce followed by the sealed bytes and
  their tag.

Any implementation of the two standard algorithms can open it with the
password; nothing can without it.

## Versions

- A file without `manifest.json` is version 1: GRT Grid and Notes wrote no
  manifest before 1.0.
- GRT Tables before 1.0 wrote `version` and `type` in its manifest instead of
  `format_version` and `kind`; from 1.0 it writes both.
- A reader opens every version up to its own and refuses a newer one, with a
  message that names both versions. It never reads a newer file as if it
  were an older one.
- A change that an older reader would misread raises `format_version`.
  Adding an optional field that older readers can ignore does not.
- `core/grt-app/tests/compat/` keeps a document of every program saved by
  each release since 0.2.0, made by that release's own code with
  `scripts/compat/`. Every release adds its own, and the tests open them
  all.

## Settings

Each program keeps its preferences in `settings.json` in its configuration
folder, with `"settings_version": 1`. A program that finds settings from a
newer version reads what it knows and never writes over them.
