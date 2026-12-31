// @vitest-environment jsdom

/** Slide Show: Rehearse Timings, Custom Slide Show and Slide Show Settings, in the show and in ODP and PPTX. */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// The panels are filled in the page as the program fills them, and answered from a queue as a person would.
const answers = [];
const body = () => document.getElementById('panel-body');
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
const { showTools, settingsFromFields, applyTimings } = await import('../src/js/show-tools.js');
const { slidesToShow, showSettings } = await import('../src/js/show-settings.js');
const { Presentation } = await import('../src/js/present.js');
const { readOdp, writeOdp, isoDuration, seconds } = await import('../src/js/core/formats/odp.js');
const { readPptx } = await import('../src/js/core/formats/pptx-read.js');
const { writePptx } = await import('../src/js/core/formats/pptx-write.js');
const { decodeBlock, encodeBlock } = await import('../src/js/core/package.js');

const through = (entries) => decodeBlock(encodeBlock(entries));
const partText = (entries, name) => { const d = entries.find((e) => e.name === name).data; return typeof d === 'string' ? d : new TextDecoder().decode(d); };
const any = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => '' : key === Symbol.iterator ? function* none() {} : any), apply: () => any });

function deck(count = 4) {
  const model = new SlidesModel();
  while (model.slides.length < count) model.addSlide();
  model.slides.forEach((slide, i) => model.addElement(slide.id, { kind: 'text', x: 10, y: 10, w: 300, h: 80, content: [{ text: `Slide ${i + 1}` }] }));
  return model;
}

beforeEach(() => {
  answers.length = 0;
  document.body.innerHTML = '<div id="panel-body"></div><div id="present-root"></div>';
});

describe('the Slide Show menu', () => {
  it('has Rehearse Timings, Custom Slide Show and Slide Show Settings in Impress\'s order', () => {
    const calls = [];
    const shows = new Proxy({}, { get: (_, key) => () => calls.push(String(key)) });
    const a = new Proxy({ shows, text: { marks: [] }, drawing: { act: any, menus: new Proxy({}, { get: (_, key) => (key === 'nameItems' ? () => [] : () => ({ label: 'X', items: [] })) }) } }, { get: (t, k) => t[k] ?? any });
    const menu = slidesMenus({ a, has: any }).find((m) => m.label === 'Slide Show').items;
    expect(menu.map((i) => i?.label ?? i)).toEqual(['Start from First Slide', 'Start from Current Slide', 'Rehearse Timings', 'Presenter Console', 'separator', 'Custom Slide Show…', 'Slide Show Settings…']);
    for (const [label, name] of [['Rehearse Timings', 'rehearse'], ['Custom Slide Show…', 'customShows'], ['Slide Show Settings…', 'settingsDialog']]) {
      const item = menu.find((i) => i?.label === label);
      calls.length = 0;
      item.run();
      expect(calls).toEqual([name]);
      expect(item.aliases.length).toBeGreaterThan(0);
    }
  });
});

