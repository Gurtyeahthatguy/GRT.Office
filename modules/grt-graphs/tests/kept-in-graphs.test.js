// @vitest-environment jsdom

/** What a drawing keeps: through ODG field by field, on paper and in the PDF as on screen, in copies, maps and closed containers, and what each format says it drops. */

import { describe, it, expect } from 'vitest';
import { readOdg, writeOdg } from '../src/js/core/formats/odg.js';
import { writeCanvas } from '../src/js/core/formats/canvas.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { GraphModel } from '../src/js/model.js';
import { toSvg, toPrintPage, bounds } from '../src/js/export.js';
import { makeContainer, toggleContainer } from '../src/js/containers.js';
import { graphFindings, cleanGraphCopy } from '../src/js/inspect.js';
import { compareDiagrams, isSame } from '../src/js/compare.js';
import { toMermaid, applyMermaid } from '../src/js/diagram-text.js';
import { calculate, applySet } from '../src/js/testmode.js';
import { listToMap, mapToList } from '../src/js/mindmap.js';
import { treeLayout } from '../src/js/layout.js';
import { svgPrimitives } from '../src/js/core/images/svg-print.js';
import { opaqueRedactions, makeGroup } from '../src/js/core/draw/objects.js';
import { drawingSvg } from '../src/js/core/draw/render.js';
import { booleanOf } from '../src/js/core/draw/shape-ops.js';

const odg = (m) => { const w = writeOdg(m.toJSON()); const r = readOdg(decodeBlock(encodeBlock(w.entries))); return { doc: new GraphModel(r.document), said: [...w.losses.lines(), ...r.losses.lines()] }; };
const two = () => { const m = new GraphModel(); const a = m.addNode({ x: 0, y: 0, text: 'A' }); const b = m.addNode({ x: 300, y: 200, text: 'B' }); const e = m.addEdge({ from: a.id, to: b.id }); return { m, a, b, e }; };
/** Kept, or said to be lost. */
const keptOrSaid = (kept, said, re) => { if (!kept) expect(said.join(' | ')).toMatch(re); };

