/** Insert › Field and Edit › Fields, Slide › Rename, Summary and Expand, Insert Slide from File, Paste Special and Edit Mode. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { OBJECT } from './core/editor/model.js';
import { SLIDE_FIELDS, SLIDE_FIELD_LABELS, makeField, slideName } from './core/formats/slide-fields.js';
import { splitParagraphs, parasFor, joinParagraphs } from './paragraphs.js';
import { makeId } from './ids.js';
import { renewIds } from './model.js';

/**
 * File › Wizards › Presentation: an outline made into slides, one per line at the margin, the lines indented below it its points.
 * @returns {{title: string, points: {text: string, level: number}[]}[]}
 */
export function outlineGroups(outline) {
  const groups = [];
  for (const raw of String(outline ?? '').replace(/\r\n?/g, '\n').split('\n').slice(0, 5000)) {
    const lead = /^([ \t]*)([-*•]\s+)?/.exec(raw);
    const text = raw.slice(lead[0].length).trim().slice(0, 500);
    if (!text) continue;
    const depth = Math.floor(lead[1].replace(/\t/g, '  ').length / 2) + (lead[2] ? 1 : 0);
    if (depth === 0 || !groups.length) {
      if (groups.length >= MAX_INSERTED) break;
      groups.push({ title: text, points: [] });
    } else groups.at(-1).points.push({ text, level: Math.min(8, depth - 1) });
  }
  return groups;
}

/** The slides of an outline put into a presentation: the first a title slide, its points the subtitle, the others a title and a list. */
export function fillFromOutline(model, groups) {
  groups.forEach((group, i) => {
    const slide = i === 0 ? model.slides[0] : model.addSlide(i, 'titleContent');
    if (i === 0) model.setLayout(slide.id, 'title');
    const put = (placeholder, value) => {
      const box = slide.elements.find((e) => e.placeholder === placeholder);
      if (box) model.setContent(slide.id, box.id, value.content, value.paras);
    };
    put('title', joinParagraphs([{ runs: [{ text: group.title }], level: 0 }]));
    if (!group.points.length) return;
    put(i === 0 ? 'subtitle' : 'body', joinParagraphs(group.points.map((p) => ({ runs: [{ text: p.text }], level: i === 0 ? 0 : p.level, ...(i === 0 ? {} : { list: 'bullet' }) }))));
  });
}

/** At most this many slides come in from one file at a time. */
const MAX_INSERTED = 500;

/**
 * @param {{model: () => Object, slideId: () => string, goTo: (id: string) => void, change: Function, toast: Function,
 *   text: Object, select: (ids: string[]) => void, chosen: () => Object[], editing: () => ?Object, lastEdited: () => ?string,
 *   pickPresentation: () => Promise<?string>, readPresentation: (path: string) => Promise<?{document: Object, images: Map}>,
 *   keepResource: (bytes: Uint8Array, name: string) => Promise<string>, clipboard: () => Promise<?{text: string, html: string}>,
 *   htmlRuns: (html: string) => Object[]}} app
 */
