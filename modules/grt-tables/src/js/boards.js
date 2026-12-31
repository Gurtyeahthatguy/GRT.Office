/** The Views tab: a table drawn as a kanban board, a gallery, a calendar or a form to fill in, each usable from the keyboard. */

import { DRAW, groupsSql, cardsSql, gallerySql, coverSql, pictureType, bytesOfHex, monthGrid, calendarSql, undatedSql, movedDate, onDay, missing, rowNumber } from './tableviews.js';
import { quoteIdent } from './schema.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const make = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null && c !== undefined));
  return node;
};
/** The row whose card or entry has the focus, so a new drawing gives it back. */
const heldRow = (host, selector) => {
  const held = document.activeElement?.closest?.(selector);
  return held && host.contains(held) ? held.dataset.rowid : undefined;
};
const shownValue = (value) => (value === null || value === undefined || value === '' ? '(empty)' : String(value));

/**
 * Draws a view into its host.
 * @param {HTMLElement} host
 * @param {Object} view a cleaned view of the table shown now
 * @param {{read: Function, change: (rowid: number, values: Object) => Promise, newRow: (preset: Object) => Promise, openRow: (rowid: number) => Promise,
 *   addForm: (values: Object) => Promise<boolean>, readOnly: boolean, note: (text: string) => void, state: Object, columns: Object[]}} ctx state keeps what is open between drawings
 */
export async function drawTableView(host, view, ctx) {
  const problem = missing(view);
  if (problem) {
    host.replaceChildren(make('p', { className: 'hint', textContent: `${problem}: Edit… sets it.` }));
    return;
  }
  if (view.kind === 'kanban') await drawKanban(host, view, ctx);
  else if (view.kind === 'gallery') await drawGallery(host, view, ctx);
  else if (view.kind === 'calendar') await drawCalendar(host, view, ctx);
  else drawEntryForm(host, view, ctx);
}

/** The lines of a card: its title, then the other fields chosen, each with its name. */
function cardBody(card, view, row, names) {
  const at = (name) => names.indexOf(name);
  const title = view.titleColumn ? row[at(view.titleColumn)] : `Row ${row[at('__rowid')]}`;
  card.append(make('strong', { className: 'card-title', textContent: shownValue(title) }));
  for (const field of view.fields.filter((f) => f !== view.titleColumn).slice(0, 8)) {
    card.append(make('div', { className: 'card-field' }, make('span', { className: 'dim', textContent: `${field} ` }), make('span', { textContent: shownValue(row[at(field)]) })));
  }
  card.setAttribute('aria-label', shownValue(title));
}

// The kanban board

