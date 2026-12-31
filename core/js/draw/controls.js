/**
 * Form controls, as LibreOffice's Insert › Form Control has them, without macros: each may be linked to a cell or a field.
 * A control is a drawing of kind `control`; what it is and holds is in its `control` field.
 */

export const CONTROL_TYPES = {
  label: 'Label', text: 'Text Box', checkbox: 'Check Box', radio: 'Option Button', list: 'List Box', combo: 'Combo Box',
  formatted: 'Formatted Field', date: 'Date Field', time: 'Time Field', number: 'Numerical Field', currency: 'Currency Field',
  pattern: 'Pattern Field', group: 'Group Box', image: 'Image Control', file: 'File Selection', table: 'Table Control',
  navigation: 'Navigation Bar', spin: 'Spin Button', scroll: 'Scrollbar', button: 'Push Button', imagebutton: 'Image Button',
};

/** What a push button or an image button does when pressed, as LibreOffice's Action names it; none of them runs a macro. */
export const BUTTON_ACTIONS = {
  none: 'None', submit: 'Submit form', reset: 'Reset form', url: 'Open document or web page',
  first: 'First record', previous: 'Previous record', next: 'Next record', last: 'Last record',
  save: 'Save record', undo: 'Undo data entry', new: 'New record', delete: 'Delete record', refresh: 'Refresh form',
};

/** The record actions as LibreOffice keeps them, a command each; GRT reads and writes them but never runs one. */
export const RECORD_COMMANDS = {
  first: '.uno:FormController/moveToFirst', previous: '.uno:FormController/moveToPrev', next: '.uno:FormController/moveToNext',
  last: '.uno:FormController/moveToLast', save: '.uno:FormController/saveRecord', undo: '.uno:FormController/undoRecord',
  new: '.uno:FormController/moveToNew', delete: '.uno:FormController/deleteRecord', refresh: '.uno:FormController/refreshForm',
};

/** The size a new control of each type is drawn at, in pixels. */
export const CONTROL_SIZES = {
  label: [120, 22], text: [140, 24], checkbox: [120, 22], radio: [120, 22], list: [140, 80], combo: [140, 24], formatted: [120, 24],
  date: [120, 24], time: [100, 24], number: [100, 24], currency: [110, 24], pattern: [110, 24], group: [200, 120], image: [120, 120],
  file: [220, 24], table: [320, 140], navigation: [320, 26], spin: [28, 40], scroll: [160, 20], button: [100, 26], imagebutton: [48, 48],
};

// How Tab leaves a form's last control, and how a form would be sent, as LibreOffice names them.
const CYCLES = new Set(['records', 'current', 'page']);
const METHODS = new Set(['get', 'post']);
const ENCODINGS = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']);
const COMMAND_TYPES = new Set(['table', 'query', 'command']);
const clip = (v, n) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n) : '');

/** A form's own settings made safe: its cycle, where a submission would go, its hidden controls, and the database LibreOffice links it to. */
export function cleanFormSettings(f) {
  const out = {};
  if (CYCLES.has(f?.cycle)) out.cycle = f.cycle;
  if (clip(f?.action, 2000)) out.action = clip(f.action, 2000);
  if (METHODS.has(f?.method)) out.method = f.method;
  if (clip(f?.target, 200)) out.target = clip(f.target, 200);
  if (ENCODINGS.has(f?.encoding)) out.encoding = f.encoding;
  const hidden = (Array.isArray(f?.hidden) ? f.hidden.slice(0, 200) : []).map((h) => ({ name: clip(h?.name, 200), value: typeof h?.value === 'string' ? h.value.slice(0, 20000) : '' })).filter((h) => h.name);
  if (hidden.length) out.hidden = hidden;
  const data = { source: clip(f?.data?.source, 500), command: clip(f?.data?.command, 2000), type: COMMAND_TYPES.has(f?.data?.type) ? f.data.type : '' };
  if (data.source || data.command) out.data = Object.fromEntries(Object.entries(data).filter(([, v]) => v));
  return out;
}

