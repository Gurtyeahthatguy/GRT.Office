/** Signatures forged, moved or made by who may not make them are never called valid. */
import { it as test, expect, beforeAll } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { verifyPdfSignatures } from '../src/js/core/signatures/pdf.js';
import { createHash } from 'node:crypto';

const hasOpenssl = spawnSync('sh', ['-c', 'command -v openssl']).status === 0;
const it = test.skipIf(!hasOpenssl);
let dir;
const ssl = (...a) => execFileSync('openssl', a, { stdio: ['ignore', 'pipe', 'ignore'] });
const f = (n) => join(dir, n);
const der = (pem) => new Uint8Array(ssl('x509', '-in', f(pem), '-outform', 'DER'));

function shell(sub, words) {
  const zeros = '0'.repeat(40000);
  const body = ['%PDF-1.7',
    '1 0 obj << /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R] /SigFlags 3 >> >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [4 0 R] /Contents 6 0 R >> endobj',
    '4 0 obj << /Type /Annot /Subtype /Widget /FT /Sig /Rect [0 0 0 0] /V 5 0 R /T (Signature1) /P 3 0 R >> endobj',
    `6 0 obj << /Length ${words.length} >> stream\n${words}\nendstream endobj`,
    `5 0 obj << /Type /Sig /Filter /Adobe.PPKLite /SubFilter /${sub} /ByteRange [0 BBBBBBBBBB CCCCCCCCCC DDDDDDDDDD] /Contents <${zeros}> >> endobj`,
    'trailer << /Root 1 0 R >>', '%%EOF', ''].join('\n');
  const b = body.indexOf('<0000'); const c = body.indexOf('>', b) + 1; const d = body.length - c;
  const pad = (n) => String(n).padEnd(10, ' ');
  const text = body.replace('BBBBBBBBBB', pad(b)).replace('CCCCCCCCCC', pad(c)).replace('DDDDDDDDDD', pad(d));
  return { text, zeros, signed: Buffer.from(text.slice(0, b) + text.slice(c), 'latin1') };
}
const fill = (s, sig) => new Uint8Array(Buffer.from(s.text.replace(s.zeros, sig.toString('hex').padEnd(s.zeros.length, '0')), 'latin1'));
function sign(data, name, extra = []) {
  writeFileSync(f('d'), data);
  ssl('cms', '-sign', '-binary', '-in', f('d'), '-signer', f(`${name}.pem`), '-inkey', f(`${name}.key`), '-outform', 'DER', '-md', 'sha256', '-out', f('s'), ...extra);
  return readFileSync(f('s'));
}

beforeAll(() => {
  if (!hasOpenssl) return undefined;
  dir = mkdtempSync(join(tmpdir(), 'grt-sig-'));
  ssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', f('ca.key'), '-out', f('ca.pem'), '-days', '30', '-subj', '/CN=Autorita di prova', '-addext', 'basicConstraints=critical,CA:TRUE');
  const leaf = (name, cn, issuer) => {
    ssl('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', f(`${name}.key`), '-out', f(`${name}.csr`), '-subj', `/CN=${cn}`);
    writeFileSync(f('ext'), 'basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\nsubjectKeyIdentifier=hash\n');
    ssl('x509', '-req', '-in', f(`${name}.csr`), '-CA', f(`${issuer}.pem`), '-CAkey', f(`${issuer}.key`), '-CAcreateserial', '-days', '20', '-extfile', f('ext'), '-out', f(`${name}.pem`));
  };
  leaf('mario', 'Mario Rossi', 'ca');
  leaf('eve', 'Eve Qualunque', 'ca');
  leaf('fake', 'Mario Rossi', 'eve');
  return () => rmSync(dir, { recursive: true, force: true });
});

it('CANARY: a good signature is valid, and one over altered words is not', async () => {
  const s = shell('adbe.pkcs7.detached', '(I owe 100 euro) Tj');
  const pdf = fill(s, sign(s.signed, 'mario'));
  const [good] = await verifyPdfSignatures(pdf, [der('ca.pem')]);
  expect(good.intact && good.trusted).toBe(true);
  const bad = new Uint8Array(pdf); bad[Buffer.from(pdf).indexOf('100 euro')] = 0x39;
  expect((await verifyPdfSignatures(bad, [der('ca.pem')]))[0].intact).toBe(false);
});

