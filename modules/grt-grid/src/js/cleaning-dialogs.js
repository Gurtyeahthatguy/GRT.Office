/** The windows of Data › Data Cleaning: a column's facet, its clusters of near-equal values, and Split into Rows. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { columnName } from './references.js';
import { facet, clusters, CLUSTER_METHODS, CLEANING_LIMITS } from './cleaning.js';

const el = (id) => document.getElementById(id);
const option = (value, label, chosen) => `<option value="${escapeHtml(value)}"${String(value) === String(chosen) ? ' selected' : ''}>${escapeHtml(label)}</option>`;
// Spaces at the ends of a value are shown, as they are often all that tells two values apart.
const blankLabel = (text) => (text === '' ? '(empty)' : text.replace(/^\s+|\s+$/g, (spaces) => '\u2423'.repeat(spaces.length)));

/** The columns of a table to choose from, by their headings when it has them. */
function columnOptions(sheet, area, header, chosen) {
  const out = [];
  for (let c = area.left; c <= area.right; c += 1) {
    const name = header ? String(sheet.sheet.valueAt(area.top, c) ?? '') : '';
    out.push(option(c, name ? `${name} (${columnName(c)})` : `Column ${columnName(c)}`, chosen));
  }
  return out.join('');
}

/** The part of a window shared by the facet and the clusters: the column and whether the first row is headings. */
function chooser(sheet, area, header) {
  const col = Math.min(area.right, Math.max(area.left, sheet.active.col));
  return `<div class="row">
    <label>Column<select data-field="col">${columnOptions(sheet, area, header, col)}</select></label>
    <label class="inline"><input type="checkbox" data-field="header"${header ? ' checked' : ''}> First row is headings</label>
  </div>`;
}

/** Draws a list again when a choice above it changes. */
function redrawOn(fields, draw, sheet, area) {
  const body = el('panel-body');
  const onChange = (event) => {
    if (!fields.includes(event.target?.dataset?.field)) return;
    if (event.target.dataset.field === 'header') {
      // Headings change the names in the list of columns, which is drawn again keeping the choice.
      const { col, header } = readFields();
      body.querySelector('[data-field="col"]').innerHTML = columnOptions(sheet, area, header, col);
    }
    draw();
  };
  body.addEventListener('change', onChange);
  return () => body.removeEventListener('change', onChange);
}

/**
 * Data › Data Cleaning › Facet…: each value of a column once, with how many rows hold it.
 * Unticking values filters them out; changing one changes it in every row that holds it.
 */
export async function facetDialog(sheet, toast) {
  const { area, header } = sheet.cleaningArea();
  if (area.bottom <= area.top) { toast('No table here: choose a cell in a table first'); return; }
  let entries = [];
  const draw = () => {
    const f = readFields();
    entries = facet(sheet.sheet, area, Number(f.col), { header: f.header, styles: sheet.model.styles, order: f.order });
    const rule = sheet.sheet.filter && sheet.sheet.filter.area.left <= Number(f.col) && Number(f.col) <= sheet.sheet.filter.area.right
      ? sheet.sheet.filter.columns?.[String(Number(f.col) - sheet.sheet.filter.area.left)] : null;
    const kept = rule?.values ? new Set(rule.values) : null;
    const shown = entries.slice(0, CLEANING_LIMITS.shown);
    el('panel-body').querySelector('.facet-list').innerHTML = shown.map((entry, i) => `<div class="facet-row" role="listitem">
      <input type="checkbox" data-show="${i}" aria-label="Show ${escapeHtml(blankLabel(entry.text))}"${!kept || kept.has(entry.text) ? ' checked' : ''}>
      <input class="facet-value" data-value="${i}" value="${escapeHtml(entry.text)}" placeholder="(empty)" aria-label="Value">
      <span class="facet-count">${entry.count}</span></div>`).join('');
    el('panel-body').querySelector('.facet-summary').textContent = `${entries.length} value(s) in ${entries.reduce((n, e) => n + e.count, 0)} row(s)${entries.length > shown.length ? `, the ${shown.length} most common shown` : ''}`;
  };
  const answer = showPanel('Facet', `
    ${chooser(sheet, area, header)}
    <label>Order<select data-field="order">${option('count', 'Most common first', 'count')}${option('name', 'By name', 'count')}</select></label>
    <p class="hint facet-summary"></p>
    <div class="facet-list" role="list"></div>
    <p class="hint">Untick values to hide their rows with the AutoFilter. Change a value to change it in every row that holds it.</p>`, 'Apply');
  draw();
  const stop = redrawOn(['col', 'header', 'order'], draw, sheet, area);
  const confirmed = await answer;
  stop();
  if (!confirmed) return;
  const f = readFields();
  const col = Number(f.col);
  const body = el('panel-body');
  const shown = entries.slice(0, CLEANING_LIMITS.shown);
  const changes = shown.map((entry, i) => ({ from: entry.text, to: body.querySelector(`[data-value="${i}"]`).value }));
  // Values past those listed stay shown.
  const unticked = new Set(shown.filter((_, i) => !body.querySelector(`[data-show="${i}"]`).checked).map((entry) => entry.text));
  const changed = sheet.replaceValues(area, col, changes, { header: f.header });
  // A value changed is written as typed, so without spaces at its ends.
  const renamed = new Map(changes.filter((c) => c.from !== c.to).map((c) => [c.from, c.to.trim()]));
  const keep = [...new Set(entries.filter((entry) => !unticked.has(entry.text)).map((entry) => renamed.get(entry.text) ?? entry.text))];
  const every = unticked.size === 0;
  if (!every) {
    if (!sheet.sheet.filter || col < sheet.sheet.filter.area.left || col > sheet.sheet.filter.area.right) sheet.setFilter(area);
    sheet.setFilterColumn(col, { values: keep });
  } else if (sheet.sheet.filter?.columns?.[String(col - sheet.sheet.filter.area.left)]) sheet.setFilterColumn(col, null);
  toast(changed ? `${changed} cell(s) changed` : every ? 'Every value shown' : `${keep.length} value(s) shown`);
}

