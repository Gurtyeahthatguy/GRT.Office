// @vitest-environment jsdom
/** The window over files in memory: passwords, signatures, undo, search, split and what is said of them. */

import { it, expect, vi } from 'vitest';
import { doc } from './pdfs.js';
import { S, toasts, boot, el, wait, until, calls, pathOf, passOf, panel, title, choose, latin, thumbs, pages, givePassword, click, UNASKED } from './program.js';

it('a protected PDF keeps its password after another file fails to open', async () => {
  await boot({ files: { '/d/segreto.pdf': doc([{ text: 'STIPENDI' }, { text: 'DUE' }]), '/d/rotto.pdf': Uint8Array.from(Buffer.from('%PDF-1.7\nnothing here')) }, first: '/d/segreto.pdf', passwords: { '/d/segreto.pdf': 'pw' }, settings: UNASKED });
  await givePassword('pw');
  await until(() => thumbs() === 2);
  el('btn-rotate-right').click(); await until(() => /unsaved/.test(el('page-indicator').textContent));
  el('btn-save').click(); await until(() => calls('write_pdf').length === 1); await wait(50);
  S.open.push('/d/rotto.pdf'); el('btn-open').click();
  await until(() => toasts.some((t) => /Open failed/.test(t))); expect(toasts.join()).toContain('damaged or is not a PDF'); await wait(50);
  el('btn-save').click(); await until(() => calls('write_pdf').length === 2);
  const w = calls('write_pdf').at(-1);
  expect(passOf(w)).toBe('pw');
}, 30000);

it('a protected PDF appended to one without seals the recovery copy and the save', async () => {
  await boot({ files: { '/d/a.pdf': doc([{ text: 'A' }]), '/d/s.pdf': doc([{ text: 'STIPENDI' }]) }, first: '/d/a.pdf', passwords: { '/d/s.pdf': 'pw' }, settings: UNASKED });
  await until(() => thumbs() === 1);
  S.open.push('/d/s.pdf'); el('btn-merge').click(); await givePassword('pw');
  await until(() => thumbs() === 2);
  await until(() => calls('recovery_saved').length > 0);
  const rec = S.calls.find((c) => c.options && pathOf(c).startsWith('/recovery/'));
  el('btn-save').click(); await until(() => calls('write_pdf').length === 1);
  expect(rec.options.headers['x-grt-password'] ?? '').toBe('pw'); expect(passOf(calls('write_pdf')[0])).toBe('pw');
}, 30000);

it('a signed PDF recovered after a crash is not saved over unasked', async () => {
  const signed = Uint8Array.from(Buffer.concat([Buffer.from(doc([{ text: 'CONTRATTO' }, { text: 'DUE' }])), Buffer.from('% /ByteRange [0 10 20 30]\n')]));
  await boot({ files: { '/d/firmato.pdf': signed }, first: '/d/firmato.pdf', settings: UNASKED });
  await until(() => thumbs() === 2);
  click(1); el('btn-delete').click(); await until(() => thumbs() === 1);
  el('btn-save').click(); await until(panel);
  expect(title()).toMatch(/Save over/); choose('cancel'); await wait(50);
  await until(() => calls('recovery_saved').length > 0);
  const rec = S.calls.find((c) => c.options && pathOf(c).startsWith('/recovery/'));
  await boot({ files: { '/d/firmato.pdf': signed, '/recovery/fedcba9876543210.session': rec.payload }, first: null, settings: UNASKED, orphans: [{ id: 'fedcba9876543210', path: '/recovery/fedcba9876543210.session', meta: { path: '/d/firmato.pdf', name: 'firmato.pdf' } }] });
  await until(panel); choose('recover'); await until(() => thumbs() === 1); await wait(50);
  el('btn-save').click(); await until(() => panel() || calls('write_pdf').length > 0);
  expect(calls('write_pdf').length).toBe(0);
}, 30000);

it('a document with a watermark set still asks before closing once an older change is undone', async () => {
  await boot({ files: { '/d/a.pdf': doc([{ text: 'A' }, { text: 'B' }]) }, first: '/d/a.pdf', settings: UNASKED });
  await until(() => thumbs() === 2);
  el('btn-rotate-right').click(); await until(() => /unsaved/.test(el('page-indicator').textContent)); await wait(30);
  el('btn-stamp').click(); await until(panel); document.querySelector('[data-field="watermarkText"]').value = 'BOZZA'; el('panel-confirm').click(); await until(() => /watermark/.test(el('page-indicator').textContent)); await wait(30);
  el('btn-undo').click(); await until(() => !/unsaved/.test(el('page-indicator').textContent));
  S.listeners['grt://close-requested'](); await until(() => panel() || calls('close_window').length > 0);
  expect(calls('close_window').length).toBe(0);
}, 30000);

