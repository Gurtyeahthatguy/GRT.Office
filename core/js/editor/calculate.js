/** Writer's formulas, as Tools › Calculate and table cells use them: numbers, operators by sign or by name, functions and cells in angle brackets. */

const KEYWORDS = new Set(['or', 'xor', 'and', 'not', 'eq', 'neq', 'leq', 'geq', 'l', 'g', 'add', 'sub', 'mul', 'div', 'pow', 'round', 'phd', 'pi', 'e', 'true', 'false']);

/** One argument functions. */
const UNARY = {
  sqrt: Math.sqrt, abs: Math.abs, sign: Math.sign, int: Math.trunc,
  ln: Math.log, log: Math.log10, exp: Math.exp,
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
};

/** Functions of a list, written `sum <A1:A3>`, `mean 1|2|3` or `max(1|2)`. */
const LISTS = {
  sum: (v) => v.reduce((a, b) => a + b, 0),
  mean: (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0),
  average: (v) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0),
  min: (v) => (v.length ? Math.min(...v) : 0),
  max: (v) => (v.length ? Math.max(...v) : 0),
  product: (v) => v.reduce((a, b) => a * b, 1),
  count: (v) => v.length,
};

const LIMIT = 2000;

/** The formula split into its pieces; null when it holds a character no formula has. */
function tokens(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const c = text[i];
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === '<') {
      const end = text.indexOf('>', i + 1);
      const inner = end > i ? text.slice(i + 1, end) : '';
      // A cell or a range: <A1>, <A1:B3>, <Table1.A1>.
      if (end > i && /^[\p{L}\p{N}_ .]*[A-Za-z]{1,3}\d{1,5}(:[A-Za-z]{1,3}\d{1,5})?$/u.test(inner)) {
        out.push({ type: 'cell', value: inner });
        i = end + 1;
        continue;
      }
    }
    const two = text.slice(i, i + 2);
    if (['<=', '>=', '!=', '==', '<>', '&&', '||'].includes(two)) { out.push({ type: 'op', value: two }); i += 2; continue; }
    if ('+-*/^%()|;<>=!'.includes(c)) { out.push({ type: 'op', value: c }); i += 1; continue; }
    const number = /^(\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (number) { out.push({ type: 'number', value: Number(number[0].replace(',', '.')) }); i += number[0].length; continue; }
    const word = /^[A-Za-z]+/.exec(text.slice(i));
    if (word) { out.push({ type: 'word', value: word[0].toLowerCase() }); i += word[0].length; continue; }
    return null;
  }
  return out;
}

/**
 * The value of a formula; a number, or null when it does not read as one.
 * @param {string} text
 * @param {(ref: string) => (number|number[]|null)} [cells] the value of a cell or the values of a range
 */
