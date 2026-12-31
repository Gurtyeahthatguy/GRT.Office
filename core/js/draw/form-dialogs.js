/** Tools › Forms for a drawing: a control's properties, the forms, the Form Navigator and the activation order, for any program's controls. */

import { showPanel, showChoice, readFields, escapeHtml } from '../panel.js';
import { CONTROL_TYPES } from './controls.js';

const field = (label, name, value, type = 'text') => `<label>${label}<input type="${type}" data-field="${name}" value="${escapeHtml(value ?? '')}"${type === 'number' ? ' step="any"' : ''}></label>`;
const check = (label, name, on) => `<label class="inline"><input type="checkbox" data-field="${name}"${on ? ' checked' : ''}> ${label}</label>`;
const formOf = (o) => o.control.form || 'Form';

/**
 * @typedef {Object} FormsHost
 * @property {() => ?Object} chosen the control chosen
 * @property {() => Object[]} controls the controls of the page or sheet
 * @property {(id: string, fields: Object) => void} update
 * @property {(id: string) => void} select
 * @property {(id: string) => void} remove
 * @property {(ids: string[]) => void} order the controls in Tab's order
 * @property {() => Object[]} forms the forms, each a name and its settings
 * @property {(list: Object[]) => void} setForms
 */

/** Control Properties: what the chosen control shows and how it behaves; GRT runs no macro, so no event is offered. */
export async function controlProperties(host, toast) {
  const o = host.chosen();
  if (!o) { toast('Choose a control first, in design mode'); return false; }
  const c = o.control;
  const t = c.type;
  const names = [...new Set([...host.forms().map((f) => f.name), formOf(o)])];
  const parts = [
    `<p class="hint">${escapeHtml(CONTROL_TYPES[t])}</p>`,
    field('Name', 'name', c.name),
    ['label', 'checkbox', 'radio', 'group'].includes(t) || c.label !== undefined ? field('Label', 'label', c.label) : '',
    ['list', 'combo'].includes(t) ? `<label>List entries, one a line<textarea data-field="entries" rows="4">${escapeHtml((c.entries ?? []).join('\n'))}</textarea></label>` : '',
    ['list', 'combo'].includes(t) ? check('Dropdown', 'dropdown', c.dropdown) : '',
    ['text', 'pattern', 'formatted', 'date', 'time', 'combo', 'file', 'list'].includes(t) ? field('Default value', 'default', c.default ?? '') : '',
    t === 'radio' ? field('Group name', 'group', c.group) + field('Reference value', 'refValue', c.refValue) : '',
    ['checkbox', 'radio'].includes(t) ? check('Selected by default', 'defaultState', c.defaultState) : '',
    ['spin', 'scroll', 'number', 'currency'].includes(t) ? field('Minimum', 'min', c.min, 'number') + field('Maximum', 'max', c.max, 'number') + field('Step', 'step', c.step, 'number') : '',
    ['number', 'currency'].includes(t) ? field('Decimals', 'decimals', c.decimals, 'number') : '',
    t === 'currency' ? field('Currency symbol', 'symbol', c.symbol) : '',
    t === 'pattern' ? field('Edit mask (L literal, A letter, N digit, X any)', 'mask', c.mask) + field('Literal mask', 'literal', c.literal) : '',
    t === 'text' ? check('Multiline', 'multiline', c.multiline) + check('Password characters', 'password', c.password) + field('Maximum length', 'maxLength', c.maxLength ?? '', 'number') : '',
    `<label>Form<select data-field="form">${names.map((n) => `<option${n === formOf(o) ? ' selected' : ''}>${escapeHtml(n)}</option>`).join('')}</select></label>`,
    field('Help text', 'help', c.help),
    field('Tab order', 'tabIndex', c.tabIndex, 'number'),
    check('Enabled', 'enabled', c.enabled) + check('Read-only', 'readOnly', c.readOnly) + check('Printable', 'printable', c.printable),
  ];
  if (!(await showPanel('Control Properties', parts.join(''), 'OK'))) return false;
  const f = readFields();
  const number = (v) => (v === '' || v === undefined ? undefined : Number(v));
  host.update(o.id, {
    ...f, min: number(f.min), max: number(f.max), step: number(f.step), decimals: number(f.decimals), tabIndex: number(f.tabIndex),
    maxLength: f.maxLength ? Math.round(Number(f.maxLength)) : undefined,
    ...(typeof f.entries === 'string' ? { entries: f.entries.split('\n').map((x) => x.trim()).filter(Boolean) } : {}),
  });
  return true;
}