const text = (v, n = 500) => (typeof v === 'string' ? v.slice(0, n) : '');
const num = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v !== null ? Number(v) : d);
// A cell or a block of cells, as A1 or Sheet 2!A1:B9, so nothing else reaches the markup through it.
const REF = /^(?:(?:'[^']{1,100}'|[A-Za-z0-9_. ]{1,100})!)?\$?[A-Z]{1,3}\$?\d{1,7}(?::\$?[A-Z]{1,3}\$?\d{1,7})?$/;
const ref = (v) => (typeof v === 'string' && REF.test(v.trim()) ? v.trim() : '');

/** A control's fields made safe; anything not known is dropped. */
export function cleanControl(c) {
  const type = Object.hasOwn(CONTROL_TYPES, c?.type) ? c.type : 'text';
  const out = { type, name: text(c?.name, 200) || CONTROL_TYPES[type].replace(/\s/g, '') };
  if (['label', 'checkbox', 'radio', 'group', 'button'].includes(type) || c?.label) out.label = text(c?.label, 2000);
  if (ref(c?.link)) out.link = ref(c.link);
  if (['list', 'combo', 'table'].includes(type) && ref(c?.source)) out.source = ref(c.source);
  if (type === 'list') {
    out.dropdown = c?.dropdown === true;
    out.linkage = c?.linkage === 'position' ? 'position' : 'text';
  }
  if (type === 'combo') out.dropdown = c?.dropdown !== false;
  // A list of its own, as a text document's controls have, and the entry chosen in a list box.
  if (['list', 'combo'].includes(type) && Array.isArray(c?.entries)) {
    const entries = c.entries.slice(0, 500).map((x) => text(x, 500)).filter(Boolean);
    if (entries.length) out.entries = entries;
  }
  if (type === 'list' && typeof c?.value === 'string' && c.value) out.value = text(c.value, 500);
  if (type === 'radio') {
    out.group = text(c?.group, 200);
    out.refValue = text(c?.refValue, 500);
  }
  if (['checkbox', 'radio'].includes(type)) out.state = c?.state === true;
  if (['spin', 'scroll', 'number', 'currency'].includes(type)) {
    out.min = num(c?.min, type === 'spin' || type === 'scroll' ? 0 : -1000000);
    out.max = Math.max(out.min, num(c?.max, type === 'spin' || type === 'scroll' ? 100 : 1000000));
    out.step = Math.max(0, num(c?.step, 1));
  }
  if (['spin', 'scroll', 'number', 'currency', 'formatted'].includes(type)) out.value = num(c?.value, null);
  if (['number', 'currency'].includes(type)) out.decimals = Math.max(0, Math.min(10, Math.round(num(c?.decimals, 2))));
  if (type === 'currency') out.symbol = text(c?.symbol, 8) || '€';
  if (type === 'pattern') {
    out.mask = text(c?.mask, 200).replace(/[^LAaCcNnXx]/g, 'L');
    out.literal = text(c?.literal, 200);
  }
  if (type === 'scroll') out.vertical = c?.vertical === true;
  if (['text', 'pattern', 'formatted', 'date', 'time', 'combo', 'file'].includes(type)) out.value = typeof c?.value === 'string' ? text(c.value, 20000) : out.value ?? '';
  if (type === 'text') {
    out.multiline = c?.multiline === true;
    out.password = c?.password === true;
    if (Number.isInteger(c?.maxLength) && c.maxLength > 0) out.maxLength = Math.min(c.maxLength, 100000);
  }
  if (type === 'button' || type === 'imagebutton') {
    out.action = Object.hasOwn(BUTTON_ACTIONS, c?.action) ? c.action : 'none';
    if (out.action === 'url') out.url = text(c?.url, 2000).replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (c?.defaultButton === true) out.defaultButton = true;
  }
  // What Reset form gives back, kept apart from what was filled in: a default text, number, entry or state.
  if (['text', 'pattern', 'formatted', 'date', 'time', 'combo', 'file', 'list'].includes(type) && typeof c?.default === 'string' && c.default) out.default = text(c.default, 20000);
  if (['spin', 'scroll', 'number', 'currency', 'formatted'].includes(type) && typeof c?.default === 'number' && Number.isFinite(c.default)) out.default = c.default;
  if (['checkbox', 'radio'].includes(type)) out.defaultState = c?.defaultState === true;
  if ((type === 'image' || type === 'imagebutton') && typeof c?.picture === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]*={0,2}$/.test(c.picture)) out.picture = c.picture;
  out.enabled = c?.enabled !== false;
  out.readOnly = c?.readOnly === true;
  out.printable = c?.printable !== false;
  out.tabIndex = Math.max(0, Math.min(100000, Math.round(num(c?.tabIndex, 0))));
  if (typeof c?.help === 'string' && c.help) out.help = text(c.help, 2000);
  // The form it belongs to, and the column of the form's cells it shows, by its heading.
  if (typeof c?.form === 'string' && c.form && c.form !== 'Form') out.form = text(c.form, 200);
  if (typeof c?.field === 'string' && c.field) out.field = text(c.field, 200);
  return out;
}

