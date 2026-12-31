/** Signatures made by LibreOffice itself, on an OpenDocument text and a PDF, checked by GRT. */

import { describe, it, expect, beforeAll } from 'vitest';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyOdfSignatures } from '../src/js/core/signatures/xml.js';
import { verifyPdfSignatures } from '../src/js/core/signatures/pdf.js';
import { unzip } from '../../../scripts/unzip.mjs';

const here = join(import.meta.dirname, 'signed');

const odf = (files) => verifyOdfSignatures((p) => files.get(p) ?? null, [...files.keys()]);

describe('signatures made by LibreOffice', () => {
  beforeAll(() => {
    globalThis.DOMParser = new JSDOM('').window.DOMParser;
  });

  it('reads the signature of an OpenDocument text as intact, from an untrusted signer', async () => {
    const files = unzip(readFileSync(join(here, 'lo-signed.odt')));
    const [result, ...rest] = await odf(files);
    expect(rest).toEqual([]);
    expect(result.signer).toBe('GRT Signature Test');
    expect(result.intact).toBe(true);
    expect(result.trusted).toBe(false);
    expect(result.covered).toContain('content.xml');
    expect(result.signingTime?.getUTCFullYear()).toBe(2026);
  });

  it('names a changed paragraph in the OpenDocument text', async () => {
    const files = unzip(readFileSync(join(here, 'lo-signed.odt')));
    const content = new TextDecoder().decode(files.get('content.xml'));
    files.set('content.xml', new TextEncoder().encode(content.replace('for GRT', 'for GRX')));
    const [result] = await odf(files);
    expect(result.intact).toBe(false);
    expect(result.problems.join(' ')).toMatch(/content\.xml was changed/);
  });

  it('reads the signature of a PDF as intact and covering the whole file', async () => {
    const [result, ...rest] = await verifyPdfSignatures(new Uint8Array(readFileSync(join(here, 'lo-signed.pdf'))));
    expect(rest).toEqual([]);
    expect(result.signer).toBe('GRT Signature Test');
    expect(result.intact).toBe(true);
    expect(result.whole).toBe(true);
    expect(result.trusted).toBe(false);
  });

  it('finds a PDF changed inside its signed bytes', async () => {
    const bytes = new Uint8Array(readFileSync(join(here, 'lo-signed.pdf')));
    const at = Buffer.from(bytes).indexOf('/Producer');
    bytes[at + 1] = 'p'.charCodeAt(0);
    const [result] = await verifyPdfSignatures(bytes);
    expect(result.intact).toBe(false);
  });
});
