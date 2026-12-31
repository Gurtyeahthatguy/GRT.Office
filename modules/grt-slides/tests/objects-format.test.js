// @vitest-environment jsdom

/** Format and Insert on objects: Shadow, To 3D, Theme, Interaction, text box areas, Fontwork, sounds and films, ImageMap, Color Replacer, Photo Album and Animated Image. */

import { describe, it, expect } from 'vitest';
import { readOdp, writeOdp } from '../src/js/core/formats/odp.js';
import { readPptx } from '../src/js/core/formats/pptx-read.js';
import { writePptx } from '../src/js/core/formats/pptx-write.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { SlidesModel, cleanAction } from '../src/js/model.js';
import { slidesMenus } from '../src/js/menus.js';
import { elementMarkup, slideToSvg, slideToPrintPage, textBoxCss } from '../src/js/export.js';
import { toggleShadow, makeSolid, applyColorTheme, replaceColours, mediaDetails, mediaBox } from '../src/js/object-tools.js';
import { albumPlaces, encodeGif, lzw, centred } from '../src/js/media-tools.js';
import { COLOR_THEMES } from '../src/js/core/color-themes.js';

const through = (entries) => decodeBlock(encodeBlock(entries));
const partText = (entries, name) => { const d = entries.find((e) => e.name === name).data; return typeof d === 'string' ? d : new TextDecoder().decode(d); };
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DwHwQZYAwAZDsH+Wk8l1wAAAAASUVORK5CYII='), (c) => c.charCodeAt(0));
const SOUND = new Uint8Array([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 9, 1, 2, 3]);

// Any action, and anything read from one, stands in for the program's own.
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

/** The menus with the actions recorded by name, and the drawing core's Image and Convert submenus as they come. */
function menusWith(calls) {
  const record = (name) => (...args) => calls.push([name, ...args]);
  const named = (prefix) => new Proxy({}, { get: (_, key) => (key === 'marks' ? [] : record(`${prefix}.${String(key)}`)) });
  const dm = new Proxy({
    image: () => ({ label: 'Image', items: [{ label: 'Crop' }, { label: 'Save…' }, 'separator', { label: 'Color' }] }),
    convert: () => ({ label: 'Convert', items: [{ label: 'To Curve' }, { label: 'To Polygon' }, { label: 'To Contour' }, { label: 'To Bitmap' }, { label: 'To Metafile' }] }),
  }, { get: (target, key) => target[key] ?? any });
  const a = new Proxy({ text: named('text'), drawing: { act: named('draw'), menus: dm }, objects: named('objects') }, { get: (target, key) => target[key] ?? any });
  return slidesMenus({ a, has: any });
}

const find = (items, path) => path.reduce((level, label) => (level?.items ?? level)?.find?.((i) => i?.label === label), items);

