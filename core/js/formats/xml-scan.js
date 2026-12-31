/**
 * One large element of an XML part, such as a worksheet's cells, read without a DOM: light elements with the few
 * members the readers use, so a sheet of a million cells opens in a fraction of DOMParser's time.
 */

const MAX_DEPTH = 256;
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

const malformed = (what) => new Error(`${what} is not well-formed XML`);

/** An element as the readers see one: walked by firstElementChild and nextElementSibling, read by attribute and text. */
class Light {
  constructor(namespaceURI, localName, attributes) {
    this.namespaceURI = namespaceURI;
    this.localName = localName;
    // Names and values one after the other: elements here have a handful at most.
    this.pairs = attributes;
    this.firstElementChild = null;
    this.nextElementSibling = null;
    this.text = '';
  }

  get nodeType() { return 1; }

  getAttribute(name) {
    const pairs = this.pairs;
    if (pairs) for (let i = 0; i < pairs.length; i += 2) if (pairs[i] === name) return pairs[i + 1];
    return null;
  }

  hasAttribute(name) { return this.getAttribute(name) !== null; }

  get textContent() {
    if (!this.firstElementChild) return this.text;
    let out = this.text;
    for (let node = this.firstElementChild; node; node = node.nextElementSibling) out += node.textContent;
    return out;
  }
}

/** Text with its entities and character references read, as an XML parser gives it. */
export function decode(raw, what) {
  const text = raw.indexOf('\r') === -1 ? raw : raw.replace(/\r\n?/g, '\n');
  if (text.indexOf('&') === -1) return text;
  return text.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);|&/g, (whole, name) => {
    if (!name) throw malformed(what);
    if (name[0] !== '#') {
      const value = ENTITIES[name];
      if (value === undefined) throw malformed(what);
      return value;
    }
    const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    if (!(code === 9 || code === 10 || code === 13 || (code >= 0x20 && code <= 0xd7ff) || (code >= 0xe000 && code <= 0xfffd) || (code >= 0x10000 && code <= 0x10ffff))) throw malformed(what);
    return String.fromCodePoint(code);
  });
}

/** An attribute's value as an XML parser gives it: line ends and tabs as spaces, entities read; a '<' is refused. */
export function attributeValue(text, from, to, what) {
  let plain = true;
  for (let i = from; i < to; i += 1) {
    const c = text.charCodeAt(i);
    if (c === 60) throw malformed(what);
    if (c === 38 || c === 9 || c === 10 || c === 13) plain = false;
  }
  const raw = text.slice(from, to);
  return plain ? raw : decode(raw.replace(/\r\n|[\t\n\r]/g, ' '), what);
}

/**
 * Where an element's content lies, between the end of its start tag and the start of its end tag; null when it is
 * absent or empty, or when a comment, CDATA or declaration before its end could hide where it ends.
 */
export function elementSpan(text, localName) {
  const pattern = new RegExp(`<((?:[A-Za-z_][\\w.-]*:)?${localName})(?=[\\s/>])`, 'g');
  const found = pattern.exec(text);
  if (!found) return null;
  let at = found.index + found[0].length;
  let quote = 0;
  for (; at < text.length; at += 1) {
    const c = text.charCodeAt(at);
    if (quote) { if (c === quote) quote = 0; } else if (c === 34 || c === 39) quote = c; else if (c === 62) break;
  }
  if (at >= text.length || text.charCodeAt(at - 1) === 47 || text.lastIndexOf('<!', found.index) !== -1) return null;
  // One pass finds the end tag and anything that could hide it.
  const ends = new RegExp(`<[!?]|</${found[1].replace(/[.]/g, '\\.')}(?=[\\s>])`, 'g');
  ends.lastIndex = at + 1;
  const end = ends.exec(text);
  if (!end || end[0].charCodeAt(1) !== 47) return null;
  return { inner: at + 1, close: end.index };
}

const isSpace = (c) => c === 32 || c === 10 || c === 9 || c === 13;

/**
 * The elements between two places of a text, each handed over once its end tag is read, so a reader can drop it.
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @param {Object<string, string>} namespaces prefixes in scope, '' for the default namespace
 * @param {string} what the part, named in an error
 * @returns {Generator<Light>} the elements at the top, in order
 */
