/**
 * Draw's Tools and Edit commands on the text of a drawing: Thesaurus, the language and its hyphenation, Hangul and Hanja,
 * Fields, Paste Special, and the Development Tools and XML Filter Settings that show what a drawing is made of.
 */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { thesaurusChoice } from './core/proofing-ui.js';
import { askHanja, walkHanja } from './core/hanja.js';
import { NAMES as LANGUAGE_NAMES, askLanguage } from './core/language.js';
import { fieldParts, fieldMark, TEXT_FIELD_LABELS } from './core/formats/text-fields.js';

const LETTER = /[\p{L}\p{M}'’-]/u;
const LIMIT = 2000;

/**
 * @param {Object} app model(), change(mutate), draw(), toast(text), chosen() -> {nodes: string[], objects: string[]},
 *   editor() -> the text box being typed in or null, language() -> the spelling language, clipboard() -> {text, html} or null
 */
export function graphTools(app) {
  const model = () => app.model();

  /** Every text of the chosen shapes, or of the page when none is chosen: a node's text, a line's label, a drawing's text, a table's cells. */
  function texts(all = false) {
    const m = model();
    const chosen = app.chosen();
    const none = all || (!chosen.nodes.length && !chosen.objects.length);
    const out = [];
    for (const n of m.nodes) if (none || chosen.nodes.includes(n.id)) out.push({ label: 'Shape', get: () => m.node(n.id)?.text ?? null, set: (t) => m.setText(n.id, t) });
    if (none) for (const e of m.edges) out.push({ label: 'Line', get: () => m.edge(e.id)?.label ?? null, set: (t) => m.setEdgeLabel(e.id, t) });
    for (const o of m.objects) {
      if (!none && !chosen.objects.includes(o.id)) continue;
      if (o.kind === 'table') {
        o.cells.forEach((row, r) => row.forEach((_, c) => out.push({ label: 'Cell', get: () => o.cells[r]?.[c] ?? null, set: (t) => { o.cells[r][c] = t; } })));
      } else if (typeof o.text === 'string') out.push({ label: o.name || 'Drawing', get: () => o.text, set: (t) => { o.text = t; } });
    }
    return out.slice(0, LIMIT);
  }

  /** Tools › Thesaurus: a word put in place of the one at the caret, or of the one word a chosen shape holds. */
  async function thesaurus() {
    const input = app.editor();
    let target = null;
    if (input) {
      const text = input.value;
      let from = input.selectionStart ?? text.length;
      let to = input.selectionEnd ?? from;
      if (from === to) {
        while (from > 0 && LETTER.test(text[from - 1])) from -= 1;
        while (to < text.length && LETTER.test(text[to])) to += 1;
      }
      const word = text.slice(from, to);
      if (word.trim()) target = { word, put: (next) => { input.value = text.slice(0, from) + next + text.slice(to); input.focus(); input.setSelectionRange?.(from + next.length, from + next.length); } };
    } else {
      const one = texts().filter((t) => typeof t.get() === 'string' && t.get().trim());
      const word = one.length === 1 ? one[0].get().trim() : '';
      if (/^[\p{L}\p{M}'’-]+$/u.test(word)) target = { word, put: (next) => app.change(() => { one[0].set(one[0].get().replace(word, next)); }) };
    }
    if (!target) { app.toast('Choose a shape holding one word, or put the cursor in a word while typing'); return false; }
    const to = await thesaurusChoice(target.word, app.language());
    if (!to) return false;
    target.put(to);
    return true;
  }

  /** Tools › Language › Hangul/Hanja Conversion: each word the list knows, text by text, as one step to undo. */
  async function hanja() {
    const how = await askHanja();
    if (!how) return 0;
    const list = texts();
    const before = model().snapshot();
    const { done, closed } = await walkHanja(list.map((t) => ({ text: () => { const v = t.get(); return typeof v === 'string' ? v : null; }, set: (next) => { t.set(next); app.draw(); } })), how);
    if (done) app.commit(before);
    app.toast(done ? `${done} word(s) converted` : closed ? 'Nothing converted' : 'No word to convert');
    return done;
  }

  /** Tools › Language › For All Text: the drawing's language, which spelling and hyphenation go by, kept in the file. */
  async function languageForAll() {
    const tag = await askLanguage('all', model().meta.language ?? '');
    if (tag === null) return;
    app.change(() => { if (tag) model().meta.language = tag; else delete model().meta.language; });
    app.toast(tag ? `The drawing is in ${LANGUAGE_NAMES.get(tag) ?? tag}` : 'The drawing uses the program\'s language again');
  }

  /** Tools › Language › Hyphenation: long words of the chosen shapes broken at the end of a line, with a hyphen. */
  function hyphenation() {
    const { nodes, objects } = app.chosen();
    const items = [...nodes.map((id) => model().node(id)), ...objects.map((id) => model().objects.find((o) => o.id === id))].filter((x) => x && typeof x.text === 'string');
    if (!items.length) { app.toast('Choose a shape with text first'); return; }
    const on = !items.every((x) => x.textLook?.hyphenate);
    app.change(() => { for (const x of items) { x.textLook = { ...x.textLook }; if (on) x.textLook.hyphenate = true; else delete x.textLook.hyphenate; } });
  }
  const hyphenationOn = () => {
    const { nodes } = app.chosen();
    return nodes.length > 0 && nodes.every((id) => model().node(id)?.textLook?.hyphenate);
  };

  /** Edit › Fields…: the fields of the chosen shapes, or of the page, each set fixed or not, an author's name typed. */
  async function editFields() {
    const found = [];
    for (const t of texts()) {
      const text = t.get();
      if (typeof text !== 'string') continue;
      fieldParts(text).forEach((p, i) => { if (p.field) found.push({ t, i, p }); });
    }
    if (!found.length) { app.toast('There is no field here; Insert › Field puts one in'); return false; }
    const rows = found.slice(0, 100).map(({ p }, n) => {
      const name = TEXT_FIELD_LABELS[p.field];
      if (p.field === 'date' || p.field === 'time') {
        return `<div class="field-grid"><span>${escapeHtml(name)}</span><select data-field="how${n}"><option value="variable"${p.value ? '' : ' selected'}>Variable</option><option value="fixed"${p.value ? ' selected' : ''}>Fixed</option></select>
          <input type="${p.field === 'date' ? 'date' : 'time'}" data-field="at${n}" step="1" value="${escapeHtml(p.value ? (p.field === 'date' ? p.value.slice(0, 10) : p.value.slice(11, 19)) : '')}" aria-label="Fixed ${name.toLowerCase()}"></div>`;
      }
      if (p.field === 'author') return `<div class="field-grid"><span>${escapeHtml(name)}</span><input type="text" data-field="name${n}" maxlength="200" value="${escapeHtml(p.value ?? '')}" aria-label="Author's name"></div>`;
      return `<div class="field-grid"><span>${escapeHtml(name)}</span><span class="hint">filled in on each page</span></div>`;
    });
    if (!(await showPanel('Edit Fields', `${rows.join('')}<p class="hint">A fixed date or time keeps the moment given; a variable one shows the moment it is looked at. GRT writes no date or name of its own.</p>`, 'OK'))) return false;
    const f = readFields();
    app.change(() => {
      const byText = new Map();
      found.slice(0, 100).forEach(({ t, i, p }, n) => {
        if (!byText.has(t)) byText.set(t, fieldParts(t.get()));
        const parts = byText.get(t);
        let mark;
        if (p.field === 'date' || p.field === 'time') {
          // Made fixed, a field keeps the moment typed, or the one it had, or this one, as Insert › Field does.
          const kept = p.value ? stampDate(p.value) : new Date();
          const typed = String(f[`at${n}`] ?? '');
          const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typed);
          const hour = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(typed);
          if (p.field === 'date' && day) kept.setFullYear(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
          if (p.field === 'time' && hour) kept.setHours(Number(hour[1]), Number(hour[2]), Number(hour[3] ?? 0));
          mark = fieldMark(p.field, f[`how${n}`] === 'fixed' ? { fixed: true, now: kept } : {});
        } else if (p.field === 'author') mark = fieldMark('author', { name: String(f[`name${n}`] ?? '').trim() || p.value });
        if (mark) parts[i] = { mark };
      });
      for (const [t, parts] of byText) t.set(parts.map((p) => p.mark ?? (p.field ? fieldMark(p.field, p.value ? { fixed: true, now: stampDate(p.value), name: p.value } : {}) : p.text)).join(''));
    });
    return true;
  }

  /** Text put in at the caret, or as a new text box in the middle of the view. */
  function putText(text) {
    const clean = String(text ?? '').replace(/\r\n?/g, '\n').replace(/[\uE000\uE001]/g, '').slice(0, 20000);
    if (!clean) return false;
    const input = app.editor();
    if (input) {
      const from = input.selectionStart ?? input.value.length;
      const to = input.selectionEnd ?? from;
      // The box typed in holds one line, as a node's text is typed.
      const line = clean.replace(/\n+/g, ' ');
      input.value = input.value.slice(0, from) + line + input.value.slice(to);
      input.setSelectionRange?.(from + line.length, from + line.length);
      input.focus();
      return true;
    }
    app.change(() => { app.addText(clean); });
    return true;
  }

  /** Edit › Paste Special › Paste Unformatted Text: the clipboard's text alone. */
  async function pasteUnformatted() {
    const held = await app.clipboard();
    if (!held) return false;
    if (!held.text) { app.toast('The clipboard holds no text'); return false; }
    return putText(held.text);
  }

  /** A formatted text's words, its scripts and styles left out; nothing in it runs. */
  function wordsOf(html) {
    const doc = new DOMParser().parseFromString(String(html).slice(0, 2_000_000), 'text/html');
    for (const gone of doc.querySelectorAll('script, style, template')) gone.remove();
    return doc.body.innerText ?? doc.body.textContent;
  }

  /** Edit › Paste with text on the clipboard, as a new text box. */
  const pasteText = ({ text, html }) => putText(text || wordsOf(html));

  /** Edit › Paste Special…: the clipboard's text as it is, or its formatted text with the formatting left behind. */
  async function pasteSpecial() {
    const held = await app.clipboard();
    if (!held) return false;
    if (!held.text && !held.html) { app.toast('The clipboard is empty'); return false; }
    const choices = [...(held.html ? [['html', 'HTML (formatted text), as its text']] : []), ...(held.text ? [['text', 'Unformatted text']] : [])];
    const html = `<fieldset><legend>Paste the clipboard as</legend>${choices.map(([value, label], i) => `<label class="inline"><input type="radio" name="ps-as" data-field="as" value="${value}"${i === 0 ? ' checked' : ''}> ${label}</label>`).join('')}</fieldset>`;
    if (!(await showPanel('Paste Special', html, 'OK'))) return false;
    return putText(readFields().as === 'html' ? wordsOf(held.html) : held.text);
  }

  /** Tools › Development Tools: the drawing's pages and what is on them, and every property of the item chosen, to read. */
  async function developmentTools() {
    const m = model();
    const chosen = app.chosen();
    const item = m.node(chosen.nodes[0]) ?? m.objects.find((o) => o.id === chosen.objects[0]) ?? null;
    const summary = (x) => `${escapeHtml(x.kind ?? x.shape ?? 'node')} <code>${escapeHtml(x.id)}</code>${typeof x.text === 'string' && x.text ? ` ${escapeHtml(x.text.slice(0, 40))}` : ''}`;
    const pages = m.pages.map((p, i) => `<details${i === m.current ? ' open' : ''}><summary>${escapeHtml(p.name)}: ${p.nodes.length} node(s), ${p.edges.length} line(s), ${p.objects.length} drawing(s)</summary>
      <ul>${[...p.nodes, ...p.objects].slice(0, 300).map((x) => `<li>${summary(x)}</li>`).join('')}</ul></details>`).join('');
    const shown = (v) => { const t = typeof v === 'string' ? v : JSON.stringify(v); return escapeHtml(t.length > 200 ? `${t.slice(0, 200)}…` : t); };
    const props = item ? `<table class="devtools-props"><thead><tr><th>Property</th><th>Value</th></tr></thead><tbody>${Object.entries(item).map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td><code>${shown(v)}</code></td></tr>`).join('')}</tbody></table>` : '<p class="hint">Choose a shape to see its properties.</p>';
    const meta = Object.entries({ masters: m.masters.length, layers: m.layers.map((l) => l.name).join(', '), styles: Object.keys(m.styles).length, language: m.meta.language ?? 'the program\'s' })
      .map(([k, v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(String(v))}</td></tr>`).join('');
    await showChoice('Development Tools', `<h3>Document</h3><table class="devtools-props"><tbody>${meta}</tbody></table>${pages}<h3>Chosen</h3>${props}`, [{ id: 'close', label: 'Close', primary: true }]);
  }

  return { texts, thesaurus, hanja, languageForAll, hyphenation, hyphenationOn, editFields, pasteText, pasteUnformatted, pasteSpecial, putText, developmentTools };
}

