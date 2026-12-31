/** A stand-in for the Rust backend over Node's own SQLite, so the program's SQL runs on a real engine in the tests. */

import { createRequire } from 'node:module';
import { vi } from 'vitest';

// The bundler does not know node:sqlite as a built-in.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite');

const quote = (name) => `"${String(name).replace(/"/g, '""')}"`;
const WRITES = /^\s*(INSERT|UPDATE|DELETE|REPLACE|CREATE|DROP|ALTER)\b/i;

/** A whole number as the backend sends it: as digits when a window would round it. */
const whole = (value) => (Number.isSafeInteger(Number(value)) ? Number(value) : value.toString());
/** A value as the backend sends it: files as their size, as the grid shows them. */
const shown = (value) => (ArrayBuffer.isView(value) ? `«${value.length} bytes»` : typeof value === 'bigint' ? whole(value) : value);
const bound = (value) => (typeof value === 'boolean' ? Number(value) : value);

function rowsOf(db, sql, params = []) {
  const statement = db.prepare(sql);
  statement.setReturnArrays(true);
  statement.setReadBigInts(true);
  const columns = statement.columns().map((c) => c.name);
  return { columns, rows: statement.all(...params.map(bound)).map((row) => row.map(shown)) };
}

/** Whether a table's rows have a rowid, which a view's do not. */
function hasRowid(db, table) {
  try {
    db.prepare(`SELECT rowid FROM ${quote(table)} LIMIT 0`);
    return true;
  } catch {
    return false;
  }
}

function describe(db, table) {
  const info = db.prepare(`PRAGMA table_info(${quote(table)})`).all();
  const keys = db.prepare(`PRAGMA foreign_key_list(${quote(table)})`).all();
  const indexes = db.prepare(`PRAGMA index_list(${quote(table)})`).all().map((i) => ({
    name: i.name, unique: Boolean(i.unique), origin: i.origin,
    columns: db.prepare('SELECT name FROM pragma_index_info(?) ORDER BY seqno').all(i.name).map((c) => c.name),
  }));
  const sql = db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(table)?.sql ?? null;
  return {
    name: table,
    columns: info.map((c) => ({ name: c.name, type: c.type, notNull: Boolean(c.notnull), default: c.dflt_value, primaryKey: c.pk > 0 })),
    foreignKeys: keys.map((k) => ({ column: k.from, table: k.table, toColumn: k.to, onUpdate: k.on_update, onDelete: k.on_delete })),
    indexes,
    sql,
  };
}

/**
 * The backend: databases by path, files by path, and every call kept.
 * @param {{readOnly?: boolean, tabs?: string[]}} options the tabs the window says it has
 */
