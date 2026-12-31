/** The Form menu: control and form properties, the Form Navigator, the tab order, the wizards, what buttons do, and content controls in the line. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { CONTROL_TYPES, BUTTON_ACTIONS, RECORD_COMMANDS, cleanControl, resetControl } from './core/draw/controls.js';
import { CONTENT_KINDS, PLACEHOLDERS, cleanContentControl, formatContentDate } from './core/editor/content-controls.js';
import { insertObject, objectAt } from './core/editor/commands.js';
import { OBJECT, cleanForms } from './core/editor/model.js';

const field = (label, name, value, type = 'text') => `<label>${label}<input type="${type}" data-field="${name}" value="${escapeHtml(value ?? '')}"${type === 'number' ? ' step="any"' : ''}></label>`;
const check = (label, name, on) => `<label class="inline"><input type="checkbox" data-field="${name}"${on ? ' checked' : ''}> ${label}</label>`;
const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${value === chosen ? ' selected' : ''}>${escapeHtml(label)}</option>`;
const NO_DATABASE = 'A text document has no database: Paper connects to none, so this control shows no records.';

// The default each control has, by the words Writer's Control Properties use for it.
const TEXT_DEFAULTS = { text: 'Default text', combo: 'Default text', pattern: 'Default text', file: 'Default text', formatted: 'Default value', date: 'Default date', time: 'Default time' };
const NUMBER_DEFAULTS = new Set(['number', 'currency', 'spin', 'scroll']);
const PICTURE = /^data:image\/(png|jpeg|gif|webp);base64,/;
const CYCLES = [['', 'Default'], ['records', 'All records'], ['current', 'Active record'], ['page', 'Current page']];
const ENCODINGS = [['application/x-www-form-urlencoded', 'URL'], ['multipart/form-data', 'Multipart'], ['text/plain', 'Text']];

/**
 * @param {{model: () => Object, forms: Object, editor: Object, edit: Function, toast: Function, pickPicture: () => Promise<?string>,
 *   pickControlPicture: () => Promise<?string>, showLink: (href: string, text: string) => Promise<void>, copy: (text: string) => Promise<boolean>, done: Function}} app
 */
