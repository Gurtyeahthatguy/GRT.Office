/** Format › Theme and Format › Spreadsheet Theme: the sets shown as swatches, one chosen. */

import { showChoice, readFields, escapeHtml } from './core/panel.js';
import { COLOR_THEMES, SHEET_THEMES, THEME_SLOTS } from './themes.js';

const swatch = (color) => `<span class="theme-swatch" style="background:${color}"></span>`;

/** Format › Theme: a colour set for the document, or none. */
export async function themeDialog(sheet, toast) {
  const current = sheet.model.theme?.name ?? 'LibreOffice';
  const rows = COLOR_THEMES.map((t) => `<label class="inline theme-row"><input type="radio" name="theme" data-field="theme" value="${escapeHtml(t.name)}"${t.name === current ? ' checked' : ''}> <strong>${escapeHtml(t.name)}</strong> ${THEME_SLOTS.slice(0, 10).map((slot) => swatch(t.colors[slot])).join('')}</label>`).join('');
  const choice = await showChoice('Theme', `<div class="theme-list">${rows}</div>
    <p class="hint">Accent 1 to 3, the headings and charts' series without a colour of their own take the theme's colours.</p>`, [
    { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
  ]);
  if (choice !== 'ok') return;
  const picked = COLOR_THEMES.find((t) => t.name === readFields().theme);
  if (!picked) return;
  sheet.setTheme(picked.name === 'LibreOffice' ? null : picked);
  toast(`Theme: ${picked.name}`);
}

/** Format › Spreadsheet Theme: a set of fonts and colours for the built-in cell styles. */
export async function sheetThemeDialog(sheet, toast) {
  const rows = SHEET_THEMES.map((t, i) => `<label class="inline theme-row"><input type="radio" name="sheet-theme" data-field="theme" value="${escapeHtml(t.name)}"${i === 0 ? ' checked' : ''}> <strong>${escapeHtml(t.name)}</strong> ${t.font ? `<span style="font-family:'${escapeHtml(t.font)}'">${escapeHtml(t.font)}</span>` : ''} ${[t.header, ...t.accent].map(swatch).join('')}</label>`).join('');
  const choice = await showChoice('Theme Selection', `<div class="theme-list">${rows}</div>
    <p class="hint">The built-in cell styles change; cells formatted directly keep their own look.</p>`, [
    { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
  ]);
  if (choice !== 'ok') return;
  const name = readFields().theme;
  if (sheet.applySheetTheme(name)) toast(`Spreadsheet theme: ${name}`);
}
