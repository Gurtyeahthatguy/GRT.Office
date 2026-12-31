/** Writing mode's options are Notes' settings: kept, made safe, never part of a note. */

import { it, expect } from 'vitest';
import { WRITING_DEFAULTS } from '../src/js/core/writing-mode.js';

globalThis.window ??= globalThis;
window.__TAURI__ ??= { core: { invoke: async () => ({}) } };
const { DEFAULTS, normalise } = await import('../src/js/settings.js');

it('start as writing mode does, and keep what was chosen', () => {
  expect(DEFAULTS.writing).toEqual(WRITING_DEFAULTS);
  expect(normalise({}).writing).toEqual(WRITING_DEFAULTS);
  expect(normalise({ writing: { dim: true, goal: 750, goalOf: 'document', typewriter: false } }).writing)
    .toEqual({ ...WRITING_DEFAULTS, dim: true, goal: 750, goalOf: 'document', typewriter: false });
});

it('drop what is not an option, or not of its kind', () => {
  expect(normalise({ writing: { goal: -3, goalOf: 'year', dim: 'on', script: 'alert(1)' } }).writing).toEqual(WRITING_DEFAULTS);
  expect(normalise({ writing: 'everything' }).writing).toEqual(WRITING_DEFAULTS);
});