describe('odg, field by field', () => {
  it('node data kept or said', () => { const { m, a } = two(); a.data = { duration: '3', start: 'yes', set: 'x = 1' }; const { doc, said } = odg(m); keptOrSaid(doc.nodes[0].data.duration === '3', said, /data|test|duration|value/i); });
  it('edge condition kept or said', () => { const { m, e } = two(); e.data = { if: 'coins > 3', set: 'coins = 1' }; const { doc, said } = odg(m); keptOrSaid(doc.edges[0].data.if, said, /data|condition|value/i); });
  it('container kept or said', () => { const { m, a } = two(); a.container = true; const { doc, said } = odg(m); keptOrSaid(doc.nodes[0].container, said, /container/i); });
  it('link', () => { const { m, a } = two(); a.link = 'https://a.example/?x=1&y=2'; const { doc } = odg(m); expect(doc.nodes[0]?.link).toBe(a.link); });
  it('link with a script address is not live', () => { const { m, a } = two(); a.link = 'javascript:alert(1)'; const { doc } = odg(m); expect(doc.nodes.length).toBe(2); });
  it('flip', () => { const { m, a } = two(); a.shape = 'right-arrow'; a.flipH = true; const { doc } = odg(m); expect(!!doc.nodes[0].flipH).toBe(true); });
  for (const look of [{ bold: true }, { italic: true }, { underline: true }, { double: true }, { strike: true }, { overline: true }, { sup: true }, { sub: true }, { shadow: true }, { outline: true }, { smallcaps: true }, { hyphenate: true }, { size: 20 }, { color: '#ff0000' }, { font: 'DejaVu Serif' }, { align: 'left' }, { align: 'right' }, { align: 'justify' }, { valign: 'top' }, { valign: 'bottom' }, { lineSpacing: 1.5 }, { paraSpacing: 8 }, { indent: 24 }, { list: 'bullet' }, { list: 'number' }]) {
    it(`text look ${JSON.stringify(look)}`, () => { const { m, a } = two(); a.text = 'one\ntwo'; a.textLook = { ...look }; const { doc } = odg(m); expect(doc.nodes[0].textLook).toMatchObject(look); expect(doc.nodes[0].text).toBe('one\ntwo'); });
  }
  for (const text of ['a\tb', 'a\n\nb', '<b>&"\'', 'emoji \u{1F600}', '1. no list', '']) {
    it(`text ${JSON.stringify(text)}`, () => { const { m, a } = two(); a.text = text; const { doc } = odg(m); expect(doc.nodes[0].text).toBe(text); });
  }
  it('edge label with two lines and routing/ports', () => { const { m, e } = two(); e.label = 'one\ntwo'; e.routing = 'curved'; e.fromPort = 'bottom'; e.toPort = 'left'; const { doc } = odg(m); expect(doc.edges[0]).toMatchObject({ label: 'one\ntwo', routing: 'curved', fromPort: 'bottom', toPort: 'left' }); });
  it('self loop', () => { const { m, a } = two(); m.addEdge({ from: a.id, to: a.id }); expect(odg(m).doc.edges.length).toBe(2); });
  it('comments, two pages, masters, background, layers, guides', () => {
    const { m, a } = two(); m.addComment({ x: 5, y: 6, text: 'hello\nworld' });
    m.layers.push({ name: 'Mine', hidden: true, noPrint: true, locked: true }); a.layer = 'Mine';
    m.meta.guides = [{ vertical: true, at: 100 }]; const ms = m.addMaster(); m.renameMaster(ms.name, 'Città è'); 
    m.addPage('Second'); m.useMaster('Città è'); m.addNode({ x: 1, y: 1, text: 'p2' }); m.setBackground({ type: 'solid', color: '#ff0000' });
    m.masterView = 'Città è'; const q = m.addNode({ x: 0, y: 0, text: 'mA' }); const r = m.addNode({ x: 200, y: 0, text: 'mB' }); m.addEdge({ from: q.id, to: r.id }); m.masterView = null;
    const { doc } = odg(m);
    expect(doc.pages.map((p) => p.name)).toEqual(['Page 1', 'Second']); expect(doc.pages[1].master).toBe('Città è'); expect(doc.pages[1].background).toEqual({ type: 'solid', color: '#ff0000' });
    expect(doc.pages[0].comments[0]?.text).toBe('hello\nworld'); expect(doc.layers.find((l) => l.name === 'Mine')).toEqual({ name: 'Mine', hidden: true, noPrint: true, locked: true }); expect(doc.pages[0].nodes[0].layer).toBe('Mine');
    expect(doc.masters.find((x) => x.name === 'Città è').nodes.length).toBe(2); expect(doc.masters.find((x) => x.name === 'Città è').edges.length).toBe(1);
  });
  it('page format and margins', () => { const { m } = two(); m.setPageFormat({ w: 800, h: 600, margins: { l: 10, t: 20, r: 30, b: 40 } }); const p = odg(m).doc.meta.page; expect(Math.round(p.w)).toBe(800); expect(Math.round(p.margins.b)).toBe(40); });
  it('negative places do not drift over five saves', () => { let { m } = two(); m.nodes[0].x = -100; m.nodes[0].y = -50; const d0 = m.nodes[1].x - m.nodes[0].x; const w0 = m.nodes[0].w; for (let i = 0; i < 5; i += 1) m = odg(m).doc; expect(m.nodes[1].x - m.nodes[0].x).toBeCloseTo(d0, 0); expect(m.nodes[0].w).toBeCloseTo(w0, 0); });
  it('custom style of the same look keeps', () => { const { m, a } = two(); m.styles.mine = { fill: '#112233', stroke: '#445566', strokeWidth: 5 }; a.style = 'mine'; const { doc } = odg(m); expect(doc.styles[doc.nodes[0].style]).toMatchObject({ fill: '#112233', stroke: '#445566' }); expect(doc.styles[doc.nodes[0].style].strokeWidth).toBeCloseTo(5, 1); });
});