describe('Slide Show Settings and Custom Slide Show', () => {
  it('keeps what the dialog says, and runs the slides it names', async () => {
    const model = deck(4);
    model.slides[1].hidden = true;
    const steps = [];
    const tools = showTools({ model: () => model, change: (fn) => steps.push(fn()), toast: () => {}, present: vi.fn() });
    answers.push((panel) => {
      panel.querySelector('[data-field="range"][value="from"]').checked = true;
      panel.querySelector('[data-field="from"]').value = model.slides[2].id;
      panel.querySelector('[data-field="mode"][value="loop"]').checked = true;
      panel.querySelector('[data-field="pause"]').value = '7';
      panel.querySelector('[data-field="pointer"]').checked = false;
      panel.querySelector('[data-field="clickChanges"]').checked = false;
      return true;
    });
    await tools.settingsDialog();
    expect(model.show).toEqual({ range: 'from', from: model.slides[2].id, mode: 'loop', pause: 7, pointer: false, clickChanges: false });
    expect(slidesToShow(model).map((s) => model.slides.indexOf(s))).toEqual([2, 3]);
    expect(settingsFromFields({ range: 'all', mode: 'full', pointer: true, animations: true, clickChanges: true })).toEqual({});
    // A dialog closed changes nothing.
    answers.push(false);
    await tools.settingsDialog();
    expect(steps).toEqual([true]);
  });

  it('makes, copies, deletes and starts custom shows, their slides in the order chosen', async () => {
    const model = deck(4);
    const present = vi.fn();
    const tools = showTools({ model: () => model, change: (fn) => fn(), toast: () => {}, present });
    const [s1, , s3, s4] = model.slides.map((s) => s.id);
    answers.push('new', (panel) => {
      panel.querySelector('[data-field="name"]').value = 'Short';
      const all = panel.querySelector('[data-cs-all]');
      for (const o of all.options) o.selected = o.value === s4;
      panel.querySelector('[data-cs="add"]').click();
      for (const o of all.options) o.selected = o.value === s1 || o.value === s3;
      panel.querySelector('[data-cs="add"]').click();
      return true;
    }, 'copy', (panel) => { panel.querySelector('[data-field="use"]').checked = true; return 'ok'; });
    await tools.customShows();
    expect(model.customShows).toEqual([{ name: 'Short', slides: [s4, s1, s3] }, { name: 'Copy of Short', slides: [s4, s1, s3] }]);
    expect(model.show).toMatchObject({ range: 'custom', custom: 'Short' });
    expect(slidesToShow(model).map((s) => s.id)).toEqual([s4, s1, s3]);
    // The second show deleted, then the first started.
    answers.push((panel) => { panel.querySelector('input[name="cs"][value="1"]').checked = true; return 'delete'; }, 'start');
    await tools.customShows();
    expect(model.customShows.map((x) => x.name)).toEqual(['Short']);
    expect(present).toHaveBeenCalledWith({ custom: 'Short' });
    // Slides deleted leave the shows they were in.
    expect(new SlidesModel({ ...model.toJSON(), slides: model.toJSON().slides.slice(1) }).customShows[0].slides).toEqual([s4, s3]);
  });

  it('keeps the timings rehearsed when the person says so', async () => {
    const model = deck(2);
    let finish = null;
    const tools = showTools({ model: () => model, change: (fn) => fn(), toast: () => {}, present: (options) => { finish = options.rehearse; } });
    tools.rehearse();
    answers.push('yes');
    await finish(new Map([[model.slides[0].id, 4.26], [model.slides[1].id, 12]]));
    expect(model.slides.map((s) => s.duration)).toEqual([4.3, 12]);
    expect(applyTimings(model, new Map([['nope', 3]]))).toBe(0);
  });
});

