/** What every GRT fuzzer shares: a seeded random sequence, the corpus files, and the findings that fail a run. */

import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The seed of every run unless SEED says otherwise, so a finding comes back the same on any machine. */
export const SEED = Number(process.env.SEED ?? 2026);
/** Rounds per file, and the time over which one round is a finding. */
export const ROUNDS = Number(process.env.ROUNDS ?? 30);
export const SLOW_MS = Number(process.env.SLOW_MS ?? 3000);
/** The folder of public test documents described in docs/fuzzing.md. */
export const CORPUS = process.env.GRT_CORPUS ?? null;

/** A random sequence in [0, 1) from a seed. */
export function randomFrom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return (s >>> 1) / 2147483648;
  };
}

/** One file's own seed, so a run of one file repeats the rounds of the whole run. */
export const seedOf = (name) => [...name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 2147483647, SEED);

/** The corpus files of a folder, sorted by code unit, the first FILES of them, or the one ONLY names. */
export function corpusFiles(dir, pattern) {
  if (!CORPUS || !existsSync(join(CORPUS, dir))) return [];
  return readdirSync(join(CORPUS, dir))
    .filter((f) => pattern.test(f))
    .sort()
    .slice(0, Number(process.env.FILES ?? 12))
    .filter((f) => !process.env.ONLY || f === process.env.ONLY);
}

/** Errors that are bugs: a reader refuses a bad file with a plain Error, never with these. */
export const BUG = /^(TypeError|RangeError|ReferenceError|SyntaxError|InternalError)$/;

/** A finding as one line: what was changed, where it broke, and the two frames that threw. */
export function finding(kind, what, error) {
  const frames = (error?.stack ?? '').split('\n').slice(1, 3).map((l) => l.trim().replace(/.*\/(src|core)\/js\//, '')).join(' < ');
  return [kind, what, error ? `${error.constructor.name}: ${String(error.message).slice(0, 120)}` : '', frames].filter(Boolean).join(' | ');
}
