/** A book on screen, to read only: an EPUB chapter by chapter, an XPS document or a comic page by page. */

import { Pictures } from './pictures.js';

/** What every chapter is drawn with before its own sheets, inside its own shadow tree. */
const CHAPTER_CSS = `
:host { display: block; }
.book-html { color: #1b1b1b; font-family: serif; font-size: calc(var(--book-zoom, 1) * 18px); line-height: 1.55; overflow-wrap: break-word; }
.book-body { margin: 0; }
img, svg, video { max-width: 100%; height: auto; }
table { border-collapse: collapse; max-width: 100%; }
pre { white-space: pre-wrap; }
.book-link { color: #1a4fa0; text-decoration: underline; cursor: pointer; }
.book-outside { text-decoration: underline dotted; cursor: help; }
.book-not-played, .book-missing { color: #666; font-style: italic; }
`;

/** Pages drawn at once at most; those farthest from the one read are let go. */
const KEEP_DRAWN = 24;
const GAP = 16;

export class BookView {
  /**
   * @param {{area: HTMLElement, contents: HTMLElement, onChange?: Function, onError?: Function}} parts
   */
  constructor({ area, contents, onChange = () => {}, onError = () => {} }) {
    this.area = area;
    this.contents = contents;
    this.onChange = onChange;
    this.onError = onError;
    this.book = null;
    this.pictures = null;
    this.index = 0;
    this.scale = 1;
    this.pages = [];
    this.drawn = new Map();
    this.serial = 0;
    this.observer = typeof IntersectionObserver === 'function'
      ? new IntersectionObserver((entries) => this.seen(entries), { root: area, rootMargin: '150% 0px', threshold: 0 })
      : null;
    let queued = false;
    area.addEventListener('scroll', () => {
      if (queued || !this.paged) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; this.track(); });
    }, { passive: true });
  }

  get open() {
    return this.book !== null;
  }

  get paged() {
    return this.book !== null && this.book.kind !== 'epub';
  }

  get count() {
    return this.book?.count ?? 0;
  }

  /** "Chapter 2 of 12", or "Page 3 of 40". */
  label() {
    if (!this.book) return '';
    return `${this.paged ? 'Page' : 'Chapter'} ${this.index + 1} of ${this.count}`;
  }

  /** Shows a book in place of whatever was shown; the book's pictures are its own until it closes. */
  async show(book, { scale = 1, makeUrl, dropUrl } = {}) {
    await this.close();
    this.book = book;
    this.pictures = new Pictures(book.zip, { ...(makeUrl ? { makeUrl } : {}), ...(dropUrl ? { dropUrl } : {}) });
    this.index = 0;
    this.scale = book.kind === 'epub' ? 1 : scale;
    this.area.classList.toggle('book-paged', this.paged);
    this.area.classList.remove('hidden');
    this.contents.classList.remove('hidden');
    this.listContents();
    if (this.paged) this.layoutPages();
    else await this.showChapter(0);
    this.onChange();
  }

  /** Lets the book go: its elements, its pictures and their addresses. */
  async close() {
    this.serial += 1;
    this.observer?.disconnect();
    this.drawn.clear();
    this.pages = [];
    this.area.replaceChildren();
    this.contents.replaceChildren();
    this.area.classList.add('hidden');
    this.contents.classList.add('hidden');
    const pictures = this.pictures;
    this.pictures = null;
    this.book = null;
    if (pictures) await pictures.close();
  }

  listContents() {
    const list = document.createElement('ol');
    list.className = 'book-contents-list';
    const entries = this.book.kind === 'epub'
      ? this.book.contents
      : this.book.pages.slice(0, 2000).map((_, i) => ({ title: `Page ${i + 1}`, chapter: i, fragment: '', level: 0 }));
    for (const entry of entries) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = entry.title;
      button.title = entry.title;
      button.dataset.chapter = String(entry.chapter);
      button.style.paddingLeft = `${6 + Math.min(entry.level, 8) * 12}px`;
      button.addEventListener('click', () => this.go(entry.chapter, entry.fragment).catch((e) => this.onError(e)));
      item.append(button);
      list.append(item);
    }
    const heading = document.createElement('h2');
    heading.textContent = this.book.kind === 'epub' ? 'Contents' : 'Pages';
    this.contents.replaceChildren(heading, list);
    this.markCurrent();
  }

  markCurrent() {
    let marked = false;
    for (const button of this.contents.querySelectorAll('button[data-chapter]')) {
      const current = Number(button.dataset.chapter) === this.index && !marked;
      button.classList.toggle('current', current);
      if (current) marked = true;
    }
  }

  /** Goes to a chapter or a page, and to a place inside a chapter when one is named. */
  async go(index, fragment = '') {
    if (!this.book) return;
    const target = Math.max(0, Math.min(this.count - 1, Math.round(index)));
    if (this.paged) {
      this.index = target;
      const page = this.pages[target];
      if (page) {
        this.area.scrollTop = page.offsetTop - GAP;
        await this.draw(target);
      }
      this.markCurrent();
      this.onChange();
      return;
    }
    if (target !== this.index || !this.area.querySelector('.book-chapter')) await this.showChapter(target);
    const host = this.area.querySelector('.book-chapter');
    const place = fragment && host?.shadowRoot ? host.shadowRoot.getElementById(fragment) : null;
    if (place) place.scrollIntoView({ block: 'start' });
    else if (!fragment) this.area.scrollTop = 0;
  }

  next() { return this.go(this.index + 1); }

  previous() { return this.go(this.index - 1); }

  first() { return this.go(0); }

  last() { return this.go(this.count - 1); }

  /** One EPUB chapter, rebuilt clean in a shadow tree so its style stays inside it. */
  async showChapter(index) {
    const serial = (this.serial += 1);
    const book = this.book;
    const { root, css } = await book.chapter(index, document);
    if (serial !== this.serial || book !== this.book) return;
    this.index = index;

    const host = document.createElement('article');
    host.className = 'book-chapter';
    host.style.setProperty('--book-zoom', String(this.scale));
    const shadow = host.attachShadow({ mode: 'open' });
    const base = document.createElement('style');
    base.textContent = CHAPTER_CSS;
    const own = document.createElement('style');
    own.textContent = css;
    shadow.append(base, own, root);
    shadow.addEventListener('click', (event) => this.follow(event));
    shadow.addEventListener('keydown', (event) => { if (event.key === 'Enter') this.follow(event); });

    const turns = document.createElement('nav');
    turns.className = 'book-turns';
    const button = (label, to, disabled) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = label;
      b.disabled = disabled;
      b.addEventListener('click', () => this.go(to).catch((e) => this.onError(e)));
      return b;
    };
    const where = document.createElement('span');
    where.className = 'muted';
    where.textContent = this.label();
    turns.append(button('Previous chapter', index - 1, index === 0), where, button('Next chapter', index + 1, index >= this.count - 1));

    this.area.replaceChildren(host, turns);
    this.area.scrollTop = 0;
    await this.fillPictures(shadow, serial);
    this.markCurrent();
    this.onChange();
  }

  /** A click on a link inside the book goes to its place; a link out of the book does nothing. */
  follow(event) {
    const link = event.target?.closest?.('.book-link');
    if (!link) return;
    event.preventDefault();
    this.go(Number(link.dataset.chapter), link.dataset.fragment ?? '').catch((e) => this.onError(e));
  }

  /** Each picture of a chapter, drawn once its bytes are checked; a refused one says why. */
  async fillPictures(scope, serial) {
    for (const node of scope.querySelectorAll('[data-picture]')) {
      const made = await this.pictures.picture(node.getAttribute('data-picture'));
      if (serial !== this.serial) return;
      node.removeAttribute('data-picture');
      if (made.url) node.setAttribute(node.localName === 'img' ? 'src' : 'href', made.url);
      else if (node.localName === 'img') {
        const note = document.createElement('span');
        note.className = 'book-missing';
        note.textContent = `[${node.getAttribute('alt') ? `${node.getAttribute('alt')}: ` : ''}${made.refused}]`;
        node.replaceWith(note);
      } else node.remove();
    }
  }

  // Pages, for XPS and comics

  layoutPages() {
    this.observer?.disconnect();
    this.drawn.clear();
    this.pages = this.book.pages.map((page, i) => {
      const box = document.createElement('div');
      box.className = 'book-page';
      box.dataset.index = String(i);
      const number = document.createElement('span');
      number.className = 'page-number';
      number.textContent = String(i + 1);
      box.append(number);
      this.size(box, page);
      this.observer?.observe(box);
      return box;
    });
    this.area.replaceChildren(...this.pages);
    // The first pages are drawn at once, without waiting to be seen.
    for (let i = 0; i < Math.min(3, this.pages.length); i += 1) this.draw(i).catch((e) => this.onError(e));
  }

  size(box, page) {
    box.style.width = `${Math.round(page.width * this.scale)}px`;
    box.style.height = `${Math.round(page.height * this.scale)}px`;
  }

  seen(entries) {
    for (const entry of entries) {
      if (entry.isIntersecting) this.draw(Number(entry.target.dataset.index)).catch((e) => this.onError(e));
    }
  }

  /** Draws one page, unless it is already drawn. */
  async draw(index) {
    const box = this.pages[index];
    if (!box || this.drawn.has(index)) return;
    const book = this.book;
    this.drawn.set(index, null);
    const page = book.pages[index];
    let content;
    if (book.kind === 'xps') {
      try {
        content = (await book.page(index, document, this.pictures)).svg;
      } catch (error) {
        content = document.createElement('p');
        content.className = 'book-missing';
        content.textContent = `This page could not be drawn: ${error?.message ?? error}`;
      }
    } else {
      const made = await this.pictures.picture(page.path);
      if (made.url) {
        content = document.createElement('img');
        content.alt = `Page ${index + 1}`;
        content.src = made.url;
        // A page whose shape was guessed takes its own once its picture is read.
        if (made.width > 0 && made.height > 0 && (made.width !== page.width || made.height !== page.height)) {
          Object.assign(page, { width: made.width, height: made.height });
          this.size(box, page);
        }
      } else {
        content = document.createElement('p');
        content.className = 'book-missing';
        content.textContent = `This page is ${made.refused}.`;
      }
    }
    if (book !== this.book || !this.drawn.has(index)) return;
    content.classList?.add('book-page-content');
    box.append(content);
    this.drawn.set(index, content);
    this.forgetFar();
  }

  /** Lets go of pages far from the one read, so a long document does not fill the memory. */
  forgetFar() {
    if (this.drawn.size <= KEEP_DRAWN) return;
    const far = [...this.drawn.keys()].sort((a, b) => Math.abs(b - this.index) - Math.abs(a - this.index));
    for (const index of far.slice(0, this.drawn.size - KEEP_DRAWN)) {
      this.drawn.get(index)?.remove();
      this.drawn.delete(index);
    }
  }

  /** The page at the top third of the view is the one being read. */
  track() {
    if (!this.paged || !this.pages.length) return;
    const line = this.area.scrollTop + this.area.clientHeight / 3;
    let low = 0;
    let high = this.pages.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (this.pages[middle].offsetTop <= line) low = middle; else high = middle - 1;
    }
    if (low !== this.index) {
      this.index = low;
      this.markCurrent();
      this.onChange();
    }
  }

  /** The zoom that fits the widest page to the view. */
  fitWidth() {
    if (!this.paged) return 1;
    const widest = Math.max(...this.book.pages.map((p) => p.width));
    const room = Math.max(200, (this.area.clientWidth || 800) - 2 * 24);
    return Math.max(0.1, Math.min(6, room / widest));
  }

  /** Sets the zoom: the pages' size, or the size of a chapter's words. */
  async setScale(scale) {
    if (!this.book) return;
    this.scale = Math.max(this.paged ? 0.1 : 0.5, Math.min(this.paged ? 6 : 3, scale));
    if (!this.paged) {
      this.area.querySelector('.book-chapter')?.style.setProperty('--book-zoom', String(this.scale));
      return;
    }
    const keep = this.index;
    this.book.pages.forEach((page, i) => this.size(this.pages[i], page));
    await this.go(keep);
  }
}
