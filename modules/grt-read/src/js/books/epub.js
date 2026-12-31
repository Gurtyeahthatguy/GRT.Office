/** EPUB books, 2 and 3, read to be shown: the package, the reading order, the contents, and each chapter cleaned. */

import { parseXml } from '../core/xml.js';
import { resolveIn } from './zip.js';
import { cleanChapter } from './clean-html.js';
import { cleanStylesheet, MAX_SHEET, MAX_RULES } from './clean-css.js';

/** More chapters than this, and the book is refused. */
export const MAX_CHAPTERS = 5000;
/** A chapter longer than this is not shown. */
export const MAX_CHAPTER = 16 * 1024 * 1024;
const MAX_PACKAGE = 4 * 1024 * 1024;
const MAX_CONTENTS = 5000;
const MAX_TITLE = 300;

const CHAPTER_TYPES = new Set(['application/xhtml+xml', 'text/html', 'application/xml', 'text/xml', 'image/svg+xml']);

/** Elements by local name, whatever namespace the book wrote them in. */
const all = (scope, local) => [...scope.getElementsByTagNameNS('*', local)];
const first = (scope, local) => scope.getElementsByTagNameNS('*', local)[0] ?? null;
const words = (text) => String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);

async function xmlPart(zip, path, what, limit = MAX_PACKAGE) {
  const text = await zip.text(path, limit);
  if (text === null) throw new Error(`The book is missing ${what}`);
  return parseXml(text, what);
}

/** A chapter as a document: XHTML as XML when it is well-formed, as HTML when it is not. */
export function parseChapter(text, type = 'application/xhtml+xml') {
  if (type !== 'text/html' && !text.includes('<!ENTITY')) {
    try {
      return parseXml(text, 'the chapter');
    } catch {
      // Books with entities XML does not know, as &nbsp;, are read as HTML below.
    }
  }
  return new DOMParser().parseFromString(type === 'text/html' ? text : closedApart(text), 'text/html');
}

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);

