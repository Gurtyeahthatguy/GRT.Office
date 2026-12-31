/** Grid opens the spreadsheets every release since 0.2 saved, and saves them back unchanged. */

import { describe, it, expect } from 'vitest';
import { fixtures, RELEASES } from '../../../scripts/compat/fixtures.mjs';
import { GridModel } from '../src/js/model.js';

describe('spreadsheets from earlier releases', () => {
  const found = fixtures('grid');
  it('include one from every release', () => expect(found.map((f) => f.version)).toEqual(RELEASES));
  for (const { version, parts } of found) {
    it(`opens what GRT ${version} saved`, () => {
      const model = new GridModel(JSON.parse(parts['content/main.json']));
      const sheet = model.sheets[0];
      expect(sheet.valueAt(0, 0)).toBe(`Saved by GRT ${version}`);
      expect(sheet.formulaAt(3, 0)).toBe('=SUM(A2:A3)');
      expect(new GridModel(model.toJSON()).toJSON()).toEqual(model.toJSON());
    });
  }
});
