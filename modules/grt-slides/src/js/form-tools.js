/** Insert, Form Control and Tools, Forms in Slides: controls on a slide, used out of design mode and changed in it. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { CONTROL_TYPES, CONTROL_SIZES, cleanControl, cleanFormSettings, resetControl, controlHtml } from './core/draw/controls.js';

/** Insert, Form Control: Impress's entries in its order; a push button runs nothing without macros, so it is not offered. */
export const FORM_CONTROLS = [
  ['label', 'Label'], ['text', 'Text Box'], ['checkbox', 'Check Box'], ['radio', 'Option Button'], ['list', 'List Box'], ['combo', 'Combo Box'],
  ['formatted', 'Formatted Field'], ['date', 'Date Field'], ['time', 'Time Field'], ['number', 'Numerical Field'], ['currency', 'Currency Field'],
  ['pattern', 'Pattern Field'], ['group', 'Group Box'], ['image', 'Image Control'], ['file', 'File Selection'], ['table', 'Table Control'],
  ['navigation', 'Navigation Bar'],
];

// A slide is drawn about half size on screen, so a control is made twice the size a page's is.
const SCALE = 2;
const NO_DATABASE = 'Slides connects to no database, so this control shows no records; LibreOffice fills it from the form\'s data source.';
const TEXT_DEFAULTS = { text: 'Default text', combo: 'Default text', pattern: 'Default text', file: 'Default text', formatted: 'Default value', date: 'Default date', time: 'Default time' };
const NUMBER_DEFAULTS = new Set(['number', 'currency']);
const CYCLES = [['', 'Default'], ['records', 'All records'], ['current', 'Active record'], ['page', 'Current page']];
const ENCODINGS = [['application/x-www-form-urlencoded', 'URL'], ['multipart/form-data', 'Multipart'], ['text/plain', 'Text']];

const field = (label, name, value, type = 'text') => `<label>${label}<input type="${type}" data-field="${name}" value="${escapeHtml(value ?? '')}"${type === 'number' ? ' step="any"' : ''}></label>`;
const check = (label, name, on) => `<label class="inline"><input type="checkbox" data-field="${name}"${on ? ' checked' : ''}> ${label}</label>`;
const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;
const formOf = (e) => e.control?.form || 'Form';

/** A slide's controls in the order Tab goes through them. */
export function slideControls(slide) {
  return (slide?.elements ?? []).filter((e) => e.kind === 'control' && e.control)
    .sort((a, b) => (a.control.tabIndex - b.control.tabIndex) || (a.y - b.y) || (a.x - b.x));
}

/** A new control of a type, its size Impress's own, put in the middle of the slide and a little lower for each one before it. */
export function newControl(type, canvas, count, extra = {}) {
  const [w, h] = (CONTROL_SIZES[type] ?? [140, 24]).map((n) => n * SCALE);
  const step = (count % 10) * 30;
  const control = cleanControl({ type, name: `${CONTROL_TYPES[type].replace(/\s/g, '')}${count + 1}`, label: ['label', 'checkbox', 'radio', 'group'].includes(type) ? CONTROL_TYPES[type] : undefined, ...extra });
  return { kind: 'control', x: Math.round((canvas.w - w) / 2) + step, y: Math.round((canvas.h - h) / 2) + step, w, h, rotation: 0, control };
}

/** What a live control was set to, as the control keeps it; null when the press changed nothing. */
export function valueFrom(control, input) {
  const t = control.type;
  if (t === 'checkbox' || t === 'radio') return { state: Boolean(input.checked) };
  if (t === 'number' || t === 'currency' || t === 'scroll') return { value: input.value === '' ? null : Number(input.value) };
  if (t === 'list') return { value: input.value };
  if (t === 'pattern') return { value: [...input.value].filter((ch, i) => control.mask[i] && control.mask[i] !== 'L' && ch !== (control.literal[i] ?? '_')).join('') };
  if (['text', 'combo', 'formatted', 'date', 'time', 'file'].includes(t)) return { value: input.value };
  return null;
}

/** The control's HTML, sized for the slide: live out of design mode, inert in it. */
export function liveControlHtml(element, design) {
  const c = element.control;
  return controlHtml(element, { design, items: c.entries ?? [], value: c.type === 'checkbox' ? c.state : c.type === 'radio' ? undefined : c.value });
}

