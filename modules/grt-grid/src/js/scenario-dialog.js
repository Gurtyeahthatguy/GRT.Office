/** Tools › Scenarios: making one from the selected cells, and choosing, changing or deleting those on a set of cells. */

import { showPanel, showChoice, readFields, escapeHtml } from './core/panel.js';
import { formatArea } from './printing.js';
import { overlap } from './scenarios.js';

function optionFields(s) {
  const check = (field, label, on) => `<label class="inline"><input type="checkbox" data-field="${field}"${on ? ' checked' : ''}> ${label}</label>`;
  return `
    <label>Comment<textarea data-field="comment" rows="2">${escapeHtml(s.comment ?? '')}</textarea></label>
    <label>Border colour<input type="color" data-field="color" value="${escapeHtml(s.color ?? '#c0c0c0')}"></label>
    ${check('border', 'Display border', s.border !== false)}
    ${check('copyBack', 'Copy back: what is typed in the cells goes into the scenario', s.copyBack !== false)}
    ${check('protect', 'Prevent changes once the sheet is protected', s.protect !== false)}`;
}

const options = (f) => ({ comment: String(f.comment ?? ''), color: f.color, border: Boolean(f.border), copyBack: Boolean(f.copyBack), protect: Boolean(f.protect) });

/** Tools › Scenarios…: a new scenario from the selection; on a scenario's cells, the others there to choose from as well. */
export async function scenarioDialog(sheet, toast) {
  const area = sheet.selection;
  const here = sheet.sheet.scenarios.filter((x) => overlap(x, { areas: [area] }));
  if (here.length) {
    const picked = await scenarioChoice(sheet, here[0].name, toast, true);
    if (picked !== 'new') return;
  }
  const count = sheet.sheet.scenarios.length + 1;
  const ok = await showPanel('Create Scenario', `
    <label>Name of scenario<input data-field="name" value="${escapeHtml(`${sheet.sheet.name}_Scenario_${count}`)}" maxlength="255"></label>
    ${optionFields({})}
    <p class="hint">The scenario keeps the values of ${escapeHtml(formatArea(area))} as they are now.</p>`, 'OK');
  if (!ok) return;
  const f = readFields();
  const why = sheet.addScenario({ name: f.name, ...options(f) });
  if (why) toast(why);
}

/** The scenarios on the same cells as one of them: show one, change its options, or delete it. */
export async function scenarioChoice(sheet, name, toast, offerNew = false) {
  const first = sheet.sheet.scenarios.find((x) => x.name === name);
  if (!first) return null;
  const group = sheet.sheet.scenarios.filter((x) => x === first || overlap(x, first));
  const shown = group.find((x) => x.active) ?? group[0];
  const choice = await showChoice('Scenarios', `
    <label>Scenario<select data-field="pick">${group.map((x) => `<option value="${escapeHtml(x.name)}"${x === shown ? ' selected' : ''}>${escapeHtml(x.name)}${x.comment ? `: ${escapeHtml(x.comment)}` : ''}</option>`).join('')}</select></label>`, [
    ...(offerNew ? [{ id: 'new', label: 'New…' }] : []),
    { id: 'delete', label: 'Delete' }, { id: 'edit', label: 'Properties…' }, { id: 'cancel', label: 'Cancel' }, { id: 'show', label: 'Show', primary: true },
  ]);
  if (!choice || choice === 'cancel') return null;
  if (choice === 'new') return 'new';
  const picked = String(readFields().pick ?? '');
  if (choice === 'show') sheet.showScenario(picked);
  else if (choice === 'delete') sheet.deleteScenario(picked);
  else if (choice === 'edit') {
    const s = sheet.sheet.scenarios.find((x) => x.name === picked);
    const ok = await showPanel('Edit Scenario', `<label>Name of scenario<input data-field="name" value="${escapeHtml(s.name)}" maxlength="255"></label>${optionFields(s)}`, 'OK');
    if (ok) {
      const f = readFields();
      if (!sheet.editScenario(picked, { name: f.name, ...options(f) })) toast('That name is taken, or empty');
    }
  }
  return choice;
}