/** A control as Reset form leaves it: what it shows is its default again. */
export function resetControl(c) {
  const out = { ...c };
  if (['checkbox', 'radio'].includes(c.type)) out.state = c.defaultState === true;
  else if (['spin', 'scroll'].includes(c.type)) out.value = c.default ?? c.min;
  else if (['number', 'currency'].includes(c.type)) out.value = c.default ?? null;
  else if (['text', 'pattern', 'formatted', 'date', 'time', 'combo', 'file', 'list'].includes(c.type)) out.value = c.default ?? '';
  return cleanControl(out);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

/** What a pattern field shows for its value: the literal mask with the typed characters in the places the edit mask leaves open. */
export function maskedText(value, mask, literal) {
  const chars = [...String(value ?? '')];
  let out = '';
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i] === 'L') out += literal[i] ?? ' ';
    else out += chars.shift() ?? literal[i] ?? '_';
  }
  return out;
}

/** Whether a typed character fits a pattern's place: A letters, N digits, X anything; lower case marks optional places. */
export function fitsMask(ch, code) {
  const c = code.toUpperCase();
  if (c === 'A' || c === 'C') return /\p{L}/u.test(ch);
  if (c === 'N') return /\d/.test(ch);
  return true;
}

/**
 * The control's elements as HTML: live inputs when the document is in use, inert ones in design mode.
 * @param {Object} o the drawing
 * @param {{value?: any, items?: string[], rows?: any[][], record?: {at: number, count: number}, design?: boolean}} state
 */
