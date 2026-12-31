/** Insert › Query (Design View) and View Design: a query drawn as tables, joins and a grid of fields, written out as SQL. */

import { quoteIdent } from './schema.js';

export const FUNCTIONS = [['', ''], ['GROUP', 'Group'], ['COUNT', 'Count'], ['SUM', 'Sum'], ['AVG', 'Average'], ['MIN', 'Minimum'], ['MAX', 'Maximum']];
export const JOIN_TYPES = [['INNER', 'Inner join'], ['LEFT', 'Left join'], ['RIGHT', 'Right join']];
const AGGREGATES = ['COUNT', 'SUM', 'AVG', 'MIN', 'MAX'];

// A design comes back from the database file, which may come from outside: so many parts and no more.
export const DESIGN_LIMITS = { tables: 30, joins: 60, fields: 100, rows: 10, text: 1000 };

export class CriterionError extends Error {}

export const emptyDesign = () => ({ tables: [], joins: [], fields: [], distinct: false, limit: '' });

const text = (value) => (typeof value === 'string' ? value.slice(0, DESIGN_LIMITS.text) : '');
const oneOf = (value, list, fallback) => (list.includes(value) ? value : fallback);

/** A design as stored, every part checked and anything out of shape left out. */
export function cleanDesign(stored) {
  const design = emptyDesign();
  if (!stored || typeof stored !== 'object') return design;
  for (const t of (Array.isArray(stored.tables) ? stored.tables : []).slice(0, DESIGN_LIMITS.tables)) {
    if (!t || !text(t.name)) continue;
    const alias = text(t.alias) || text(t.name);
    if (!design.tables.some((each) => each.alias === alias)) design.tables.push({ name: text(t.name), alias });
  }
  const known = (alias) => design.tables.some((t) => t.alias === alias);
  for (const j of (Array.isArray(stored.joins) ? stored.joins : []).slice(0, DESIGN_LIMITS.joins)) {
    if (!j || !known(j.left?.table) || !known(j.right?.table) || !text(j.left?.column) || !text(j.right?.column)) continue;
    design.joins.push({ left: { table: j.left.table, column: text(j.left.column) }, right: { table: j.right.table, column: text(j.right.column) }, type: oneOf(j.type, JOIN_TYPES.map(([id]) => id), 'INNER') });
  }
  for (const f of (Array.isArray(stored.fields) ? stored.fields : []).slice(0, DESIGN_LIMITS.fields)) {
    if (!f || !known(f.table) || !text(f.column)) continue;
    design.fields.push({
      table: f.table, column: text(f.column), alias: text(f.alias), sort: oneOf(f.sort, ['', 'ASC', 'DESC'], ''),
      visible: f.visible !== false, fn: oneOf(f.fn, FUNCTIONS.map(([id]) => id), ''),
      criteria: (Array.isArray(f.criteria) ? f.criteria : []).slice(0, DESIGN_LIMITS.rows).map(text),
    });
  }
  design.distinct = stored.distinct === true;
  design.limit = /^\d{1,9}$/.test(String(stored.limit ?? '')) ? String(stored.limit) : '';
  return design;
}

/**
 * A table added to the design, under an alias of its own when it is there already, joined to the others by its relationships.
 * @param {Map<string, {column: string, table: string, toColumn: ?string}[]>} keys each table's foreign keys
 */
export function addTable(design, name, keys = new Map()) {
  if (design.tables.length >= DESIGN_LIMITS.tables) return design;
  let alias = name;
  for (let n = 2; design.tables.some((t) => t.alias === alias); n += 1) alias = `${name}_${n}`;
  const joins = [];
  for (const other of design.tables) {
    for (const key of keys.get(name) ?? []) {
      if (key.table === other.name && key.toColumn) joins.push({ left: { table: other.alias, column: key.toColumn }, right: { table: alias, column: key.column }, type: 'INNER' });
    }
    for (const key of keys.get(other.name) ?? []) {
      if (key.table === name && key.toColumn) joins.push({ left: { table: other.alias, column: key.column }, right: { table: alias, column: key.toColumn }, type: 'INNER' });
    }
  }
  // A table there twice is not joined to itself on its own.
  return { ...design, tables: [...design.tables, { name, alias }], joins: [...design.joins, ...(alias === name ? joins : [])].slice(0, DESIGN_LIMITS.joins) };
}

/** The design without a table, and without the joins and fields that used it. */
export function removeTable(design, alias) {
  return {
    ...design,
    tables: design.tables.filter((t) => t.alias !== alias),
    joins: design.joins.filter((j) => j.left.table !== alias && j.right.table !== alias),
    fields: design.fields.filter((f) => f.table !== alias),
  };
}

export const newField = (table, column) => ({ table, column, alias: '', sort: '', visible: true, fn: '', criteria: [] });

// Criteria: what a person types in the grid, as Base takes it.

const QUOTED = /^'((?:[^']|'')*)'$/;
const IDENT = /^"(?:[^"]|"")+"(?:\."(?:[^"]|"")+")?$/;
const NUMBER = /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][-+]?\d+)?$/;