export function* scanElements(text, start, end, namespaces, what = 'the file') {
  const holder = new Light(null, '#holder', null);
  const stack = [holder];
  const lasts = [null];
  const names = [''];
  const scopes = [namespaces];
  // Names met before, so a million cells share a handful of strings.
  const known = new Map();
  const seen = new Map();
  const intern = (from, to) => {
    const key = (to - from) * 1_000_003 + text.charCodeAt(from) * 1009 + text.charCodeAt(to - 1);
    const found = seen.get(key);
    if (found !== undefined && found.length === to - from && text.startsWith(found, from)) return found;
    const fresh = text.slice(from, to);
    if (found === undefined && seen.size < 256) seen.set(key, fresh);
    return fresh;
  };
  let top = holder;
  let at = start;
  while (at < end) {
    let lt = text.indexOf('<', at);
    if (lt === -1 || lt > end) lt = end;
    // Text between the rows belongs to no element a reader looks at.
    if (lt > at && top !== holder) top.text += decode(text.slice(at, lt), what);
    if (lt >= end) break;
    const next = text.charCodeAt(lt + 1);
    if (next === 47) {
      // An end tag, which must close the element last opened.
      const name = names[names.length - 1];
      let i = lt + 2 + name.length;
      if (top === holder || !text.startsWith(name, lt + 2)) throw malformed(what);
      while (i < end && isSpace(text.charCodeAt(i))) i += 1;
      if (text.charCodeAt(i) !== 62) throw malformed(what);
      const done = stack.pop();
      lasts.pop();
      names.pop();
      scopes.pop();
      top = stack[stack.length - 1];
      at = i + 1;
      if (top === holder) yield done;
      continue;
    }
    if (next === 33) {
      if (text.startsWith('<!--', lt)) {
        const close = text.indexOf('-->', lt + 4);
        if (close === -1 || close >= end) throw malformed(what);
        at = close + 3;
      } else if (text.startsWith('<![CDATA[', lt)) {
        const close = text.indexOf(']]>', lt + 9);
        if (close === -1 || close >= end || top === holder) throw malformed(what);
        top.text += text.slice(lt + 9, close);
        at = close + 3;
      } else throw malformed(what);
      continue;
    }
    if (next === 63) {
      const close = text.indexOf('?>', lt + 2);
      if (close === -1 || close >= end) throw malformed(what);
      at = close + 2;
      continue;
    }
    // A start tag: its name, then its attributes, quoted.
    let i = lt + 1;
    let colon = -1;
    for (; i < end; i += 1) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13 || c === 47 || c === 62) break;
      if (c === 58 && colon === -1) colon = i - lt - 1;
    }
    if (i === lt + 1 || i >= end) throw malformed(what);
    const name = intern(lt + 1, i);
    let pairs = null;
    let declares = null;
    let closed = false;
    for (;;) {
      while (i < end && isSpace(text.charCodeAt(i))) i += 1;
      if (i >= end) throw malformed(what);
      const c = text.charCodeAt(i);
      if (c === 62) { i += 1; break; }
      if (c === 47) { if (text.charCodeAt(i + 1) !== 62) throw malformed(what); closed = true; i += 2; break; }
      const from = i;
      while (i < end) { const d = text.charCodeAt(i); if (d === 61 || isSpace(d) || d === 62 || d === 47) break; i += 1; }
      const attribute = intern(from, i);
      while (i < end && isSpace(text.charCodeAt(i))) i += 1;
      if (text.charCodeAt(i) !== 61) throw malformed(what);
      i += 1;
      while (i < end && isSpace(text.charCodeAt(i))) i += 1;
      const quote = text.charCodeAt(i);
      if (quote !== 34 && quote !== 39) throw malformed(what);
      const close = text.indexOf(quote === 34 ? '"' : "'", i + 1);
      if (close === -1 || close >= end) throw malformed(what);
      const value = attributeValue(text, i + 1, close, what);
      if (!pairs) pairs = [];
      for (let k = 0; k < pairs.length; k += 2) if (pairs[k] === attribute) throw malformed(what);
      pairs.push(attribute, value);
      if (attribute.charCodeAt(0) === 120 && (attribute === 'xmlns' || attribute.startsWith('xmlns:'))) (declares ??= {})[attribute === 'xmlns' ? '' : attribute.slice(6)] = value;
      i = close + 1;
      // Attributes are kept apart by space, as XML has them.
      const after = text.charCodeAt(i);
      if (!isSpace(after) && after !== 62 && after !== 47) throw malformed(what);
    }
    let scope = scopes[scopes.length - 1];
    let ns;
    let local;
    if (declares) {
      scope = { ...scope, ...declares };
      const prefix = colon === -1 ? '' : name.slice(0, colon);
      ns = scope[prefix];
      if (colon !== -1 && ns === undefined) throw malformed(what);
      local = colon === -1 ? name : name.slice(colon + 1);
    } else {
      // The same name under the same prefixes resolves the same way, so it is worked out once.
      let found = known.get(name);
      if (!found || found.scope !== scope) {
        const prefix = colon === -1 ? '' : name.slice(0, colon);
        const uri = scope[prefix];
        if (colon !== -1 && uri === undefined) throw malformed(what);
        found = { scope, ns: uri ?? null, local: colon === -1 ? name : name.slice(colon + 1) };
        known.set(name, found);
      }
      ns = found.ns;
      local = found.local;
    }
    const element = new Light(ns ?? null, local, pairs);
    if (top !== holder) {
      const last = lasts[lasts.length - 1];
      if (last) last.nextElementSibling = element; else top.firstElementChild = element;
      lasts[lasts.length - 1] = element;
    }
    at = i;
    if (closed) {
      if (top === holder) yield element;
    } else {
      if (stack.length > MAX_DEPTH) throw new Error(`${what} is nested more than ${MAX_DEPTH} levels deep`);
      stack.push(element);
      lasts.push(null);
      names.push(name);
      scopes.push(scope);
      top = element;
    }
  }
  if (stack.length !== 1) throw malformed(what);
}

/** The namespace prefixes an element declares and inherits, from its own attributes up to the root. */
export function namespacesOf(element) {
  const chain = [];
  for (let node = element; node && node.nodeType === 1; node = node.parentNode) chain.unshift(node);
  const scope = {};
  for (const node of chain) {
    for (const attribute of node.attributes ?? []) {
      if (attribute.name === 'xmlns') scope[''] = attribute.value;
      else if (attribute.name.startsWith('xmlns:')) scope[attribute.name.slice(6)] = attribute.value;
    }
  }
  return scope;
}