/** Form Properties: each form's name, where Tab goes after its last control, and where a submission would go, kept and never sent. */
export async function formProperties(host) {
  const list = host.forms().length ? [...host.forms()] : [{ name: 'Form' }];
  const cycle = (f, i) => `<label>Cycle<select data-field="cycle${i}">${[['', 'Default'], ['records', 'All records'], ['current', 'Active record'], ['page', 'Current page']].map(([v, l]) => `<option value="${v}"${(f.cycle ?? '') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const rows = list.map((f, i) => `<div class="field-grid">${field('Name', `name${i}`, f.name)}${cycle(f, i)}${field('Submission URL', `action${i}`, f.action ?? '')}</div>`).join('');
  const choice = await showChoice('Form Properties', `${rows}<div class="field-grid">${field('New form', 'newName', '')}</div>
    <p class="hint">GRT keeps where a form would be sent, as the file has it, and never sends one.</p>`, [
    { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
  ]);
  if (choice !== 'ok') return false;
  const f = readFields();
  const next = list.map((x, i) => ({ ...x, name: String(f[`name${i}`] ?? '').trim(), cycle: f[`cycle${i}`] || undefined, action: String(f[`action${i}`] ?? '').trim() || undefined }));
  if (String(f.newName ?? '').trim()) next.push({ name: String(f.newName).trim() });
  host.setForms(next.filter((x) => x.name), list.map((x) => x.name));
  return true;
}

/** Form Navigator: the forms and the controls in each, to choose one or delete it. */
export async function formNavigator(host) {
  const controls = host.controls();
  const names = [...new Set([...host.forms().map((f) => f.name), ...controls.map(formOf)])];
  const tree = names.map((n) => `<li><strong>${escapeHtml(n)}</strong><ul>${controls.filter((o) => formOf(o) === n).map((o) => `<li><label class="inline"><input type="radio" name="nav" data-field="pick" value="${escapeHtml(o.id)}"> ${escapeHtml(o.control.name)} <em>${escapeHtml(CONTROL_TYPES[o.control.type])}</em></label></li>`).join('')}</ul></li>`).join('');
  const choice = await showChoice('Form Navigator', controls.length ? `<ul class="form-tree">${tree}</ul>` : '<p>This page has no form controls.</p>', [
    { id: 'delete', label: 'Delete' }, { id: 'close', label: 'Close' }, { id: 'select', label: 'Select', primary: true },
  ]);
  const id = readFields().pick;
  if (!id || !['select', 'delete'].includes(choice)) return;
  if (choice === 'select') host.select(id); else host.remove(id);
}

/** Activation Order: the controls in the order Tab goes through them, moved up or down, or sorted by where they stand. */
export async function activationOrder(host, toast) {
  const all = () => host.controls();
  let order = [...all()].filter((o) => !['label', 'group'].includes(o.control.type)).sort((a, b) => (a.control.tabIndex ?? 0) - (b.control.tabIndex ?? 0)).map((o) => o.id);
  if (!order.length) { toast('This page has no controls to go through'); return; }
  const nameOf = (id) => all().find((o) => o.id === id)?.control.name ?? id;
  for (;;) {
    const choice = await showChoice('Tab Order', `<ol>${order.map((id) => `<li><label class="inline"><input type="radio" name="order" data-field="pick" value="${escapeHtml(id)}"> ${escapeHtml(nameOf(id))}</label></li>`).join('')}</ol>`, [
      { id: 'up', label: 'Move Up' }, { id: 'down', label: 'Move Down' }, { id: 'auto', label: 'Automatic Sort' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
    ]);
    if (choice === 'ok') { host.order(order); return; }
    if (choice === 'auto') {
      const at = new Map(all().map((o) => [o.id, o]));
      order = [...order].sort((a, b) => (at.get(a).y - at.get(b).y) || (at.get(a).x - at.get(b).x));
      continue;
    }
    if (choice !== 'up' && choice !== 'down') return;
    const id = readFields().pick;
    const from = order.indexOf(id);
    const to = from + (choice === 'up' ? -1 : 1);
    if (from < 0 || to < 0 || to >= order.length) continue;
    [order[from], order[to]] = [order[to], order[from]];
  }
}