describe('the menus of Format, Insert and Tools', () => {
  it('have Impress\'s entries in Impress\'s places, each with aliases', () => {
    const calls = [];
    const menus = menusWith(calls);
    for (const [path, call] of [
      [['Format', 'Text', 'Half-width'], ['text.textCase', 'halfwidth']],
      [['Format', 'Text', 'Full-width'], ['text.textCase', 'fullwidth']],
      [['Format', 'Text', 'Hiragana'], ['text.textCase', 'hiragana']],
      [['Format', 'Text', 'Katakana'], ['text.textCase', 'katakana']],
      [['Format', 'Image', 'Filter', 'Aging'], ['draw.filter', 'aging']],
      [['Format', 'Image', 'Filter', 'Solarization'], ['draw.filter', 'solarize']],
      [['Format', 'Image', 'Graphic Size Check…'], ['draw.sizeCheck']],
      [['Format', 'Convert', 'To 3D'], ['objects.convert3d', 'extrude']],
      [['Format', 'Convert', 'To 3D Rotation Object'], ['objects.convert3d', 'lathe']],
      [['Format', 'Shadow'], ['objects.shadow']],
      [['Format', 'Theme…'], ['objects.theme']],
      [['Format', 'Interaction…'], ['objects.interaction']],
      [['Insert', 'Audio or Video…'], ['objects.media']],
      [['Insert', 'OLE Object', 'QR and Barcode…'], ['objects.barcode']],
      [['Insert', 'Fontwork…'], ['objects.fontwork']],
      [['Tools', 'ImageMap'], ['objects.imageMap']],
      [['Tools', 'Color Replacer'], ['objects.colorReplacer']],
      [['Tools', 'Media Player'], ['objects.mediaPlayer']],
    ]) {
      const item = find(menus, path);
      expect(item, path.join(' › ')).toBeTruthy();
      expect(item.aliases?.length, path.join(' › ')).toBeGreaterThan(0);
      calls.length = 0;
      item.run();
      expect(calls[0]).toEqual(call);
    }
    expect(find(menus, ['Format', 'Image', 'Filter']).items.map((i) => i.label)).toEqual(['Aging', 'Charcoal Sketch', 'Invert', 'Mosaic', 'Pop Art', 'Posterize', 'Relief', 'Remove Noise', 'Sharpen', 'Smooth', 'Solarization']);
    expect(find(menus, ['Format', 'Image']).items.map((i) => i?.label ?? i)).toEqual(['Crop', 'Save…', 'separator', 'Filter', 'Color', 'Graphic Size Check…']);
    expect(find(menus, ['Format', 'Convert']).items.map((i) => i.label)).toEqual(['To Curve', 'To Polygon', 'To Contour', 'To 3D', 'To 3D Rotation Object', 'To Bitmap', 'To Metafile']);
    expect(find(menus, ['Insert', 'Media']).items.map((i) => i.label)).toEqual(['Gallery', 'Photo Album', 'Animated Image…']);
  });
});

