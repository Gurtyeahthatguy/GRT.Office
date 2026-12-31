/** Insert › Media: Photo Album's slides of pictures, and Animated Image's pictures made into one animated GIF. */

/** Photo Album's layouts, as Impress names them. */
export const ALBUM_LAYOUTS = { 1: '1 Image', 2: '2 Images', 4: '4 Images' };

/**
 * Where each picture of an album goes on its slide: one, two side by side or four in a grid, a caption under each when asked.
 * @param {{w: number, h: number}[]} sizes the pictures' own sizes
 * @returns {{slide: number, x: number, y: number, w: number, h: number, caption: ?{x: number, y: number, w: number, h: number}}[]}
 */
export function albumPlaces(sizes, { perSlide = 1, captions = false, keepRatio = true, canvas = { w: 1920, h: 1080 } } = {}) {
  const per = [1, 2, 4].includes(perSlide) ? perSlide : 1;
  const [cols, rows] = { 1: [1, 1], 2: [2, 1], 4: [2, 2] }[per];
  const margin = Math.round(canvas.w * 0.04);
  const gap = Math.round(canvas.w * 0.02);
  const captionH = captions ? Math.round(canvas.h * 0.06) : 0;
  const cellW = (canvas.w - margin * 2 - gap * (cols - 1)) / cols;
  const cellH = (canvas.h - margin * 2 - gap * (rows - 1)) / rows;
  return sizes.map((size, i) => {
    const slot = i % per;
    const col = slot % cols;
    const row = Math.floor(slot / cols);
    const boxW = cellW;
    const boxH = cellH - captionH;
    let w = boxW;
    let h = boxH;
    if (keepRatio && size?.w > 0 && size?.h > 0) {
      const scale = Math.min(boxW / size.w, boxH / size.h);
      w = size.w * scale;
      h = size.h * scale;
    }
    const x = margin + col * (cellW + gap) + (boxW - w) / 2;
    const y = margin + row * (cellH + gap) + (boxH - h) / 2;
    const r = (v) => Math.round(v);
    return {
      slide: Math.floor(i / per), x: r(x), y: r(y), w: r(w), h: r(h),
      caption: captions ? { x: r(margin + col * (cellW + gap)), y: r(y + h + 4), w: r(cellW), h: r(captionH - 4) } : null,
    };
  });
}

// Animated Image: GIF, which every program shows moving.

const LIMIT_PIXELS = 40_000_000;
const TRANSPARENT = 255;

/** A colour's place in a fixed palette of six reds, seven greens and six blues, which needs no search and gives the same bytes every time. */
const paletteIndex = (r, g, b) => Math.round((r / 255) * 5) * 42 + Math.round((g / 255) * 6) * 6 + Math.round((b / 255) * 5);

function palette() {
  const out = new Uint8Array(256 * 3);
  for (let r = 0; r < 6; r += 1) {
    for (let g = 0; g < 7; g += 1) {
      for (let b = 0; b < 6; b += 1) {
        const i = (r * 42 + g * 6 + b) * 3;
        out[i] = Math.round((r * 255) / 5);
        out[i + 1] = Math.round((g * 255) / 6);
        out[i + 2] = Math.round((b * 255) / 5);
      }
    }
  }
  return out;
}

/** GIF's variable-length LZW, codes packed from the lowest bit. */
export function lzw(indices, minSize = 8) {
  const clear = 1 << minSize;
  const end = clear + 1;
  let size = minSize + 1;
  let next = end + 1;
  let dict = new Map();
  const out = [];
  let acc = 0;
  let bits = 0;
  const emit = (code) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) { out.push(acc & 255); acc >>>= 8; bits -= 8; }
  };
  emit(clear);
  if (!indices.length) { emit(end); if (bits) out.push(acc & 255); return out; }
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i += 1) {
    const k = indices[i];
    const key = prefix * 256 + k;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    emit(prefix);
    if (next === 4096) {
      emit(clear);
      dict = new Map();
      size = minSize + 1;
      next = end + 1;
    } else {
      if (next >= 1 << size) size += 1;
      dict.set(key, next);
      next += 1;
    }
    prefix = k;
  }
  emit(prefix);
  emit(end);
  if (bits) out.push(acc & 255);
  return out;
}

/**
 * Frames of the same size as one looping GIF.
 * @param {{width: number, height: number, data: Uint8ClampedArray}[]} frames
 * @param {{delays?: number[], loop?: number}} options delays in seconds; a loop of 0 repeats for ever
 */
export function encodeGif(frames, { delays = [], loop = 0 } = {}) {
  if (!frames.length) throw new Error('An animation needs at least one picture');
  const { width, height } = frames[0];
  if (width < 1 || height < 1 || width > 4000 || height > 4000 || width * height * frames.length > LIMIT_PIXELS) throw new Error('The animation is too large');
  const out = [];
  const push = (...values) => { for (const v of values) out.push(v); };
  const word = (v) => push(v & 255, (v >> 8) & 255);
  push(...[...'GIF89a'].map((c) => c.charCodeAt(0)));
  word(width); word(height);
  push(0xF7, TRANSPARENT, 0);
  for (const v of palette()) out.push(v);
  push(0x21, 0xFF, 0x0B, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1);
  word(Math.max(0, Math.min(65535, Math.round(loop))));
  push(0);
  frames.forEach((frame, n) => {
    if (frame.width !== width || frame.height !== height) throw new Error('Every picture of an animation has the same size');
    const delay = Math.max(2, Math.min(65535, Math.round((delays[n] ?? delays[0] ?? 0.5) * 100)));
    // Each picture replaces the one before, the background showing where it is transparent.
    push(0x21, 0xF9, 4, (2 << 2) | 1);
    word(delay);
    push(TRANSPARENT, 0);
    push(0x2C);
    word(0); word(0); word(width); word(height);
    push(0);
    const indices = new Uint8Array(width * height);
    const d = frame.data;
    for (let i = 0, p = 0; p < indices.length; i += 4, p += 1) indices[p] = d[i + 3] < 128 ? TRANSPARENT : paletteIndex(d[i], d[i + 1], d[i + 2]);
    push(8);
    const data = lzw(indices, 8);
    for (let i = 0; i < data.length; i += 255) {
      const piece = data.slice(i, i + 255);
      out.push(piece.length);
      for (const v of piece) out.push(v);
    }
    push(0);
  });
  push(0x3B);
  return Uint8Array.from(out);
}

/** A picture drawn centred on a transparent frame of another size, scaled down to fit. */
export function centred(pixels, width, height) {
  const scale = Math.min(1, width / pixels.width, height / pixels.height);
  const w = Math.max(1, Math.round(pixels.width * scale));
  const h = Math.max(1, Math.round(pixels.height * scale));
  const left = Math.floor((width - w) / 2);
  const top = Math.floor((height - h) / 2);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(pixels.height - 1, Math.floor(y / scale));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(pixels.width - 1, Math.floor(x / scale));
      const from = (sy * pixels.width + sx) * 4;
      const to = ((top + y) * width + left + x) * 4;
      data[to] = pixels.data[from];
      data[to + 1] = pixels.data[from + 1];
      data[to + 2] = pixels.data[from + 2];
      data[to + 3] = pixels.data[from + 3];
    }
  }
  return { width, height, data };
}