export function sqliteBackend({ readOnly = false, tabs = ['main'] } = {}) {
  const calls = [];
  const files = new Map();
  const databases = new Map();
  let current = null;
  let path = null;
  let locked = readOnly;
  const dialog = { answer: 'Yes', open: [], save: [] };
  const events = [];
  const fresh = () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON;');
    return db;
  };
  const info = () => ({
    path,
    readOnly: locked,
    inMemory: !path,
    tables: current.prepare("SELECT name, type AS kind FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((t) => ({ ...t })),
  });
  const writable = () => {
    if (locked) throw new Error('This database is open for reading only');
  };
  const inStep = (work) => {
    current.exec('SAVEPOINT step;');
    try {
      const out = work();
      current.exec('RELEASE step;');
      return out;
    } catch (error) {
      current.exec('ROLLBACK TO step; RELEASE step;');
      throw error;
    }
  };

  const invoke = vi.fn(async (command, payload = {}, options = {}) => {
    calls.push({ command, payload });
    switch (command) {
      case 'runtime_info': return { ephemeral: false, version: '0.9.0', initialFile: null };
      case 'read_settings': return {};
      case 'write_settings': return true;
      case 'forget_settings': return null;
      case 'create_database':
        current = fresh();
        path = payload.path ?? null;
        if (path) databases.set(path, current);
        locked = readOnly;
        return info();
      case 'open_database':
        current = databases.get(payload.path) ?? fresh();
        path = payload.path;
        locked = true;
        return info();
      case 'unlock_database': locked = false; return true;
      case 'close_database': return { removed: [] };
      case 'database_info': return info();
      case 'table_schema': return describe(current, payload.table);
      case 'table_page': {
        const params = [];
        let where = '';
        if (payload.filterValue) {
          const names = payload.filterColumn ? [payload.filterColumn] : describe(current, payload.table).columns.map((c) => c.name);
          where = ` WHERE ${names.map((n) => `CAST(${quote(n)} AS TEXT) LIKE ?`).join(' OR ')}`;
          names.forEach(() => params.push(`%${payload.filterValue}%`));
        }
        const order = payload.orderBy ? ` ORDER BY ${quote(payload.orderBy)} ${payload.descending ? 'DESC' : 'ASC'}` : '';
        const total = current.prepare(`SELECT COUNT(*) AS n FROM ${quote(payload.table)}${where}`).get(...params).n;
        const page = rowsOf(current, `SELECT ${hasRowid(current, payload.table) ? 'rowid' : 'NULL AS rowid'}, * FROM ${quote(payload.table)}${where}${order} LIMIT ? OFFSET ?`, [...params, payload.limit, payload.offset]);
        return { ...page, total, offset: payload.offset, limit: payload.limit };
      }
      case 'insert_row': {
        writable();
        const names = Object.keys(payload.values);
        const sql = names.length
          ? `INSERT INTO ${quote(payload.table)} (${names.map(quote).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`
          : `INSERT INTO ${quote(payload.table)} DEFAULT VALUES`;
        return Number(current.prepare(sql).run(...Object.values(payload.values).map(bound)).lastInsertRowid);
      }
      case 'import_rows': {
        writable();
        return inStep(() => {
          current.exec(payload.create);
          const insert = current.prepare(`INSERT INTO ${quote(payload.table)} (${payload.columns.map(quote).join(', ')}) VALUES (${payload.columns.map(() => '?').join(', ')})`);
          for (const row of payload.rows) insert.run(...row.map(bound));
          return payload.rows.length;
        });
      }
      case 'update_row': {
        writable();
        const names = Object.keys(payload.values);
        return current.prepare(`UPDATE ${quote(payload.table)} SET ${names.map((n) => `${quote(n)} = ?`).join(', ')} WHERE rowid = ?`)
          .run(...Object.values(payload.values).map(bound), BigInt(payload.rowid)).changes;
      }
      case 'delete_row':
        writable();
        return current.prepare(`DELETE FROM ${quote(payload.table)} WHERE rowid = ?`).run(BigInt(payload.rowid)).changes;
      case 'run_schema':
        writable();
        inStep(() => current.exec(payload.sql));
        return { ok: true };
      case 'inspect_sql': return { writes: WRITES.test(payload.sql), unbounded: /^\s*(DELETE|UPDATE)\b(?![\s\S]*\bWHERE\b)/i.test(payload.sql) };
      case 'run_query': {
        const params = payload.params ?? [];
        if (WRITES.test(payload.sql)) {
          writable();
          return { changed: inStep(() => current.prepare(payload.sql).run(...params.map(bound)).changes), columns: [], rows: [] };
        }
        return { ...rowsOf(current, payload.sql, params), changed: 0 };
      }
      case 'all_rows': {
        const statement = current.prepare(`SELECT * FROM ${quote(payload.table)} ORDER BY rowid`);
        statement.setReturnArrays(true);
        statement.setReadBigInts(true);
        const columns = statement.columns().map((c) => c.name);
        const hex = (v) => (ArrayBuffer.isView(v) ? { hex: [...v].map((b) => b.toString(16).padStart(2, '0')).join('') }
          : typeof v === 'bigint' ? (typeof whole(v) === 'string' ? { number: v.toString() } : Number(v)) : v);
        return { columns, rows: statement.all().map((row) => row.map(hex)) };
      }
      case 'import_sql': {
        current = fresh();
        current.exec('PRAGMA foreign_keys = OFF;');
        current.exec(payload.schema);
        current.exec(payload.data);
        current.exec('PRAGMA foreign_keys = ON;');
        path = payload.into ?? null;
        if (path) databases.set(path, current);
        locked = false;
        return info();
      }
      case 'undo': return false;
      case 'undo_depth': return 0;
      case 'prepare_for_sharing': return { removed: [] };
      case 'read_file': {
        if (!files.has(payload.path)) throw new Error(`No file at ${payload.path}`);
        return files.get(payload.path);
      }
      case 'write_file_atomic':
        files.set(decodeURIComponent(options.headers['x-grt-path']), payload);
        return undefined;
      case 'file_exists': return files.has(payload.path) || databases.has(payload.path);
      case 'read_package': {
        if (!files.has(payload.path)) throw new Error(`No file at ${payload.path}`);
        return files.get(payload.path);
      }
      case 'write_package':
        files.set(decodeURIComponent(options.headers['x-grt-path']), payload);
        return undefined;
      case 'print_page': return null;
      case 'tab_list': return { tabs: tabs.map((label) => ({ label, title: '' })), active: 'main', me: 'main' };
      case 'tab_title': case 'tab_show': case 'tab_close': case 'tab_open': case 'tab_step': return null;
      case 'plugin:dialog|open': return dialog.open.shift() ?? null;
      case 'plugin:dialog|save': return dialog.save.shift() ?? null;
      case 'plugin:dialog|message': return payload.buttons ? dialog.answer : 'Ok';
      case 'plugin:event|emit': case 'plugin:event|emit_to': events.push(payload); return null;
      case 'plugin:event|listen': return 1;
      default:
        if (command.startsWith('plugin:')) return null;
        throw new Error(`unexpected command ${command}`);
    }
  });

  return {
    invoke, calls, files, databases, dialog, events,
    get db() { return current; },
    get path() { return path; },
    /** Runs SQL straight on the open database, as a test sets one up. */
    exec: (sql) => current.exec(sql),
    rows: (sql, params = []) => rowsOf(current, sql, params).rows,
  };
}

