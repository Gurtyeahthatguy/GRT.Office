/** Format › Theme: a document's twelve colours, kept as LibreOffice keeps them, the same sets in every program. */

export const THEME_SLOTS = ['dark1', 'light1', 'dark2', 'light2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hyperlink', 'followed-hyperlink'];

const set = (name, dark2, light2, accents, link = '#0000ee', followed = '#551a8b') => ({
  name, colors: Object.fromEntries(THEME_SLOTS.map((slot, i) => [slot, ['#000000', '#ffffff', dark2, light2, ...accents, link, followed][i]])),
});

/** GRT's colour sets; the first is LibreOffice's own default, so a new file matches one made there. */
export const COLOR_THEMES = [
  set('LibreOffice', '#000000', '#ffffff', ['#18a303', '#0369a3', '#a33e03', '#8e03a3', '#c99c00', '#c9211e']),
  set('Rainbow', '#1c1c1c', '#dddddd', ['#ff0000', '#ff8000', '#e6c800', '#00a933', '#2a6099', '#800080']),
  set('Beach', '#2a2a2a', '#f4ead5', ['#ffbf00', '#ff8c42', '#4ab0c1', '#2d728f', '#f6d55c', '#c06c84']),
  set('Sunset', '#3b1f2b', '#fde8d7', ['#ff6b35', '#f7c59f', '#d64045', '#9e2a2b', '#540b0e', '#e09f3e']),
  set('Ocean', '#0b2545', '#e1f0fa', ['#13315c', '#1d70a2', '#3fa7d6', '#59cd90', '#8da9c4', '#134074']),
  set('Forest', '#1b2e1b', '#eef3e2', ['#2d6a4f', '#40916c', '#74c69d', '#a3b18a', '#588157', '#bc6c25']),
  set('Breeze', '#20303c', '#f2f7fb', ['#3daee9', '#1abc9c', '#f67400', '#da4453', '#8e44ad', '#fdbc4b']),
];

/** A theme made safe: a name and the twelve colours, or null for none. */
export function cleanTheme(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const colors = {};
  for (const slot of THEME_SLOTS) {
    const value = String(raw.colors?.[slot] ?? '').toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(value)) return null;
    colors[slot] = value;
  }
  return { name: String(raw.name ?? 'Theme').slice(0, 100) || 'Theme', colors };
}

/** The six accents of a document's theme, for charts' series; null when it has none. */
export const themeAccents = (theme) => (theme ? THEME_SLOTS.slice(4, 10).map((slot) => theme.colors[slot]) : null);


/** The text styles a theme colours: titles and headings take its second dark colour when they set none of their own. */
const THEMED_TEXT = ['title', 'subtitle', 'h1', 'h2', 'h3', 'h4'];

export function themedTextStyles(styles, theme) {
  if (!theme) return styles;
  const out = { ...styles };
  for (const key of THEMED_TEXT) if (out[key] && !out[key].color) out[key] = { ...out[key], color: theme.colors.dark2 };
  return out;
}

/** The same styles as a file keeps them, the colour a theme gave each one taken back off. */
export function unthemedTextStyles(styles, theme) {
  if (!theme) return styles;
  const out = { ...styles };
  for (const key of THEMED_TEXT) if (out[key]?.color?.toLowerCase() === theme.colors.dark2) { out[key] = { ...out[key] }; delete out[key].color; }
  return out;
}

/** A document whose titles and headings show its theme's colours, for drawing and for files that keep no theme. */
export function withTheme(document) {
  const theme = cleanTheme(document?.theme);
  if (!theme) return document;
  return Object.assign(Object.create(Object.getPrototypeOf(document)), document, { styles: themedTextStyles(document.styles, theme) });
}