async function drawKanban(host, view, ctx) {
  const state = ctx.state;
  state.limits ??= {};
  const groupsRead = await ctx.read(groupsSql(view));
  if (!groupsRead) {
    host.replaceChildren(make('p', { className: 'hint', textContent: 'The board cannot be read: is the column still there?' }));
    return;
  }
  const keyOf = (value) => (value === null ? '\u0000null' : `${typeof value}:${value}`);
  const groups = groupsRead.rows.slice(0, DRAW.groups).map(([value, count]) => ({ value, count, limit: state.limits[keyOf(value)] ?? DRAW.perGroup }));
  const cards = groups.length ? await ctx.read(cardsSql(view, groups).sql, cardsSql(view, groups).params) : { columns: [], rows: [] };
  const names = cards?.columns ?? [];
  const board = make('div', { className: 'kanban' });
  board.setAttribute('role', 'list');
  board.setAttribute('aria-label', `${view.table} by ${view.groupBy}`);
  let dragged = null;

  const move = async (rowid, to) => {
    if (ctx.readOnly || to < 0 || to >= groups.length) return;
    // Set first, since the change draws the board again before it returns.
    state.focus = rowid;
    await ctx.change(rowid, { [view.groupBy]: groups[to].value });
  };

  groups.forEach((group, index) => {
    const label = group.value === null ? '(empty)' : String(group.value);
    const column = make('section', { className: 'kanban-column' });
    column.dataset.group = String(index);
    column.setAttribute('role', 'listitem');
    column.setAttribute('aria-label', `${label}, ${group.count} card(s)`);
    column.append(make('header', {}, make('span', { textContent: label }), make('span', { className: 'dim', textContent: ` ${group.count}` })));
    const list = make('div', { className: 'kanban-cards' });
    const rows = (cards?.rows ?? []).filter((r) => keyOf(r[1]) === keyOf(group.value));
    for (const row of rows) {
      const card = make('article', { className: 'card', tabIndex: 0, draggable: !ctx.readOnly });
      card.dataset.rowid = String(row[0]);
      card.dataset.group = String(index);
      cardBody(card, view, row, names);
      list.append(card);
    }
    column.append(list);
    if (group.count > rows.length) {
      const more = make('button', { type: 'button', className: 'kanban-more', textContent: `Show ${Math.min(DRAW.perGroup, group.count - rows.length)} more of ${group.count - rows.length}` });
      more.onclick = () => {
        state.limits[keyOf(group.value)] = group.limit + DRAW.perGroup;
        ctx.redraw();
      };
      column.append(more);
    }
    column.addEventListener('dragover', (event) => {
      if (dragged === null) return;
      event.preventDefault();
      column.classList.add('drop-here');
    });
    column.addEventListener('dragleave', () => column.classList.remove('drop-here'));
    column.addEventListener('drop', async (event) => {
      event.preventDefault();
      column.classList.remove('drop-here');
      const rowid = dragged ?? rowNumber(event.dataTransfer?.getData('text/plain'));
      dragged = null;
      if (rowid !== null) await move(rowid, index);
    });
    board.append(column);
  });

  board.addEventListener('dragstart', (event) => {
    const card = event.target.closest?.('.card');
    if (!card || ctx.readOnly) return;
    dragged = rowNumber(card.dataset.rowid);
    event.dataTransfer?.setData('text/plain', card.dataset.rowid);
  });
  board.addEventListener('dragend', () => { dragged = null; });
  board.addEventListener('dblclick', (event) => {
    const card = event.target.closest('.card');
    if (card) ctx.openRow(rowNumber(card.dataset.rowid));
  });
  board.addEventListener('keydown', async (event) => {
    const card = event.target.closest?.('.card');
    if (!card) return;
    const index = Number(card.dataset.group);
    const rowid = rowNumber(card.dataset.rowid);
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (step && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      await move(rowid, index + step);
    } else if (step) {
      event.preventDefault();
      board.querySelector(`.kanban-column[data-group="${index + step}"] .card`)?.focus();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const sibling = event.key === 'ArrowDown' ? card.nextElementSibling : card.previousElementSibling;
      sibling?.focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      await ctx.openRow(rowid);
    }
  });

  // A newer drawing started while this one read the table: it draws instead.
  if (ctx.stale?.()) return;
  const focus = state.focus ?? heldRow(host, '.card');
  host.replaceChildren(board);
  const more = groupsRead.rows.length > DRAW.groups;
  ctx.note(`${more ? `The first ${DRAW.groups} groups are shown. ` : ''}${ctx.readOnly ? 'Read-only: Allow changes to move cards.' : 'Drag a card to another group, or Ctrl+Left and Ctrl+Right.'}`);
  if (focus !== undefined) board.querySelector(`.card[data-rowid="${focus}"]`)?.focus();
  state.focus = undefined;
}

// The gallery

async function drawGallery(host, view, ctx) {
  const state = ctx.state;
  state.offset ??= 0;
  const total = Number((await ctx.read(`SELECT COUNT(*) FROM ${quoteIdent(view.table)}`))?.rows?.[0]?.[0] ?? 0);
  state.offset = Math.max(0, Math.min(state.offset, Math.max(0, total - 1)));
  const page = gallerySql(view, state.offset);
  const read = await ctx.read(page.sql, page.params);
  const names = read?.columns ?? [];
  const grid = make('div', { className: 'gallery' });
  grid.setAttribute('role', 'list');
  const covers = [];
  for (const row of read?.rows ?? []) {
    const card = make('article', { className: 'card', tabIndex: 0 });
    card.setAttribute('role', 'listitem');
    card.dataset.rowid = String(row[0]);
    if (view.cover) {
      const figure = make('div', { className: 'card-cover' });
      card.append(figure);
      covers.push({ figure, rowid: row[0] });
    }
    cardBody(card, view, row, names);
    grid.append(card);
  }
  const pager = make('div', { className: 'pager' });
  const previous = make('button', { type: 'button', textContent: 'Previous', disabled: state.offset === 0 });
  const next = make('button', { type: 'button', textContent: 'Next', disabled: state.offset + DRAW.gallery >= total });
  previous.onclick = () => { state.offset -= DRAW.gallery; ctx.redraw(); };
  next.onclick = () => { state.offset += DRAW.gallery; ctx.redraw(); };
  const shown = read?.rows?.length ?? 0;
  pager.append(previous, next, make('span', { className: 'dim', textContent: total ? `${state.offset + 1} to ${state.offset + shown} of ${total}` : 'No rows' }));
  grid.addEventListener('keydown', async (event) => {
    const card = event.target.closest?.('.card');
    if (!card) return;
    const cards = [...grid.children];
    const at = cards.indexOf(card);
    const across = Math.max(1, cards.filter((c) => c.offsetTop === card.offsetTop).length);
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -across, ArrowDown: across }[event.key];
    if (step) {
      event.preventDefault();
      cards[Math.max(0, Math.min(cards.length - 1, at + step))]?.focus();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      await ctx.openRow(rowNumber(card.dataset.rowid));
    }
  });
  grid.addEventListener('dblclick', (event) => {
    const card = event.target.closest('.card');
    if (card) ctx.openRow(rowNumber(card.dataset.rowid));
  });
  // A newer drawing started while this one read the table: it draws instead.
  if (ctx.stale?.()) return;
  const focus = heldRow(host, '.card');
  host.replaceChildren(grid, pager);
  if (focus !== undefined) grid.querySelector(`.card[data-rowid="${focus}"]`)?.focus();
  ctx.note(view.cover ? 'Pictures up to 1 MB are shown, PNG, JPEG, GIF or WebP.' : '');
  loadCovers(view, covers, ctx);
}