const settle = () => new Promise((resolve) => { setImmediate(resolve); });
const tick = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/** Waits for a condition, bounded by the clock. */
export async function until(predicate, ms = 5000) {
  const deadline = Date.now() + ms;
  for (let i = 0; Date.now() < deadline; i += 1) {
    if (predicate()) return true;
    await (i % 20 === 19 ? tick() : settle());
  }
  return predicate();
}

/** Starts the program on the page with this backend, and waits until it is quiet. */
export async function boot(backend, html, { beforeStart = () => {} } = {}) {
  vi.resetModules();
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  const listeners = [];
  window.__TAURI__ = {
    core: { invoke: backend.invoke },
    event: {
      listen: async (name, handler) => { listeners.push({ name, handler }); return () => {}; },
      emit: async (name, payload) => { backend.events.push({ name, payload }); },
    },
  };
  backend.listeners = listeners;
  beforeStart();
  await import('../src/js/main.js');
  let seen = -1;
  await until(() => {
    const quiet = backend.calls.length === seen && document.getElementById('version').textContent !== '';
    seen = backend.calls.length;
    return quiet;
  });
  // The menus and the list of objects are drawn a few awaits after the last call.
  for (let i = 0; i < 20; i += 1) await settle();
}

export const dialogOpen = () => !document.getElementById('overlay').classList.contains('hidden');

/** Runs a menu command by its path, as a person would: the menu opened, then each item pressed. */
export function choose(...path) {
  const down = (node) => node.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  const top = [...document.querySelectorAll('#menubar > button')].find((b) => b.textContent === path[0]);
  if (!top) throw new Error(`No menu ${path[0]}`);
  down(top);
  for (const label of path.slice(1)) {
    const menus = [...document.querySelectorAll('.grt-menu')];
    const row = [...menus.at(-1).querySelectorAll('[role^="menuitem"]')].find((r) => r.firstChild.textContent === label);
    if (!row) throw new Error(`No item ${label} in ${path.join(' › ')}`);
    down(row);
  }
}

/** The labels a menu lists, separators left out. */
export function menuLabels(name) {
  const down = (node) => node.dispatchEvent(new window.MouseEvent('mousedown', { bubbles: true, cancelable: true }));
  const top = [...document.querySelectorAll('#menubar > button')].find((b) => b.textContent === name);
  down(top);
  const labels = [...document.querySelector('.grt-menu').querySelectorAll('[role^="menuitem"]')].map((r) => r.firstChild.textContent);
  down(top);
  return labels;
}
