/** Notes opens the notes every release since 0.2 saved, and saves them back unchanged. */

import { describe, it, expect } from 'vitest';
import { fixtures, RELEASES } from '../../../scripts/compat/fixtures.mjs';
import { fromParts, toParts } from '../src/js/note.js';

describe('notes from earlier releases', () => {
  const found = fixtures('notes');
  it('include one from every release', () => expect(found.map((f) => f.version)).toEqual(RELEASES));
  for (const { version, parts } of found) {
    it(`opens what GRT ${version} saved`, () => {
      const note = fromParts(parts);
      expect(note.title).toBe(`Saved by GRT ${version}`);
      expect(JSON.stringify(note.toJSON())).toContain('Torino');
      expect(fromParts(toParts(note)).toJSON()).toEqual(note.toJSON());
    });
  }
});
