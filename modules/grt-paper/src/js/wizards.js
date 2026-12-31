/** File › Wizards and Insert › Envelope: a letter, a fax, an agenda or an envelope laid out from a few answers, as Writer makes them. */

import { showPanel, readFields, escapeHtml } from './core/panel.js';

const LIMIT = 2000;
const clean = (value) => String(value ?? '').replace(/\r/g, '').slice(0, LIMIT).trim();
const lines = (value) => clean(value).split('\n').map((l) => l.trim()).filter(Boolean);
const p = (text, extra = {}) => ({ kind: 'paragraph', align: 'left', ...extra, runs: [{ text, ...(extra.bold ? { bold: true } : {}) }] });
const heading = (text, level = 1) => ({ kind: 'heading', level, align: 'left', runs: [{ text }] });
// A run of lines kept together as one paragraph, each line broken by hand.
const block = (list, extra = {}) => p(list.join('\n'), extra);
const cell = (text, bold = false) => ({ runs: [{ text, ...(bold ? { bold: true } : {}) }] });

/** The three kinds of letter Writer offers, which differ in what they ask and how they open and close. */
export const LETTER_KINDS = {
  business: { label: 'Business letter', salutation: 'Dear Sir or Madam,', close: 'Yours faithfully,', subject: true },
  formal: { label: 'Formal personal letter', salutation: 'Dear', close: 'Yours sincerely,', subject: true },
  personal: { label: 'Personal letter', salutation: 'Dear', close: 'Best wishes,', subject: false },
};

/** A letter: the sender's address, the recipient's, the date and subject, and room to write between salutation and close. */
export function letterDocument(f) {
  const kind = LETTER_KINDS[f.kind] ?? LETTER_KINDS.business;
  const blocks = [];
  const sender = lines(f.sender);
  if (sender.length) blocks.push(block(sender, { align: 'right' }), p(''));
  const recipient = lines(f.recipient);
  if (recipient.length) blocks.push(block(recipient), p(''));
  if (clean(f.place) || clean(f.date)) blocks.push(p([clean(f.place), clean(f.date)].filter(Boolean).join(', '), { align: 'right' }), p(''));
  if (kind.subject && clean(f.subject)) blocks.push(p(clean(f.subject), { bold: true }), p(''));
  blocks.push(p(clean(f.salutation) || kind.salutation), p(''), p(clean(f.body) || 'Write the letter here.'), p(''), p(clean(f.close) || kind.close), p(''));
  const name = lines(f.signature);
  if (name.length) blocks.push(block(name));
  const footer = clean(f.footer);
  return {
    blocks,
    ...(footer ? { page: { running: { footer: { default: { text: footer, align: 'center' } } } } } : {}),
  };
}

/** A fax cover: who it goes to and from, the numbers and the pages, then the message. */
export function faxDocument(f) {
  const rows = [
    ['To', clean(f.to)], ['Fax', clean(f.toFax)], ['From', clean(f.from)], ['Fax', clean(f.fromFax)],
    ['Phone', clean(f.phone)], ['Subject', clean(f.subject)], ['Pages, this one included', clean(f.pages)], ['Date', clean(f.date)],
  ].filter(([, v]) => v);
  return {
    blocks: [
      heading('Fax'),
      ...(rows.length ? [{ kind: 'table', align: 'left', borders: 'all', widths: [1, 2], rows: rows.map(([k, v]) => ({ cells: [cell(k, true), cell(v)] })) }] : []),
      p(''),
      p(clean(f.greeting) || 'Hello,'),
      p(clean(f.body) || 'Write the message here.'),
      p(''),
      p(clean(f.close) || 'Regards,'),
      ...(clean(f.from) ? [p(clean(f.from))] : []),
    ],
  };
}

/** One agenda item per line, as "topic; who; minutes", the last two left out at will. */
export function agendaItems(text) {
  return lines(text).slice(0, 200).map((line) => {
    const [topic = '', who = '', minutes = ''] = line.split(';').map((s) => s.trim());
    const m = Number.parseInt(minutes, 10);
    return { topic, who, minutes: Number.isFinite(m) && m > 0 ? Math.min(m, 24 * 60) : null };
  }).filter((item) => item.topic);
}

/** An agenda: the meeting's title, when and where, who comes, and the topics in a table with their time. */
export function agendaDocument(f) {
  const items = agendaItems(f.items);
  const when = [clean(f.date), clean(f.time)].filter(Boolean).join(', ');
  const facts = [['When', when], ['Where', clean(f.place)], ['Called by', clean(f.calledBy)]].filter(([, v]) => v);
  const people = lines(f.attendees);
  const total = items.reduce((sum, i) => sum + (i.minutes ?? 0), 0);
  const blocks = [heading(clean(f.title) || 'Agenda')];
  for (const [k, v] of facts) blocks.push({ kind: 'paragraph', align: 'left', runs: [{ text: `${k}: `, bold: true }, { text: v }] });
  if (people.length) blocks.push(heading('Attendees', 2), { kind: 'list', listType: 'bullet', align: 'left', items: people.map((name) => ({ level: 0, runs: [{ text: name }] })) });
  blocks.push(heading('Topics', 2));
  if (items.length) {
    blocks.push({
      kind: 'table', align: 'left', borders: 'all', widths: [3, 2, 1],
      rows: [
        { header: true, cells: [cell('Topic', true), cell('Who', true), cell('Minutes', true)] },
        ...items.map((i) => ({ cells: [cell(i.topic), cell(i.who), cell(i.minutes ? String(i.minutes) : '')] })),
        ...(total ? [{ cells: [cell('Total', true), cell(''), cell(String(total), true)] }] : []),
      ],
    });
  } else blocks.push(p('List the topics here.'));
  blocks.push(heading('Notes', 2), p(''));
  return { blocks };
}

