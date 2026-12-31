/** Tools › Accessibility Check and Automatic Accessibility Checking: the problems in the sidebar, each with Go to and, where it can be, Fix. */

import { accessibilityIssues } from './core/editor/accessibility.js';
import { targetAttrs, targetOf } from './navigator.js';

/**
 * @param {{model: () => object, esc: Function, goTo: Function, fix: Function, showDeck: Function, deckOn: Function, refreshDeck: Function, settings: () => object, saveSettings: Function, toast: Function, statusChanged: Function}} app
 */
export function accessibilityTools(app) {
  let issues = [];
  let checked = false;

  function run() {
    issues = accessibilityIssues(app.model());
    checked = true;
    return issues;
  }

  /** The deck: the problems by kind, errors first within each, each one a button to it. */
  function html() {
    run();
    if (!issues.length) return '<p class="empty">No accessibility issues found.</p>';
    const groups = new Map();
    issues.forEach((issue, i) => { if (!groups.has(issue.group)) groups.set(issue.group, []); groups.get(issue.group).push([issue, i]); });
    const errors = issues.filter((x) => x.kind === 'error').length;
    return `<p class="a11y-sum">${errors} errors, ${issues.length - errors} warnings</p>${[...groups].map(([group, list]) => `<details class="nav-group" open><summary>${app.esc(group)} <span class="nav-count">${list.length}</span></summary><ul class="a11y-list">${list
      .sort(([a], [b]) => (a.kind === b.kind ? 0 : a.kind === 'error' ? -1 : 1))
      .map(([issue, i]) => `<li class="a11y-${issue.kind}"><span class="a11y-text">${app.esc(issue.text)}</span><span class="a11y-actions"><button type="button" ${targetAttrs(issue.at, app.esc)}>Go to</button>${issue.fix ? `<button type="button" data-a11y-fix="${i}">Fix…</button>` : ''}</span></li>`).join('')}</ul></details>`).join('')}`;
  }

  async function click(event) {
    const fix = event.target.closest('[data-a11y-fix]');
    if (fix) {
      const issue = issues[Number(fix.dataset.a11yFix)];
      if (issue) { await app.fix(issue); app.refreshDeck(); app.statusChanged(); }
      return;
    }
    const go = event.target.closest('[data-nav-block], [data-nav-drawing]');
    if (go) app.goTo(targetOf(go));
  }

  /** Tools › Accessibility Check: the deck opened, the check run afresh. */
  function check() {
    if (app.deckOn('accessibility')) app.refreshDeck();
    else app.showDeck('accessibility');
    app.statusChanged();
  }

  /** Tools › Automatic Accessibility Checking: the count on the status bar kept up to date as the document changes. */
  function toggleAuto() {
    app.settings().accessibilityAuto = !app.settings().accessibilityAuto;
    app.saveSettings();
    if (app.settings().accessibilityAuto) run();
    app.statusChanged();
    app.toast(app.settings().accessibilityAuto ? 'The status bar counts accessibility issues as you write' : 'Automatic accessibility checking is off');
  }

  /** The status bar's word on it: empty unless checking automatically. */
  function status() {
    if (!app.settings().accessibilityAuto) return '';
    if (!checked) run();
    return issues.length ? `Accessibility: ${issues.length} issue${issues.length === 1 ? '' : 's'}` : 'Accessible';
  }

  return { html, click, check, toggleAuto, autoOn: () => !!app.settings().accessibilityAuto, status, changed: () => { if (app.settings().accessibilityAuto) run(); }, issues: () => issues };
}
