// @vitest-environment jsdom

/** Insert, Form Control and Tools, Forms: controls made, used, changed and ordered, kept with their forms in ODP. */

import { describe, it, expect, vi } from 'vitest';

// The panels answer as a person would: OK, with the fields set below.
let fields = {};
let shown = [];
vi.mock('../src/js/core/panel.js', () => ({
  showPanel: async (title, html) => { shown.push([title, html]); return true; },
  showChoice: async () => 'ok',
  readFields: () => fields,
  escapeHtml: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
}));

const { SlidesModel } = await import('../src/js/model.js');
const { slidesMenus } = await import('../src/js/menus.js');
const { formTools, FORM_CONTROLS, newControl, valueFrom, slideControls } = await import('../src/js/form-tools.js');
const { showControl } = await import('../src/js/render.js');
const { Presentation } = await import('../src/js/present.js');
const { readOdp, writeOdp } = await import('../src/js/core/formats/odp.js');
const { writePptx } = await import('../src/js/core/formats/pptx-write.js');
const { decodeBlock, encodeBlock } = await import('../src/js/core/package.js');

const through = (entries) => decodeBlock(encodeBlock(entries));
const partText = (entries, name) => { const d = entries.find((e) => e.name === name).data; return typeof d === 'string' ? d : new TextDecoder().decode(d); };
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DwHwQZYAwAZDsH+Wk8l1wAAAAASUVORK5CYII=';

function host(model = new SlidesModel()) {
  let selection = [];
  const steps = [];
  const app = {
    model: () => model,
    slide: () => model.slides[0],
    change: (fn) => { const r = fn(); steps.push(r); },
    toast: vi.fn(),
    select: (ids) => { selection = ids; },
    redraw: () => {},
    chosen: () => selection.map((id) => model.element(model.slides[0].id, id)).filter(Boolean),
    pickPicture: async () => PNG,
    pickFile: async () => 'answers.txt',
  };
  return { model, app, forms: formTools(app), steps, chosen: () => selection };
}

describe('the menus', () => {
  it('have Impress\'s Form Control entries and Tools, Forms, each with aliases', () => {
    const calls = [];
    const forms = new Proxy({}, { get: (_, key) => (...args) => { calls.push([String(key), ...args]); return false; } });
    const a = new Proxy({ forms, text: { marks: [] }, drawing: { act: any, menus: new Proxy({}, { get: (_, key) => (key === 'nameItems' ? () => [] : () => ({ label: 'X', items: [] })) }) } }, { get: (t, k) => t[k] ?? any });
    const menus = slidesMenus({ a, has: any });
    const insert = menus.find((m) => m.label === 'Insert').items.find((i) => i?.label === 'Form Control');
    expect(insert.items.map((i) => i.label)).toEqual(['Label', 'Text Box', 'Check Box', 'Option Button', 'List Box', 'Combo Box', 'Formatted Field', 'Date Field', 'Time Field', 'Numerical Field', 'Currency Field', 'Pattern Field', 'Group Box', 'Image Control', 'File Selection', 'Table Control', 'Navigation Bar']);
    for (const [i, item] of insert.items.entries()) {
      calls.length = 0;
      item.run();
      expect(calls).toEqual([['insert', FORM_CONTROLS[i][0]]]);
      expect(item.aliases.length).toBeGreaterThan(0);
    }
    const tools = menus.find((m) => m.label === 'Tools').items.find((i) => i?.label === 'Forms');
    const labels = tools.items.filter((i) => i !== 'separator');
    expect(labels.map((i) => i.label)).toEqual(['Design Mode', 'Control Wizards', 'Control Properties…', 'Form Properties…', 'Form Navigator…', 'Activation Order…', 'Add Field…', 'Open in Design Mode', 'Automatic Control Focus']);
    const names = ['toggleDesign', 'toggleWizards', 'controlProperties', 'formProperties', 'navigator', 'activationOrder', 'addField', 'toggleOpenInDesign', 'toggleAutoFocus'];
    labels.forEach((item, i) => {
      calls.length = 0;
      item.run();
      expect(calls[0][0]).toBe(names[i]);
      expect(item.aliases.length).toBeGreaterThan(0);
    });
    expect(menus.find((m) => m.label === 'Tools').items.map((i) => i?.label).indexOf('Forms')).toBe(menus.find((m) => m.label === 'Tools').items.map((i) => i?.label).indexOf('Media Player') + 1);
  });
});