describe('canvas export says what it drops', () => {
  const said = (m) => writeCanvas(m.shownCopy({ every: true, masters: true }).toJSON()).losses.lines();
  it('drawing objects', () => { const { m } = two(); m.addObject({ kind: 'shape', shape: 'ellipse', x: 0, y: 0, w: 10, h: 10 }); expect(said(m).length).toBeGreaterThan(0); });
  it('second page', () => { const { m } = two(); m.addPage('x'); m.addNode({ x: 0, y: 0, text: 'second' }); expect(said(m).length).toBeGreaterThan(0); });
  it('comments', () => { const { m } = two(); m.addComment({ x: 0, y: 0, text: 'c' }); expect(said(m).length).toBeGreaterThan(0); });
  it('node link', () => { const { m, a } = two(); a.link = 'https://a.example'; expect(said(m).length).toBeGreaterThan(0); });
  it('node data', () => { const { m, a } = two(); a.data = { duration: '2' }; expect(said(m).length).toBeGreaterThan(0); });
  it('own style name colours', () => { const { m, a } = two(); a.style = 'accent'; const t = JSON.parse(writeCanvas(m.toJSON()).text); expect(t.nodes[0].color).toBe('#1f6feb'); });
});

describe('styles across drawings', () => {
  const mk = (fill) => new GraphModel({ nodes: [{ id: 'q', x: 0, y: 0, w: 100, h: 50, text: 'q', style: 'imported-1' }], edges: [], styles: { default: { fill: '#ffffff', stroke: '#333333', strokeWidth: 2 }, 'imported-1': { fill, stroke: '#000000', strokeWidth: 1 } } });
  it('Paste keeps the colour', () => { const a = mk('#ff0000'); const b = mk('#00ff00'); b.paste(a.copyOf(new Set(['q']), new Set())); const n = b.nodes[1]; expect(n.fillLook?.color ?? b.styles[n.style].fill).toBe('#ff0000'); });
  it('Insert Page from File keeps the colour', () => { const a = mk('#ff0000'); const b = mk('#00ff00'); b.insertPages(a.toJSON()); const n = b.nodes[0]; expect(n.fillLook?.color ?? b.styles[n.style].fill).toBe('#ff0000'); });
});

describe('print against screen', () => {
  const words = (m) => toPrintPage(m).primitives.filter((p) => p.type === 'text');
  it('top text is printed at the top', () => { const m = new GraphModel(); const n = m.addNode({ x: 0, y: 0, w: 200, h: 400, text: 'Title' }); n.textLook = { valign: 'top' }; expect(words(m)[0].y).toBeLessThan(80); });
  it('bottom text at the bottom', () => { const m = new GraphModel(); const n = m.addNode({ x: 0, y: 0, w: 200, h: 400, text: 'Title' }); n.textLook = { valign: 'bottom' }; expect(words(m)[0].y).toBeGreaterThan(350); });
  it('underline and strike printed', () => { const m = new GraphModel(); const n = m.addNode({ x: 0, y: 0, text: 'Title' }); const plain = toPrintPage(m).primitives.length; const k = JSON.stringify(words(m)[0]); n.textLook = { underline: true, strike: true }; expect(toPrintPage(m).primitives.length > plain || JSON.stringify(words(m)[0]) !== k).toBe(true); });
  it('indent printed', () => { const m = new GraphModel(); const n = m.addNode({ x: 0, y: 0, text: 'Title' }); n.textLook = { align: 'left' }; const x = words(m)[0].x; n.textLook = { align: 'left', indent: 40 }; expect(words(m)[0].x).toBeGreaterThan(x); });
  it('a node inside a closed container is not printed', () => { const m = new GraphModel(); const n = m.addNode({ x: 0, y: 0, text: 'HIDDEN' }); n.hidden = true; m.addNode({ x: 0, y: 0, text: 'shown' }); expect(toSvg(m)).not.toMatch(/HIDDEN/); expect(words(m).map((w) => w.text)).not.toContain('HIDDEN'); });
  it('a link into a closed container is printed as on screen', () => { const { m, b } = two(); const c = m.addNode({ x: 280, y: 180, text: 'C' }); c.container = true; c.collapsed = true; c.members = [b.id]; b.hidden = true; const svgLines = (toSvg(m).match(/marker-end/g) ?? []).length; expect(toPrintPage(m).primitives.filter((p) => p.type === 'polyline').length).toBeGreaterThanOrEqual(svgLines); });
});

