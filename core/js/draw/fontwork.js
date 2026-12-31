/** Insert › Fontwork: text set along a curve, kept as a shape with its text so it stays editable. */

import { showPanel, readFields, escapeHtml } from '../panel.js';

/** The curves the text can follow, as the dialog names them. */
export const FONTWORK_SHAPES = { sinusoid: 'A wave', 'block-arc': 'An arch', circle: 'A circle', rectangle: 'A straight line' };

/** The Fontwork drawing for some text along a curve, at the size its text asks for. */
export function fontworkObject({ text, shape }) {
  const along = FONTWORK_SHAPES[shape] ? shape : 'sinusoid';
  const w = Math.max(160, Math.min(900, String(text).length * 22));
  return { kind: 'shape', shape: along, w, h: along === 'circle' ? w : w / 3, rotation: 0, fillLook: { type: 'none' }, line: { color: '#2a6099', width: 2 }, text: String(text), textPath: true, name: 'Fontwork' };
}

/** Asks for the text and the curve; null when the dialog is closed or the text is empty. */
export async function fontworkDialog({ text = 'Fontwork', shape = 'sinusoid', toast = () => {} } = {}) {
  const found = await showPanel('Fontwork', `<label class="field"><span>Text</span><input type="text" data-field="text" maxlength="500" value="${escapeHtml(text)}"></label>
    <label class="field"><span>Along</span><select data-field="shape">${Object.entries(FONTWORK_SHAPES).map(([v, l]) => `<option value="${v}"${v === shape ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`, 'Insert');
  if (!found) return null;
  const f = readFields();
  const typed = String(f.text ?? '').trim();
  if (!typed) { toast('Type the text first'); return null; }
  return { text: typed, shape: FONTWORK_SHAPES[f.shape] ? f.shape : 'sinusoid' };
}
