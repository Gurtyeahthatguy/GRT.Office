// @vitest-environment jsdom
/** Sign Existing PDF: key files opened, PDFs signed after their last byte, and the earlier signatures left valid. */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, PDFName } from '../src/vendor/pdf-lib.esm.js';
import { openP12 } from '../src/js/core/signatures/pkcs12.js';
import { signPdf } from '../src/js/core/signatures/pdf-sign.js';
import { verifyPdfSignatures } from '../src/js/core/signatures/pdf.js';
import { tripleDesDecrypt, rc2Decrypt } from '../src/js/core/signatures/legacy-ciphers.js';
import { signExistingPdf } from '../src/js/core/signatures/sign-ui.js';

const here = join(import.meta.dirname, 'signed');
const key = (name) => new Uint8Array(readFileSync(join(here, name)));
const PASSWORD = 'test-password';
const hex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));

async function blankPdf(useObjectStreams) {
  const doc = await PDFDocument.create();
  doc.addPage([200, 200]);
  doc.addPage([200, 200]);
  return doc.save({ useObjectStreams });
}

describe('older ciphers of key files', () => {
  it('decrypts Triple DES and RC2 as OpenSSL encrypts them', () => {
    expect(tripleDesDecrypt(
      hex('af22ba9d902d8ede015d2e2e0051e28ac5f435078406eeff110dd79f6ffa0928f9f9642583d515a7'),
      hex('3ab59010e4fe38cde229363b9cbe822d6b51bef54ec10b52'), hex('d931cd0ae6b9ab4f'),
    )).toEqual(hex('719881eddae20da14a95861239ba9a65a1d9d11e613636ac1e7c390826fe19166496a51b3e'));
    expect(rc2Decrypt(
      hex('4ade732c22d73f37f0de2426dd488f52d72052c5c69a78a2700c32e166663637'), hex('653bd6593e'), hex('9d954ed391491438'), 40,
    )).toEqual(hex('7d68008131b9e0fbaf2da3b0edc94cfc6fc667e520ec71f9e10c59860d'));
    expect(rc2Decrypt(
      hex('c8a1e532b95f381b00f6ffa69294b16f16831832401c2819107339fd31e6d6ca'), hex('97e6b921b6ec691576d86d0a0195252a'), hex('fdd0af484242e872'), 128,
    )).toEqual(hex('7416b8e2b61cc0e0f95cd03582638d05f42e33bf9ca24c5b9aaacc1c30'));
  });
});

describe('key files', () => {
  it('opens AES, RC2 and Triple DES files, with RSA and elliptic curve keys that cannot be read back', async () => {
    for (const [file, name, kind] of [['sign-rsa.p12', 'GRT Sign Test', 'RSASSA-PKCS1-v1_5'], ['sign-legacy.p12', 'GRT Sign Test', 'RSASSA-PKCS1-v1_5'], ['sign-ec.p12', 'GRT Sign Test EC', 'ECDSA']]) {
      const signer = await openP12(key(file), PASSWORD);
      expect(signer.signer).toBe(name);
      expect(signer.algorithm.name).toBe(kind);
      expect(signer.key.extractable).toBe(false);
    }
  });

  it('refuses a wrong password and a file that is not a key file, in plain words', async () => {
    await expect(openP12(key('sign-rsa.p12'), 'wrong')).rejects.toThrow('The password is wrong');
    await expect(openP12(key('sign-legacy.p12'), '')).rejects.toThrow('The password is wrong');
    await expect(openP12(new TextEncoder().encode('not a key file at all'), PASSWORD)).rejects.toThrow('not a .p12 key file');
  });
});