describe('the slide show', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const run = async (model, settings = {}, options = {}) => {
    const show = new Presentation(document.getElementById('present-root'));
    show.onExit = vi.fn();
    const shown = Object.create(model);
    shown.slides = slidesToShow(model, settings);
    shown.showOf = model.slides;
    await show.start(shown, 0, { settings, ...options });
    return show;
  };
  const text = () => document.getElementById('present-root').textContent;

  it('ends on a black screen, and the next click leaves', async () => {
    const show = await run(deck(2));
    show.next();
    expect(text()).toContain('Slide 2');
    show.next();
    expect(text()).toContain('Click to exit presentation');
    show.previous();
    expect(text()).toContain('Slide 2');
    show.next();
    show.next();
    expect(show.onExit).toHaveBeenCalled();
  });

  it('loops after its pause, and changes slides by themselves after their time', async () => {
    const model = deck(2);
    model.slides[0].duration = 3;
    const show = await run(model, { mode: 'loop', pause: 5, logo: true });
    vi.advanceTimersByTime(3000);
    expect(show.index).toBe(1);
    show.next();
    expect(show.state).toBe('pause');
    expect(text()).toBe('GRT Slides');
    vi.advanceTimersByTime(5000);
    expect(show.state).toBe('slide');
    expect(show.index).toBe(0);
    // Changed by hand only, the time is not counted.
    const manual = await run(model, { manual: true });
    vi.advanceTimersByTime(10_000);
    expect(manual.index).toBe(0);
  });

  it('leaves clicks on the background alone when asked, and shows the navigator', async () => {
    const show = await run(deck(3), { clickChanges: false, navigator: true, pointer: false });
    const root = document.getElementById('present-root');
    expect(root.classList.contains('no-pointer')).toBe(true);
    show.click({ target: root.querySelector('.present-surface'), clientX: 900 });
    expect(show.index).toBe(0);
    show.click({ target: root.querySelector('[data-goto="2"]'), clientX: 900 });
    expect(show.index).toBe(2);
  });

  it('times each slide while rehearsing, and gives the times back at the end', async () => {
    const model = deck(2);
    const done = vi.fn();
    const show = await run(model, {}, { rehearse: done });
    expect(document.querySelector('.present-clock')).toBeTruthy();
    vi.advanceTimersByTime(4000);
    show.next();
    vi.advanceTimersByTime(2500);
    await show.stop();
    const times = done.mock.calls[0][0];
    expect([...times.values()].map((t) => Math.round(t * 10) / 10)).toEqual([4, 2.5]);
  });

  it('plays the slide\'s animations a click at a time, unless they are turned off', async () => {
    const model = deck(2);
    const slide = model.slides[0];
    const box = slide.elements[0];
    slide.animations = [{ element: box.id, type: 'entrance', effect: 'fade', start: 'click', duration: 0.5, delay: 0 }];
    const node = () => [...document.querySelectorAll('[data-el]')].find((n) => n.dataset.el === box.id);
    const show = await run(model);
    expect(node().style.visibility).toBe('hidden');
    show.next();
    vi.advanceTimersByTime(10);
    expect(node().style.visibility).toBe('visible');
    expect(show.index).toBe(0);
    show.next();
    expect(show.index).toBe(1);
    // Back on the slide, what came in is there.
    show.previous();
    expect(node().style.visibility).not.toBe('hidden');
    const plain = await run(model, { animations: false });
    expect(node().style.visibility).not.toBe('hidden');
    plain.next();
    expect(plain.index).toBe(1);
  });

  it('starts again with nothing of the show before: its animations, its number typed, its black screen', async () => {
    const model = deck(3);
    const slide = model.slides[0];
    slide.animations = [{ element: slide.elements[0].id, type: 'entrance', effect: 'fade', start: 'click', duration: 0.5, delay: 0 }];
    const root = document.getElementById('present-root');
    const show = await run(model);
    show.next();
    show.key({ key: 'b', preventDefault() {}, stopPropagation() {} });
    show.key({ key: '3', preventDefault() {}, stopPropagation() {} });
    await show.stop();
    vi.advanceTimersByTime(1000);
    expect(root.childElementCount).toBe(0);
    expect(root.dataset.veil).toBeUndefined();
    const shown = Object.create(model);
    shown.slides = model.slides;
    await show.start(shown, 0, {});
    expect(root.querySelector(`[data-el="${slide.elements[0].id}"]`).style.visibility).toBe('hidden');
  });

  it('leaves nothing running when it is ended while it is still starting', async () => {
    const model = deck(2);
    model.slides[0].duration = 2;
    let granted = null;
    document.documentElement.requestFullscreen = () => new Promise((resolve) => { granted = resolve; });
    try {
      const show = new Presentation(document.getElementById('present-root'));
      show.onMove = vi.fn();
      const starting = show.start(model, 0, {});
      await show.stop();
      granted();
      await starting;
      vi.advanceTimersByTime(5000);
      expect(document.getElementById('present-root').childElementCount).toBe(0);
      expect(show.onMove).not.toHaveBeenCalled();
    } finally { delete document.documentElement.requestFullscreen; }
  });

  it('counts only the time a slide is on screen while rehearsing, not the black screen at the end', async () => {
    const done = vi.fn();
    const show = await run(deck(1), {}, { rehearse: done });
    vi.advanceTimersByTime(3000);
    show.next();
    vi.advanceTimersByTime(60_000);
    show.previous();
    vi.advanceTimersByTime(1000);
    await show.stop();
    expect(Math.round([...done.mock.calls[0][0].values()][0])).toBe(4);
  });

  it('numbers its slides as the editor and the files do, hidden slides counted', async () => {
    const model = deck(3);
    model.slides[0].hidden = true;
    model.setFooter(model.slides.map((s) => s.id), { number: true });
    const show = await run(model);
    expect(text()).toContain('Slide 2');
    expect(document.querySelector('.present-surface').lastElementChild.textContent).toBe('2');
    // The number typed is the number seen.
    show.key({ key: '2', preventDefault() {}, stopPropagation() {} });
    vi.advanceTimersByTime(1000);
    expect(text()).toContain('Slide 2');
    await show.stop();
  });
});

