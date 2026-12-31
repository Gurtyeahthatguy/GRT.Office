/**
 * Form controls in OpenDocument, as LibreOffice keeps them: office:forms holds the forms and their controls,
 * and a draw:control shape places each one. Cells are named as LibreOffice names them, Sheet1.A1.
 */

import { NS, kids, kid, attr, tag } from '../xml.js';
import { cleanControl, cleanFormSettings, RECORD_COMMANDS } from '../draw/controls.js';

export const FORMX = 'urn:openoffice:names:experimental:ooxml-odf-interop:xmlns:form:1.0';
const IMPL = 'ooo:com.sun.star.form.component.';

// Each type: the element it is written as and LibreOffice's component.
const ELEMENTS = {
  label: ['form:fixed-text', 'FixedText'], text: ['form:text', 'TextField'], checkbox: ['form:checkbox', 'CheckBox'],
  radio: ['form:radio', 'RadioButton'], list: ['form:listbox', 'ListBox'], combo: ['form:combobox', 'ComboBox'],
  formatted: ['form:formatted-text', 'FormattedField'], date: ['form:date', 'DateField'], time: ['form:time', 'TimeField'],
  number: ['form:formatted-text', 'NumericField'], currency: ['form:formatted-text', 'CurrencyField'], pattern: ['form:formatted-text', 'PatternField'],
  group: ['form:frame', 'GroupBox'], image: ['form:image-frame', 'DatabaseImageControl'], file: ['form:file', 'FileControl'],
  table: ['form:grid', 'GridControl'], navigation: ['form:generic-control', 'NavigationToolBar'], spin: ['form:value-range', 'SpinButton'],
  scroll: ['form:value-range', 'ScrollBar'], button: ['form:button', 'CommandButton'], imagebutton: ['form:image', 'ImageButton'],
};

/** LibreOffice's time of a time field, PT11H30M, as the field shows it, 11:30:00; a time already so is kept. */
export function fromOdfTime(text) {
  const m = /^PT(?:(\d{1,2})H)?(?:(\d{1,2})M)?(?:(\d{1,2})(?:\.\d+)?S)?$/.exec(String(text ?? ''));
  if (!m) return /^\d{2}:\d{2}(:\d{2})?$/.test(String(text ?? '')) ? String(text) : undefined;
  const two = (n) => String(Number(n ?? 0)).padStart(2, '0');
  return `${two(m[1])}:${two(m[2])}:${two(m[3])}`;
}

/** A time field's 11:30 or 11:30:00 as LibreOffice keeps it. */
export function toOdfTime(text) {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(text ?? ''));
  return m ? `PT${Number(m[1])}H${Number(m[2])}M${Number(m[3] ?? 0)}S` : null;
}

/** A button's action from its button type and its address: a record move LibreOffice names by a command, or an address to show before it is followed. */
function actionOf(node, losses) {
  const kind = attr(node, NS.form, 'button-type');
  const href = attr(node, NS.xlink, 'href') ?? '';
  if (kind === 'submit' || kind === 'reset') return { action: kind };
  if (kind !== 'url') return { action: 'none' };
  const record = Object.entries(RECORD_COMMANDS).find(([, command]) => command === href);
  if (record) return { action: record[0] };
  if (/^\.?uno:|^(vnd\.sun\.star\.script|macro):/i.test(href)) { losses?.add?.('Buttons that run LibreOffice commands or macros, left doing nothing'); return { action: 'none' }; }
  return { action: 'url', url: href };
}

/** The type a control element is, by its component first and its element after. */
function typeOf(node) {
  const impl = (attr(node, NS.form, 'control-implementation') ?? '').split('.').pop();
  const byImpl = Object.entries(ELEMENTS).find(([, [, name]]) => name === impl);
  if (byImpl) return byImpl[0];
  return { 'fixed-text': 'label', text: 'text', textarea: 'text', password: 'text', checkbox: 'checkbox', radio: 'radio', listbox: 'list', combobox: 'combo',
    'formatted-text': 'formatted', date: 'date', time: 'time', number: 'number', frame: 'group', 'image-frame': 'image', file: 'file', grid: 'table', 'value-range': 'scroll',
    button: 'button', image: 'imagebutton' }[node.localName] ?? null;
}

const quoted = (name) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) ? name : `'${String(name).replace(/'/g, "''")}'`);
const unquote = (name) => (/^'.*'$/.test(name) ? name.slice(1, -1).replace(/''/g, "'") : name);