/** The covers, each read when its card comes into sight, or one after the other where that cannot be told. */
function loadCovers(view, covers, ctx) {
  const load = async ({ figure, rowid }) => {
    if (figure.dataset.loaded) return;
    figure.dataset.loaded = '1';
    const read = await ctx.read(coverSql(view), [rowid]);
    const hex = read?.rows?.[0]?.[0];
    if (typeof hex !== 'string' || !hex) return;
    const bytes = bytesOfHex(hex);
    const type = pictureType(bytes);
    if (!type) return;
    let binary = '';
    for (let i = 0; i < bytes.length; i += 4096) binary += String.fromCharCode(...bytes.subarray(i, i + 4096));
    figure.append(make('img', { src: `data:${type};base64,${btoa(binary)}`, alt: '' }));
  };
  if (typeof IntersectionObserver === 'function') {
    const watch = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        watch.unobserve(entry.target);
        load(covers.find((c) => c.figure === entry.target));
      }
    });
    for (const c of covers) watch.observe(c.figure);
  } else {
    (async () => { for (const c of covers) await load(c); })();
  }
}

// The calendar

async function drawCalendar(host, view, ctx) {
  const state = ctx.state;
  const today = new Date();
  state.year ??= today.getUTCFullYear();
  state.month ??= today.getUTCMonth();
  const weeks = monthGrid(state.year, state.month);
  const from = weeks[0][0].iso;
  const last = new Date(`${weeks.at(-1)[6].iso}T00:00:00Z`);
  last.setUTCDate(last.getUTCDate() + 1);
  const to = last.toISOString().slice(0, 10);
  const page = calendarSql(view, from, to);
  const read = await ctx.read(page.sql, page.params);
  const names = read?.columns ?? [];
  const rows = (read?.rows ?? []).slice(0, DRAW.calendar);
  const capped = (read?.rows?.length ?? 0) > DRAW.calendar;
  const undated = Number((await ctx.read(undatedSql(view)))?.rows?.[0]?.[0] ?? 0);
  const byDay = new Map();
  for (const row of rows) {
    const day = String(row[1]).slice(0, 10);
    if (!byDay.has(day)) byDay.set(day, []);
    byDay.get(day).push(row);
  }
  const titleOf = (row) => shownValue(view.titleColumn ? row[names.indexOf(view.titleColumn)] : `Row ${row[0]}`);

  const bar = make('div', { className: 'pager' });
  const go = (months) => {
    const date = new Date(Date.UTC(state.year, state.month + months, 1));
    state.year = date.getUTCFullYear();
    state.month = date.getUTCMonth();
    ctx.redraw();
  };
  const previous = make('button', { type: 'button', textContent: '‹ Previous' });
  const next = make('button', { type: 'button', textContent: 'Next ›' });
  const now = make('button', { type: 'button', textContent: 'Today' });
  previous.onclick = () => go(-1);
  next.onclick = () => go(1);
  now.onclick = () => {
    state.year = today.getUTCFullYear();
    state.month = today.getUTCMonth();
    state.day = today.toISOString().slice(0, 10);
    ctx.redraw();
  };
  const heading = make('strong', { className: 'calendar-month', textContent: `${MONTHS[state.month]} ${state.year}` });
  heading.setAttribute('aria-live', 'polite');
  bar.append(previous, heading, next, now);

  const table = make('table', { className: 'calendar' });
  table.setAttribute('role', 'grid');
  table.setAttribute('aria-label', `${view.table} by ${view.dateColumn}`);
  table.append(make('thead', {}, make('tr', {}, ...DAYS.map((d) => make('th', { scope: 'col', textContent: d })))));
  const body = make('tbody');
  const focusDay = state.day && weeks.flat().some((d) => d.iso === state.day) ? state.day : weeks.flat().find((d) => d.inMonth).iso;
  for (const week of weeks) {
    const line = make('tr');
    for (const day of week) {
      const cell = make('td', { className: `day${day.inMonth ? '' : ' other-month'}`, tabIndex: day.iso === focusDay ? 0 : -1 });
      cell.dataset.day = day.iso;
      const entries = byDay.get(day.iso) ?? [];
      cell.setAttribute('aria-label', `${day.iso}, ${entries.length} row(s)`);
      cell.append(make('span', { className: 'day-number', textContent: String(day.day) }));
      for (const row of entries.slice(0, DRAW.perDay)) {
        const entry = make('button', { type: 'button', className: 'entry', textContent: titleOf(row), draggable: !ctx.readOnly });
        entry.dataset.rowid = String(row[0]);
        entry.dataset.date = String(row[1]);
        cell.append(entry);
      }
      if (entries.length > DRAW.perDay) {
        const more = make('button', { type: 'button', className: 'entry-more', textContent: `+${entries.length - DRAW.perDay} more` });
        more.dataset.more = day.iso;
        cell.append(more);
      }
      line.append(cell);
    }
    body.append(line);
  }
  table.append(body);

  const moveTo = async (rowid, date, iso) => {
    if (ctx.readOnly || !iso) return;
    state.day = iso;
    state.focusRow = rowid;
    // The month follows the row only when it leaves the weeks shown.
    if (!weeks.flat().some((d) => d.iso === iso)) {
      state.year = Number(iso.slice(0, 4));
      state.month = Number(iso.slice(5, 7)) - 1;
    }
    await ctx.change(rowid, { [view.dateColumn]: onDay(date, iso) });
  };
  let dragged = null;
  table.addEventListener('dragstart', (event) => {
    const entry = event.target.closest?.('.entry');
    if (!entry || ctx.readOnly) return;
    dragged = { rowid: rowNumber(entry.dataset.rowid), date: entry.dataset.date };
    event.dataTransfer?.setData('text/plain', entry.dataset.rowid);
  });
  table.addEventListener('dragover', (event) => {
    if (dragged && event.target.closest?.('.day')) event.preventDefault();
  });
  table.addEventListener('drop', async (event) => {
    const day = event.target.closest?.('.day');
    if (!day || !dragged) return;
    event.preventDefault();
    const { rowid, date } = dragged;
    dragged = null;
    await moveTo(rowid, date, day.dataset.day);
  });
  table.addEventListener('click', async (event) => {
    const entry = event.target.closest('.entry');
    if (entry) await ctx.openRow(rowNumber(entry.dataset.rowid));
    const more = event.target.closest('.entry-more');
    if (more) await dayList(more.dataset.more, byDay.get(more.dataset.more) ?? [], titleOf, view, ctx);
  });
  table.addEventListener('keydown', async (event) => {
    const entry = event.target.closest?.('.entry');
    const days = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
    if (entry && days && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      await moveTo(rowNumber(entry.dataset.rowid), entry.dataset.date, movedDate(entry.dataset.date, days)?.slice(0, 10));
      return;
    }
    const cell = event.target.closest?.('.day');
    if (!cell) return;
    if (days && !entry) {
      event.preventDefault();
      const target = movedDate(cell.dataset.day, days);
      const there = table.querySelector(`.day[data-day="${target}"]`);
      if (there) {
        cell.tabIndex = -1;
        there.tabIndex = 0;
        there.focus();
        state.day = target;
      } else {
        state.day = target;
        state.year = Number(target.slice(0, 4));
        state.month = Number(target.slice(5, 7)) - 1;
        state.focusDay = true;
        ctx.redraw();
      }
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault();
      state.focusDay = true;
      go(event.key === 'PageUp' ? -1 : 1);
    } else if (event.key === 'Enter' && !entry && !event.target.closest('button')) {
      event.preventDefault();
      await dayList(cell.dataset.day, byDay.get(cell.dataset.day) ?? [], titleOf, view, ctx);
    }
  });

  const notes = [];
  if (undated) notes.push(`${undated} row(s) have a ${view.dateColumn} not written as year-month-day, so they are not on the calendar.`);
  if (capped) notes.push(`Only the first ${DRAW.calendar} rows of these weeks are shown.`);
  // A newer drawing started while this one read the table: it draws instead.
  if (ctx.stale?.()) return;
  state.focusRow ??= heldRow(host, '.entry');
  const heldDay = document.activeElement?.closest?.('.day');
  if (state.focusRow === undefined && heldDay && host.contains(heldDay)) state.focusDay = true;
  host.replaceChildren(bar, table);
  ctx.note([...notes, ctx.readOnly ? '' : 'Drag a row to another day, or Ctrl and an arrow.'].filter(Boolean).join(' '));
  if (state.focusRow !== undefined) {
    table.querySelector(`.entry[data-rowid="${state.focusRow}"]`)?.focus();
    state.focusRow = undefined;
  } else if (state.focusDay) {
    table.querySelector(`.day[data-day="${focusDay}"]`)?.focus();
    state.focusDay = false;
  }
}