const field = (label, name, value = '', attrs = '') => `<label class="field"><span>${label}</span><input type="text" data-field="${name}" maxlength="${LIMIT}" value="${escapeHtml(value)}" ${attrs}></label>`;
const area = (label, name, rows = 3, hint = '') => `<label class="field"><span>${label}</span><textarea data-field="${name}" rows="${rows}" maxlength="${LIMIT}"${hint ? ` placeholder="${escapeHtml(hint)}"` : ''}></textarea></label>`;
const today = () => new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/** Asks for a letter's parts; the answers become a new document. */
export async function letterWizard() {
  const kinds = Object.entries(LETTER_KINDS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
  const ok = await showPanel('Letter Wizard', `<div class="panel-form">
    <label class="field"><span>Kind</span><select data-field="kind">${kinds}</select></label>
    ${area('Your name and address', 'sender', 3)}${area('To', 'recipient', 3)}
    ${field('Place', 'place')}${field('Date', 'date', today())}${field('Subject', 'subject')}
    ${field('Salutation', 'salutation', '', 'placeholder="Dear Sir or Madam,"')}${area('Text', 'body', 4)}
    ${field('Complimentary close', 'close', '', 'placeholder="Yours faithfully,"')}${area('Signed', 'signature', 2)}${field('Footer', 'footer')}
    <p class="hint">The letter opens as a new document, to finish and save as any other.</p></div>`, 'Create');
  return ok ? letterDocument(readFields()) : null;
}

export async function faxWizard() {
  const ok = await showPanel('Fax Wizard', `<div class="panel-form">
    ${field('To', 'to')}${field('Their fax number', 'toFax')}${field('From', 'from')}${field('Your fax number', 'fromFax')}${field('Your phone', 'phone')}
    ${field('Subject', 'subject')}${field('Pages, this one included', 'pages')}${field('Date', 'date', today())}
    ${field('Greeting', 'greeting', '', 'placeholder="Hello,"')}${area('Message', 'body', 4)}${field('Close', 'close', '', 'placeholder="Regards,"')}
    <p class="hint">GRT does not send faxes: the cover page opens as a new document to print.</p></div>`, 'Create');
  return ok ? faxDocument(readFields()) : null;
}

export async function agendaWizard() {
  const ok = await showPanel('Agenda Wizard', `<div class="panel-form">
    ${field('Title', 'title', 'Agenda')}${field('Date', 'date', today())}${field('Time', 'time')}${field('Where', 'place')}${field('Called by', 'calledBy')}
    ${area('Attendees, one a line', 'attendees', 3)}${area('Topics, one a line', 'items', 5, 'Budget; Anna; 15')}
    <p class="hint">Write each topic as topic; who; minutes. The total time is added up.</p></div>`, 'Create');
  return ok ? agendaDocument(readFields()) : null;
}

/** The envelope sizes Writer offers first, in millimetres, the long side across. */
export const ENVELOPES = {
  DL: { w: 220, h: 110, label: 'DL (110 × 220 mm)' },
  C6: { w: 162, h: 114, label: 'C6 (114 × 162 mm)' },
  C5: { w: 229, h: 162, label: 'C5 (162 × 229 mm)' },
  C4: { w: 324, h: 229, label: 'C4 (229 × 324 mm)' },
  '#10': { w: 241, h: 105, label: 'US #10 (105 × 241 mm)' },
};
const PT_PER_MM = 72 / 25.4;

/** An envelope: a page of its size, the sender small at the top left, the addressee from the middle across and down. */
export function envelopeDocument(f) {
  const size = ENVELOPES[f.size] ?? ENVELOPES.DL;
  const margin = 12;
  const sender = lines(f.sender);
  const addressee = lines(f.addressee);
  const indent = Math.round((size.w * 0.45 - margin) * PT_PER_MM);
  const drop = Math.round((size.h * 0.42 - margin) * PT_PER_MM) - (sender.length ? sender.length * 12 : 0);
  return {
    page: { size: 'custom', width: size.h, height: size.w, orientation: 'landscape', margins: { top: margin, right: margin, bottom: margin, left: margin } },
    blocks: [
      ...(sender.length ? [{ kind: 'paragraph', align: 'left', para: { spaceAfter: 0 }, runs: [{ text: sender.join('\n'), size: 9 }] }] : []),
      { kind: 'paragraph', align: 'left', para: { indent: Math.min(indent, 400), spaceBefore: Math.max(0, Math.min(drop, 200)) }, runs: [{ text: addressee.join('\n') || 'Addressee' }] },
    ],
  };
}

export async function envelopeWizard() {
  const sizes = Object.entries(ENVELOPES).map(([k, v]) => `<option value="${escapeHtml(k)}">${v.label}</option>`).join('');
  const ok = await showPanel('Envelope', `<div class="panel-form">
    ${area('Addressee', 'addressee', 4)}${area('Sender', 'sender', 3)}
    <label class="field"><span>Size</span><select data-field="size">${sizes}</select></label>
    <p class="hint">The envelope opens as a new document of its size, to print on its own.</p></div>`, 'New Document');
  return ok ? envelopeDocument(readFields()) : null;
}
