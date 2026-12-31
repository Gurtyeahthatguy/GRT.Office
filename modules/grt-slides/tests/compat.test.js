/** Slides opens the presentations every release since 0.2 saved, and saves them back unchanged. */

import { describe, it, expect } from 'vitest';
import { fixtures, RELEASES } from '../../../scripts/compat/fixtures.mjs';
import { SlidesModel } from '../src/js/model.js';

describe('presentations from earlier releases', () => {
  const found = fixtures('slides');
  it('include one from every release', () => expect(found.map((f) => f.version)).toEqual(RELEASES));
  for (const { version, parts } of found) {
    it(`opens what GRT ${version} saved`, () => {
      const model = new SlidesModel(JSON.parse(parts['content/main.json']));
      expect(JSON.stringify(model.slides[0].elements)).toContain(`Saved by GRT ${version}`);
      expect(new SlidesModel(model.toJSON()).toJSON()).toEqual(model.toJSON());
    });
  }
});