const COMMA = /^[-+]?\d+,\d+$/;

/** One value of a criterion as SQL: a number, a quoted text or date, a column in double quotes, or bare words taken as text. */
export function criterionValue(raw, { counted = false } = {}) {
  const value = String(raw).trim();
  if (!value) throw new CriterionError('A criterion needs a value');
  if (QUOTED.test(value)) return value;
  if (IDENT.test(value)) return value;
  // Digits a number would not give back, as 00184 or 1.10, are looked for as text: a number column reads them as its number.
  if (NUMBER.test(value)) return counted || String(Number(value)) === value ? value : `'${value}'`;
  if (COMMA.test(value)) throw new CriterionError(`${value}: write ${value.replace(',', '.')} for the number, or '${value}' for the text`);
  if (/^(TRUE|FALSE)$/i.test(value)) return /^TRUE$/i.test(value) ? '1' : '0';
  const date = /^#([^#]*)#$/.exec(value);
  if (date) return `'${date[1].replace(/'/g, "''")}'`;
  if (/^:/.test(value)) throw new CriterionError(`${value}: GRT does not ask for a value when the query runs; write the value itself`);
  if (/['"]/.test(value)) throw new CriterionError(`${value}: put a text in single quotes, as 'text', and a column in double quotes`);
  return `'${value}'`;
}

/** The values of IN ( … ), split at the commas outside quotes. */
function listValues(inside) {
  const out = [];
  let current = '';
  let quote = null;
  for (const ch of inside) {
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
    } else if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      out.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (quote) throw new CriterionError('A quote is not closed');
  out.push(current);
  return out.map(criterionValue);
}

/** Base's wildcards * and ? in LIKE, when the pattern has none of SQL's own. */
const likePattern = (sql) => (/[%_]/.test(sql) || !QUOTED.test(sql) ? sql : sql.replace(/\*/g, '%').replace(/\?/g, '_'));

/** A cell with several conditions, as >= 1 AND <= 2, cut where AND or OR stands before a new comparison; null when it is one. */
function joined(typed) {
  const out = [];
  const re = /'(?:[^']|'')*'|"(?:[^"]|"")*"|\s(AND|OR)\s+(?=<|>|=|!=|(?:NOT\s+)?(?:LIKE\s|BETWEEN\s|IN\s*\()|IS\s)/gi;
  let from = 0;
  let m;
  while ((m = re.exec(typed))) {
    if (!m[1]) continue;
    out.push({ text: typed.slice(from, m.index) }, { word: m[1].toUpperCase() });
    from = m.index + m[0].length;
  }
  return out.length ? [...out, { text: typed.slice(from) }] : null;
}

/**
 * A criterion typed in the grid as SQL on an expression, or null when the cell is empty.
 * @throws {CriterionError} when it cannot be read
 */
export function criterionSql(raw, expr, options = {}) {
  const typed = String(raw ?? '').trim();
  if (!typed) return null;
  const value = (text) => criterionValue(text, options);
  if (/^NULL$/i.test(typed)) return `${expr} IS NULL`;
  const parts = joined(typed);
  if (parts) return `(${parts.map((p) => (p.word ? p.word : criterionSql(p.text, expr, options))).join(' ')})`;
  let m = /^IS\s+(NOT\s+)?(NULL|EMPTY)$/i.exec(typed);
  if (m) return `${expr} IS ${m[1] ? 'NOT ' : ''}NULL`;
  m = /^(NOT\s+)?LIKE\s+([\s\S]+)$/i.exec(typed);
  if (m) return `${expr} ${m[1] ? 'NOT ' : ''}LIKE ${likePattern(value(m[2]))}`;
  m = /^(NOT\s+)?BETWEEN\s+([\s\S]+?)\s+AND\s+([\s\S]+)$/i.exec(typed);
  if (m) return `${expr} ${m[1] ? 'NOT ' : ''}BETWEEN ${value(m[2])} AND ${value(m[3])}`;
  m = /^(NOT\s+)?IN\s*\(([\s\S]*)\)$/i.exec(typed);
  if (m) return `${expr} ${m[1] ? 'NOT ' : ''}IN (${listValues(m[2]).join(', ')})`;
  m = /^(<=|>=|<>|!=|=|<|>)\s*([\s\S]+)$/.exec(typed);
  if (m) return `${expr} ${m[1] === '!=' ? '<>' : m[1]} ${value(m[2])}`;
  return `${expr} = ${value(typed)}`;
}

// The SQL

const isAggregate = (f) => AGGREGATES.includes(f.fn);

/** A field as SQL: its table's alias and its column, inside its function. */
function fieldExpr(f) {
  const column = f.column === '*' ? `${quoteIdent(f.table)}.*` : `${quoteIdent(f.table)}.${quoteIdent(f.column)}`;
  if (!isAggregate(f)) return column;
  return f.column === '*' ? `${f.fn}(*)` : `${f.fn}(${column})`;
}

