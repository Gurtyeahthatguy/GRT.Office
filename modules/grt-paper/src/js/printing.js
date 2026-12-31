/** The document as printed pages: laid out as on screen, cut between lines. */

import { Renderer, fontStack, PT, MM, noteLine } from './core/editor/render.js';
import { documentFields } from './core/editor/fields.js';
import { fillPageNumbers } from './long.js';
import { slotFor, pageNumbers, titlePages } from './core/editor/model.js';
import { makePage, flowBreaks, flowPage, measuringColumn, picturesReady } from './core/print.js';
import { drawingHolder } from './core/editor/drawings.js';
import { watermarkElement } from './core/editor/watermark.js';
import { textLines, lineLabels, labelElement } from './core/editor/line-numbers.js';

const blockId = (element) => element.dataset.block ?? element.dataset.blockContainer;

/**
 * @param {PaperModel} model
 * @param {Map<string, string>} images resource path to a URL the page can show
 * @returns {Promise<{width: number, height: number, pages: HTMLElement[]}>}
 */
export async function printablePages(model, images = new Map()) {
  const box = model.pageBox();
  const margins = model.page.margins;
  const column = measuringColumn(box.contentWidth, 'surface print-body');
  try {
    new Renderer(column).draw(model, images, { footnotesAtEnd: false });
    await picturesReady(column);
    // Each footnote sits at the foot of the page its number is on, so its height is known before the pages are cut.
    const origin = column.getBoundingClientRect().top;
    const fields = documentFields(model);
    const footnoteBox = document.createElement('div');
    footnoteBox.className = 'surface print-body print-footnotes';
    column.after(footnoteBox);
    Object.assign(footnoteBox.style, { position: 'fixed', left: '-100000px', top: '0', width: `${box.contentWidth}mm`, fontSize: '0.85em' });
    const refs = [...column.querySelectorAll('[data-note="foot"]')].map((holder, i) => {
      const line = noteLine(fields.footnotes[i] ?? { object: { kind: 'foot', runs: [] }, label: holder.dataset.noteLabel });
      footnoteBox.append(line);
      return { top: holder.getBoundingClientRect().top - origin, line, height: line.getBoundingClientRect().height };
    });
    const SEPARATOR = 10;
    const footnotesIn = (start, end) => refs.filter((ref) => ref.top >= start - 0.5 && ref.top < end - 0.5);
    const windows = flowBreaks(column, box.contentHeight * MM, {
      keepWithNext: (element) => model.block(blockId(element))?.kind === 'heading',
      breakBefore: (element) => model.block(blockId(element))?.breakBefore === true,
      whole: (element) => element.matches('figure, .section-columns'),
      reserve: (start, end) => {
        const own = footnotesIn(start, end);
        return own.length ? own.reduce((sum, ref) => sum + ref.height, SEPARATOR) : 0;
      },
    });
    footnoteBox.remove();
    // The last page reaches down to its lowest drawing, as far as the page goes, so one below the last line is not cut off.
    const last = windows[windows.length - 1];
    const lowest = Math.max(0, ...[...column.querySelectorAll('.text-drawing')].map((d) => d.getBoundingClientRect().bottom - origin));
    if (last && lowest > last.end) last.end = Math.min(last.start + box.contentHeight * MM, lowest);

    // The number each page shows: a page break may number its pages afresh.
    const tops = [...column.querySelectorAll('[data-block], [data-block-container]')].map((element) => ({ id: blockId(element), top: element.getBoundingClientRect().top - origin }));
    const firsts = windows.map((w) => tops.find((t) => t.top >= w.start - 0.5 && t.top < w.end - 0.5)?.id ?? null);
    const shown = pageNumbers(firsts, model);
    const titles = titlePages(firsts, model);
    // Page numbers of the contents, the index and references, from where their targets landed.
    const pageAt = (top) => {
      const index = windows.findIndex((w) => top >= w.start - 0.5 && top < w.end - 0.5);
      return shown[index === -1 ? windows.length - 1 : index];
    };
    fillPageNumbers(column, (id) => {
      const target = column.querySelector(`[data-block="${CSS.escape(id)}"], [data-block-container="${CSS.escape(id)}"]`);
      return target ? pageAt(target.getBoundingClientRect().top - origin) : null;
    }, windows.length);

    // Line numbers, from where the lines fell in the one long column, each on the page its line went to.
    const pageOfTop = (top) => Math.max(0, windows.findIndex((w) => top >= w.start - 0.5 && top < w.end - 0.5));
    const numbered = model.lineNumbering ? lineLabels(textLines(column), model.lineNumbering, pageOfTop) : [];

    const body = model.styles.body ?? {};
    const running = {
      fontFamily: fontStack(body.font, model),
      fontSize: `${(body.size ?? 11) * 0.85 * PT}px`,
      color: '#333',
    };
    const pages = windows.map((window, index) => {
      const page = makePage(box.width, box.height);
      if (model.page.watermark) {
        // Behind the text and over the paper, in the middle of every page.
        page.style.isolation = 'isolate';
        page.append(watermarkElement(model.page.watermark, { left: `${box.width / 2}mm`, top: `${box.height / 2}mm`, width: box.width, height: box.height }));
      }
      const text = flowPage(column, window);
      text.className = 'surface print-body';
      Object.assign(text.style, {
        position: 'absolute', top: `${margins.top}mm`, left: `${margins.left}mm`, width: `${box.contentWidth}mm`,
      });
      for (const field of text.querySelectorAll('.field-page')) field.textContent = String(shown[index]);
      page.append(text);
      const lines = numbered.filter((label) => label.page === index);
      if (lines.length) {
        const layer = document.createElement('div');
        layer.className = 'line-numbers';
        Object.assign(layer.style, { position: 'absolute', top: `${margins.top}mm`, left: `${margins.left}mm`, width: `${box.contentWidth}mm`, height: '0', ...running });
        for (const label of lines) layer.append(labelElement({ ...label, top: label.top - window.start }, model.lineNumbering, shown[index]));
        page.append(layer);
      }
      // Drawings anchored to this page, from the top left of its text area; those in the background under the text.
      for (const o of (model.drawings ?? []).filter((d) => d.anchor?.type === 'page' && Math.min(d.anchor.page, windows.length) === index + 1)) {
        const drawn = drawingHolder(o, { objects: model.drawings, image: (x) => images.get(x.resource) ?? null });
        Object.assign(drawn.style, { left: `calc(${margins.left}mm + ${o.x}px)`, top: `calc(${margins.top}mm + ${o.y}px)`, zIndex: o.wrap === 'background' ? '0' : '2' });
        if (o.wrap === 'background') page.prepend(drawn); else page.append(drawn);
      }
      const own = footnotesIn(window.start, window.end);
      if (own.length) {
        const feet = document.createElement('div');
        feet.className = 'surface print-body print-footnotes';
        Object.assign(feet.style, {
          position: 'absolute', bottom: `${margins.bottom}mm`, left: `${margins.left}mm`, width: `${box.contentWidth}mm`,
          fontSize: '0.85em', borderTop: '0.5pt solid #333', paddingTop: '3px',
        });
        feet.append(...own.map((ref) => ref.line.cloneNode(true)));
        page.append(feet);
      }
      for (const part of ['header', 'footer']) {
        const slot = slotFor(model.page.running, part, index + 1, windows.length, shown[index], titles[index]);
        if (!slot) continue;
        const line = document.createElement('div');
        line.className = `print-${part}`;
        line.textContent = slot.text;
        Object.assign(line.style, running, {
          position: 'absolute', left: `${margins.left}mm`, width: `${box.contentWidth}mm`,
          textAlign: slot.align, whiteSpace: 'pre', overflow: 'hidden',
          [part === 'header' ? 'top' : 'bottom']: `${(part === 'header' ? margins.top : margins.bottom) * 0.4}mm`,
        });
        page.append(line);
      }
      return page;
    });
    return { width: box.width, height: box.height, pages };
  } finally {
    column.remove();
  }
}
