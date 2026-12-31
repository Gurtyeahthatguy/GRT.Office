// @vitest-environment jsdom
/** Changed .odp and .pptx files read, modelled and written by Slides. */

import { fuzzPackages } from '../../../../scripts/fuzz/packages.mjs';
import { decodeBlock, encodeBlock } from '../../src/js/core/package.js';
import { readOdp, writeOdp } from '../../src/js/core/formats/odp.js';
import { readPptx } from '../../src/js/core/formats/pptx-read.js';
import { writePptx } from '../../src/js/core/formats/pptx-write.js';
import { SlidesModel } from '../../src/js/model.js';

fuzzPackages({
  dirs: ['libreoffice/odp', 'libreoffice/pptx', 'poi/pptx'],
  files: /\.(odp|pptx)$/,
  parts: /(content|styles)\.xml$|^ppt\/.*\.xml$/,
  block: { decodeBlock, encodeBlock },
  run(input, name) {
    const result = (name.endsWith('.odp') ? readOdp : readPptx)(input, name);
    const json = new SlidesModel(result.document).toJSON();
    writeOdp(json, result.images);
    writePptx(json, result.images);
  },
});
