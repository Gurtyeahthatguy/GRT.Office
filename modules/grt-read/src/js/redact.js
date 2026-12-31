/** Removing content, not covering it. */

import { tokenize, serialize } from './content-stream.js';

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** PDF matrices are row-vector form: [a b c d e f]. */
export function multiply(m, n) {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

function apply(m, x, y) {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

/** Per byte, how narrow and how wide a character of a font nothing is known about may be, as fractions of the font size. */
const UNKNOWN_FONT = {
  vertical: false, top: 0.9, bottom: -0.3,
  measure: (shown) => ({ count: shown.length, spaces: (shown.match(/ /g) ?? []).length, least: 0, most: shown.length * 1.2, likely: shown.length * 0.5 }),
};

/**
 * How far outside the marked box text still counts as inside it, in points.
 */
const SAFETY_MARGIN = 2;

export function rectsIntersect(a, b, margin = SAFETY_MARGIN) {
  return !(a.x2 < b.x - margin || a.x > b.x2 + margin
    || a.y2 < b.y - margin || a.y > b.y2 + margin);
}

/**
 * Axis-aligned bounds of a box after a transform, so rotated text still
 * works.
 */
function transformedBounds(matrix, x, y, width, height) {
  const corners = [
    apply(matrix, x, y),
    apply(matrix, x + width, y),
    apply(matrix, x, y + height),
    apply(matrix, x + width, y + height),
  ];
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  return {
    x: Math.min(...xs), x2: Math.max(...xs),
    y: Math.min(...ys), y2: Math.max(...ys),
  };
}

/** The bounds of a form's box on the page. */
export function boundsOf(matrix, [x1, y1, x2, y2]) {
  return transformedBounds(matrix, x1, y1, x2 - x1, y2 - y1);
}

/** Operators that end a path. */
const PATH_ENDS = new Set(['S', 's', 'f', 'F', 'f*', 'B', 'B*', 'b', 'b*', 'n']);
const PATH_POINTS = { m: 2, l: 2, c: 6, v: 4, y: 4 };
/** Entries of a marked passage that repeat its words. */
export const REPEATS_WORDS = ['ActualText', 'Alt', 'E'];

const operator = (value) => ({ type: 'operator', raw: value, value });
const numeral = (value) => ({ type: 'number', raw: String(+value.toFixed(3)), value });

/**
 * Rewrites a content stream with everything inside the given regions removed.
 * @param {Uint8Array} bytes decoded content stream
 * @param {{x: number, y: number, x2: number, y2: number}[]} regions user space
 * @param {Object} [page] what the stream leans on
 * @param {(name: string) => ?Object} [page.font] how wide the characters of a font of the page are
 * @param {(name: string) => ?{font: string, size: number}} [page.state] the font a graphics state sets
 * @param {(name: string, state: Object) => ?{name: string}} [page.mask] a graphics state whose soft mask draws something covered: the name of the state to set instead
 * @param {(name: string, state: Object) => ?{name?: ?string, kept?: boolean}} [page.form] a form drawn by name: kept, or the name to draw instead, null for none; nothing for a picture
 * @param {Object} [start] the state the stream is drawn in, for a form
 * @returns {{bytes: Uint8Array, removed: string[], leaked: string[], changed: boolean, drawn: Set<string>, states: Set<string>, letters: Object}} drawn holds the names still drawn, states the graphics states still set, letters the characters shown and taken out by font
 */
export function redactContent(bytes, regions, page = {}, start = {}) {
  if (regions.length === 0) {
    return { bytes, removed: [], leaked: [], changed: false, pictures: 0, drawn: new Set(), states: new Set(), letters: new Map() };
  }
  const result = rewrite(bytes, regions, page, start);
  // Verification rather than trust: read again, the rewritten stream must have nothing left inside the regions.
  const again = rewrite(result.bytes, regions, { ...page, form: () => ({ kept: true }), mask: () => null }, start);
  return { ...result, leaked: [...new Set(again.removed)] };
}

function rewrite(bytes, regions, page, start) {
  const instructions = groupIntoInstructions(tokenize(bytes));
  const inside = (bounds) => regions.some((region) => rectsIntersect(bounds, region));
  // Pictures taken out whole though the regions leave part of them in sight.
  let pictures = 0;
  const pictureGoes = () => {
    const bounds = transformedBounds(state.ctm, 0, 0, 1, 1);
    if (!inside(bounds)) return false;
    if (!regions.some((r) => r.x <= bounds.x + SAFETY_MARGIN && r.y <= bounds.y + SAFETY_MARGIN && r.x2 >= bounds.x2 - SAFETY_MARGIN && r.y2 >= bounds.y2 - SAFETY_MARGIN)) pictures += 1;
    return true;
  };

  // Graphics state.
  let state = {
    ctm: IDENTITY, font: UNKNOWN_FONT, fontSize: 12, leading: 0, charSpacing: 0, wordSpacing: 0, horizontalScale: 1, rise: 0, ...start,
  };
  const stack = [];
  let textMatrix = IDENTITY;
  let lineMatrix = IDENTITY;
  // How much further along the line the pen may be, when the widths before it are not known.
  let loose = 0;
  // How far a removed passage moved the pen, given back before the next text on its line.
  let owed = 0;

  const kept = [];
  const removed = [];
  const drawn = new Set();
  const states = new Set();
  const letters = new Map();
  const count = (gone, shown) => {
    if (!letters.has(state.fontName)) letters.set(state.fontName, { left: new Set(), gone: new Set() });
    for (const ch of shown) letters.get(state.fontName)[gone ? 'gone' : 'left'].add(ch.charCodeAt(0));
  };
  let changed = false;

  // The path being built, a list of subpaths each with its instructions, held back until it is painted.
  let path = [];
  let clips = false;

  const moveLine = (matrix) => {
    lineMatrix = matrix;
    textMatrix = matrix;
    loose = 0;
    owed = 0;
  };
  const nextLine = () => moveLine(multiply([1, 0, 0, 1, 0, -state.leading], lineMatrix));

  /** Moves the pen over what a show operator writes, and tells where that is on the page. */
  const show = (operands) => {
    const { font, fontSize, charSpacing, wordSpacing } = state;
    const across = font.vertical ? 1 : state.horizontalScale;
    // The pen at its least and at its most, and as far as it goes either way.
    let least = 0;
    let most = loose;
    let likely = 0;
    let low = 0;
    let high = loose;
    let shown = '';
    for (const token of operands) {
      let by;
      if (token.type === 'string') {
        const width = font.measure(token.value);
        const spacing = width.count * charSpacing + width.spaces * wordSpacing;
        const ends = [width.least, width.most].map((w) => (w * fontSize + spacing) * across);
        by = { least: Math.min(...ends), most: Math.max(...ends), likely: (width.likely * fontSize + spacing) * across };
        shown += token.value;
      } else if (token.type === 'number') {
        const move = (-token.value / 1000) * fontSize * across;
        by = { least: move, most: move, likely: move };
      } else continue;
      least += by.least;
      most += by.most;
      likely += by.likely;
      low = Math.min(low, least);
      high = Math.max(high, most);
    }
    const drawnAt = multiply(textMatrix, state.ctm);
    const bounds = font.vertical
      ? transformedBounds(drawnAt, -0.6 * Math.abs(fontSize), low - 0.3 * Math.abs(fontSize), 1.2 * Math.abs(fontSize), high - low + 0.6 * Math.abs(fontSize))
      : transformedBounds(drawnAt, low, state.rise + Math.min(font.bottom * fontSize, font.top * fontSize), high - low, (font.top - font.bottom) * Math.abs(fontSize));
    textMatrix = multiply(font.vertical ? [1, 0, 0, 1, 0, least] : [1, 0, 0, 1, least, 0], textMatrix);
    loose = most - least;
    return { bounds, shown, likely };
  };

  /** Ends the path held back, without the subpaths that have a point inside a region; a shape that only crosses one stays. */
  const finishPath = (instruction) => {
    const left = path.filter((part) => !part.points.some(([x, y]) => regions.some((r) => x >= r.x && x <= r.x2 && y >= r.y && y <= r.y2)));
    if (left.length !== path.length) changed = true;
    if (left.length !== path.length && !clips) {
      for (const part of left) kept.push(...part.tokens);
      if (left.length && instruction) kept.push(...instruction.tokens);
    } else {
      for (const part of path) kept.push(...part.tokens);
      // A clip keeps its shape, or what it hides would show; only its paint goes.
      if (left.length !== path.length) kept.push(operator('n')); else if (instruction) kept.push(...instruction.tokens);
    }
    path = [];
    clips = false;
  };

  for (const instruction of instructions) {
    const { op, operands } = instruction;
    const numbers = operands.filter((t) => t.type === 'number').map((t) => t.value);

    if (PATH_POINTS[op] || op === 're' || op === 'h' || op === 'W' || op === 'W*') {
      if (op === 'm' || op === 're' || !path.length) path.push({ points: [], tokens: [] });
      const part = path[path.length - 1];
      if (op === 're' && numbers.length >= 4) {
        const [x, y, w, h] = numbers.slice(-4);
        for (const [px, py] of [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]) part.points.push(apply(state.ctm, px, py));
      } else if (PATH_POINTS[op]) {
        for (let i = 0; i + 1 < numbers.length; i += 2) part.points.push(apply(state.ctm, numbers[i], numbers[i + 1]));
      }
      if (op[0] === 'W') { clips = true; path.push({ points: [], tokens: [...instruction.tokens] }); } else part.tokens.push(...instruction.tokens);
      continue;
    }
    if (PATH_ENDS.has(op)) { finishPath(instruction); continue; }
    if (path.length) finishPath(null);

    let drop = false;
    let tokens = instruction.tokens;

    switch (op) {
      case 'q':
        stack.push(state);
        state = { ...state };
        break;
      case 'Q':
        state = stack.pop() ?? state;
        break;
      case 'cm':
        if (numbers.length >= 6) state.ctm = multiply(numbers.slice(-6), state.ctm);
        break;
      case 'BT':
        moveLine(IDENTITY);
        break;
      case 'Tf':
        if (numbers.length >= 1) state.fontSize = numbers[numbers.length - 1];
        state.fontName = operands.find((t) => t.type === 'name')?.value;
        state.font = page.font?.(state.fontName) ?? UNKNOWN_FONT;
        break;
      case 'gs': {
        const set = page.state?.(operands[0]?.value);
        if (set) { state.font = set.font ?? UNKNOWN_FONT; state.fontSize = set.size; state.fontName = null; }
        const other = page.mask?.(operands[0]?.value, state)?.name;
        if (other) { changed = true; tokens = [{ type: 'name', raw: `/${other}`, value: other }, operator('gs')]; }
        states.add(other ?? operands[0]?.value);
        break;
      }
      case 'TL':
        if (numbers.length >= 1) state.leading = numbers[0];
        break;
      case 'Tc':
        if (numbers.length >= 1) state.charSpacing = numbers[0];
        break;
      case 'Tw':
        if (numbers.length >= 1) state.wordSpacing = numbers[0];
        break;
      case 'Tz':
        if (numbers.length >= 1) state.horizontalScale = numbers[0] / 100;
        break;
      case 'Ts':
        if (numbers.length >= 1) state.rise = numbers[0];
        break;
      case 'TD':
      case 'Td':
        if (numbers.length >= 2) {
          if (op === 'TD') state.leading = -numbers[1];
          moveLine(multiply([1, 0, 0, 1, numbers[0], numbers[1]], lineMatrix));
        }
        break;
      case 'Tm':
        if (numbers.length >= 6) moveLine(numbers.slice(-6));
        break;
      case 'T*':
        nextLine();
        break;
      case 'Tj':
      case 'TJ':
      case "'":
      case '"': {
        // The quote operators start a new line before showing anything, and the double one sets the spacing first.
        const before = [];
        if (op === '"' && numbers.length >= 2) {
          [state.wordSpacing, state.charSpacing] = numbers;
          before.push(numeral(numbers[0]), operator('Tw'), numeral(numbers[1]), operator('Tc'));
        }
        if (op === "'" || op === '"') {
          nextLine();
          before.push(operator('T*'));
        }

        const { bounds, shown, likely } = show(op === 'TJ' ? operands : operands.filter((t) => t.type === 'string'));
        const gone = shown && inside(bounds);
        count(gone, shown);
        if (gone) {
          changed = true;
          removed.push(shown);
          owed += likely;
          // The move to the next line stays, so the lines after it do not climb.
          kept.push(...before);
          drop = true;
        } else if (owed !== 0) {
          // The pen advances over what was removed, so what follows on the line stays where it belongs.
          const per = state.fontSize * (state.font.vertical ? 1 : state.horizontalScale);
          if (per) kept.push({ type: 'array-open', raw: '[', value: null }, numeral((-owed / per) * 1000), { type: 'array-close', raw: ']', value: null }, operator('TJ'));
          owed = 0;
        }
        break;
      }
      case 'BDC':
      case 'DP':
        tokens = withoutRepeatedWords(tokens);
        if (tokens !== instruction.tokens) changed = true;
        break;
      case 'Do': {
        const name = operands.find((t) => t.type === 'name')?.value;
        const form = page.form?.(name, state);
        if (form) {
          if (form.name) {
            changed = true;
            tokens = [{ type: 'name', raw: `/${form.name}`, value: form.name }, operator('Do')];
            drawn.add(form.name);
          } else if (form.kept) drawn.add(name);
          else drop = true;
        // A picture placed inside the region goes too.
        } else if (pictureGoes()) drop = true;
        else drawn.add(name);
        break;
      }
      case 'INLINE_IMAGE':
        drop = pictureGoes();
        break;
      default:
        break;
    }

    if (drop) changed = true; else kept.push(...tokens);
  }
  if (path.length) finishPath(null);

  return { bytes: serialize(kept), removed, changed, pictures, drawn, states, letters };
}

/** A marked passage's own list without the entries that repeat its words. */
function withoutRepeatedWords(tokens) {
  const out = [];
  let taken = false;
  let depth = 0;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (depth > 0 && token.type === 'name' && REPEATS_WORDS.includes(decodeName(token.value)) && tokens[i + 1]?.type === 'string') {
      taken = true;
      i += 1;
      continue;
    }
    if (token.type === 'dict-open') depth += 1;
    if (token.type === 'dict-close') depth -= 1;
    out.push(token);
  }
  return taken ? out : tokens;
}

/** A name with its #xx escapes read. */
export const decodeName = (name) => String(name ?? '').replace(/#([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));

/** Collects tokens into operator-with-operands groups. */
function groupIntoInstructions(tokens) {
  const instructions = [];
  let operands = [];
  let raw = [];

  for (const token of tokens) {
    if (token.type === 'inline-image') {
      instructions.push({ op: 'INLINE_IMAGE', operands: [...operands], tokens: [...raw, token] });
      operands = [];
      raw = [];
      continue;
    }

    raw.push(token);

    if (token.type === 'operator') {
      instructions.push({ op: token.value, operands: [...operands], tokens: [...raw] });
      operands = [];
      raw = [];
    } else if (token.type !== 'comment') {
      operands.push(token);
    }
  }

  // Trailing operands with no operator are malformed but harmless; keep them
  // so nothing is silently discarded.
  if (raw.length > 0) instructions.push({ op: '', operands, tokens: raw });

  return instructions;
}
