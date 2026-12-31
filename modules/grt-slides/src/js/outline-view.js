/** View › Outline: each slide's title and the points of its body as text, edited there and kept in the slides. */

import { splitParagraphs, parasFor, joinParagraphs } from './paragraphs.js';
import { OBJECT } from './core/editor/model.js';
import { escapeHtml } from './core/panel.js';

const MAX_LINES = 2000;

/** A slide's title box and the box of its points, as its layout placed them. */
export function outlineBoxes(slide) {
  const text = (slide?.elements ?? []).filter((e) => e.kind === 'text');
  return {
    title: text.find((e) => e.placeholder === 'title') ?? null,
    body: text.find((e) => e.placeholder === 'body' || e.placeholder === 'subtitle') ?? null,
  };
}

const textOf = (runs) => runs.map((r) => r.text).join('');

/** A box's text as outline lines, two spaces for each level down. */
export function outlineText(element) {
  if (!element) return '';
  const paras = parasFor(element);
  return splitParagraphs(element.content).map((runs, i) => `${'  '.repeat(paras[i]?.level ?? 0)}${textOf(runs)}`).join('\n');
}

/**
 * Outline lines back into a box's runs and paragraphs. A line whose words are unchanged keeps its look and its fields;
 * a changed one takes the look of its first run, and its fields, the object characters, in their order.
 * @returns {{content: Object[], paras: Object[]}}
 */
export function outlineRuns(element, text, { levels = true } = {}) {
  const old = splitParagraphs(element.content);
  const oldParas = parasFor(element);
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n').slice(0, MAX_LINES);
  // Lines are matched to the paragraphs they were: the same words from the top, then from the bottom, the rest in order.
  const wordsOf = lines.map((raw) => raw.replace(/^[ \t]*/, ''));
  const oldWords = old.map(textOf);
  let head = 0;
  while (head < lines.length && head < old.length && wordsOf[head] === oldWords[head]) head += 1;
  let tail = 0;
  while (tail < lines.length - head && tail < old.length - head && wordsOf[lines.length - 1 - tail] === oldWords[old.length - 1 - tail]) tail += 1;
  const middle = old.length - tail;
  const was = (i) => (i < head ? i : i >= lines.length - tail ? i - lines.length + old.length : i < middle ? i : -1);
  const paragraphs = lines.map((raw, n) => {
    const i = was(n);
    const lead = /^[ \t]*/.exec(raw)[0];
    const words = raw.slice(lead.length);
    const level = levels ? Math.min(8, Math.floor(lead.replace(/\t/g, '  ').length / 2)) : 0;
    const before = old[i] ?? [];
    const list = oldParas[i]?.list ?? oldParas[Math.max(0, head - 1)]?.list ?? oldParas[0]?.list;
    const para = { level, ...(list ? { list } : {}) };
    if (before.length && textOf(before) === words) return { runs: before, ...para };
    const look = before.find((r) => !r.object) ?? old.flat().find((r) => !r.object) ?? {};
    const { text: _t, object: _o, ...marks } = look;
    const objects = before.filter((r) => r.object);
    const runs = [];
    words.split(OBJECT).forEach((piece, k) => {
      if (k > 0 && objects[k - 1]) runs.push(objects[k - 1]);
      if (piece) runs.push({ ...marks, text: piece });
    });
    return { runs: runs.length ? runs : [{ ...marks, text: '' }], ...para };
  });
  return joinParagraphs(paragraphs);
}

/**
 * @param {Object} app
 * @param {() => Object} app.model
 * @param {HTMLElement} app.host where the outline goes
 * @param {(fn: Function) => void} app.change
 * @param {(slideId: string) => void} app.goTo
 */