export function slideTools(app) {
  const model = () => app.model();
  const current = () => model().slide(app.slideId());
  const indexOf = (id) => model().slides.findIndex((s) => s.id === id);

  // Fields

  /** Insert › Field: at the caret of the box being edited, or in a new box in the middle of the slide, as Impress puts it. */
  function insertField(kind, fixed = false) {
    const object = makeField(kind, { fixed });
    if (!object || app.text.insertField(object)) return;
    const { w, h } = model().canvas;
    const place = freePlace(Math.round(w * 0.35), Math.round(h * 0.45), Math.round(h * 0.1));
    app.change(() => {
      const box = model().addElement(app.slideId(), {
        kind: 'text', style: 'body', ...place, w: Math.round(w * 0.3), h: Math.round(h * 0.1), content: [{ text: OBJECT, object }],
      });
      app.select([box.id]);
    });
  }

  /** A new box's place: lower down, a box at a time, while another already starts there, so one never hides the last. */
  function freePlace(x, y, height) {
    const { h } = model().canvas;
    const taken = new Set((model().slides.find((s) => s.id === app.slideId())?.elements ?? []).map((e) => `${Math.round(e.x)},${Math.round(e.y)}`));
    let at = y;
    for (let i = 0; i < 20 && taken.has(`${x},${at}`) && at + height * 2 < h; i++) at += height;
    return { x, y: at };
  }

  /** Edit › Fields: the field at the caret, or the first in the box chosen, given another kind, or made fixed or not. */
  async function editFields() {
    const near = app.text.fieldNearCaret();
    const box = near ? null : app.chosen().find((e) => e.kind === 'text' && (e.content ?? []).some((r) => r.object?.type === 'field'));
    const object = near?.object ?? box?.content.find((r) => r.object?.type === 'field')?.object;
    if (!object) {
      app.toast('Put the cursor next to a field, or choose a box that holds one');
      return;
    }
    const kinds = SLIDE_FIELDS.map((k) => `<option value="${k}"${k === object.field ? ' selected' : ''}>${SLIDE_FIELD_LABELS[k]}</option>`).join('');
    const ok = await showPanel('Edit Field', `
      <div class="form-grid">
        <label for="ef-kind">Field type</label>
        <select id="ef-kind" data-field="kind">${kinds}</select>
      </div>
      <fieldset><legend>A date or time</legend>
        <label class="inline"><input type="radio" name="ef-fixed" data-field="fixed" value="no"${object.fixed ? '' : ' checked'}> Variable, the moment it is shown</label>
        <label class="inline"><input type="radio" name="ef-fixed" data-field="fixed" value="yes"${object.fixed ? ' checked' : ''}> Fixed, the moment it was put in</label>
      </fieldset>`, 'OK');
    if (!ok) return;
    const values = readFields();
    const keep = values.kind === object.field && (values.fixed === 'yes') === Boolean(object.fixed);
    if (keep) return;
    const next = makeField(values.kind, { fixed: values.fixed === 'yes' });
    if (!next) return;
    if (near) {
      app.text.replaceField(near, next);
      return;
    }
    app.change(() => {
      let done = false;
      const content = box.content.map((run) => {
        if (done || run.object?.type !== 'field') return run;
        done = true;
        return { ...run, object: next };
      });
      model().setContent(app.slideId(), box.id, content, box.paras ?? null);
    });
  }

  // Slides

  /** Slide › Rename Slide: the name Slide Title fields show and Navigator lists. */
  async function renameSlide() {
    const slide = current();
    const index = indexOf(app.slideId());
    if (!slide || index < 0) {
      app.toast('Choose a slide first; a master is renamed from Slide Master');
      return;
    }
    const ok = await showPanel('Rename Slide', `<label>Name<input type="text" data-field="name" maxlength="100" value="${escapeHtml(slideName(slide, index + 1))}"></label>
      <p class="hint">Left empty, the slide is called by its number again.</p>`, 'OK');
    if (!ok) return;
    const name = String(readFields().name ?? '');
    try {
      app.change(() => model().renameSlide(slide.id, name));
    } catch (error) {
      app.toast(String(error?.message ?? error));
    }
  }

  /** Slide › Jump to Last Edited Slide. */
  function jumpToLastEdited() {
    const id = app.lastEdited();
    if (!id || indexOf(id) < 0) {
      app.toast('No slide has been changed yet');
      return;
    }
    app.goTo(id);
  }

  /** A slide's title as runs: its title box, or its name. */
  const titleRuns = (slide) => {
    const box = (slide.elements ?? []).find((e) => e.kind === 'text' && e.placeholder === 'title');
    const runs = (box?.content ?? []).filter((r) => !r.object).map((r) => ({ ...r, text: r.text.replace(/\n/g, ' ') }));
    if (runs.some((r) => r.text.trim())) return runs;
    return slide.name ? [{ text: slide.name }] : [];
  };

  /** Fills a new slide's placeholder with runs and paragraph settings. */
  const fill = (slide, placeholder, value) => {
    const box = slide.elements.find((e) => e.placeholder === placeholder);
    if (box) model().setContent(slide.id, box.id, value.content, value.paras);
  };

  /** Slide › Summary Slide: the titles of this slide and those after it, as a list on a new slide after the last. */
  function summarySlide() {
    const start = indexOf(app.slideId());
    if (start < 0) {
      app.toast('Choose a slide first');
      return;
    }
    const titles = model().slides.slice(start).map(titleRuns).filter((runs) => runs.length);
    if (!titles.length) {
      app.toast('None of these slides has a title to list');
      return;
    }
    let made = null;
    app.change(() => {
      made = model().addSlide(model().slides.length, 'titleContent');
      fill(made, 'body', joinParagraphs(titles.map((runs) => ({ runs, level: 0, list: 'bullet' }))));
    });
    if (made) app.goTo(made.id);
  }

  /** Slide › Expand Slide: a new slide for each first-level point of the outline, its points below it one level up. */
  function expandSlide() {
    const slide = current();
    const start = indexOf(app.slideId());
    const body = slide?.elements?.find((e) => e.kind === 'text' && /^body\d*$/.test(e.placeholder ?? '') && (e.content ?? []).some((r) => r.text.trim()));
    if (!body || start < 0) {
      app.toast('This slide has no outline to expand');
      return;
    }
    const paras = parasFor(body);
    const items = splitParagraphs(body.content).map((runs, i) => ({ runs, ...paras[i] }));
    const groups = [];
    for (const item of items) {
      if (item.level === 0) {
        if (item.runs.some((r) => r.text.trim())) groups.push({ title: item.runs, points: [] });
        else groups.push(null);
      } else if (groups.at(-1)) groups.at(-1).points.push({ ...item, level: item.level - 1 });
    }
    const kept = groups.filter(Boolean);
    if (!kept.length) {
      app.toast('The outline has no point at its first level');
      return;
    }
    app.change(() => {
      kept.forEach((group, i) => {
        const made = model().addSlide(start + 1 + i, 'titleContent');
        fill(made, 'title', joinParagraphs([{ runs: group.title, level: 0 }]));
        if (group.points.length) fill(made, 'body', joinParagraphs(group.points));
      });
    });
    app.toast(`${kept.length} slide(s) made from the outline`);
  }

  /** Slide › Insert Slide from File: chosen slides of another presentation after this one, their pictures and masters with them. */
  async function insertFromFile() {
    const path = await app.pickPresentation();
    if (!path) return;
    const read = await app.readPresentation(path);
    if (!read) return;
    const slides = (read.document.slides ?? []).slice(0, MAX_INSERTED);
    if (!slides.length) {
      app.toast('That file holds no slides');
      return;
    }
    const rows = slides.map((s, i) => {
      const title = titleRuns(s).map((r) => r.text).join('').trim();
      return `<label class="inline"><input type="checkbox" data-field="s${i}" checked> ${i + 1}. ${escapeHtml(title || slideName(s, i + 1))}</label>`;
    }).join('');
    const choice = await showChoice('Insert Slides', `<p>Slides of ${escapeHtml(path.split(/[\\/]/).pop())} to put after this one:</p><div class="check-list" style="max-height:50vh;overflow:auto">${rows}</div>`, [
      { id: 'cancel', label: 'Cancel' }, { id: 'ok', label: 'Insert', primary: true },
    ]);
    if (choice !== 'ok') return;
    const values = readFields();
    const picked = slides.filter((_, i) => values[`s${i}`]);
    if (!picked.length) return;

    // Pictures and fonts come in under names of this presentation.
    const names = new Map();
    for (const [name, bytes] of read.images ?? []) names.set(name, await app.keepResource(bytes, name));
    const rename = (value) => (typeof value === 'string' && names.has(value) ? names.get(value) : value);
    const fonts = new Map();
    const masters = new Map();
    const places = new Map();
    const came = [];
    const freshen = (element) => {
      if (element.resource) element.resource = rename(element.resource);
      if (element.fillLook?.image) element.fillLook.image = rename(element.fillLook.image);
      if (fonts.has(element.font)) element.font = fonts.get(element.font);
      for (const child of element.children ?? []) freshen(child);
    };
    const start = Math.max(0, indexOf(app.slideId())) + 1;
    let first = null;
    app.change(() => {
      const target = model();
      for (const font of read.document.fonts ?? []) {
        if (!font?.resource || !names.has(font.resource)) continue;
        fonts.set(font.id, target.addFont(font.name, names.get(font.resource)));
      }
      const masterOf = (id) => {
        if (!id) return null;
        if (masters.has(id)) return masters.get(id);
        const source = (read.document.masters ?? []).find((m) => m.id === id);
        if (!source) return null;
        const copy = structuredClone(source);
        copy.id = makeId('m');
        for (const element of renewIds(copy).elements ?? []) freshen(element);
        target.masters.push(copy);
        came.push(copy);
        masters.set(id, copy.id);
        return copy.id;
      };
      const taken = new Set(target.slides.map((s, i) => slideName(s, i + 1)));
      picked.forEach((source, i) => {
        const copy = structuredClone(source);
        copy.id = makeId('s');
        copy.master = masterOf(source.master);
        if (copy.backgroundImage) copy.backgroundImage = rename(copy.backgroundImage);
        if (copy.name && taken.has(copy.name)) delete copy.name;
        if (copy.name) taken.add(copy.name);
        copy.elements = copy.elements ?? [];
        for (const element of renewIds(copy).elements) freshen(element);
        places.set(source.id, copy.id);
        came.push(copy);
        target.slides.splice(start + i, 0, copy);
        first ??= copy.id;
      });
      // A click that went to a slide goes to its copy, or nowhere when that slide stayed behind.
      const aim = (element) => {
        if (element.action?.type === 'slide') {
          if (places.has(element.action.target)) element.action = { ...element.action, target: places.get(element.action.target) }; else delete element.action;
        }
        for (const child of element.children ?? []) aim(child);
      };
      for (const holder of came) for (const element of holder.elements ?? []) aim(element);
      // Loaded again, so whatever came in is held to the same limits as a file opened.
      target.load({ ...target.toJSON() });
      target.dirty = true;
    });
    if (first) app.goTo(first);
    app.toast(`${picked.length} slide(s) inserted`);
  }

  // Paste

  /** Edit › Paste Special › Paste Unformatted Text: the clipboard's text alone, in the box edited or in a new one. */
  async function pasteUnformatted() {
    const held = await app.clipboard();
    if (!held) return;
    if (!held.text) {
      app.toast('The clipboard holds no text');
      return;
    }
    putText([{ text: held.text }], true);
  }

  /** Edit › Paste with text on the clipboard: formatted where it is, in the box edited or in a new one. */
  function pasteText({ text: words, html }) {
    const runs = html ? app.htmlRuns(html) : [];
    if (runs.some((r) => r.text?.trim())) putText(runs, false); else putText([{ text: words }], true);
  }

  /** Edit › Paste Special: the clipboard as formatted or as plain text, chosen. */
  async function pasteSpecial() {
    const held = await app.clipboard();
    if (!held) return;
    if (!held.text && !held.html) {
      app.toast('The clipboard is empty');
      return;
    }
    const choices = [
      ...(held.html ? [['html', 'HTML (formatted text)']] : []),
      ...(held.text ? [['text', 'Unformatted text']] : []),
    ];
    const html = `<fieldset><legend>Paste the clipboard as</legend>${choices.map(([value, label], i) => `<label class="inline"><input type="radio" name="ps-as" data-field="as" value="${value}"${i === 0 ? ' checked' : ''}> ${label}</label>`).join('')}</fieldset>`;
    if (!(await showPanel('Paste Special', html, 'OK'))) return;
    const as = readFields().as;
    if (as === 'html') putText(app.htmlRuns(held.html), false);
    else putText([{ text: held.text }], true);
  }

  /** Runs put at the caret, or as a new box when none is edited. */
  function putText(runs, plain) {
    const clean = runs.map((r) => ({ ...r, text: String(r.text ?? '').replace(/\r\n?/g, '\n').replaceAll(OBJECT, '') })).filter((r) => r.text);
    if (!clean.length) return;
    if (plain ? app.text.insertText(clean.map((r) => r.text).join('')) : app.text.insertRuns(clean)) return;
    const { w, h } = model().canvas;
    app.change(() => {
      const box = model().addElement(app.slideId(), {
        kind: 'text', style: 'body', x: Math.round(w * 0.15), y: Math.round(h * 0.3), w: Math.round(w * 0.7), h: Math.round(h * 0.4), content: clean,
      });
      app.select([box.id]);
    });
  }

  return { insertField, editFields, renameSlide, jumpToLastEdited, summarySlide, expandSlide, insertFromFile, pasteText, pasteUnformatted, pasteSpecial };
}
