/** File › Send: the outline and the abstract as a presentation or a new text, the document cut at its headings into web pages or a master document. */

import { runsText, PaperModel } from './core/editor/model.js';
import { noteToSlides } from './core/formats/note-slides.js';
import { writeOdp } from './core/formats/odp.js';
import { writeOdt } from './core/formats/odt-write.js';
import { escapeHtml } from './core/panel.js';
import { toHtml } from './export.js';

const TEXT_KINDS = new Set(['paragraph', 'list', 'quote', 'code']);
const headingText = (block) => runsText(block.runs ?? []).replaceAll('\uFFFC', '').trim();

/**
 * Writer's AutoAbstract: the headings down to a level, each with the first paragraphs after it.
 * @param {Object[]} blocks
 * @param {{levels?: number, paragraphs?: number}} [options]
 */
export function abstractOf(blocks, { levels = 3, paragraphs = 1 } = {}) {
  const out = [];
  let left = 0;
  for (const block of blocks) {
    if (block.kind === 'heading') {
      const kept = (block.level ?? 1) <= levels;
      if (kept) out.push(block);
      left = kept ? paragraphs : 0;
    } else if (left > 0 && TEXT_KINDS.has(block.kind) && runsText(block.runs ?? block.items?.flatMap((i) => i.runs) ?? []).trim()) {
      out.push(block);
      left -= 1;
    }
  }
  return out;
}

/** The outline as slides: the highest headings begin slides, lower ones and the paragraphs kept become their points. */
export function outlineSlides(blocks, title = '') {
  const levels = blocks.filter((b) => b.kind === 'heading').map((b) => b.level ?? 1);
  const top = levels.length ? Math.min(...levels) : 1;
  const note = [];
  let depth = 0;
  for (const block of blocks) {
    if (block.kind === 'heading') {
      const level = block.level ?? 1;
      if (level === top) note.push({ kind: 'heading', level: 1, runs: [{ text: headingText(block) }] });
      else note.push({ kind: 'list', listType: 'bullet', items: [{ level: Math.min(level - top - 1, 8), runs: [{ text: headingText(block) }] }] });
      depth = level - top;
    } else if (block.kind === 'list') {
      note.push({ ...block, items: block.items.map((item) => ({ ...item, level: Math.min((item.level ?? 0) + depth, 8) })) });
    } else if (TEXT_KINDS.has(block.kind)) {
      note.push({ kind: 'paragraph', runs: block.runs ?? [] });
    }
  }
  return noteToSlides({ title, blocks: note });
}

/**
 * The document cut where a heading of a level or above begins a part; what stands before the first stays as a lead.
 * @returns {{lead: Object[], parts: {title: string, blocks: Object[]}[]}}
 */
export function splitAtHeadings(blocks, level = 1) {
  const lead = [];
  const parts = [];
  for (const block of blocks) {
    if (block.kind === 'heading' && (block.level ?? 1) <= level) parts.push({ title: headingText(block), blocks: [block] });
    else (parts.at(-1)?.blocks ?? lead).push(block);
  }
  return { lead, parts };
}

/** A document made of some of the blocks, with the drawings anchored to them; those on a page go with the first. */
export function partDocument(json, blocks, first = false) {
  const ids = new Set(blocks.map((b) => b.id));
  const drawings = (json.drawings ?? []).filter((o) => (o.anchor?.type === 'page' ? first : ids.has(o.anchor?.block)));
  return { ...json, blocks, drawings };
}

/** The file names beside a chosen one: name.html becomes name1.html, name2.html and so on. */
export function numberedSiblings(path, count, extension) {
  const base = path.replace(/\.[^./\\]+$/, '');
  return Array.from({ length: count }, (_, i) => `${base}${i + 1}.${extension}`);
}

const fileName = (path) => path.split(/[\\/]/).pop();

