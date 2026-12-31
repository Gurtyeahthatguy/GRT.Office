/** Cut, copy and paste of drawing objects: they travel in the clipboard's HTML, and their text beside them for other programs. */

import { clipboardPicture } from '../clipboard.js';

const MARK = 'data-grt-objects';
/** What the clipboard is given of one copy; a larger one is kept in this window alone. */
const MAX_PACKED = 12 * 1024 * 1024;
const TYPED = 'textarea, input:not([type="checkbox"], [type="radio"], [type="button"], [type="range"], [type="color"], [type="file"])';

const escapeHtml = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

let held = null;
let copies = 0;
const window_ = Math.random().toString(36).slice(2);

/** The HTML and the text a copy puts on the clipboard. */
export function packObjects(kind, payload, text) {
  copies += 1;
  const token = `${window_}-${copies}`;
  held = { token, kind, payload: structuredClone(payload) };
  const packed = JSON.stringify(payload);
  const body = text.split('\n').map((line) => `<p>${escapeHtml(line)}</p>`).join('');
  const own = packed.length <= MAX_PACKED ? ` data-grt-payload="${escapeHtml(packed)}"` : '';
  return { text, html: `<div ${MARK}="${kind}" data-grt-copy="${token}"${own}>${body}</div>` };
}

/** What a copy of the same program held, or null: read as untrusted as any file, for the program's own cleaning. */
export function unpackObjects(kind, html) {
  if (!html?.includes(MARK)) return null;
  const mark = new DOMParser().parseFromString(html, 'text/html').querySelector(`[${MARK}]`);
  if (mark?.getAttribute(MARK) !== kind) return null;
  if (held && held.kind === kind && held.token === mark.dataset.grtCopy) return structuredClone(held.payload);
  try {
    const payload = JSON.parse(mark.dataset.grtPayload ?? 'null');
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/** How far pasted boxes move so they do not hide the very ones they were copied from. */
export function pasteOffset(boxes, there, step = 20) {
  let by = 0;
  const same = (a, b) => Math.abs(a.x + by - b.x) < 0.5 && Math.abs(a.y + by - b.y) < 0.5;
  while (by < step * 50 && boxes.some((a) => there.some((b) => same(a, b)))) by += step;
  return by;
}

/** Objects given new ids, with connectors joined to the copies of what they joined, and to nothing that was not copied. */
export function renumber(objects, makeId) {
  const ids = new Map();
  const renew = (o) => { const id = makeId(); ids.set(o.id, id); o.id = id; o.children?.forEach(renew); };
  const join = (o) => {
    for (const end of ['from', 'to']) {
      if (o[end]?.id) o[end] = ids.has(o[end].id) ? { ...o[end], id: ids.get(o[end].id) } : null;
    }
    o.children?.forEach(join);
  };
  objects.forEach(renew);
  objects.forEach(join);
  return objects;
}

/**
 * Answers the page's cut, copy and paste with the objects chosen, unless text is being typed or selected.
 * @param {{kind: string, busy: () => boolean, chosen: () => boolean, collect: () => {payload: Object, text: string}, remove: () => void,
 *   put: (payload: Object) => any, putText: (held: {text: string, html: string}) => any, putPicture: (bytes: Uint8Array, type: string) => any, run: (fn: () => any) => any}} app
 */
export function installObjectClipboard(app, doc = document) {
  const typing = (event) => [event.target, doc.activeElement].some((n) => n?.isContentEditable || n?.matches?.(TYPED));
  const mine = (event) => !event.defaultPrevented && !typing(event) && !app.busy();
  const copying = (event) => mine(event) && app.chosen() && !String(doc.getSelection?.() ?? '');

  for (const type of ['copy', 'cut']) {
    doc.addEventListener(type, (event) => {
      if (!copying(event)) return;
      const { payload, text } = app.collect();
      const packed = packObjects(app.kind, payload, text);
      event.clipboardData.setData('text/html', packed.html);
      event.clipboardData.setData('text/plain', packed.text);
      event.preventDefault();
      if (type === 'cut') app.remove();
    });
  }

  doc.addEventListener('paste', (event) => {
    if (!mine(event)) return;
    const data = event.clipboardData;
    const html = data?.getData('text/html') ?? '';
    const text = data?.getData('text/plain') ?? '';
    const payload = unpackObjects(app.kind, html);
    event.preventDefault();
    app.run(async () => {
      if (payload) return app.put(payload);
      if (text || html) return app.putText({ text, html });
      const picture = await clipboardPicture();
      return picture && app.putPicture(picture, 'image/png');
    });
  });
}
