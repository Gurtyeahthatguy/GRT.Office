// @vitest-environment jsdom

/** The slide in view saved as a picture: vector pictures kept as shapes, and the formats Export offers. */

import { describe, it, expect } from 'vitest';
import { SlidesModel } from '../src/js/model.js';
import { slideToPrintPage } from '../src/js/export.js';
import { exportPicture, PICTURE_EXPORTS } from '../src/js/core/images/picture-export.js';
import { metafileKind, readMetafile } from '../src/js/core/images/metafile-read.js';

const svgUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
const picture = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="50" viewBox="0 0 100 50"><rect width="100" height="50" fill="#3366cc"/><text x="10" y="30" font-size="12">Inside</text></svg>';

function deck() {
  const model = new SlidesModel();
  const [slide] = model.slides;
  model.addElement(slide.id, { kind: 'image', resource: 'resources/pic.svg', x: 100, y: 100, w: 400, h: 400 });
  model.addElement(slide.id, { kind: 'text', x: 600, y: 100, w: 600, h: 100, content: [{ text: 'Title here' }] });
  return { model, slide };
}

describe('a slide as a picture', () => {
  it('draws a vector picture as shapes, kept in proportion inside its box', () => {
    const { model, slide } = deck();
    const { primitives } = slideToPrintPage(model, slide.id, new Map([['resources/pic.svg', new Uint8Array([1])]]), new Map([['resources/pic.svg', svgUrl(picture)]]));
    expect(primitives.some((p) => p.type === 'image')).toBe(false);
    expect(primitives.some((p) => p.type === 'text' && p.text.includes('Inside'))).toBe(true);
    const numbers = primitives.filter((p) => p.fill === '#3366cc').flatMap((p) => (p.type === 'rect' ? [p.y, p.y + p.h] : [...String(p.d).matchAll(/-?[\d.]+[ ,]+(-?[\d.]+)/g)].map((m) => Number(m[1]))));
    // 100 by 50 in a box of 400 by 400 is 200 high, in the middle.
    expect(Math.min(...numbers)).toBeCloseTo(200, 0);
    expect(Math.max(...numbers)).toBeCloseTo(400, 0);
  });

  it('leaves a vector picture an empty frame when what the window shows is not given, as the redacted copy does', () => {
    const { model, slide } = deck();
    const { primitives } = slideToPrintPage(model, slide.id, new Map([['resources/pic.svg', new TextEncoder().encode(picture)]]));
    expect(primitives.some((p) => p.type === 'text' && p.text.includes('Inside'))).toBe(false);
  });

  it('writes EMF, WMF and EPS of the slide with its words', async () => {
    const { model, slide } = deck();
    const page = () => slideToPrintPage(model, slide.id, new Map(), new Map([['resources/pic.svg', svgUrl(picture)]]));
    for (const kind of ['emf', 'wmf']) {
      const { bytes } = await exportPicture(kind, { page });
      expect(metafileKind(bytes)).toBe(kind);
      const { svg } = await readMetafile(bytes);
      expect(svg).toContain('Title here');
      expect(svg).toContain('Inside');
    }
    const eps = new TextDecoder('latin1').decode((await exportPicture('eps', { page })).bytes);
    expect(eps).toMatch(/^%!PS-Adobe-/);
    for (const ext of ['png', 'jpg', 'gif', 'bmp', 'tiff', 'webp', 'emf', 'wmf', 'eps']) expect(PICTURE_EXPORTS[ext]).toBeTruthy();
  });
});
