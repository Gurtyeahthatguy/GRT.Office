/**
 * The formula editor every program shares, as LibreOffice Math's window: TeX typed or built from elements, the formula drawn as it is typed,
 * with Math's View, Format and Tools menus.
 */

import { readMathType, MATHTYPE_EXTENSIONS } from './formats/mathtype.js';
import { oooAsOdf } from './formats/ooo-xml.js';
import { loadMath, mathSvg, texToMathml, texError } from './math.js';
import { safeMath, readFormulaFile } from './formats/math-ml.js';
import { showPanel, readFields, escapeHtml } from './panel.js';
import { fullFormat, cleanFormulaFormat, FONT_KINDS, SIZE_KINDS, SPACING_KINDS } from './formula-format.js';

/** A place still to fill in an element, as LibreOffice Math marks it. */
export const MARKER = '<?>';

/** The elements offered, as LibreOffice Math groups them; each is TeX with markers where something goes. */
export const ELEMENTS = {
  'Operators': [['a + b', '<?> + <?>'], ['a − b', '<?> - <?>'], ['a · b', '<?> \\cdot <?>'], ['a × b', '<?> \\times <?>'], ['a ÷ b', '<?> \\div <?>'], ['a/b', '\\frac{<?>}{<?>}'], ['√a', '\\sqrt{<?>}'], ['ⁿ√a', '\\sqrt[<?>]{<?>}'], ['aⁿ', '{<?>}^{<?>}'], ['aₙ', '{<?>}_{<?>}'], ['±', '\\pm']],
  'Relations': [['=', '<?> = <?>'], ['≠', '<?> \\neq <?>'], ['≈', '<?> \\approx <?>'], ['<', '<?> < <?>'], ['≤', '<?> \\leq <?>'], ['>', '<?> > <?>'], ['≥', '<?> \\geq <?>'], ['≡', '<?> \\equiv <?>'], ['∝', '<?> \\propto <?>'], ['→', '<?> \\to <?>']],
  'Functions': [['sin', '\\sin(<?>)'], ['cos', '\\cos(<?>)'], ['tan', '\\tan(<?>)'], ['ln', '\\ln(<?>)'], ['log', '\\log_{<?>}(<?>)'], ['exp', 'e^{<?>}'], ['|a|', '\\left|<?>\\right|'], ['n!', '<?>!']],
  'Big operators': [['Σ', '\\sum_{<?>}^{<?>} <?>'], ['Π', '\\prod_{<?>}^{<?>} <?>'], ['∫', '\\int_{<?>}^{<?>} <?> \\, d<?>'], ['∬', '\\iint <?>'], ['∮', '\\oint <?>'], ['lim', '\\lim_{<?> \\to <?>} <?>']],
  'Brackets': [['( )', '\\left( <?> \\right)'], ['[ ]', '\\left[ <?> \\right]'], ['{ }', '\\left\\{ <?> \\right\\}'], ['⟨ ⟩', '\\langle <?> \\rangle'], ['⌊ ⌋', '\\lfloor <?> \\rfloor']],
  'Sets': [['∈', '<?> \\in <?>'], ['∉', '<?> \\notin <?>'], ['⊂', '<?> \\subset <?>'], ['∪', '<?> \\cup <?>'], ['∩', '<?> \\cap <?>'], ['∅', '\\emptyset'], ['ℕ', '\\mathbb{N}'], ['ℤ', '\\mathbb{Z}'], ['ℝ', '\\mathbb{R}'], ['ℂ', '\\mathbb{C}']],
  'Formats': [['matrix', '\\begin{pmatrix} <?> & <?> \\\\ <?> & <?> \\end{pmatrix}'], ['cases', '\\begin{cases} <?> & <?> \\\\ <?> & <?> \\end{cases}'], ['bold', '\\mathbf{<?>}'], ['text', '\\text{<?>}'], ['vector', '\\vec{<?>}'], ['bar', '\\overline{<?>}'], ['hat', '\\hat{<?>}']],
};

