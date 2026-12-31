/** Insert › Field › More Fields and Edit › Fields: Writer's Fields dialog, for document, function and user fields. */

import { insertObject, objectAt } from './core/editor/commands.js';
import { cleanField, FIELD_LABELS } from './core/editor/doc-fields.js';
import { escapeHtml } from './core/panel.js';

/** The dialog's three tabs, as Writer groups them. */
const GROUPS = [
  ['Document', ['page', 'pages', 'date', 'time', 'chapter', 'filename', 'words', 'characters']],
  ['Functions', ['input', 'placeholder', 'list', 'conditional', 'hidden-text', 'hidden-paragraph']],
  ['Variables', ['user']],
];

/** Which boxes each kind of field asks for. */
const ASKS = {
  input: ['hint', 'text'], placeholder: ['hint'], list: ['items'], conditional: ['condition', 'then', 'else'],
  'hidden-text': ['condition', 'text'], 'hidden-paragraph': ['condition'], user: ['name', 'value'],
};

/** The field the answers describe, before it is cleaned. */
export function fieldFrom(f) {
  const field = String(f.field ?? '');
  const lines = String(f.items ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
  switch (field) {
    case 'input': return { type: 'field', field, text: f.text ?? '', hint: f.hint ?? '' };
    case 'placeholder': return { type: 'field', field, hint: f.hint ?? '' };
    case 'list': return { type: 'field', field, items: lines, chosen: Math.max(0, lines.indexOf(String(f.chosen ?? '').trim())) };
    case 'conditional': return { type: 'field', field, condition: f.condition ?? '', then: f.then ?? '', else: f.else ?? '' };
    case 'hidden-text': return { type: 'field', field, condition: f.condition ?? '', text: f.text ?? '' };
    case 'hidden-paragraph': return { type: 'field', field, condition: f.condition ?? '' };
    case 'user': return { type: 'field', field, name: String(f.name ?? '').trim() };
    default: return { type: 'field', field };
  }
}

export function fieldsDialog(app) {
  const model = () => app.model();
  const sel = () => {
    app.editor.readSelection();
    return app.editor.selection;
  };

  /** The field just before the caret or under it, and where it is. */
  function fieldHere() {
    const at = sel()?.focus;
    if (!at) return null;
    for (const offset of [at.offset - 1, at.offset]) {
      if (offset < 0) continue;
      const where = { ...at, offset };
      const object = objectAt(model(), where);
      if (object?.type === 'field') return { object, where };
    }
    return null;
  }

  async function ask(current = null) {
    const values = model().userFields ?? {};
    const options = GROUPS.map(([group, kinds]) => `<optgroup label="${group}">${kinds.map((k) => `<option value="${k}"${current?.field === k ? ' selected' : ''}>${FIELD_LABELS[k]}</option>`).join('')}</optgroup>`).join('');
    const names = Object.keys(values).map((n) => `<option value="${escapeHtml(n)}">`).join('');
    const v = (key, fallback = '') => escapeHtml(current?.[key] ?? fallback);
    const row = (key, label, input) => `<label class="field" data-asks="${key}"><span>${label}</span>${input}</label>`;
    const html = `<div class="panel-form fields-dialog">
      <label class="field"><span>Type</span><select data-field="field" size="1">${options}</select></label>
      ${row('hint', 'Prompt', `<input type="text" data-field="hint" maxlength="200" value="${v('hint')}">`)}
      ${row('text', 'Text', `<input type="text" data-field="text" maxlength="2000" value="${v('text')}">`)}
      ${row('items', 'Items, one a line', `<textarea data-field="items" rows="4" maxlength="10000">${escapeHtml((current?.items ?? []).join('\n'))}</textarea>`)}
      ${row('items', 'Chosen', `<input type="text" data-field="chosen" maxlength="200" value="${escapeHtml(current?.items?.[current.chosen] ?? '')}">`)}
      ${row('condition', 'Condition', `<input type="text" data-field="condition" maxlength="500" value="${v('condition')}" placeholder="draft == 1">`)}
      ${row('then', 'Then', `<input type="text" data-field="then" maxlength="2000" value="${v('then')}">`)}
      ${row('else', 'Else', `<input type="text" data-field="else" maxlength="2000" value="${v('else')}">`)}
      ${row('name', 'Name', `<input type="text" data-field="name" maxlength="60" list="user-field-names" value="${v('name')}"><datalist id="user-field-names">${names}</datalist>`)}
      ${row('value', 'Value', `<input type="text" data-field="value" maxlength="2000" value="${escapeHtml(current?.field === 'user' ? values[current.name] ?? '' : '')}">`)}
      <p class="hint" data-asks="condition">A condition compares user fields with numbers or quoted text: draft == 1, lang EQ "it", a AND NOT b. Hidden text and paragraphs hide when it holds.</p>
      <p class="hint" data-asks="value">A user field's value is the document's: every User Field of that name shows it.</p>
    </div>`;
    const shown = app.showPanel(current ? 'Edit Fields' : 'Fields', html, current ? 'OK' : 'Insert');
    const body = document.getElementById('panel-body');
    const type = body?.querySelector('[data-field="field"]');
    const show = () => {
      const asks = ASKS[type.value] ?? [];
      for (const el of body.querySelectorAll('[data-asks]')) el.classList.toggle('hidden', !asks.includes(el.dataset.asks));
    };
    if (type) { type.addEventListener('change', show); show(); }
    if (!(await shown)) return null;
    const f = app.readFields();
    const object = cleanField(fieldFrom(f));
    if (!object) {
      app.toast(f.field === 'user' ? 'A user field needs a name of letters, digits and underscores' : f.field === 'list' ? 'An input list needs at least one item' : 'That field could not be made');
      return null;
    }
    return { object, value: f.field === 'user' ? String(f.value ?? '') : null };
  }

  /** Insert › Field › More Fields: any field, put at the caret. */
  async function insert() {
    if (!sel()) return;
    const made = await ask();
    if (!made) return;
    app.edit(() => {
      if (made.value !== null) model().userFields = { ...(model().userFields ?? {}), [made.object.name]: made.value };
      return insertObject(model(), app.editor.selection, made.object);
    });
    app.done();
  }

  /** Edit › Fields: the field at the caret, changed in place. */
  async function edit() {
    const found = fieldHere();
    if (!found) { app.toast('Put the cursor just after a field first'); return; }
    const made = await ask(found.object);
    if (!made) return;
    app.edit(() => {
      for (const key of Object.keys(found.object)) delete found.object[key];
      Object.assign(found.object, made.object);
      if (made.value !== null) model().userFields = { ...(model().userFields ?? {}), [made.object.name]: made.value };
      return app.editor.selection;
    });
    app.done();
  }

  return { insert, edit, fieldHere };
}
