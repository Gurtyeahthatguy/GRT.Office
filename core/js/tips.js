/** Help › Show Tip of the Day: one short tip at a time about the program, the next one each time. */

import { showChoice, escapeHtml } from './panel.js';

const SHARED = [
  'Ctrl+K finds any command by a few letters of its name, or by the name LibreOffice or Excel gives it.',
  'F1 opens the guide, which works with no network.',
  'A save replaces the file whole or not at all, so a crash while saving never leaves half a file.',
  'Ctrl+T opens another document in a tab of the same window.',
];

/**
 * Shows a tip, the one after the last shown, and lets the person go on to the next.
 * @param {string} program the program's key, for remembering which tip was last
 * @param {string[]} tips the program's own tips, shown before the shared ones
 */
export async function showTip(program, tips = []) {
  const all = [...tips, ...SHARED];
  const key = `grt:tip:${program}`;
  let index = Number(globalThis.localStorage?.getItem(key) ?? 0) % all.length;
  for (;;) {
    const choice = await showChoice('Tip of the Day', `<p>${escapeHtml(all[index])}</p><p class="hint">Tip ${index + 1} of ${all.length}</p>`, [
      { id: 'next', label: 'Next Tip' }, { id: 'ok', label: 'OK', primary: true },
    ]);
    index = (index + 1) % all.length;
    globalThis.localStorage?.setItem(key, String(index));
    if (choice !== 'next') return;
  }
}
