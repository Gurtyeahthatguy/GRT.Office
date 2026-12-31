/** Projection. */

import { elementMarkup, backgroundCss } from './export.js';
import { showControl } from './render.js';
import { showSettings, animationSteps, shownAfter } from './show-settings.js';
import { slideName } from './core/formats/slide-fields.js';

/** How each effect moves, as keyframes of the element's own opacity, translate, scale, rotate and clip. */
export function effectFrames(a, canvas = { w: 1920, h: 1080 }) {
  const away = { 'from-bottom': `0px ${canvas.h}px`, 'from-top': `0px ${-canvas.h}px`, 'from-left': `${-canvas.w}px 0px`, 'from-right': `${canvas.w}px 0px` }[a.direction ?? 'from-bottom'];
  const cut = { 'from-bottom': 'inset(100% 0 0 0)', 'from-top': 'inset(0 0 100% 0)', 'from-left': 'inset(0 100% 0 0)', 'from-right': 'inset(0 0 0 100%)' }[a.direction ?? 'from-bottom'];
  const whole = 'inset(0 0 0 0)';
  const frames = {
    'entrance:appear': [{ opacity: 1 }, { opacity: 1 }],
    'entrance:fade': [{ opacity: 0 }, { opacity: 1 }],
    'entrance:fly-in': [{ translate: away }, { translate: '0px 0px' }],
    'entrance:wipe': [{ clipPath: cut }, { clipPath: whole }],
    'entrance:zoom': [{ scale: '0', opacity: 0 }, { scale: '1', opacity: 1 }],
    'emphasis:transparency': [{ opacity: 1 }, { opacity: 0.5, offset: 0.1 }, { opacity: 0.5, offset: 0.9 }, { opacity: 1 }],
    'emphasis:spin': [{ rotate: '0deg' }, { rotate: '360deg' }],
    'emphasis:grow': [{ scale: '1' }, { scale: '1.5' }],
    'emphasis:blink': [{ opacity: 1 }, { opacity: 0, offset: 0.01 }, { opacity: 0, offset: 0.99 }, { opacity: 1 }],
    'exit:disappear': [{ opacity: 1 }, { opacity: 1 }],
    'exit:fade': [{ opacity: 1 }, { opacity: 0 }],
    'exit:fly-out': [{ translate: '0px 0px' }, { translate: away }],
    'exit:wipe': [{ clipPath: whole }, { clipPath: cut }],
    'exit:zoom': [{ scale: '1', opacity: 1 }, { scale: '0', opacity: 0 }],
  };
  return frames[`${a.type}:${a.effect}`] ?? [{}, {}];
}

export class Presentation {
  /**
   * @param {HTMLElement} root a full-screen container, hidden while editing
   */
  constructor(root) {
    this.root = root;
    this.model = null;
    this.index = 0;
    this.typed = '';
    this.typedTimer = null;
    this.wakeLock = null;
    this.onExit = () => {};
    this.onMove = () => {};
    this.settings = showSettings({});
    this.timer = null;
    this.rehearsal = null;
    this.state = 'slide';
    this.played = 0;
    this.shows = 0;
    this.onPen = (event) => this.pen(event);

    this.onKey = (event) => this.key(event);
    this.onClick = (event) => this.click(event);
    this.onResize = () => this.fit();
    // Leaving fullscreen ends the presentation.
    this.onFullscreen = () => {
      if (!document.fullscreenElement && this.running) this.stop();
    };
  }

  get running() {
    return this.root.classList.contains('running');
  }