describe('Shadow, To 3D, Theme and Interaction', () => {
  it('turns the shadow on for all, then off when all have one', () => {
    const list = [{ kind: 'text' }, { kind: 'shape', shadow: true }, { kind: 'table' }];
    expect(toggleShadow(list)).toBe(true);
    expect(list.map((e) => Boolean(e.shadow))).toEqual([true, true, false]);
    toggleShadow(list);
    expect(list.map((e) => Boolean(e.shadow))).toEqual([false, false, false]);
    expect(toggleShadow([{ kind: 'table' }])).toBe(false);
  });

  it('makes a shape a solid of its own colour, and a 3D object stays one when saved and read', () => {
    const model = new SlidesModel();
    const slide = model.slides[0];
    const shape = model.addElement(slide.id, { kind: 'shape', shape: 'rectangle', x: 100, y: 100, w: 200, h: 100 });
    shape.fill = '#336699';
    expect(makeSolid(shape, 'extrude')).toBe(true);
    expect(shape).toMatchObject({ kind: 'scene3d', solid: 'extrude', color: '#336699' });
    const again = new SlidesModel(model.toJSON());
    expect(again.slides[0].elements[0]).toMatchObject({ kind: 'scene3d', solid: 'extrude' });
    expect(slideToSvg(again, again.slides[0].id)).toContain('<polygon');
    const { document } = readOdp(through(writeOdp(again.toJSON()).entries));
    // ODF keeps a 3D object as the drawing of its faces, as Draw's 3D scenes come later.
    expect(document.slides[0].elements[0].kind).toBe('group');
  });

  it('keeps a theme with the masters in OpenDocument and in PowerPoint\'s colour scheme', () => {
    const model = new SlidesModel();
    applyColorTheme(model, COLOR_THEMES.find((t) => t.name === 'Ocean'));
    expect(model.colorTheme.name).toBe('Ocean');
    expect(model.theme.accent).toBe('#13315c');
    const json = model.toJSON();
    const odp = readOdp(through(writeOdp(json).entries)).document;
    expect(odp.colorTheme).toEqual(model.colorTheme);
    const pptx = readPptx(through(writePptx(json).entries)).document;
    expect(pptx.colorTheme).toEqual(model.colorTheme);
    expect(new SlidesModel(odp).colorTheme.name).toBe('Ocean');
    // No theme chosen writes none, and PowerPoint's stand-in scheme is not read as one.
    const plain = new SlidesModel().toJSON();
    expect(readOdp(through(writeOdp(plain).entries)).document.colorTheme).toBeUndefined();
    expect(readPptx(through(writePptx(plain).entries)).document.colorTheme).toBeUndefined();
    applyColorTheme(model, COLOR_THEMES[0]);
    expect(model.colorTheme).toBeNull();
  });

  it('keeps what a click does, in OpenDocument and PowerPoint', () => {
    expect(cleanAction({ type: 'url', target: ' https://example.org \u0007' })).toEqual({ type: 'url', target: 'https://example.org' });
    expect(cleanAction({ type: 'slide' })).toBeNull();
    expect(cleanAction({ type: 'run-macro' })).toBeNull();
    const model = new SlidesModel();
    const first = model.slides[0];
    const second = model.addSlide();
    const a = model.addElement(first.id, { kind: 'shape', shape: 'rectangle', x: 10, y: 10, w: 100, h: 100 });
    const b = model.addElement(first.id, { kind: 'text', x: 200, y: 10, w: 300, h: 100, content: [{ text: 'Go' }] });
    const c = model.addElement(first.id, { kind: 'image', resource: 'resources/p.png', x: 600, y: 10, w: 100, h: 100 });
    a.action = { type: 'slide', target: second.id };
    b.action = { type: 'next' };
    c.action = { type: 'url', target: 'https://example.org/' };
    const json = new SlidesModel(model.toJSON()).toJSON();
    const pictures = new Map([['resources/p.png', PNG]]);
    for (const read of [readOdp(through(writeOdp(json, pictures).entries)).document, readPptx(through(writePptx(json, pictures).entries)).document]) {
      const [x, y, z] = read.slides[0].elements;
      expect(x.action).toEqual({ type: 'slide', target: read.slides[1].id });
      expect(y.action).toEqual({ type: 'next' });
      expect(z.action).toEqual({ type: 'url', target: 'https://example.org/' });
    }
    const odp = partText(writeOdp(json, pictures).entries, 'content.xml');
    expect(odp).toContain('presentation:action="show" xlink:href="#page2"');
    expect(odp).toContain('presentation:action="next-page"');
  });
});

