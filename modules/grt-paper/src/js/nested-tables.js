/** Tables inside a table's cell: Edit › Paste Special › Paste as Nested Table, and the dialog that changes one. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { insertObject, objectAt } from './core/editor/commands.js';
import { normaliseObject, NESTED_TABLES, OBJECT } from './core/editor/model.js';

const LINES = [['all', 'All lines'], ['outer', 'Outer border'], ['rows', 'Between rows'], ['none', 'No lines']];

/** The table to put inside a cell from what the clipboard holds: its table with the cells' looks, or its tab-separated lines. */
export function nestedFromClipboard(blocks, grid) {
  const table = (blocks ?? []).find((b) => b.kind === 'table');
  const object = table
    ? { type: 'table', rows: table.rows, widths: table.widths, borders: table.borders }
    : { type: 'table', rows: (grid ?? []).map((cells) => ({ cells: cells.map((runs) => ({ runs })) })), widths: [], borders: 'all' };
  return object.rows.length ? normaliseObject(object) : null;
}

/** A cell's text as the dialog shows it, a table inside it as a mark. */
const cellText = (cell) => (cell.runs ?? []).map((run) => (run.object?.type === 'table' ? '[table]' : run.text === OBJECT ? '' : run.text)).join('');

/** The table changed as the dialog left it: cells whose text was not touched keep their looks and objects. */
export function changedTable(object, { rows, cols, borders, texts }) {
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    const cells = [];
    for (let c = 0; c < cols; c += 1) {
      const old = object.rows[r]?.cells[c];
      const typed = texts[`${r}.${c}`];
      if (old && (typed === undefined || typed === cellText(old))) cells.push(old.covered ? { runs: [{ text: '' }] } : structuredClone(old));
      else cells.push({ runs: [{ text: String(typed ?? '') }] });
    }
    out.push({ ...(object.rows[r]?.header ? { header: true } : {}), cells });
  }
  const sameWidth = cols === object.widths.length;
  return normaliseObject({ type: 'table', rows: out, widths: sameWidth ? object.widths : [], borders });
}

/**
 * The commands, given Paper's editor.
 * @param {{model: () => Object, editor: Object, edit: Function, done: Function, toast: Function}} app
 */
export function paperNestedTables(app) {
  /** The table inside a cell a double-click lands on, found by putting the caret just after it. */
  function clicked(holder) {
    const range = document.createRange();
    range.setStartAfter(holder);
    range.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    app.editor.readSelection();
    const at = app.editor.selection?.focus;
    if (!at || at.offset < 1) return null;
    const object = objectAt(app.model(), { ...at, offset: at.offset - 1 });
    return object?.type === 'table' ? object : null;
  }

  /** Edit › Paste Special › Paste as Nested Table: the copied table put inside the cell at the cursor. */
  function paste(blocks, grid) {
    const object = nestedFromClipboard(blocks, grid);
    if (!object) { app.toast('The clipboard holds no table'); return; }
    app.edit(() => insertObject(app.model(), app.editor.selection, object));
    app.done();
  }

  /** The dialog for a table inside a cell: its rows, columns, lines and the text of each cell. */
  async function change(object) {
    if (app.editor.readOnly) return;
    let rows = object.rows.length;
    let cols = object.widths.length;
    const texts = {};
    object.rows.forEach((row, r) => row.cells.forEach((cell, c) => { texts[`${r}.${c}`] = cellText(cell); }));
    const grid = () => `<table class="nested-edit">${Array.from({ length: rows }, (_, r) => `<tr>${Array.from({ length: cols }, (_, c) => {
      const covered = object.rows[r]?.cells[c]?.covered;
      return `<td><input type="text" data-cell="${r}.${c}" aria-label="Row ${r + 1}, column ${c + 1}" value="${escapeHtml(texts[`${r}.${c}`] ?? '')}"${covered ? ' disabled placeholder="merged"' : ''}></td>`;
    }).join('')}</tr>`).join('')}</table>`;
    const html = `<div class="panel-form">
      <div class="form-grid">
        <label for="nt-rows">Rows</label><input id="nt-rows" type="number" min="1" max="${NESTED_TABLES.rows}" value="${rows}" data-field="rows">
        <label for="nt-cols">Columns</label><input id="nt-cols" type="number" min="1" max="${NESTED_TABLES.cols}" value="${cols}" data-field="cols">
        <label for="nt-lines">Lines</label><select id="nt-lines" data-field="borders">${LINES.map(([v, l]) => `<option value="${v}"${object.borders === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
      </div>
      <p class="hint">Cells left as they were keep their formatting; a cell shown as [table] holds a table of its own.</p>
      <div class="nested-edit-grid">${grid()}</div>
    </div>`;
    const opened = showPanel('Table Inside the Cell', html, 'OK');
    const body = document.getElementById('panel-body');
    const keep = () => { for (const input of body.querySelectorAll('[data-cell]')) texts[input.dataset.cell] = input.value; };
    // More or fewer rows or columns redraw the cells, keeping what was typed.
    const resize = () => {
      keep();
      const f = readFields();
      rows = Math.max(1, Math.min(NESTED_TABLES.rows, Math.floor(f.rows) || 1));
      cols = Math.max(1, Math.min(NESTED_TABLES.cols, Math.floor(f.cols) || 1));
      body.querySelector('.nested-edit-grid').innerHTML = grid();
    };
    body.querySelector('#nt-rows').addEventListener('change', resize);
    body.querySelector('#nt-cols').addEventListener('change', resize);
    if (!await opened) return;
    keep();
    const f = readFields();
    rows = Math.max(1, Math.min(NESTED_TABLES.rows, Math.floor(f.rows) || 1));
    cols = Math.max(1, Math.min(NESTED_TABLES.cols, Math.floor(f.cols) || 1));
    const next = changedTable(object, { rows, cols, borders: f.borders, texts });
    if (!next) return;
    app.edit(() => {
      for (const key of Object.keys(object)) delete object[key];
      Object.assign(object, next);
      return app.editor.selection;
    });
    app.done();
  }

  return { clicked, paste, change };
}