/** The web pages of a document cut at its headings: a first page with the lead and the contents, then one per part. */
export function htmlPages(json, images, path, level) {
  const { lead, parts } = splitAtHeadings(json.blocks, level);
  const names = numberedSiblings(path, parts.length, 'html');
  const nav = (i) => `<nav style="font:14px system-ui,sans-serif;margin:12px auto;max-width:900px">${[
    i > 0 ? `<a href="${escapeHtml(fileName(names[i - 1]))}">Previous</a>` : '',
    `<a href="${escapeHtml(fileName(path))}">Contents</a>`,
    i < parts.length - 1 ? `<a href="${escapeHtml(fileName(names[i + 1]))}">Next</a>` : '',
  ].filter(Boolean).join(' · ')}</nav>`;
  const page = (blocks, first, title) => toHtml(new PaperModel(partDocument(json, blocks, first)), images).replace('<title>Document</title>', `<title>${escapeHtml(title || 'Document')}</title>`);
  const contents = `<nav style="font:15px system-ui,sans-serif;margin:12px auto;max-width:900px"><h2>Contents</h2><ol>${parts.map((p, i) => `<li><a href="${escapeHtml(fileName(names[i]))}">${escapeHtml(p.title || `Part ${i + 1}`)}</a></li>`).join('')}</ol></nav>`;
  const files = [{ path, text: page(lead, true, fileName(path).replace(/\.[^.]+$/, '')).replace('<body>', `<body>\n${contents}`) }];
  parts.forEach((part, i) => files.push({ path: names[i], text: page(part.blocks, !lead.length && i === 0, part.title).replace('<body>', `<body>\n${nav(i)}`).replace('</main>', `</main>\n${nav(i)}`) }));
  return files;
}

/** A master document and its parts: each part a text of its own, linked from a section of the master that keeps a copy. */
export function masterPackages(json, images, path, level) {
  const { lead, parts } = splitAtHeadings(json.blocks, level);
  const names = numberedSiblings(path, parts.length, 'odt');
  const files = parts.map((part, i) => ({ path: names[i], ...writeOdt(partDocument(json, part.blocks, !lead.length && i === 0), images) }));
  const master = writeOdt(json, images, {
    master: parts.map((part, i) => ({ from: part.blocks[0].id, name: fileName(names[i]).replace(/\.odt$/, ''), href: `../${fileName(names[i])}` })),
  });
  return [{ path, ...master }, ...files];
}

const LEVELS = (chosen) => Array.from({ length: 9 }, (_, i) => `<option value="${i + 1}"${i + 1 === chosen ? ' selected' : ''}>Heading ${i + 1}</option>`).join('');

/**
 * @param {{model: () => Object, images: () => Map, imageBytes: () => Map, showPanel: Function, readFields: Function, toast: Function, pickToSave: Function, withExtension: Function, FILTERS: Object, writeText: Function, writePackage: Function, fileExists: Function, openInTab: Function, confirm: Function}} app
 */