  /**
   * @param {Object} model whose slides are the ones to show, in order
   * @param {number} fromIndex
   * @param {{settings?: Object, rehearse?: (times: Map<string, number>) => void}} options
   */
  async start(model, fromIndex = 0, options = {}) {
    this.model = model;
    this.index = Math.max(0, Math.min(fromIndex, model.slides.length - 1));
    this.settings = showSettings(options.settings ?? {});
    // Rehearse Timings: the time each slide is shown, kept when the show ends.
    this.rehearsal = options.rehearse ? { times: new Map(), since: Date.now(), done: options.rehearse } : null;
    this.state = 'slide';
    this.played = 0;
    this.shows += 1;
    const show = this.shows;
    const ended = () => !this.running || this.shows !== show;

    this.root.classList.add('running');
    this.root.classList.toggle('no-pointer', !this.settings.pointer && !this.settings.pen);
    this.root.classList.toggle('pen', this.settings.pen);
    document.addEventListener('keydown', this.onKey, true);
    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('mousedown', this.onPen);
    window.addEventListener('resize', this.onResize);

    if (this.settings.mode !== 'window') {
      try {
        await document.documentElement.requestFullscreen();
        // Ended while the window was still growing: it goes back to its size.
        if (ended()) {
          if (!this.running && document.fullscreenElement) await document.exitFullscreen();
          return;
        }
        document.addEventListener('fullscreenchange', this.onFullscreen);
      } catch {
        // A refused fullscreen request is not a reason to abandon the
        // presentation.
      }
      if (ended()) return;
    }
    // Presentation always on top asks the window to stay above the others; without the permission it stays as it is.
    if (this.settings.onTop) this.onTop(true);

    await this.keepAwake();
    if (ended()) {
      if (!this.running) await this.letSleep();
      return;
    }
    this.render();
  }

  /** The window kept above the others, or let go; GRT asks Tauri, which may refuse. */
  async onTop(on) {
    try {
      await window.__TAURI__?.window?.getCurrentWindow?.().setAlwaysOnTop(on);
    } catch { /* not allowed */ }
  }

  /** The time the slide shown was on screen, added to what it had, while rehearsing. */
  clock() {
    if (!this.rehearsal) return;
    const slide = this.state === 'slide' ? this.model?.slides[this.index] : null;
    const now = Date.now();
    if (slide) this.rehearsal.times.set(slide.id, (this.rehearsal.times.get(slide.id) ?? 0) + (now - this.rehearsal.since) / 1000);
    this.rehearsal.since = now;
  }

  async stop() {
    this.clock();
    clearTimeout(this.timer);
    clearTimeout(this.typedTimer);
    this.typed = '';
    this.unveil();
    this.root.classList.remove('running', 'no-pointer', 'pen');
    this.root.replaceChildren();
    document.removeEventListener('keydown', this.onKey, true);
    this.root.removeEventListener('click', this.onClick);
    this.root.removeEventListener('mousedown', this.onPen);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('fullscreenchange', this.onFullscreen);
    if (this.settings.onTop) this.onTop(false);

    if (this.wakeLock) await this.letSleep();

    if (document.fullscreenElement) {
      try { await document.exitFullscreen(); } catch { /** already left. */ }
    }

    this.onExit();
    const rehearsal = this.rehearsal;
    this.rehearsal = null;
    if (rehearsal) rehearsal.done(rehearsal.times);
  }

  /** The screensaver may come back. */
  async letSleep() {
    const lock = this.wakeLock;
    this.wakeLock = null;
    try { await lock?.release(); } catch { /** already gone. */ }
  }

  /** Stops the screensaver from interrupting a talk. */
  async keepAwake() {
    try {
      if (navigator.wakeLock?.request) {
        this.wakeLock = await navigator.wakeLock.request('screen');
      }
    } catch {
      // Unsupported or refused.
    }
  }

  go(index, played = 0) {
    if (!this.model) return;
    this.clock();
    this.unveil();
    this.state = 'slide';
    this.index = Math.max(0, Math.min(index, this.model.slides.length - 1));
    this.played = played;
    this.render();
    this.onMove(this.index);
  }

  /** The steps of the slide's animations, when Slide Show Settings allows them. */
  steps() {
    return animationSteps(this.animations(this.model?.slides[this.index]));
  }

  /** A slide's animations of objects still on it, none when Slide Show Settings turns them off. */
  animations(slide) {
    if (!this.settings.animations || !slide?.animations?.length) return [];
    const ids = new Set(slide.elements.map((e) => e.id));
    return slide.animations.filter((a) => ids.has(a.element));
  }