/** The size of a control's text, from the height of its box. */
export function controlFontSize(element) {
  return Math.max(12, Math.min(40, Math.round(Math.min(element.h, 64) * 0.5)));
}

/**
 * @param {{model: () => Object, slide: () => Object, change: Function, toast: Function, select: (ids: string[]) => void,
 *   redraw: Function, chosen: () => Object[], pickPicture: () => Promise<?string>, pickFile: () => Promise<?string>}} app
 */
export function formTools(app) {
  const model = () => app.model();
  let designMode = null;
  let seen = null;
  let wizards = true;

  /** Design mode starts as the presentation says, each time another one is opened. */
  const sync = () => { if (model() !== seen) { seen = model(); designMode = null; } };
  const design = () => { sync(); return designMode ?? model().formOptions?.openInDesign === true; };
  const setDesign = (on) => { sync(); designMode = on; };
  const toggleDesign = () => { setDesign(!design()); if (!designMode) app.select([]); app.redraw(); };

  const controls = () => slideControls(app.slide());
  const chosen = () => {
    const list = app.chosen();
    return list.length === 1 && list[0].kind === 'control' ? list[0] : null;
  };
  const formNames = (extra = []) => [...new Set([...(app.slide()?.forms ?? []).map((f) => f.name), ...controls().map(formOf), ...extra])];
  const formSettings = (name) => app.slide()?.forms?.find((f) => f.name === name) ?? { name };
  /** The slide's forms with their settings, those only a control names included, one changed by `edit`. */
  const setForms = (edit) => {
    const slide = app.slide();
    const list = edit(formNames().map((n) => formSettings(n))).filter((f) => f?.name);
    slide.forms = list.map((f) => ({ name: String(f.name).slice(0, 200), ...cleanFormSettings(f) }));
    if (!slide.forms.length) delete slide.forms;
  };

  /** Insert, Form Control: a new control in the middle of the slide, chosen, in design mode; the wizard asks its properties. */
  async function insert(type) {
    if (type === 'group' && wizards) { await groupWizard(); return; }
    const element = newControl(type, model().canvas, controls().length);
    let id = null;
    app.change(() => { id = model().addDrawing(app.slide().id, element)?.id ?? null; return Boolean(id); });
    if (!id) return;
    setDesign(true);
    app.select([id]);
    if (wizards && ['list', 'combo', 'checkbox', 'radio', 'text', 'label', 'image'].includes(type)) await controlProperties();
  }

  /** The Group Box wizard: a frame with the option buttons asked for in it, one group. */
  async function groupWizard() {
    if (!await showPanel('Group Element Wizard', `<div class="panel-form">
      ${field('Label of the group box', 'label', 'Options')}
      <label>Option buttons, one label a line<textarea data-field="options" rows="4">Option 1\nOption 2</textarea></label></div>`, 'Create')) return;
    const f = readFields();
    const labels = String(f.options ?? '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 20);
    const count = controls().length;
    const group = newControl('group', model().canvas, count, { label: f.label || 'Options' });
    group.h = Math.max(group.h, 60 + labels.length * 52);
    const name = `Group${count + 1}`;
    const ids = [];
    app.change(() => {
      ids.push(model().addDrawing(app.slide().id, group).id);
      labels.forEach((label, i) => {
        const radio = newControl('radio', model().canvas, count + i + 1, { label, group: name, refValue: label, state: i === 0, defaultState: i === 0 });
        Object.assign(radio, { x: group.x + 20, y: group.y + 40 + i * 52, w: group.w - 40 });
        ids.push(model().addDrawing(app.slide().id, radio).id);
      });
    });
    setDesign(true);
    app.select(ids);
  }

  /** Tools, Forms, Control Properties: what the chosen control is, holds by default and does. */
  async function controlProperties() {
    const o = chosen();
    if (!o) { app.toast('Choose a control first, in design mode'); return; }
    const c = o.control;
    const t = c.type;
    const parts = [
      `<p class="hint">${escapeHtml(CONTROL_TYPES[t])}</p>`,
      field('Name', 'name', c.name),
      ['label', 'checkbox', 'radio', 'group', 'image'].includes(t) || c.label !== undefined ? field('Label', 'label', c.label) : '',
      TEXT_DEFAULTS[t] ? field(TEXT_DEFAULTS[t], 'default', c.default ?? '', t === 'date' ? 'date' : t === 'time' ? 'time' : 'text') : '',
      NUMBER_DEFAULTS.has(t) ? field('Default value', 'default', c.default ?? '') : '',
      ['list', 'combo'].includes(t) ? `<label>List entries, one a line<textarea data-field="entries" rows="4">${escapeHtml((c.entries ?? []).join('\n'))}</textarea></label>` : '',
      t === 'list' ? `<label>Default selection<select data-field="default"><option value="">None</option>${(c.entries ?? []).map((x) => option(x, x, c.default)).join('')}</select></label>` : '',
      ['list', 'combo'].includes(t) ? check('Dropdown', 'dropdown', c.dropdown) : '',
      t === 'radio' ? field('Group name', 'group', c.group) + field('Reference value', 'refValue', c.refValue) : '',
      ['checkbox', 'radio'].includes(t) ? check('Selected by default', 'defaultState', c.defaultState) : '',
      NUMBER_DEFAULTS.has(t) ? field('Minimum', 'min', c.min, 'number') + field('Maximum', 'max', c.max, 'number') + field('Decimals', 'decimals', c.decimals, 'number') : '',
      t === 'currency' ? field('Currency symbol', 'symbol', c.symbol) : '',
      t === 'pattern' ? field('Edit mask (L literal, A letter, N digit, X any)', 'mask', c.mask) + field('Literal mask', 'literal', c.literal) : '',
      t === 'text' ? check('Multiline', 'multiline', c.multiline) + check('Password characters', 'password', c.password) + field('Maximum length', 'maxLength', c.maxLength ?? '', 'number') : '',
      t === 'image' ? `<label>Graphics<select data-field="picture">${option('keep', c.picture ? 'Keep the picture' : 'No picture', 'keep')}${option('choose', 'Choose a picture…', '')}${c.picture ? option('none', 'Take the picture away', '') : ''}</select></label>` : '',
      ['table', 'navigation'].includes(t) ? `<p class="hint">${NO_DATABASE}</p>` : '',
      field('Data field', 'field', c.field ?? ''),
      `<label>Form<select data-field="form">${formNames([formOf(o)]).map((n) => option(n, n, formOf(o))).join('')}</select></label>`,
      field('Help text', 'help', c.help),
      field('Tab order', 'tabIndex', c.tabIndex, 'number'),
      check('Enabled', 'enabled', c.enabled) + check('Read-only', 'readOnly', c.readOnly) + check('Printable', 'printable', c.printable),
    ];
    if (!await showPanel('Control Properties', `<div class="panel-form">${parts.join('')}</div>`, 'OK')) return;
    const { picture, ...f } = readFields();
    const number = (v) => (v === '' || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));
    const changes = { ...f, min: number(f.min), max: number(f.max), decimals: number(f.decimals), tabIndex: number(f.tabIndex), maxLength: f.maxLength ? Math.round(Number(f.maxLength)) : undefined };
    if (f.entries !== undefined) changes.entries = String(f.entries).split('\n').map((x) => x.trim()).filter(Boolean);
    if (NUMBER_DEFAULTS.has(t)) changes.default = number(f.default);
    if (t === 'formatted' && f.default !== '') changes.default = number(f.default) ?? f.default;
    // A default changed is what the control shows from now on, as Impress resets a control given a new default.
    const merged = cleanControl({ ...c, ...changes, type: t });
    const moved = ['checkbox', 'radio'].includes(t) ? merged.defaultState !== c.defaultState : merged.default !== c.default;
    if (moved) Object.assign(changes, { value: resetControl(merged).value, state: resetControl(merged).state });
    if (picture === 'choose') {
      const url = await app.pickPicture();
      if (url) changes.picture = url;
    } else if (picture === 'none') changes.picture = undefined;
    update(o.id, changes);
  }

  /** Changes a control's fields; its type stays. */
  function update(id, changes) {
    app.change(() => {
      const element = app.slide()?.elements?.find((e) => e.id === id && e.kind === 'control');
      if (!element) return false;
      element.control = cleanControl({ ...element.control, ...changes, type: element.control.type });
      return true;
    });
  }

  /** Asks which form, when the slide has more than one. */
  async function whichForm(title, names, current) {
    if (names.length <= 1) return names[0] ?? 'Form';
    if (!await showPanel(title, `<div class="panel-form"><label>Form<select data-field="form">${names.map((n) => option(n, n, current)).join('')}</select></label></div>`, 'Next')) return null;
    return readFields().form ?? null;
  }

  /** Tools, Forms, Form Properties: a form's name, how Tab leaves it, where it would be sent, and its data source. */
  async function formProperties() {
    const target = await whichForm('Form Properties', formNames(), chosen() ? formOf(chosen()) : null);
    if (!target) return;
    const f = formSettings(target);
    const ok = await showPanel('Form Properties', `<div class="panel-form">
      ${field('Name', 'name', f.name)}
      <label>Cycle<select data-field="cycle">${CYCLES.map(([v, l]) => option(v, l, f.cycle ?? '')).join('')}</select></label>
      ${field('URL the form is sent to', 'action', f.action ?? '')}
      <label>Type of submission<select data-field="method">${option('get', 'Get', f.method ?? 'get')}${option('post', 'Post', f.method ?? 'get')}</select></label>
      <label>Submission encoding<select data-field="encoding">${ENCODINGS.map(([v, l]) => option(v, l, f.encoding ?? ENCODINGS[0][0])).join('')}</select></label>
      ${field('Frame', 'target', f.target ?? '')}
      <p class="hint">Slides never sends a form: the address is kept for LibreOffice. ${f.data?.source ? `Data source: ${escapeHtml(f.data.source)}. ` : ''}${NO_DATABASE}</p></div>`, 'OK');
    if (!ok) return;
    const fields = readFields();
    const name = String(fields.name ?? '').trim().slice(0, 200) || target;
    app.change(() => {
      setForms((list) => list.map((x) => (x.name === target ? { ...x, ...fields, name, data: x.data, hidden: x.hidden } : x)));
      if (name !== target) for (const e of controls()) if (formOf(e) === target) e.control = cleanControl({ ...e.control, form: name });
    });
  }

  /** Tools, Forms, Form Navigator: the slide's forms with their controls; a control picked is chosen, and a new form can be made. */
  async function navigator() {
    const tree = formNames().map((name) => `<li><strong>${escapeHtml(name)}</strong><ul>${controls().filter((e) => formOf(e) === name)
      .map((e) => `<li><button type="button" class="customize-row" data-fn-pick="${escapeHtml(e.id)}">${escapeHtml(e.control.name)} <span class="hint">${escapeHtml(CONTROL_TYPES[e.control.type])}</span></button></li>`).join('')}</ul></li>`).join('');
    const answer = showPanel('Form Navigator', `<div class="panel-form">
      ${tree ? `<ul class="form-tree">${tree}</ul>` : '<p class="hint">This slide has no forms yet.</p>'}
      ${field('New form', 'newForm', '')}</div>`, 'OK');
    document.getElementById('panel-body')?.addEventListener('click', (event) => {
      const pick = event.target.closest?.('[data-fn-pick]');
      if (!pick) return;
      setDesign(true);
      app.select([pick.dataset.fnPick]);
    });
    if (!await answer) return;
    const name = String(readFields().newForm ?? '').trim().slice(0, 200);
    if (!name || formNames().includes(name)) return;
    app.change(() => setForms((list) => [...list, { name }]));
  }

  /** Tools, Forms, Activation Order: the order Tab goes through the slide's controls. */
  async function activationOrder() {
    const list = controls();
    if (!list.length) { app.toast('This slide has no controls'); return; }
    const answer = showPanel('Tab Order', `<div class="panel-form">
      <label>Controls<select data-ao size="${Math.min(12, Math.max(4, list.length))}">${list.map((e) => `<option value="${escapeHtml(e.id)}">${escapeHtml(e.control.name)}</option>`).join('')}</select></label>
      <p><button type="button" data-ao-move="-1">Move Up</button> <button type="button" data-ao-move="1">Move Down</button> <button type="button" data-ao-sort>Automatic Sort</button></p></div>`, 'OK');
    const body = document.getElementById('panel-body');
    const select = body?.querySelector('[data-ao]');
    body?.addEventListener('click', (event) => {
      const move = event.target.closest?.('[data-ao-move]');
      if (move && select?.selectedOptions[0]) {
        const at = select.selectedOptions[0];
        const other = Number(move.dataset.aoMove) < 0 ? at.previousElementSibling : at.nextElementSibling?.nextElementSibling ?? null;
        if (Number(move.dataset.aoMove) < 0 ? other : at.nextElementSibling) select.insertBefore(at, other);
      }
      if (event.target.closest?.('[data-ao-sort]') && select) {
        const byPlace = [...list].sort((a, b) => (a.y - b.y) || (a.x - b.x)).map((e) => e.id);
        for (const id of byPlace) select.append([...select.options].find((o) => o.value === id));
      }
    });
    if (!await answer) return;
    order(select ? [...select.options].map((o) => o.value) : list.map((e) => e.id));
  }

  /** The tab order given, first to last. */
  function order(ids) {
    app.change(() => {
      ids.forEach((id, i) => {
        const element = app.slide()?.elements?.find((e) => e.id === id && e.kind === 'control');
        if (element) element.control = cleanControl({ ...element.control, tabIndex: i + 1 });
      });
    });
  }

  /** Tools, Forms, Add Field: a label and a text box for a column of the form's data source, as Impress puts them in. */
  async function addField() {
    const names = formNames();
    const ok = await showPanel('Add Field', `<div class="panel-form">
      ${field('Field of the data source', 'field', '')}
      ${names.length > 1 ? `<label>Form<select data-field="form">${names.map((n) => option(n, n, names[0])).join('')}</select></label>` : ''}
      <p class="hint">${NO_DATABASE}</p></div>`, 'Insert');
    if (!ok) return;
    const f = readFields();
    const name = String(f.field ?? '').trim().slice(0, 200);
    if (!name) return;
    const form = f.form || names[0] || 'Form';
    const count = controls().length;
    const label = newControl('label', model().canvas, count, { label: name, form });
    const box = newControl('text', model().canvas, count + 1, { field: name, form, name });
    box.x = label.x + label.w + 12;
    box.y = label.y;
    const ids = [];
    app.change(() => { ids.push(model().addDrawing(app.slide().id, label).id, model().addDrawing(app.slide().id, box).id); });
    setDesign(true);
    app.select(ids);
  }

  /** Open in Design Mode and Automatic Control Focus, kept in the file as Impress keeps them. */
  const optionOn = (key) => () => model().formOptions?.[key] === true;
  const toggleOption = (key) => () => app.change(() => {
    const next = { ...(model().formOptions ?? {}) };
    if (next[key]) delete next[key]; else next[key] = true;
    model().formOptions = next;
  });

  /** Out of design mode a control is used: what it is set to is kept, as one step. */
  async function use(event) {
    if (design()) return;
    const holder = event.target?.closest?.('.form-control[data-control]');
    const element = holder && controls().find((e) => e.id === holder.dataset.control);
    if (!element || !element.control.enabled || element.control.readOnly) return;
    if (event.type === 'click' && event.target.closest?.('[data-pick="file"]')) {
      const name = await app.pickFile();
      if (name) update(element.id, { value: name });
      return;
    }
    if (event.type !== 'change') return;
    const input = event.target;
    const next = valueFrom(element.control, input);
    if (!next) return;
    app.change(() => {
      if (element.control.type === 'radio' && next.state) {
        for (const other of controls()) if (other.control.type === 'radio' && other.control.group === element.control.group) other.control = cleanControl({ ...other.control, state: false });
      }
      element.control = cleanControl({ ...element.control, ...next });
    });
  }

  /** Automatic Control Focus: the first control the person can use takes the focus when the slide is shown. */
  function focusFirst(root) {
    if (design() || model().formOptions?.autoFocus !== true) return false;
    const first = controls().find((e) => e.control.enabled && !['label', 'group', 'image', 'navigation', 'table'].includes(e.control.type));
    const holder = first && [...(root?.querySelectorAll?.('.form-control[data-control]') ?? [])].find((n) => n.dataset.control === first.id);
    const input = holder?.querySelector('input, select, textarea');
    input?.focus();
    return Boolean(input);
  }

  return {
    design, toggleDesign, wizards: () => wizards, toggleWizards: () => { wizards = !wizards; },
    insert, chosen, controls, controlProperties, formProperties, navigator, activationOrder, addField, order, update, use, focusFirst,
    openInDesign: optionOn('openInDesign'), toggleOpenInDesign: toggleOption('openInDesign'),
    autoFocus: optionOn('autoFocus'), toggleAutoFocus: toggleOption('autoFocus'),
  };
}