describe('controls made, used and changed', () => {
  it('are put in the middle of the slide at Impress\'s size, chosen, in design mode', async () => {
    const { model, forms, chosen } = host();
    forms.toggleWizards();
    expect(forms.design()).toBe(false);
    await forms.insert('text');
    const [made] = slideControls(model.slides[0]);
    expect(made).toMatchObject({ kind: 'control', w: 280, h: 48, control: { type: 'text', name: 'TextBox1' } });
    expect(chosen()).toEqual([made.id]);
    expect(forms.design()).toBe(true);
    expect(new SlidesModel(model.toJSON()).slides[0].elements[0].control.type).toBe('text');
    expect(newControl('checkbox', { w: 1920, h: 1080 }, 0).control.label).toBe('Check Box');
  });

  it('ask their properties with the wizards on, and a group box asks for its option buttons', async () => {
    const { model, forms } = host();
    fields = { name: 'Fruit', entries: 'Apple\nPear', default: 'Pear', dropdown: true, form: 'Form', tabIndex: '3', enabled: true, printable: true };
    await forms.insert('list');
    const list = slideControls(model.slides[0])[0];
    expect(list.control).toMatchObject({ name: 'Fruit', entries: ['Apple', 'Pear'], default: 'Pear', value: 'Pear', dropdown: true, tabIndex: 3 });
    fields = { label: 'Size', options: 'Small\nLarge' };
    await forms.insert('group');
    const all = slideControls(model.slides[0]);
    const radios = all.filter((e) => e.control.type === 'radio');
    expect(all.some((e) => e.control.type === 'group' && e.control.label === 'Size')).toBe(true);
    expect(radios.map((e) => [e.control.label, e.control.group, e.control.state])).toEqual([['Small', 'Group2', true], ['Large', 'Group2', false]]);
    fields = { picture: 'choose', name: 'Logo', label: '', form: 'Form', enabled: true, printable: true };
    await forms.insert('image');
    expect(slideControls(model.slides[0]).find((e) => e.control.type === 'image').control.picture).toBe(PNG);
  });

  it('keep what they are set to out of design mode, one option button of a group at a time', async () => {
    const { model, forms } = host();
    forms.toggleWizards();
    for (const type of ['checkbox', 'radio', 'radio', 'number', 'pattern', 'text', 'file']) await forms.insert(type);
    const [box, r1, r2, num, pattern, text, file] = slideControls(model.slides[0]);
    for (const r of [r1, r2]) r.control.group = 'G';
    pattern.control = { ...pattern.control, mask: 'NNLNN', literal: '__-__' };
    forms.toggleDesign();
    expect(forms.design()).toBe(false);
    const fire = async (element, input, type = 'change') => {
      const holder = document.createElement('div');
      holder.className = 'form-control';
      holder.dataset.control = element.id;
      holder.append(input);
      await forms.use({ type, target: input });
    };
    const input = (props) => Object.assign(document.createElement('input'), props);
    await fire(box, input({ type: 'checkbox', checked: true }));
    expect(box.control.state).toBe(true);
    await fire(r1, input({ type: 'radio', checked: true }));
    await fire(r2, input({ type: 'radio', checked: true }));
    expect([r1.control.state, r2.control.state]).toEqual([false, true]);
    await fire(num, input({ type: 'number', value: '42' }));
    expect(num.control.value).toBe(42);
    await fire(pattern, input({ value: '12-34' }));
    expect(pattern.control.value).toBe('1234');
    await fire(text, input({ value: 'Hello' }));
    expect(text.control.value).toBe('Hello');
    const browse = document.createElement('button');
    browse.dataset.pick = 'file';
    await fire(file, browse, 'click');
    expect(file.control.value).toBe('answers.txt');
    // In design mode nothing is used.
    forms.toggleDesign();
    await fire(text, input({ value: 'Changed' }));
    expect(text.control.value).toBe('Hello');
    expect(valueFrom({ type: 'label' }, input({}))).toBeNull();
  });

  it('are drawn as controls, used out of design mode and inert in it', () => {
    const element = { id: 'c1', kind: 'control', w: 280, h: 48, control: newControl('text', { w: 1920, h: 1080 }, 0, { value: 'Hi' }).control };
    const node = document.createElement('div');
    showControl(node, element, true);
    expect(node.querySelector('input').disabled).toBe(true);
    expect(node.classList.contains('in-use')).toBe(false);
    showControl(node, element, false);
    expect(node.querySelector('input').disabled).toBe(false);
    expect(node.querySelector('input').value).toBe('Hi');
    expect(node.classList.contains('in-use')).toBe(true);
    expect(node.style.fontSize).toBe('24px');
  });

  it('can be used in the slide show, which leaves their keys alone', () => {
    const model = new SlidesModel();
    model.addDrawing(model.slides[0].id, newControl('text', model.canvas, 0));
    const root = document.createElement('div');
    root.classList.add('running');
    const show = new Presentation(root);
    show.model = model;
    show.render();
    const field = root.querySelector('.form-control input');
    expect(field.disabled).toBe(false);
    const go = vi.spyOn(show, 'go');
    const event = { key: ' ', target: field, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    show.key(event);
    expect(go).not.toHaveBeenCalled();
    expect(event.preventDefault).not.toHaveBeenCalled();
  });
});

describe('Tools, Forms', () => {
  it('orders the controls, names forms, adds a field and keeps the options', async () => {
    const { model, forms } = host();
    forms.toggleWizards();
    await forms.insert('text');
    await forms.insert('checkbox');
    const [a, b] = slideControls(model.slides[0]);
    forms.order([b.id, a.id]);
    expect(slideControls(model.slides[0]).map((e) => e.id)).toEqual([b.id, a.id]);
    fields = { newForm: 'Survey' };
    await forms.navigator();
    expect(model.slides[0].forms.map((f) => f.name)).toEqual(['Form', 'Survey']);
    fields = { form: 'Form', name: 'Answers', cycle: 'current', action: 'https://example.org/send', method: 'post', encoding: 'text/plain', target: '' };
    await forms.formProperties();
    shown = [];
    expect(model.slides[0].forms.find((f) => f.name === 'Answers')).toMatchObject({ cycle: 'current', action: 'https://example.org/send', method: 'post' });
    expect(slideControls(model.slides[0]).every((e) => e.control.form === 'Answers' || e.control.form === undefined)).toBe(true);
    fields = { field: 'City', form: 'Survey' };
    await forms.addField();
    const added = slideControls(model.slides[0]).filter((e) => e.control.form === 'Survey');
    expect(added.map((e) => [e.control.type, e.control.label ?? e.control.field])).toEqual([['label', 'City'], ['text', 'City']]);
    forms.toggleOpenInDesign();
    forms.toggleAutoFocus();
    expect(model.formOptions).toEqual({ openInDesign: true, autoFocus: true });
    expect(new SlidesModel(model.toJSON()).formOptions).toEqual({ openInDesign: true, autoFocus: true });
    // A presentation opened in design mode starts in it.
    const again = host(new SlidesModel(model.toJSON()));
    expect(again.forms.design()).toBe(true);
  });

  it('gives the first control the focus when the slide is shown, with Automatic Control Focus', async () => {
    const { model, forms } = host();
    forms.toggleWizards();
    await forms.insert('label');
    await forms.insert('text');
    forms.toggleDesign();
    const root = document.createElement('div');
    for (const element of slideControls(model.slides[0])) {
      const node = document.createElement('div');
      showControl(node, element, false);
      root.append(node);
    }
    document.body.append(root);
    expect(forms.focusFirst(root)).toBe(false);
    forms.toggleAutoFocus();
    expect(forms.focusFirst(root)).toBe(true);
    expect(document.activeElement.tagName).toBe('INPUT');
  });
});

describe('controls in the files', () => {
  it('are kept in OpenDocument with their forms, as Impress keeps them in each page', async () => {
    const { model, forms } = host();
    forms.toggleWizards();
    for (const type of ['text', 'checkbox', 'list', 'image']) await forms.insert(type);
    const byType = (type) => slideControls(model.slides[0]).find((e) => e.control.type === type);
    const [text, box, list, image] = ['text', 'checkbox', 'list', 'image'].map(byType);
    forms.update(text.id, { value: 'Hello', help: 'Your name' });
    forms.update(box.id, { state: true, label: 'Agree' });
    forms.update(list.id, { entries: ['Apple', 'Pear'], value: 'Pear' });
    forms.update(image.id, { picture: PNG });
    model.slides[0].forms = [{ name: 'Form', cycle: 'page', action: 'https://example.org/' }];
    model.formOptions = { autoFocus: true };
    const json = new SlidesModel(model.toJSON()).toJSON();
    const { entries, losses } = writeOdp(json);
    expect(losses.empty).toBe(true);
    const content = partText(entries, 'content.xml');
    expect(content).toMatch(/<draw:page [^>]*><office:forms form:automatic-focus="true" form:apply-design-mode="false"><form:form form:name="Form"/);
    expect(content).toContain('draw:layer="controls"');
    expect(content).toContain('draw:control="control1"');
    expect(entries.some((e) => /^Pictures\/control\d+\.png$/.test(e.name))).toBe(true);
    const { document } = readOdp(through(entries));
    const back = document.slides[0].elements.filter((e) => e.kind === 'control');
    const found = (type) => back.find((e) => e.control.type === type);
    expect(back.map((e) => e.control.type).sort()).toEqual(['checkbox', 'image', 'list', 'text']);
    expect(found('text').control).toMatchObject({ value: 'Hello', help: 'Your name' });
    expect(found('checkbox').control).toMatchObject({ state: true, label: 'Agree' });
    expect(found('list').control).toMatchObject({ entries: ['Apple', 'Pear'], value: 'Pear' });
    expect(found('image').control.picture).toMatch(/^data:image\/png;base64,/);
    expect(found('text')).toMatchObject({ x: text.x, w: text.w });
    expect(document.slides[0].forms).toEqual([{ name: 'Form', cycle: 'page', action: 'https://example.org/' }]);
    expect(document.formOptions).toEqual({ autoFocus: true });
    const reopened = new SlidesModel(document);
    expect(reopened.slides[0].elements.filter((e) => e.kind === 'control')).toHaveLength(4);
    expect(writePptx(json).losses.list().map((l) => l.what)).toContain('Form controls, which PowerPoint keeps only as ActiveX');
  });
});
