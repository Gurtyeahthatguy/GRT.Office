/** Format › Theme in OpenDocument: the colours LibreOffice writes at the end of the common styles. */

import { NS, kids, attr, tag } from '../xml.js';
import { THEME_SLOTS } from '../color-themes.js';

export function themeElement(theme) {
  if (!theme?.colors) return null;
  return tag('loext:theme', { 'loext:name': 'Office' }, tag('loext:theme-colors', { 'loext:name': theme.name ?? 'Theme' },
    THEME_SLOTS.map((slot) => tag('loext:color', { 'loext:name': slot, 'loext:color': theme.colors[slot] }))));
}

/** The theme a file's styles keep, or null when it keeps none or a broken one. */
export function readThemeElement(root) {
  const theme = root ? [...root.getElementsByTagNameNS(NS.loext, 'theme-colors')][0] : null;
  if (!theme) return null;
  const colors = {};
  for (const color of kids(theme, NS.loext, 'color')) colors[attr(color, NS.loext, 'name')] = String(attr(color, NS.loext, 'color') ?? '').toLowerCase();
  return THEME_SLOTS.every((slot) => /^#[0-9a-f]{6}$/.test(colors[slot] ?? '')) ? { name: attr(theme, NS.loext, 'name') ?? 'Theme', colors } : null;
}