/** LibreOffice's Sheet1.A1 or Sheet1.F1:Sheet1.F3 as GRT's A1 or F1:F3, the sheet named only when it is another. */
export function fromOdfRef(text, sheetName) {
  const parts = String(text ?? '').replace(/\$/g, '').split(':').map((p) => {
    const at = p.lastIndexOf('.');
    return at === -1 ? { sheet: null, cell: p } : { sheet: unquote(p.slice(0, at)), cell: p.slice(at + 1) };
  });
  if (!parts[0]?.cell || parts.some((p) => !/^[A-Z]{1,3}\d{1,7}$/i.test(p.cell))) return '';
  const sheet = parts[0].sheet;
  const cells = parts.map((p) => p.cell.toUpperCase()).join(':');
  return sheet && sheet !== sheetName ? `${/^[A-Za-z0-9_.]+$/.test(sheet) ? sheet : `'${sheet.replace(/'/g, "''")}'`}!${cells}` : cells;
}

/** GRT's A1 or Other!F1:F3 as LibreOffice names it. */
export function toOdfRef(text, sheetName) {
  const m = /^(?:('(?:[^']|'')+'|[^!]+)!)?([A-Z]{1,3}\d{1,7})(?::([A-Z]{1,3}\d{1,7}))?$/i.exec(String(text ?? ''));
  if (!m) return null;
  const sheet = quoted(m[1] ? unquote(m[1]) : sheetName);
  return m[3] ? `${sheet}.${m[2]}:${sheet}.${m[3]}` : `${sheet}.${m[2]}`;
}

function properties(node) {
  const out = {};
  for (const p of kids(kid(node, NS.form, 'properties'), NS.form, 'property')) {
    const name = attr(p, NS.form, 'property-name');
    out[name] = attr(p, NS.office, 'string-value') ?? attr(p, NS.office, 'value') ?? attr(p, NS.office, 'boolean-value');
  }
  return out;
}

/**
 * The forms of a sheet or a text and the controls in them, by the id their shapes name.
 * @returns {{forms: {name: string, source?: string, cycle?: string, action?: string, hidden?: Object[], data?: Object}[], controls: Map<string, Object>}}
 */
