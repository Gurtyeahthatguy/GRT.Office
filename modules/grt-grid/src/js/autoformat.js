/**
 * Format › AutoFormat Styles: a look for each part of a table, header, first column, banded body, last column and totals.
 * The parts are those of Calc's AutoFormat: four rows (first, odd, even, last) by four columns.
 */

const line = (color, width = 1) => ({ style: 'solid', width, color });
const box = (color, width = 1) => ({ top: line(color, width), right: line(color, width), bottom: line(color, width), left: line(color, width) });

/** A format from its colours: header fill and ink, the two bands, the totals' fill, the grid. */
function banded(name, { head, headInk = '#ffffff', odd, even, total, totalInk = '#000000', grid, font = null, number = '#,##0.00' }) {
  return {
    name,
    look(row, col) {
      const out = { borders: box(grid) };
      if (font) out.font = font;
      if (row === 'first') return { ...out, bg: head, color: headInk, bold: true, align: col === 'first' ? 'left' : 'center' };
      if (row === 'last') return { ...out, bg: total, color: totalInk, bold: true, ...(col === 'first' ? {} : { format: number }) };
      const bg = row === 'odd' ? odd : even;
      if (col === 'first') return { ...out, bg, bold: true };
      return { ...out, ...(bg ? { bg } : {}), format: number };
    },
  };
}

export const AUTOFORMATS = [
  banded('Default', { head: '#000080', odd: '#ffffff', even: '#e6e6ff', total: '#ccccff', grid: '#000000' }),
  banded('Financial', { head: '#1e3a5f', odd: '#ffffff', even: '#eef3f8', total: '#d5e1ee', grid: '#9db3cc', number: '#,##0.00;[RED]-#,##0.00' }),
  banded('Box List Blue', { head: '#2a6099', odd: '#dee6ef', even: '#c9d7e8', total: '#2a6099', totalInk: '#ffffff', grid: '#ffffff' }),
  banded('Box List Green', { head: '#3b7a2a', odd: '#e2efda', even: '#cfe5c1', total: '#3b7a2a', totalInk: '#ffffff', grid: '#ffffff' }),
  banded('Box List Red', { head: '#a33e03', odd: '#fbe2d5', even: '#f6cbb3', total: '#a33e03', totalInk: '#ffffff', grid: '#ffffff' }),
  banded('Box List Yellow', { head: '#c99c00', headInk: '#000000', odd: '#fff5ce', even: '#ffeb99', total: '#c99c00', grid: '#ffffff' }),
  banded('Elegant', { head: '#333333', odd: '#ffffff', even: '#f2f2f2', total: '#d9d9d9', grid: '#bfbfbf', font: 'Liberation Serif' }),
  banded('Simple', { head: '#ffffff', headInk: '#000000', odd: '', even: '', total: '#ffffff', grid: '#808080' }),
];

/** Which of the four rows or columns a line of an area is. */
export function partOf(index, first, last) {
  if (index === first) return 'first';
  if (index === last) return 'last';
  return (index - first) % 2 === 1 ? 'odd' : 'even';
}

/** What of a format's look is kept, by the dialog's choices. */
export function keptLook(look, options) {
  const out = { ...look };
  if (options.number === false) delete out.format;
  if (options.font === false) for (const f of ['font', 'bold', 'color']) delete out[f];
  if (options.alignment === false) delete out.align;
  if (options.borders === false) delete out.borders;
  if (options.pattern === false) delete out.bg;
  return out;
}
