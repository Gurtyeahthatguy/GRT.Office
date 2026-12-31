/** Writer's fields past page numbers: file name and statistics, typed input, placeholders, choice lists, conditions and user fields. */

export const FIELDS = ['page', 'pages', 'date', 'time', 'slide-name', 'chapter', 'filename', 'words', 'characters', 'input', 'placeholder', 'list', 'hidden-text', 'hidden-paragraph', 'conditional', 'user'];

const LIMIT = 2000;
const CONDITION = 500;
const text = (value, limit = LIMIT) => (typeof value === 'string' ? value.replace(/[\uFFFC\u0000-\u0008\u000B-\u001F]/g, '').slice(0, limit) : '');
export const FIELD_NAME = /^[\p{L}_][\p{L}\p{N}_]{0,59}$/u;

/** A field as stored, or null when it is not one Paper knows. */
export function cleanField(object) {
  if (!FIELDS.includes(object?.field)) return null;
  const out = { type: 'field', field: object.field };
  switch (object.field) {
    case 'date':
    case 'time':
      // A fixed one keeps the moment it was put in, as local date and time.
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(object.fixed ?? '')) out.fixed = object.fixed;
      break;
    case 'input':
      out.text = text(object.text);
      if (text(object.hint, 200)) out.hint = text(object.hint, 200);
      break;
    case 'placeholder':
      out.hint = text(object.hint, 200) || 'Text';
      break;
    case 'list': {
      const items = (Array.isArray(object.items) ? object.items : []).map((i) => text(i, 200)).filter(Boolean).slice(0, 50);
      if (!items.length) return null;
      out.items = items;
      out.chosen = Number.isInteger(object.chosen) ? Math.min(Math.max(object.chosen, 0), items.length - 1) : 0;
      break;
    }
    case 'hidden-text':
      out.condition = text(object.condition, CONDITION);
      out.text = text(object.text);
      break;
    case 'hidden-paragraph':
      out.condition = text(object.condition, CONDITION);
      break;
    case 'conditional':
      out.condition = text(object.condition, CONDITION);
      out.then = text(object.then);
      out.else = text(object.else);
      break;
    case 'user':
      if (!FIELD_NAME.test(object.name ?? '')) return null;
      out.name = object.name;
      break;
    default:
      break;
  }
  return out;
}

/** The user fields a document declares: names to values, at most a hundred. */
export function cleanUserFields(fields) {
  const out = {};
  if (!fields || typeof fields !== 'object') return out;
  for (const [name, value] of Object.entries(fields).slice(0, 100)) {
    if (FIELD_NAME.test(name)) out[name] = text(String(value ?? ''));
  }
  return out;
}

/** A condition in pieces: names, numbers, quoted text and operators. */
function tokens(source) {
  const out = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|"([^"]*)"|'([^']*)'|(==|!=|<=|>=|&&|\|\||[<>!()=])|([\p{L}_][\p{L}\p{N}_.]*))/uy;
  let at = 0;
  while (at < source.length) {
    if (/^\s*$/.test(source.slice(at))) break;
    re.lastIndex = at;
    const m = re.exec(source);
    if (!m) return null;
    at = re.lastIndex;
    if (m[1] !== undefined) out.push({ value: Number(m[1]) });
    else if (m[2] !== undefined || m[3] !== undefined) out.push({ value: m[2] ?? m[3] });
    else if (m[4] !== undefined) out.push({ op: m[4] === '=' ? '==' : m[4] });
    else {
      const word = m[5];
      const op = { EQ: '==', NEQ: '!=', L: '<', LES: '<', G: '>', GRE: '>', LEQ: '<=', GEQ: '>=', AND: '&&', OR: '||', NOT: '!' }[word.toUpperCase()];
      if (op) out.push({ op });
      else if (/^(true|false)$/i.test(word)) out.push({ value: word.toLowerCase() === 'true' });
      else out.push({ name: word });
    }
  }
  return out;
}

const truthy = (v) => !(v === false || v === '' || v === 0 || v === '0' || v === null || v === undefined || (typeof v === 'string' && /^false$/i.test(v)));
const asNumber = (v) => (typeof v === 'number' ? v : typeof v === 'boolean' ? Number(v) : v !== '' && Number.isFinite(Number(v)) ? Number(v) : null);

