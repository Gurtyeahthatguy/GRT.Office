/** Tools › Scenarios: named sets of values for the same cells, one shown at a time, as in Calc. */

export const SCENARIO_LIMITS = { scenarios: 256, cells: 100_000, name: 255, comment: 2000 };

const isArea = (a) => a && [a.top, a.left, a.bottom, a.right].every((n) => Number.isInteger(n) && n >= 0) && a.bottom >= a.top && a.right >= a.left;
const inside = (areas, row, col) => areas.some((a) => row >= a.top && row <= a.bottom && col >= a.left && col <= a.right);

/** A sheet's scenarios made safe: each with its name, cells and options; only one of those sharing cells is shown. */
export function cleanScenarios(list) {
  const out = [];
  const names = new Set();
  let cells = 0;
  for (const s of Array.isArray(list) ? list.slice(0, SCENARIO_LIMITS.scenarios) : []) {
    const name = String(s?.name ?? '').trim().slice(0, SCENARIO_LIMITS.name);
    if (!name || names.has(name.toLowerCase())) continue;
    const areas = (Array.isArray(s.areas) ? s.areas : []).filter(isArea).slice(0, 64).map((a) => ({ top: a.top, left: a.left, bottom: a.bottom, right: a.right }));
    if (!areas.length) continue;
    names.add(name.toLowerCase());
    const values = {};
    for (const [at, cell] of Object.entries(s.cells ?? {})) {
      const [row, col] = at.split(',').map(Number);
      if (cells >= SCENARIO_LIMITS.cells || !inside(areas, row, col) || !cell) continue;
      if (typeof cell.f === 'string') values[at] = { f: cell.f };
      else if (['string', 'number', 'boolean'].includes(typeof cell.v)) values[at] = { v: cell.v };
      else continue;
      cells += 1;
    }
    out.push({
      name, areas, cells: values,
      comment: String(s.comment ?? '').slice(0, SCENARIO_LIMITS.comment),
      color: /^#[0-9a-f]{6}$/i.test(s.color ?? '') ? s.color.toLowerCase() : '#c0c0c0',
      border: s.border !== false,
      copyBack: s.copyBack !== false,
      protect: s.protect !== false,
      ...(s.active ? { active: true } : {}),
    });
  }
  return out;
}

/** Whether two scenarios cover some cell in common, and so take turns. */
export function overlap(a, b) {
  return a.areas.some((x) => b.areas.some((y) => x.top <= y.bottom && y.top <= x.bottom && x.left <= y.right && y.left <= x.right));
}

/** The inputs of a sheet's cells in some areas, as a scenario keeps them. */
export function inputsOf(sheet, areas) {
  const cells = {};
  for (const a of areas) {
    for (let row = a.top; row <= a.bottom; row += 1) {
      for (let col = a.left; col <= a.right; col += 1) {
        const cell = sheet.cell(row, col);
        if (typeof cell?.f === 'string') cells[`${row},${col}`] = { f: cell.f };
        else if (cell && ['string', 'number', 'boolean'].includes(typeof cell.v)) cells[`${row},${col}`] = { v: cell.v };
      }
    }
  }
  return cells;
}