it('the search counts again after pages are deleted or appended', async () => {
  await boot({ files: { '/d/a.pdf': doc([{ text: 'zero' }, { text: 'gatto uno' }, { text: 'cane' }, { text: 'gatto due' }]), '/d/b.pdf': doc([{ text: 'gatto tre' }]) }, first: '/d/a.pdf', settings: UNASKED });
  await until(() => thumbs() === 4);
  const scrolled = []; Element.prototype.scrollIntoView = function f() { if (this.dataset?.viewIndex) scrolled.push(Number(this.dataset.viewIndex) + 1); };
  const go = async () => { const n = scrolled.length; el('btn-search').click(); await until(() => scrolled.length > n || /No matches/.test(el('search-status').textContent), 1500); await wait(20); return `${el('search-status').textContent} -> page ${scrolled.at(-1)}`; };
  el('search-input').value = 'gatto';
  click(0); await wait(20); el('btn-delete').click(); await until(() => thumbs() === 3); await wait(30);
  S.open.push('/d/b.pdf'); el('btn-merge').click(); await until(() => thumbs() === 4); await wait(30);
  const all = [await go(), await go(), await go()];
  expect(all[0]).toMatch(/of 3/);
}, 30000);

it('phrases are found across lines and pieces', async () => {
  const kern = 'BT /F1 18 Tf 60 700 Td (contratto di) Tj 0 -24 Td (locazione) Tj 0 -40 Td [(perfet) 20 (to uso)] TJ 0 -40 Td (impor-) Tj 0 -24 Td (tante) Tj ET BT /F1 18 Tf 60 400 Td (due) Tj 45 0 Td (parole) Tj ET';
  await boot({ files: { '/d/a.pdf': doc([{ content: kern }]) }, first: '/d/a.pdf', settings: UNASKED });
  await until(() => thumbs() === 1);
  const res = {};
  for (const q of ['contratto di', 'contratto di locazione', 'perfetto uso', 'due parole', 'importante']) { el('search-input').value = q; el('search-status').textContent = ''; el('btn-search').click(); await until(() => /match|of/.test(el('search-status').textContent)); await wait(20); res[q] = el('search-status').textContent; }
  expect(res['contratto di locazione']).toMatch(/1 of 1/);
}, 30000);

it('Delete with the sidebar hidden takes the page in sight, not one chosen before', async () => {
  await boot({ files: { '/d/a.pdf': doc([{ text: 'UNO' }, { text: 'DUE' }, { text: 'TRE' }]) }, first: '/d/a.pdf', settings: UNASKED });
  await until(() => thumbs() === 3);
  click(2); await wait(20);
  el('btn-settings').click(); await until(panel); document.querySelector('[data-field="showThumbnails"]').checked = false; el('panel-confirm').click(); await until(() => !panel()); await wait(100);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Delete', bubbles: true })); await until(() => pages() === 2);
  S.save.push('/d/o.pdf'); el('btn-save').click(); await until(() => calls('write_pdf').length === 1);
  const { deepText } = await import('./helpers.js'); const t = deepText(calls('write_pdf')[0].payload);
  expect(t).toContain('TRE');
}, 30000);

it('letters left out of added text are said with the save', async () => {
  await boot({ files: { '/d/a.pdf': doc([{ text: 'UNO' }]) }, first: '/d/a.pdf', settings: UNASKED });
  await until(() => thumbs() === 1);
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 't', bubbles: true }));
  const p = document.querySelector('#pages .page'); p.getBoundingClientRect = () => ({ left: 0, top: 0, width: 595, height: 842 });
  const m = (t, x, y) => p.dispatchEvent(new window.MouseEvent(t, { bubbles: true, clientX: x, clientY: y, button: 0 }));
  m('mousedown', 100, 100); m('mousemove', 300, 200); m('mouseup', 300, 200);
  await until(panel); document.querySelector('[data-field="text"]').value = 'Łódź 10 → 20'; el('panel-confirm').click(); await until(() => /unsaved/.test(el('page-indicator').textContent)); await wait(30);
  toasts.length = 0; el('btn-save').click(); await until(() => toasts.some((t) => /Saved/.test(t))); await wait(30);
  expect(toasts).toHaveLength(1);
  expect(toasts[0]).toMatch(/Saved a.pdf; \d character/);
}, 30000);

it('a watermark is undone and redone with the pages', async () => {
  await boot({ files: { '/d/a.pdf': doc([{ text: 'A' }]) }, first: '/d/a.pdf', settings: UNASKED });
  await until(() => thumbs() === 1);
  el('btn-stamp').click(); await until(panel); document.querySelector('[data-field="watermarkText"]').value = 'BOZZA'; el('panel-confirm').click(); await until(() => /watermark/.test(el('page-indicator').textContent)); await wait(30);
  el('btn-undo').click(); await until(() => !/watermark/.test(el('page-indicator').textContent)); const gone = el('page-indicator').textContent;
  el('btn-redo').click(); await until(() => /watermark/.test(el('page-indicator').textContent));
  expect(gone).toBe('Page 1 of 1'); expect(el('page-indicator').textContent).toMatch(/unsaved changes . watermark/);
}, 30000);