  /** Forward: the next step of the slide's animations, the next slide, or the end, as Impress goes. */
  next() {
    if (this.state === 'end') { this.stop(); return; }
    if (this.state === 'pause') { this.go(0); return; }
    if (this.state === 'slide' && this.played < this.steps().length) {
      this.play(this.played);
      return;
    }
    if (this.index < this.model.slides.length - 1) { this.go(this.index + 1); return; }
    this.clock();
    if (this.settings.mode === 'loop') this.pause();
    else this.end();
  }

  /** Back: the slide before, shown as its animations leave it. */
  previous() {
    if (this.state === 'end' || this.state === 'pause') { this.go(this.model.slides.length - 1, Infinity); return; }
    if (this.index > 0) {
      const before = this.model.slides[this.index - 1];
      this.go(this.index - 1, animationSteps(this.animations(before)).length);
    }
  }

  /** After the last slide, a black screen until the next click ends the show. */
  end() {
    this.state = 'end';
    clearTimeout(this.timer);
    this.unveil();
    const screen = document.createElement('div');
    screen.className = 'present-end';
    screen.textContent = 'Click to exit presentation…';
    this.root.replaceChildren(screen);
  }

  /** Loop and repeat: the pause between one round and the next, with the program's name when the logo is asked for. */
  pause() {
    clearTimeout(this.timer);
    if (!this.settings.pause) { this.go(0); return; }
    this.state = 'pause';
    const screen = document.createElement('div');
    screen.className = 'present-end';
    if (this.settings.logo) screen.textContent = 'GRT Slides';
    this.root.replaceChildren(screen);
    this.timer = setTimeout(() => this.go(0), this.settings.pause * 1000);
  }

  /** Plays one step of the slide's animations. */
  play(index) {
    const step = this.steps()[index];
    if (!step) return;
    this.played = index + 1;
    for (const a of step) this.animate(a);
    this.schedule();
  }

  /** One effect on its element, in the slide's own units; where the browser cannot animate, the element ends as the effect leaves it. */
  animate(a) {
    const node = [...this.root.querySelectorAll('[data-el]')].find((n) => n.dataset.el === a.element);
    if (!node) return;
    const ms = (a.at ?? 0) * 1000;
    const duration = Math.max(1, a.duration * 1000);
    if (a.type === 'entrance') setTimeout(() => { node.style.visibility = 'visible'; }, ms);
    if (typeof node.animate === 'function' && a.effect !== 'appear' && a.effect !== 'disappear') {
      node.animate(effectFrames(a, this.model.canvas), { duration, delay: ms, iterations: a.repeat ?? 1, fill: a.type === 'emphasis' && a.effect === 'grow' ? 'forwards' : 'none', easing: 'ease-in-out' });
    }
    if (a.type === 'exit') setTimeout(() => { node.style.visibility = 'hidden'; }, ms + (a.effect === 'disappear' ? 0 : duration * (a.repeat ?? 1)));
  }

  /** The slide changes by itself after its time, unless slides are changed by hand or timings rehearsed. */
  schedule() {
    clearTimeout(this.timer);
    if (this.rehearsal || this.settings.manual || this.state !== 'slide' || this.root.dataset.veil) return;
    const slide = this.model.slides[this.index];
    // The time counts once the slide's animations have played.
    if (!(slide?.duration > 0) || this.played < this.steps().length) return;
    this.timer = setTimeout(() => this.next(), slide.duration * 1000);
  }