export function readOdfForms(table, sheetName, ctx = {}) {
  const forms = [];
  const controls = new Map();
  const visit = (form, depth) => {
    if (depth > 10 || forms.length >= 100) return;
    const props = properties(form);
    const name = attr(form, NS.form, 'name') ?? `Form${forms.length + 1}`;
    const source = fromOdfRef(props.GRTSourceRange ?? '', sheetName);
    const hidden = [];
    const record = { name, ...(source ? { source } : {}) };
    forms.push(record);
    if (kid(form, NS.office, 'event-listeners')) ctx.losses?.add?.('Macros bound to forms and their controls, left out: GRT runs no macros');
    for (const node of kids(form)) {
      if (node.namespaceURI !== NS.form) continue;
      if (node.localName === 'form') { visit(node, depth + 1); continue; }
      if (node.localName === 'properties') continue;
      // A hidden control holds a name and a value the form would send; it has no shape.
      if (node.localName === 'hidden') { hidden.push({ name: attr(node, NS.form, 'name') ?? '', value: attr(node, NS.form, 'value') ?? '' }); continue; }
      if (kid(node, NS.office, 'event-listeners')) ctx.losses?.add?.('Macros bound to forms and their controls, left out: GRT runs no macros');
      const type = typeOf(node);
      const id = attr(node, NS.form, 'id') ?? node.getAttributeNS?.('http://www.w3.org/XML/1998/namespace', 'id');
      if (!type || !id) { ctx.losses?.add?.('Form controls GRT does not know, left out'); continue; }
      const p = properties(node);
      const num = (n) => (attr(node, NS.form, n) === null || !Number.isFinite(Number(attr(node, NS.form, n))) ? undefined : Number(attr(node, NS.form, n)));
      const numeric = node.localName === 'value-range' || type === 'number' || type === 'currency';
      const raw = {
        type, name: attr(node, NS.form, 'name') ?? '', form: name,
        label: attr(node, NS.form, 'label') ?? '', help: attr(node, NS.form, 'title') ?? '',
        link: fromOdfRef(attr(node, NS.form, 'linked-cell'), sheetName), source: fromOdfRef(attr(node, NS.form, 'source-cell-range') ?? p.GRTSourceRange, sheetName),
        field: attr(node, NS.form, 'data-field') ?? '',
        dropdown: attr(node, NS.form, 'dropdown') === 'true', linkage: attr(node, NS.form, 'list-linkage-type') === 'selection-indices' ? 'position' : 'text',
        group: attr(node, FORMX, 'group-name') ?? attr(node, NS.form, 'name') ?? '', refValue: node.localName === 'radio' ? attr(node, NS.form, 'value') ?? '' : '',
        state: attr(node, NS.form, 'current-state') === 'checked' || attr(node, NS.form, 'current-selected') === 'true',
        defaultState: attr(node, NS.form, 'state') === 'checked' || (node.localName === 'radio' && attr(node, NS.form, 'selected') === 'true'),
        min: num('min-value'), max: num('max-value'), step: num('step-size'),
        // The value shown is the current one; form:value is the default, which Reset form gives back.
        value: numeric ? num('current-value') ?? num('value') : attr(node, NS.form, 'current-value') ?? attr(node, NS.form, 'value') ?? undefined,
        default: numeric ? num('value') : node.localName === 'radio' ? undefined : attr(node, NS.form, 'value') ?? undefined,
        ...(type === 'button' || type === 'imagebutton' ? { ...actionOf(node, ctx.losses), defaultButton: attr(node, NS.form, 'default-button') === 'true' } : {}),
        decimals: p.DecimalAccuracy === undefined ? undefined : Number(p.DecimalAccuracy), symbol: p.CurrencySymbol, mask: p.EditMask, literal: p.LiteralMask,
        vertical: attr(node, NS.form, 'orientation') === 'vertical', multiline: node.localName === 'textarea', password: node.localName === 'password',
        maxLength: num('max-length'), enabled: attr(node, NS.form, 'disabled') !== 'true', readOnly: attr(node, NS.form, 'readonly') === 'true',
        printable: attr(node, NS.form, 'printable') !== 'false', tabIndex: num('tab-index'),
        picture: (type === 'image' || type === 'imagebutton') && attr(node, NS.form, 'image-data') ? ctx.picture?.(attr(node, NS.form, 'image-data')) ?? undefined : undefined,
      };
      if (type === 'spin' && raw.value === undefined) raw.value = raw.min;
      // A list's own entries: options of a list box, items of a combo box.
      const entries = [...kids(node, NS.form, 'option'), ...kids(node, NS.form, 'item')].map((x) => attr(x, NS.form, 'label') ?? '').filter(Boolean);
      if (entries.length) raw.entries = entries;
      if (type === 'time') {
        raw.value = fromOdfTime(raw.value);
        raw.default = fromOdfTime(raw.default);
      }
      if (type === 'list') {
        const chosen = (mark) => attr(kids(node, NS.form, 'option').find((x) => attr(x, NS.form, mark) === 'true'), NS.form, 'label') ?? undefined;
        raw.value = chosen('current-selected');
        raw.default = chosen('selected');
      }
      controls.set(id, cleanControl(raw));
    }
    const data = { source: attr(form, NS.form, 'datasource') ?? '', command: attr(form, NS.form, 'command') ?? '', type: attr(form, NS.form, 'command-type') ?? '' };
    Object.assign(record, cleanFormSettings({
      cycle: attr(form, NS.form, 'tab-cycle'), action: attr(form, NS.xlink, 'href') ?? '', method: attr(form, NS.form, 'method'),
      target: attr(form, NS.office, 'target-frame') ?? '', encoding: attr(form, NS.form, 'enctype'), hidden, data,
    }));
  };
  for (const form of kids(kid(table, NS.office, 'forms'), NS.form, 'form')) visit(form, 0);
  return { forms, controls };
}

