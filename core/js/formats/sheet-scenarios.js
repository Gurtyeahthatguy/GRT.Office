/** Tools › Scenarios in XLSX, as Excel keeps them: input cells and their values in the worksheet's scenarios element. */

import { kids, kid, tag } from '../xml.js';
import { parseCell, columnLetters } from './formulas.js';

/** A worksheet's scenarios; Excel keeps values only, so the cells they cover are the input cells, each its own area. */
export function readXlsxScenarios(root) {
  const holder = kid(root, root.namespaceURI, 'scenarios');
  if (!holder) return [];
  const shown = Number(holder.getAttribute('show') ?? holder.getAttribute('current') ?? -1);
  return kids(holder, root.namespaceURI, 'scenario').map((scenario, i) => {
    const cells = {};
    const areas = [];
    for (const input of kids(scenario, root.namespaceURI, 'inputCells')) {
      const at = parseCell(input.getAttribute('r') ?? '');
      if (!at) continue;
      const raw = input.getAttribute('val') ?? '';
      cells[`${at.row},${at.col}`] = { v: raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : raw };
      areas.push({ top: at.row, left: at.col, bottom: at.row, right: at.col });
    }
    return {
      name: scenario.getAttribute('name') ?? `Scenario ${i + 1}`, comment: scenario.getAttribute('comment') ?? '', areas, cells,
      protect: scenario.getAttribute('locked') === '1' || scenario.getAttribute('locked') === 'true', active: i === shown,
    };
  });
}

/** A sheet's scenarios as Excel writes them, or null; a formula in a scenario goes as the value it had. */
export function xlsxScenariosXml(scenarios, losses) {
  if (!scenarios?.length) return null;
  const shown = scenarios.findIndex((s) => s.active);
  if (scenarios.some((s) => Object.values(s.cells).some((c) => c.f !== undefined))) losses?.add('Formulas in scenarios, kept as their values');
  return tag('scenarios', { current: shown >= 0 ? String(shown) : null, show: shown >= 0 ? String(shown) : null }, scenarios.map((s) => {
    const inputs = [];
    for (const a of s.areas) {
      for (let row = a.top; row <= a.bottom; row += 1) {
        for (let col = a.left; col <= a.right; col += 1) {
          const cell = s.cells[`${row},${col}`];
          inputs.push(tag('inputCells', { r: `${columnLetters(col)}${row + 1}`, val: cell ? String(cell.v ?? '') : '' }));
        }
      }
    }
    return tag('scenario', { name: s.name, locked: s.protect ? '1' : null, count: String(inputs.length), comment: s.comment || null }, inputs);
  }));
}