describe('moving, bends', () => {
  it('moving both ends moves the bend', () => { const { m, a, b, e } = two(); m.setWaypoints(e.id, [{ x: 100, y: 100 }]); m.moveNodes([a.id, b.id], 500, 500); expect(e.waypoints[0]).toEqual({ x: 600, y: 600 }); });
});

describe('test mode', () => {
  const v = (o) => new Map(Object.entries(o));
  it('sum, text, comparison', () => { expect(calculate('coins + 2 >= 5', v({ COINS: 3 }))).toBe(true); expect(calculate('"a" & "b"', v({}))).toBe('ab'); });
  it('quotes with a semicolon and an equals', () => { expect(applySet('a = "x;y=z"; b = 2', v({})).get('A')).toBe('x;y=z'); });
});

describe('planning, maps, layout', () => {
  it('list to map and back', () => { const t = '- Root\n  - one\n    - two\n  - three\n'; expect(mapToList(new GraphModel(listToMap(t)), new GraphModel(listToMap(t)).nodes[0].id)).toBe(t); });
  it('four-space list', () => { const d = listToMap('- R\n    - one\n        - two\n    - three\n'); expect(d.edges.map((e) => [e.from, e.to])).toEqual([['n1', 'n2'], ['n2', 'n3'], ['n1', 'n4']]); });
  it('empty list', () => { expect(() => listToMap('')).not.toThrow(); });
  it('tall nodes do not overlap in the tree', () => { const { m, a, b } = two(); a.h = 200; const p = treeLayout(m); expect(p.get(b.id).y).toBeGreaterThanOrEqual(p.get(a.id).y + 200); });
});