export function outlineView(app) {
  const root = document.createElement('section');
  root.id = 'outline-view';
  root.className = 'outline-view';
  root.setAttribute('aria-label', 'Outline');
  app.host.append(root);

  let committing = false;

  function render() {
    // Text being typed keeps its caret, and a change kept as the focus moves on does not redraw under the next click; the outline is drawn again once it is left.
    if (committing || root.contains(document.activeElement)) return;
    root.innerHTML = app.model().slides.map((slide, i) => {
      const { title, body } = outlineBoxes(slide);
      const lines = Math.max(2, outlineText(body).split('\n').length + 1);
      return `<div class="outline-slide" data-id="${escapeHtml(slide.id)}">
        <span class="outline-number">${i + 1}</span>
        <div class="outline-parts">
          <textarea class="outline-title" data-part="title" rows="1" aria-label="Title of slide ${i + 1}"${title ? '' : ' disabled placeholder="This slide has no title box"'}>${escapeHtml(outlineText(title))}</textarea>
          <textarea class="outline-body" data-part="body" rows="${Math.min(lines, 30)}" aria-label="Points of slide ${i + 1}"${body ? '' : ' disabled placeholder="This slide has no box of points"'}>${escapeHtml(outlineText(body))}</textarea>
        </div>
      </div>`;
    }).join('');
  }

  function commit(area) {
    const slideId = area.closest('.outline-slide')?.dataset.id;
    const slide = app.model().slide(slideId);
    const box = outlineBoxes(slide)[area.dataset.part];
    if (!box || area.value === outlineText(box)) return;
    const { content, paras } = outlineRuns(box, area.value, { levels: area.dataset.part === 'body' });
    committing = true;
    try {
      app.change(() => app.model().setContent(slideId, box.id, content, paras));
    } finally {
      committing = false;
    }
  }

  root.addEventListener('focusin', (event) => {
    const slideId = event.target.closest?.('.outline-slide')?.dataset.id;
    if (slideId) app.goTo(slideId);
  });
  // What is typed is kept a moment after the typing stops, as the field is left, and before the view changes.
  let pending = null;
  const flush = () => {
    clearTimeout(pending?.timer);
    const area = pending?.area;
    pending = null;
    if (area?.isConnected) commit(area);
  };
  root.addEventListener('input', (event) => {
    if (!event.target.matches?.('textarea')) return;
    if (pending && pending.area !== event.target) flush();
    clearTimeout(pending?.timer);
    pending = { area: event.target, timer: setTimeout(flush, 600) };
  });
  root.addEventListener('focusout', (event) => {
    if (event.target.matches?.('textarea')) { if (pending?.area === event.target) flush(); else commit(event.target); }
    setTimeout(() => { if (!root.contains(document.activeElement)) render(); }, 0);
  });
  root.addEventListener('keydown', (event) => {
    const area = event.target;
    if (!area.matches?.('textarea')) return;
    // Enter in a title goes on to its points; Tab and Shift+Tab move the lines chosen a level down or up, as in Impress.
    if (area.dataset.part === 'title' && event.key === 'Enter') {
      event.preventDefault();
      area.closest('.outline-slide').querySelector('[data-part="body"]:not([disabled])')?.focus();
      return;
    }
    if (area.dataset.part !== 'body' || event.key !== 'Tab') return;
    event.preventDefault();
    const { value, selectionStart: start, selectionEnd: end } = area;
    const from = value.lastIndexOf('\n', start - 1) + 1;
    const to = value.indexOf('\n', end) === -1 ? value.length : value.indexOf('\n', end);
    const lines = value.slice(from, to).split('\n').map((l) => (event.shiftKey ? l.replace(/^( {1,2}|\t)/, '') : `  ${l}`));
    const block = lines.join('\n');
    area.value = value.slice(0, from) + block + value.slice(to);
    area.selectionStart = from;
    area.selectionEnd = from + block.length;
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });

  /** Keeps what is being typed now, before the presentation is saved or shown another way. */
  function keep() {
    if (pending) flush();
    else if (root.contains(document.activeElement) && document.activeElement.matches('textarea')) commit(document.activeElement);
  }

  return { render, keep, element: root };
}
