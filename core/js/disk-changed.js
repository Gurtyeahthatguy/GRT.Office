/** A save over a file another window or program changed since this one read or wrote it asks first. */

import { showChoice, escapeHtml } from './panel.js';

/** The error the backend gives when the file changed on disk. */
export const CHANGED = 'grt:changed-on-disk';

const changed = (error) => String(error?.message ?? error).startsWith(CHANGED);

/**
 * Runs a write, which takes whether to write over a changed file; asks when the file changed, and refuses when told not to.
 * @param {string} path
 * @param {(overwrite: boolean) => Promise<any>} write
 */
export async function writeOver(path, write) {
  try {
    return await write(false);
  } catch (error) {
    if (!changed(error)) throw error;
    const name = String(path).split(/[\\/]/).pop();
    const choice = await showChoice('Changed on disk', `<p>${escapeHtml(name)} was changed by another window or program after this one opened it. Saving now replaces what was written there.</p>`, [
      { id: 'cancel', label: 'Cancel' },
      { id: 'save', label: 'Save Anyway', primary: true },
    ]);
    if (choice !== 'save') throw new Error(`Not saved: ${name} changed on disk. Save under another name to keep both.`);
    return write(true);
  }
}

/** The header that says to write over a changed file. */
export const overwriteHeader = (overwrite) => (overwrite ? { 'x-grt-overwrite': '1' } : {});
