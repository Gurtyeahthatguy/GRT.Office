/** Insert › OLE Object › QR and Barcode: the text, the kind, the error correction and the border, drawn as a picture. */

import { showPanel, readFields, escapeHtml } from './panel.js';
import { qrSvg } from './qr.js';
import { code128Svg } from './barcode.js';

/**
 * Asks what the code should hold and gives it back drawn, or null.
 * @returns {Promise<?{svg: string, width: number, height: number, name: string, code: {type: string, text: string, level: string, border: number}}>}
 */
export async function barcodeDialog({ text = '', toast = () => {} } = {}) {
  const confirmed = await showPanel('QR and Barcode', `
    <label>URL or text<textarea data-field="text" rows="3" maxlength="2900">${escapeHtml(text)}</textarea></label>
    <div class="row">
      <label>Kind<select data-field="type"><option value="qr">QR code</option><option value="code128">Barcode (Code 128)</option></select></label>
      <label>Error correction<select data-field="level"><option value="L">Low (7%)</option><option value="M" selected>Medium (15%)</option><option value="Q">Quartile (25%)</option><option value="H">High (30%)</option></select></label>
      <label>Margin<input type="number" data-field="border" min="0" max="20" value="1"></label>
    </div>
    <p class="hint">The code is made here, from the text alone; nothing is fetched.</p>`, 'Insert');
  if (!confirmed) return null;
  const f = readFields();
  const value = String(f.text ?? '');
  if (!value.trim()) {
    toast('Type the text the code should hold');
    return null;
  }
  const border = Math.max(0, Math.min(20, Math.round(Number(f.border) || 0)));
  try {
    const svg = f.type === 'code128' ? code128Svg(value, { border: border * 4 }) : qrSvg(value, { level: f.level, border });
    const width = Number(/ width="(\d+)"/.exec(svg)[1]);
    const height = Number(/ height="(\d+)"/.exec(svg)[1]);
    // A QR code is drawn a little over an inch across, a barcode a little longer.
    const scale = f.type === 'code128' ? Math.min(1, 300 / width) : 160 / width;
    return { svg, width: width * scale, height: height * scale, name: f.type === 'code128' ? 'Barcode' : 'QR code', code: { type: f.type, text: value, level: f.level, border } };
  } catch (error) {
    toast(error.message, true);
    return null;
  }
}
