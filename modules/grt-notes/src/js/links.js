/** `[[note]]`. */

import { runsText, itemsOf } from './core/editor/model.js';
import { idsInText } from './block-refs.js';

const LINK = /\[\[([^\]\n]+)\]\]/g;

/** The note a link names: `[[Folder/Note#Heading|shown]]` names Note. */
export function linkTarget(inner) {
  const name = String(inner ?? '').split('|')[0].split('#')[0].trim();
  return name.split('/').pop().replace(/\.md$/i, '');
}

/** A title as links compare it: one form for accents, which a Mac writes another way, and no case. */
export const linkKey = (title) => String(title ?? '').normalize('NFC').trim().toLowerCase();

/** A title without the characters that end or divide a link: `C#` is reached by `[[C]]`, `A|B` by `[[A B]]`. */
export const linkName = (title) => String(title ?? '').replace(/[\\/[\]|#^]/g, ' ').replace(/\s+/g, ' ').trim();

/** The note a link names with the folders it gives: `[[Folder/Note.md#Heading|shown]]` gives Folder/Note. */
export function linkPath(inner) {
  return String(inner ?? '').split('|')[0].split('#')[0].trim().replace(/\.md$/i, '');
}

/** What a link reaches: the note, '' for the note it is in, and a heading or a block of it. */
export function linkParts(inner) {
  const target = String(inner ?? '').split('|')[0];
  const hash = target.indexOf('#');
  const part = hash === -1 ? '' : target.slice(hash + 1).trim();
  const block = /^\^([A-Za-z0-9-]{1,64})$/.exec(part)?.[1] ?? null;
  return { title: linkTarget(target), section: block || !part ? null : part, blockId: block };
}

/** Every reference to a block in a piece of text, `[[Note#^id]]` and `![[Note#^id]]`, the note '' when it is the same note. */
export function blockRefsIn(text) {
  const found = [];
  for (const match of String(text ?? '').matchAll(LINK)) {
    const { title, blockId } = linkParts(match[1]);
    if (blockId) found.push({ title, id: blockId });
  }
  return found;
}

/** Every `[[title]]` in a piece of text, in order, without duplicates. */
export function linksIn(text) {
  const found = [];
  const seen = new Set();
  for (const match of String(text ?? '').matchAll(LINK)) {
    const title = linkPath(match[1]);
    if (!title || seen.has(title.toLowerCase())) continue;
    seen.add(title.toLowerCase());
    found.push(title);
  }
  return found;
}

/** Every link in a whole note, the notes it shows inside it included. */
export function linksInNote(note) {
  const pieces = [];
  for (const block of note.blocks ?? []) {
    if (block.kind === 'list') {
      for (const item of block.items ?? []) pieces.push(runsText(item.runs));
    } else if (block.kind === 'table') {
      for (const cell of itemsOf(block) ?? []) pieces.push(runsText(cell.runs));
    } else if (block.kind === 'embed') {
      if (block.wiki && block.target) pieces.push(`![[${block.target}]]`);
    } else {
      pieces.push(runsText(block.runs ?? []));
    }
  }
  return linksIn(pieces.join('\n'));
}

/** An index from title to path, for resolving links. */
export function buildTitleIndex(notes) {
  const byTitle = new Map();
  const ambiguous = new Set();
  const paths = new Map();

  for (const note of notes) {
    const key = linkKey(note.title);
    if (!key) continue;
    if (byTitle.has(key)) ambiguous.add(key);
    else byTitle.set(key, note.path);
    paths.set(key, [...(paths.get(key) ?? []), note.path]);
  }
  // A title a link cannot hold is reached by the name links give it, unless a note is called just that.
  for (const note of notes) {
    const key = linkKey(linkName(note.title));
    if (key && !byTitle.has(key)) byTitle.set(key, note.path);
  }

  return { byTitle, ambiguous, paths };
}

/** The path a link's name reaches; with folders in it, the note in those folders before another of the same name. */
export function resolve(title, titleIndex) {
  const key = linkKey(title).replace(/\.md$/, '');
  const exact = titleIndex.byTitle.get(linkKey(title)) ?? titleIndex.byTitle.get(key);
  if (exact || !key.includes('/')) return exact ?? null;
  const last = key.split('/').pop();
  const there = (titleIndex.paths?.get(last) ?? []).find((path) => linkKey(path).replace(/\\/g, '/').replace(/\.(md|grt)$/, '').endsWith(`/${key}`));
  return there ?? titleIndex.byTitle.get(last) ?? null;
}

export function isAmbiguous(title, titleIndex) {
  return titleIndex.ambiguous.has(linkKey(title));
}

/** Which notes point at this one, and how many of their links reach one of its blocks; a link to a block it lacks is not counted. */
export function backlinksTo(path, notes, titleIndex) {
  const found = [];
  const own = notes.find((note) => note.path === path)?.body;
  const ids = own ? idsInText(own) : null;
  for (const note of notes) {
    if (note.path === path) continue;
    for (const title of note.links ?? []) {
      if (resolve(title, titleIndex) === path) {
        const blocks = blockRefsIn(note.body)
          .filter((ref) => ref.title && resolve(ref.title, titleIndex) === path && (!ids || ids.has(ref.id.toLowerCase()))).length;
        found.push({ path: note.path, title: note.title, via: title, blocks });
        break;
      }
    }
  }
  return found;
}

/** Completion for a half-typed `[[`. */
export function complete(prefix, titles, limit = 8) {
  const needle = String(prefix ?? '').trim().toLowerCase();
  if (!needle) return titles.slice(0, limit);

  const starts = [];
  const contains = [];
  for (const title of titles) {
    const lower = title.toLowerCase();
    if (lower.startsWith(needle)) starts.push(title);
    else if (lower.includes(needle)) contains.push(title);
  }
  return [...starts, ...contains].slice(0, limit);
}

/** The `[[` currently being typed, if the caret is inside one. */
export function pendingLink(text, caret) {
  const before = String(text ?? '').slice(0, caret);
  const open = before.lastIndexOf('[[');
  if (open === -1) return null;
  const between = before.slice(open + 2);
  if (between.includes(']') || between.includes('\n')) return null;
  return { from: open, query: between };
}