/** Symbols, by the name LibreOffice Math's catalogue gives the set. */
export const SYMBOLS = {
  'Greek': ['\\alpha', '\\beta', '\\gamma', '\\delta', '\\epsilon', '\\zeta', '\\eta', '\\theta', '\\lambda', '\\mu', '\\pi', '\\rho', '\\sigma', '\\tau', '\\phi', '\\chi', '\\psi', '\\omega', '\\Gamma', '\\Delta', '\\Theta', '\\Lambda', '\\Pi', '\\Sigma', '\\Phi', '\\Psi', '\\Omega'],
  'Special': ['\\infty', '\\partial', '\\nabla', '\\forall', '\\exists', '\\neg', '\\wedge', '\\vee', '\\Rightarrow', '\\Leftrightarrow', '\\hbar', '\\ell', '\\aleph', '\\degree', '\\dots', '\\cdots'],
};

/** Where the next marker is after a position, or the previous one before it; null when there is none. */
export function findMarker(text, from, backward = false) {
  if (backward) {
    const at = from - MARKER.length < 0 ? -1 : text.lastIndexOf(MARKER, from - MARKER.length);
    return at === -1 || at >= from ? null : at;
  }
  const at = text.indexOf(MARKER, from);
  return at === -1 ? null : at;
}

/** Where a TeX error is, from the engine's message: the command it does not know, or the start. */
export function errorPosition(tex, message) {
  const command = /\\[A-Za-z]+/.exec(String(message ?? ''))?.[0];
  if (command) {
    const at = tex.indexOf(command);
    if (at !== -1) return { start: at, end: at + command.length };
  }
  return { start: 0, end: 0 };
}

const visible = (tex) => tex.split(MARKER).join('\\square');

/** The commands a key can be given in Tools › Customize, and the keys Math gives them. */
export const FORMULA_KEYS = {
  next: ['Next Marker', 'F4'], previous: ['Previous Marker', 'Shift+F4'], nextError: ['Next Error', 'F3'], previousError: ['Previous Error', 'Shift+F3'],
  update: ['Update', 'F9'], zoomIn: ['Zoom In', 'Ctrl+='], zoomOut: ['Zoom Out', 'Ctrl+-'], optimal: ['Optimal View', 'Ctrl+0'],
};

/** A key press written as Customize shows it: Ctrl+Shift+F4 and the like. */
export function keyName(event) {
  const key = event.key === ' ' ? 'Space' : event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(key)) return '';
  return [event.ctrlKey || event.metaKey ? 'Ctrl' : '', event.altKey ? 'Alt' : '', event.shiftKey && key.length > 1 ? 'Shift' : '', key].filter(Boolean).join('+');
}

export const ZOOMS = [50, 75, 100, 150, 200];
const MAX_USER = 100;

/** The editor's settings as the program keeps them: what is shown, the zoom, My Formulas, the keys and the default format. */
export function cleanEditorPrefs(p = {}) {
  const given = p && typeof p === 'object' ? p : {};
  const view = given.view ?? {};
  const keys = Object.fromEntries(Object.keys(FORMULA_KEYS).map((k) => [k, typeof given.keys?.[k] === 'string' ? given.keys[k].slice(0, 40) : FORMULA_KEYS[k][1]]));
  return {
    view: { toolbar: view.toolbar !== false, status: view.status !== false, sidebar: view.sidebar === true, zoom: Math.max(25, Math.min(800, Math.round(Number(view.zoom) || 100))) },
    userFormulas: (Array.isArray(given.userFormulas) ? given.userFormulas : []).filter((f) => typeof f?.name === 'string' && typeof f?.tex === 'string' && f.name.trim() && f.tex.trim())
      .slice(0, MAX_USER).map((f) => ({ name: f.name.trim().slice(0, 60), tex: f.tex.slice(0, 5000) })),
    keys,
    ...(cleanFormulaFormat(given.defaultFormat) ? { defaultFormat: cleanFormulaFormat(given.defaultFormat) } : {}),
  };
}

