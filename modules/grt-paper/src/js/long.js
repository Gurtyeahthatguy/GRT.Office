/** Long documents: notes, bookmarks, references, captions, the table of contents and the index. */

import { makeBlock, OBJECT, runsText, NUMBER_FORMATS, normaliseHeadingNumbers, normaliseNoteSettings, cleanSources } from './core/editor/model.js';
import { insertObject, objectAt, insertBlockAt } from './core/editor/commands.js';
import { fromDom, point, collapsed } from './core/editor/selection.js';
import { documentFields, runListsOf } from './core/editor/fields.js';
import { tableAt } from './core/editor/tables.js';
import { formulaDialog } from './core/formula-dialog.js';
import { cleanLineNumbering } from './core/editor/line-numbers.js';

const escape = (text) => String(text ?? '').replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));

/**
 * @param {{model: () => object, editor: object, edit: Function, showPanel: Function, readFields: Function, toast: Function, done: Function}} app
 */
export function longDocument(app) {
  const model = () => app.model();
  const sel = () => {
    app.editor.readSelection();
    return app.editor.selection;
  };
  const put = (object) => {
    if (!sel()) return;
    app.edit(() => insertObject(model(), app.editor.selection, object));
    app.done();
  };

  /** Every citation in the document, in order. */
  const citations = () => {
    const out = [];
    for (const block of model().blocks) for (const { runs } of runListsOf(block)) for (const run of runs) if (run.object?.type === 'cite') out.push(run.object);
    return out;
  };

  /** The citation panel: a source's short name and details, filled in from `current` when one is being changed. */
  async function citationPanel(current = null) {
    const known = new Map();
    for (const cite of citations()) if (!known.has(cite.key)) known.set(cite.key, cite);
    for (const source of app.sources?.() ?? []) if (!known.has(source.key)) known.set(source.key, { ...source, type: 'cite' });
    const kinds = [['book', 'Book'], ['article', 'Article'], ['website', 'Web page'], ['thesis', 'Thesis'], ['report', 'Report'], ['misc', 'Other']];
    const v = (field) => escape(current?.[field] ?? '');
    const confirmed = await app.showPanel(current ? 'Edit Citation' : 'Citation', `
      <div class="form-grid">
        <label for="ci-key">Short name</label><input id="ci-key" data-field="key" list="ci-known" placeholder="Doe2020" maxlength="60" value="${v('key')}" />
        <datalist id="ci-known">${[...known.keys()].map((k) => `<option value="${escape(k)}">`).join('')}</datalist>
        <label for="ci-kind">Kind</label><select id="ci-kind" data-field="kind">${kinds.map(([value, l]) => `<option value="${value}"${current?.kind === value ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <label for="ci-author">Author</label><input id="ci-author" data-field="author" maxlength="500" value="${v('author')}" />
        <label for="ci-title">Title</label><input id="ci-title" data-field="title" maxlength="500" value="${v('title')}" />
        <label for="ci-year">Year</label><input id="ci-year" data-field="year" maxlength="20" value="${v('year')}" />
        <label for="ci-publisher">Publisher</label><input id="ci-publisher" data-field="publisher" maxlength="500" value="${v('publisher')}" />
        <label for="ci-url">URL</label><input id="ci-url" data-field="url" maxlength="500" value="${v('url')}" />
      </div>
      <p class="fp-note">${current ? 'Every citation of this source takes the details.' : 'A short name the document already cites brings its details with it; the others are left as typed.'} GRT never opens the URL.</p>`, current ? 'Apply' : 'Insert');
    if (!confirmed) return null;
    const f = app.readFields();
    const key = String(f.key ?? '').trim();
    if (!key) { app.toast('A citation needs a short name'); return null; }
    const typed = Object.fromEntries(['author', 'title', 'year', 'publisher', 'url'].map((field) => [field, String(f[field] ?? '').trim()]));
    return { known: known.get(key), key, kind: f.kind || 'book', typed };
  }

  /** A citation of a source: a new one, or one the document already cites, chosen by its short name. */
  async function insertCitation() {
    if (!sel()) return;
    const made = await citationPanel();
    if (!made) return;
    const typed = Object.fromEntries(Object.entries(made.typed).filter(([, value]) => value));
    put({ ...(made.known ?? {}), type: 'cite', key: made.key, kind: made.known && !typed.author && !typed.title ? made.known.kind : made.kind, ...typed });
  }

  /** A source's details in a panel, for the Bibliography Database; null when cancelled. */
  async function sourcePanel(source = null) {
    const kinds = [['book', 'Book'], ['article', 'Article'], ['website', 'Web page'], ['thesis', 'Thesis'], ['report', 'Report'], ['misc', 'Other']];
    const v = (field) => escape(source?.[field] ?? '');
    const ok = await app.showPanel(source ? 'Edit Source' : 'New Source', `
      <div class="form-grid">
        <label for="bs-key">Short name</label><input id="bs-key" data-field="key" maxlength="60" value="${v('key')}" placeholder="Doe2020" />
        <label for="bs-kind">Kind</label><select id="bs-kind" data-field="kind">${kinds.map(([value, l]) => `<option value="${value}"${source?.kind === value ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <label for="bs-author">Author</label><input id="bs-author" data-field="author" maxlength="500" value="${v('author')}" />
        <label for="bs-title">Title</label><input id="bs-title" data-field="title" maxlength="500" value="${v('title')}" />
        <label for="bs-year">Year</label><input id="bs-year" data-field="year" maxlength="20" value="${v('year')}" />
        <label for="bs-publisher">Publisher</label><input id="bs-publisher" data-field="publisher" maxlength="500" value="${v('publisher')}" />
        <label for="bs-url">URL</label><input id="bs-url" data-field="url" maxlength="500" value="${v('url')}" />
      </div>`, source ? 'Apply' : 'Add');
    if (!ok) return null;
    const made = cleanSources([app.readFields()])[0];
    if (!made) app.toast('A source needs a short name of letters, digits, dots, colons or dashes');
    return made ?? null;
  }

  /**
   * Tools › Bibliography Database: the sources kept with GRT on this computer, to cite in any document.
   * Nothing is fetched; a source goes into a document only as a citation of it.
   */
  async function bibliographyDatabase() {
    for (;;) {
      const list = app.sources();
      const rows = list.map((s, i) => `<tr><td><input type="radio" name="bib-pick" data-field="pick" value="${i}"${i === 0 ? ' checked' : ''} aria-label="${escape(s.key)}"></td><td>${escape(s.key)}</td><td>${escape(s.author ?? '')}</td><td>${escape(s.title ?? '')}</td><td>${escape(s.year ?? '')}</td></tr>`).join('');
      const choice = await app.showChoice('Bibliography Database', `
        ${list.length ? `<div class="bib-table"><table><thead><tr><th></th><th>Short name</th><th>Author</th><th>Title</th><th>Year</th></tr></thead><tbody>${rows}</tbody></table></div>` : '<p>No sources yet.</p>'}
        <p class="fp-note">Kept with GRT on this computer, not in the document; Insert › Citation offers them by short name.</p>`, [
        { id: 'close', label: 'Close' },
        ...(list.length ? [{ id: 'delete', label: 'Delete' }, { id: 'edit', label: 'Edit…' }, { id: 'insert', label: 'Insert Citation' }] : []),
        { id: 'cited', label: 'Add Cited Sources' },
        { id: 'new', label: 'New…', primary: true },
      ]);
      if (!choice || choice === 'close') return;
      const picked = list[Number(app.readFields().pick)] ?? null;
      if (choice === 'new') {
        const made = await sourcePanel();
        if (made && list.some((s) => s.key === made.key)) app.toast(`There is already a source called ${made.key}`);
        else if (made) app.setSources([...list, made]);
      } else if (choice === 'edit' && picked) {
        const made = await sourcePanel(picked);
        if (made && made.key !== picked.key && list.some((s) => s.key === made.key)) app.toast(`There is already a source called ${made.key}`);
        else if (made) app.setSources(list.map((s) => (s === picked ? made : s)));
      } else if (choice === 'delete' && picked) {
        app.setSources(list.filter((s) => s !== picked));
      } else if (choice === 'insert' && picked) {
        if (!sel()) return;
        put({ ...picked, type: 'cite' });
        return;
      } else if (choice === 'cited') {
        const known = new Set(list.map((s) => s.key));
        const fresh = cleanSources(citations()).filter((s) => !known.has(s.key));
        app.setSources([...list, ...fresh]);
        app.toast(fresh.length ? `${fresh.length} source${fresh.length === 1 ? '' : 's'} added from this document` : 'Every source this document cites is in the database already');
      }
    }
  }

  /** Edit › Reference › Citation: the citation at the cursor changed, and every other citation of the same source with it. */
  async function editCitation() {
    const at = sel()?.focus;
    let found = null;
    for (const offset of at ? [at.offset - 1, at.offset] : []) {
      const object = offset >= 0 ? objectAt(model(), { ...at, offset }) : null;
      if (object?.type === 'cite') { found = object; break; }
    }
    if (!found) { app.toast('Put the cursor just after a citation first'); return; }
    const made = await citationPanel(found);
    if (!made) return;
    const old = found.key;
    app.edit(() => {
      for (const cite of citations()) {
        if (cite !== found && cite.key !== old) continue;
        cite.key = made.key;
        cite.kind = made.kind;
        for (const [field, value] of Object.entries(made.typed)) { if (value) cite[field] = value; else delete cite[field]; }
      }
      return app.editor.selection;
    });
    app.done();
  }

  async function noteText(title, runs = []) {
    const confirmed = await app.showPanel(title, `<label class="stacked">Text of the note<textarea data-field="text" rows="5" data-enter-confirms>${escape(runsText(runs))}</textarea></label>`, 'Apply');
    return confirmed ? app.readFields().text.trim() : null;
  }

  async function insertNote(kind) {
    if (!sel()) return;
    const text = await noteText(kind === 'end' ? 'Endnote' : 'Footnote');
    if (text === null) return;
    put({ type: 'note', kind, runs: [{ text }] });
  }

  /** A footnote or endnote shown by a character of the person's choosing rather than a number, as LibreOffice's special notes. */
  async function insertSpecialNote() {
    if (!sel()) return;
    const confirmed = await app.showPanel('Footnote or endnote', `
      <fieldset><legend>Kind</legend>
        <label class="inline"><input type="radio" name="note-kind" data-field="kind" value="foot" checked> Footnote</label>
        <label class="inline"><input type="radio" name="note-kind" data-field="kind" value="end"> Endnote</label>
      </fieldset>
      <fieldset><legend>Numbering</legend>
        <label class="inline"><input type="radio" name="note-mark" data-field="numbering" value="auto" checked> Automatic</label>
        <label class="inline"><input type="radio" name="note-mark" data-field="numbering" value="mark"> Character</label>
        <input data-field="mark" maxlength="4" size="4" value="*" aria-label="Character">
      </fieldset>
      <label class="stacked">Text of the note<textarea data-field="text" rows="4"></textarea></label>`, 'Insert');
    if (!confirmed) return;
    const { kind, numbering, mark, text } = app.readFields();
    const own = numbering === 'mark' ? String(mark ?? '').trim().slice(0, 4) : '';
    put({ type: 'note', kind: kind === 'end' ? 'end' : 'foot', runs: [{ text: String(text ?? '').trim() }], ...(own ? { mark: own } : {}) });
  }

  const FORMAT_LABELS = { decimal: '1, 2, 3', 'lower-alpha': 'a, b, c', 'upper-alpha': 'A, B, C', 'lower-roman': 'i, ii, iii', 'upper-roman': 'I, II, III' };
  const formatOptions = (chosen, none = false) => [...(none ? [['', 'None']] : []), ...NUMBER_FORMATS.map((f) => [f, FORMAT_LABELS[f]])]
    .map(([v, l]) => `<option value="${v}"${v === chosen ? ' selected' : ''}>${escape(l)}</option>`).join('');

  /** How headings are numbered, as LibreOffice's chapter numbering. */
  async function headingNumbering() {
    const now = model().headingNumbers ?? { format: '', full: true, after: '', depth: 3 };
    const confirmed = await app.showPanel('Heading numbering', `
      <label class="stacked">Number<select data-field="format">${formatOptions(now.format, true)}</select></label>
      <label class="stacked">Levels numbered<select data-field="depth">${[1, 2, 3, 4].map((n) => `<option value="${n}"${n === now.depth ? ' selected' : ''}>Heading 1${n > 1 ? ` to ${n}` : ''}</option>`).join('')}</select></label>
      <label class="inline"><input type="checkbox" data-field="full"${now.full ? ' checked' : ''}> Show the levels above, as 1.2.3</label>
      <label class="stacked">After the number<input data-field="after" maxlength="5" value="${escape(now.after)}" placeholder="such as . or )"></label>`, 'Apply');
    if (!confirmed) return;
    const fields = app.readFields();
    app.edit(() => {
      model().headingNumbers = normaliseHeadingNumbers({ ...fields, depth: Number(fields.depth) });
      model().dirty = true;
      return app.editor.selection;
    });
    app.done();
  }

  /** How footnotes and endnotes count. */
  async function noteSettings() {
    const now = model().noteSettings;
    const part = (kind, label) => `<fieldset><legend>${label}</legend>
      <label class="stacked">Numbers<select data-field="${kind}Format">${formatOptions(now[kind].format)}</select></label>
      <label class="stacked">Start at<input type="number" min="1" max="9999" data-field="${kind}Start" value="${now[kind].start}"></label>
    </fieldset>`;
    const confirmed = await app.showPanel('Footnotes and endnotes', `${part('foot', 'Footnotes')}${part('end', 'Endnotes')}`, 'Apply');
    if (!confirmed) return;
    const f = app.readFields();
    app.edit(() => {
      model().noteSettings = normaliseNoteSettings({ foot: { format: f.footFormat, start: f.footStart }, end: { format: f.endFormat, start: f.endStart } });
      model().dirty = true;
      return app.editor.selection;
    });
    app.done();
  }

  /** Tools › Line Numbering: numbers beside every so many lines, in the margin, on screen and on paper. */
  async function lineNumbering() {
    const now = model().lineNumbering;
    const n = now ?? cleanLineNumbering({});
    const positions = [['left', 'Left'], ['right', 'Right'], ['inner', 'Inner'], ['outer', 'Outer']];
    const confirmed = await app.showPanel('Line Numbering', `
      <label class="check"><input type="checkbox" data-field="on"${now ? ' checked' : ''}> Show numbering</label>
      <fieldset><legend>View</legend><div class="form-grid">
        <label for="ln-pos">Position</label><select id="ln-pos" data-field="position">${positions.map(([v, l]) => `<option value="${v}"${n.position === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
        <label for="ln-dist">Spacing (mm)</label><input id="ln-dist" type="number" min="0" max="50" step="0.5" data-field="distance" value="${n.distance}">
        <label for="ln-every">Interval</label><input id="ln-every" type="number" min="1" max="100" data-field="every" value="${n.every}">
      </div></fieldset>
      <fieldset><legend>Separator</legend><div class="form-grid">
        <label for="ln-sep">Text</label><input id="ln-sep" data-field="separator" maxlength="10" value="${escape(n.separator ?? '')}">
        <label for="ln-sepevery">Every</label><input id="ln-sepevery" type="number" min="1" max="100" data-field="separatorEvery" value="${n.separatorEvery ?? 3}">
      </div></fieldset>
      <fieldset><legend>Count</legend>
        <label class="check"><input type="checkbox" data-field="countBlank"${n.countBlank ? ' checked' : ''}> Blank lines</label>
        <label class="check"><input type="checkbox" data-field="restart"${n.restart ? ' checked' : ''}> Restart every new page</label>
      </fieldset>
      <p class="fp-note">Tables, pictures and text in frames are not counted, as in Writer.</p>`, 'Apply');
    if (!confirmed) return;
    const f = app.readFields();
    app.edit(() => {
      model().lineNumbering = f.on ? cleanLineNumbering({ ...f, separator: f.separator || undefined }) : null;
      model().dirty = true;
      return app.editor.selection;
    });
    app.done();
  }

  /** Edits the note whose number was clicked. */
  async function editNote(holder) {
    const char = holder.querySelector('.object-char')?.firstChild;
    const at = char ? fromDom(app.editor.surface, { rangeCount: 1, anchorNode: char, anchorOffset: 0, focusNode: char, focusOffset: 0 })?.anchor : null;
    const object = at ? objectAt(model(), at) : null;
    if (object?.type !== 'note') return;
    const text = await noteText(object.kind === 'end' ? 'Endnote' : 'Footnote', object.runs);
    if (text === null) return;
    app.edit(() => {
      object.runs = [{ text }];
      return collapsed(point(at.blockId, at.offset + 1, at.itemIndex));
    });
    app.done();
  }

  async function insertBookmark() {
    if (!sel()) return;
    const confirmed = await app.showPanel('Bookmark', '<label class="stacked">Name<input data-field="name" placeholder="Results"></label>', 'Insert');
    const name = confirmed ? app.readFields().name.trim() : '';
    if (!name) return;
    if (documentFields(model()).bookmarks.has(name)) {
      app.toast(`There is already a bookmark called ${name}`);
      return;
    }
    put({ type: 'bookmark', name });
  }

  /** A reference to a heading, a caption or a bookmark, showing its words, its number or its page. */
  async function insertReference() {
    if (!sel()) return;
    const fields = documentFields(model());
    const targets = [
      ...fields.headings.map((h) => [`heading:${h.blockId}`, `Heading: ${h.text}`]),
      ...[...fields.seqs].map(([id, seq]) => [id, `${seq.name} ${seq.number}: ${seq.text.replace(OBJECT, '').slice(0, 60)}`]),
      ...[...fields.bookmarks.keys()].map((name) => [name, `Bookmark: ${name}`]),
    ];
    if (targets.length === 0) {
      app.toast('Nothing to refer to yet: add headings, captions or bookmarks first');
      return;
    }
    const confirmed = await app.showPanel('Cross-reference', `
      <label class="stacked">Refer to<select data-field="target">${targets.map(([v, l]) => `<option value="${escape(v)}">${escape(l)}</option>`).join('')}</select></label>
      <label class="stacked">Show<select data-field="show"><option value="number">Its name and number, or its heading</option><option value="text">Its text</option><option value="page">Its page</option></select></label>`, 'Insert');
    if (!confirmed) return;
    const f = app.readFields();
    put({ type: 'ref', target: f.target, show: f.show });
  }

  /** A numbered caption: on a picture its own, after a table a paragraph of its own. */
  async function insertCaption() {
    if (!sel()) return;
    const at = app.editor.selection.anchor;
    const block = model().block(at.blockId);
    const table = tableAt(model(), app.editor.selection)?.block;
    const kind = block?.kind === 'image' ? 'Figure' : table ? 'Table' : 'Figure';
    const confirmed = await app.showPanel('Caption', `
      <label class="stacked">Category<select data-field="name">${['Figure', 'Table', 'Illustration', 'Drawing', 'Text'].map((n) => `<option${n === kind ? ' selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="stacked">Caption<input data-field="text" placeholder="What it shows"></label>`, 'Insert');
    if (!confirmed) return;
    const f = app.readFields();
    const runs = [{ text: `${f.name} ` }, { text: OBJECT, object: { type: 'seq', name: f.name } }, ...(f.text ? [{ text: `: ${f.text}` }] : [])];
    app.edit(() => {
      if (block?.kind === 'image') {
        block.caption = runs;
        return app.editor.selection;
      }
      const anchor = table ?? block;
      const caption = { ...makeBlock('paragraph'), style: 'caption', runs };
      const index = model().indexOf(anchor.id) + 1;
      model().insertBlock(caption, index);
      return collapsed(point(caption.id, runsText(runs).length));
    });
    app.done();
  }

  function insertGenerated(kind) {
    if (!sel()) return;
    app.edit(() => insertBlockAt(model(), app.editor.selection, makeBlock(kind)));
    app.done();
  }

  async function insertIndexEntry() {
    if (!sel()) return;
    const { start, end } = { start: app.editor.selection.anchor, end: app.editor.selection.focus };
    const chosen = start.blockId === end.blockId && start.itemIndex === end.itemIndex
      ? runsText(model().runsOf(start.blockId, start.itemIndex)).slice(Math.min(start.offset, end.offset), Math.max(start.offset, end.offset)).replaceAll(OBJECT, '') : '';
    const confirmed = await app.showPanel('Index entry', `
      <label class="stacked">Entry<input data-field="term" value="${escape(chosen)}"></label>
      <label class="stacked">Under it, a second level<input data-field="sub"></label>`, 'Insert');
    if (!confirmed) return;
    const f = app.readFields();
    if (!f.term.trim()) return;
    // The entry marks the place after the selected words.
    app.editor.selection = collapsed(Math.max(start.offset, end.offset) === start.offset ? start : end);
    app.edit(() => insertObject(model(), app.editor.selection, { type: 'index', term: f.term.trim(), ...(f.sub.trim() ? { sub: f.sub.trim() } : {}) }));
    app.done();
  }

  /** The link the caret is in: its address and where its runs start and end. */
  function linkHere() {
    const at = sel()?.focus;
    if (!at) return null;
    const runs = model().runsOf(at.blockId, at.itemIndex) ?? [];
    let seen = 0;
    const spans = runs.map((run) => { const span = { run, from: seen, to: seen + run.text.length }; seen = span.to; return span; });
    const i = spans.findIndex((s) => s.run.link && s.from <= at.offset && at.offset <= s.to && (s.from < at.offset || s.to > at.offset || s.run.text.length === 0));
    if (i === -1) return null;
    const href = spans[i].run.link;
    let a = i;
    let b = i;
    while (a > 0 && spans[a - 1].run.link === href) a -= 1;
    while (b < spans.length - 1 && spans[b + 1].run.link === href) b += 1;
    return { at, href, from: spans[a].from, to: spans[b].to, text: spans.slice(a, b + 1).map((s) => s.run.text).join('') };
  }

  /** Edit › Hyperlink: the link at the cursor, its address and its words changed, or the link taken off. */
  async function editLink() {
    const link = linkHere();
    if (!link) { app.toast('Put the cursor in a link first'); return; }
    const confirmed = await app.showPanel('Edit Hyperlink', `
      <label class="stacked">Address, or a place in this document<input data-field="href" value="${escape(link.href)}"></label>
      <label class="stacked">Text<input data-field="text" value="${escape(link.text.replaceAll(OBJECT, ''))}"></label>
      <p class="fp-note">An empty address takes the link off and leaves the words. GRT never opens a web address by itself.</p>`, 'Apply');
    if (!confirmed) return;
    const f = app.readFields();
    const href = String(f.href ?? '').trim();
    const text = String(f.text ?? '');
    const { at } = link;
    app.edit(() => {
      const runs = model().runsOf(at.blockId, at.itemIndex);
      let seen = 0;
      const out = [];
      let first = null;
      for (const run of runs) {
        const a = seen;
        const b = seen + run.text.length;
        seen = b;
        if (b <= link.from || a >= link.to) { out.push(run); continue; }
        // Words changed are put in one run with the look of the link's first.
        if (text !== link.text.replaceAll(OBJECT, '')) {
          if (!first) { first = run; out.push({ ...run, object: undefined, text, link: href || undefined }); }
          continue;
        }
        out.push({ ...run, link: href || undefined });
      }
      model().setRuns(at.blockId, out.map((run) => Object.fromEntries(Object.entries(run).filter(([, value]) => value !== undefined))), at.itemIndex);
      return collapsed(point(at.blockId, Math.min(at.offset, link.from + (first ? text.length : link.to - link.from)), at.itemIndex));
    });
    app.done();
  }

  async function insertLink() {
    if (!sel()) return;
    // In a link already, Insert › Hyperlink changes it, as Writer's dialog does.
    if (linkHere() && app.editor.selection.anchor.offset === app.editor.selection.focus.offset) { await editLink(); return; }
    const fields = documentFields(model());
    const places = [...fields.headings.map((h) => [`#${h.blockId}`, `Heading: ${h.text}`]), ...[...fields.bookmarks.keys()].map((n) => [`#${n}`, `Bookmark: ${n}`])];
    const confirmed = await app.showPanel('Hyperlink', `
      <label class="stacked">Address, or a place in this document<input data-field="href" list="link-places" placeholder="https://… or #Results"></label>
      <datalist id="link-places">${places.map(([v, l]) => `<option value="${escape(v)}">${escape(l)}</option>`).join('')}</datalist>
      ${app.editor.selection.anchor.offset === app.editor.selection.focus.offset && app.editor.selection.anchor.blockId === app.editor.selection.focus.blockId ? '<label class="stacked">Text<input data-field="text" placeholder="the address itself when left empty"></label>' : ''}
      <p class="fp-note">GRT never opens a web address by itself; the link is kept in the document for whoever reads it.</p>`, 'Apply');
    if (!confirmed) return;
    const fieldsRead = app.readFields();
    const href = fieldsRead.href.trim();
    app.edit(() => {
      const { anchor, focus } = app.editor.selection;
      if (anchor.blockId === focus.blockId && anchor.itemIndex === focus.itemIndex && anchor.offset === focus.offset) {
        // No words chosen: the link goes in as words of its own at the cursor.
        if (!href) return app.editor.selection;
        const words = String(fieldsRead.text ?? '').trim() || href;
        const runs = model().runsOf(anchor.blockId, anchor.itemIndex);
        let seen = 0;
        const out = [];
        let done = false;
        for (const run of runs) {
          const a = seen;
          seen += run.text.length;
          if (!done && !run.object && anchor.offset >= a && anchor.offset <= seen) {
            const cut = anchor.offset - a;
            if (cut > 0) out.push({ ...run, text: run.text.slice(0, cut) });
            out.push({ ...run, text: words, link: href });
            if (cut < run.text.length) out.push({ ...run, text: run.text.slice(cut) });
            done = true;
          } else out.push(run);
        }
        if (!done) out.push({ text: words, link: href });
        model().setRuns(anchor.blockId, out, anchor.itemIndex);
        return collapsed(point(anchor.blockId, anchor.offset + words.length, anchor.itemIndex));
      }
      if (anchor.blockId !== focus.blockId || anchor.itemIndex !== focus.itemIndex) return app.editor.selection;
      const runs = model().runsOf(anchor.blockId, anchor.itemIndex);
      const from = Math.min(anchor.offset, focus.offset);
      const to = Math.max(anchor.offset, focus.offset);
      let seen = 0;
      const out = [];
      for (const run of runs) {
        const a = seen;
        const b = seen + run.text.length;
        seen = b;
        if (b <= from || a >= to || run.object) { out.push(run); continue; }
        if (a < from) out.push({ ...run, text: run.text.slice(0, from - a) });
        out.push({ ...run, text: run.text.slice(Math.max(0, from - a), Math.min(run.text.length, to - a)), link: href || undefined });
        if (b > to) out.push({ ...run, text: run.text.slice(to - a) });
      }
      model().setRuns(anchor.blockId, out, anchor.itemIndex);
      return app.editor.selection;
    });
    app.done();
  }

  /** The formula dialog every program shares. */
  const formulaText = (object = {}) => formulaDialog(object, app.formulaOptions?.() ?? {});

  async function insertFormula() {
    if (!sel()) return;
    const object = await formulaText();
    if (object) put(object);
  }

  /** Edits the formula that was clicked. */
  async function editFormula(holder) {
    const char = holder.querySelector('.object-char')?.firstChild;
    const at = char ? fromDom(app.editor.surface, { rangeCount: 1, anchorNode: char, anchorOffset: 0, focusNode: char, focusOffset: 0 })?.anchor : null;
    const object = at ? objectAt(model(), at) : null;
    if (object?.type !== 'math') return;
    const next = await formulaText(object);
    if (!next) return;
    app.edit(() => {
      Object.assign(object, next);
      if (!next.display) delete object.display;
      if (!next.mathml) delete object.mathml;
      if (!next.format) delete object.format;
      if (!next.tex) delete object.tex;
      return collapsed(point(at.blockId, at.offset + 1, at.itemIndex));
    });
    app.done();
  }

  return {
    insertFormula, editFormula,
    insertNote, insertSpecialNote, insertCitation, editCitation, editLink, lineNumbering, bibliographyDatabase, headingNumbering, noteSettings, editNote, insertBookmark, insertReference, insertCaption, insertIndexEntry, insertLink,
    insertToc: () => insertGenerated('toc'),
    insertIndex: () => insertGenerated('index'),
    insertField: (field) => put({ type: 'field', field }),
  };
}

/** Page numbers in what the layout knows: the contents, the index, references and page fields. */
export function fillPageNumbers(root, pageOfBlock, total) {
  for (const holder of root.querySelectorAll('[data-page-of]')) {
    const pages = [...new Set(holder.dataset.pageOf.split(' ').filter(Boolean).map((id) => pageOfBlock(id)).filter((n) => n !== null))].sort((a, b) => a - b);
    holder.textContent = pages.length ? pages.join(', ') : '?';
  }
  for (const field of root.querySelectorAll('.field-page')) {
    const id = field.closest('[data-block]')?.dataset.block;
    field.textContent = String((id && pageOfBlock(id)) ?? 1);
  }
  for (const field of root.querySelectorAll('.field-pages')) field.textContent = String(total);
}

/** Goes where a link of the document points, when it points inside it. */
export function followLink(surface, element) {
  const href = element.dataset.href ?? '';
  const goto = element.dataset.goto ?? (href.startsWith('#') ? href.slice(1) : null);
  if (!goto) return false;
  const target = surface.querySelector(`[data-block="${CSS.escape(goto)}"]`)
    ?? [...surface.querySelectorAll('.object-bookmark')].find((mark) => mark.dataset.name === goto);
  target?.scrollIntoView({ block: 'center' });
  return !!target;
}