describe('signing a PDF', () => {
  it('signs PDFs with a table or a stream of cross-references, and a second signature keeps the first valid', async () => {
    for (const streams of [false, true]) {
      const pdf = await blankPdf(streams);
      const signer = await openP12(key('sign-rsa.p12'), PASSWORD);
      const once = await signPdf(pdf, signer);
      expect(once.subarray(0, pdf.length)).toEqual(pdf);
      const twice = await signPdf(once, await openP12(key('sign-ec.p12'), PASSWORD));
      const results = await verifyPdfSignatures(twice, []);
      expect(results.map((r) => [r.signer, r.intact, r.whole])).toEqual([['GRT Sign Test', true, false], ['GRT Sign Test EC', true, true]]);
      const reread = await PDFDocument.load(twice);
      expect(reread.getPageCount()).toBe(2);
      expect(reread.getForm().getFields().map((f) => f.getName())).toEqual(['Signature1', 'Signature2']);
    }
  });

  it('keeps a signature LibreOffice made valid beside the new one', async () => {
    const pdf = new Uint8Array(readFileSync(join(here, 'lo-signed.pdf')));
    const signed = await signPdf(pdf, await openP12(key('sign-legacy.p12'), PASSWORD));
    const results = await verifyPdfSignatures(signed, []);
    expect(results.map((r) => [r.signer, r.intact])).toEqual([['GRT Signature Test', true], ['GRT Sign Test', true]]);
  });

  it('writes no time, and a changed byte breaks the signature', async () => {
    const signed = await signPdf(await blankPdf(false), await openP12(key('sign-rsa.p12'), PASSWORD));
    const text = new TextDecoder('latin1').decode(signed);
    expect(text).not.toMatch(/\/M\s*\(D:/);
    const [result] = await verifyPdfSignatures(signed, []);
    expect(result.signingTime).toBe(null);
    const broken = signed.slice();
    broken[40] ^= 1;
    expect((await verifyPdfSignatures(broken, []))[0].intact).toBe(false);
  });

  it('refuses an encrypted PDF and one certified against changes', async () => {
    const encrypted = new Uint8Array(readFileSync(join(import.meta.dirname, '../../../core/grt-container/tests/fixtures/encrypted/pdf-aes128.pdf')));
    const signer = await openP12(key('sign-rsa.p12'), PASSWORD);
    await expect(signPdf(encrypted, signer)).rejects.toThrow('encrypted');
    const doc = await PDFDocument.create();
    doc.addPage();
    const sig = doc.context.obj({ Type: 'Sig', Reference: [{ TransformMethod: 'DocMDP', TransformParams: { P: 1 } }] });
    doc.catalog.set(PDFName.of('Perms'), doc.context.obj({ DocMDP: doc.context.register(sig) }));
    await expect(signPdf(await doc.save(), signer)).rejects.toThrow('certified by its author');
  });
});

describe('the Sign Existing PDF window', () => {
  beforeEach(() => {
    document.body.innerHTML = `<div id="overlay" class="hidden"><div id="panel"><h2 id="panel-title"></h2><div id="panel-body"></div>
      <div class="actions"><button id="panel-cancel"></button><button id="panel-confirm"></button></div></div></div>`;
  });

  /** Clicks a panel's button once it is there. */
  async function press(selector) {
    await vi.waitFor(() => { if (!document.querySelector(selector)) throw new Error(`no ${selector}`); });
    document.querySelector(selector).click();
  }

  it('asks again after a wrong password, then saves a signed copy beside the PDF', async () => {
    const pdf = await blankPdf(false);
    const files = new Map([['/docs/letter.pdf', pdf], ['/keys/me.p12', key('sign-rsa.p12')]]);
    const written = new Map();
    const toast = vi.fn();
    const saveAs = vi.fn(async (path) => path);
    const done = signExistingPdf({
      pickToOpen: vi.fn().mockResolvedValueOnce('/docs/letter.pdf').mockResolvedValueOnce('/keys/me.p12'),
      pickToSave: saveAs,
      readBytes: async (path) => files.get(path).slice(),
      writeBytes: async (path, bytes) => { written.set(path, bytes); },
      toast,
    });
    await press('[data-choice="key"]');
    await vi.waitFor(() => { if (!document.querySelector('[data-field="password"]')) throw new Error('no field'); });
    document.querySelector('[data-field="password"]').value = 'wrong';
    await press('#panel-confirm');
    await vi.waitFor(() => { if (!document.querySelector('.problem')) throw new Error('no problem'); });
    expect(document.querySelector('.problem').textContent).toContain('The password is wrong');
    document.querySelector('[data-field="password"]').value = PASSWORD;
    await press('#panel-confirm');
    expect(await done).toBe('/docs/letter (signed).pdf');
    expect(saveAs.mock.calls[0][0]).toBe('/docs/letter (signed).pdf');
    const [result] = await verifyPdfSignatures(written.get('/docs/letter (signed).pdf'), []);
    expect(result.intact && result.whole).toBe(true);
    expect(toast).toHaveBeenCalledWith('Signed by GRT Sign Test: letter (signed).pdf');
  });
});