export function controlHtml(o, state = {}) {
  const c = o.control ?? cleanControl({});
  const off = state.design || !c.enabled ? ' disabled' : '';
  const ro = c.readOnly ? ' readonly' : '';
  const v = state.value ?? c.value ?? '';
  const tip = c.help ? ` title="${esc(c.help)}"` : '';
  const items = (state.items ?? []).map((item) => `<option${String(item) === String(v) ? ' selected' : ''}>${esc(item)}</option>`).join('');
  const box = (inner) => `<div class="form-control form-${c.type}" data-control="${esc(o.id)}"${tip}>${inner}</div>`;
  switch (c.type) {
    case 'label': return box(`<span>${esc(c.label)}</span>`);
    case 'group': return box(`<fieldset><legend>${esc(c.label)}</legend></fieldset>`);
    case 'checkbox': return box(`<label><input type="checkbox"${v === true || v === 1 || (state.value === undefined && c.state) ? ' checked' : ''}${off}> ${esc(c.label)}</label>`);
    case 'radio': {
      const on = state.value === undefined ? c.state : String(state.value) === String(c.refValue || c.label);
      return box(`<label><input type="radio" name="${esc(c.group || o.id)}"${on ? ' checked' : ''}${off}> ${esc(c.label)}</label>`);
    }
    case 'list': return box(c.dropdown ? `<select${off}>${items}</select>` : `<select size="${Math.max(2, Math.min(50, (state.items ?? []).length || 4))}"${off}>${items}</select>`);
    case 'combo': return box(`<input list="dl-${esc(o.id)}" value="${esc(v)}"${off}${ro}><datalist id="dl-${esc(o.id)}">${items}</datalist>`);
    case 'text': return box(c.multiline ? `<textarea${off}${ro}${c.maxLength ? ` maxlength="${c.maxLength}"` : ''}>${esc(v)}</textarea>` : `<input type="${c.password ? 'password' : 'text'}" value="${esc(v)}"${off}${ro}${c.maxLength ? ` maxlength="${c.maxLength}"` : ''}>`);
    case 'number': return box(`<input type="number" value="${esc(v)}" min="${c.min}" max="${c.max}" step="${c.decimals ? (1 / 10 ** c.decimals) : 1}"${off}${ro}>`);
    case 'currency': return box(`<span class="form-symbol">${esc(c.symbol)}</span><input type="number" value="${esc(v)}" min="${c.min}" max="${c.max}" step="${c.decimals ? (1 / 10 ** c.decimals) : 1}"${off}${ro}>`);
    case 'formatted': return box(`<input type="text" value="${esc(state.shown ?? v)}"${off}${ro}>`);
    case 'date': return box(`<input type="date" value="${esc(v)}"${off}${ro}>`);
    case 'time': return box(`<input type="time" value="${esc(v)}" step="1"${off}${ro}>`);
    case 'pattern': return box(`<input type="text" value="${esc(maskedText(v, c.mask, c.literal))}" data-mask="${esc(c.mask)}" data-literal="${esc(c.literal)}"${off}${ro}>`);
    case 'spin': return box(`<span class="form-value">${esc(v)}</span><span class="form-spin"><button type="button" data-step="1"${off}>▲</button><button type="button" data-step="-1"${off}>▼</button></span>`);
    case 'scroll': return box(`<input type="range" min="${c.min}" max="${c.max}" step="${c.step || 1}" value="${esc(v === '' ? c.min : v)}"${c.vertical ? ' class="vertical"' : ''}${off}>`);
    case 'file': return box(`<input type="text" value="${esc(v)}" readonly><button type="button" data-pick="file"${off}>Browse…</button>`);
    case 'button': return box(`<button type="button" class="form-push" data-action="${esc(c.action)}"${off}>${esc(c.label)}</button>`);
    case 'imagebutton': return box(`<button type="button" class="form-push" data-action="${esc(c.action)}"${off}>${c.picture ? `<img src="${esc(c.picture)}" alt="${esc(c.label || c.name)}">` : `<span class="form-empty">${esc(c.label || 'Image')}</span>`}</button>`);
    case 'image': return box(c.picture ? `<img src="${esc(c.picture)}" alt="${esc(c.label || c.name)}">` : `<span class="form-empty">${esc(c.label || 'Picture')}</span>`);
    case 'table': {
      const rows = state.rows ?? [];
      const head = rows[0] ?? [];
      return box(`<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.slice(1, 201).map((r, i) => `<tr${state.record && i === state.record.at ? ' class="current"' : ''}>${r.map((x) => `<td>${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
    }
    case 'navigation': {
      const at = state.record ? state.record.at + 1 : 0;
      const count = state.record?.count ?? 0;
      return box(`<button type="button" data-record="first"${off}>⏮</button><button type="button" data-record="previous"${off}>◀</button><span>Record ${at} of ${count}</span><button type="button" data-record="next"${off}>▶</button><button type="button" data-record="last"${off}>⏭</button><button type="button" data-record="new"${off}>✚</button>`);
    }
    default: return box('');
  }
}

/** A printable picture of a control: its frame and what it shows, as SVG. */
export function controlSvg(o, shown = '') {
  const c = o.control ?? {};
  const w = Math.max(1, o.w);
  const h = Math.max(1, o.h);
  if (c.printable === false) return '';
  if (c.type === 'button' || c.type === 'imagebutton') {
    return `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="2" fill="#efefef" stroke="#808080"/><text x="${w / 2}" y="${Math.min(h - 4, h / 2 + 4)}" text-anchor="middle" font-size="12" font-family="sans-serif" fill="#000000">${esc(c.label ?? '')}</text>`;
  }
  const ticked = ['checkbox', 'radio'].includes(c.type);
  const label = c.type === 'label' || c.type === 'group' ? c.label : ticked ? c.label ?? '' : String(shown ?? c.value ?? '');
  const mid = Math.min(h / 2, 10);
  // A box or a ring with a tick or a dot, drawn, since the PDF's own fonts have no such marks.
  const mark = c.type === 'checkbox' ? `<rect x="2" y="${mid - 5}" width="10" height="10" fill="#ffffff" stroke="#000000"/>${c.state ? `<path d="M4 ${mid} L6.5 ${mid + 3} L10.5 ${mid - 3}" fill="none" stroke="#000000"/>` : ''}`
    : c.type === 'radio' ? `<circle cx="7" cy="${mid}" r="5" fill="#ffffff" stroke="#000000"/>${c.state ? `<circle cx="7" cy="${mid}" r="2.5" fill="#000000"/>` : ''}` : '';
  // A group box is a line round what it holds, broken by its caption, so the controls under it stay in sight.
  if (c.type === 'group') {
    const caption = String(label ?? '');
    const gap = caption ? Math.min(w - 12, 8 + [...caption].length * 6.6) : 0;
    return `<path d="M${8 + gap} 8 H${w - 0.5} V${h - 0.5} H0.5 V8 H8" fill="none" stroke="#808080"/><text x="12" y="12" font-size="12" font-family="sans-serif" fill="#000000">${esc(caption)}</text>`;
  }
  // An open list shows the entries that fit, the one chosen marked.
  if (c.type === 'list' && !c.dropdown && c.entries?.length) {
    const chosen = String(shown || c.value || c.default || '');
    const rows = c.entries.slice(0, Math.max(1, Math.floor((h - 4) / 16)));
    return `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" fill="#ffffff" stroke="#808080"/>${rows.map((entry, i) => {
      const on = chosen !== '' && entry === chosen;
      return `${on ? `<rect x="1" y="${2 + i * 16}" width="${w - 2}" height="16" fill="#cfe0f7"/>` : ''}<text x="4" y="${14 + i * 16}" font-size="12" font-family="sans-serif" fill="#000000">${esc(entry)}</text>`;
    }).join('')}`;
  }
  const frame = ['label', 'checkbox', 'radio'].includes(c.type) ? '' : `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" fill="#ffffff" stroke="#808080"/>`;
  return `${frame}${mark}<text x="${ticked ? 16 : 4}" y="${Math.min(h - 4, mid + 4)}" font-size="12" font-family="sans-serif" fill="#000000">${esc(label)}</text>`;
}
