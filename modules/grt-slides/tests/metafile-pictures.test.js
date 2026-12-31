// @vitest-environment jsdom
/** Windows metafiles in presentations: kept as they came through .odp, .pptx and .ppt, unpacked where PowerPoint 97 packs them. */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { SlidesModel } from '../src/js/model.js';
import { writeOdp, readOdp } from '../src/js/core/formats/odp.js';
import { readPptx } from '../src/js/core/formats/pptx-read.js';
import { readPpt } from '../src/js/core/formats/ppt.js';
import { writeEmf, writeWmf } from '../src/js/core/images/metafile-write.js';
import { metafileKind, readMetafile } from '../src/js/core/images/metafile-read.js';
import { decodeBlock, encodeBlock } from '../src/js/core/package.js';
import { oracleAvailable, scratch, cleanup, writeBlock, readBlock, convert } from '../../../scripts/oracle.mjs';

const page = { width: 120, height: 60, primitives: [{ type: 'rect', x: 10, y: 10, w: 50, h: 30, fill: '#3366cc' }] };
const metafile = async (kind) => (await (kind === 'emf' ? writeEmf : writeWmf)(page)).bytes;
function deck(resource) {
  const model = new SlidesModel();
  model.addElement(model.slides[0].id, { kind: 'image', resource, x: 100, y: 100, w: 800, h: 400 });
  return model.toJSON();
}
async function drawn(images) {
  const out = [];
  for (const bytes of images.values()) {
    const kind = metafileKind(bytes);
    if (kind) out.push([kind, (await readMetafile(bytes)).svg.includes('#3366cc')]);
  }
  return out;
}

describe('metafiles in presentations', () => {
  it('keeps an EMF through GRT\'s own .odp as it came', async () => {
    const emf = await metafile('emf');
    const back = readOdp(decodeBlock(encodeBlock(writeOdp(deck('resources/pic.emf'), new Map([['resources/pic.emf', emf]])).entries)));
    expect([...back.images.values()][0]).toEqual(emf);
    expect(back.losses.lines()).toEqual([]);
  });
});

describe.skipIf(!oracleAvailable())('LibreOffice and metafiles in presentations', () => {
  let dir;
  beforeAll(() => { dir = scratch(); });
  afterAll(() => cleanup(dir));

  for (const kind of ['emf', 'wmf']) {
    it(`reads the ${kind.toUpperCase()} LibreOffice keeps in .pptx and .ppt`, async () => {
      const odp = join(dir, `${kind}.odp`);
      writeBlock(encodeBlock(writeOdp(deck(`resources/pic.${kind}`), new Map([[`resources/pic.${kind}`, await metafile(kind)]])).entries), odp);
      const pptx = readPptx(decodeBlock(readBlock(convert(odp, 'pptx', join(dir, `${kind}-pptx`)))));
      const ppt = readPpt(new Uint8Array(readFileSync(convert(odp, 'ppt', join(dir, `${kind}-ppt`)))));
      for (const [format, read] of [['pptx', pptx], ['ppt', ppt]]) {
        expect(await drawn(read.images), format).toEqual([[kind, true]]);
        expect(read.losses.lines().join(' '), format).not.toMatch(/WMF or EMF|could not be read/);
      }
    }, 120000);
  }
});
