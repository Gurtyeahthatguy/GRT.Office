/** The Form menu's panels: a control's properties, the sheet's forms, the Form Navigator, the activation order and Add Field. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { CONTROL_TYPES } from './core/draw/controls.js';
import { resolve } from './forms.js';

const field = (label, name, value, type = 'text') => `<label>${label}<input type="${type}" data-field="${name}" value="${escapeHtml(value ?? '')}"${type === 'number' ? ' step="any"' : ''}></label>`;
const check = (label, name, on) => `<label class="inline"><input type="checkbox" data-field="${name}"${on ? ' checked' : ''}> ${label}</label>`;

/** Form › Control Properties: what the chosen control is linked to and how it behaves. */
export async function controlPropertiesDialog(forms, toast, sheet) {
  const o = forms.chosen();
  if (!o) { toast('Choose a control first, in design mode'); return; }
  const c = o.control;
  const t = c.type;
  const formNames = [...new Set([...(sheet.sheet.forms ?? []).map((f) => f.name), c.form || 'Form'])];
  const parts = [
    `<p class="hint">${escapeHtml(CONTROL_TYPES[t])}</p>`,
    field('Name', 'name', c.name),
    ['label', 'checkbox', 'radio', 'group', 'image'].includes(t) || c.label !== undefined ? field('Label', 'label', c.label) : '',
    !['label', 'group', 'navigation', 'table'].includes(t) ? field('Linked cell', 'link', c.link, 'text') : '',
    ['list', 'combo', 'table'].includes(t) ? field('Source cell range', 'source', c.source) : '',
    t === 'list' ? `<label>Contents of the linked cell<select data-field="linkage"><option value="text"${c.linkage !== 'position' ? ' selected' : ''}>The selected entry</option><option value="position"${c.linkage === 'position' ? ' selected' : ''}>Its position in the list</option></select></label>` : '',
    ['list', 'combo'].includes(t) ? check('Dropdown', 'dropdown', c.dropdown) : '',
    t === 'radio' ? field('Group name', 'group', c.group) + field('Reference value', 'refValue', c.refValue) : '',
    ['checkbox', 'radio'].includes(t) ? check('Selected by default', 'state', c.state) : '',
    ['spin', 'scroll', 'number', 'currency'].includes(t) ? field('Minimum', 'min', c.min, 'number') + field('Maximum', 'max', c.max, 'number') : '',
    ['spin', 'scroll'].includes(t) ? field('Step', 'step', c.step, 'number') : '',
    t === 'scroll' ? check('Vertical', 'vertical', c.vertical) : '',
    ['number', 'currency'].includes(t) ? field('Decimals', 'decimals', c.decimals, 'number') : '',
    t === 'currency' ? field('Currency symbol', 'symbol', c.symbol) : '',
    t === 'pattern' ? field('Edit mask (L literal, A letter, N digit, X any)', 'mask', c.mask) + field('Literal mask', 'literal', c.literal) : '',
    t === 'text' ? check('Multiline', 'multiline', c.multiline) + check('Password characters', 'password', c.password) + field('Maximum length', 'maxLength', c.maxLength ?? '', 'number') : '',
    `<label>Form<select data-field="form">${formNames.map((n) => `<option${n === (c.form || 'Form') ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select></label>`,
    !['label', 'group', 'navigation', 'table', 'image'].includes(t) ? field('Data field (a heading of the form’s cells)', 'field', c.field) : '',
    field('Help text', 'help', c.help),
    field('Tab order', 'tabIndex', c.tabIndex, 'number'),
    check('Enabled', 'enabled', c.enabled) + check('Read-only', 'readOnly', c.readOnly) + check('Printable', 'printable', c.printable),
  ];
  const ok = await showPanel('Control Properties', parts.join(''), 'OK');
  if (!ok) return;
  const f = readFields();
  const number = (v) => (v === '' || v === undefined ? undefined : Number(v));
  const link = String(f.link ?? '').trim();
  if (link && !resolve(sheet.model, sheet.sheetId, link)) { toast('That linked cell is not a cell'); return; }
  forms.update(o.id, {
    ...f, min: number(f.min), max: number(f.max), step: number(f.step), decimals: number(f.decimals), tabIndex: number(f.tabIndex),
    maxLength: f.maxLength ? Math.round(Number(f.maxLength)) : undefined,
  });
}

/** Form › Form Properties: the sheet's forms, each a name and the cells its records come from, headings first. */
export async function formPropertiesDialog(sheet, toast) {
  const list = [...(sheet.sheet.forms ?? [])];
  if (!list.length) list.push({ name: 'Form' });
  const rows = list.map((f, i) => `<div class="field-grid">${field('Name', `name${i}`, f.name)}${field('Cells of the records', `source${i}`, f.source ?? '')}</div>`).join('');
  const choice = await showChoice('Form Properties', `${rows}<div class="field-grid">${field('New form', 'newName', '')}${field('Its cells', 'newSource', '')}</div>
    <p class="hint">The first row of the cells holds the field names; the Navigation Bar goes through the rows under it.</p>`, [
    { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
  ]);
  if (choice !== 'ok') return;
  const f = readFields();
  const next = list.map((x, i) => ({ name: String(f[`name${i}`] ?? '').trim(), source: String(f[`source${i}`] ?? '').trim().toUpperCase() || undefined }));
  if (String(f.newName ?? '').trim()) next.push({ name: String(f.newName).trim(), source: String(f.newSource ?? '').trim().toUpperCase() || undefined });
  for (const x of next) if (x.source && !resolve(sheet.model, sheet.sheetId, x.source)) { toast(`${x.source} is not a block of cells`); return; }
  sheet.setForms(next.filter((x) => x.name));
}

/** Form › Form Navigator: the forms and the controls in each, to choose one or delete it. */
export async function formNavigatorDialog(forms, sheet) {
  const controls = forms.controls();
  const names = [...new Set([...(sheet.sheet.forms ?? []).map((f) => f.name), ...controls.map((o) => o.control.form || 'Form')])];
  const tree = names.map((n) => `<li><strong>${escapeHtml(n)}</strong><ul>${controls.filter((o) => (o.control.form || 'Form') === n).map((o) => `<li><label class="inline"><input type="radio" name="nav" data-field="pick" value="${escapeHtml(o.id)}"> ${escapeHtml(o.control.name)} <em>${escapeHtml(CONTROL_TYPES[o.control.type])}</em></label></li>`).join('')}</ul></li>`).join('');
  const choice = await showChoice('Form Navigator', controls.length ? `<ul class="form-tree">${tree}</ul>` : '<p>This sheet has no form controls.</p>', [
    { id: 'delete', label: 'Delete' }, { id: 'close', label: 'Close' }, { id: 'select', label: 'Select', primary: true },
  ]);
  const id = readFields().pick;
  if (!id || !['select', 'delete'].includes(choice)) return;
  if (choice === 'select') forms.select(id);
  else forms.remove(id);
}

/** Form › Activation Order: the controls in the order Tab goes through them, moved up or down. */
export async function activationOrderDialog(forms, toast) {
  let order = forms.controls().filter((o) => !['label', 'group'].includes(o.control.type)).map((o) => o.id);
  if (!order.length) { toast('This sheet has no controls to go through'); return; }
  const nameOf = (id) => forms.controls().find((o) => o.id === id)?.control.name ?? id;
  for (;;) {
    const choice = await showChoice('Tab Order', `<ol>${order.map((id) => `<li><label class="inline"><input type="radio" name="order" data-field="pick" value="${escapeHtml(id)}"> ${escapeHtml(nameOf(id))}</label></li>`).join('')}</ol>`, [
      { id: 'up', label: 'Move Up' }, { id: 'down', label: 'Move Down' }, { id: 'auto', label: 'Automatic Sort' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
    ]);
    if (choice === 'ok') { forms.order(order); return; }
    if (choice === 'auto') { order = [...order].sort((a, b) => { const x = forms.controls().find((o) => o.id === a); const y = forms.controls().find((o) => o.id === b); return (x.y - y.y) || (x.x - y.x); }); continue; }
    if (choice !== 'up' && choice !== 'down') return;
    const id = readFields().pick;
    const at = order.indexOf(id);
    const to = at + (choice === 'up' ? -1 : 1);
    if (at < 0 || to < 0 || to >= order.length) continue;
    [order[at], order[to]] = [order[to], order[at]];
  }
}

/** Form › Add Field: a text box for one of the fields of a form's cells, showing the record the form is on. */
export async function addFieldDialog(forms, sheet, toast) {
  const withSource = (sheet.sheet.forms ?? []).filter((f) => f.source);
  if (!withSource.length) { toast('Give a form its cells first, in Form Properties'); return; }
  const options = [];
  for (const f of withSource) {
    const at = resolve(sheet.model, sheet.sheetId, f.source);
    if (!at) continue;
    for (let c = at.left; c <= at.right; c += 1) {
      const head = at.sheet.valueAt(at.top, c);
      if (head !== null && head !== '') options.push({ form: f.name, field: String(head) });
    }
  }
  if (!options.length) { toast('The forms’ cells have no headings'); return; }
  const ok = await showPanel('Add Field', `<label>Field<select data-field="pick">${options.map((x, i) => `<option value="${i}">${escapeHtml(x.form)}: ${escapeHtml(x.field)}</option>`).join('')}</select></label>
    ${check('Add a label with its name', 'label', true)}`, 'Add');
  if (!ok) return;
  const f = readFields();
  const picked = options[Number(f.pick)];
  if (!picked) return;
  if (f.label) {
    const labelId = forms.insert('label');
    forms.update(labelId, { label: picked.field, form: picked.form });
    sheet.select(sheet.active.row, sheet.active.col + 1);
  }
  const id = forms.insert('text');
  forms.update(id, { form: picked.form, field: picked.field, name: picked.field.replace(/\W+/g, '') || 'Field' });
}
