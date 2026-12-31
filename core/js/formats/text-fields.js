/**
 * Fields in plain text, as Draw's Insert › Field puts them in a shape: each kept as a mark of private-use characters,
 * shown as its value, and written to ODF as LibreOffice's field elements.
 */

import { NS, attr, tag } from '../xml.js';

const pad = (n) => String(n).padStart(2, '0');

/** A moment as the local date and time a fixed field keeps, to the second. */
export function localStamp(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

/** A kept stamp back as a date, or null when it is not one. */
function fromStamp(stamp) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(stamp ?? '');
  if (!m) return null;
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * What a field shows on a slide or a page.
 * @param {{field: string, fixed?: string}} object
 * @param {{number?: number|null, count?: number, name?: string, fileName?: string, now?: Date}} at
 */
export function fieldShown(object, at = {}) {
  const now = (object.fixed && fromStamp(object.fixed)) || at.now || new Date();
  switch (object.field) {
    case 'date': return now.toLocaleDateString();
    case 'time': return `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    // A master shows what each slide fills in, as LibreOffice's masters do.
    case 'page': return at.number ? String(at.number) : '<number>';
    case 'pages': return String(at.count ?? 1);
    case 'slide-name': return at.name ?? (at.number ? `Slide ${at.number}` : '<slide-name>');
    case 'filename': return at.fileName || 'Untitled';
    default: return '';
  }
}

const OPEN = '\uE000';
const CLOSE = '\uE001';
const MARK = /\uE000(date|time|page|slide-name|pages|filename|author)(?:\|([^\uE000\uE001]{0,200}))?\uE001/g;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/;

/** The fields, in the order Insert › Field lists them in Draw. */
export const TEXT_FIELDS = ['date', 'time', 'author', 'page', 'slide-name', 'pages', 'filename'];
export const TEXT_FIELD_LABELS = {
  date: 'Date', time: 'Time', author: 'Author', page: 'Page Number', 'slide-name': 'Page Title', pages: 'Page Count', filename: 'File Name',
};

const clean = (value) => String(value ?? '').replace(/[\uE000\uE001|\u0000-\u001f]/g, '').slice(0, 200);

/** A field's mark: a fixed date or time keeps its moment, an author the name typed for it. */
export function fieldMark(field, { fixed = false, now = new Date(), name = '' } = {}) {
  if (!TEXT_FIELDS.includes(field)) return '';
  if (field === 'author') return `${OPEN}author|${clean(name) || 'Author'}${CLOSE}`;
  const value = fixed && (field === 'date' || field === 'time') ? `|${localStamp(now)}` : '';
  return `${OPEN}${field}${value}${CLOSE}`;
}

/** The text cut into plain pieces and fields: {text} or {field, value}. */
export function fieldParts(text) {
  const out = [];
  let at = 0;
  for (const m of String(text ?? '').matchAll(MARK)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index) });
    const value = m[2] && (m[1] === 'author' || STAMP.test(m[2])) ? m[2] : undefined;
    out.push({ field: m[1], ...(value ? { value } : {}) });
    at = m.index + m[0].length;
  }
  if (at < String(text ?? '').length) out.push({ text: text.slice(at) });
  return out;
}

export const hasTextFields = (text) => String(text ?? '').includes(OPEN);

/** What a field shows: its value on a page, the name typed for an author. */
export function fieldValue(part, at = {}) {
  if (part.field === 'author') return part.value ?? '';
  return fieldShown({ field: part.field, ...(part.value ? { fixed: part.value } : {}) }, at);
}

/**
 * The text as it is shown, each field its value.
 * @param {{number?: number, count?: number, name?: string, fileName?: string, now?: Date}} at
 */
export function showFields(text, at = {}) {
  if (!hasTextFields(text)) return text;
  return fieldParts(text).map((p) => (p.field ? fieldValue(p, at) : p.text)).join('');
}

/** The text to type into: each field a word in brackets, its mark kept aside to put back. */
export function editableText(text) {
  const marks = [];
  const shown = fieldParts(text).map((p) => {
    if (!p.field) return p.text;
    marks.push(p);
    return `⟦${TEXT_FIELD_LABELS[p.field]}⟧`;
  }).join('');
  return { text: shown, marks };
}

/** Typed text back with its fields: a field's word in brackets is the field again, the first kept of its kind first. */
export function storedText(typed, marks = []) {
  const byLabel = Object.fromEntries(Object.entries(TEXT_FIELD_LABELS).map(([k, v]) => [v, k]));
  const left = [...marks];
  return String(typed ?? '').replace(/⟦([^⟦⟧]{1,40})⟧/g, (whole, label) => {
    const field = byLabel[label];
    if (!field) return whole;
    const i = left.findIndex((m) => m.field === field);
    const kept = i >= 0 ? left.splice(i, 1)[0] : { field };
    return `${OPEN}${field}${kept.value ? `|${kept.value}` : ''}${CLOSE}`;
  });
}

/** A field as ODF writes it, with what it shows; a date or a time that is not fixed keeps no date of its own. */
export function fieldXml(part, at = {}) {
  const shown = fieldValue(part, at);
  switch (part.field) {
    case 'date': return part.value
      ? tag('text:date', { 'text:fixed': 'true', 'text:date-value': part.value }, shown)
      : tag('text:date', { 'text:fixed': 'false' });
    case 'time': return part.value
      ? tag('text:time', { 'text:fixed': 'true', 'text:time-value': part.value }, shown)
      : tag('text:time', { 'text:fixed': 'false' });
    case 'author': return tag('text:author-name', { 'text:fixed': 'true' }, shown);
    case 'page': return tag('text:page-number', { 'text:select-page': 'current' }, shown);
    case 'pages': return tag('text:page-count', {}, shown);
    case 'slide-name': return tag('loext:page-name', {}, shown);
    case 'filename': return tag('text:file-name', { 'text:display': 'name-and-extension' }, shown);
    default: return shown;
  }
}

const ELEMENTS = {
  [`${NS.text} date`]: 'date', [`${NS.text} time`]: 'time', [`${NS.text} author-name`]: 'author', [`${NS.text} page-number`]: 'page',
  [`${NS.text} page-count`]: 'pages', [`${NS.loext} page-name`]: 'slide-name', [`${NS.text} file-name`]: 'filename',
};

/** The mark of a field element read from ODF, or null when the element is no field kept so. */
export function fieldFromXml(node) {
  const field = ELEMENTS[`${node.namespaceURI} ${node.localName}`];
  if (!field) return null;
  if (field === 'author') return `${OPEN}author|${clean(node.textContent) || 'Author'}${CLOSE}`;
  if ((field === 'date' || field === 'time') && attr(node, NS.text, 'fixed') === 'true') {
    const value = attr(node, NS.text, `${field}-value`) ?? '';
    const date = /^(\d{4}-\d{2}-\d{2})/.exec(value)?.[1] ?? '2000-01-01';
    const clock = /(\d{2}):(\d{2})(?::(\d{2}))?/.exec(value) ?? /^PT(\d{1,2})H(\d{1,2})M(\d{1,2})/.exec(value);
    const pad = (n) => String(Number(n ?? 0)).padStart(2, '0');
    const stamp = clock ? `${date}T${pad(clock[1])}:${pad(clock[2])}:${pad(clock[3])}` : `${date}T00:00:00`;
    return `${OPEN}${field}${STAMP.test(stamp) ? `|${stamp}` : ''}${CLOSE}`;
  }
  return `${OPEN}${field}${CLOSE}`;
}
