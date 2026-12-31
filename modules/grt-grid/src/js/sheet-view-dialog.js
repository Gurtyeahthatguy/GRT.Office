/** View › Sheet Views…: the named views of the sheet in front, to show one, or Default, and to make, rename or delete them. */

import { showChoice, readFields, escapeHtml } from './core/panel.js';

const radio = (value, label, chosen) => `<label class="inline"><input type="radio" name="sheet-view" data-field="view" value="${escapeHtml(value)}"${value === chosen ? ' checked' : ''}> ${escapeHtml(label)}</label>`;

export async function sheetViewsDialog(sheet, toast) {
  const views = sheet.sheet.sheetViews;
  const shown = sheet.sheet.activeSheetView?.id ?? '';
  const choice = await showChoice('Sheet views', `
    <p class="hint">A sheet view keeps filters and sorting under a name. Everyone who opens the file sees the sheet as Default shows it; what is typed into cells stays for everyone.</p>
    <div class="sheet-view-list" role="radiogroup" aria-label="Views">
      ${radio('', 'Default', shown)}
      ${views.map((view) => radio(view.id, view.name, shown)).join('')}
    </div>
    <label>Name<input data-field="name" placeholder="Name for a new view, or the chosen one" maxlength="100"></label>`, [
    { id: 'cancel', label: 'Cancel' },
    ...(views.length ? [{ id: 'delete', label: 'Delete' }, { id: 'rename', label: 'Rename' }] : []),
    { id: 'new', label: 'New' },
    { id: 'show', label: 'Show', primary: true },
  ]);
  if (!choice || choice === 'cancel') return;
  const { view: id = '', name = '' } = readFields();
  const named = name.trim();
  const chosen = views.find((v) => v.id === id) ?? null;
  if (choice === 'show') {
    sheet.showSheetView(id || null);
    toast(chosen ? `${chosen.name} shown` : 'Default shown');
  } else if (choice === 'new') {
    const label = named || `View ${views.length + 1}`;
    const made = sheet.newSheetView(label);
    toast(made ? `${label} made and shown: filters and sorting are now its own` : 'No more views can be made on this sheet');
  } else if (choice === 'rename') {
    if (!chosen) toast('Default keeps its name');
    else if (!named) toast('Type the new name first');
    else { const before = chosen.name; sheet.renameSheetView(chosen.id, named); toast(`${before} renamed ${named}`); }
  } else if (choice === 'delete') {
    if (!chosen) toast('Default cannot be deleted');
    else { sheet.deleteSheetView(chosen.id); toast(`${chosen.name} deleted`); }
  }
}
