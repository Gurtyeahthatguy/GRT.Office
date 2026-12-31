/** Edit › Track Changes: the panels that list the changes waiting, comment on one and protect the recording. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { columnLetters } from './core/formats/sheet-print.js';
import { describeChange, changeAt, inputOf } from './changes.js';
import { unlock, newLock } from './protect-dialogs.js';

const PAGE = 500;

function placeOf(item) {
  if (item.type === 'content') return `${columnLetters(item.col)}${item.row + 1}`;
  return item.axis === 'row' ? String(item.at + 1) : columnLetters(item.at);
}

/** A change in words, with what the cell holds now. */
export function changeText(sheet, item) {
  const target = sheet.model.sheetById(item.sheet);
  const now = item.type === 'content' ? inputOf(target?.cell(item.row, item.col)) : undefined;
  return describeChange(item, target?.name ?? '?', placeOf(item), now);
}

/** Edit › Track Changes › Manage: the changes waiting, to accept or reject one by one or all together. */
export async function manageChangesDialog(sheet, toast) {
  for (;;) {
    const items = sheet.model.changes.items;
    if (!items.length) { toast('No changes are waiting'); return; }
    const shown = items.slice(0, PAGE);
    const rows = shown.map((c) => `<label class="inline"><input type="checkbox" data-field="c${c.id}"> ${escapeHtml(changeText(sheet, c))}${c.comment ? ` <em>(${escapeHtml(c.comment)})</em>` : ''}</label>`).join('');
    const more = items.length > PAGE ? `<p class="hint">The first ${PAGE} of ${items.length} changes; Accept All and Reject All take them all.</p>` : '';
    const choice = await showChoice('Manage Changes', `<div class="change-list">${rows}</div>${more}`, [
      { id: 'acceptAll', label: 'Accept All' }, { id: 'rejectAll', label: 'Reject All' },
      { id: 'reject', label: 'Reject' }, { id: 'close', label: 'Close' }, { id: 'accept', label: 'Accept', primary: true },
    ]);
    if (!choice || choice === 'close') return;
    if (sheet.model.changes.lock) { toast('The changes are protected: take the protection off first', true); return; }
    const f = readFields();
    const ids = choice.endsWith('All') ? items.map((c) => c.id) : shown.filter((c) => f[`c${c.id}`]).map((c) => c.id);
    if (!ids.length) { toast('Tick the changes first'); continue; }
    if (choice.startsWith('accept')) sheet.acceptChanges(ids); else sheet.rejectChanges(ids);
  }
}

/** Edit › Track Changes › Comment: words kept with the change of the active cell. */
export async function commentChangeDialog(sheet, toast) {
  const item = changeAt(sheet.model.changes, sheet.sheetId, sheet.active.row, sheet.active.col);
  if (!item) { toast('This cell has no change waiting'); return; }
  const ok = await showPanel('Comment on Change', `
    <p>${escapeHtml(changeText(sheet, item))}</p>
    <label>Comment<textarea data-field="comment" rows="3">${escapeHtml(item.comment ?? '')}</textarea></label>`, 'OK');
  if (ok) sheet.commentChange(item.id, readFields().comment ?? '');
}

/** Edit › Track Changes › Protect: a password that keeps recording on and the changes from being accepted or rejected. */
export async function protectChangesDialog(sheet, toast) {
  const current = sheet.model.changes.lock;
  if (current) {
    if (await unlock(current, 'Changes', toast)) sheet.setChangesLock(null);
    return;
  }
  const ok = await showPanel('Protect Changes', `
    <label>Password<input type="password" data-field="password" autocomplete="off"></label>
    <label>Confirm<input type="password" data-field="confirm" autocomplete="off"></label>
    <p class="hint">Recording stays on, and no change can be accepted or rejected, until the protection comes off with the password.</p>`, 'Protect');
  if (!ok) return;
  const lock = await newLock(toast);
  if (lock) sheet.setChangesLock(lock);
}