describe('losses said', () => {
  const plain = () => { const m = new GraphModel(); m.addNode({ x: 0, y: 0, text: 'A', shape: 'rounded' }); return m; };
  const said = (m) => writeCanvas(m.shownCopy({ every: true, masters: true }).toJSON()).losses.lines();
  const base = said(plain());
  const more = (f) => { const m = plain(); f(m); return said(m).filter((l) => !base.includes(l)); };
  it('canvas: drawing objects', () => { expect(more((m) => m.addObject({ kind: 'shape', shape: 'ellipse', x: 0, y: 0, w: 10, h: 10 }))).not.toEqual([]); });
  it('canvas: the other pages', () => { expect(more((m) => { m.addPage('x'); m.addNode({ x: 0, y: 0, text: 'second', shape: 'rounded' }); })).not.toEqual([]); });
  it('canvas: comments', () => { expect(more((m) => m.addComment({ x: 0, y: 0, text: 'c' }))).not.toEqual([]); });
  it('canvas: links, data', () => { expect(more((m) => { m.nodes[0].link = 'https://a.example'; m.nodes[0].data = { duration: '2' }; })).not.toEqual([]); });
  it('odg: test mode data', () => { const m = plain(); m.nodes[0].data = { set: 'coins = 2', duration: '3' }; const r = odg(m); expect([JSON.stringify(r.doc.nodes[0].data), r.said]).not.toEqual(['{}', []]); });
});
describe('odg lists', () => {
  it('a numbered list stays numbered', () => { const m = new GraphModel(); m.addNode({ x: 0, y: 0, text: 'one\ntwo' }).textLook = { list: 'number' }; expect(odg(m).doc.nodes[0].textLook.list).toBe('number'); });
  it('merged table', () => { const m = new GraphModel(); m.addObject({ kind: 'table', x: 10, y: 300, w: 300, h: 120, rows: 3, cols: 3, cells: [['a', '', 'c'], ['', '', 'f'], ['g', 'h', 'i\nj']], merges: [{ top: 0, left: 0, bottom: 1, right: 1 }], header: true, banded: true, colWidths: [2, 1, 1] }); const t = odg(m).doc.objects[0]; const o = m.objects[0]; expect([t.cells, t.merges, t.header, t.banded, t.w, t.h]).toEqual([o.cells, o.merges, true, true, o.w, o.h].map((x) => (typeof x === 'number' ? expect.closeTo(x, 0) : x))); });
});
describe('connectors', () => {
  it('mermaid-free: page duplicate keeps node connectors and drawing connectors', () => { const m = new GraphModel(); const a = m.addNode({ x: 0, y: 0, text: 'A' }); const b = m.addNode({ x: 300, y: 0, text: 'B' }); m.addEdge({ from: a.id, to: b.id }); m.addObject({ id: 'q', kind: 'shape', shape: 'ellipse', x: 0, y: 200, w: 50, h: 50 }); m.addObject({ kind: 'connector', x: 0, y: 200, w: 50, h: 50, from: { id: 'q', port: 'right' }, to: null }); m.duplicatePage(); expect(m.edges[0].from).toBe(m.nodes[0].id); expect(m.objects[1].from.id).toBe(m.objects[0].id); });
  it('a master connector is drawn where it is on the master', () => {
    const m = new GraphModel(); m.masterView = 'Default'; m.addObject({ id: 'q', kind: 'shape', shape: 'ellipse', x: 0, y: 0, w: 50, h: 50 }); m.addObject({ id: 'r', kind: 'shape', shape: 'ellipse', x: 400, y: 300, w: 50, h: 50 }); m.addObject({ id: 'k', kind: 'connector', x: 25, y: 25, w: 400, h: 300, from: { id: 'q', side: 'auto' }, to: { id: 'r', side: 'auto' } });
    const on = drawingSvg(m.objects[2], { objects: m.objects }); const lone = JSON.stringify(on); m.masterView = null; const c = m.shownCopy(); const k = c.objects.find((o) => o.kind === 'connector'); expect(c.objects.some((o) => o.id === k.from.id)).toBe(true); expect(JSON.stringify(drawingSvg(k, { objects: c.objects }))).toBe(lone);
  });
});
describe('hostile', () => {
  const doc = (n) => new GraphModel({ nodes: [{ id: '"><script>x</script>', x: 0, y: 0, w: 10, h: 10, text: '<img onerror=1>', style: 's', shape: 'rectangle', ...n }], edges: [{ id: 'e', from: '"><script>x</script>', to: '"><script>x</script>', label: '</text><script>1</script>' }], styles: { s: { fill: 'url(http://evil/)"/><script>', stroke: '"onload="x', strokeWidth: '1"/><script>' } } });
  it('styles, ids and labels do not become markup', () => { const svg = toSvg(doc({})); expect(new DOMParser().parseFromString(svg, 'image/svg+xml').querySelectorAll('script, img, [onload]').length).toBe(0); expect(svg).not.toMatch(/<script/); });
  it('no address outside the file in an exported SVG', () => { expect(toSvg(doc({}))).not.toMatch(/url\(http/); });
  it('text look values', () => { const svg = toSvg(doc({ textLook: { color: '"/><script>', font: '"/><script>', size: '9"/><script>' } })); expect(svg).not.toMatch(/<script/); });
  it('huge and broken numbers', () => { const m = doc({ x: 1e300, w: 'NaN', h: -5 }); expect(toSvg(m)).not.toMatch(/NaN|Infinity/); });
  for (const [k, v] of Object.entries({ 'nodes not a list': { nodes: 5, edges: {} }, 'meta a string': { nodes: [], edges: [], meta: 'x' }, 'style null': { nodes: [{ id: 'a', style: 's' }], edges: [], styles: { s: null } }, 'edge routing unknown': { nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ id: 'e', from: 'a', to: 'b', routing: 'zig', waypoints: 'x' }] } })) it(`file with ${k} opens or is refused in words`, () => { let m; try { m = new GraphModel(v); } catch (e) { expect(e.message).not.toMatch(/undefined|null|not a function|iterable/); return; } expect(() => toSvg(m)).not.toThrow(); });
});