export function sendCommands(app) {
  const json = () => app.model().toJSON();
  const named = () => app.model().path ?? 'document';
  const title = () => fileName(named()).replace(/\.[^.]+$/, '');

  /** Asks before writing over files beside the chosen one. */
  async function clearToWrite(paths) {
    const there = [];
    for (const path of paths) if (await app.fileExists(path).catch(() => false)) there.push(path);
    if (!there.length) return true;
    return app.confirm('Write over existing files?', `${there.length === 1 ? 'This file exists' : `${there.length} of these files exist`}: ${there.slice(0, 4).map(fileName).join(', ')}${there.length > 4 ? '…' : ''}. Write over ${there.length === 1 ? 'it' : 'them'}?`);
  }

  async function presentation(blocks, what) {
    const { document, losses } = outlineSlides(blocks, title());
    if (document.slides.length <= 1 && !blocks.some((b) => b.kind === 'heading')) { app.toast('The document has no headings to make slides of'); return; }
    const path = await app.pickToSave(app.withExtension(named(), 'odp'), app.FILTERS.odp, `Save the ${what} as a presentation`);
    if (!path) return;
    const out = app.withExtension(path, 'odp');
    const written = writeOdp(document, new Map());
    await app.writePackage(out, written.entries, {});
    const lost = [...losses.lines(), ...written.losses.lines()];
    app.toast(`${fileName(out)}: ${document.slides.length} slides, for GRT Slides${lost.length ? `; left out: ${lost.join(', ')}` : ''}`);
  }

  /** File › Send › Outline to Presentation. */
  const outlineToPresentation = () => presentation(app.model().blocks.filter((b) => b.kind === 'heading'), 'outline');

  async function abstractDialog(title) {
    const html = `<label class="field"><span>Included outline levels</span><input type="number" data-field="levels" min="1" max="9" value="3"></label>
      <label class="field"><span>Paragraphs per level</span><input type="number" data-field="paragraphs" min="0" max="20" value="1"></label>
      <p class="fp-note">The headings down to this level, each followed by its first paragraphs.</p>`;
    if (!(await app.showPanel(title, html, 'OK'))) return null;
    const f = app.readFields();
    return { levels: Math.max(1, Math.min(9, Math.trunc(f.levels) || 3)), paragraphs: Math.max(0, Math.min(20, Math.trunc(f.paragraphs) || 0)) };
  }

  /** File › Send › AutoAbstract to Presentation. */
  async function abstractToPresentation() {
    const options = await abstractDialog('AutoAbstract to Presentation');
    if (options) await presentation(abstractOf(app.model().blocks, options), 'abstract');
  }

  /** File › Send › Create AutoAbstract: a new text, opened in a tab of its own. */
  async function createAbstract() {
    const options = await abstractDialog('Create AutoAbstract');
    if (!options) return;
    const blocks = abstractOf(app.model().blocks, options);
    if (!blocks.length) { app.toast('The document has no headings to make an abstract of'); return; }
    const path = await app.pickToSave(app.withExtension(named().replace(/(\.[^./\\]+)?$/, '-abstract'), 'odt'), app.FILTERS.odt, 'Save the abstract as');
    if (!path) return;
    const out = app.withExtension(path, 'odt');
    const { entries } = writeOdt(partDocument(json(), blocks), app.imageBytes());
    await app.writePackage(out, entries, {});
    app.openInTab(out);
  }

  async function separatedBy(title, note) {
    const html = `<label class="field"><span>Separated by</span><select data-field="level">${LEVELS(1)}</select></label><p class="fp-note">${note}</p>`;
    if (!(await app.showPanel(title, html, 'OK'))) return null;
    return Math.max(1, Math.min(9, Math.trunc(Number(app.readFields().level)) || 1));
  }

  /** File › Send › Create HTML Document: a web page for each part, and a first one with the contents. */
  async function createHtml() {
    const level = await separatedBy('Name and Path of the HTML Document', 'Each heading of this level or above begins a page of its own; the first page lists them.');
    if (!level) return;
    const chosen = await app.pickToSave(app.withExtension(named(), 'html'), app.FILTERS.html, 'Save the HTML document as');
    if (!chosen) return;
    const files = htmlPages(json(), app.images(), app.withExtension(chosen, 'html'), level);
    if (!(await clearToWrite(files.slice(1).map((f) => f.path)))) return;
    for (const file of files) await app.writeText(file.path, file.text);
    app.toast(`${files.length} web pages written, the first ${fileName(files[0].path)}`);
  }

  /** File › Send › Create Master Document: the parts as texts of their own, the master linking them. */
  async function createMaster() {
    const level = await separatedBy('Name and Path of Master Document', 'Each heading of this level or above begins a part, saved as a text of its own beside the master.');
    if (!level) return;
    if (!splitAtHeadings(app.model().blocks, level).parts.length) { app.toast('The document has no headings of that level to cut at'); return; }
    const chosen = await app.pickToSave(app.withExtension(named(), 'odm'), app.FILTERS.odm, 'Save the master document as');
    if (!chosen) return;
    const files = masterPackages(json(), app.imageBytes(), app.withExtension(chosen, 'odm'), level);
    if (!(await clearToWrite(files.slice(1).map((f) => f.path)))) return;
    for (const file of files) await app.writePackage(file.path, file.entries, {});
    app.toast(`${fileName(files[0].path)} and ${files.length - 1} part${files.length === 2 ? '' : 's'} written`);
  }

  return { outlineToPresentation, abstractToPresentation, createAbstract, createHtml, createMaster };
}
