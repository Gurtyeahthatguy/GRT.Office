/** Paper opens the documents every release since 0.2 saved, and saves them back unchanged. */

import { describe, it, expect } from 'vitest';
import { fixtures, RELEASES } from '../../../scripts/compat/fixtures.mjs';
import { PaperModel } from '../src/js/core/editor/model.js';

describe('documents from earlier releases', () => {
  const found = fixtures('paper');
  it('include one from every release', () => expect(found.map((f) => f.version)).toEqual(RELEASES));
  for (const { version, parts } of found) {
    it(`opens what GRT ${version} saved`, () => {
      const model = new PaperModel(JSON.parse(parts['content/main.json']));
      const text = JSON.stringify(model.toJSON());
      expect(text).toContain(`Saved by GRT ${version}`);
      expect(text).toContain('Torino');
      expect(new PaperModel(model.toJSON()).toJSON()).toEqual(model.toJSON());
    });
  }
});