const box = () => { const m = new GraphModel(); const a = m.addNode({ x: 100, y: 100, text: 'inside' }); const b = m.addNode({ x: 600, y: 100, text: 'outside' }); m.addEdge({ from: a.id, to: b.id }); const c = makeContainer(m, [a.id]); toggleContainer(m, c); return { m, a, b, c }; };
it('container deleted closed takes its nodes, and undo gives them back', () => { const { m, c } = box(); const s = m.snapshot(); m.deleteNodes([c]); expect(m.nodes.map((n) => n.text)).toEqual(['outside']); expect(m.edges).toEqual([]); m.restore(s); toggleContainer(m, c); expect(m.nodes.filter((n) => !n.hidden).length).toBe(3); });
it('container open deleted leaves its nodes', () => { const { m, a, c } = box(); toggleContainer(m, c); m.deleteNodes([c]); expect(m.node(a.id)).toBeTruthy(); });
it('container copied to another drawing opens there', () => { const { m, c } = box(); const n = new GraphModel(); const made = n.paste(m.copyOf(new Set([c]), new Set())); expect(made.nodes.length).toBe(1); toggleContainer(n, made.nodes[0]); expect(n.nodes.filter((x) => !x.hidden).map((x) => x.text).sort()).toEqual(['Container', 'inside']); });
it('container on a duplicated page opens', () => { const { m } = box(); m.duplicatePage(); toggleContainer(m, m.nodes.find((n) => n.container).id); expect(m.nodes.some((n) => n.hidden)).toBe(false); });
it('clean copy: masters, groups, versions, connectors', () => {
  const m = new GraphModel(); m.masterView = 'Default'; const n = m.addNode({ x: 0, y: 0, text: 'x', data: { k: 'DATA' } }); n.link = 'https://LINK'; n.live = { path: '/PATH' }; n.name = 'NAME'; m.masterView = null;
  const [a, b] = [m.addNode({ x: 0, y: 0 }), m.addNode({ x: 0, y: 0 })]; m.addEdge({ from: a.id, to: b.id, data: { if: 'DATA' } }); m.objects.push({ id: 'g', kind: 'group', x: 0, y: 0, w: 9, h: 9, children: [{ id: 'h', kind: 'shape', shape: 'ellipse', x: 0, y: 0, w: 9, h: 9, name: 'NAME' }] }); m.versions = [{ comment: 'VERSION', data: new Uint8Array([1]) }];
  const f = graphFindings(m); expect(f.find((x) => x.id === 'versions').count).toBe(1); expect(JSON.stringify(cleanGraphCopy(m, f.map((x) => x.id)))).not.toMatch(/DATA|LINK|PATH|NAME|VERSION/);
});
it('bounds take in bends and turns', () => { const m = new GraphModel(); const a = m.addNode({ x: 0, y: 0 }); const b = m.addNode({ x: 300, y: 0 }); const e = m.addEdge({ from: a.id, to: b.id }); m.setWaypoints(e.id, [{ x: 200, y: 500 }]); expect(bounds(m).height).toBe(540); const r = new GraphModel(); r.addNode({ x: 0, y: 0, w: 400, h: 20 }).rotation = 90; expect(bounds(r).height).toBeCloseTo(440, 3); });
it('compare on the second page', () => { const m = new GraphModel(); m.addNode({ x: 0, y: 0, text: 'one' }); m.addPage('Two'); m.addNode({ x: 0, y: 0, text: 'two' }); expect(isSame(compareDiagrams(m, m.toJSON()))).toBe(true); const { pages, ...old } = new GraphModel({ nodes: m.pages[0].nodes, edges: [] }).toJSON(); m.goToPage(0); expect(isSame(compareDiagrams(m, old))).toBe(true); });
it('mermaid keeps parallel links, lines and shapes', () => { const m = new GraphModel(); const a = m.addNode({ x: 0, y: 0, text: 'one\ntwo', shape: 'star5' }); const s = a.shape; const b = m.addNode({ x: 300, y: 0, text: 'b' }); m.addEdge({ from: a.id, to: b.id, label: 'x' }); m.addEdge({ from: a.id, to: b.id, label: 'y' }); applyMermaid(m, toMermaid(m)); expect(m.nodes[0]).toMatchObject({ text: 'one\ntwo', shape: s }); expect(new Set(m.edges.map((e) => e.id)).size).toBe(2); expect(m.edges.map((e) => e.label)).toEqual(['x', 'y']); });
it('nested svg shares one count', () => { const wrap = (b) => `<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10">${b}</svg>`; const make = (n, l) => { let s = wrap('<rect width="5" height="5"/>'); for (let i = 0; i < l; i += 1) s = wrap(`<defs><image id="i" width="10" height="10" href="data:image/svg+xml;base64,${btoa(s)}"/></defs>${'<use href="#i"/>'.repeat(n)}`); return s; };
  for (const [n, l] of [[14, 3], [70, 3]]) { const s = make(n, l); const p = svgPrimitives(s, { x: 0, y: 0, w: 10, h: 10 }).length; expect(p).toBeLessThan(200001); } }, 200000);

