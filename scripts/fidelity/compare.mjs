/** A new fidelity run beside the baseline: each file type's mean, and a failure when one fell by more than the margin. */
// Usage: node compare.mjs <results.json> [baseline.json]

import { readFileSync } from 'node:fs';

/** How far a type's mean may fall before it counts as worse: the scores of one file move by about this much between runs. */
export const MARGIN = 0.02;

/** The types whose mean fell, with both means, and the types the run left out. */
export function compare(summary, baseline) {
  const worse = [];
  const missing = [];
  for (const [type, { mean }] of Object.entries(baseline)) {
    if (!summary[type]) { missing.push(type); continue; }
    if (summary[type].mean < mean - MARGIN) worse.push({ type, baseline: mean, now: summary[type].mean });
  }
  return { worse, missing };
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const [results, baselineFile = new URL('./baseline.json', import.meta.url)] = process.argv.slice(2);
  const { summary } = JSON.parse(readFileSync(results, 'utf8'));
  const { types } = JSON.parse(readFileSync(baselineFile, 'utf8'));
  for (const [type, { mean }] of Object.entries(types)) console.log(`${type.padEnd(5)} ${mean.toFixed(3)} -> ${summary[type]?.mean?.toFixed(3) ?? 'not measured'}`);
  const { worse, missing } = compare(summary, types);
  if (missing.length) console.log(`Not measured: ${missing.join(', ')}`);
  if (worse.length) { console.log(`Worse than the baseline: ${worse.map((w) => w.type).join(', ')}`); process.exitCode = 1; }
}
