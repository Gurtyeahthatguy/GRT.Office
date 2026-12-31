/** What a protected sheet or a protected structure refuses, worked out from the document before and after a change. */

/** What each kind of change needs a protected sheet to allow; a kind not named here is refused on locked cells. */
const NEEDS = {
  format: 'formatCells', rows: 'formatRows', columns: 'formatColumns', insertRows: 'insertRows', insertColumns: 'insertColumns',
  deleteRows: 'deleteRows', deleteColumns: 'deleteColumns', sort: 'sort', filter: 'autoFilter', pivot: 'pivotTables', link: 'insertLinks',
};

const lookOf = (cell, styles) => (cell?.s ? styles?.[cell.s] ?? {} : {});
const locked = (cell, styles) => !lookOf(cell, styles).unlocked;
const guard = (cell, styles) => `${locked(cell, styles)}|${Boolean(lookOf(cell, styles).hideFormula)}`;

/** What a person put in a cell: a result worked out again or a spilled value is not theirs. */
function input(cell) {
  if (!cell) return '';
  const { v, sp, s, ...rest } = cell;
  return JSON.stringify(cell.f ? rest : { ...rest, v });
}

const sheetList = (sheets) => JSON.stringify(sheets.map((s) => [s.id, s.name, Boolean(s.hidden), s.tab ?? null]));

/**
 * Why a change breaks a protection, or null when it does not.
 * @param {ReturnType<import('./model.js').GridModel['snapshot']>} before
 * @param {ReturnType<import('./model.js').GridModel['snapshot']>} after
 * @param {?string} kind what the change was, so a sheet that allows it lets it through
 * @returns {?'structure'|'sheet'|'cells'}
 */
export function breach(before, after, kind = null) {
  // A named style changed changes every cell that has it, though no cell says so.
  const restyle = JSON.stringify(before.styles) !== JSON.stringify(after.styles);
  if (before.structure && sheetList(before.sheets) !== sheetList(after.sheets)) return 'structure';
  for (const old of before.sheets) {
    if (!old.protection) continue;
    const now = after.sheets.find((s) => s.id === old.id);
    if (!now) return 'sheet';
    if (JSON.stringify(now.protection ?? null) !== JSON.stringify(old.protection)) return 'sheet';
    const allow = old.protection.allow ?? {};
    const allowed = Boolean(kind && NEEDS[kind] && allow[NEEDS[kind]]);
    const moves = allowed && /^(insert|delete)(Rows|Columns)$|^sort$/.test(kind);
    for (const at of new Set([...Object.keys(old.cells), ...Object.keys(now.cells)])) {
      const a = old.cells[at];
      const b = now.cells[at];
      const restyled = restyle && JSON.stringify(lookOf(a, before.styles)) !== JSON.stringify(lookOf(b, after.styles));
      if (input(a) === input(b) && a?.s === b?.s && !restyled) continue;
      if (moves) continue;
      if (guard(a, before.styles) !== guard(b, after.styles)) return 'cells';
      if (!locked(a, before.styles)) continue;
      if (allowed && kind === 'format' && input(a) === input(b)) continue;
      if (allowed && kind === 'link' && JSON.stringify({ ...a, l: null }) === JSON.stringify({ ...b, l: null })) continue;
      return 'cells';
    }
    const same = (field) => JSON.stringify(old[field] ?? null) === JSON.stringify(now[field] ?? null);
    if (!same('rows') && !(allowed && ['rows', 'insertRows', 'deleteRows', 'sort'].includes(kind))) return 'cells';
    if (!same('cols') && !(allowed && ['columns', 'insertColumns', 'deleteColumns'].includes(kind))) return 'cells';
    if (!same('merges') && !moves) return 'cells';
    if (!same('filter') && !(allowed && (kind === 'filter' || moves))) return 'cells';
    for (const field of ['conditions', 'validations', 'frozen', 'sparklines', 'scenarios']) if (!same(field) && !moves) return 'cells';
    if (!same('pivots') && !(allowed && kind === 'pivot')) return 'cells';
    const objects = (state) => JSON.stringify([...(state.drawings ?? []), ...(state.charts ?? [])].filter((o) => o.sheet === old.id));
    if (objects(before) !== objects(after)) return 'cells';
  }
  return null;
}

/** What to tell someone whose change a protection refused. */
export const REFUSALS = {
  structure: { title: 'Protected', message: 'The spreadsheet\'s structure is protected: sheets cannot be added, removed, moved, renamed or hidden. Tools › Protect Spreadsheet Structure takes the protection off.' },
  sheet: { title: 'Protected', message: 'This sheet is protected. Tools › Protect Sheet takes the protection off.' },
  cells: { title: 'Protected', message: 'Protected cells cannot be changed. Tools › Protect Sheet takes the protection off.' },
  readOnly: { title: 'Read-only', message: 'The document is open read-only. Edit › Edit Mode lets it change.' },
};