describe('text boxes with an area', () => {
  const boxed = () => {
    const model = new SlidesModel();
    const box = model.addElement(model.slides[0].id, { kind: 'text', x: 100, y: 100, w: 400, h: 200, content: [{ text: 'Boxed' }] });
    box.fillLook = { type: 'gradient', color: '#ffcc00', color2: '#ff0000', angle: 30, shape: 'linear' };
    box.line = { color: '#003366', width: 3 };
    box.shadow = true;
    return new SlidesModel(model.toJSON());
  };

  it('are drawn with their area, outline and shadow', () => {
    const model = boxed();
    const box = model.slides[0].elements[0];
    const css = textBoxCss(box);
    expect(css).toContain('linear-gradient(150deg,#ffcc00,#ff0000)');
    expect(css).toContain('outline:3px solid #003366');
    expect(css).toContain('box-shadow');
    expect(elementMarkup(box, model)).toContain('background:linear-gradient');
    expect(slideToSvg(model, model.slides[0].id)).toContain('<rect x="100" y="100" width="400" height="200" fill="#ffcc00" stroke="#003366"');
    expect(slideToPrintPage(model, model.slides[0].id).primitives.some((p) => p.type === 'rect' && p.fill === '#ffcc00' && p.stroke === '#003366')).toBe(true);
    // A colour given from the sidebar is an area too; a box with none has no background.
    expect(textBoxCss({ kind: 'text', fill: '#00ff00' })).toBe('background:#00ff00');
    expect(textBoxCss({ kind: 'text' })).toBe('');
  });

  it('keep it in OpenDocument and in PowerPoint', () => {
    const json = boxed().toJSON();
    const odp = readOdp(through(writeOdp(json).entries));
    expect(odp.document.slides[0].elements).toHaveLength(1);
    expect(odp.document.slides[0].elements[0]).toMatchObject({ kind: 'text', fillLook: { type: 'gradient', color: '#ffcc00', color2: '#ff0000', angle: 30 }, line: { color: '#003366' }, shadow: true });
    expect(odp.document.slides[0].elements[0].line.width).toBeCloseTo(3, 1);
    const pptx = readPptx(through(writePptx(json).entries));
    expect(pptx.document.slides[0].elements).toHaveLength(1);
    expect(pptx.document.slides[0].elements[0]).toMatchObject({ kind: 'text', fillLook: { type: 'gradient', color: '#ffcc00', color2: '#ff0000' }, line: { color: '#003366' }, shadow: true });
    expect(pptx.document.slides[0].elements[0].line.width).toBeCloseTo(3, 1);
    // A plain text box stays without an area.
    const plain = new SlidesModel();
    plain.addElement(plain.slides[0].id, { kind: 'text', content: [{ text: 'Plain' }] });
    const back = readOdp(through(writeOdp(plain.toJSON()).entries)).document.slides[0].elements[0];
    expect(back.fillLook).toBeUndefined();
    expect(back.line).toBeUndefined();
  });
});

describe('Fontwork, QR codes, sounds and films', () => {
  it('keeps Fontwork\'s text along its shape, drawn and saved', () => {
    const model = new SlidesModel();
    model.addDrawing(model.slides[0].id, { kind: 'shape', shape: 'sinusoid', x: 100, y: 100, w: 600, h: 200, fillLook: { type: 'none' }, line: { color: '#2a6099', width: 3 }, textPath: true, pathText: 'Hello wave' });
    const shape = model.slides[0].elements[0];
    expect(elementMarkup(shape, model)).toContain('<textPath');
    expect(elementMarkup(shape, model)).toContain('Hello wave');
    const { document } = readOdp(through(writeOdp(model.toJSON()).entries));
    expect(document.slides[0].elements).toHaveLength(1);
    expect(document.slides[0].elements[0]).toMatchObject({ kind: 'shape', textPath: true, pathText: 'Hello wave' });
    expect(writePptx(model.toJSON()).losses.lines()).toContain('Text along a path, written as the shape alone');
  });

  it('keeps a sound in the file with how it plays, shown by its name and never played', () => {
    const model = new SlidesModel();
    model.addDrawing(model.slides[0].id, { kind: 'media', ...mediaBox('audio/mpeg'), x: 10, y: 10, resource: 'resources/picture-0011223344aa.mp3', name: 'tune.mp3', media: { mime: 'audio/mpeg', name: 'tune.mp3', loop: true, volume: -6, resource: 'data:audio/mpeg;base64,AAAA' } });
    const media = model.slides[0].elements[0];
    expect(media).toMatchObject({ kind: 'media', w: 300, h: 60, resource: 'resources/picture-0011223344aa.mp3' });
    // The sound's bytes are a resource of the presentation, never inline in its text.
    expect(media.media.resource).toBeUndefined();
    expect(model.usedResources()).toContain('resources/picture-0011223344aa.mp3');
    expect(elementMarkup(media, model)).toContain('tune.mp3');
    expect(elementMarkup(media, model)).not.toMatch(/<audio|<video/);
    expect(Object.fromEntries(mediaDetails(media, SOUND))).toMatchObject({ Kind: 'Sound', Name: 'tune.mp3', Repeat: 'Yes', Volume: '-6 dB' });
    const files = new Map([['resources/picture-0011223344aa.mp3', SOUND]]);
    const { entries, losses } = writeOdp(model.toJSON(), files);
    expect(losses.empty).toBe(true);
    const part = entries.find((e) => e.name.startsWith('Media/'));
    expect(part.name).toBe('Media/media1.mp3');
    expect(partText(entries, 'META-INF/manifest.xml')).toContain('manifest:full-path="Media/media1.mp3" manifest:media-type="audio/mpeg"');
    const content = partText(entries, 'content.xml');
    expect(content).toContain('<draw:plugin xlink:href="Media/media1.mp3"');
    expect(content).toContain('draw:name="Loop" draw:value="true"');
    const read = readOdp(through(entries));
    const back = read.document.slides[0].elements[0];
    expect(back).toMatchObject({ kind: 'media', media: { mime: 'audio/mpeg', loop: true, volume: -6 } });
    expect(read.images.get(back.resource)).toEqual(SOUND);
    expect(new SlidesModel(read.document).slides[0].elements[0].kind).toBe('media');
    expect(writePptx(model.toJSON(), files).losses.lines()).toContain('Sounds and films, which Slides keeps only in OpenDocument files');
  });

  it('keeps a linked film as a link it never follows', () => {
    const model = new SlidesModel();
    model.addDrawing(model.slides[0].id, { kind: 'media', x: 0, y: 0, w: 640, h: 360, media: { link: '../film.webm', name: 'film.webm' } });
    expect(partText(writeOdp(model.toJSON()).entries, 'content.xml')).toContain('xlink:href="../film.webm"');
    const back = readOdp(through(writeOdp(model.toJSON()).entries)).document.slides[0].elements[0];
    expect(back.media).toMatchObject({ link: '../film.webm', mime: 'video/webm' });
  });
});