/** The menus of the editor, as Math's: each entry a command, a toggle or a separator. */
export function editorMenus(state) {
  const z = state.view.zoom;
  return {
    View: [
      ['update', 'Update'], ['-'],
      ['toolbar', 'Toolbar', state.view.toolbar], ['status', 'Status Bar', state.view.status], ['sidebar', 'Sidebar', state.view.sidebar], ['full', 'Full Screen', state.full], ['-'],
      ['zoomIn', 'Zoom In'], ['zoomOut', 'Zoom Out'], ['optimal', 'Optimal View'], ...ZOOMS.map((n) => [`zoom${n}`, `${n}%`, z === n]), ['zoom', 'Zoom…'],
    ],
    Format: [['fonts', 'Fonts…'], ['sizes', 'Font Size…'], ['spacing', 'Spacing…'], ['align', 'Alignment…'], ['-'], ['textMode', 'Text Mode', state.format.textMode]],
    Tools: [['symbols', 'Symbols…'], ['-'], ['import', 'Import Formula…', undefined, !state.canImport], ['mathml', 'Import MathML from Clipboard'], ['save', 'Save as User-defined Formula', undefined, !state.canStore], ['-'], ['customize', 'Customize…', undefined, !state.canStore]],
  };
}

const field = (label, html) => `<label class="fe-field"><span>${escapeHtml(label)}</span>${html}</label>`;
const number = (name, value, min, max) => `<input type="number" data-fe="${name}" min="${min}" max="${max}" value="${value}">`;
const FAMILIES = ['Serif', 'Sans', 'Monospace', 'DejaVu Serif', 'DejaVu Sans', 'Liberation Serif', 'Liberation Sans', 'Noto Serif', 'Noto Sans'];

/** The inside of a Format or Tools sheet: its fields, filled from the format and settings now. */
export function sheetHtml(kind, format, prefs) {
  const f = fullFormat(format);
  if (kind === 'fonts') {
    return `<datalist id="fe-families">${FAMILIES.map((n) => `<option value="${n}">`).join('')}</datalist>
      <table class="fe-grid"><thead><tr><th></th><th>Font</th><th>Bold</th><th>Italic</th></tr></thead><tbody>${Object.entries(FONT_KINDS).map(([k, label]) => `<tr><th>${label}</th>
        <td><input data-fe="font-${k}" list="fe-families" placeholder="The formula font" value="${escapeHtml(f.fonts[k].family)}" aria-label="${label} font"></td>
        <td><input type="checkbox" data-fe="bold-${k}"${f.fonts[k].bold ? ' checked' : ''} aria-label="${label} bold"></td>
        <td><input type="checkbox" data-fe="italic-${k}"${f.fonts[k].italic ? ' checked' : ''} aria-label="${label} italic"></td></tr>`).join('')}</tbody></table>
      <p class="hint">A font named here is used as this computer has it; left empty, the formula's own font is used.</p>`;
  }
  if (kind === 'sizes') {
    return `${field('Base size (pt; 0 follows the text)', number('size', f.size, 0, 96))}
      <fieldset><legend>Relative sizes (%)</legend>${Object.entries(SIZE_KINDS).map(([k, label]) => field(label, number(`rel-${k}`, f.sizes[k], 5, 400))).join('')}</fieldset>`;
  }
  if (kind === 'spacing') {
    const groups = new Map();
    for (const [k, [group, label]] of Object.entries(SPACING_KINDS)) {
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group).push(field(`${label} (%)`, number(`sp-${k}`, f.spacing[k], 0, 1000)));
    }
    return [...groups].map(([group, fields]) => `<fieldset><legend>${group}</legend>${fields.join('')}</fieldset>`).join('');
  }
  if (kind === 'align') {
    return `<fieldset><legend>Horizontal</legend>${[['left', 'Left'], ['center', 'Centered'], ['right', 'Right']].map(([v, l]) => `<label class="inline"><input type="radio" name="fe-align" data-fe="align" value="${v}"${f.align === v ? ' checked' : ''}> ${l}</label>`).join('')}</fieldset>`;
  }
  if (kind === 'zoom') return field('Zoom (%)', number('zoom', prefs.view.zoom, 25, 800));
  if (kind === 'save') return field('Name', '<input data-fe="name" maxlength="60" placeholder="My formula">');
  if (kind === 'customize') {
    return `<table class="fe-grid"><tbody>${Object.entries(FORMULA_KEYS).map(([k, [label]]) => `<tr><th>${label}</th><td><input data-fe="key-${k}" data-keeps-keys readonly value="${escapeHtml(prefs.keys[k])}" aria-label="Key for ${label}"></td></tr>`).join('')}</tbody></table>
      <p class="hint">Click a box and press the keys; Backspace takes the key away.</p>`;
  }
  return '';
}