/** The FROM clause: the first table, then each one joined to those before it, then those with no join. */
function fromClause(design, { appendAlias, asBeforeAlias }) {
  const ref = (t) => (t.alias !== t.name || appendAlias ? `${quoteIdent(t.name)}${asBeforeAlias ? ' AS ' : ' '}${quoteIdent(t.alias)}` : quoteIdent(t.name));
  const [first, ...rest] = design.tables;
  const placed = new Set([first.alias]);
  let sql = ref(first);
  const pending = [...rest];
  while (pending.length) {
    const at = pending.findIndex((t) => design.joins.some((j) => (j.left.table === t.alias && placed.has(j.right.table)) || (j.right.table === t.alias && placed.has(j.left.table))));
    if (at === -1) {
      // Not joined to those before it: it stands beside them, and those joined to it follow it.
      const next = pending.shift();
      sql += `, ${ref(next)}`;
      placed.add(next.alias);
      continue;
    }
    const table = pending.splice(at, 1)[0];
    const joins = design.joins.filter((j) => (j.left.table === table.alias && placed.has(j.right.table)) || (j.right.table === table.alias && placed.has(j.left.table)));
    // A left join drawn from the new table to one placed before reads as a right join from here.
    const typed = joins.find((j) => j.type !== 'INNER');
    let type = typed?.type ?? 'INNER';
    if (typed && typed.left.table === table.alias) type = { LEFT: 'RIGHT', RIGHT: 'LEFT' }[type];
    const on = joins.map((j) => `${quoteIdent(j.left.table)}.${quoteIdent(j.left.column)} = ${quoteIdent(j.right.table)}.${quoteIdent(j.right.column)}`).join(' AND ');
    sql += ` ${type === 'INNER' ? 'INNER' : `${type} OUTER`} JOIN ${ref(table)} ON ${on}`;
    placed.add(table.alias);
  }
  return sql;
}

/** The criteria rows of some fields, each row's cells joined by AND and the rows by OR. */
function criteriaClause(fields) {
  const rows = Math.max(0, ...fields.map((f) => f.criteria.length));
  const out = [];
  for (let k = 0; k < rows; k += 1) {
    const parts = fields.map((f) => {
      try {
        return criterionSql(f.criteria[k], fieldExpr(f), { counted: isAggregate(f) });
      } catch (error) {
        throw new CriterionError(`${f.column}: ${error.message}`);
      }
    }).filter(Boolean);
    if (parts.length) out.push(parts.join(' AND '));
  }
  return out.length > 1 ? out.map((p) => `( ${p} )`).join(' OR ') : out[0] ?? '';
}

/**
 * The SELECT a design makes, laid out a clause a line as Base does.
 * @param {{appendAlias?: boolean, asBeforeAlias?: boolean, crlf?: boolean}} options Edit › Database › Advanced Settings
 * @throws {CriterionError} when a criterion cannot be read
 */
export function designSql(design, { appendAlias = false, asBeforeAlias = false, crlf = false } = {}) {
  if (!design.tables.length) return '';
  const shown = design.fields.filter((f) => f.visible);
  const select = shown.length ? shown.map((f) => `${fieldExpr(f)}${f.alias ? ` AS ${quoteIdent(f.alias)}` : ''}`).join(', ') : '*';
  const lines = [`SELECT ${design.distinct ? 'DISTINCT ' : ''}${select}`, `FROM ${fromClause(design, { appendAlias, asBeforeAlias })}`];
  const where = criteriaClause(design.fields.filter((f) => !isAggregate(f)));
  if (where) lines.push(`WHERE ${where}`);
  const grouped = design.fields.some((f) => f.fn);
  const groups = design.fields.filter((f) => f.fn === 'GROUP');
  if (grouped && groups.length) lines.push(`GROUP BY ${groups.map(fieldExpr).join(', ')}`);
  const having = criteriaClause(design.fields.filter(isAggregate));
  if (having) lines.push(`HAVING ${having}`);
  const sorted = design.fields.filter((f) => f.sort);
  if (sorted.length) lines.push(`ORDER BY ${sorted.map((f) => `${fieldExpr(f)} ${f.sort}`).join(', ')}`);
  if (design.limit) lines.push(`LIMIT ${Number(design.limit)}`);
  return lines.join(crlf ? '\r\n' : '\n');
}

// File › Wizards › Query: a few answers turned into a design.

/**
 * @param {{table: string, fields: string[], sortBy?: string, descending?: boolean, filterColumn?: string, filter?: string}} answers
 */
export function wizardDesign({ table, fields, sortBy = '', descending = false, filterColumn = '', filter = '' }) {
  const design = addTable(emptyDesign(), table);
  const names = fields.length ? fields : ['*'];
  design.fields = names.map((column) => ({ ...newField(table, column), sort: column === sortBy ? (descending ? 'DESC' : 'ASC') : '' }));
  if (sortBy && !names.includes(sortBy)) design.fields.push({ ...newField(table, sortBy), visible: false, sort: descending ? 'DESC' : 'ASC' });
  if (filterColumn && filter.trim()) {
    const at = design.fields.find((f) => f.column === filterColumn && !f.criteria.length);
    if (at) at.criteria = [filter];
    else design.fields.push({ ...newField(table, filterColumn), visible: false, criteria: [filter] });
  }
  return design;
}