describe('ImageMap and Color Replacer', () => {
  it('keeps a picture\'s areas in OpenDocument', () => {
    const model = new SlidesModel();
    const picture = model.addElement(model.slides[0].id, { kind: 'image', resource: 'resources/p.png', x: 0, y: 0, w: 200, h: 100 });
    picture.imageMap = [{ shape: 'rect', x: 10, y: 10, w: 50, h: 40, href: 'https://example.org/', title: 'There' }];
    const json = new SlidesModel(model.toJSON()).toJSON();
    expect(json.slides[0].elements[0].imageMap).toHaveLength(1);
    const { document } = readOdp(through(writeOdp(json, new Map([['resources/p.png', PNG]])).entries));
    expect(document.slides[0].elements[0].imageMap[0]).toMatchObject({ shape: 'rect', href: 'https://example.org/', title: 'There' });
  });

  it('replaces colours within their tolerance, and transparency when asked', () => {
    const pixels = { width: 3, height: 1, data: new Uint8ClampedArray([250, 250, 250, 255, 10, 20, 30, 255, 0, 0, 0, 0]) };
    const made = replaceColours(pixels, [{ from: '#ffffff', to: '#ff0000', tolerance: 5 }], '#00ff00');
    expect([...made.data]).toEqual([255, 0, 0, 255, 10, 20, 30, 255, 0, 255, 0, 255]);
    expect(made.changed).toBe(2);
    expect(replaceColours(pixels, [{ from: '#ffffff', to: '#ff0000', tolerance: 0 }]).changed).toBe(0);
  });
});

/** GIF's LZW read back, to check what the encoder wrote. */
function unlzw(bytes, minSize, count) {
  const clear = 1 << minSize;
  let size = minSize + 1;
  let table = [];
  const reset = () => { table = Array.from({ length: clear + 2 }, (_, i) => [i]); size = minSize + 1; };
  reset();
  const out = [];
  let bit = 0;
  let prev = null;
  const read = () => { let v = 0; for (let i = 0; i < size; i += 1, bit += 1) v |= ((bytes[bit >> 3] >> (bit & 7)) & 1) << i; return v; };
  while (out.length < count) {
    const code = read();
    if (code === clear) { reset(); prev = null; continue; }
    if (code === clear + 1) break;
    const entry = code < table.length ? table[code] : [...table[prev], table[prev][0]];
    out.push(...entry);
    if (prev !== null) table.push([...table[prev], entry[0]]);
    if (table.length === 1 << size && size < 12) size += 1;
    prev = code;
  }
  return out;
}