  /** Mouse pointer as pen: a line drawn over the slide while the button is down, kept until the slide changes. */
  pen(event) {
    if (!this.settings.pen || event.button !== 0 || event.target?.closest?.('.form-control, .present-navigator')) return;
    const surface = this.root.querySelector('.present-surface');
    if (!surface) return;
    event.preventDefault();
    let ink = surface.querySelector('svg.present-ink');
    if (!ink) {
      ink = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      ink.setAttribute('class', 'present-ink');
      ink.setAttribute('viewBox', `0 0 ${this.model.canvas.w} ${this.model.canvas.h}`);
      surface.append(ink);
    }
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    line.setAttribute('fill', 'none');
    line.setAttribute('stroke', '#e00000');
    line.setAttribute('stroke-width', '6');
    line.setAttribute('stroke-linecap', 'round');
    ink.append(line);
    const points = [];
    const at = (e) => {
      const box = surface.getBoundingClientRect();
      const scale = box.width ? this.model.canvas.w / box.width : 1;
      points.push(`${Math.round((e.clientX - box.left) * scale)},${Math.round((e.clientY - box.top) * scale)}`);
      if (points.length <= 5000) line.setAttribute('points', points.join(' '));
    };
    at(event);
    const up = () => { window.removeEventListener('mousemove', at); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', at);
    window.addEventListener('mouseup', up);
  }

  /** Black and white screens are standard practice for moving attention. */
  veil(colour) {
    const current = this.root.dataset.veil;
    // A covered slide waits: its time starts again when it is shown.
    if (current === colour) { this.unveil(); this.schedule(); } else {
      clearTimeout(this.timer);
      this.root.dataset.veil = colour;
      this.root.style.background = colour;
    }
  }

  unveil() {
    delete this.root.dataset.veil;
    this.root.style.background = '';
  }

  key(event) {
    if (!this.running) return;
    // A form control in use keeps its keys; Escape still ends the show.
    if (event.key !== 'Escape' && event.target?.closest?.('.form-control')) return;
    event.preventDefault();
    event.stopPropagation();

    const k = event.key;
    if (k === 'Escape') this.stop();
    else if (k === 'ArrowRight' || k === 'ArrowDown' || k === ' ' || k === 'PageDown' || k === 'Enter' || k === 'n' || k === 'N') this.next();
    else if (k === 'ArrowLeft' || k === 'ArrowUp' || k === 'PageUp' || k === 'Backspace' || k === 'p' || k === 'P') this.previous();
    else if (k === 'Home') this.go(0);
    else if (k === 'End') this.go(this.model.slides.length - 1);
    else if (k === 'b' || k === 'B') this.veil('#000000');
    else if (k === 'w' || k === 'W') this.veil('#ffffff');
    else if (k >= '0' && k <= '9') {
      // Typing a number jumps to that slide, after a pause long enough to
      // finish typing a two-digit one.
      this.typed += k;
      clearTimeout(this.typedTimer);
      this.typedTimer = setTimeout(() => {
        if (this.typed) this.go(this.placeOf(parseInt(this.typed, 10)));
        this.typed = '';
      }, 700);
    }
  }

  /** Where the slide of a number is in the show, or the first after it when it is left out. */
  placeOf(number) {
    const all = this.model.allSlides ?? this.model.slides;
    for (let i = Math.max(1, number) - 1; i < all.length; i += 1) {
      const at = this.model.slides.indexOf(all[i]);
      if (at >= 0) return at;
    }
    return this.model.slides.length - 1;
  }

  click(event) {
    if (event.target?.closest?.('.form-control')) return;
    const jump = event.target?.closest?.('[data-goto]');
    if (jump) { this.go(Number(jump.dataset.goto)); return; }
    if (this.rehearsal && event.target?.closest?.('.present-clock')) { this.next(); return; }
    if (this.state !== 'slide') { this.next(); return; }
    const acted = event.target?.closest?.('[data-action]');
    if (acted && this.act(JSON.parse(acted.dataset.action))) return;
    // With the pen, a click draws; with clicks on the background turned off, only keys change slides.
    if (this.settings.pen || !this.settings.clickChanges) return;
    // Left third goes back, the rest forward.
    if (event.clientX < window.innerWidth / 3) this.previous(); else this.next();
  }

  /** Format, Interaction: what a click on an object does; a web address is shown and never opened. */
  act(action) {
    const last = this.model.slides.length - 1;
    if (action.type === 'next') this.next();
    else if (action.type === 'previous') this.previous();
    else if (action.type === 'first') this.go(0);
    else if (action.type === 'last') this.go(last);
    else if (action.type === 'end') this.stop();
    else if (action.type === 'slide') {
      const at = this.model.slides.findIndex((slide) => slide.id === action.target);
      if (at < 0) return false;
      this.go(at);
    } else if (action.type === 'url') this.note(`This object leads to ${action.target}; GRT does not open it from a slide show.`);
    else return false;
    return true;
  }

  /** A line of text over the slide for a few seconds. */
  note(message) {
    const box = document.createElement('div');
    box.className = 'present-note';
    box.textContent = message;
    this.root.append(box);
    setTimeout(() => box.remove(), 4000);
  }

  fit() {
    const surface = this.root.querySelector('.present-surface');
    if (!surface || !this.model) return;

    const scale = Math.min(
      window.innerWidth / this.model.canvas.w,
      window.innerHeight / this.model.canvas.h,
    );
    surface.style.transform = `scale(${scale})`;
  }

  render() {
    const slide = this.model.slides[this.index];
    if (!slide) return;

    const surface = document.createElement('div');
    surface.className = 'present-surface';
    surface.style.width = `${this.model.canvas.w}px`;
    surface.style.height = `${this.model.canvas.h}px`;
    surface.style.background = backgroundCss(this.model, slide.id, this.images ?? new Map());

    const list = this.model.renderList(slide.id);
    surface.innerHTML = list.map((element) => elementMarkup(element, this.model, this.images ?? new Map())).join('');
    const animations = this.animations(slide);
    // Each element's markup is one node, so its click action goes on the node at its place.
    list.forEach((element, i) => {
      const node = surface.children[i];
      if (node && !element.fromMaster) node.dataset.el = element.id;
      // An element that comes in later waits hidden; one already gone, when coming back to a slide, stays so.
      if (node && animations.length && !shownAfter(animations, element.id, this.played)) node.style.visibility = 'hidden';
      // Form controls can be used in the show, as in Impress; what is typed there stays in the show.
      if (element.kind === 'control' && element.control && surface.children[i]) showControl(surface.children[i], element, false);
      if (element.action && surface.children[i]) {
        surface.children[i].dataset.action = JSON.stringify(element.action);
        surface.children[i].style.cursor = 'pointer';
      }
    });

    // The transition animates a wrapper, not the surface itself.
    const transition = ['fade', 'slide'].includes(slide.transition) ? slide.transition : 'none';
    const frame = document.createElement('div');
    frame.className = `present-frame t-${transition}`;
    frame.append(surface);

    const extras = [];
    // Rehearse Timings: the time on this slide, which a click on it moves on from.
    if (this.rehearsal) {
      const clock = document.createElement('button');
      clock.type = 'button';
      clock.className = 'present-clock';
      clock.textContent = '0:00';
      const began = Date.now();
      const tick = () => {
        if (!clock.isConnected) return;
        const seconds = Math.floor((Date.now() - began) / 1000);
        clock.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
        setTimeout(tick, 250);
      };
      setTimeout(tick, 250);
      extras.push(clock);
    }
    // Navigator visible: the slides of the show, a click on one going there.
    if (this.settings.navigator) {
      const nav = document.createElement('nav');
      nav.className = 'present-navigator';
      this.model.slides.forEach((s, i) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.goto = String(i);
        button.textContent = slideName(s, (this.model.allSlides ?? this.model.slides).indexOf(s) + 1);
        if (i === this.index) button.className = 'current';
        nav.append(button);
      });
      extras.push(nav);
    }

    this.root.replaceChildren(frame, ...extras);
    this.fit();
    // Effects that start with or after the slide play at once.
    const steps = this.steps();
    if (this.played === 0 && steps[0]?.[0] && steps[0][0].start !== 'click') this.play(0);
    else this.schedule();
  }
}
