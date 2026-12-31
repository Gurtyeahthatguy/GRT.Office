// @vitest-environment jsdom
/** Changed .ods and .xlsx files read, calculated and written by Grid. */

import { fuzzPackages } from '../../../../scripts/fuzz/packages.mjs';
import { decodeBlock, encodeBlock } from '../../src/js/core/package.js';
import { readOds, writeOds } from '../../src/js/core/formats/ods.js';
import { readXlsx, writeXlsx } from '../../src/js/core/formats/xlsx.js';
import { GridModel } from '../../src/js/model.js';
import { SheetController } from '../../src/js/controller.js';

fuzzPackages({
  dirs: ['libreoffice/ods', 'libreoffice/xlsx', 'poi/xlsx'],
  files: /\.(ods|xlsx)$/,
  parts: /(content|styles)\.xml$|^xl\/.*\.xml$/,
  block: { decodeBlock, encodeBlock },
  run(input, name) {
    const model = new GridModel((name.endsWith('.ods') ? readOds : readXlsx)(input, name).document);
    new SheetController(model);
    const json = model.exportJSON();
    writeOds(json);
    writeXlsx(json);
  },
});
