/** A book's style sheets made safe to show: nothing they name is fetched, nothing leaves the book's own box. */

/** Longer than this, a style sheet is left out. */
export const MAX_SHEET = 1024 * 1024;
/** More rules than this in one book chapter, and the rest are left out. */
export const MAX_RULES = 10_000;
const MAX_NESTING = 8;
const MAX_VALUE = 2000;

/** Values that fetch, run or reach outside the box. */
const UNSAFE_VALUE = /url\s*\(|image-set\s*\(|image\s*\(|cross-fade\s*\(|element\s*\(|paint\s*\(|expression\s*\(|javascript:|vbscript:|@import|\\/i;
/** Properties that bind code, or that a book has no business with. */
const UNSAFE_PROPERTY = /^(behavior|-moz-binding|binding|src|-webkit-user-modify|user-modify|content-visibility)$/;

/** Takes comments out, leaving strings as they are. */
function withoutComments(text) {
  let out = '';
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      out += c;
      if (c === '\\' && i + 1 < text.length) { out += text[i + 1]; i += 1; } else if (c === quote) quote = '';
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 1;
      out += ' ';
    } else {
      if (c === '"' || c === "'") quote = c;
      out += c;
    }
  }
  return out;
}

/** Where the block that opens at `open` closes, or the end of the text. */
function blockEnd(text, open) {
  let depth = 0;
  let quote = '';
  for (let i = open; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '{') depth += 1;
    else if (c === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return text.length;
}

/** Splits on a character outside strings and brackets. */
function splitOutside(text, separator) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === '\\') i += 1;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(' || c === '[') depth += 1;
    else if (c === ')' || c === ']') depth = Math.max(0, depth - 1);
    else if (c === separator && depth === 0) {
      parts.push(text.slice(from, i));
      from = i + 1;
    }
  }
  parts.push(text.slice(from));
  return parts;
}

/** Declarations that may stay, as text; `position: fixed` would put the book over the program's own controls. */
export function cleanDeclarations(text) {
  const kept = [];
  for (const part of splitOutside(String(text ?? ''), ';')) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    let value = part.slice(colon + 1).trim();
    if (!/^-?[a-z][a-z0-9-]*$/.test(property) || property.startsWith('--')) continue;
    if (!value || value.length > MAX_VALUE) continue;
    if (UNSAFE_PROPERTY.test(property) || UNSAFE_VALUE.test(value) || /[<>{}]/.test(value)) continue;
    if (property === 'position' && /fixed|sticky/i.test(value)) continue;
    if (/var\s*\(|env\s*\(|attr\s*\(/i.test(value)) continue;
    value = value.replace(/\s+/g, ' ');
    kept.push(`${property}: ${value}`);
  }
  return kept.join('; ');
}

/**
 * A selector as it applies inside the box: the book's html and body are the two wrappers the program draws.
 * Null for one that could reach outside or that this reader does not trust.
 */
export function cleanSelector(selector) {
  let text = selector.trim().replace(/\s+/g, ' ');
  if (!text || text.length > 1000) return null;
  // Namespaces, escapes and the shadow tree's own selectors are where a selector stops being plain.
  if (/[|\\{}<]|:host|::part|::slotted|@/i.test(text)) return null;
  text = text.replace(/:root\b/gi, '.book-html');
  text = text.replace(/(^|[\s>+~,(])(html|body)(?=$|[\s>+~,.#:[)])/gi, (whole, before, name) => `${before}.book-${name.toLowerCase()}`);
  return text;
}

/** The rules of a style sheet that may stay, rebuilt as text. */
function cleanRules(text, budget, depth) {
  const out = [];
  let at = 0;
  while (at < text.length && budget.rules > 0) {
    const open = text.indexOf('{', at);
    const semicolon = text.indexOf(';', at);
    const head = text.slice(at, open < 0 ? text.length : open).trim();
    // A statement at-rule, such as @import or @charset, ends at its semicolon and is never kept.
    if (head.startsWith('@') && semicolon >= 0 && (open < 0 || semicolon < open)) {
      at = semicolon + 1;
      continue;
    }
    if (open < 0) break;
    const close = blockEnd(text, open);
    const body = text.slice(open + 1, close);
    at = close + 1;
    if (head.startsWith('@')) {
      const name = /^@([a-z-]+)/i.exec(head)?.[1]?.toLowerCase();
      const prelude = head.slice(name ? name.length + 1 : 1).trim();
      if ((name === 'media' || name === 'supports') && depth < MAX_NESTING && /^[\w\s(),:.%/-]*$/.test(prelude)) {
        const inner = cleanRules(body, budget, depth + 1);
        if (inner) out.push(`@${name} ${prelude} {\n${inner}\n}`);
      }
      // @font-face, @page, @keyframes, @namespace and the rest are left out.
      continue;
    }
    const selectors = splitOutside(head, ',').map(cleanSelector);
    if (!selectors.length || selectors.some((s) => s === null)) continue;
    const declarations = cleanDeclarations(body);
    if (!declarations) continue;
    budget.rules -= 1;
    out.push(`${selectors.join(', ')} { ${declarations} }`);
  }
  return out.join('\n');
}

/**
 * A style sheet with only what may stay.
 * @param {{rules: number}} [budget] shared by the sheets of one chapter
 */
export function cleanStylesheet(text, budget = { rules: MAX_RULES }) {
  const sheet = String(text ?? '');
  if (sheet.length > MAX_SHEET) return '';
  return cleanRules(withoutComments(sheet), budget, 0);
}
