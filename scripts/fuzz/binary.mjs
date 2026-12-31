/** Changed .doc, .xls and .ppt files read by GRT: any error that is not a plain Error, or a slow read, fails the run. */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readDoc } from '../../core/js/formats/doc.js';
import { readXls } from '../../core/js/formats/xls.js';
import { readPpt } from '../../core/js/formats/ppt.js';
import { CORPUS, SLOW_MS, randomFrom, seedOf, corpusFiles, finding } from './common.mjs';

const READERS = { doc: readDoc, xls: readXls, ppt: readPpt };
const HOSTILE = [0, 1, 0xff, 0xffff, 0x7fff, 0x8000, 0xfffe, 0xffffffff, 0x7fffffff, 0x80000000, 0x10000, 0x100000];

/** One change: random bytes, a hostile word, a cut, or a stretch repeated twenty times. */
function mutate(bytes, random) {
  const int = (n) => Math.floor(random() * n);
  const out = Uint8Array.from(bytes);
  const kind = random();
  // Half the time the container's header and directory are left alone, so the changes reach the streams inside.
  const from = random() < 0.5 ? 0 : Math.min(out.length - 4, 1536);
  const at = from + int(Math.max(1, out.length - from - 4));
  if (kind < 0.35) {
    const n = 1 + int(8);
    for (let i = 0; i < n; i += 1) out[from + int(Math.max(1, out.length - from))] = int(256);
    return { what: `bytes x${n}`, bytes: out };
  }
  if (kind < 0.75) {
    const value = HOSTILE[int(HOSTILE.length)];
    const view = new DataView(out.buffer);
    if (random() < 0.5) view.setUint16(at & ~1, value & 0xffff, true); else view.setUint32(at & ~3, value >>> 0, true);
    return { what: `word @${at} = ${value}`, bytes: out };
  }
  if (kind < 0.9) return { what: `cut @${at}`, bytes: out.slice(0, at) };
  const copy = out.slice(at, at + 1 + int(512));
  const grown = new Uint8Array(out.length + copy.length * 20);
  grown.set(out.subarray(0, at));
  for (let i = 0; i < 20; i += 1) grown.set(copy, at + i * copy.length);
  grown.set(out.subarray(at), at + copy.length * 20);
  return { what: `repeat ${copy.length} bytes @${at} x20`, bytes: grown };
}

if (!CORPUS) {
  console.log('binary fuzzer skipped: GRT_CORPUS is not set');
  process.exit(0);
}
const rounds = Number(process.env.ROUNDS ?? 200);
const findings = [];
let tries = 0;
for (const kind of Object.keys(READERS)) {
  for (const name of corpusFiles(`libreoffice/${kind}`, new RegExp(`\\.${kind}$`))) {
    const original = readFileSync(join(CORPUS, 'libreoffice', kind, name));
    const random = randomFrom(seedOf(name));
    for (let round = 0; round < rounds; round += 1) {
      const changed = mutate(original, random);
      const what = `${kind}/${name} round ${round} ${changed.what}`;
      tries += 1;
      const start = performance.now();
      try {
        const result = await READERS[kind](changed.bytes);
        JSON.stringify(result.document ?? result);
      } catch (error) {
        if (error.constructor !== Error) findings.push(finding('BUG', what, error));
      }
      const ms = performance.now() - start;
      if (ms > SLOW_MS) findings.push(finding('SLOW', `${what} ${Math.round(ms)} ms`));
    }
  }
}
for (const line of findings) console.log(line);
console.log(`binary fuzzer: ${tries} changed files, ${findings.length} findings`);
process.exit(findings.length ? 1 : 0);
