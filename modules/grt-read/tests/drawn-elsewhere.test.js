// @vitest-environment jsdom

/** Pages drawn to print, to compare or to be made pictures: with every font the viewer has, and let go once drawn. */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const asked = [];
const cleaned = [];
vi.mock('../src/vendor/pdf.mjs', () => ({
  getDocument: (options) => {
    asked.push(options);
    const page = (n) => ({
      view: [0, 0, 100, 100], rotate: 0,
      getViewport: ({ scale }) => ({ width: 100 * scale, height: 100 * scale }),
      render: () => ({ promise: Promise.resolve() }),
      getTextContent: async () => ({ items: [{ str: 'Hel' }, { str: 'lo', hasEOL: true }, { str: 'there' }] }),
      cleanup: () => { cleaned.push(n); },
    });
    const task = { destroy: async () => {} };
    task.promise = Promise.resolve({ numPages: 2, getPage: async (n) => page(n), loadingTask: task });
    return task;
  },
}));
const { pageRenderer, pagePictures } = await import('../src/js/printing.js');
const { comparePdfs } = await import('../src/js/compare.js');

const canvases = [];
beforeEach(() => {
  asked.length = 0;
  cleaned.length = 0;
  canvases.length = 0;
  HTMLCanvasElement.prototype.getContext = function getContext() {
    canvases.push(this);
    return { fillRect() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) };
  };
  HTMLCanvasElement.prototype.toBlob = function toBlob(done) { done({ arrayBuffer: async () => new ArrayBuffer(4) }); };
  URL.createObjectURL = () => 'blob:x';
  URL.revokeObjectURL = () => {};
});

const whole = () => {
  for (const options of asked) {
    expect(options.cMapUrl).toMatch(/cmaps\/$/);
    expect(options.cMapPacked).toBe(true);
    expect(options.standardFontDataUrl).toMatch(/standard_fonts\/$/);
  }
};

describe('a page drawn outside the window', () => {
  it('to print', async () => {
    const renderer = await pageRenderer(new Uint8Array(4));
    await renderer.image(0);
    await renderer.image(1);
    whole();
    expect(cleaned).toEqual([1, 2]);
    expect(canvases.every((c) => c.width === 0)).toBe(true);
  });

  it('to be made a picture', async () => {
    await pagePictures(new Uint8Array(4));
    whole();
    expect(cleaned).toEqual([1, 2]);
  });

  it('to compare, its words joined as they are written', async () => {
    const { pages } = await comparePdfs(new Uint8Array(4), new Uint8Array(4));
    whole();
    expect(pages[0].words.map((w) => w.word)).toEqual(['Hello', 'there']);
    expect(cleaned).toHaveLength(4);
    expect(canvases.every((c) => c.width === 0)).toBe(true);
  });
});