/**
 * Data › Data Cleaning › Cluster and Merge…: values that differ only in case, spaces, accents, word order
 * or a letter or two, gathered so each group can become one value.
 */
export async function clusterDialog(sheet, toast) {
  const { area, header } = sheet.cleaningArea();
  if (area.bottom <= area.top) { toast('No table here: choose a cell in a table first'); return; }
  let found = [];
  const draw = () => {
    const f = readFields();
    const entries = facet(sheet.sheet, area, Number(f.col), { header: f.header, styles: sheet.model.styles });
    found = clusters(entries, f.method, { radius: Number(f.radius) || 1 });
    const list = el('panel-body').querySelector('.cluster-list');
    list.innerHTML = found.length ? found.slice(0, CLEANING_LIMITS.shown).map((cluster, i) => `<div class="cluster-row" role="listitem">
      <input type="checkbox" data-merge="${i}" aria-label="Merge this group" checked>
      <span class="cluster-values">${cluster.values.map((v) => `<span>${escapeHtml(blankLabel(v.text))}</span> <span class="facet-count">${v.count}</span>`).join(' · ')}</span>
      <input class="cluster-keep" data-keep="${i}" value="${escapeHtml(cluster.keep)}" aria-label="Value to keep"></div>`).join('')
      : '<p class="hint">No values of this column look alike this way.</p>';
    el('panel-body').querySelector('[data-field="radius"]').closest('label').classList.toggle('hidden', f.method !== 'distance');
  };
  const answer = showPanel('Cluster and merge', `
    ${chooser(sheet, area, header)}
    <div class="row">
      <label>Values alike by<select data-field="method">${Object.entries(CLUSTER_METHODS).map(([value, label]) => option(value, label, 'fingerprint')).join('')}</select></label>
      <label class="hidden">Letters that differ<input type="number" data-field="radius" min="1" max="3" value="1"></label>
    </div>
    <div class="cluster-list" role="list"></div>
    <p class="hint">Each group ticked becomes the value beside it, in every row. Same words ignores case, spaces, accents, punctuation and word order; same letters ignores spaces between them too.</p>`, 'Merge');
  draw();
  const stop = redrawOn(['col', 'header', 'method', 'radius'], draw, sheet, area);
  const confirmed = await answer;
  stop();
  if (!confirmed) return;
  const f = readFields();
  const body = el('panel-body');
  const changes = [];
  found.slice(0, CLEANING_LIMITS.shown).forEach((cluster, i) => {
    if (!body.querySelector(`[data-merge="${i}"]`)?.checked) return;
    const keep = body.querySelector(`[data-keep="${i}"]`).value;
    for (const v of cluster.values) changes.push({ from: v.text, to: keep });
  });
  const changed = sheet.replaceValues(area, Number(f.col), changes, { header: f.header });
  toast(`${changed} cell(s) changed`);
}

/** Data › Data Cleaning › Split into Rows…: several values in a cell become as many rows. */
export async function splitRowsDialog(sheet, toast) {
  const { area, header } = sheet.cleaningArea();
  if (area.bottom <= area.top && !header) { toast('No table here: choose a cell in a table first'); return; }
  const confirmed = await showPanel('Split into rows', `
    ${chooser(sheet, area, header)}
    <label>Separator<input data-field="separator" value=";" size="4"></label>
    <p class="hint">A cell holding several values at the separator becomes that many rows, the rest of its row repeated in each.</p>`, 'Split');
  if (!confirmed) return;
  const f = readFields();
  if (!f.separator) { toast('No separator given'); return; }
  const added = sheet.splitIntoRows(Number(f.col), f.separator, { area, header: f.header });
  toast(added ? `${added} row(s) added` : 'No cell held more than one value');
}
