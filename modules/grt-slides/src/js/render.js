/** Model to DOM. */

import { elementMarkup, backgroundCss } from './export.js';
import { liveControlHtml, controlFontSize } from './form-tools.js';

/** A form control drawn as the controls it is: used out of design mode, inert in it. */
export function showControl(node, element, design) {
  node.innerHTML = liveControlHtml(element, design);
  node.classList.add('control-holder');
  node.classList.toggle('in-use', !design);
  node.style.fontSize = `${controlFontSize(element)}px`;
}

export class Renderer {
  /**
   * @param {HTMLElement} stage fills the available space
   * @param {HTMLElement} surface the slide itself, scaled inside the stage
   */
  constructor(stage, surface) {
    this.stage = stage;
    this.surface = surface;
    this.scale = 1;
    /** View, Zoom: null fits the slide to the stage, a number is the scale chosen; pan moves the slide off the middle. */
    this.zoom = null;
    this.pan = { x: 0, y: 0 };
  }

  /** Fits the slide into the stage, leaving a margin, or shows it at the zoom chosen. */
  fit(model) {
    const box = this.stage.getBoundingClientRect();
    const available = { w: box.width - 48, h: box.height - 48 };
    this.scale = this.zoom ?? Math.max(
      Math.min(available.w / model.canvas.w, available.h / model.canvas.h),
      0.05,
    );
    if (this.zoom === null) this.pan = { x: 0, y: 0 };
    const room = (size, length) => Math.max(0, (length * this.scale - size) / 2);
    this.pan = {
      x: Math.max(-room(available.w, model.canvas.w), Math.min(room(available.w, model.canvas.w), this.pan.x)),
      y: Math.max(-room(available.h, model.canvas.h), Math.min(room(available.h, model.canvas.h), this.pan.y)),
    };
    this.apply(model);
  }

  /** Back to the slide fitted whole, as a new or opened presentation starts. */
  reset() {
    this.zoom = null;
    this.pan = { x: 0, y: 0 };
  }

  apply(model, slideId = null, images = this.images ?? new Map()) {
    this.surface.style.width = `${model.canvas.w}px`;
    this.surface.style.height = `${model.canvas.h}px`;
    this.surface.style.transform = `translate(${this.pan.x}px, ${this.pan.y}px) scale(${this.scale})`;
    this.surface.style.background = backgroundCss(model, slideId, images);
  }

  /** Screen coordinates to slide coordinates. */
  toSlide(clientX, clientY) {
    const box = this.surface.getBoundingClientRect();
    return {
      x: (clientX - box.left) / this.scale,
      y: (clientY - box.top) / this.scale,
    };
  }

  /** Redraws a slide. */
  draw(model, slideId, selection = new Set(), extras = {}, images = new Map()) {
    this.images = images;
    this.apply(model, slideId, images);

    const list = model.renderList(slideId);
    const nodes = list.map((element) => {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = elementMarkup(element, model, images, list);

      const node = wrapper.firstElementChild;
      if (!node) return null;
      if (element.kind === 'control' && element.control && extras.controls) showControl(node, element, extras.controls.design);

      // Master elements are shown but not editable from the slide, so
      // they carry no id and the pointer passes straight through them.
      if (element.fromMaster) {
        node.classList.add('from-master');
        node.style.pointerEvents = 'none';
      } else {
        node.dataset.id = element.id;
        if (selection.has(element.id)) node.classList.add('selected');
      }

      return node;
    }).filter(Boolean);

    // Handles and guides go above everything, in their own layer, so a
    // selected element behind another one is still resizable.
    const overlay = document.createElement('div');
    overlay.className = 'overlay-layer draw-overlay';
    const over = overlayNodes(model, slideId, selection, extras);
    // View, Snap Guides, Snap Guides to Front off: the guides go under the objects.
    if (extras.guidesBehind) {
      const under = document.createElement('div');
      under.className = 'overlay-layer draw-overlay under-layer';
      under.append(...over.filter((n) => n.classList?.contains('snap-guide')));
      nodes.unshift(under);
    }
    overlay.append(...over.filter((n) => !(extras.guidesBehind && n.classList?.contains('snap-guide'))));
    nodes.push(overlay);

    this.surface.replaceChildren(...nodes);
  }
}

/** What goes over the slide: comment marks, then the drawing layer's handles, guides and previews. */
function overlayNodes(model, slideId, selection, extras) {
  const nodes = [];
  const slide = model.slide(slideId);
  if (!slide) return nodes;

  // Comment marks, their text as the tip under the pointer; never shown in the slide show or in what is exported.
  if (!extras.hideComments) {
    for (const comment of slide.comments ?? []) {
      const mark = document.createElement('div');
      mark.className = 'comment-mark';
      mark.dataset.comment = comment.id;
      mark.title = comment.text;
      Object.assign(mark.style, { left: `${comment.x}px`, top: `${comment.y}px` });
      nodes.push(mark);
    }
  }
  nodes.push(...(extras.overlay ?? []));
  return nodes;
}
