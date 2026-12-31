// @vitest-environment jsdom

/** What a presentation keeps: covered words out of every copy, looks through .pptx and .odp, pictures, groups, masters. */

import { it, expect, vi, afterEach } from 'vitest';
import { SlidesModel } from '../src/js/model.js';
import { Presentation } from '../src/js/present.js';
import { slideToPrintPage, slideToSvg } from '../src/js/export.js';
import { renderToPdf } from '../src/js/core/pdf.js';
import { redactedPresentation, redactedCount, autoRedactSlides } from '../src/js/redact.js';
import { slideFindings, cleanSlidesCopy } from '../src/js/inspect.js';
import { readOdp, writeOdp } from '../src/js/core/formats/odp.js';
import { writePptx } from '../src/js/core/formats/pptx-write.js';
import { readPptx } from '../src/js/core/formats/pptx-read.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { outlineRuns, outlineText } from '../src/js/outline-view.js';
import { makeGroup } from '../src/js/core/draw/objects.js';

afterEach(() => vi.useRealTimers());

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DwHwQZYAwAZDsH+Wk8l1wAAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
const text = (entries) => entries.map((e) => (typeof e.data === 'string' ? e.data : e.data ? new TextDecoder().decode(e.data) : '')).join('\n');
const words = (p) => p.primitives.filter((x) => x.type === 'text').map((x) => x.text).join('|');
const through = (write, read) => (json, images = new Map()) => {
  const w = write(json, images);
  const r = read(decodeBlock(encodeBlock(w.entries)));
  return { losses: w.losses.lines(), json: new SlidesModel(r.document).toJSON(), images: r.images, entries: w.entries };
};
const viaPptx = through(writePptx, readPptx);
const viaOdp = through(writeOdp, readOdp);

it('redaction on a master and inside a group', () => {
  const m = new SlidesModel(); const s = m.slides[0].id; const master = m.addMaster('M');
  m.addElement(master.id, { kind: 'text', x: 0, y: 0, w: 900, h: 100, content: [{ text: 'Secret', redact: true }] });
  m.addElement(master.id, { kind: 'text', x: 0, y: 0, w: 900, h: 100, content: [{ text: 'someone@example.net' }] });
  m.assignMaster(s, master.id);
  const kids = [m.addElement(s, { kind: 'text', x: 0, y: 200, w: 900, h: 100, content: [{ text: 'Hidden', redact: true }] }), m.addElement(s, { kind: 'shape', x: 0, y: 400, w: 90, h: 100 })];
  const g = makeGroup(structuredClone(kids), 'g'); m.deleteElements(s, kids.map((k) => k.id)); m.addDrawing(s, g);
  expect(autoRedactSlides(m, ['email'])).toBe(1);
  expect(redactedCount(m)).toBe(3);
  const copy = redactedPresentation(m.toJSON()); const shared = new SlidesModel(copy);
  const all = JSON.stringify(copy) + words(slideToPrintPage(shared, shared.slides[0].id)) + text(writeOdp(copy, new Map()).entries) + text(writePptx(copy, new Map()).entries);
  for (const w of ['Secret', 'someone@', 'Hidden']) expect(all.includes(w), w).toBe(false);
  expect(JSON.stringify(m.toJSON())).toContain('Secret');
});

it('a black screen on a timed slide stays', async () => {
  vi.useFakeTimers();
  document.body.innerHTML = '<div id="r"></div>';
  const m = new SlidesModel(); m.addSlide(); m.slides[0].duration = 5;
  const show = new Presentation(document.getElementById('r'));
  await show.start(m, 0, {}); vi.advanceTimersByTime(1000);
  const b = { key: 'b', preventDefault() {}, stopPropagation() {} };
  show.key(b); vi.advanceTimersByTime(60000);
  expect([show.root.dataset.veil, show.index]).toEqual(['#000000', 0]);
  show.key(b); vi.advanceTimersByTime(4900); expect(show.index).toBe(0);
  vi.advanceTimersByTime(200); expect(show.index).toBe(1);
});

it('words of their own look in PDF and SVG', async () => {
  const m = new SlidesModel({ slides: [{ elements: [{ kind: 'text', x: 0, y: 0, w: 500, h: 300, size: 40, content: [{ text: 'plain  ' }, { text: 'strong red', bold: true, color: '#ff0000' }, { text: ' and then some more' }] }] }] });
  const page = slideToPrintPage(m, m.slides[0].id);
  const lines = page.primitives.filter((p) => p.type === 'text');
  for (const l of lines) if (l.runs) expect(l.runs.map((r) => r.text).join('')).toBe(l.text);
  expect(lines.flatMap((l) => l.runs ?? []).filter((r) => r.bold).map((r) => [r.text, r.fill])).toEqual([['strong red', '#ff0000']]);
  expect(slideToSvg(m, m.slides[0].id)).toContain('<tspan font-weight="700" fill="#ff0000" xml:space="preserve">strong red</tspan>');
  expect((await renderToPdf(page, { audit: false, report: { replaced: 0 } })).length).toBeGreaterThan(500);
});

it('background picture through .pptx', () => {
  const m = new SlidesModel(); m.setBackgroundImage(m.slides[0].id, 'resources/bg.png');
  const o = viaPptx(m.toJSON(), new Map([['resources/bg.png', PNG]]));
  expect(o.losses).toEqual([]); expect(o.images.get(o.json.slides[0].backgroundImage)).toEqual(PNG);
});