/** XHTML's `<title/>` as `<title></title>`: HTML does not read the first as closed, and would take the rest of the chapter into it. */
const closedApart = (text) => text.replace(/<([a-zA-Z][\w:.-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)\s*\/>/g,
  (whole, name, rest) => (VOID.has(name.toLowerCase()) ? whole : `<${name}${rest}></${name}>`));

/**
 * Opens the book's package: what it is called, its chapters in reading order, and its contents.
 * @param {import('./zip.js').Zip} zip
 */
export async function readEpub(zip) {
  const container = await xmlPart(zip, 'META-INF/container.xml', 'its container');
  const rootfile = all(container, 'rootfile').find((n) => /oebps-package/i.test(n.getAttribute('media-type') ?? ''))
    ?? first(container, 'rootfile');
  const opfPath = resolveIn('', rootfile?.getAttribute('full-path') ?? '')?.path;
  if (!opfPath) throw new Error('The book does not say where its package is');
  const opf = await xmlPart(zip, opfPath, 'its package');

  const metadata = first(opf, 'metadata');
  const title = words(metadata ? first(metadata, 'title')?.textContent : '');
  const language = words(metadata ? first(metadata, 'language')?.textContent : '').slice(0, 35);
  const creators = metadata ? all(metadata, 'creator').slice(0, 20).map((n) => words(n.textContent)).filter(Boolean) : [];

  const manifest = new Map();
  for (const item of all(opf, 'item')) {
    const id = item.getAttribute('id');
    const href = resolveIn(opfPath, item.getAttribute('href') ?? '');
    if (!id || !href?.path || manifest.has(id)) continue;
    manifest.set(id, { path: href.path, type: (item.getAttribute('media-type') ?? '').toLowerCase().trim(), properties: (item.getAttribute('properties') ?? '').split(/\s+/) });
  }

  const spine = first(opf, 'spine');
  const chapters = [];
  for (const ref of spine ? all(spine, 'itemref') : []) {
    const item = manifest.get(ref.getAttribute('idref'));
    if (!item || !zip.has(item.path)) continue;
    if (chapters.length >= MAX_CHAPTERS) throw new Error(`The book has more than ${MAX_CHAPTERS} chapters, more than GRT Read opens`);
    chapters.push({ path: item.path, type: item.type, title: '', linear: ref.getAttribute('linear') !== 'no' });
  }
  if (!chapters.length) throw new Error('The book has no chapters to show');

  // A book locked with DRM cannot be read; only its fonts may be scrambled, and fonts are not loaded anyway.
  const encryption = await zip.text('META-INF/encryption.xml', MAX_PACKAGE).catch(() => null);
  if (encryption) {
    const doc = parseXml(encryption, 'its encryption list');
    const locked = new Set(all(doc, 'CipherReference').map((n) => resolveIn('', n.getAttribute('URI') ?? '')?.path).filter(Boolean));
    if (chapters.some((c) => locked.has(c.path))) throw new Error('The book is locked with DRM, which GRT Read does not open');
  }

  const book = new EpubBook(zip, { title, language, creators, chapters });
  const nav = [...manifest.values()].find((item) => item.properties.includes('nav'));
  const ncx = manifest.get(spine?.getAttribute('toc') ?? '') ?? [...manifest.values()].find((item) => item.type === 'application/x-dtbncx+xml');
  try {
    if (nav) book.contents = await navContents(zip, nav.path, book);
    if (!book.contents.length && ncx) book.contents = await ncxContents(zip, ncx.path, book);
  } catch {
    // A broken table of contents leaves the chapters themselves to be read.
    book.contents = [];
  }
  for (const entry of book.contents) {
    const chapter = book.chapters[entry.chapter];
    if (chapter && !chapter.title) chapter.title = entry.title;
  }
  book.chapters.forEach((chapter, i) => { if (!chapter.title) chapter.title = `Section ${i + 1}`; });
  if (!book.contents.length) book.contents = book.chapters.map((c, i) => ({ title: c.title, chapter: i, fragment: '', level: 0 }));
  return book;
}

/** The contents of an EPUB 3 book, from its navigation document. */
async function navContents(zip, path, book) {
  const text = await zip.text(path, MAX_CHAPTER);
  if (text === null) return [];
  const doc = parseChapter(text);
  const navs = all(doc, 'nav');
  const toc = navs.find((n) => /(^|\s)toc(\s|$)/.test(n.getAttributeNS('http://www.idpf.org/2007/ops', 'type') ?? n.getAttribute('epub:type') ?? '')) ?? navs[0];
  const out = [];
  const walk = (list, level) => {
    if (!list || level > 16) return;
    for (const li of [...list.children].filter((n) => n.localName === 'li')) {
      if (out.length >= MAX_CONTENTS) return;
      const label = [...li.children].find((n) => n.localName === 'a' || n.localName === 'span');
      const target = label?.localName === 'a' ? book.place(path, label.getAttribute('href')) : null;
      const title = words(label?.textContent);
      if (title && target) out.push({ title, ...target, level });
      walk([...li.children].find((n) => n.localName === 'ol'), level + 1);
    }
  };
  if (toc) walk([...toc.children].find((n) => n.localName === 'ol'), 0);
  return out;
}

/** The contents of an EPUB 2 book, from its NCX. */
async function ncxContents(zip, path, book) {
  const doc = await xmlPart(zip, path, 'its table of contents');
  const out = [];
  const walk = (parent, level) => {
    if (!parent || level > 16) return;
    for (const point of [...parent.children].filter((n) => n.localName === 'navPoint')) {
      if (out.length >= MAX_CONTENTS) return;
      const label = [...point.children].find((n) => n.localName === 'navLabel');
      const content = [...point.children].find((n) => n.localName === 'content');
      const target = content ? book.place(path, content.getAttribute('src')) : null;
      const title = words(label?.textContent);
      if (title && target) out.push({ title, ...target, level });
      walk(point, level + 1);
    }
  };
  walk(first(doc, 'navMap'), 0);
  return out;
}

export class EpubBook {
  constructor(zip, { title, language, creators, chapters }) {
    this.kind = 'epub';
    this.zip = zip;
    this.title = title;
    this.language = language;
    this.creators = creators;
    this.chapters = chapters;
    this.contents = [];
    this.byPath = new Map(chapters.map((c, i) => [c.path.toLowerCase(), i]));
    this.sheets = new Map();
  }

  get count() {
    return this.chapters.length;
  }

  /** Where an address written in an entry leads among the chapters, or null. */
  place(from, href) {
    const target = resolveIn(from, href ?? '');
    if (!target) return null;
    const chapter = this.byPath.get(target.path.toLowerCase());
    return chapter === undefined ? null : { chapter, fragment: target.fragment };
  }

  /** A style sheet inside the book, read once. */
  async sheet(path) {
    if (!this.sheets.has(path)) this.sheets.set(path, this.zip.text(path, MAX_SHEET).catch(() => null));
    return this.sheets.get(path);
  }

  /**
   * One chapter, cleaned and built in the page.
   * @returns {Promise<{root: HTMLElement, css: string, left: number}>}
   */
  async chapter(index, target = document) {
    const chapter = this.chapters[index];
    if (!chapter) throw new Error(`There is no chapter ${index + 1}`);
    const links = {
      link: (href) => this.place(chapter.path, href),
      picture: (href) => {
        const found = resolveIn(chapter.path, href);
        return found?.path && this.zip.has(found.path) ? this.zip.entry(found.path).name : null;
      },
    };
    if (/^image\//.test(chapter.type) && chapter.type !== 'image/svg+xml') {
      // A picture in the reading order is shown on its own.
      const shell = new DOMParser().parseFromString('<html><body><img></body></html>', 'text/html');
      shell.querySelector('img').setAttribute('src', encodeURIComponent(chapter.path.split('/').pop()));
      return { ...cleanChapter(shell, target, links), css: '' };
    }
    if (chapter.type && !CHAPTER_TYPES.has(chapter.type)) throw new Error('This chapter is in a form GRT Read does not show');
    if (this.zip.size(chapter.path) > MAX_CHAPTER) throw new Error('This chapter is too large to show');
    const text = await this.zip.text(chapter.path, MAX_CHAPTER);
    const { root, sheets, left } = cleanChapter(parseChapter(text ?? '', chapter.type), target, links);
    const budget = { rules: MAX_RULES };
    const css = [];
    for (const sheet of sheets) {
      if ('text' in sheet) css.push(cleanStylesheet(sheet.text, budget));
      else {
        const found = resolveIn(chapter.path, sheet.href);
        const source = found?.path ? await this.sheet(found.path) : null;
        if (source) css.push(cleanStylesheet(source, budget));
      }
    }
    return { root, css: css.filter(Boolean).join('\n'), left };
  }
}