/** What a sheet's fields make of the format: the format changed, or null when the sheet does not change it. */
export function formatFromSheet(kind, values, format) {
  const f = fullFormat(format);
  if (kind === 'fonts') for (const k of Object.keys(FONT_KINDS)) f.fonts[k] = { family: values[`font-${k}`] ?? '', bold: !!values[`bold-${k}`], italic: !!values[`italic-${k}`] };
  else if (kind === 'sizes') { f.size = values.size; for (const k of Object.keys(SIZE_KINDS)) f.sizes[k] = values[`rel-${k}`]; }
  else if (kind === 'spacing') for (const k of Object.keys(SPACING_KINDS)) f.spacing[k] = values[`sp-${k}`];
  else if (kind === 'align') f.align = values.align ?? f.align;
  else return null;
  return cleanFormulaFormat(f);
}

/**
 * The options a program gives the editor: its settings kept with the program's, and Tools › Import Formula reading a .mml, .odf, .sxm or MathType file.
 * @param {{get: () => Object, set: (prefs: Object) => void, pickToOpen: Function, readText: (path: string) => Promise<string>, readBytes?: (path: string) => Promise<Uint8Array>, openPackage: (path: string) => Promise<?Object>}} io
 */
export function formulaEditorOptions({ get, set, pickToOpen, readText, readBytes = null, openPackage }) {
  return {
    store: { get, set: (prefs) => set(cleanEditorPrefs(prefs)) },
    pickFormula: async () => {
      const kinds = [{ name: 'Formulas', extensions: ['odf', 'sxm', 'mml', ...(readBytes ? MATHTYPE_EXTENSIONS : [])] }];
      const path = await pickToOpen(kinds, 'Import Formula');
      if (!path) return null;
      if (/\.mml$/i.test(path)) return { text: await readText(path) };
      if (readBytes && new RegExp(`\\.(${MATHTYPE_EXTENSIONS.join('|')})$`, 'i').test(path)) {
        const mathml = readMathType(await readBytes(path));
        return mathml ? { text: mathml } : null;
      }
      const opened = await openPackage(path);
      // An OpenOffice.org 1.0 formula is read as the OpenDocument one it became.
      const pkg = opened && /\.sxm$/i.test(path) ? oooAsOdf(opened).pkg : opened;
      return pkg ? { text: pkg.text('content.xml'), settings: pkg.text('settings.xml') } : null;
    },
  };
}

const SHEET_TITLES = { fonts: 'Fonts', sizes: 'Font Size', spacing: 'Spacing', align: 'Alignment', zoom: 'Zoom', save: 'Save as User-defined Formula', customize: 'Customize' };

/**
 * The formula editor; null when nothing is to change.
 * @param {{tex?: string, mathml?: string, display?: boolean, format?: Object}} object
 * @param {{store?: {get: () => Object, set: (prefs: Object) => void}, pickFormula?: () => Promise<?{text: string, settings?: string}>, placement?: boolean, formatting?: boolean}} options
 *   formatting false hides the Format menu, for files that cannot keep a formula's format.
 */
