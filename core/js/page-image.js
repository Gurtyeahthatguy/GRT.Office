/** A page as a picture: drawn by the webview at the size asked, pictured a window's worth at a time, and saved as PNG, JPEG or WebP. */

import { usePrintStyles, picturesReady } from './print.js';
import { encodePixels } from './draw/image-filters.js';
import { encodeWebp } from './draw/webp.js';

const invoke = (...args) => window.__TAURI__.core.invoke(...args);
const frame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/** The resolutions offered, in dots per inch; the screen's is 96. */
export const IMAGE_DPI = [96, 150, 200, 300];
export const IMAGE_FORMATS = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP' };

/**
 * The pixels of a page, drawn at a resolution.
 * @param {HTMLElement} page a printed page, as the print preview has it
 * @param {number} dpi
 * @returns {Promise<{width: number, height: number, data: Uint8ClampedArray}>}
 */
export async function pagePixels(page, dpi = 96) {
  usePrintStyles();
  const ratio = window.devicePixelRatio || 1;
  // CSS zoom lays the page out again at the size asked, so its text is drawn sharp rather than stretched.
  const zoom = dpi / 96 / ratio;
  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; inset: 0; z-index: 2147483647; background: #fff; overflow: hidden; pointer-events: none;';
  const holder = document.createElement('div');
  holder.style.cssText = 'position: absolute; left: 0; top: 0;';
  const zoomed = document.createElement('div');
  page.style.boxShadow = 'none';
  zoomed.append(page);
  holder.append(zoomed);
  host.append(holder);
  document.body.append(host);
  try {
    await picturesReady(host);
    await frame();
    // The page's own size, measured before the zoom, gives the picture's.
    const natural = page.getBoundingClientRect();
    zoomed.style.zoom = String(zoom);
    await frame();
    const box = { width: natural.width * zoom, height: natural.height * zoom };
    const width = Math.ceil(box.width * ratio);
    const height = Math.ceil(box.height * ratio);
    if (width * height > 120_000_000) throw new Error('The page is too large to make a picture of at this resolution');
    const out = new Uint8ClampedArray(width * height * 4);
    const viewW = Math.max(1, Math.floor(window.innerWidth));
    const viewH = Math.max(1, Math.floor(window.innerHeight));
    // The window shows a piece of the page at a time; the pieces are pictured and laid side by side.
    for (let top = 0; top < box.height; top += viewH) {
      for (let left = 0; left < box.width; left += viewW) {
        holder.style.left = `${-left}px`;
        holder.style.top = `${-top}px`;
        await frame();
        const w = Math.min(viewW, box.width - left);
        const h = Math.min(viewH, box.height - top);
        const tile = new Uint8Array(await invoke('snapshot_view', { x: 0, y: 0, width: w, height: h }));
        const view = new DataView(tile.buffer, tile.byteOffset, tile.byteLength);
        const tw = view.getUint32(0, true);
        const th = view.getUint32(4, true);
        const ox = Math.round(left * ratio);
        const oy = Math.round(top * ratio);
        for (let row = 0; row < th && oy + row < height; row += 1) {
          const span = Math.min(tw, width - ox) * 4;
          if (span <= 0) break;
          out.set(tile.subarray(8 + row * tw * 4, 8 + row * tw * 4 + span), ((oy + row) * width + ox) * 4);
        }
      }
    }
    return { width, height, data: out };
  } finally {
    host.remove();
    page.style.boxShadow = '';
  }
}

/**
 * Pixels as the bytes of a picture file.
 * @param {{width: number, height: number, data: Uint8ClampedArray}} pixels
 * @param {'png'|'jpeg'|'webp'} format
 * @param {number} quality JPEG's, from 0 to 1
 */
export async function encodePicture(pixels, format, quality = 0.9) {
  if (format === 'webp') return encodeWebp(pixels);
  return (await encodePixels(pixels, { format: format === 'jpeg' ? 'jpeg' : 'png', quality })).bytes;
}
