/** File › Versions: earlier states kept inside the file, each with a comment, to restore, compare or save on their own. */

import { showChoice, showPanel, readFields, escapeHtml } from './panel.js';

/**
 * @param {Object} host list() -> [{comment}], add(comment), remove(index), restore(index), compare(index), saveAs(index),
 *   kept() whether the file's format keeps versions, toast(text)
 */
export async function versionsDialog(host) {
  for (;;) {
    const list = host.list();
    const rows = list.length
      ? `<ol class="version-list">${list.map((v, i) => `<li><label class="inline"><input type="radio" name="version" data-field="pick" value="${i}"${i === list.length - 1 ? ' checked' : ''}> Version ${i + 1}${v.comment ? `: ${escapeHtml(v.comment)}` : ''}</label></li>`).join('')}</ol>`
      : '<p>No version is kept in this file yet.</p>';
    const note = host.kept() ? '' : `<p class="hint">Versions are kept in OpenDocument and GRT files: save as ${host.format ?? 'ODS'} to keep them.</p>`;
    const choice = await showChoice('Versions', `${rows}${note}<p class="hint">Each version holds the whole document as it was, and goes wherever the file goes.</p>`, [
      ...(list.length ? [{ id: 'delete', label: 'Delete' }, ...(host.compare ? [{ id: 'compare', label: 'Compare' }] : []), { id: 'saveAs', label: 'Save As…' }, { id: 'restore', label: 'Restore' }] : []),
      { id: 'close', label: 'Close' }, { id: 'new', label: 'Save New Version…', primary: true },
    ]);
    if (!choice || choice === 'close') return;
    if (choice === 'new') {
      const ok = await showPanel('Insert Version Comment', '<label>Comment<textarea data-field="comment" rows="4" maxlength="2000"></textarea></label>', 'OK');
      if (ok) await host.add(String(readFields().comment ?? '').trim());
      continue;
    }
    const index = Number(readFields().pick);
    if (!Number.isInteger(index) || !list[index]) continue;
    if (choice === 'delete') {
      const sure = await showChoice('Delete Version', `<p>Delete version ${index + 1}? The document as it was then is gone once the file is saved.</p>`, [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: 'Delete', primary: true }]);
      if (sure === 'yes') host.remove(index);
      continue;
    }
    await host[choice](index);
    return;
  }
}
