/** A fuzzer for the zipped XML formats: numbers, ranges and empty elements of the XML changed, then read, modelled and written. */

import { it, expect } from 'vitest';
import { join } from 'node:path';
import { readBlock, scratch, cleanup } from '../oracle.mjs';
import { CORPUS, ROUNDS, SLOW_MS, BUG, randomFrom, seedOf, corpusFiles, finding } from './common.mjs';

const HOSTILE = ['1048576', '2147483647', '-1', '0', 'NaN', '1e308', '99999999999', '-99999', '3.5', '', '65536'];
const RANGES = ['A1:XFD1048576', 'XFD1048576', 'A0', 'ZZZZZ99999999', '$S.A1:.AMJ1048576', 'A1:A1048576 B1:B1048576 C1:C1048576', ''];
const RANGE_ATTRIBUTE = /(\s(?:ref|sqref|r|table:cell-range-address|table:target-range-address|table:base-cell-address)=")([^"]*)"/g;

/** One change to an XML part, or null when the part has nothing to change. */
export function mutate(xml, random) {
  const pick = (list) => list[Math.floor(random() * list.length)];
  const kind = random();
  if (kind < 0.6) {
    const ranges = [...xml.matchAll(RANGE_ATTRIBUTE)];
    if (ranges.length && random() < 0.3) {
      const r = pick(ranges);
      const value = pick(RANGES);
      return { what: `${r[1].trim()} -> "${value}"`, xml: xml.slice(0, r.index) + `${r[1]}${value}"` + xml.slice(r.index + r[0].length) };
    }
    const numbers = [...xml.matchAll(/(\s[\w:-]+=")(-?\d[\d.]*)(?:[a-z%]*)"/g)];
    if (!numbers.length) return null;
    const m = pick(numbers);
    const value = pick(HOSTILE);
    return { what: `${m[1].trim()}${m[2]}" -> "${value}"`, xml: xml.slice(0, m.index) + `${m[1]}${value}"` + xml.slice(m.index + m[0].length) };
  }
  const tags = [...xml.matchAll(/<([\w:]+)[^>]*\/>/g)];
  if (!tags.length) return null;
  const m = pick(tags);
  if (kind < 0.8) return { what: `delete ${m[1]}`, xml: xml.slice(0, m.index) + xml.slice(m.index + m[0].length) };
  return { what: `copy ${m[1]} x300`, xml: xml.slice(0, m.index) + m[0].repeat(300) + xml.slice(m.index + m[0].length) };
}

/**
 * One test per corpus file: ROUNDS changed copies, each run through the program, any bug or slow round a failure.
 * The block functions come from the module's own copy of core, the one its readers use.
 * @param {{dirs: string[], files: RegExp, parts: RegExp, block: {decodeBlock: Function, encodeBlock: Function}, run: (input: object, name: string) => void}} options
 */
export function fuzzPackages({ dirs, files, parts, block: { decodeBlock, encodeBlock }, run }) {
  if (!CORPUS) it.skip('needs GRT_CORPUS, the folder of public test documents', () => {});
  for (const dir of dirs) {
    for (const name of corpusFiles(dir, files)) {
      it(`${dir}/${name}`, () => {
        const random = randomFrom(seedOf(name));
        const pick = (list) => list[Math.floor(random() * list.length)];
        let pkg;
        // GRT's own refusal of a corpus file is not a finding; the block goes to scratch, not beside the file.
        const work = scratch();
        try { pkg = decodeBlock(readBlock(join(CORPUS, dir, name), join(work, 'file.block'))); } catch { return; } finally { cleanup(work); }
        const names = [...pkg.entries.keys()].filter((n) => parts.test(n));
        const findings = [];
        for (let round = 0; round < ROUNDS && names.length; round += 1) {
          const part = pick(names);
          const changed = mutate(new TextDecoder().decode(pkg.entries.get(part)), random);
          if (!changed) continue;
          const entries = [...pkg.entries].map(([n, data]) => ({ name: n, data: n === part ? changed.xml : data }));
          const what = `round ${round} ${part} ${changed.what}`;
          const start = performance.now();
          try { run(decodeBlock(encodeBlock(entries)), name); } catch (error) { if (BUG.test(error.constructor.name)) findings.push(finding('BUG', what, error)); }
          const ms = performance.now() - start;
          if (ms > SLOW_MS) findings.push(finding('SLOW', `${what} ${Math.round(ms)} ms`));
        }
        expect(findings).toEqual([]);
      }, 900000);
    }
  }
}
