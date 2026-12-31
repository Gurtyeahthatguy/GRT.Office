/** Code 128 barcodes, as LibreOffice's QR and Barcode dialog makes them: set B for text, set C for runs of digits. */

const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];
export const CODE128_PATTERNS = PATTERNS;
const START_B = 104;
const START_C = 105;
const CODE_B = 100;
const CODE_C = 99;
const STOP = 106;

/** The symbol values for some text, switching to set C where four or more digits follow. */
export function code128Values(text) {
  const chars = [...String(text)];
  for (const c of chars) if (c.charCodeAt(0) < 32 || c.charCodeAt(0) > 126) throw new Error('A Code 128 barcode holds only printable ASCII');
  if (!chars.length) throw new Error('A barcode needs some text');
  const digitsAt = (i) => { let n = 0; while (i + n < chars.length && /\d/.test(chars[i + n])) n += 1; return n; };
  const values = [];
  let set = digitsAt(0) >= 4 && digitsAt(0) === chars.length ? 'C' : digitsAt(0) >= 4 ? 'C' : 'B';
  values.push(set === 'C' ? START_C : START_B);
  for (let i = 0; i < chars.length;) {
    const run = digitsAt(i);
    if (set === 'B' && run >= 4 && (run % 2 === 0 || run >= 5)) { values.push(CODE_C); set = 'C'; }
    if (set === 'C') {
      if (digitsAt(i) >= 2) { values.push(Number(chars[i] + chars[i + 1])); i += 2; continue; }
      values.push(CODE_B);
      set = 'B';
    }
    values.push(chars[i].charCodeAt(0) - 32);
    i += 1;
  }
  const check = values.reduce((sum, v, i) => sum + v * Math.max(1, i), 0) % 103;
  return [...values, check, STOP];
}

/** A Code 128 barcode as an SVG drawing, ten modules of quiet zone each side and the text below. */
export function code128Svg(text, { height = 50, border = 10, dark = '#000000', light = '#ffffff', label = true } = {}) {
  const widths = code128Values(text).map((v) => PATTERNS[v]).join('').split('').map(Number);
  const total = widths.reduce((a, b) => a + b, 0) + border * 2;
  let x = border;
  const bars = [];
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push(`M${x},0h${w}v${height}h-${w}z`);
    x += w;
  });
  const escape = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const tall = height + (label ? 14 : 0);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${tall}" width="${total * 2}" height="${tall * 2}" shape-rendering="crispEdges"><rect width="${total}" height="${tall}" fill="${light}"/><path d="${bars.join('')}" fill="${dark}"/>${label ? `<text x="${total / 2}" y="${height + 11}" font-family="monospace" font-size="10" text-anchor="middle" fill="${dark}">${escape(text)}</text>` : ''}</svg>`;
}
