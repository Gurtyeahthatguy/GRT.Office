/** Which Tesseract core Read asks for, and that it carries it. */

import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { coreFile } from '../src/js/ocr.js';

const carried = (name) => existsSync(new URL(`../src/vendor/tesseract/${name}`, import.meta.url));

describe('the OCR core', () => {
  it('is the SIMD one where the webview runs SIMD, the plain one elsewhere, and both are carried', () => {
    expect(coreFile(() => true)).toBe('tesseract-core-simd-lstm.wasm.js');
    expect(coreFile(() => false)).toBe('tesseract-core-lstm.wasm.js');
    expect(coreFile(() => { throw new Error('no validation'); })).toBe('tesseract-core-lstm.wasm.js');
    for (const name of [coreFile(() => true), coreFile(() => false), 'worker.js', 'ita.traineddata', 'eng.traineddata']) {
      expect(carried(name), name).toBe(true);
    }
  });

  it('is decided by a real SIMD test: Node runs SIMD, so the SIMD core', () => {
    expect(coreFile()).toBe('tesseract-core-simd-lstm.wasm.js');
  });
});
