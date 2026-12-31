// @vitest-environment jsdom
/** Changed .odt and .docx files read, modelled and written by Paper. */

import { fuzzPackages } from '../../../../scripts/fuzz/packages.mjs';
import { decodeBlock, encodeBlock } from '../../src/js/core/package.js';
import { readOdt } from '../../src/js/core/formats/odt-read.js';
import { readDocx } from '../../src/js/core/formats/docx-read.js';
import { writeOdt } from '../../src/js/core/formats/odt-write.js';
import { writeDocx } from '../../src/js/core/formats/docx-write.js';
import { PaperModel } from '../../src/js/core/editor/model.js';

fuzzPackages({
  dirs: ['libreoffice/odt', 'libreoffice/docx', 'poi/docx'],
  files: /\.(odt|docx)$/,
  parts: /(content|styles)\.xml$|^word\/.*\.xml$/,
  block: { decodeBlock, encodeBlock },
  run(input, name) {
    const result = (name.endsWith('.odt') ? readOdt : readDocx)(input, name);
    const json = new PaperModel(result.document).toJSON();
    writeOdt(json, result.images);
    writeDocx(json, result.images);
  },
});
