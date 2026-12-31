/** View › Master Notes and Master Handout: what every notes page and handout page carries, seen on its page as it prints. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';
import { HANDOUT_LAYOUTS, cleanPrintMaster } from './show-settings.js';
import { printablePages } from './printing.js';

/** The master a filled-in dialog gives. */
export function masterFromFields(f, handout = false) {
  return cleanPrintMaster({
    header: f.showHeader ? f.header : '',
    footer: f.showFooter ? f.footer : '',
    ...(f.showDate ? { date: f.dateKind === 'auto' ? 'auto' : 'fixed', dateText: f.dateKind === 'auto' ? '' : f.dateText } : {}),
    number: f.number === true,
    ...(handout ? { perPage: Number(f.perPage) } : {}),
  }, handout);
}

/** The first page of notes or handouts, drawn as it prints with the master given. */
export function masterPreview(model, images, master, handout) {
  const view = Object.create(model);
  view.slides = model.slides.slice(0, handout ? master.perPage : 1);
  if (handout) view.handout = master; else view.notesMaster = master;
  const layout = handout ? `handouts-${master.perPage}` : 'notes';
  const { pages } = printablePages(view, images, { layout, size: 'A4', orientation: 'portrait', frame: true });
  return pages[0] ?? null;
}

/** @param {{model: () => Object, images: () => Map, change: Function}} app */
export function printMasterTools(app) {
  async function edit(which) {
    const handout = which === 'handout';
    const model = app.model();
    const m = handout ? model.handout : model.notesMaster;
    const box = (name, label, on) => `<label class="inline"><input type="checkbox" data-field="${name}"${on ? ' checked' : ''}> ${label}</label>`;
    const answer = showPanel(handout ? 'Master Handout' : 'Master Notes', `<div class="panel-form master-page-view">
      <div class="master-preview" data-master-preview aria-hidden="true"></div>
      ${handout ? `<label>Slides per page<select data-field="perPage">${HANDOUT_LAYOUTS.map((n) => `<option value="${n}"${m.perPage === n ? ' selected' : ''}>${n}</option>`).join('')}</select></label>` : ''}
      ${box('showHeader', 'Header', Boolean(m.header))}<input data-field="header" maxlength="500" value="${escapeHtml(m.header ?? '')}" aria-label="Header text">
      ${box('showDate', 'Date and time', Boolean(m.date))}
      <label class="inline"><input type="radio" name="dateKind" data-field="dateKind" value="fixed"${m.date !== 'auto' ? ' checked' : ''}> Fixed</label><input data-field="dateText" maxlength="500" value="${escapeHtml(m.dateText ?? '')}" aria-label="Fixed date">
      <label class="inline"><input type="radio" name="dateKind" data-field="dateKind" value="auto"${m.date === 'auto' ? ' checked' : ''}> Variable, the day it is printed</label>
      ${box('showFooter', 'Footer', Boolean(m.footer))}<input data-field="footer" maxlength="500" value="${escapeHtml(m.footer ?? '')}" aria-label="Footer text">
      ${box('number', 'Page number', m.number === true)}
      </div>`, 'OK');
    const body = document.getElementById('panel-body');
    const holder = body?.querySelector('[data-master-preview]');
    const draw = () => {
      if (!holder) return;
      const page = masterPreview(model, app.images(), masterFromFields(readFields(), handout), handout);
      if (!page) { holder.replaceChildren(); return; }
      // The page in millimetres, shrunk into the dialog.
      const scale = 220 / (210 * (96 / 25.4));
      const frame = document.createElement('div');
      frame.className = 'master-page';
      Object.assign(frame.style, { transform: `scale(${scale})`, transformOrigin: '0 0' });
      frame.append(page);
      holder.replaceChildren(frame);
    };
    body?.addEventListener('input', draw);
    body?.addEventListener('change', draw);
    draw();
    if (!await answer) return;
    const next = masterFromFields(readFields(), handout);
    app.change(() => {
      const now = handout ? model.handout : model.notesMaster;
      if (JSON.stringify(next) === JSON.stringify(now)) return false;
      if (handout) model.handout = next; else model.notesMaster = next;
      return true;
    });
  }

  return { notes: () => edit('notes'), handout: () => edit('handout') };
}
