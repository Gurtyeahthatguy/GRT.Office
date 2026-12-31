/**
 * Writing mode, after Zettlr, FocusWriter and Manuskript: the text alone on the
 * screen, the line being written kept in the middle, the other paragraphs dimmed
 * if asked, a word goal and the readability of the text. Its options are the
 * program's settings; nothing of it is written into the document.
 */

import { showPanel, readFields, isDialogOpen, escapeHtml } from './panel.js';
import { isPaletteOpen } from './palette.js';
import { isHelpOpen } from './help.js';
import { NAMES as LANGUAGE_NAMES } from './language.js';
import { readabilityOf, paragraphsOf, MIN_WORDS } from './readability.js';

export const WRITING_DEFAULTS = { typewriter: true, dim: false, goal: 0, goalOf: 'session', showGoal: true, showReadability: true };
export const MAX_GOAL = 1_000_000;

/** The options as stored, unknown keys dropped and each one of its kind. */
export function cleanWriting(raw) {
  const out = { ...WRITING_DEFAULTS };
  for (const key of ['typewriter', 'dim', 'showGoal', 'showReadability']) if (typeof raw?.[key] === 'boolean') out[key] = raw[key];
  const goal = Number(raw?.goal);
  if (Number.isFinite(goal) && goal >= 0) out.goal = Math.min(MAX_GOAL, Math.floor(goal));
  if (raw?.goalOf === 'session' || raw?.goalOf === 'document') out.goalOf = raw.goalOf;
  return out;
}

/**
 * How far the goal is: the words of the session or of the whole document against it; null with no goal.
 * @returns {?{done: number, goal: number, of: string, fraction: number, reached: boolean}}
 */
export function goalProgress(writing, words, sessionStart = 0) {
  const o = cleanWriting(writing);
  if (!o.goal) return null;
  const done = o.goalOf === 'session' ? Math.max(0, words - sessionStart) : Math.max(0, words);
  return { done, goal: o.goal, of: o.goalOf, fraction: Math.min(1, done / o.goal), reached: done >= o.goal };
}

const count = (n) => n.toLocaleString('en-US');

/** The goal in words, as the status bar and the strip show it. */
export function goalText(progress) {
  if (!progress) return '';
  const where = progress.of === 'session' ? ' this session' : '';
  return `${count(progress.done)} of ${count(progress.goal)} words${where}${progress.reached ? ', goal reached' : ''}`;
}

/** The index in a few words, or nothing when there is none. */
export function readabilityText(result) {
  if (!result?.formula || result.score === null) return '';
  return `${result.formula} ${result.score}, ${result.band}`;
}

/** How far to scroll so a caret's line sits in the middle of the view; 0 within a pixel or two. */
export function centreDelta(caret, view) {
  if (!caret || !view || !(view.height > 0) || !(caret.height > 0)) return 0;
  const delta = (caret.top + caret.height / 2) - (view.top + view.height / 2);
  return Math.abs(delta) < 2 ? 0 : Math.round(delta);
}

/**
 * @param {{
 *   surface: HTMLElement, scroll: () => HTMLElement, root?: HTMLElement,
 *   settings: () => Object, save: () => void,
 *   document: () => Object, words: () => number, blocks: () => Object[], language: () => string,
 *   escapeFree?: () => boolean, busy?: () => boolean, refuse?: () => ?string,
 *   changed?: (on: boolean) => void, toast?: Function,
 * }} app
 */