it('outline lines keep their look, links and fields', () => {
  const m = new SlidesModel();
  const e = m.addElement(m.slides[0].id, { kind: 'text', placeholder: 'body', content: [{ text: 'one\n' }, { text: 'two', bold: true }, { text: '\nthree' }] });
  const bold = (t) => outlineRuns(e, t).content.filter((r) => r.bold).map((r) => r.text);
  const was = outlineText(e);
  for (const t of [was, `zero\n${was}`, 'two\nthree', 'one\nhalf\ntwo\nthree', 'one\ntwo\nthree\nfour']) expect(bold(t), t).toEqual(['two']);
  expect(bold('one\ntwo and half\nthree')).toEqual(['two and half']);
});

it('a turned group in PDF; an old file whose group moved alone', () => {
  const g = { id: 'g', kind: 'group', x: 100, y: 100, w: 300, h: 100, rotation: 90, children: [{ id: 'a', kind: 'shape', shape: 'rectangle', x: 100, y: 100, w: 100, h: 100, rotation: 0, z: 1 }, { id: 'b', kind: 'shape', shape: 'rectangle', x: 300, y: 100, w: 100, h: 100, rotation: 0, z: 2 }] };
  const m = new SlidesModel({ slides: [{ elements: [g] }] });
  const ys = slideToPrintPage(m, m.slides[0].id).primitives.filter((p) => p.type === 'path').map((p) => Math.min(...p.d.match(/-?[\d.]+ -?[\d.]+/g).map((q) => Number(q.split(' ')[1]))));
  expect(ys.map(Math.round)).toEqual([0, 200]);
  const old = new SlidesModel({ slides: [{ elements: [{ ...g, rotation: 0, x: 700 }] }] }).slides[0].elements[0];
  expect([old.x, old.y, old.w, old.h]).toEqual([100, 100, 300, 100]);
});

it('the background of a master in the files', () => {
  const m = new SlidesModel(); const q = m.addMaster('M'); q.background = '#ff0000'; m.assignMaster(m.slides[0].id, q.id); m.addElement(q.id, { kind: 'shape', x: 0, y: 0, w: 10, h: 10 });
  for (const via of [viaPptx, viaOdp]) { const n = new SlidesModel(via(m.toJSON()).json); expect(n.slideBackground(n.slides[0].id)).toBe('#ff0000'); }
});

it('the inspector looks at masters and inside groups', () => {
  const m = new SlidesModel();
  const s = m.slides[0].id;
  const master = m.addMaster('M');
  m.assignMaster(s, master.id);
  m.addElement(master.id, { kind: 'text', x: 0, y: 0, w: 900, h: 100, content: [{ text: 'site', link: 'https://tracker.example.net/m' }] });
  m.addElement(master.id, { kind: 'text', x: -3000, y: 0, w: 900, h: 100, content: [{ text: 'Parked on the master' }] });
  const kids = [
    m.addElement(s, { kind: 'text', x: 0, y: 200, w: 900, h: 100, content: [{ text: 'in', link: 'https://tracker.example.net/g' }] }),
    m.addElement(s, { kind: 'text', x: -900, y: 200, w: 300, h: 100, content: [{ text: 'Parked in a group' }] }),
  ];
  const group = makeGroup(structuredClone(kids), 'g');
  m.deleteElements(s, kids.map((k) => k.id));
  m.addDrawing(s, group);
  expect(Object.fromEntries(slideFindings(m).map((f) => [f.id, f.count]))).toMatchObject({ offslide: 2, links: 2 });
  const copy = cleanSlidesCopy(m, ['offslide', 'links']);
  const all = JSON.stringify(copy) + text(writeOdp(copy, new Map()).entries) + text(writePptx(copy, new Map()).entries);
  for (const secret of ['tracker.example.net', 'Parked on the master', 'Parked in a group']) expect(all.includes(secret), secret).toBe(false);
  expect(all).toContain('site');
});

it('a mirrored picture through .odp and .pptx, with its name, text, border, colours and crop', () => {
  const m = new SlidesModel();
  const x = m.addElement(m.slides[0].id, { kind: 'image', resource: 'resources/a.png', w: 400, h: 200, fit: 'fill' });
  Object.assign(x, { name: 'Photo', description: 'A cat', title: 'Cat', crop: { l: 0.25, t: 0, r: 0.25, b: 0 }, flipH: true, flipV: true, line: { style: 'solid', color: '#ff0000', width: 5 }, adjust: { brightness: 20, contrast: 0, red: 0, green: 0, blue: 0, gamma: 1, transparency: 50, mode: 'grey' } });
  const odp = viaOdp(m.toJSON(), new Map([['resources/a.png', PNG]])).json.slides[0].elements[0];
  expect(odp).toMatchObject({ kind: 'image', name: 'Photo', description: 'A cat', title: 'Cat', flipH: true, flipV: true, line: { color: '#ff0000' }, adjust: { brightness: 20, transparency: 50, mode: 'grey' } });
  expect(odp.crop.l).toBeCloseTo(0.25, 2);
  expect(viaPptx(m.toJSON(), new Map([['resources/a.png', PNG]])).json.slides[0].elements[0]).toMatchObject({ kind: 'image', flipH: true, flipV: true });
});

it('the indent of a paragraph without a list, through .odp', () => {
  const m = new SlidesModel();
  const made = m.addElement(m.slides[0].id, { kind: 'text', x: 0, y: 0, w: 900, h: 400, content: [{ text: 'one\ntwo\nthree' }] });
  made.paras = [{ level: 0 }, { level: 2 }, { level: 1, list: 'bullet' }];
  const [box] = viaOdp(m.toJSON()).json.slides[0].elements;
  expect(box.paras.map((p) => [p.level, p.list ?? null])).toEqual([[0, null], [2, null], [1, 'bullet']]);
});