describe('Photo Album and Animated Image', () => {
  it('lays out one, two or four pictures a slide, with captions under them', () => {
    const one = albumPlaces([{ w: 400, h: 300 }, { w: 300, h: 400 }], { perSlide: 1, canvas: { w: 1920, h: 1080 } });
    expect(one.map((p) => p.slide)).toEqual([0, 1]);
    expect(one[0].h).toBeLessThanOrEqual(1080);
    expect(one[0].w / one[0].h).toBeCloseTo(4 / 3, 1);
    const four = albumPlaces(Array(5).fill({ w: 4, h: 3 }), { perSlide: 4, captions: true, canvas: { w: 1920, h: 1080 } });
    expect(four.map((p) => p.slide)).toEqual([0, 0, 0, 0, 1]);
    expect(four[1].x).toBeGreaterThan(four[0].x);
    expect(four[2].y).toBeGreaterThan(four[0].y);
    expect(four[0].caption.y).toBeGreaterThan(four[0].y + four[0].h - 1);
    const stretched = albumPlaces([{ w: 4, h: 3 }], { keepRatio: false, canvas: { w: 1000, h: 1000 } })[0];
    expect(stretched.w).toBe(stretched.h);
  });

  it('writes an animated GIF that loops, its frames read back as drawn', () => {
    const frame = (r, g, b) => ({ width: 4, height: 2, data: new Uint8ClampedArray(Array.from({ length: 8 }, (_, i) => (i === 7 ? [0, 0, 0, 0] : [r, g, b, 255])).flat()) });
    const gif = encodeGif([frame(255, 0, 0), frame(0, 0, 255)], { delays: [0.25, 0.25], loop: 0 });
    expect(new TextDecoder().decode(gif.slice(0, 6))).toBe('GIF89a');
    expect(gif[gif.length - 1]).toBe(0x3B);
    expect(new TextDecoder().decode(gif.slice(13 + 768 + 3, 13 + 768 + 14))).toBe('NETSCAPE2.0');
    const images = [];
    for (let i = 0; i < gif.length; i += 1) if (gif[i] === 0x21 && gif[i + 1] === 0xF9) images.push(i);
    expect(images).toHaveLength(2);
    // The first frame's pixels: seven red and one transparent.
    const start = images[0] + 8 + 10;
    const data = [];
    for (let at = start + 1; gif[at]; at += gif[at] + 1) data.push(...gif.slice(at + 1, at + 1 + gif[at]));
    const indices = unlzw(data, 8, 8);
    expect(indices.slice(0, 7).every((v) => v === 5 * 42)).toBe(true);
    expect(indices[7]).toBe(255);
    expect(gif[images[0] + 4]).toBe(25);
    expect(() => encodeGif([frame(0, 0, 0), { width: 1, height: 1, data: new Uint8ClampedArray(4) }])).toThrow();
  });

  it('packs long runs past the table\'s limit and back', () => {
    const indices = Array.from({ length: 20000 }, (_, i) => (i * 7919) % 251);
    expect(unlzw(lzw(indices, 8), 8, indices.length)).toEqual(indices);
  });

  it('centres a picture on a frame of another size', () => {
    const made = centred({ width: 2, height: 2, data: new Uint8ClampedArray(16).fill(255) }, 4, 2);
    expect(made.data[3]).toBe(0);
    expect(made.data[(0 * 4 + 1) * 4 + 3]).toBe(255);
  });
});