/** One control as its form element, under the id its shape names. */
function controlElement(c, id, sheetName, ctx) {
  const [name, impl] = ELEMENTS[c.type] ?? ELEMENTS.text;
  const element = c.type === 'text' && c.multiline ? 'form:textarea' : c.type === 'text' && c.password ? 'form:password' : name;
  const props = [];
  const prop = (n, v, type = 'string') => props.push(tag('form:property', { 'form:property-name': n, 'office:value-type': type, [type === 'string' ? 'office:string-value' : type === 'boolean' ? 'office:boolean-value' : 'office:value']: String(v) }));
  if (c.type === 'currency') prop('CurrencySymbol', c.symbol);
  if (['number', 'currency'].includes(c.type)) prop('DecimalAccuracy', c.decimals, 'float');
  if (c.type === 'pattern') { prop('EditMask', c.mask); prop('LiteralMask', c.literal); }
  if (c.type === 'table' && c.source) prop('GRTSourceRange', toOdfRef(c.source, sheetName));
  const range = c.type === 'spin' || c.type === 'scroll';
  const button = c.type === 'button' || c.type === 'imagebutton';
  const attrs = {
    'form:name': c.name, 'form:control-implementation': `${IMPL}${impl}`, 'xml:id': id, 'form:id': id,
    'form:label': c.label !== undefined && c.label !== '' ? c.label : null, 'form:title': c.help ?? null,
    'form:disabled': c.enabled ? null : 'true', 'form:readonly': c.readOnly ? 'true' : null, 'form:printable': c.printable ? null : 'false',
    'form:tab-index': c.tabIndex ? String(c.tabIndex) : null,
    'form:dropdown': ['list', 'combo'].includes(c.type) ? String(Boolean(c.dropdown)) : null,
    'form:linked-cell': c.link && !['label', 'group', 'navigation', 'table'].includes(c.type) ? toOdfRef(c.link, sheetName) : null,
    'form:source-cell-range': ['list', 'combo'].includes(c.type) && c.source ? toOdfRef(c.source, sheetName) : null,
    'form:list-linkage-type': c.type === 'list' && c.link ? (c.linkage === 'position' ? 'selection-indices' : 'selection') : null,
    'form:data-field': c.field || null,
    'formx:group-name': c.type === 'radio' && c.group ? c.group : null,
    // As LibreOffice keeps them: form:value the default, form:current-value what was filled in.
    'form:value': c.type === 'radio' ? c.refValue || null : c.type !== 'list' && c.default !== undefined && c.default !== '' ? String(c.default) : null,
    'form:state': c.type === 'checkbox' && c.defaultState ? 'checked' : null,
    'form:current-state': c.type === 'checkbox' ? (c.state ? 'checked' : 'unchecked') : null,
    'form:selected': c.type === 'radio' && c.defaultState ? 'true' : null,
    'form:current-selected': c.type === 'radio' && c.state ? 'true' : null,
    'form:current-value': ['text', 'combo', 'pattern', 'formatted', 'date', 'time', 'file', 'number', 'currency', 'spin', 'scroll'].includes(c.type) && c.value !== '' && c.value !== null && c.value !== undefined ? String(c.value) : null,
    'form:button-type': button ? { submit: 'submit', reset: 'reset', none: 'push' }[c.action] ?? 'url' : null,
    'xlink:href': button && c.action === 'url' ? c.url || null : button ? RECORD_COMMANDS[c.action] ?? null : null,
    'form:default-button': c.type === 'button' && c.defaultButton ? 'true' : null,
    'form:min-value': range || ['number', 'currency'].includes(c.type) ? String(c.min) : null,
    'form:max-value': range || ['number', 'currency'].includes(c.type) ? String(c.max) : null,
    'form:step-size': range ? String(c.step) : null,
    'form:orientation': c.type === 'scroll' ? (c.vertical ? 'vertical' : 'horizontal') : null,
    'form:max-length': c.maxLength ? String(c.maxLength) : null,
    'form:image-data': (c.type === 'image' || c.type === 'imagebutton') && c.picture ? ctx.picture?.(c.picture) ?? null : null,
  };
  const entries = (c.entries ?? []).map((label) => (c.type === 'list'
    ? tag('form:option', { 'form:label': label, 'form:selected': label === c.default ? 'true' : null, 'form:current-selected': label === c.value ? 'true' : null })
    : tag('form:item', { 'form:label': label })));
  if (c.type === 'time') {
    attrs['form:value'] = toOdfTime(c.default);
    attrs['form:current-value'] = toOdfTime(c.value);
  }
  return tag(element, attrs, props.length ? tag('form:properties', {}, props) : null, entries);
}

/**
 * A sheet's office:forms, or null when it has no control: each form with the controls that belong to it.
 * @param {{name: string, source?: string}[]} forms
 * @param {{id: string, control: Object}[]} controls the id each control's shape names
 */
export function writeOdfForms(forms, controls, sheetName, ctx = {}) {
  if (!controls.length && !(forms ?? []).some((f) => f.hidden?.length)) return null;
  const named = [...(forms ?? [])];
  for (const { control } of controls) if (!named.some((f) => f.name === (control.form || 'Form'))) named.push({ name: control.form || 'Form' });
  return tag('office:forms', { 'form:automatic-focus': ctx.autoFocus ? 'true' : 'false', 'form:apply-design-mode': ctx.design === false ? 'false' : 'true' },
    named.map((f) => {
      const s = cleanFormSettings(f);
      return tag('form:form', {
        'form:name': f.name, 'form:control-implementation': `${IMPL}Form`, 'form:tab-cycle': s.cycle ?? null,
        'xlink:href': s.action ?? null, 'xlink:type': s.action ? 'simple' : null, 'form:method': s.method ?? null, 'office:target-frame': s.target ?? null, 'form:enctype': s.encoding ?? null,
        'form:datasource': s.data?.source ?? null, 'form:command': s.data?.command ?? null, 'form:command-type': s.data?.type ?? null,
      },
      f.source ? tag('form:properties', {}, tag('form:property', { 'form:property-name': 'GRTSourceRange', 'office:value-type': 'string', 'office:string-value': toOdfRef(f.source, sheetName) })) : null,
      controls.filter(({ control }) => (control.form || 'Form') === f.name).map(({ id, control }) => controlElement(control, id, sheetName, ctx)),
      (s.hidden ?? []).map((h) => tag('form:hidden', { 'form:name': h.name, 'form:control-implementation': `${IMPL}HiddenControl`, 'form:value': h.value })));
    }));
}
