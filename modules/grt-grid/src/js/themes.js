/**
 * Format › Theme: the document's twelve colours, kept as LibreOffice keeps them; charts take their accents.
 * Format › Spreadsheet Theme: sets of the built-in cell styles, fonts and colours together.
 */

import { THEME_SLOTS, COLOR_THEMES, cleanTheme, themeAccents } from './core/color-themes.js';

export { THEME_SLOTS, COLOR_THEMES, cleanTheme, themeAccents };

/** Black or white, whichever reads better on a colour. */
function ink(bg) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? '#000000' : '#ffffff';
}

/** The built-in styles a colour theme recolours: the three accents, the headings' ink and Heading's fill. */
export function themedStyles(styles, theme) {
  const c = theme.colors;
  const out = structuredClone(styles);
  const paint = (id, look) => { if (out[id]) out[id] = { ...out[id], ...look }; };
  paint('accent1', { bg: c.accent1, color: ink(c.accent1) });
  paint('accent2', { bg: c.accent2, color: ink(c.accent2) });
  paint('accent3', { bg: c.accent3, color: ink(c.accent3) });
  paint('header', { bg: c.light2 === '#ffffff' ? '#eeeeee' : c.light2, color: c.dark2 });
  paint('heading1', { color: c.dark2 });
  paint('heading2', { color: c.dark2 });
  return out;
}

/** Format › Spreadsheet Theme: each set gives the built-in styles a font and their colours. */
export const SHEET_THEMES = [
  { name: 'Default', font: null, header: '#eeeeee', headerInk: '#000000', accent: ['#000000', '#808080', '#dddddd'] },
  { name: 'Pastel', font: 'Liberation Sans', header: '#dde8cb', headerInk: '#3a5a1a', accent: ['#7fb3d5', '#f5b7b1', '#d7bde2'] },
  { name: 'Blue', font: 'Liberation Sans', header: '#cfe2f3', headerInk: '#0b3d6b', accent: ['#0b5394', '#3d85c6', '#9fc5e8'] },
  { name: 'Green', font: 'Liberation Sans', header: '#d9ead3', headerInk: '#274e13', accent: ['#38761d', '#6aa84f', '#b6d7a8'] },
  { name: 'Red', font: 'Liberation Sans', header: '#f4cccc', headerInk: '#660000', accent: ['#990000', '#cc4125', '#ea9999'] },
  { name: 'Grey', font: 'Liberation Sans', header: '#d9d9d9', headerInk: '#262626', accent: ['#262626', '#595959', '#bfbfbf'] },
  { name: 'Serif', font: 'Liberation Serif', header: '#f3ead8', headerInk: '#4a3b20', accent: ['#4a3b20', '#8c6d3a', '#e2d3b4'] },
];

/** The built-in styles as a spreadsheet theme sets them. */
export function sheetThemeStyles(styles, theme) {
  const out = structuredClone(styles);
  const font = theme.font ? { font: theme.font } : {};
  const paint = (id, look) => {
    if (!out[id]) return;
    const next = { ...out[id], ...look };
    if (!theme.font) delete next.font;
    out[id] = next;
  };
  for (const id of Object.keys(out)) if (out[id]?.name && ['normal', 'header', 'accent', 'accent1', 'accent2', 'accent3', 'heading1', 'heading2', 'currency', 'percent', 'date', 'note', 'footnote'].includes(id)) paint(id, font);
  paint('header', { bg: theme.header, color: theme.headerInk });
  theme.accent.forEach((bg, i) => paint(`accent${i + 1}`, { bg, color: ink(bg) }));
  paint('heading1', { color: theme.headerInk === '#000000' ? undefined : theme.headerInk });
  paint('heading2', { color: theme.headerInk === '#000000' ? undefined : theme.headerInk });
  for (const id of ['heading1', 'heading2']) if (out[id] && out[id].color === undefined) delete out[id].color;
  return out;
}
