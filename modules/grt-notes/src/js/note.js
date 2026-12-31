/** A note is a document with a title and tags. */

import {
  DocumentModel, makeBlock, registerBlockKinds, runsText, itemsOf,
} from './core/editor/model.js';
import { readObsidianNote, writeObsidianNote, settleSignatures } from './core/formats/obsidian.js';

/** The kinds this module adds to the shared engine; raw is Markdown kept as it was written. */
export const NOTE_BLOCK_KINDS = ['todo', 'callout', 'embed', 'raw'];
registerBlockKinds(...NOTE_BLOCK_KINDS);

/** Callout tones. */
export const CALLOUT_TONES = ['note', 'warning', 'idea'];

export class NoteDocument extends DocumentModel {
  constructor(document = null) {
    super(document);
    this.type = 'notes';
    if (!document) {
      this.title = '';
      this.tags = [];
      this.properties = [];
      this.markdown = null;
    }
  }

  load(document) {
    super.load(document);
    this.title = typeof document?.title === 'string' ? document.title : '';
    this.tags = normaliseTags(document?.tags);
    this.properties = Array.isArray(document?.properties) ? structuredClone(document.properties) : [];
    this.markdown = document?.markdown ?? null;
  }

  toJSON() {
    return {
      ...super.toJSON(),
      title: this.title,
      tags: [...this.tags],
      ...(this.properties.length > 0 ? { properties: structuredClone(this.properties) } : {}),
      // A note has no page.
      page: null,
    };
  }

  snapshot() {
    return { ...super.snapshot(), title: this.title, tags: [...this.tags], properties: structuredClone(this.properties) };
  }

  restore(state) {
    super.restore(state);
    this.title = state.title ?? '';
    this.tags = [...(state.tags ?? [])];
    this.properties = structuredClone(state.properties ?? []);
  }

  setProperties(properties) {
    this.properties = structuredClone(properties);
    this.dirty = true;
  }

  setTitle(title) {
    const next = String(title ?? '');
    if (next === this.title) return false;
    this.title = next;
    this.dirty = true;
    return true;
  }

  setTags(tags) {
    this.tags = normaliseTags(tags);
    if (this.markdown) {
      const existing = this.properties.find((p) => p.key === 'tags') ?? this.properties.find((p) => p.key === 'tag');
      // `tags: project` is one word of text: with more it becomes a list.
      if (existing) Object.assign(existing, { type: 'list', value: [...this.tags] });
      else if (this.tags.length > 0) this.properties.push({ key: 'tags', type: 'list', value: [...this.tags] });
    }
    this.dirty = true;
    return this.tags;
  }

  /** The note as searchable text. */
  plainText() {
    const pieces = [];
    for (const block of this.blocks) {
      if (block.kind === 'list') {
        for (const item of block.items ?? []) pieces.push(runsText(item.runs));
      } else if (block.kind === 'table') {
        for (const row of block.rows ?? []) pieces.push(row.cells.map((cell) => runsText(cell.runs ?? [])).filter(Boolean).join('\t'));
      } else if (block.kind === 'image') {
        if (block.caption?.length) pieces.push(runsText(block.caption));
      } else if (block.kind === 'raw') {
        pieces.push(runsText(block.runs ?? []));
      } else if (block.kind === 'embed') {
        // A note shown inside this one is kept as its link, so backlinks and the graph count it.
        if (block.target) pieces.push(block.wiki ? `![[${block.target}]]` : String(block.target));
      } else if (block.kind === 'code' && block.language === 'grt-drawing') {
        // A drawing is searched by the words in its shapes, not by how it is kept.
        try { for (const o of JSON.parse(runsText(block.runs ?? [])).objects ?? []) if (o.text) pieces.push(String(o.text)); } catch { /* not readable */ }
      } else {
        pieces.push(runsText(block.runs ?? []));
      }
    }
    return pieces.filter(Boolean).join('\n');
  }
}

/** Tags, lower-cased and de-duplicated. */
export function normaliseTags(tags) {
  if (!Array.isArray(tags)) return [];
  const seen = new Set();
  const out = [];
  for (const tag of tags) {
    const cleaned = String(tag ?? '').trim().toLowerCase().replace(/\s+/g, '-');
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
  }
  return out;
}

/** Reads a tag line the way a person types it: commas, spaces, or hashes. */
export function parseTagInput(text) {
  return normaliseTags(String(text ?? '').split(/[,\s]+/).map((t) => t.replace(/^#/, '')));
}

// The blocks a note adds

export function makeTodo(done = false) {
  return makeBlock('todo', { extra: { done: Boolean(done) } });
}

export function makeCallout(tone = 'note') {
  return makeBlock('callout', {
    extra: { tone: CALLOUT_TONES.includes(tone) ? tone : 'note' },
  });
}

export function makeEmbed(target = '') {
  return makeBlock('embed', { extra: { target: String(target) } });
}

/** The container parts for a note. */
/** What every .grt says about itself: docs/grt-format.md. */
const MANIFEST = { kind: 'notes', format_version: 1, parts: [{ path: 'content/main.json', media_type: 'application/json' }], links: [] };

export function toParts(note) {
  return {
    'manifest.json': `${JSON.stringify(MANIFEST, null, 2)}\n`,
    'content/main.json': `${JSON.stringify(note.toJSON(), null, 2)}\n`,
  };
}

/** A note from an Obsidian Markdown file, its title the file's name. */
export function fromMarkdown(text, title) {
  const read = readObsidianNote(text);
  const tagProperty = read.properties.find((p) => p.key === 'tags' || p.key === 'tag');
  const tags = !tagProperty ? [] : tagProperty.type === 'list' ? (tagProperty.value ?? []).map(String) : parseTagInput(tagProperty.value);
  const note = new NoteDocument({ blocks: read.blocks, properties: read.properties, markdown: read.markdown, title, tags });
  settleSignatures(note.blocks);
  note.dirty = false;
  return note;
}

export function toMarkdown(note) {
  return writeObsidianNote({ blocks: note.blocks, properties: note.properties, markdown: note.markdown });
}

export function fromParts(parts) {
  const raw = parts?.['content/main.json'];
  if (!raw) throw new Error('That file has no note in it');
  return new NoteDocument(JSON.parse(raw));
}
