/** Tools › Relationships: foreign keys added and taken away, which SQLite allows only by making the table again. */

import { quoteIdent, closed } from './schema.js';

export const ACTIONS = ['NO ACTION', 'RESTRICT', 'CASCADE', 'SET NULL', 'SET DEFAULT'];
export const REBUILD = '_grt_rebuild';

const TOKEN = /\s+|--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]|[A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*|\d+(?:\.\d+)?|[(),;]|[^\s(),;'"`[\w]+/y;

/** The SQL of a CREATE TABLE as tokens, each with its text and whether it is a word, a name, space or punctuation. */
export function tokens(sql) {
  const out = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < sql.length) {
    const at = TOKEN.lastIndex;
    const m = TOKEN.exec(sql);
    if (!m || m.index !== at) throw new Error('That table definition cannot be read');
    const text = m[0];
    const kind = /^\s|^--|^\/\*/.test(text) ? 'space' : /^["`[]/.test(text) ? 'name' : /^'/.test(text) ? 'string' : /^[A-Za-z_\u0080-\uffff]/.test(text) ? 'word' : 'punct';
    out.push({ text, kind, word: kind === 'word' ? text.toUpperCase() : null });
  }
  return out;
}

/** A name as written, without its quotes. */
export function unquote(text) {
  if (/^"/.test(text)) return text.slice(1, -1).replace(/""/g, '"');
  if (/^`/.test(text)) return text.slice(1, -1).replace(/``/g, '`');
  if (/^\[/.test(text)) return text.slice(1, -1);
  return text;
}

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

/** The parts of a CREATE TABLE: what comes before the columns, each column or constraint, and what comes after. */
export function partsOf(sql) {
  const list = tokens(sql);
  const open = list.findIndex((t) => t.text === '(');
  if (open === -1 || list.slice(0, open).some((t) => t.word === 'AS')) throw new Error('That table was made from a query, so it has no columns to change');
  let depth = 0;
  let start = open + 1;
  const parts = [];
  for (let i = open; i < list.length; i += 1) {
    const t = list[i];
    if (t.text === '(') depth += 1;
    else if (t.text === ')') {
      depth -= 1;
      if (depth === 0) {
        parts.push(list.slice(start, i));
        return { head: list.slice(0, open), parts, tail: list.slice(i + 1) };
      }
    } else if (t.text === ',' && depth === 1) {
      parts.push(list.slice(start, i));
      start = i + 1;
    }
  }
  throw new Error('That table definition is not closed');
}

const meaningful = (part) => part.filter((t) => t.kind !== 'space');
const join = (list) => list.map((t) => t.text).join('');

/** The names inside the brackets that start at a token of a part. */
function bracketNames(part, open) {
  const names = [];
  let i = open + 1;
  for (; i < part.length && part[i].text !== ')'; i += 1) if (part[i].kind === 'name' || part[i].kind === 'word') names.push(unquote(part[i].text));
  return { names, end: i };
}

/** Where a REFERENCES clause starting at `at` ends, following SQLite's grammar for it. */
function referencesEnd(m, at) {
  let i = at + 2;
  if (m[i]?.text === '(') {
    while (i < m.length && m[i].text !== ')') i += 1;
    i += 1;
  }
  for (;;) {
    if (m[i]?.word === 'ON' && ['DELETE', 'UPDATE'].includes(m[i + 1]?.word)) {
      i += 2;
      i += m[i]?.word === 'SET' || m[i]?.word === 'NO' ? 2 : 1;
    } else if (m[i]?.word === 'MATCH') {
      i += 2;
    } else if (m[i]?.word === 'NOT' && m[i + 1]?.word === 'DEFERRABLE') {
      i += 1;
    } else if (m[i]?.word === 'DEFERRABLE') {
      i += 1;
      if (m[i]?.word === 'INITIALLY') i += 2;
    } else {
      return i;
    }
  }
}

/** A table definition with one more foreign key, written as a table constraint. */
export function withForeignKey(sql, key) {
  const { head, parts, tail } = partsOf(sql);
  const clause = ` FOREIGN KEY (${key.columns.map(quoteIdent).join(', ')}) REFERENCES ${quoteIdent(key.table)} (${key.toColumns.map(quoteIdent).join(', ')})${actionSql('UPDATE', key.onUpdate)}${actionSql('DELETE', key.onDelete)}`;
  return `${join(head)}(${parts.map(join).join(',')},${clause}\n)${join(tail)}`;
}

const actionSql = (what, action) => (ACTIONS.includes(action) && action !== 'NO ACTION' ? ` ON ${what} ${action}` : '');

/** A table definition without the foreign key from these columns to that table, written either way SQLite allows. */
export function withoutForeignKey(sql, key) {
  const { head, parts, tail } = partsOf(sql);
  const kept = [];
  let found = false;
  for (const part of parts) {
    const m = meaningful(part);
    const at = m[0]?.word === 'CONSTRAINT' ? 2 : 0;
    if (!found && m[at]?.word === 'FOREIGN') {
      const open = m.findIndex((t, i) => i > at && t.text === '(');
      const { names, end } = bracketNames(m, open);
      const ref = m.findIndex((t, i) => i > end && t.word === 'REFERENCES');
      if (names.length === key.columns.length && names.every((n, i) => same(n, key.columns[i])) && same(unquote(m[ref + 1]?.text ?? ''), key.table)) {
        found = true;
        continue;
      }
    }
    if (!found && key.columns.length === 1 && m[0] && same(unquote(m[0].text), key.columns[0]) && !['CONSTRAINT', 'PRIMARY', 'UNIQUE', 'CHECK', 'FOREIGN'].includes(m[0].word)) {
      const ref = m.findIndex((t) => t.word === 'REFERENCES');
      if (ref !== -1 && same(unquote(m[ref + 1]?.text ?? ''), key.table)) {
        const from = m[ref - 2]?.word === 'CONSTRAINT' ? ref - 2 : ref;
        const end = referencesEnd(m, ref);
        kept.push(` ${[...m.slice(0, from), ...m.slice(end)].map((t) => t.text).join(' ')}`);
        found = true;
        continue;
      }
    }
    kept.push(join(part));
  }
  if (!found) throw new Error('That relationship is not in the table definition');
  return `${join(head)}(${kept.join(',')})${join(tail)}`;
}

/** A table definition under another name, its references to itself following it. */
export function renamedDefinition(sql, from, to) {
  const list = tokens(sql);
  const at = list.findIndex((t, i) => i > list.findIndex((w) => w.word === 'TABLE') && t.kind !== 'space' && !['IF', 'NOT', 'EXISTS'].includes(t.word));
  const out = list.map((t) => t.text);
  // A schema before the name goes with it: the new table is made in main.
  if (list[at + 1]?.text === '.') {
    out[at] = '';
    out[at + 1] = '';
    out[at + 2] = quoteIdent(to);
  } else {
    out[at] = quoteIdent(to);
  }
  // A table pointing at itself points at the new one, which takes the old name in the end.
  list.forEach((t, i) => {
    if (t.word !== 'REFERENCES') return;
    let j = i + 1;
    while (list[j]?.kind === 'space') j += 1;
    if (list[j] && same(unquote(list[j].text), from)) out[j] = quoteIdent(to);
  });
  return out.join('');
}

/**
 * The foreign keys of the tables, grouped as SQLite keeps them, from PRAGMA foreign_key_list rows.
 * @param {Map<string, any[][]>} lists each table's rows: id, seq, table, from, to, on_update, on_delete, match
 */
export function keysOf(lists) {
  const out = [];
  for (const [child, rows] of lists) {
    const byId = new Map();
    for (const [id, seq, table, from, to, onUpdate, onDelete] of rows) {
      if (!byId.has(id)) byId.set(id, { child, table, columns: [], toColumns: [], onUpdate, onDelete });
      const key = byId.get(id);
      key.columns[seq] = from;
      key.toColumns[seq] = to;
    }
    out.push(...byId.values());
  }
  return out;
}

/** The foreign keys a definition has to its own table, each with the columns it names. */
function selfKeys(sql, table) {
  const out = [];
  for (const part of partsOf(sql).parts) {
    const m = meaningful(part);
    const ref = m.findIndex((t) => t.word === 'REFERENCES');
    if (ref === -1 || !same(unquote(m[ref + 1]?.text ?? ''), table) || m[ref + 2]?.text !== '(') continue;
    const foreign = m.findIndex((t) => t.word === 'FOREIGN');
    out.push({ columns: foreign === -1 ? [unquote(m[0].text)] : bracketNames(m, m.findIndex((t, i) => i > foreign && t.text === '(')).names, toColumns: bracketNames(m, ref + 2).names });
  }
  return out;
}

/** Each row made to point at itself, as SQLite refuses to delete rows that others of the table point at with RESTRICT. */
const freed = (table, keys = []) => keys.filter((k) => k.toColumns.every(Boolean) && k.toColumns.length === k.columns.length)
  .map((k) => `UPDATE main.${quoteIdent(table)} SET ${k.columns.map((c, i) => `${quoteIdent(c)} = ${quoteIdent(k.toColumns[i])}`).join(', ')} WHERE ${k.columns.map((c) => `${quoteIdent(c)} IS NOT NULL`).join(' AND ')};`);

/**
 * The SQL that makes a table again with a new definition, its rows, indexes, counter and everything pointing at it kept, as one step.
 * @param {{table: string, create: string, columns: string[], rowid: boolean, sequence: ?number,
 *   indexes: string[], triggers: string[], views: {name: string, sql: string}[],
 *   self?: {columns: string[], toColumns: string[]}[], children: {name: string, columns: string[], rowid: boolean, self?: object[]}[]}} plan children parents first, every table pointing at the table however far
 */
export function rebuildSql(plan) {
  const q = quoteIdent;
  const out = [];
  // The triggers before the views, as a view takes its own with it.
  for (const trigger of plan.triggers) out.push(`DROP TRIGGER ${q(trigger.name)};`);
  for (const view of plan.views) out.push(`DROP VIEW ${q(view.name)};`);
  plan.children.forEach((child, i) => {
    out.push(`CREATE TEMP TABLE ${q(`_grt_keep_${i}`)} AS SELECT ${child.rowid ? 'rowid AS "_grt_rowid", ' : ''}${child.columns.map(q).join(', ')} FROM main.${q(child.name)};`);
  });
  // The rows pointing at the table go first, from the farthest in, so nothing cascades.
  for (const child of [...plan.children].reverse()) out.push(...freed(child.name, child.self), `DELETE FROM main.${q(child.name)};`);
  const names = plan.columns.map(q).join(', ');
  out.push(`${renamedDefinition(plan.create, plan.table, REBUILD).trim().replace(/;\s*$/, '')};`);
  out.push(`INSERT INTO main.${q(REBUILD)} (${plan.rowid ? 'rowid, ' : ''}${names}) SELECT ${plan.rowid ? 'rowid, ' : ''}${names} FROM main.${q(plan.table)};`);
  out.push(...freed(plan.table, plan.self ?? selfKeys(plan.create, plan.table)));
  out.push(`DROP TABLE main.${q(plan.table)};`);
  out.push(`ALTER TABLE main.${q(REBUILD)} RENAME TO ${q(plan.table)};`);
  for (const index of plan.indexes) out.push(`${index.trim().replace(/;\s*$/, '')};`);
  if (plan.sequence !== null && plan.sequence !== undefined) {
    out.push(`DELETE FROM main.sqlite_sequence WHERE name = '${plan.table.replace(/'/g, "''")}';`);
    out.push(`INSERT INTO main.sqlite_sequence (name, seq) VALUES ('${plan.table.replace(/'/g, "''")}', ${Number(plan.sequence)});`);
  }
  plan.children.forEach((child, i) => {
    const columns = child.columns.map(q).join(', ');
    out.push(`INSERT INTO main.${q(child.name)} (${child.rowid ? 'rowid, ' : ''}${columns}) SELECT ${child.rowid ? '"_grt_rowid", ' : ''}${columns} FROM temp.${q(`_grt_keep_${i}`)};`);
    out.push(`DROP TABLE temp.${q(`_grt_keep_${i}`)};`);
  });
  for (const view of plan.views) out.push(closed(view.sql));
  for (const trigger of plan.triggers) out.push(closed(trigger.sql));
  return out.join('\n');
}

/**
 * The tables pointing at a table, however far, parents first; null when some of them point at each other in a ring.
 * @param {{child: string, table: string}[]} keys
 */
export function childrenOf(table, keys) {
  const pointing = new Set();
  const queue = [table];
  while (queue.length) {
    const parent = queue.shift();
    for (const key of keys) {
      if (same(key.table, parent) && !same(key.child, table) && !pointing.has(key.child)) {
        pointing.add(key.child);
        queue.push(key.child);
      }
    }
  }
  // Parents first: a table comes after every table of the set it points at.
  const order = [];
  const state = new Map();
  const visit = (name) => {
    if (state.get(name) === 'done') return true;
    if (state.get(name) === 'busy') return false;
    state.set(name, 'busy');
    for (const key of keys) {
      if (!same(key.child, name) || same(key.table, name)) continue;
      const parent = [...pointing].find((p) => same(p, key.table)) ?? (same(key.table, table) ? table : null);
      if (parent === table) continue;
      if (parent && !visit(parent)) return false;
    }
    state.set(name, 'done');
    order.push(name);
    return true;
  };
  for (const name of pointing) if (!visit(name)) return null;
  // The table itself pointing at one of them would be a ring through it.
  if (keys.some((k) => same(k.child, table) && [...pointing].some((p) => same(p, k.table)))) return null;
  return order;
}

/** The query counting the rows a new foreign key would refuse, those whose columns point at no row. */
export function orphansSql(key) {
  const q = quoteIdent;
  const filled = key.columns.map((c) => `c.${q(c)} IS NOT NULL`).join(' AND ');
  const match = key.columns.map((c, i) => `p.${q(key.toColumns[i])} = c.${q(c)}`).join(' AND ');
  return `SELECT COUNT(*) FROM ${q(key.child)} AS c WHERE ${filled} AND NOT EXISTS (SELECT 1 FROM ${q(key.table)} AS p WHERE ${match})`;
}
