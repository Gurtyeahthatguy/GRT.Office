/** What the one-table formats share: DIF, SYLK, dBASE and the data formats read into a single sheet. */

export const ROWS = 1048576;
export const COLS = 16384;
export const MAX_CELLS = 2_000_000;
export const ERRORS = new Set(['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A']);

// The upper halves of the DOS code pages the browser does not decode.
const DOS = {
  ibm437: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0',
  ibm850: 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0',
};

/** Bytes in one code page; UTF-8, the browser's own and the two DOS ones above are known. */
export function decodeWith(bytes, label) {
  const high = DOS[label];
  if (high) return Array.from(bytes, (b) => (b < 128 ? String.fromCharCode(b) : high[b - 128])).join('');
  try { return new TextDecoder(label).decode(bytes); } catch { return new TextDecoder('windows-1252').decode(bytes); }
}

/** Text bytes as UTF-8 when they are, otherwise in the code page given, Windows-1252 unless told. */
export function decodeLegacy(bytes, label = 'windows-1252') {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return decodeWith(bytes, label);
  }
}

const reverse = new Map();

/** Text in a one-byte code page, a character it has no place for written as `?` and counted. */
export function encodeWith(text, label) {
  if (!reverse.has(label)) {
    const upper = decodeWith(Uint8Array.from({ length: 128 }, (_, i) => 128 + i), label);
    reverse.set(label, new Map([...upper].map((ch, i) => [ch, 128 + i])));
  }
  const table = reverse.get(label);
  const out = [];
  let missing = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0);
    if (code < 128) out.push(code);
    else if (table.has(ch)) out.push(table.get(ch));
    else { out.push(63); missing += 1; }
  }
  return { bytes: Uint8Array.from(out), missing };
}

/** Text as Windows-1252 bytes. */
export const encodeAnsi = (text) => encodeWith(text, 'windows-1252');

/** Whether a number format shows a date or a time. */
export const isDateFormat = (format) => !!format && /[ymdhs]/i.test(format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')) && !/[#0?]/.test(format.replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''));

const EPOCH = Date.UTC(1899, 11, 30);

/** A day as Calc counts it, from 30 December 1899. */
export const serialOf = (year, month, day) => (Date.UTC(year, month - 1, day) - EPOCH) / 86400000;

/** The year, month and day of a serial. */
export function dateOf(serial) {
  const d = new Date(EPOCH + Math.floor(serial) * 86400000);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
}

/** The first sheet of a Grid document as a block of cells, with the number format of each. */
export function firstSheet(document, losses, format) {
  const sheets = document.sheets ?? [];
  if (sheets.length > 1) losses.add(`Sheets after the first, which a ${format} file cannot hold`, sheets.length - 1);
  const sheet = sheets[0] ?? { cells: {} };
  const styles = document.styles ?? {};
  const formatOf = (cell) => {
    let name = cell?.s;
    for (let depth = 0; name && depth < 8; depth += 1) {
      if (styles[name]?.format) return styles[name].format;
      name = styles[name]?.parent;
    }
    return null;
  };
  let rows = 0;
  let cols = 0;
  for (const key of Object.keys(sheet.cells ?? {})) {
    const [r, c] = key.split(',').map(Number);
    rows = Math.max(rows, r + 1);
    cols = Math.max(cols, c + 1);
  }
  if ((document.charts ?? []).length || (document.drawings ?? []).length) losses.add(`Charts and drawings, which a ${format} file does not keep`);
  return { sheet, rows, cols, at: (r, c) => sheet.cells?.[`${r},${c}`] ?? null, formatOf };
}

/** A Grid document of one sheet. */
export function oneSheet(name, cells, styles = {}, extra = {}) {
  return { version: 1, type: 'grid', sheets: [{ name, cells, cols: {}, rows: {}, ...extra }], styles, charts: [] };
}