export function calculate(text, cells = () => null) {
  if (typeof text !== 'string' || text.length > LIMIT) return null;
  const list = tokens(text.trim().replace(/^=/, ''));
  if (!list || !list.length) return null;
  let at = 0;
  let depth = 0;
  const peek = () => list[at];
  const isOp = (value) => peek()?.type === 'op' && peek().value === value;
  const isWord = (value) => peek()?.type === 'word' && peek().value === value;
  const fail = () => { throw new Error('formula'); };
  const scalar = (v) => (Array.isArray(v) ? (v.length === 1 ? v[0] : fail()) : v);

  function or() {
    let v = and();
    for (;;) {
      if (isWord('or') || isOp('||')) { at += 1; const r = scalar(and()); v = (scalar(v) || r) ? 1 : 0; } else if (isWord('xor')) { at += 1; const r = scalar(and()); v = (Boolean(scalar(v)) !== Boolean(r)) ? 1 : 0; } else return v;
    }
  }
  function and() {
    let v = comparison();
    while (isWord('and') || isOp('&&')) { at += 1; const r = scalar(comparison()); v = (scalar(v) && r) ? 1 : 0; }
    return v;
  }
  function comparison() {
    const v = additive();
    const t = peek();
    const name = t?.type === 'op' ? { '==': 'eq', '=': 'eq', '!=': 'neq', '<>': 'neq', '<=': 'leq', '>=': 'geq', '<': 'l', '>': 'g' }[t.value] : t?.type === 'word' ? t.value : null;
    const test = { eq: (a, b) => a === b, neq: (a, b) => a !== b, leq: (a, b) => a <= b, geq: (a, b) => a >= b, l: (a, b) => a < b, g: (a, b) => a > b }[name];
    if (!test) return v;
    at += 1;
    return test(scalar(v), scalar(additive())) ? 1 : 0;
  }
  function additive() {
    let v = multiplicative();
    for (;;) {
      if (isOp('+') || isWord('add')) { at += 1; v = scalar(v) + scalar(multiplicative()); } else if (isOp('-') || isWord('sub')) { at += 1; v = scalar(v) - scalar(multiplicative()); } else return v;
    }
  }
  function multiplicative() {
    let v = power();
    for (;;) {
      if (isOp('*') || isWord('mul')) { at += 1; v = scalar(v) * scalar(power()); } else if (isOp('/') || isWord('div')) { at += 1; v = scalar(v) / scalar(power()); } else return v;
    }
  }
  function power() {
    let v = postfix();
    for (;;) {
      if (isOp('^') || isWord('pow')) { at += 1; v = scalar(v) ** scalar(unary()); } else if (isWord('round')) {
        at += 1;
        const places = Math.max(0, Math.min(15, Math.trunc(scalar(unary()))));
        const f = 10 ** places;
        v = Math.round(scalar(v) * f) / f;
      } else return v;
    }
  }
  function postfix() {
    let v = unary();
    while (isOp('%') || isWord('phd')) { at += 1; v = scalar(v) / 100; }
    return v;
  }
  function unary() {
    depth += 1;
    if (depth > 200) fail();
    try {
      if (isOp('-')) { at += 1; return -scalar(unary()); }
      if (isOp('+')) { at += 1; return scalar(unary()); }
      if (isWord('not') || isOp('!')) { at += 1; return scalar(unary()) ? 0 : 1; }
      const t = peek();
      if (t?.type === 'word' && UNARY[t.value]) { at += 1; return UNARY[t.value](scalar(unary())); }
      if (t?.type === 'word' && LISTS[t.value]) { at += 1; return LISTS[t.value](argumentList()); }
      return primary();
    } finally {
      depth -= 1;
    }
  }
  /** The values a list function takes: in brackets or not, separated by | or ;. */
  function argumentList() {
    const values = [];
    const take = (v) => { for (const x of [v].flat()) values.push(x); };
    if (isOp('(')) {
      at += 1;
      if (!isOp(')')) {
        take(or());
        while (isOp('|') || isOp(';')) { at += 1; take(or()); }
      }
      if (!isOp(')')) fail();
      at += 1;
      return values;
    }
    take(postfix());
    while (isOp('|') || isOp(';')) { at += 1; take(postfix()); }
    return values;
  }
  function primary() {
    const t = peek();
    if (!t) fail();
    at += 1;
    if (t.type === 'number') return t.value;
    if (t.type === 'cell') {
      const v = cells(t.value);
      if (v === null || v === undefined) fail();
      return Array.isArray(v) ? v.filter(Number.isFinite) : v;
    }
    if (t.type === 'word' && t.value === 'pi') return Math.PI;
    if (t.type === 'word' && t.value === 'e') return Math.E;
    if (t.type === 'word' && t.value === 'true') return 1;
    if (t.type === 'word' && t.value === 'false') return 0;
    if (t.type === 'op' && t.value === '(') {
      const v = or();
      if (!isOp(')')) fail();
      at += 1;
      return v;
    }
    fail();
    return 0;
  }

  try {
    const value = or();
    if (at !== list.length) return null;
    const result = Array.isArray(value) ? LISTS.sum(value) : value;
    return Number.isFinite(result) ? result : null;
  } catch {
    return null;
  }
}

/** A result as Writer shows it: up to ten decimals, none trailing. */
export function formatResult(value, decimal = '.') {
  if (!Number.isFinite(value)) return '';
  const rounded = Math.round(value * 1e10) / 1e10;
  const text = Math.abs(rounded) >= 1e15 ? rounded.toExponential(10).replace(/\.?0+e/, 'e') : String(Number(rounded.toFixed(10)));
  return decimal === '.' ? text : text.replace('.', decimal);
}

/** Whether a word is one of the formula's own names, which a cell or a variable cannot be called. */
export const isFormulaWord = (word) => KEYWORDS.has(String(word).toLowerCase()) || Boolean(UNARY[word] || LISTS[word]);