export async function formulaDialog(object = {}, options = {}) {
  loadMath().catch(() => {});
  let prefs = cleanEditorPrefs(options.store?.get?.());
  const save = () => options.store?.set?.(prefs);
  const fresh = !object.tex && !object.mathml;
  let format = options.formatting === false ? null : cleanFormulaFormat(object.format) ?? (fresh ? prefs.defaultFormat ?? null : null);
  let full = false;
  const groups = Object.entries(ELEMENTS).map(([group, items]) => `
    <details class="formula-group"><summary>${escapeHtml(group)}</summary>${items.map(([label, tex]) => `<button type="button" data-tex="${escapeHtml(tex)}">${escapeHtml(label)}</button>`).join('')}</details>`).join('');
  const symbols = Object.entries(SYMBOLS).map(([group, items]) => `
    <details class="formula-group" data-symbols><summary>${escapeHtml(group)}</summary>${items.map((tex) => `<button type="button" data-tex="${escapeHtml(tex)} " title="${escapeHtml(tex)}">${escapeHtml(tex)}</button>`).join('')}</details>`).join('');
  const answer = showPanel('Formula', `
    <div class="fe">
      <div class="fe-menubar" role="menubar">${['View', ...(options.formatting === false ? [] : ['Format']), 'Tools'].map((m) => `<button type="button" role="menuitem" aria-haspopup="true" data-fe-menu="${m}">${m}</button>`).join('')}</div>
      <div class="fe-menu hidden" role="menu" data-keeps-keys></div>
      <div class="fe-toolbar row">
        <button type="button" data-formula="zoomOut" title="Zoom Out">−</button><button type="button" data-formula="zoom" class="fe-zoom" title="Zoom">100%</button><button type="button" data-formula="zoomIn" title="Zoom In">+</button>
        <button type="button" data-formula="optimal" title="Optimal View">Fit</button>
        <button type="button" data-formula="previous" title="Previous place to fill (Shift+F4)">◀ Place</button>
        <button type="button" data-formula="next" title="Next place to fill (F4)">Place ▶</button>
        <button type="button" data-formula="error" title="Go to the error">Error</button>
        <button type="button" data-formula="mathml" title="Formula copied from another program as MathML">Paste MathML</button>
      </div>
      <div class="fe-main">
        <div class="fe-work">
          <div class="formula-preview" id="formula-preview"><div class="fe-scaled"></div></div>
          <p class="hint" id="formula-error" role="status"></p>
          <label>TeX<textarea data-field="tex" rows="4" spellcheck="false" data-enter-confirms placeholder="\\int_0^1 x^2 \\, dx">${escapeHtml(object.tex ?? '')}</textarea></label>
        </div>
        <div class="formula-elements" aria-label="Elements">${groups}${symbols}<details class="formula-group fe-user"><summary>User-defined</summary><span class="fe-user-list"></span></details></div>
      </div>
      <div class="fe-status" role="status"></div>
      ${options.placement === false ? '' : `<label class="inline"><input type="checkbox" data-field="display"${object.display ? ' checked' : ''}> On a line of its own ($$)</label>`}
      <div class="fe-sheet hidden" data-keeps-keys role="dialog" aria-modal="true"><h3 class="fe-sheet-title"></h3><div class="fe-sheet-body"></div>
        <div class="fe-sheet-actions"><button type="button" data-sheet="default" class="fe-default">Default</button><button type="button" data-sheet="cancel">Cancel</button><button type="button" data-sheet="ok" class="primary">OK</button></div></div>
    </div>`, 'Apply');
  const body = document.getElementById('panel-body');
  const panel = body.closest('.panel');
  const area = body.querySelector('[data-field="tex"]');
  const menu = body.querySelector('.fe-menu');
  const sheet = body.querySelector('.fe-sheet');
  let pasted = object.tex ? null : object.mathml ?? null;
  let sheetKind = null;
  let chosen = null;
  // The panel is shared, so what the editor listens for goes when it closes.
  const life = new AbortController();
  const own = { signal: life.signal };

  const preview = () => {
    const node = body.querySelector('.fe-scaled');
    if (!node) return;
    const tex = area.value.trim();
    const svg = tex ? mathSvg({ tex: visible(tex), display: true, format }) : pasted ? mathSvg({ mathml: pasted, display: true, format }) : '';
    node.innerHTML = svg ?? '';
    node.style.zoom = String(prefs.view.zoom / 100);
    const error = tex ? texError(visible(tex)) : null;
    document.getElementById('formula-error').textContent = error ? `This TeX does not make a formula yet: ${error}` : '';
    status(error);
  };
  const status = (error = null) => {
    const before = area.value.slice(0, area.selectionStart);
    const line = before.split('\n').length;
    const column = before.length - before.lastIndexOf('\n');
    body.querySelector('.fe-status').textContent = `Line ${line}, Column ${column} · ${prefs.view.zoom}% · ${error ? 'Error' : 'Ready'}`;
    body.querySelector('.fe-zoom').textContent = `${prefs.view.zoom}%`;
  };
  const applyView = () => {
    body.querySelector('.fe-toolbar').classList.toggle('hidden', !prefs.view.toolbar);
    body.querySelector('.fe-status').classList.toggle('hidden', !prefs.view.status);
    body.querySelector('.fe-main').classList.toggle('fe-side', prefs.view.sidebar);
    panel?.classList.toggle('fe-full', full);
  };
  const userList = () => {
    const holder = body.querySelector('.fe-user-list');
    holder.innerHTML = prefs.userFormulas.length ? prefs.userFormulas.map((f, i) => `<span class="fe-user-item"><button type="button" data-tex="${escapeHtml(f.tex)}" title="${escapeHtml(f.tex)}">${escapeHtml(f.name)}</button><button type="button" data-user-delete="${i}" title="Remove ${escapeHtml(f.name)}" aria-label="Remove ${escapeHtml(f.name)}">×</button></span>`).join('')
      : '<span class="hint">Tools › Save as User-defined Formula keeps one here.</span>';
  };
  const select = (start, end) => {
    area.focus();
    area.setSelectionRange(start, end);
    status();
  };
  const jump = (backward) => {
    const at = findMarker(area.value, backward ? area.selectionStart : area.selectionEnd, backward);
    if (at !== null) select(at, at + MARKER.length);
  };
  const insert = (tex) => {
    const { selectionStart: a, selectionEnd: b, value } = area;
    // Typed in as the person would, so that Undo takes it back.
    area.focus();
    area.setSelectionRange(a, b);
    if (!document.execCommand?.('insertText', false, tex) || area.value === value) area.value = value.slice(0, a) + tex + value.slice(b);
    pasted = null;
    const marker = findMarker(area.value, a);
    if (marker !== null && marker < a + tex.length) select(marker, marker + MARKER.length);
    else select(a + tex.length, a + tex.length);
    preview();
  };
  const zoomTo = (n) => { prefs.view.zoom = Math.max(25, Math.min(800, Math.round(n))); save(); preview(); };
  const optimal = () => {
    const box = body.querySelector('.formula-preview');
    const svg = body.querySelector('.fe-scaled svg');
    if (!box || !svg) return;
    const natural = svg.getBoundingClientRect().width / (prefs.view.zoom / 100);
    if (natural > 0) zoomTo(Math.min(400, (box.clientWidth - 16) / natural * 100));
  };

  function openSheet(kind) {
    sheetKind = kind;
    sheet.querySelector('.fe-sheet-title').textContent = SHEET_TITLES[kind];
    sheet.querySelector('.fe-sheet-body').innerHTML = sheetHtml(kind, format, prefs);
    sheet.querySelector('.fe-default').classList.toggle('hidden', !['fonts', 'sizes', 'spacing', 'align'].includes(kind) || !options.store);
    sheet.classList.remove('hidden');
    sheet.querySelector('input, select')?.focus();
  }
  const closeSheet = () => { sheet.classList.add('hidden'); sheetKind = null; area.focus(); };
  const sheetValues = () => {
    const out = {};
    for (const input of sheet.querySelectorAll('[data-fe]')) {
      const k = input.dataset.fe;
      if (input.type === 'checkbox') out[k] = input.checked;
      else if (input.type === 'radio') { if (input.checked) out[k] = input.value; }
      else if (input.type === 'number') out[k] = Number(input.value);
      else out[k] = input.value;
    }
    return out;
  };
  function confirmSheet(asDefault = false) {
    const values = sheetValues();
    const kind = sheetKind;
    if (kind === 'zoom') zoomTo(values.zoom);
    else if (kind === 'save') {
      const tex = area.value.trim();
      const name = String(values.name ?? '').trim();
      if (!tex || !name) { document.getElementById('formula-error').textContent = 'A user-defined formula needs a name and its TeX'; return; }
      prefs.userFormulas = [...prefs.userFormulas.filter((f) => f.name !== name), { name, tex }].slice(-MAX_USER);
      save();
      userList();
    } else if (kind === 'customize') {
      for (const k of Object.keys(FORMULA_KEYS)) prefs.keys[k] = values[`key-${k}`] ?? '';
      save();
    } else {
      const next = formatFromSheet(kind, values, format);
      if (asDefault) { prefs = cleanEditorPrefs({ ...prefs, defaultFormat: next }); save(); }
      format = next;
      preview();
    }
    closeSheet();
  }

  function showMenu(name, button) {
    const items = editorMenus({ view: prefs.view, full, format: fullFormat(format), canImport: !!options.pickFormula, canStore: !!options.store })[name];
    menu.innerHTML = items.map(([id, label, on, disabled]) => (id === '-' ? '<hr>' : `<button type="button" role="menuitem${on === undefined ? '' : 'checkbox'}" data-fe-cmd="${id}"${on === undefined ? '' : ` aria-checked="${!!on}"`}${disabled ? ' disabled' : ''}>${on ? '✓ ' : ''}${escapeHtml(label)}</button>`)).join('');
    menu.dataset.menu = name;
    menu.style.left = `${button.offsetLeft}px`;
    menu.classList.remove('hidden');
    menu.querySelector('button:not([disabled])')?.focus();
  }
  const hideMenu = () => { menu.classList.add('hidden'); delete menu.dataset.menu; };

  async function command(id) {
    hideMenu();
    if (id === 'update') preview();
    else if (['toolbar', 'status', 'sidebar'].includes(id)) { prefs.view[id] = !prefs.view[id]; save(); applyView(); }
    else if (id === 'full') { full = !full; applyView(); }
    else if (id === 'zoomIn') zoomTo(prefs.view.zoom * 1.25);
    else if (id === 'zoomOut') zoomTo(prefs.view.zoom / 1.25);
    else if (id === 'optimal') optimal();
    else if (/^zoom\d+$/.test(id)) zoomTo(Number(id.slice(4)));
    else if (['zoom', 'fonts', 'sizes', 'spacing', 'align', 'save', 'customize'].includes(id)) openSheet(id);
    else if (id === 'textMode') { const f = fullFormat(format); f.textMode = !f.textMode; format = cleanFormulaFormat(f); preview(); }
    else if (id === 'symbols') { for (const d of body.querySelectorAll('[data-symbols]')) d.open = true; body.querySelector('[data-symbols] button')?.focus(); }
    else if (id === 'mathml') await pasteMathml();
    else if (id === 'import') await importFormula();
    else if (id === 'next' || id === 'previous') jump(id === 'previous');
    else if (id === 'nextError' || id === 'previousError' || id === 'error') {
      const { start, end } = errorPosition(area.value, texError(visible(area.value)));
      select(start, end);
    }
  }

  async function pasteMathml() {
    const text = (await window.__TAURI__.core.invoke('clipboard_read').catch(() => null))?.text ?? '';
    const math = safeMath(text);
    if (!math) {
      document.getElementById('formula-error').textContent = 'There is no MathML in the clipboard';
      return;
    }
    pasted = new XMLSerializer().serializeToString(math);
    area.value = '';
    preview();
  }

  /** Tools › Import Formula: a .mml or .odf file's formula put in the editor, its format with it. */
  async function importFormula() {
    const file = await options.pickFormula?.();
    if (!file) return;
    const read = readFormulaFile(file.text, file.settings ?? null);
    if (!read) { document.getElementById('formula-error').textContent = 'There is no formula in that file'; return; }
    area.value = read.tex ?? '';
    pasted = read.tex ? null : read.mathml ?? null;
    format = read.format ?? null;
    preview();
  }

  body.addEventListener('click', async (event) => {
    const opener = event.target.closest('[data-fe-menu]');
    if (opener) {
      if (menu.dataset.menu === opener.dataset.feMenu) hideMenu();
      else showMenu(opener.dataset.feMenu, opener);
      return;
    }
    const cmd = event.target.closest('[data-fe-cmd]');
    if (cmd) { if (!cmd.disabled) await command(cmd.dataset.feCmd); return; }
    if (!event.target.closest('.fe-menu')) hideMenu();
    const sheetButton = event.target.closest('[data-sheet]');
    if (sheetButton) {
      if (sheetButton.dataset.sheet === 'cancel') closeSheet();
      else confirmSheet(sheetButton.dataset.sheet === 'default');
      return;
    }
    const removing = event.target.closest('[data-user-delete]');
    if (removing) {
      prefs.userFormulas.splice(Number(removing.dataset.userDelete), 1);
      save();
      userList();
      return;
    }
    const element = event.target.closest('[data-tex]');
    if (element) {
      insert(element.dataset.tex);
      return;
    }
    const action = event.target.closest('[data-formula]')?.dataset.formula;
    if (action) await command(action === 'zoom' ? 'zoom' : action);
  }, own);
  // The keys of Customize, read while typing and over the elements; a sheet keeps its own.
  body.addEventListener('keydown', (event) => {
    if (sheetKind) {
      const box = event.target.closest?.('[data-fe^="key-"]');
      if (box) {
        event.preventDefault();
        event.stopPropagation();
        box.value = event.key === 'Backspace' ? '' : keyName(event) || box.value;
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeSheet(); }
      else if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') { event.preventDefault(); event.stopPropagation(); confirmSheet(); }
      return;
    }
    if (!menu.classList.contains('hidden') && event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); hideMenu(); return; }
    const name = keyName(event);
    const found = name && Object.entries(prefs.keys).find(([, key]) => key === name);
    if (found) {
      event.preventDefault();
      event.stopPropagation();
      command(found[0]);
      chosen = { start: area.selectionStart, end: area.selectionEnd, until: Date.now() + 200 };
    }
  }, { capture: true, signal: life.signal });
  // WebKitGTK may put the caret at the end of a place a key has just chosen, a moment later; the place is chosen again.
  const keepChosen = () => {
    if (!chosen || Date.now() > chosen.until || document.activeElement !== area) return;
    if (chosen.start < chosen.end && area.selectionStart === chosen.end && area.selectionEnd === chosen.end) area.setSelectionRange(chosen.start, chosen.end);
  };
  document.addEventListener('selectionchange', keepChosen, own);
  body.addEventListener('input', (event) => {
    if (event.target !== area) return;
    pasted = null;
    preview();
  }, own);
  area.addEventListener('keyup', () => status());
  area.addEventListener('click', () => status());
  applyView();
  userList();
  loadMath().then(preview, () => {});
  preview();
  const confirmed = await answer;
  life.abort();
  panel?.classList.remove('fe-full');
  const f = readFields();
  if (!confirmed) return null;
  const display = options.placement === false ? !!object.display : !!f.display;
  const kept = format ? { format } : {};
  if (pasted && !f.tex.trim()) return { type: 'math', mathml: pasted, ...(display ? { display: true } : {}), ...kept };
  if (!f.tex.trim()) return null;
  // A place left unfilled is kept as an empty box, which every program draws.
  const tex = visible(f.tex.trim());
  const mathml = texToMathml(tex, display);
  return { type: 'math', tex, ...(display ? { display: true } : {}), ...(mathml ? { mathml } : {}), ...kept };
}