/** A day's rows, every one, and a row added on that day. */
async function dayList(iso, rows, titleOf, view, ctx) {
  const choice = await ctx.choose(`Rows on ${iso}`, rows.length
    ? `<div class="check-list">${rows.map((r, i) => `<label class="inline"><input type="radio" name="day-row" data-field="row" value="${i}"${i === 0 ? ' checked' : ''}> ${ctx.escape(titleOf(r))}</label>`).join('')}</div>`
    : '<p class="hint">Nothing on this day.</p>', [
    ...(rows.length ? [{ id: 'open', label: 'Open', primary: true }] : []),
    ...(ctx.readOnly ? [] : [{ id: 'add', label: 'Add a row on this day', primary: !rows.length }]),
    { id: 'close', label: 'Close' },
  ]);
  if (choice === 'open') {
    const row = rows[Number(ctx.fields().row ?? 0)];
    if (row) await ctx.openRow(row[0]);
  } else if (choice === 'add') {
    await ctx.newRow({ [view.dateColumn]: iso });
  }
}

// The form to fill in

function drawEntryForm(host, view, ctx) {
  const chosen = view.fields.length ? view.fields : ctx.columns.map((c) => c.name);
  const columns = chosen.map((name) => ctx.columns.find((c) => c.name === name)).filter(Boolean)
    .filter((c) => !(c.primaryKey && /INT/i.test(c.type ?? '')));
  const form = make('form', { className: 'entry-form' });
  form.noValidate = true;
  if (view.heading) form.append(make('h3', { textContent: view.heading }));
  if (view.note) form.append(make('p', { className: 'hint', textContent: view.note }));
  const fields = make('div', { className: 'entry-fields' });
  // The inputs are made by the program's own field maker, which escapes what it writes.
  fields.innerHTML = columns.map((c) => `<label class="form-field"><span>${ctx.escape(c.name)}${c.notNull ? ' *' : ''}</span>${ctx.inputFor(c, null)}</label>`).join('');
  const submit = make('button', { type: 'submit', className: 'primary', textContent: 'Add row', disabled: ctx.readOnly });
  // The row added last is said again, since adding a row draws the form anew.
  const status = make('span', { className: 'dim', textContent: ctx.state.added ? `Row ${ctx.state.added} added.` : '' });
  status.setAttribute('role', 'status');
  form.append(fields, make('div', { className: 'query-bar' }, submit, status));
  const send = async () => {
    if (ctx.readOnly) return;
    ctx.state.typing = true;
    const added = await ctx.addForm(columns, fields);
    if (added === null) return;
    ctx.state.added = added;
    for (const field of fields.querySelectorAll('[data-field]')) {
      if (field.type === 'checkbox') field.checked = false;
      else field.value = '';
    }
    status.textContent = `Row ${added} added.`;
    fields.querySelector('[data-field]')?.focus();
  };
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    send();
  });
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      send();
    }
  });
  const typing = ctx.state.typing || host.contains(document.activeElement);
  ctx.state.typing = false;
  host.replaceChildren(form);
  if (typing) fields.querySelector('[data-field]')?.focus();
  ctx.note(ctx.readOnly ? 'Read-only: Allow changes to add rows.' : 'Ctrl+Enter adds the row.');
}
