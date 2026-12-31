/** Form › Content Controls: text, a picture, a check box, a list or a date in the line, to be filled in, as Writer and Word have them. */

export const CONTENT_KINDS = {
  rich: 'Rich Text', plain: 'Plain Text', picture: 'Picture', checkbox: 'Check Box', combo: 'Combo Box', dropdown: 'Drop-Down List', date: 'Date',
};

/** What each kind shows before it is filled in, as Writer words it. */
export const PLACEHOLDERS = {
  rich: 'Click here to enter text', plain: 'Click here to enter text', picture: '', checkbox: '', combo: 'Choose an item', dropdown: 'Choose an item', date: 'Choose a date',
};

const text = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A content control made safe; it is an object of the text, so it holds its own words. */
export function cleanContentControl(o) {
  const kind = Object.hasOwn(CONTENT_KINDS, o?.kind) ? o.kind : 'rich';
  const out = { type: 'content', kind };
  if (kind === 'checkbox') {
    out.checked = o?.checked === true;
    out.checkedChar = [...text(o?.checkedChar, 8)][0] ?? '☒';
    out.uncheckedChar = [...text(o?.uncheckedChar, 8)][0] ?? '☐';
  } else if (kind === 'picture') {
    if (typeof o?.resource === 'string' && o.resource && o.resource.length < 300) out.resource = o.resource;
    out.w = Math.max(8, Math.min(2000, Math.round(Number(o?.w) || 96)));
    out.h = Math.max(8, Math.min(2000, Math.round(Number(o?.h) || 96)));
  } else {
    out.text = text(o?.text, 20000).replace(/[\r\n]+/g, kind === 'rich' ? '\n' : ' ');
  }
  if (kind === 'combo' || kind === 'dropdown') {
    const items = [];
    for (const item of Array.isArray(o?.items) ? o.items.slice(0, 500) : []) {
      const display = text(item?.display ?? item, 500);
      if (!display) continue;
      items.push({ display, value: text(item?.value, 500) || display });
    }
    out.items = items;
  }
  if (kind === 'date') {
    if (DATE.test(o?.date ?? '')) out.date = o.date;
    out.format = text(o?.format, 60).replace(/[^dMyHhms/.\-, ]/g, '') || 'dd/MM/yyyy';
  }
  // A control not yet filled in shows its placeholder, and the first thing typed or chosen replaces it.
  out.placeholder = kind !== 'checkbox' && o?.placeholder === true;
  if (o?.alias) out.alias = text(o.alias, 200);
  if (o?.tag) out.tag = text(o.tag, 200);
  return out;
}

/** A date as a format of d, M, y like Word's: dd/MM/yyyy, d MMMM yyyy. */
export function formatContentDate(iso, format = 'dd/MM/yyyy', locale = 'en') {
  if (!DATE.test(iso ?? '')) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const month = (style) => new Intl.DateTimeFormat(locale, { month: style, timeZone: 'UTC' }).format(date);
  const day = (style) => new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' }).format(date);
  return format.replace(/d{1,4}|M{1,4}|y{2,4}/g, (t) => ({
    d: String(d), dd: String(d).padStart(2, '0'), ddd: day('short'), dddd: day('long'),
    M: String(m), MM: String(m).padStart(2, '0'), MMM: month('short'), MMMM: month('long'),
    yy: String(y).slice(-2), yyy: String(y), yyyy: String(y),
  }[t] ?? t));
}

/** The words a content control shows in the line; a picture shows none. */
export function contentShown(o) {
  if (o.kind === 'checkbox') return o.checked ? o.checkedChar : o.uncheckedChar;
  if (o.kind === 'picture') return '';
  return o.text || PLACEHOLDERS[o.kind];
}