it('an old signature over a digest breaks when the words change', async () => {
  const s = shell('adbe.pkcs7.sha1', '(I owe 100 euro) Tj');
  const pdf = fill(s, sign(createHash('sha1').update(s.signed).digest(), 'mario', ['-nodetach']));
  expect((await verifyPdfSignatures(pdf, [der('ca.pem')]))[0].intact).toBe(true);
  const bad = new Uint8Array(pdf); bad[Buffer.from(pdf).indexOf('100 euro')] = 0x39;
  const [r] = await verifyPdfSignatures(bad, [der('ca.pem')]);
  expect(r.intact).toBe(false);
});

it('a signature moved to a PDF with other words is not valid', async () => {
  const s = shell('adbe.pkcs7.detached', '(I owe 100 euro) Tj');
  const sig = sign(s.signed, 'mario');
  // Only the public parts: the signed bytes go back inside the CMS as its content.
  writeFileSync(f('sig'), sig);
  const enc = (tag, body) => { const n = body.length; const l = n < 128 ? [n] : n < 256 ? [0x81, n] : n < 65536 ? [0x82, n >> 8, n & 255] : [0x83, n >> 16, (n >> 8) & 255, n & 255]; return Buffer.concat([Buffer.from([tag, ...l]), body]); };
  const read = (buf, at) => { let l = buf[at + 1]; let h = 2; if (l & 0x80) { const k = l & 0x7f; l = 0; for (let i = 0; i < k; i += 1) l = l * 256 + buf[at + 2 + i]; h = 2 + k; } return { start: at + h, end: at + h + l }; };
  const kids = (buf) => { const r = read(buf, 0); const out = []; for (let p = r.start; p < r.end;) { const k = read(buf, p); out.push(buf.subarray(p, k.end)); p = k.end; } return out; };
  const [oid, wrap] = kids(sig); const [sd] = kids(wrap); const parts = kids(sd);
  const dataOid = kids(parts[2])[0];
  parts[2] = enc(0x30, Buffer.concat([dataOid, enc(0xa0, enc(0x04, s.signed))]));
  const forgedCms = enc(0x30, Buffer.concat([oid, enc(0xa0, enc(0x30, Buffer.concat(parts)))]));
  const other = shell('adbe.pkcs7.sha1', '(Mario gives Eve his house) Tj');
  const [r] = await verifyPdfSignatures(fill(other, forgedCms), [der('ca.pem')]);
  expect(r.intact).toBe(false);
});

it('a certificate signed by an ordinary person is not trusted', async () => {
  const s = shell('adbe.pkcs7.detached', '(forged by Eve) Tj');
  const pdf = fill(s, sign(s.signed, 'fake', ['-certfile', f('eve.pem')]));
  const [r] = await verifyPdfSignatures(pdf, [der('ca.pem')]);
  expect(r.trusted).toBe(false);
});

it('a signer named by key identifier is found after the authority', async () => {
  const s = shell('ETSI.CAdES.detached', '(good) Tj');
  const pdf = fill(s, sign(s.signed, 'mario', ['-keyid', '-certfile', f('ca.pem')]));
  const [r] = await verifyPdfSignatures(pdf, [der('ca.pem')]);
  expect(r.intact).toBe(true);
  expect(r.signer).toBe('Mario Rossi');
});

it('what is appended after signing is not covered', async () => {
  const s = shell('adbe.pkcs7.detached', '(I owe 100 euro) Tj');
  const pdf = fill(s, sign(s.signed, 'mario'));
  const more = new Uint8Array([...pdf, ...Buffer.from('\n6 0 obj << /Length 4 >> stream\n(XX) Tj\nendstream endobj\n%%EOF\n')]);
  const [r] = await verifyPdfSignatures(more, [der('ca.pem')]);
  expect(r.whole).toBe(false);
});
