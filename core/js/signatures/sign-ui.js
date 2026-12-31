/** File › Digital Signatures › Sign Existing PDF: a PDF chosen, a .p12 key file opened with its password, a signed copy saved. */

import { showPanel, showChoice, readFields, escapeHtml } from '../panel.js';
import { openP12 } from './pkcs12.js';
import { verifyPdfSignatures } from './pdf.js';
import { signatureLine } from './ui.js';

export const PDF_FILTER = [{ name: 'PDF document', extensions: ['pdf'] }];
export const KEY_FILTER = [{ name: 'Key file', extensions: ['p12', 'pfx'] }];
const MAX_KEY_FILE = 1024 * 1024;

const baseName = (path) => String(path).split(/[\\/]/).pop();
const signedName = (path) => String(path).replace(/(\.pdf)?$/i, ' (signed).pdf');

/** The password of the key file, asked until it opens the file or the person gives up; never kept. */
async function openKey(bytes, name) {
  let problem = '';
  for (;;) {
    const ok = await showPanel('Key file password', `<p class="fp-note" style="margin-top:0">The password of ${escapeHtml(name)}.
      GRT does not keep it, and the key stays in memory only until the PDF is signed.</p>
      <label>Password<input type="password" data-field="password" autocomplete="off"></label>
      ${problem ? `<p class="problem">${escapeHtml(problem)}</p>` : ''}`, 'Sign');
    if (!ok) return null;
    const { password } = readFields();
    try {
      return await openP12(bytes, password ?? '');
    } catch (error) {
      if (!error?.grt || !/password/i.test(error.message)) throw error;
      problem = error.message;
    }
  }
}

/**
 * Signs a PDF the person chooses and saves the signed copy where they say.
 * @param {{pickToOpen: (filters: Object[], title: string) => Promise<?string>, pickToSave: (path: string, filters: Object[], title: string) => Promise<?string>, readBytes: (path: string) => Promise<Uint8Array>, writeBytes: (path: string, bytes: Uint8Array) => Promise<void>, trusted?: () => Uint8Array[], toast: (text: string) => void}} host
 * @returns {Promise<?string>} where the signed copy went
 */
export async function signExistingPdf(host) {
  const pdfPath = await host.pickToOpen(PDF_FILTER, 'The PDF to sign');
  if (!pdfPath) return null;
  const pdf = new Uint8Array(await host.readBytes(pdfPath));
  const earlier = await verifyPdfSignatures(pdf, host.trusted?.() ?? []).catch(() => []);
  const choice = await showChoice('Sign Existing PDF', `<p>${escapeHtml(baseName(pdfPath))}${earlier.length
    ? `, already signed:</p><ul class="problem-list">${earlier.map((s) => `<li>${escapeHtml(signatureLine(s))}</li>`).join('')}</ul>`
    : ', with no signature yet.</p>'}
    <p class="fp-note">The signature comes from a key file, .p12 or .pfx, with its certificate. It is added after
    the last byte of the PDF, so the file as it is, and every signature on it, stays valid. The signature has no box
    on the page and no time: GRT asks no time server, as it never opens the network.</p>`, [
    { id: 'cancel', label: 'Cancel' },
    { id: 'key', label: 'Choose Key File…', primary: true },
  ]);
  if (choice !== 'key') return null;
  const keyPath = await host.pickToOpen(KEY_FILTER, 'The key file to sign with');
  if (!keyPath) return null;
  const keyBytes = new Uint8Array(await host.readBytes(keyPath));
  if (keyBytes.length > MAX_KEY_FILE) throw new Error('That file is too large to be a key file');
  let signer = await openKey(keyBytes, baseName(keyPath));
  keyBytes.fill(0);
  if (!signer) return null;
  let signed;
  try {
    // pdf-lib is loaded when a PDF is signed, not when the window opens.
    const { signPdf } = await import('./pdf-sign.js');
    signed = await signPdf(pdf, signer);
  } finally {
    signer = null;
  }
  // The copy is checked as any signed PDF is before it is offered, so a fault never leaves as a signature.
  const results = await verifyPdfSignatures(signed, host.trusted?.() ?? []);
  const mine = results[results.length - 1];
  if (results.length !== earlier.length + 1 || !mine?.intact || !mine.whole) throw new Error('GRT could not sign that PDF correctly, so nothing was saved');
  const target = await host.pickToSave(signedName(pdfPath), PDF_FILTER, 'Save the signed PDF');
  if (!target) return null;
  const path = /\.pdf$/i.test(target) ? target : `${target}.pdf`;
  await host.writeBytes(path, signed);
  host.toast(`Signed by ${mine.signer ?? "the key's owner"}: ${baseName(path)}`);
  return path;
}
