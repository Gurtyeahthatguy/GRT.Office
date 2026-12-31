/** Interface preferences. */

import { isTheme, applyTheme } from './core/theme.js';
import { isMode } from './core/keeper.js';

export { THEMES, applyTheme } from './core/theme.js';

const invoke = (...args) => window.__TAURI__.core.invoke(...args);

export const DEFAULTS = {
  theme: 'system',
  snapToGrid: true,
  showGrid: true,
  defaultRouting: 'orthogonal',
  // View, Grid and Helplines and Snap Guides: the grid in front, guides while moving, the snap guides shown and in front, and what a move snaps to.
  gridFront: false,
  helplines: true,
  showSnapGuides: true,
  snapGuidesFront: true,
  snapGuides: true,
  snapBorders: false,
  snapPoints: false,
  snapMargins: false,
  // View: the rulers, colour or greys on screen, and the bars and panes shown.
  rulers: false,
  displayQuality: 'color',
  toolbarStandard: true,
  toolbarDraw: true,
  toolbarLines: true,
  statusBar: true,
  colorBar: false,
  pagePane: true,
  sidebar: true,
  autosave: 'recovery',
  // The person's own shortcuts, by command.
  keyboard: {},
  // Tools › Automatic Spell Checking, and AutoCorrect's options and replacements while a node's text is typed.
  autoSpelling: false,
  autocorrect: {},
  // The dictionary the Spelling dialog starts with.
  spellLanguage: /^it\b/i.test(globalThis.navigator?.language ?? '') ? 'it-IT' : 'en-US',
  // The certificates of the authorities whose signatures the person trusts, in base64.
  trustedCertificates: [],
};

let current = { ...DEFAULTS };
let persistable = true;

export function settings() {
  return current;
}

export function canPersist() {
  return persistable;
}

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
  if (!['orthogonal', 'straight', 'curved'].includes(current.defaultRouting)) {
    current.defaultRouting = DEFAULTS.defaultRouting;
  }
  if (!['color', 'grayscale', 'bw'].includes(current.displayQuality)) current.displayQuality = DEFAULTS.displayQuality;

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
