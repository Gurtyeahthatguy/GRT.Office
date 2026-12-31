/** The documents earlier GRT releases saved, kept in core/grt-app/tests/compat/<version>/<program>.grt. */

import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { textParts } from '../unzip.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../core/grt-app/tests/compat');

/** The releases with a file of every program, from 0.2.0 on. */
export const RELEASES = ['0.2.0', '0.3.0', '0.4.0', '0.5.0'];

/** Each release's document of one program, as text parts. */
export function fixtures(program) {
  return readdirSync(ROOT).filter((v) => existsSync(join(ROOT, v, `${program}.grt`))).sort()
    .map((version) => ({ version, parts: textParts(readFileSync(join(ROOT, version, `${program}.grt`))) }));
}