function compare(a, op, b) {
  const x = asNumber(a);
  const y = asNumber(b);
  const [l, r] = x !== null && y !== null ? [x, y] : [String(a), String(b)];
  switch (op) {
    case '==': return l === r;
    case '!=': return l !== r;
    case '<': return l < r;
    case '>': return l > r;
    case '<=': return l <= r;
    default: return l >= r;
  }
}

/** Whether a condition holds, as Writer reads them: user fields compared with numbers or text, joined by and, or and not; a broken one does not. */
export function holds(condition, values = {}) {
  const source = String(condition ?? '').replace(/^ooow:/, '').trim();
  if (!source || source.length > CONDITION) return false;
  const list = tokens(source);
  if (!list) return false;
  let i = 0;
  const peek = (op) => list[i]?.op === op;
  const atom = () => {
    const t = list[i++];
    if (!t) throw new Error('short');
    if (t.op === '(') {
      const v = or();
      if (!peek(')')) throw new Error('unclosed');
      i += 1;
      return v;
    }
    if (t.op === '!') return !truthy(atom());
    if ('value' in t) return t.value;
    if ('name' in t) return Object.hasOwn(values, t.name) ? values[t.name] : '';
    throw new Error('operator');
  };
  const comparison = () => {
    const left = atom();
    const op = list[i]?.op;
    if (['==', '!=', '<', '>', '<=', '>='].includes(op)) { i += 1; return compare(left, op, atom()); }
    return left;
  };
  const and = () => { let v = comparison(); while (peek('&&')) { i += 1; const r = comparison(); v = truthy(v) && truthy(r); } return v; };
  const or = () => { let v = and(); while (peek('||')) { i += 1; const r = and(); v = truthy(v) || truthy(r); } return v; };
  try {
    const v = or();
    return i === list.length && truthy(v);
  } catch {
    return false;
  }
}

/** Today as the person's own clock has it, which around midnight is not the day of UTC. */
export function localDay(now = new Date()) {
  const pad = (n, width = 2) => String(n).padStart(width, '0');
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The text a field shows that the layout does not decide, or null for page numbers and the chapter. */
export function fieldText(object, context = {}) {
  const values = context.userFields ?? {};
  switch (object.field) {
    case 'date': return object.fixed ? object.fixed.slice(0, 10) : localDay();
    case 'time': return object.fixed ? object.fixed.slice(11, 16) : new Date().toTimeString().slice(0, 5);
    case 'filename': return context.fileName || 'Untitled';
    case 'slide-name': return context.slideName ?? '';
    case 'words': return String(context.counts?.words ?? 0);
    case 'characters': return String(context.counts?.characters ?? 0);
    case 'input': return object.text ?? '';
    case 'placeholder': return `<${object.hint}>`;
    case 'list': return object.items[object.chosen] ?? '';
    case 'hidden-text': return holds(object.condition, values) ? '' : object.text;
    case 'hidden-paragraph': return '';
    case 'conditional': return holds(object.condition, values) ? object.then : object.else;
    case 'user': return values[object.name] ?? '';
    default: return null;
  }
}

/** What View › Field Names shows in place of a field's value. */
export const FIELD_LABELS = {
  page: 'Page Number', pages: 'Page Count', date: 'Date', time: 'Time', 'slide-name': 'Slide Title', chapter: 'Chapter', filename: 'File Name',
  words: 'Word Count', characters: 'Character Count', input: 'Input Field', placeholder: 'Placeholder', list: 'Input List',
  'hidden-text': 'Hidden Text', 'hidden-paragraph': 'Hidden Paragraph', conditional: 'Conditional Text', user: 'User Field',
};

/** Whether a block holds a hidden paragraph field whose condition holds, so View › Field Hidden Paragraphs can hide it. */
export function hiddenByField(runLists, values = {}) {
  for (const runs of runLists) {
    for (const run of runs) {
      if (run.object?.type === 'field' && run.object.field === 'hidden-paragraph' && holds(run.object.condition, values)) return true;
    }
  }
  return false;
}