export function writingMode(app) {
  const doc = app.surface.ownerDocument;
  const view = doc.defaultView;
  const root = app.root ?? doc.body;
  app.surface.classList.add('writing-surface');

  let active = false;
  let strip = null;
  let sessionDoc = null;
  let sessionStart = 0;
  let marked = [];
  // The line is kept in the middle after keys, not after a click, so the text does not jump under the mouse.
  let keyed = false;
  let frame = 0;
  let wordsTimer = null;
  let readTimer = null;

  // The options are made safe once each time the settings are read again, so a reference to them stays good.
  const cleaned = new WeakSet();
  const options = () => {
    const settings = app.settings();
    if (!cleaned.has(settings.writing)) {
      settings.writing = cleanWriting(settings.writing);
      cleaned.add(settings.writing);
    }
    return settings.writing;
  };

  /** A session starts when a document is opened: the words it had then are where the session's count begins. */
  function follow() {
    const current = app.document();
    if (current === sessionDoc) return;
    sessionDoc = current;
    sessionStart = app.words();
  }

  function progress() {
    follow();
    return goalProgress(options(), app.words(), sessionStart);
  }

  function readability() {
    return readabilityOf(paragraphsOf(app.blocks()), app.language());
  }

  /** The goal for a status bar: empty with no goal set. */
  function status() {
    if (!options().goal) return '';
    return goalText(progress());
  }

  function makeStrip() {
    const node = doc.createElement('div');
    node.className = 'writing-strip';
    // Not a live region: a count read aloud at every pause would talk over the writing.
    node.setAttribute('aria-label', 'Words and readability');
    const bar = doc.createElement('progress');
    const words = doc.createElement('span');
    words.className = 'writing-words';
    const read = doc.createElement('span');
    read.className = 'writing-readability';
    node.append(bar, words, read);
    return node;
  }

  function drawWords() {
    if (!strip) return;
    const o = options();
    const p = o.showGoal ? progress() : null;
    const bar = strip.querySelector('progress');
    bar.hidden = !p;
    if (p) { bar.max = p.goal; bar.value = Math.min(p.done, p.goal); }
    strip.querySelector('.writing-words').textContent = !o.showGoal ? '' : p ? goalText(p) : `${count(app.words())} words`;
    strip.classList.toggle('reached', Boolean(p?.reached));
    strip.hidden = !o.showGoal && !strip.querySelector('.writing-readability').textContent;
  }

  function drawReadability() {
    if (!strip) return;
    strip.querySelector('.writing-readability').textContent = options().showReadability ? readabilityText(readability()) : '';
    drawWords();
  }

  function unmark() {
    for (const node of marked) node.classList.remove('writing-current', 'writing-holds');
    marked = [];
    app.surface.classList.remove('writing-focused');
  }

  /** The element of the caret's paragraph, item or cell. */
  function caretBlock() {
    const sel = view.getSelection();
    let node = sel?.anchorNode;
    if (!node || !app.surface.contains(node)) return null;
    if (node === app.surface) node = app.surface.children[Math.min(sel.anchorOffset, app.surface.children.length - 1)] ?? null;
    const element = node?.nodeType === 1 ? node : node?.parentElement;
    const block = element?.closest('[data-block]');
    return block && app.surface.contains(block) ? block : null;
  }

  /** Marks the caret's paragraph, and the blocks around it such as its table, so only the others are dimmed. */
  function mark() {
    unmark();
    if (!active || !options().dim) return;
    const at = caretBlock();
    if (!at) return;
    at.classList.add('writing-current');
    marked.push(at);
    for (let up = at.parentElement?.closest('[data-block]'); up && app.surface.contains(up); up = up.parentElement?.closest('[data-block]')) {
      up.classList.add('writing-holds');
      marked.push(up);
    }
    app.surface.classList.add('writing-focused');
  }

  /** Where the caret's line is on screen. */
  function caretBox() {
    const sel = view.getSelection();
    if (!sel?.rangeCount || !app.surface.contains(sel.anchorNode)) return null;
    const range = sel.getRangeAt(0);
    const rects = range.getClientRects?.() ?? [];
    const line = [...rects].find((r) => r.height > 0);
    if (line) return line;
    // An empty paragraph has no box for its caret; it is one line high.
    return caretBlock()?.getBoundingClientRect() ?? null;
  }

  /** Typewriter scrolling: the line of the caret back in the middle of the view. */
  function centre() {
    if (!active || !keyed || !options().typewriter) return;
    const scroller = app.scroll();
    const delta = centreDelta(caretBox(), scroller?.getBoundingClientRect());
    if (delta) scroller.scrollTop += delta;
  }

  /** Runs a change that moves the text, keeping the caret's line where it was on screen. */
  function keepInPlace(change) {
    const scroller = app.scroll();
    const before = caretBox()?.top;
    change();
    const after = caretBox()?.top;
    if (scroller && Number.isFinite(before) && Number.isFinite(after)) scroller.scrollTop += after - before;
  }

  function schedule() {
    if (!active) return;
    if (frame) view.cancelAnimationFrame?.(frame);
    const run = () => { frame = 0; mark(); centre(); };
    frame = view.requestAnimationFrame ? view.requestAnimationFrame(run) : (run(), 0);
    clearTimeout(wordsTimer);
    wordsTimer = setTimeout(drawWords, 250);
    // The index reads the whole text, so it waits for a longer pause.
    clearTimeout(readTimer);
    readTimer = setTimeout(drawReadability, 1000);
  }

  /** After an edit or a redraw: the session followed, and the caret's paragraph marked again at once so nothing flickers. */
  function refresh() {
    follow();
    if (!active) return;
    mark();
    schedule();
  }

  function apply() {
    const o = options();
    root.classList.toggle('writing-mode', active);
    root.classList.toggle('writing-typewriter', active && o.typewriter);
    root.classList.toggle('writing-dim', active && o.dim);
    app.scroll()?.classList.add('writing-scroll');
  }

  function enter() {
    if (active) return true;
    const refusal = app.refuse?.();
    if (refusal) { app.toast?.(refusal); return false; }
    follow();
    keepInPlace(() => { active = true; apply(); });
    strip = makeStrip();
    root.append(strip);
    drawReadability();
    app.changed?.(true);
    app.surface.focus({ preventScroll: true });
    keyed = true;
    schedule();
    app.toast?.('Writing mode: Escape brings the menus and bars back');
    return true;
  }

  function leave() {
    if (!active) return;
    keepInPlace(() => { active = false; unmark(); apply(); });
    strip?.remove();
    strip = null;
    clearTimeout(wordsTimer);
    clearTimeout(readTimer);
    app.changed?.(false);
  }

  const toggle = () => (active ? leave() : enter());

  function toggleTypewriter() {
    const o = options();
    keepInPlace(() => { o.typewriter = !o.typewriter; apply(); });
    app.save();
    keyed = true;
    schedule();
  }

  function toggleDim() {
    const o = options();
    o.dim = !o.dim;
    app.save();
    apply();
    mark();
  }

  /** Starts the session's count again from the words there are now. */
  function restartSession() {
    sessionDoc = app.document();
    sessionStart = app.words();
    drawWords();
    app.changed?.(active);
    app.toast?.('The words of the session are counted from here');
  }

  /** The word goal, how it is counted and what the strip shows. */
  async function goalDialog() {
    const o = options();
    const now = progress();
    const checked = (on) => (on ? ' checked' : '');
    const html = `
      <label>Word goal <input type="number" data-field="goal" min="0" max="${MAX_GOAL}" step="50" value="${o.goal}"></label>
      <p class="hint">0 sets no goal.</p>
      <fieldset><legend>Count the words</legend>
        <label class="inline"><input type="radio" name="writing-goal-of" data-field="goalOf" value="session"${checked(o.goalOf === 'session')}> Written in this session, since the document was opened</label>
        <label class="inline"><input type="radio" name="writing-goal-of" data-field="goalOf" value="document"${checked(o.goalOf === 'document')}> Of the whole document</label>
      </fieldset>
      <fieldset><legend>While writing, show</legend>
        <label class="inline"><input type="checkbox" data-field="showGoal"${checked(o.showGoal)}> The words and the goal</label>
        <label class="inline"><input type="checkbox" data-field="showReadability"${checked(o.showReadability)}> The readability index</label>
      </fieldset>
      <p>${escapeHtml(now ? `Now: ${goalText(now)}.` : `The document has ${count(app.words())} words.`)}</p>`;
    if (!(await showPanel('Word Goal', html, 'OK'))) return false;
    // A box left empty, or with what is not a number, keeps the goal there was.
    const typed = doc.querySelector('#panel-body [data-field="goal"]')?.value ?? '';
    const fields = readFields();
    if (!typed.trim() || !Number.isFinite(fields.goal) || fields.goal < 0) delete fields.goal;
    Object.assign(o, cleanWriting({ ...o, ...fields }));
    app.save();
    drawReadability();
    app.changed?.(active);
    return true;
  }

  /** The readability index of the whole text, with what it counted and the formula. */
  async function readabilityDialog() {
    const r = readability();
    const language = LANGUAGE_NAMES.get(r.language) ?? r.language;
    const rows = [
      ['Language', language],
      ['Index', r.formula ?? 'None'],
      ...(r.score === null ? [] : [['Score', `${r.score} of 100, ${r.band}`]]),
      ['Words', count(r.words)],
      ['Sentences', count(r.sentences)],
      ...(r.formula === 'Gulpease' ? [['Letters', count(r.letters)]] : r.formula ? [['Syllables', count(r.syllables)]] : []),
    ];
    const formula = r.formula === 'Gulpease'
      ? 'Gulpease, made for Italian: 89 + (300 × sentences − 10 × letters) ÷ words. Below 80 the text is hard for readers with primary school, below 60 with middle school, below 40 with high school.'
      : r.formula
        ? 'Flesch reading ease, made for English: 206.835 − 1.015 × words per sentence − 84.6 × syllables per word. Higher is easier; 60 to 70 is plain English.'
        : '';
    const notes = [r.reason, formula, `The language is the one most of the text is in; text in it is measured from ${MIN_WORDS} words.`].filter(Boolean);
    await showPanel('Readability', `
      <table class="writing-table"><tbody>${rows.map(([k, v]) => `<tr><th>${escapeHtml(k)}</th><td>${escapeHtml(v)}</td></tr>`).join('')}</tbody></table>
      ${notes.map((text) => `<p class="hint">${escapeHtml(text)}</p>`).join('')}`);
    return r;
  }

  view.addEventListener('keydown', (event) => {
    if (!active || event.key !== 'Escape' || event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
    if (isDialogOpen() || isPaletteOpen() || isHelpOpen() || app.busy?.() || doc.querySelector('.grt-menu')) return;
    // Escape in a box of its own, such as a drawing's text, is that box's.
    const target = event.target;
    const onText = target === doc.body || target === doc.documentElement || target === app.surface || app.surface.contains(target);
    if (!onText || !(app.escapeFree?.() ?? true)) return;
    event.preventDefault();
    event.stopPropagation();
    leave();
  }, true);
  app.surface.addEventListener('keydown', () => { keyed = true; });
  app.surface.addEventListener('pointerdown', () => { keyed = false; });
  doc.addEventListener('selectionchange', () => { if (active) schedule(); });

  return {
    on: () => active, toggle, enter, leave,
    typewriterOn: () => options().typewriter, toggleTypewriter,
    dimOn: () => options().dim, toggleDim,
    goalDialog, readabilityDialog, restartSession,
    refresh, status, progress, readability,
  };
}