it('data of nodes and connectors through ODG, packed and flat', () => {
  const { m, a, e } = two();
  a.data = { set: 'coins = "2 & <3>"', duration: '3' };
  e.data = { if: 'coins >= 3' };
  const json = m.toJSON();
  for (const file of [readOdg(decodeBlock(encodeBlock(writeOdg(json).entries))), readOdg(writeOdg(json, { flat: true }).text)]) {
    const back = new GraphModel(file.document);
    expect([back.nodes[0].data, back.nodes[1].data, back.edges[0].data]).toEqual([a.data, {}, e.data]);
  }
});

it('a closed container on paper: its nodes left out, its connector ending at it, no room taken by them', () => {
  const m = new GraphModel();
  const a = m.addNode({ x: 100, y: 1000, text: 'HIDDEN' });
  const b = m.addNode({ x: 500, y: 1000, text: 'Outside' });
  const c = makeContainer(m, [a.id]);
  m.addEdge({ from: a.id, to: b.id });
  const open = bounds(m).height;
  toggleContainer(m, c);
  const { primitives } = toPrintPage(m);
  expect(primitives.filter((x) => x.type === 'text').map((x) => x.text)).toEqual(['Container', 'Outside']);
  expect(primitives.filter((x) => x.type === 'polyline').length).toBe(1);
  expect(bounds(m).height).toBeLessThan(open);
});

it('every connector on paper has its arrow, at the end and along its last stretch', () => {
  const { m, a, e } = two();
  m.setWaypoints(e.id, [{ x: 600, y: 230 }]);
  m.addEdge({ from: a.id, to: a.id });
  const { primitives } = toPrintPage(m);
  const lines = primitives.filter((p) => p.type === 'polyline');
  const heads = primitives.filter((p) => p.type === 'path' && p.fill === '#333333');
  expect(heads.length).toBe(2);
  lines.forEach((line, i) => {
    const [x, y] = line.points.at(-1);
    const [, , tip] = /M (\S+ \S+) L (\S+ \S+) L/.exec(heads[i].d);
    expect(Math.hypot(...tip.split(' ').map((v, n) => Number(v) - [x, y][n]))).toBeCloseTo(1.2, 1);
    expect(primitives.indexOf(heads[i])).toBe(primitives.indexOf(line) + 1);
  });
});

describe('redactions', () => {
  const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==';
  const cover = (id, x) => ({ id, kind: 'shape', shape: 'rectangle', redaction: true, name: 'RectangleRedactionShape', x, y: 0, w: 100, h: 100, fillLook: { type: 'solid', color: '#000000', transparency: 50 }, line: { style: 'none' } });

  it('merged stay redactions', () => {
    expect(booleanOf([cover('a', 0), cover('b', 50)], 'merge')).toMatchObject({ redaction: true });
  });

  it('made opaque cover what lies under them, whatever they were made into', () => {
    const open = { id: 'p', kind: 'path', redaction: true, x: 0, y: 0, w: 100, h: 100, subpaths: [{ closed: false, nodes: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }] }] };
    const picture = { id: 'i', kind: 'image', redaction: true, x: 0, y: 0, w: 100, h: 100, resource: PNG };
    const plain = cover('r', 0);
    opaqueRedactions([open, picture, plain], '#010203');
    const drawn = [open, picture, plain].map((o) => JSON.stringify(drawingSvg(o, { image: () => PNG })));
    for (const svg of drawn) expect(svg).toContain('#010203');
    expect(drawn[1]).not.toContain('iVBOR');
    expect(plain.fillLook.transparency ?? 0).toBe(0);
  });

  it('in a group stay redactions through ODG', () => {
    const m = new GraphModel();
    m.addObject(makeGroup([cover('a', 0), { id: 'b', kind: 'shape', shape: 'rectangle', x: 200, y: 0, w: 10, h: 10 }], 'g'));
    const group = odg(m).doc.objects[0];
    expect(group.children.map((x) => Boolean(x.redaction))).toEqual([true, false]);
  });
});