/** A kept stamp as the moment fieldMark writes back. */
function stampDate(stamp) {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})$/.exec(stamp ?? '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])) : new Date(2000, 0, 1);
}

/** The formats Graphs reads and writes that are XML, as XML Filter Settings lists filters; GRT runs no XSLT of its own. */
export const XML_FILTERS = [
  ['OpenDocument Drawing', 'odg', 'Read and write'],
  ['OpenDocument Drawing (flat XML)', 'fodg', 'Read and write'],
  ['OpenDocument Drawing Template', 'otg', 'Read and write'],
  ['Scalable Vector Graphics', 'svg', 'Write'],
];

export async function xmlFilterSettings() {
  await showChoice('XML Filter Settings', `<table class="devtools-props"><thead><tr><th>Name</th><th>File</th><th>Can</th></tr></thead><tbody>
    ${XML_FILTERS.map(([name, ext, can]) => `<tr><td>${escapeHtml(name)}</td><td>.${escapeHtml(ext)}</td><td>${escapeHtml(can)}</td></tr>`).join('')}</tbody></table>
    <p class="hint">These are the filters built into GRT Graphs. Draw's own XSLT filters run transformations from outside the program, which GRT does not take in.</p>`,
  [{ id: 'close', label: 'Close', primary: true }]);
}
