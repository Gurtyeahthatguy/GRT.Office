/** Graphs opens the drawings every release since 0.2 saved, and saves them back unchanged. */

import { describe, it, expect } from 'vitest';
import { fixtures, RELEASES } from '../../../scripts/compat/fixtures.mjs';
import { GraphModel } from '../src/js/model.js';

describe('drawings from earlier releases', () => {
  const found = fixtures('graphs');
  it('include one from every release', () => expect(found.map((f) => f.version)).toEqual(RELEASES));
  for (const { version, parts } of found) {
    it(`opens what GRT ${version} saved`, () => {
      const model = new GraphModel(JSON.parse(parts['content/main.json']));
      expect(model.nodes.map((n) => n.text)).toEqual([`Saved by GRT ${version}`, 'Torino']);
      expect(model.edges).toHaveLength(1);
      expect(new GraphModel(model.toJSON()).toJSON()).toEqual(model.toJSON());
    });
  }
});
