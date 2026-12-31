/** Interface preferences. */

import { isTheme, applyTheme } from './core/theme.js';
import { isMode } from './core/keeper.js';

export { THEMES, applyTheme } from './core/theme.js';

const invoke = (...args) => window.__TAURI__.core.invoke(...args);

export const DEFAULTS = {
  theme: 'system',
  snapToGrid: true,
  // View, Grid and Helplines: the grid shown over the slide, and guides while moving.
  showGrid: false,
  helplines: true,
  gridFront: false,
  // View, Snap Guides: the guides shown and in front, and what a move is drawn to.
  showSnapGuides: true,
  snapGuidesFront: true,
  snapGuides: true,
  snapBorders: false,
  snapPoints: false,
  snapMargins: false,
  // View: the rulers, colour or greys on screen, and the bars shown.
  rulers: false,
  displayQuality: 'color',
  toolbarStandard: true,
  toolbarPresentation: true,
  statusBar: true,
  colorBar: false,
  showNotes: true,
  autoShrinkText: false,
  autosave: 'recovery',
  // The person's own shortcuts, by command.
  keyboard: {},
  // Tools, Automatic Spell Checking: wavy lines under the words the dictionary does not know.
  autoSpelling: true,
  // Tools, AutoCorrect Options: what typing in a box puts right, and the replacement table.
  autocorrect: {},
  // The dictionary the Spelling dialog starts with.
  spellLanguage: /^it\b/i.test(globalThis.navigator?.language ?? '') ? 'it-IT' : 'en-US',
  // The certificates of the authorities whose signatures the person trusts, in base64.
  trustedCertificates: [],
  // The formula editor: what it shows, its zoom, My Formulas, its keys and the format new formulas take.
  formulaEditor: {},
};

let current = { ...DEFAULTS };
let persistable = true;

export function settings() { return current; }
export function canPersist() { return persistable; }

export async function loadSettings(ephemeral) {
  persistable = !ephemeral;

  let stored = {};
  try {
    stored = (await invoke('read_settings')) ?? {};
  } catch {
    stored = {};
  }

  current = { ...DEFAULTS };
  for (const key of Object.keys(DEFAULTS)) {
    const value = stored[key];
    if (value === undefined || typeof value !== typeof DEFAULTS[key]) continue;
    current[key] = value;
  }
  if (!isTheme(current.theme)) current.theme = DEFAULTS.theme;
  if (!isMode(current.autosave)) current.autosave = DEFAULTS.autosave;

  applyTheme(current.theme);
  return current;
}

export async function updateSettings(patch) {
  current = { ...current, ...patch };
  if (patch.theme !== undefined) applyTheme(current.theme);
  try {
    return await invoke('write_settings', { settings: current });
  } catch {
    return false;
  }
}