it('a split over files already there asks first', async () => {
  await boot({ files: { '/d/x.pdf': doc([1, 2, 3, 4].map((n) => ({ text: `P${n}` }))), '/d/part-2.pdf': doc([{ text: 'ALTRO LAVORO' }]) }, first: '/d/x.pdf', settings: UNASKED });
  await until(() => thumbs() === 4);
  for (const [answer, count] of [['cancel', 0], ['over', 2]]) {
    S.dir.push('/d'); el('btn-split').click(); await until(() => panel() && document.querySelector('[data-field="size"]'));
    document.querySelector('[data-field="size"]').value = '2'; el('panel-confirm').click();
    await until(() => panel() && document.querySelector('[data-choice="over"]')); choose(answer); await wait(200);
    expect(calls('write_pdf').length).toBe(count);
  }
}, 30000);

it('a signed PDF still asks before saving over once another file fails to open', async () => {
  const signed = Uint8Array.from(Buffer.concat([Buffer.from(doc([{ text: 'CONTRATTO' }, { text: 'DUE' }])), Buffer.from('% /ByteRange [0 10 20 30]\n')]));
  await boot({ files: { '/d/a.pdf': signed }, first: '/d/a.pdf', settings: UNASKED }); await until(() => thumbs() === 2);
  // Opening another over a signed one that fails keeps the question too.
  S.files['/d/rotto.pdf'] = Uint8Array.from(Buffer.from('%PDF-1.7\nnothing')); S.open.push('/d/rotto.pdf'); el('btn-open').click(); await until(() => toasts.some((t) => /Open failed/.test(t))); await wait(50);
  el('btn-save').click(); await until(panel); expect(title()).toMatch(/Save over/); choose('cancel');
}, 30000);

it('the mark of a dragged page is on the side where it lands', async () => {
  await boot({ files: { '/d/a.pdf': doc([{ text: 'A' }, { text: 'B' }, { text: 'C' }]) }, first: '/d/a.pdf', settings: UNASKED }); await until(() => thumbs() === 3);
  const t = [...document.querySelectorAll('#thumbnails .thumb')]; const fire = (n, kind) => { const e = new window.Event(kind, { bubbles: true, cancelable: true }); e.dataTransfer = { setData() {}, effectAllowed: '' }; t[n].dispatchEvent(e); };
  fire(0, 'dragstart'); fire(2, 'dragover'); const down = t[2].className; fire(0, 'dragend'); fire(2, 'dragstart'); fire(0, 'dragover'); const up = t[0].className; fire(2, 'dragend');
  expect(down).toContain('drop-after');
  expect(up).toContain('drop-before');
}, 30000);

it('a split never writes over the PDF open', async () => {
  const six = doc([1, 2, 3, 4, 5, 6].map((n) => ({ text: `P${n}` })));
  await boot({ files: { '/d/part-1.pdf': six, '/d/part-2.pdf': doc([{ text: 'ALTRO LAVORO' }]) }, first: '/d/part-1.pdf', settings: UNASKED });
  await until(() => thumbs() === 6);
  S.dir.push('/d'); el('btn-split').click(); await until(panel);
  document.querySelector('[data-field="size"]').value = '3'; el('panel-confirm').click();
  await until(() => toasts.some((t) => /Split failed/.test(t)));
  expect(calls('write_pdf')).toHaveLength(0);
}, 30000);

const palette = async (text) => { el('btn-commands').click(); await wait(20); const box = document.activeElement; box.value = text; box.dispatchEvent(new window.Event('input', { bubbles: true })); await wait(20); box.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); };

it('Compare takes the document as it is now', async () => {
  const given = [];
  vi.doMock('../src/js/compare.js', () => ({ comparePdfs: async (a, b) => { given.push([latin(a), latin(b)]); return { pages: [], truncated: false }; } }));
  await boot({ files: { '/d/a.pdf': doc([{ text: 'UNO' }, { text: 'DUE' }]), '/d/c.pdf': doc([{ text: 'UNO' }]) }, first: '/d/a.pdf', settings: UNASKED });
  await until(() => thumbs() === 2);
  click(1); await wait(20); el('btn-delete').click(); await until(() => thumbs() === 1); await wait(30);
  el('btn-save').click(); await until(() => calls('write_pdf').length === 1); await wait(50);
  S.open.push('/d/c.pdf'); await palette('Compare with'); await until(() => given.length === 1);
  vi.doUnmock('../src/js/compare.js');
  expect(given[0][0]).not.toContain('DUE');
}, 40000);

it('Compare asks for the password of a protected PDF', async () => {
  const sealed = doc([{ text: 'UNO' }]);
  await boot({ files: { '/d/a.pdf': doc([{ text: 'UNO' }]), '/d/s.pdf': sealed }, first: '/d/a.pdf', passwords: { '/d/s.pdf': 'pw' }, settings: UNASKED });
  await until(() => thumbs() === 1);
  S.open.push('/d/s.pdf'); await palette('Compare with');
  await until(() => panel() || toasts.some((t) => /failed/.test(t)), 4000);
  expect(document.querySelector('[data-field="password"]')).toBeTruthy();
}, 40000);
