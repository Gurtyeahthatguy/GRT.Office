/** The panels that protect a sheet or the spreadsheet's structure, and take the protection off with the password. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { lockFor, opens, hasKey } from './core/sheet-protection.js';

const ALLOWS = [
  ['selectLocked', 'Select protected cells'], ['selectUnlocked', 'Select unprotected cells'],
  ['formatCells', 'Format cells'], ['formatColumns', 'Format columns'], ['formatRows', 'Format rows'],
  ['insertColumns', 'Insert columns'], ['insertRows', 'Insert rows'], ['insertLinks', 'Insert hyperlinks'],
  ['deleteColumns', 'Delete columns'], ['deleteRows', 'Delete rows'], ['sort', 'Sort'], ['autoFilter', 'Use AutoFilter'],
  ['pivotTables', 'Use pivot tables'],
];

const passwordRows = () => `
  <label>Password<input type="password" data-field="password" autocomplete="off"></label>
  <label>Confirm<input type="password" data-field="confirm" autocomplete="off"></label>
  <p class="hint">The password is optional. It keeps changes out by mistake, not a determined person: the file is not encrypted by it.</p>`;

/** Asks for the password of a lock, until it is right or the person gives up; a lock with no key opens at once. */
export async function unlock(lock, what, toast) {
  if (!hasKey(lock)) return true;
  const confirmed = await showPanel(`Unprotect ${what}`, '<label>Password<input type="password" data-field="password" autocomplete="off"></label>', 'Unprotect');
  if (!confirmed) return false;
  if (await opens(lock, readFields().password ?? '')) return true;
  toast('That password is not right', true);
  return false;
}

/** A password typed twice; null when the two differ. */
export async function newLock(toast) {
  const f = readFields();
  if ((f.password ?? '') !== (f.confirm ?? '')) {
    toast('The two passwords are not the same', true);
    return null;
  }
  return lockFor(f.password ?? '');
}

/** Protects the active sheet, or takes its protection off. */
export async function protectSheetDialog(sheet, toast) {
  const current = sheet.sheet.protection;
  if (current) {
    if (await unlock(current.lock, 'Sheet', toast)) sheet.setSheetProtection(null);
    return;
  }
  const confirmed = await showPanel(`Protect ${escapeHtml(sheet.sheet.name)}`, `
    <p class="hint">Cells stay as they are, unless Format › Cells › Protection says a cell is not protected.</p>
    ${passwordRows()}
    <h3 class="form-heading">Allow everyone to</h3>
    <div class="checks">${ALLOWS.map(([name, label]) => `<label class="inline"><input type="checkbox" data-field="${name}"${name.startsWith('select') ? ' checked' : ''}> ${label}</label>`).join('')}</div>`, 'Protect');
  if (!confirmed) return;
  const lock = await newLock(toast);
  if (!lock) return;
  const f = readFields();
  sheet.setSheetProtection({ lock, allow: Object.fromEntries(ALLOWS.map(([name]) => [name, Boolean(f[name])])) });
}

/** Protects the order, names and number of sheets, or takes that off. */
export async function protectStructureDialog(sheet, toast) {
  const current = sheet.model.structure;
  if (current) {
    if (await unlock(current, 'Spreadsheet Structure', toast)) sheet.setStructureProtection(null);
    return;
  }
  const confirmed = await showPanel('Protect Spreadsheet Structure', `
    <p class="hint">Sheets then cannot be added, removed, moved, renamed or hidden.</p>
    ${passwordRows()}`, 'Protect');
  if (!confirmed) return;
  const lock = await newLock(toast);
  if (lock) sheet.setStructureProtection(lock);
}