export function paperForms(app) {
  const { forms, toast } = app;
  const model = () => app.model();
  const formOf = (o) => o.control.form || 'Form';
  const formNames = (extra = []) => [...new Set([...(model().forms ?? []).map((f) => f.name), ...forms.controls().map(formOf), ...extra])];
  const formSettings = (name) => model().forms?.find((f) => f.name === name) ?? { name };
  /** The document's forms with their settings, those only a control names included, one changed by `change`. */
  const setForms = (change) => {
    model().forms = cleanForms(change(formNames().map((n) => formSettings(n))));
  };

  /** A picture for an image control or an image button, as the control keeps it in itself. */
  async function controlPicture() {
    const url = await app.pickControlPicture();
    if (!url) return null;
    if (PICTURE.test(url)) return url;
    toast('An image control takes a PNG, JPEG, GIF or WebP picture');
    return null;
  }

  /** Form › Control Properties: what the chosen control is, holds by default and does. */
  async function controlProperties() {
    const o = forms.chosen();
    if (!o) { toast('Choose a control first, in design mode'); return; }
    const c = o.control;
    const t = c.type;
    const names = formNames([formOf(o)]);
    const button = t === 'button' || t === 'imagebutton';
    const parts = [
      `<p class="hint">${escapeHtml(CONTROL_TYPES[t])}</p>`,
      field('Name', 'name', c.name),
      ['label', 'checkbox', 'radio', 'group', 'image', 'button', 'imagebutton'].includes(t) || c.label !== undefined ? field('Label', 'label', c.label) : '',
      TEXT_DEFAULTS[t] ? field(TEXT_DEFAULTS[t], 'default', c.default ?? '', t === 'date' ? 'date' : t === 'time' ? 'time' : 'text') : '',
      NUMBER_DEFAULTS.has(t) ? field('Default value', 'default', c.default ?? '') : '',
      ['list', 'combo'].includes(t) ? `<label>List entries, one a line<textarea data-field="entries" rows="4">${escapeHtml((c.entries ?? []).join('\n'))}</textarea></label>` : '',
      t === 'list' ? `<label>Default selection<select data-field="default"><option value="">None</option>${(c.entries ?? []).map((x) => option(x, x, c.default)).join('')}</select></label>` : '',
      ['list', 'combo'].includes(t) ? check('Dropdown', 'dropdown', c.dropdown) : '',
      t === 'radio' ? field('Group name', 'group', c.group) + field('Reference value', 'refValue', c.refValue) : '',
      ['checkbox', 'radio'].includes(t) ? check('Selected by default', 'defaultState', c.defaultState) : '',
      ['spin', 'scroll', 'number', 'currency'].includes(t) ? field('Minimum', 'min', c.min, 'number') + field('Maximum', 'max', c.max, 'number') : '',
      ['spin', 'scroll'].includes(t) ? field('Step', 'step', c.step, 'number') : '',
      t === 'scroll' ? check('Vertical', 'vertical', c.vertical) : '',
      ['number', 'currency'].includes(t) ? field('Decimals', 'decimals', c.decimals, 'number') : '',
      t === 'currency' ? field('Currency symbol', 'symbol', c.symbol) : '',
      t === 'pattern' ? field('Edit mask (L literal, A letter, N digit, X any)', 'mask', c.mask) + field('Literal mask', 'literal', c.literal) : '',
      t === 'text' ? check('Multiline', 'multiline', c.multiline) + check('Password characters', 'password', c.password) + field('Maximum length', 'maxLength', c.maxLength ?? '', 'number') : '',
      button ? `<label>Action<select data-field="action">${Object.entries(BUTTON_ACTIONS).map(([v, l]) => option(v, l, c.action)).join('')}</select></label>${field('URL, for Open document or web page', 'url', c.url ?? '')}` : '',
      t === 'button' ? check('Default button, pressed by Enter in the form', 'defaultButton', c.defaultButton) : '',
      button ? '<p class="hint">Paper runs no macros. An address is shown before anything is done with it, and the record actions need a database, which a text document has not.</p>' : '',
      ['image', 'imagebutton'].includes(t) ? `<label>Graphics<select data-field="picture">${option('keep', c.picture ? 'Keep the picture' : 'No picture', 'keep')}${option('choose', 'Choose a picture…', '')}${c.picture ? option('none', 'Take the picture away', '') : ''}</select></label>` : '',
      ['table', 'navigation'].includes(t) ? `<p class="hint">${NO_DATABASE}</p>` : '',
      `<label>Form<select data-field="form">${names.map((n) => option(n, n, formOf(o))).join('')}</select></label>`,
      field('Help text', 'help', c.help),
      field('Tab order', 'tabIndex', c.tabIndex, 'number'),
      check('Enabled', 'enabled', c.enabled) + check('Read-only', 'readOnly', c.readOnly) + check('Printable', 'printable', c.printable),
    ];
    const ok = await showPanel('Control Properties', `<div class="panel-form">${parts.join('')}</div>`, 'OK');
    if (!ok) return;
    const { picture, ...f } = readFields();
    const number = (v) => (v === '' || v === undefined || !Number.isFinite(Number(v)) ? undefined : Number(v));
    const changes = {
      ...f, min: number(f.min), max: number(f.max), step: number(f.step), decimals: number(f.decimals), tabIndex: number(f.tabIndex),
      maxLength: f.maxLength ? Math.round(Number(f.maxLength)) : undefined,
    };
    if (f.entries !== undefined) changes.entries = String(f.entries).split('\n').map((x) => x.trim()).filter(Boolean);
    if (NUMBER_DEFAULTS.has(t)) changes.default = number(f.default);
    if (t === 'formatted' && f.default !== '') changes.default = number(f.default) ?? f.default;
    // A default changed is what the control shows from now on, as Writer resets a control given a new default.
    const merged = cleanControl({ ...c, ...changes, type: t });
    const moved = ['checkbox', 'radio'].includes(t) ? merged.defaultState !== c.defaultState : merged.default !== c.default;
    if (moved) {
      const fresh = resetControl(merged);
      changes.value = fresh.value;
      changes.state = fresh.state;
    }
    if (picture === 'choose') {
      const url = await controlPicture();
      if (url) changes.picture = url;
    } else if (picture === 'none') changes.picture = undefined;
    forms.update(o.id, changes);
  }

  /** Asks which form, when there is more than one to choose from. */
  async function whichForm(title, names, chosen) {
    if (names.length <= 1) return names[0] ?? 'Form';
    if (!await showPanel(title, `<div class="panel-form"><label>Form<select data-field="form">${names.map((n) => option(n, n, chosen)).join('')}</select></label></div>`, 'Next')) return null;
    return readFields().form ?? null;
  }

  /** Form › Form Properties: a form's name, how Tab leaves it, where it would be sent, and the database it has none of. */
  async function formProperties(name = null) {
    const chosen = forms.chosen();
    const target = name ?? await whichForm('Form Properties', formNames(), chosen ? formOf(chosen) : null);
    if (!target) return;
    const f = formSettings(target);
    const html = `<div class="panel-form">
      ${field('Name', 'name', target)}
      <label>Cycle<select data-field="cycle">${CYCLES.map(([v, l]) => option(v, l, f.cycle ?? '')).join('')}</select></label>
      <p class="hint">Tab from the form's last control goes on to the next form with Default or Current page, and back to the form's first control with the other two.</p>
      <h3 class="form-heading">Submission</h3>
      ${field('URL', 'action', f.action ?? '')}
      ${field('Frame', 'target', f.target ?? '')}
      <label>Type of submission<select data-field="method">${option('get', 'Get', f.method ?? 'get')}${option('post', 'Post', f.method ?? 'get')}</select></label>
      <label>Submission encoding<select data-field="encoding">${ENCODINGS.map(([v, l]) => option(v, l, f.encoding ?? ENCODINGS[0][0])).join('')}</select></label>
      <p class="hint">Paper sends nothing: a Submit button shows what the form holds and where it would go.</p>
      <h3 class="form-heading">Data</h3>
      <p class="hint">${f.data ? `In LibreOffice this form reads ${escapeHtml(f.data.command || 'a table')} of the database ${escapeHtml(f.data.source || '')}. ` : ''}A text document has no database: Paper connects to none${f.data ? ', and keeps the link as it was' : ''}.</p>
    </div>`;
    if (!await showPanel('Form Properties', html, 'OK')) return;
    const v = readFields();
    const next = String(v.name ?? '').trim().slice(0, 200) || target;
    if (next !== target && formNames().includes(next)) { toast(`There is already a form called ${next}`); return; }
    const settings = {
      name: next, cycle: v.cycle || undefined, action: v.action, target: v.target, method: v.method === 'post' ? 'post' : undefined,
      encoding: v.encoding === ENCODINGS[0][0] ? undefined : v.encoding, hidden: f.hidden, data: f.data,
    };
    app.edit(() => {
      setForms((list) => (list.some((x) => x.name === target) ? list : [...list, { name: target }]).map((x) => (x.name === target ? settings : x)));
      if (next !== target) renameIn(target, next);
      return app.editor.selection;
    });
    app.done();
  }

  /** The controls of one form moved to another by name. */
  function renameIn(from, to) {
    for (const d of model().drawings) {
      if (d.kind !== 'control' || formOf(d) !== from) continue;
      if (to === 'Form') delete d.control.form; else d.control.form = to;
    }
  }

  /** A new name for a form, a control or a hidden control, asked with its value when it has one. */
  async function ask(title, name, value = null) {
    const html = `<div class="panel-form">${field('Name', 'name', name)}${value === null ? '' : field('Value', 'value', value)}</div>`;
    if (!await showPanel(title, html, 'OK')) return null;
    const f = readFields();
    const out = String(f.name ?? '').trim().slice(0, 200);
    return out ? { name: out, value: String(f.value ?? '') } : null;
  }

  /** Form › Form Navigator: the forms, their controls and hidden controls; new forms and hidden controls, controls moved between forms, properties and deletion. */
  async function navigator() {
    for (;;) {
      const controls = forms.controls();
      const names = formNames();
      const radio = (value, label) => `<label class="inline"><input type="radio" name="nav" data-field="pick" value="${escapeHtml(value)}"> ${label}</label>`;
      const tree = names.map((n) => `<li>${radio(`form\t${n}`, `<strong>${escapeHtml(n)}</strong>`)}<ul>${
        controls.filter((o) => formOf(o) === n).map((o) => `<li>${radio(`control\t${o.id}`, `${escapeHtml(o.control.name)} <em>${escapeHtml(CONTROL_TYPES[o.control.type])}</em>`)}</li>`).join('')}${
        (formSettings(n).hidden ?? []).map((h, i) => `<li>${radio(`hidden\t${n}\t${i}`, `${escapeHtml(h.name)} <em>Hidden Control</em>`)}</li>`).join('')}</ul></li>`).join('');
      const choice = await showChoice('Form Navigator', `${names.length ? `<ul class="form-tree">${tree}</ul>` : '<p>This document has no forms yet.</p>'}
        <p class="hint">Choose a form, a control or a hidden control, then what to do with it.</p>`, [
        { id: 'newForm', label: 'New Form' }, { id: 'hidden', label: 'New Hidden Control' }, { id: 'move', label: 'Move to Form…' },
        { id: 'delete', label: 'Delete' }, { id: 'properties', label: 'Properties' }, { id: 'close', label: 'Close' }, { id: 'select', label: 'Select', primary: true },
      ]);
      if (!choice || choice === 'close') return;
      const [kind, key, index] = String(readFields().pick ?? '').split('\t');
      const control = kind === 'control' ? controls.find((o) => o.id === key) : null;
      const formHere = kind === 'form' || kind === 'hidden' ? key : control ? formOf(control) : null;
      if (choice === 'newForm') {
        const made = await ask('New Form', `Form ${names.length + 1}`);
        if (!made) continue;
        if (names.includes(made.name)) { toast(`There is already a form called ${made.name}`); continue; }
        app.edit(() => { setForms((list) => [...list, { name: made.name }]); return app.editor.selection; });
      } else if (choice === 'hidden') {
        const into = formHere ?? names[0] ?? 'Form';
        const made = await ask(`New Hidden Control in ${into}`, 'HiddenControl', '');
        if (!made) continue;
        app.edit(() => { setForms((list) => [...(list.some((x) => x.name === into) ? list : [...list, { name: into }])].map((x) => (x.name === into ? { ...x, hidden: [...(x.hidden ?? []), made] } : x))); return app.editor.selection; });
      } else if (!kind) {
        toast('Choose a form or a control first');
      } else if (choice === 'select') {
        if (control) { forms.select(control.id); return; }
        toast('Choose a control to select it');
      } else if (choice === 'move') {
        if (!control) { toast('Choose a control to move it to another form'); continue; }
        if (names.length < 2) { toast('Make another form first, with New Form'); continue; }
        const to = await whichForm(`Move ${control.control.name} to Form`, names.filter((n) => n !== formOf(control)).concat(formOf(control)), null);
        if (to && to !== formOf(control)) forms.update(control.id, { form: to });
      } else if (choice === 'properties') {
        if (control) { forms.select(control.id); await controlProperties(); return; }
        if (kind === 'form') { await formProperties(key); continue; }
        const h = formSettings(key).hidden?.[Number(index)];
        const made = h ? await ask('Hidden Control', h.name, h.value) : null;
        if (made) app.edit(() => { setForms((list) => list.map((x) => (x.name === key ? { ...x, hidden: x.hidden.map((y, i) => (i === Number(index) ? made : y)) } : x))); return app.editor.selection; });
      } else if (choice === 'delete') {
        if (control) { forms.remove(control.id); continue; }
        if (kind === 'hidden') {
          app.edit(() => { setForms((list) => list.map((x) => (x.name === key ? { ...x, hidden: x.hidden.filter((_, i) => i !== Number(index)) } : x))); return app.editor.selection; });
          continue;
        }
        const inside = controls.filter((o) => formOf(o) === key);
        if (inside.length && await showChoice('Delete Form', `<p>Delete the form ${escapeHtml(key)} and its ${inside.length === 1 ? 'control' : `${inside.length} controls`}?</p>`, [{ id: 'cancel', label: 'Cancel' }, { id: 'delete', label: 'Delete', primary: true }]) !== 'delete') continue;
        forms.remove(inside.map((o) => o.id), () => setForms((list) => list.filter((x) => x.name !== key)));
      }
      app.done();
    }
  }

  /** Form › Tab Order: a form's controls in the order Tab goes through them, moved up or down, or sorted by where they stand. */
  async function activationOrder() {
    const goes = (o) => !['label', 'group'].includes(o.control.type);
    const names = formNames().filter((n) => forms.controls().some((o) => formOf(o) === n && goes(o)));
    if (!names.length) { toast('This document has no controls to go through'); return; }
    const chosen = forms.chosen();
    const name = await whichForm('Tab Order', names, chosen ? formOf(chosen) : names[0]);
    if (!name) return;
    const all = () => forms.controls();
    let order = all().filter((o) => formOf(o) === name && goes(o)).map((o) => o.id);
    const nameOf = (id) => all().find((o) => o.id === id)?.control.name ?? id;
    const place = (id) => document.querySelector(`#sheet .text-drawing[data-id="${CSS.escape(id)}"]`)?.getBoundingClientRect() ?? { bottom: 0, left: 0 };
    for (;;) {
      const choice = await showChoice(`Tab Order: ${name}`, `<ol>${order.map((id) => `<li><label class="inline"><input type="radio" name="order" data-field="pick" value="${escapeHtml(id)}"> ${escapeHtml(nameOf(id))}</label></li>`).join('')}</ol>`, [
        { id: 'up', label: 'Move Up' }, { id: 'down', label: 'Move Down' }, { id: 'auto', label: 'Automatic Sort' }, { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'OK', primary: true },
      ]);
      if (choice === 'ok') { forms.order(order); return; }
      // Automatic Sort goes line by line, left to right; controls in one line share its baseline, so their bottoms meet.
      if (choice === 'auto') { order = [...order].sort((a, b) => (Math.abs(place(a).bottom - place(b).bottom) > 4 ? place(a).bottom - place(b).bottom : place(a).left - place(b).left)); continue; }
      if (choice !== 'up' && choice !== 'down') return;
      const at = order.indexOf(readFields().pick);
      const to = at + (choice === 'up' ? -1 : 1);
      if (at < 0 || to < 0 || to >= order.length) continue;
      [order[at], order[to]] = [order[to], order[at]];
    }
  }

  /** Form › Control Wizards on a Group Box: its caption and option buttons asked, as Writer's Group Element Wizard asks them. */
  async function groupWizard() {
    const html = `<div class="panel-form">${field('Caption', 'caption', 'Options')}
      <label>Option buttons, one a line<textarea data-field="options" rows="4">Option 1\nOption 2</textarea></label>
      ${field('Selected by default (its label, or nothing)', 'chosen', '')}
      <p class="hint">The options make one group: choosing one clears the others. Without them the group box comes alone.</p></div>`;
    if (!await showPanel('Group Element Wizard', html, 'Create')) return forms.insert('group');
    const f = readFields();
    const options = String(f.options ?? '').split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 50);
    if (!options.length) return forms.insert('group');
    return forms.insertGroup({ caption: String(f.caption ?? '').trim(), options, chosen: options.indexOf(String(f.chosen ?? '').trim()) });
  }

  /** The names and values a form holds, as a submission would carry them: the fields filled in, the boxes and options chosen, the hidden controls. */
  function formData(name) {
    const out = [];
    for (const o of forms.controls()) {
      const c = o.control;
      if (formOf(o) !== name || !c.enabled || ['label', 'group', 'image', 'table', 'navigation', 'button', 'imagebutton'].includes(c.type)) continue;
      if (c.type === 'checkbox') { if (c.state) out.push([c.name, 'on']); continue; }
      if (c.type === 'radio') { if (c.state) out.push([c.group || c.name, c.refValue || c.label || 'on']); continue; }
      if (c.value !== null && c.value !== undefined) out.push([c.name, String(c.value)]);
    }
    for (const h of formSettings(name).hidden ?? []) out.push([h.name, h.value]);
    return out;
  }

  /** Submit form: what the form holds and where it would go, shown; nothing is sent. */
  async function submit(name) {
    const f = formSettings(name);
    const pairs = formData(name);
    const rows = pairs.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('');
    const choice = await showChoice('Submit Form', `<p>${f.action ? `The form would be sent to <code>${escapeHtml(f.action)}</code> by ${f.method === 'post' ? 'Post' : 'Get'}.` : 'The form names no address to be sent to.'}</p>
      <p class="hint">Paper sends nothing and opens no connection. What the form holds can be copied, to be sent another way.</p>
      ${rows ? `<table class="form-data">${rows}</table>` : '<p>The form holds nothing to send.</p>'}`, [
      { id: 'close', label: 'Close' }, ...(pairs.length ? [{ id: 'copy', label: 'Copy', primary: true }] : []),
    ]);
    if (choice === 'copy') toast(await app.copy(pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&')) ? 'What the form holds is copied' : 'It could not be copied');
  }

  /** A push button or an image button pressed: it resets its form, shows what would be sent, or shows where its address goes; nothing runs. */
  async function press(o) {
    const c = o.control;
    if (c.action === 'reset') forms.reset(formOf(o));
    else if (c.action === 'submit') await submit(formOf(o));
    else if (c.action === 'url') {
      if (c.url) await app.showLink(c.url, c.label ?? '');
      else toast('The button has no address to open');
    } else if (RECORD_COMMANDS[c.action]) toast(`${BUTTON_ACTIONS[c.action]}: a text document's form has no database, so it has no records`);
  }

  // Content controls

  /** Form › Content Controls: one put at the caret, waiting to be filled in. */
  async function insertContent(kind) {
    if (app.editor.readOnly) return;
    app.editor.readSelection();
    if (!app.editor.selection) return;
    const object = cleanContentControl({
      kind, placeholder: !['checkbox', 'picture'].includes(kind), text: PLACEHOLDERS[kind],
      items: kind === 'dropdown' || kind === 'combo' ? [{ display: 'Choose an item' }] : [],
    });
    if (kind === 'picture') {
      const resource = await app.pickPicture();
      if (resource) object.resource = resource;
    }
    app.edit(() => insertObject(model(), app.editor.selection, object));
    app.done();
  }

  /** The content control just before the caret or under it, and where it is. */
  function contentHere() {
    app.editor.readSelection();
    const at = app.editor.selection?.focus;
    if (!at) return null;
    for (const offset of [at.offset - 1, at.offset]) {
      if (offset < 0) continue;
      const object = objectAt(model(), { ...at, offset });
      if (object?.type === 'content') return object;
    }
    return null;
  }

  const change = (object, patch) => {
    app.edit(() => {
      Object.assign(object, cleanContentControl({ ...object, ...patch }));
      return app.editor.selection;
    });
    app.done();
  };

  /** A click on a content control fills it in: a tick, an entry of its list, a date, a picture, or its words. */
  async function fill(object) {
    if (app.editor.readOnly) return;
    const k = object.kind;
    if (k === 'checkbox') { change(object, { checked: !object.checked }); return; }
    if (k === 'picture') {
      const resource = await app.pickPicture();
      if (resource) change(object, { resource });
      return;
    }
    if (k === 'dropdown' || k === 'combo') {
      const items = object.items.map((item, i) => `<option value="${i}"${item.display === object.text ? ' selected' : ''}>${escapeHtml(item.display)}</option>`).join('');
      const body = k === 'dropdown'
        ? `<label>Entry<select data-field="pick" size="${Math.min(8, Math.max(2, object.items.length))}">${items}</select></label>`
        : `<label>Entry<input type="text" data-field="typed" list="cc-items" value="${escapeHtml(object.placeholder ? '' : object.text)}"><datalist id="cc-items">${object.items.map((item) => `<option value="${escapeHtml(item.display)}">`).join('')}</datalist></label>`;
      if (!await showPanel(CONTENT_KINDS[k], `<div class="panel-form">${body}</div>`, 'OK')) return;
      const f = readFields();
      const text = k === 'dropdown' ? object.items[Number(f.pick)]?.display : String(f.typed ?? '').trim();
      if (text) change(object, { text, placeholder: false });
      return;
    }
    if (k === 'date') {
      if (!await showPanel('Date', `<div class="panel-form"><label>Date<input type="date" data-field="date" value="${escapeHtml(object.date ?? '')}"></label></div>`, 'OK')) return;
      const date = String(readFields().date ?? '');
      if (date) change(object, { date, text: formatContentDate(date, object.format), placeholder: false });
      return;
    }
    const input = k === 'rich' ? `<textarea data-field="text" rows="4">${escapeHtml(object.placeholder ? '' : object.text)}</textarea>` : `<input type="text" data-field="text" value="${escapeHtml(object.placeholder ? '' : object.text)}">`;
    if (!await showPanel(CONTENT_KINDS[k], `<div class="panel-form"><label>Text${input}</label></div>`, 'OK')) return;
    const text = String(readFields().text ?? '');
    change(object, text ? { text, placeholder: false } : { text: PLACEHOLDERS[k], placeholder: true });
  }

  /** Form › Content Controls › Properties: its title, tag, list, date format and check marks. */
  async function contentProperties() {
    const object = contentHere();
    if (!object) { toast('Put the cursor just after a content control first'); return; }
    const k = object.kind;
    const parts = [
      `<p class="hint">${escapeHtml(CONTENT_KINDS[k])}</p>`,
      field('Title', 'alias', object.alias ?? ''),
      field('Tag', 'tag', object.tag ?? ''),
      !['checkbox', 'picture'].includes(k) ? check('Shows its placeholder', 'placeholder', object.placeholder) + field('Placeholder text', 'ph', object.placeholder ? object.text : PLACEHOLDERS[k]) : '',
      k === 'checkbox' ? field('Checked character', 'checkedChar', object.checkedChar) + field('Unchecked character', 'uncheckedChar', object.uncheckedChar) : '',
      k === 'dropdown' || k === 'combo' ? `<label>Entries, one a line: shown text, then a tab and its value if it differs<textarea data-field="items" rows="5">${escapeHtml(object.items.map((i) => (i.value !== i.display ? `${i.display}\t${i.value}` : i.display)).join('\n'))}</textarea></label>` : '',
      k === 'date' ? field('Date format (d, M, y as in dd/MM/yyyy or d MMMM yyyy)', 'format', object.format) : '',
    ];
    if (!await showPanel('Content Control Properties', `<div class="panel-form">${parts.join('')}</div>`, 'OK')) return;
    const f = readFields();
    const patch = { alias: f.alias, tag: f.tag };
    if (k === 'checkbox') Object.assign(patch, { checkedChar: f.checkedChar, uncheckedChar: f.uncheckedChar });
    if (f.items !== undefined) patch.items = String(f.items).split('\n').map((line) => line.split('\t')).filter(([d]) => d.trim()).map(([display, value]) => ({ display: display.trim(), value: (value ?? display).trim() }));
    if (k === 'date' && f.format) { patch.format = f.format; if (object.date && !object.placeholder) patch.text = formatContentDate(object.date, f.format); }
    if (!['checkbox', 'picture'].includes(k) && f.placeholder) Object.assign(patch, { placeholder: true, text: String(f.ph ?? '') || PLACEHOLDERS[k] });
    else if (!['checkbox', 'picture'].includes(k) && object.placeholder) patch.placeholder = false;
    change(object, patch);
  }

  /** The content control a click lands on, found by putting the caret just after it. */
  function clicked(holder) {
    const range = document.createRange();
    range.setStartAfter(holder);
    range.collapse(true);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    return contentHere();
  }

  return {
    controlProperties, formProperties, navigator, activationOrder, groupWizard, press, formData, insertContent, contentProperties, fill, clicked,
    OBJECT,
  };
}
