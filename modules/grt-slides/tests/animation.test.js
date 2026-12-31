// @vitest-environment jsdom

/** View › Animation, Master Notes and Master Handout: the deck, the dialogs, printing, and ODP and PPTX. */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const answers = [];
vi.mock('../src/js/core/panel.js', () => {
  const answer = async (html) => {
    document.getElementById('panel-body').innerHTML = html;
    await Promise.resolve();
    const next = answers.shift();
    return typeof next === 'function' ? next(document.getElementById('panel-body')) : next;
  };
  return {
    showPanel: async (title, html) => answer(html),
    showChoice: async (title, html) => answer(html),
    readFields: () => {
      const values = {};
      for (const field of document.getElementById('panel-body').querySelectorAll('[data-field]')) {
        const key = field.dataset.field;
        if (field.type === 'checkbox') values[key] = field.checked;
        else if (field.type === 'radio') { if (field.checked) values[key] = field.value; } else values[key] = field.value;
      }
      return values;
    },
    escapeHtml: (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
  };
});

const { SlidesModel } = await import('../src/js/model.js');
const { slidesMenus } = await import('../src/js/menus.js');
const { animationTools, addAnimations, changeAnimation, removeAnimation, moveAnimation, liveAnimations, objectName } = await import('../src/js/animation-tools.js');
const { printMasterTools, masterFromFields } = await import('../src/js/print-masters.js');
const { masterMarks } = await import('../src/js/show-settings.js');
const { printablePages, LAYOUTS } = await import('../src/js/printing.js');
const { readOdp, writeOdp } = await import('../src/js/core/formats/odp.js');
const { readPptx } = await import('../src/js/core/formats/pptx-read.js');
const { writePptx } = await import('../src/js/core/formats/pptx-write.js');
const { decodeBlock, encodeBlock } = await import('../src/js/core/package.js');

const through = (entries) => decodeBlock(encodeBlock(entries));
const partText = (entries, name) => { const d = entries.find((e) => e.name === name).data; return typeof d === 'string' ? d : new TextDecoder().decode(d); };
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

function deck() {
  const model = new SlidesModel();
  model.addSlide();
  const slide = model.slides[0];
  model.addElement(slide.id, { kind: 'text', x: 100, y: 100, w: 600, h: 120, content: [{ text: 'Title words' }] });
  model.addElement(slide.id, { kind: 'shape', shape: 'rect', x: 100, y: 400, w: 300, h: 200 });
  return model;
}

beforeEach(() => {
  answers.length = 0;
  document.body.innerHTML = '<div id="panel-body"></div><div id="surface"></div>';
});

describe('the View menu', () => {
  it('has Master Notes and Master Handout after Master Slide, and Animation after Slide Transition', () => {
    const calls = [];
    const printMasters = { notes: () => calls.push('notes'), handout: () => calls.push('handout') };
    const a = new Proxy({ printMasters, deck: (id) => calls.push(`deck:${id}`), text: { marks: [] }, drawing: { act: any, menus: new Proxy({}, { get: (_, key) => (key === 'nameItems' ? () => [] : () => ({ label: 'X', items: [] })) }) } }, { get: (t, k) => t[k] ?? any });
    const view = slidesMenus({ a, has: any }).find((m) => m.label === 'View').items;
    const labels = view.map((i) => i?.label ?? i);
    expect(labels.slice(labels.indexOf('Master Slide'), labels.indexOf('Master Slide') + 3)).toEqual(['Master Slide', 'Master Notes', 'Master Handout']);
    expect(labels[labels.indexOf('Slide Transition') + 1]).toBe('Animation');
    for (const label of ['Master Notes', 'Master Handout', 'Animation']) {
      const item = view.find((i) => i?.label === label);
      item.run();
      expect(item.aliases.length).toBeGreaterThan(0);
    }
    expect(calls).toEqual(['notes', 'handout', 'deck:animation']);
  });
});

describe('View › Animation', () => {
  it('adds, changes, orders and removes effects, each on an object of the slide', () => {
    const model = deck();
    const slide = model.slides[0];
    const [text, box] = slide.elements.map((e) => e.id);
    expect(addAnimations(slide, [text, 'gone'], { type: 'entrance', effect: 'fly-in', start: 'click', duration: 0.8, delay: 0, direction: 'from-left' })).toBe(1);
    addAnimations(slide, [box], { type: 'exit', effect: 'fade', start: 'after', duration: 1, delay: 0.5 });
    expect(slide.animations).toEqual([
      { element: text, type: 'entrance', effect: 'fly-in', start: 'click', duration: 0.8, delay: 0, direction: 'from-left' },
      { element: box, type: 'exit', effect: 'fade', start: 'after', duration: 1, delay: 0.5 },
    ]);
    expect(changeAnimation(slide, 1, { effect: 'zoom', repeat: 3 })).toBe(true);
    expect(slide.animations[1]).toMatchObject({ effect: 'zoom', repeat: 3, element: box });
    expect(moveAnimation(slide, 1, -1)).toBe(true);
    expect(slide.animations.map((a) => a.element)).toEqual([box, text]);
    expect(moveAnimation(slide, 0, -1)).toBe(false);
    // An object deleted takes its effects with it.
    slide.elements = slide.elements.filter((e) => e.id !== box);
    expect(liveAnimations(slide).map((a) => a.element)).toEqual([text]);
    expect(removeAnimation(slide, 0)).toBe(true);
    expect(slide.animations).toBeUndefined();
    expect(objectName({ kind: 'text', content: [{ text: 'Hello there' }] })).toBe('Text: Hello there');
  });

  it('lists the slide\'s effects in the deck and acts on the one chosen', async () => {
    const model = deck();
    const slide = model.slides[0];
    const [text, box] = slide.elements.map((e) => e.id);
    let selection = [text, box];
    const change = (fn) => fn();
    const tools = animationTools({ model: () => model, slide: () => slide, selection: () => selection, change, toast: vi.fn(), surface: () => document.getElementById('surface'), redraw: () => {} });
    const host = document.createElement('div');
    host.innerHTML = tools.html();
    expect(host.textContent).toContain('no animations');
    answers.push((panel) => { panel.querySelector('[data-field="effect"]').value = 'emphasis:spin'; panel.querySelector('[data-field="start"]').value = 'with'; return true; });
    await tools.add();
    expect(slide.animations.map((a) => [a.effect, a.start])).toEqual([['spin', 'with'], ['spin', 'with']]);
    host.innerHTML = tools.html();
    expect(host.querySelectorAll('[data-anim]')).toHaveLength(2);
    expect(host.textContent).toContain('Emphasis, Spin');
    tools.click({ target: host.querySelector('[data-anim="0"]') });
    tools.click({ target: host.querySelector('[data-anim-act="down"]') });
    expect(slide.animations.map((a) => a.element)).toEqual([box, text]);
    expect(tools.chosen()).toBe(1);
    answers.push((panel) => { panel.querySelector('[data-field="effect"]').value = 'exit:wipe'; panel.querySelector('[data-field="direction"]').value = 'from-top'; return true; });
    await tools.edit();
    expect(slide.animations[1]).toMatchObject({ element: text, type: 'exit', effect: 'wipe', direction: 'from-top' });
    tools.click({ target: host.querySelector('[data-anim-act="remove"]') });
    expect(slide.animations).toHaveLength(1);
    selection = [];
    const toast = vi.fn();
    await animationTools({ model: () => model, slide: () => slide, selection: () => [], change, toast, surface: () => null, redraw: () => {} }).add();
    expect(toast).toHaveBeenCalledWith('Select an object on the slide first');
  });

  const animated = () => {
    const model = deck();
    const slide = model.slides[0];
    const [text, box] = slide.elements.map((e) => e.id);
    slide.animations = [
      { element: text, type: 'entrance', effect: 'fly-in', start: 'click', duration: 0.5, delay: 0, direction: 'from-left' },
      { element: box, type: 'entrance', effect: 'fade', start: 'with', duration: 2, delay: 0.25 },
      { element: box, type: 'emphasis', effect: 'spin', start: 'click', duration: 1, delay: 0, repeat: 2 },
      { element: text, type: 'exit', effect: 'wipe', start: 'after', duration: 0.5, delay: 0, direction: 'from-right' },
      { element: box, type: 'exit', effect: 'disappear', start: 'click', duration: 0, delay: 0 },
    ];
    return new SlidesModel(model.toJSON());
  };

  it('is kept in OpenDocument as Impress writes its main sequence', () => {
    const model = animated();
    const json = model.toJSON();
    const content = partText(writeOdp(json).entries, 'content.xml');
    expect(content).toContain('<anim:seq presentation:node-type="main-sequence"><anim:par smil:begin="next"><anim:par smil:begin="0s"><anim:par smil:begin="0s" smil:fill="hold" presentation:node-type="on-click" presentation:preset-class="entrance" presentation:preset-id="ooo-entrance-fly-in" presentation:preset-sub-type="from-left"><anim:set smil:begin="0s" smil:dur="0.001s" smil:fill="hold" smil:attributeName="visibility" smil:to="visible" smil:targetElement="shape1"/>');
    expect(content).toContain('smil:attributeName="x" smil:values="0-width/2;x"');
    expect(content).toContain('presentation:node-type="with-previous" presentation:preset-class="entrance" presentation:preset-id="ooo-entrance-fade-in"');
    expect(content).toContain('<anim:par smil:begin="2s"><anim:par smil:begin="0s" smil:fill="hold" presentation:node-type="after-previous" presentation:preset-class="exit" presentation:preset-id="ooo-exit-wipe" presentation:preset-sub-type="from-right">');
    expect(content).toContain('smil:repeatCount="2"');
    expect(content).toMatch(/<draw:frame[^>]*draw:id="shape1" xml:id="shape1"/);
    const back = readOdp(through(writeOdp(json).entries));
    expect(back.losses.list().map((l) => l.what)).not.toContain('Animations');
    const slide = back.document.slides[0];
    const ids = slide.elements.map((e) => e.id);
    const expected = json.slides[0].animations.map((a) => ({ ...a, element: ids[json.slides[0].elements.findIndex((e) => e.id === a.element)] }));
    expect(slide.animations).toEqual(expected);
  });

  it('is kept in PowerPoint as its main sequence of effects', () => {
    const json = animated().toJSON();
    const out = writePptx(json);
    const xml = partText(out.entries, 'ppt/slides/slide1.xml');
    expect(xml).toContain('<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">');
    expect(xml).toContain('presetID="2" presetClass="entr" presetSubtype="8" fill="hold" nodeType="clickEffect"');
    expect(xml).toContain('<p:animEffect transition="out" filter="wipe(left)">');
    expect(xml).toContain('repeatCount="2000"');
    expect(xml.indexOf('<p:timing>')).toBeGreaterThan(xml.indexOf('</p:clrMapOvr>'));
    const back = readPptx(through(out.entries));
    expect(back.losses.list().map((l) => l.what).filter((w) => /nimation/.test(w))).toEqual([]);
    const slide = back.document.slides[0];
    const ids = slide.elements.map((e) => e.id);
    const expected = json.slides[0].animations.map((a) => ({ ...a, element: ids[json.slides[0].elements.findIndex((e) => e.id === a.element)] }));
    expect(slide.animations).toEqual(expected);
  });

  it('plays the plainest effect for one Slides does not have, and says so', () => {
    const json = animated().toJSON();
    const content = partText(writeOdp(json).entries, 'content.xml').replace('ooo-entrance-fly-in', 'ooo-entrance-venetian-blinds');
    const entries = writeOdp(json).entries.map((e) => (e.name === 'content.xml' ? { ...e, data: content } : e));
    const back = readOdp(through(entries));
    expect(back.document.slides[0].animations[0]).toMatchObject({ type: 'entrance', effect: 'appear' });
    expect(back.losses.list().map((l) => l.what)).toContain('Animation effects Slides does not have, played as the plainest of their kind');
  });
});

describe('View › Master Notes and Master Handout', () => {
  it('keeps what the dialog says, and draws it on the page', async () => {
    const model = deck();
    const tools = printMasterTools({ model: () => model, images: () => new Map(), change: (fn) => fn() });
    answers.push((panel) => {
      expect(panel.querySelector('[data-master-preview] .print-page, [data-master-preview] .master-page')).toBeTruthy();
      panel.querySelector('[data-field="showHeader"]').checked = true;
      panel.querySelector('[data-field="header"]').value = 'Course notes';
      panel.querySelector('[data-field="showDate"]').checked = true;
      panel.querySelector('[data-field="dateText"]').value = '1 March';
      panel.querySelector('[data-field="number"]').checked = true;
      return true;
    });
    await tools.notes();
    expect(model.notesMaster).toEqual({ header: 'Course notes', date: 'fixed', dateText: '1 March', number: true });
    answers.push((panel) => {
      panel.querySelector('[data-field="perPage"]').value = '9';
      panel.querySelector('[data-field="showFooter"]').checked = true;
      panel.querySelector('[data-field="footer"]').value = 'Handed out';
      panel.querySelector('[data-field="showDate"]').checked = true;
      panel.querySelector('[data-field="dateKind"][value="auto"]').checked = true;
      panel.querySelector('[data-field="dateKind"][value="fixed"]').checked = false;
      return true;
    });
    await tools.handout();
    expect(model.handout).toEqual({ footer: 'Handed out', date: 'auto', number: false, perPage: 9 });
    expect(masterFromFields({ showHeader: false, header: 'x', number: false }, false)).toEqual({ number: false });
    expect(masterMarks({ header: 'H', date: 'auto', number: true }, 3, new Date(2020, 0, 2)).map((m) => m.place)).toEqual(['header', 'date', 'number']);
  });

  it('prints the marks on notes and handouts, and every handout layout of Impress', () => {
    const model = deck();
    model.addSlide();
    model.notesMaster = { header: 'Course notes', number: true };
    const notes = printablePages(model, new Map(), { layout: 'notes', size: 'A4', orientation: 'portrait' });
    expect(notes.pages[1].querySelector('.print-header').textContent).toBe('Course notes');
    expect(notes.pages[1].querySelector('.print-number').textContent).toBe('2');
    expect(notes.pages[1].querySelector('.print-footer')).toBeNull();
    expect(Object.keys(LAYOUTS).filter((k) => k.startsWith('handouts-'))).toEqual(['handouts-1', 'handouts-2', 'handouts-3', 'handouts-4', 'handouts-6', 'handouts-9']);
    // A master never chosen keeps the plain count of pages.
    const handouts = printablePages(model, new Map(), { layout: 'handouts-1', size: 'A4', orientation: 'portrait' });
    expect(handouts.pages).toHaveLength(model.slides.length);
    expect(handouts.pages[0].querySelector('.print-footer').textContent).toBe(`1 / ${model.slides.length}`);
  });

  it('are kept in OpenDocument as LibreOffice keeps them', () => {
    const model = deck();
    model.notesMaster = { header: 'Course notes', date: 'fixed', dateText: '1 March', number: true };
    model.handout = { footer: 'Handed out', date: 'auto', number: false, perPage: 4 };
    const json = model.toJSON();
    const { entries } = writeOdp(json);
    const content = partText(entries, 'content.xml');
    const styles = partText(entries, 'styles.xml');
    expect(content).toContain('<presentation:header-decl presentation:name="hdr1">Course notes</presentation:header-decl>');
    expect(content).toMatch(/<presentation:notes draw:style-name="dp\d+" presentation:use-header-name="hdr1" presentation:use-date-time-name="dtd2">/);
    expect(styles).toMatch(/<style:handout-master presentation:presentation-page-layout-name="GRT_Handout" style:page-layout-name="PM2" draw:style-name="Mdp\d+" presentation:use-footer-name="ftr3" presentation:use-date-time-name="dtd4">/);
    expect(styles.match(/<presentation:placeholder presentation:object="handout"/g)).toHaveLength(4);
    expect(styles).toContain('presentation:class="header"><draw:text-box><text:p text:style-name="MP');
    const back = readOdp(through(entries)).document;
    expect(back.notesMaster).toEqual(json.notesMaster);
    expect(back.handout).toEqual(json.handout);
    expect(new SlidesModel(back).handout.perPage).toBe(4);
    // Nothing chosen, nothing written.
    const plain = writeOdp(deck().toJSON()).entries;
    expect(partText(plain, 'styles.xml')).not.toContain('handout-master');
    expect(partText(plain, 'content.xml')).not.toContain('presentation:notes');
  });

  it('say what PowerPoint does not keep of them', () => {
    const model = deck();
    model.notesMaster = { header: 'Course notes' };
    const out = writePptx(model.toJSON());
    expect(out.losses.list().map((l) => l.what)).toContain('Headers and footers of notes pages and handouts, and the handout layout');
  });
});