describe('in the files', () => {
  const settings = (model) => ({ range: 'custom', custom: 'Short', mode: 'loop', pause: 10, logo: true, manual: true, pointer: false, pen: true, navigator: true, animations: false, clickChanges: false, onTop: true });

  it('are kept in OpenDocument as Impress keeps them', () => {
    expect(isoDuration(5)).toBe('PT00H00M05S');
    expect(isoDuration(3725.5)).toBe('PT01H02M05.5S');
    expect(seconds('PT00H01M05S')).toBe(65);
    expect(seconds('PT2.5S')).toBe(2.5);
    expect(seconds('junk')).toBe(0);
    const model = deck(3);
    model.slides[1].duration = 4.5;
    model.customShows = [{ name: 'Short', slides: [model.slides[2].id, model.slides[0].id] }];
    model.show = settings(model);
    const json = new SlidesModel(model.toJSON()).toJSON();
    const content = partText(writeOdp(json).entries, 'content.xml');
    expect(content).toContain('<presentation:settings presentation:show="Short" presentation:endless="true" presentation:pause="PT00H00M10S" presentation:show-logo="true" presentation:force-manual="true" presentation:mouse-visible="false" presentation:mouse-as-pen="true" presentation:start-with-navigator="true" presentation:animations="disabled" presentation:transition-on-click="disabled" presentation:stay-on-top="true"><presentation:show presentation:name="Short" presentation:pages="page3,page1"/></presentation:settings>');
    expect(content).toContain('presentation:transition-type="automatic" presentation:duration="PT00H00M04.5S"');
    const back = readOdp(through(writeOdp(json).entries)).document;
    expect(back.show).toEqual(settings());
    expect(back.customShows).toEqual([{ name: 'Short', slides: [back.slides[2].id, back.slides[0].id] }]);
    expect(back.slides.map((s) => s.duration)).toEqual([undefined, 4.5, undefined]);
    const reopened = new SlidesModel(back);
    expect(reopened.show).toEqual(settings());
    // A slide to start from, and a show in a window.
    model.show = { range: 'from', from: model.slides[1].id, mode: 'window' };
    const again = readOdp(writeOdp(new SlidesModel(model.toJSON()).toJSON(), new Map(), { flat: true }).text).document;
    expect(again.show).toEqual({ range: 'from', from: again.slides[1].id, mode: 'window' });
  });

  it('are kept in PowerPoint where it has a place for them', () => {
    const model = deck(3);
    model.slides[0].duration = 2;
    model.slides[0].transition = 'fade';
    model.customShows = [{ name: 'Short', slides: [model.slides[2].id, model.slides[0].id] }];
    model.show = { range: 'custom', custom: 'Short', mode: 'loop', pause: 0, manual: true, animations: false };
    const json = new SlidesModel(model.toJSON()).toJSON();
    const out = writePptx(json);
    expect(partText(out.entries, 'ppt/presentation.xml')).toContain('<p:custShowLst><p:custShow name="Short" id="0"><p:sldLst><p:sld r:id="rId4"/><p:sld r:id="rId2"/></p:sldLst></p:custShow></p:custShowLst>');
    expect(partText(out.entries, 'ppt/presProps.xml')).toContain('<p:showPr loop="1" showNarration="1" showAnimation="0" useTimings="0"><p:present/><p:custShow id="0"/></p:showPr>');
    expect(partText(out.entries, 'ppt/slides/slide1.xml')).toContain('<p:transition spd="med" advTm="2000"><p:fade/></p:transition>');
    expect(out.losses.empty).toBe(true);
    const back = readPptx(through(out.entries)).document;
    expect(back.customShows).toEqual([{ name: 'Short', slides: [back.slides[2].id, back.slides[0].id] }]);
    expect(back.show).toEqual({ range: 'custom', custom: 'Short', mode: 'loop', pause: 0, manual: true, animations: false });
    expect(back.slides[0]).toMatchObject({ duration: 2, transition: 'fade' });
    model.show = { range: 'from', from: model.slides[1].id, mode: 'window', pen: true };
    const second = writePptx(new SlidesModel(model.toJSON()).toJSON());
    expect(second.losses.lines()[0]).toMatch(/^Slide show settings PowerPoint has no place for/);
    expect(readPptx(through(second.entries)).document.show).toEqual({ range: 'from', from: expect.any(String), mode: 'window' });
    expect(showSettings({}).mode).toBe('full');
  });
});
