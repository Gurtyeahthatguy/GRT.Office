// @vitest-environment jsdom
/** Undo, one occurrence changed on its own, dates added to a rule, and a calendar two tabs write to. */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse, serialise } from '../src/js/ical.js';
import { createModel, addCalendar, occurrencesBetween, excludeOccurrence, changeOccurrence, updateEntry, removeEntry, keyOf } from '../src/js/model.js';
import { calendarHistory } from '../src/js/history.js';

process.env.TZ = 'Europe/Rome';
const html = readFileSync(resolve(process.cwd(), 'src/index.html'), 'utf8');
const wait = (ms = 0) => new Promise((done) => setTimeout(done, ms));
const bytes = (text) => new TextEncoder().encode(text);
const file = (...lines) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'X-WR-CALNAME:Home', ...lines, 'END:VCALENDAR', ''].join('\r\n');
const event = (...lines) => ['BEGIN:VEVENT', ...lines, 'END:VEVENT'];
const now = new Date();
const month = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
const iso = (day) => `${month.slice(0, 4)}-${month.slice(4)}-${String(day).padStart(2, '0')}`;
const at = (day, hour = 10) => `${month}${String(day).padStart(2, '0')}T${String(hour).padStart(2, '0')}0000`;
const HOME = '/c/Home.ics';

let disk;
let known;
let heard = [];
let boots = [];
// What each start of the program listens to, taken away before the next one.
for (const target of [window, document]) {
  const add = target.addEventListener.bind(target);
  target.addEventListener = (type, run, options) => { boots.push([target, type, run, options]); add(type, run, options); };
}

async function boot() {
  vi.resetModules();
  for (const [target, type, run, options] of boots) target.removeEventListener(type, run, options);
  boots = [];
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  known = new Map();
  heard = [];
  const invoke = async (command, args, options) => {
    if (command === 'runtime_info') return { ephemeral: false, version: 't', initialFile: null, defaultDirectory: '/c' };
    if (command === 'read_settings') return {};
    if (command === 'tab_list') return { tabs: [{ label: 'one', title: '' }, { label: 'two', title: '' }], active: 'one', me: 'one' };
    if (command === 'list_calendars') return { directory: '/c', calendars: [...disk.keys()].map((path) => ({ name: 'Home', path })) };
    if (command === 'read_file') {
      if (!disk.has(args.path)) throw new Error('no file');
      known.set(args.path, disk.get(args.path));
      return disk.get(args.path);
    }
    if (command === 'write_file_atomic') {
      const path = decodeURIComponent(options.headers['x-grt-path']);
      if (known.has(path) && disk.get(path) !== known.get(path)) throw new Error('grt:changed-on-disk');
      disk.set(path, args);
      known.set(path, args);
    }
    return null;
  };
  window.__TAURI__ = { core: { invoke }, event: { listen: async (name, run) => { heard.push([name, run]); return () => {}; } } };
  const program = await import('../src/js/main.js');
  await wait(40);
  return program;
}

const $ = (selector) => document.querySelector(selector);
const field = (name) => $(`#panel-body [data-field=${name}]`);
const held = () => new TextDecoder().decode(disk.get(HOME));
const key = async (letter, more = {}) => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: letter, ctrlKey: true, bubbles: true, ...more })); await wait(20); };
const fill = async (values) => { for (const [name, value] of Object.entries(values)) field(name).value = value; $('#panel-confirm').click(); await wait(20); };
const rename = async (uid, summary) => { $(`.chip[data-uid="${uid}"]`).click(); await wait(2); await fill({ summary }); };
const comeBack = async () => { await wait(510); window.dispatchEvent(new Event('focus')); await wait(20); };
const modelOf = (...lines) => { const model = createModel(); addCalendar(model, { name: 'x', ...parse(file(...lines)) }); return model; };
const january = (model) => occurrencesBetween(model, '2026-01-01', '2026-01-31').map((row) => `${row.date.slice(8)} ${row.time} ${row.entry.summary}`);

beforeEach(() => { disk = new Map(); });

describe('Undo', () => {
  it('takes back what was added, changed and deleted, and does it again', async () => {
    disk.set(HOME, bytes(file(...event('UID:a', 'SUMMARY:First', `DTSTART:${at(10)}`))));
    const { model } = await boot();
    await rename('a', 'Second');
    expect(held()).toContain('SUMMARY:Second');
    $('.chip[data-uid=a]').click();
    await wait(2);
    $('#panel-delete').click();
    await wait(20);
    expect($('#toast').textContent).toContain('Ctrl+Z');
    expect(model.calendars[0].entries).toHaveLength(0);
    await key('z');
    expect(held()).toContain('SUMMARY:Second');
    await key('z');
    expect(held()).toContain('SUMMARY:First');
    await key('Z', { shiftKey: true });
    await key('y');
    expect(held()).not.toContain('UID:a');
    await key('y');
    expect($('#toast').textContent).toBe('Nothing to redo');
  });

  it('puts a task back as not done', async () => {
    disk.set(HOME, bytes(file('BEGIN:VTODO', 'UID:t', 'SUMMARY:Pay', 'STATUS:IN-PROCESS', 'END:VTODO')));
    await boot();
    $('[data-action=toggle-task]').click();
    await wait(20);
    expect(held()).toContain('STATUS:COMPLETED');
    await key('z');
    expect(held()).toContain('STATUS:IN-PROCESS');
  });

  it('gives an entry back the name it had, and what changed inside its lists', () => {
    const model = modelOf(...event('UID:s', 'SUMMARY:s', 'DTSTART:20260105T100000', 'RRULE:FREQ=DAILY;COUNT=4'), ...event('UID:s', 'SUMMARY:moved', 'RECURRENCE-ID:20260106T100000', 'DTSTART:20260106T150000'));
    const steps = calendarHistory(model);
    const before = serialise(model.calendars[0]);
    const other = keyOf(model.calendars[0].entries[1]);
    steps.do(() => excludeOccurrence(model, 's', '2026-01-07'));
    steps.do(() => removeEntry(model, other));
    model.calendars[0].dirty = false;
    steps.undo();
    steps.undo();
    expect(serialise(model.calendars[0])).toBe(before);
    expect(keyOf(model.calendars[0].entries[1])).toBe(other);
    expect(model.calendars[0].dirty).toBe(true);
  });
});

describe('One occurrence changed on its own', () => {
  it('leaves the series as it was and says which one it stands for', async () => {
    disk.set(HOME, bytes(file(...event('UID:s', 'SUMMARY:Gym', `DTSTART:${at(5)}`, `DTEND:${at(5, 11)}`, 'RRULE:FREQ=DAILY;COUNT=3', `RDATE:${at(20)}`))));
    await boot();
    $(`.chip[data-uid=s][data-date="${iso(6)}"]`).click();
    await wait(2);
    field('summary').value = 'Gym, late';
    $('#panel-alone').click();
    await wait(10);
    expect(field('startDate').value).toBe(iso(6));
    expect(field('summary').value).toBe('Gym, late');
    expect(field('rrule')).toBe(null);
    await fill({ startTime: '18:00' });
    const [series, one] = held().split('BEGIN:VEVENT').slice(1);
    expect(series).toContain('SUMMARY:Gym\r');
    expect(series).toContain('RRULE:FREQ=DAILY;COUNT=3');
    expect(one).toContain(`RECURRENCE-ID:${at(6)}`);
    expect(one).toContain(`DTSTART:${at(6, 18)}`);
    expect(one).toContain(`DTEND:${at(6, 19)}`);
    expect(one).not.toMatch(/RRULE|RDATE/);
    expect(document.querySelectorAll(`.chip[data-date="${iso(6)}"]`)).toHaveLength(1);
    await key('z');
    expect(held().match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it('is named in the zone of its series', () => {
    const model = modelOf(...event('UID:n', 'SUMMARY:Call', 'DTSTART;TZID=America/New_York:20260105T200000', 'RRULE:FREQ=DAILY;COUNT=3'));
    expect(january(model)).toEqual(['06 02:00 Call', '07 02:00 Call', '08 02:00 Call']);
    changeOccurrence(model, 'n', '2026-01-07', { summary: 'Moved' });
    const text = serialise(model.calendars[0]);
    expect(text).toContain('RECURRENCE-ID;TZID=America/New_York:20260106T200000');
    const again = createModel();
    addCalendar(again, { name: 'x', ...parse(text) });
    for (const each of [model, again]) expect(january(each)).toEqual(['06 02:00 Call', '07 02:00 Moved', '08 02:00 Call']);
  });

  it('keeps the days of an all-day series', () => {
    const model = modelOf(...event('UID:d', 'SUMMARY:Fair', 'DTSTART;VALUE=DATE:20260105', 'DTEND;VALUE=DATE:20260107', 'RRULE:FREQ=WEEKLY;COUNT=2'));
    const one = changeOccurrence(model, 'd', '2026-01-12', { summary: 'Fair 2' });
    expect([one.start.date, one.end.date]).toEqual(['2026-01-12', '2026-01-14']);
    expect(serialise(model.calendars[0])).toContain('RECURRENCE-ID;VALUE=DATE:20260112');
  });
});

describe('Dates added to an event', () => {
  const rows = (...lines) => january(modelOf(...event('UID:a', 'SUMMARY:x', ...lines)));
  it('are shown with those of the rule, each once', () => {
    expect(rows('DTSTART:20260105T180000', 'RDATE:20260107T180000')).toEqual(['05 18:00 x', '07 18:00 x']);
    expect(rows('DTSTART:20260105T180000', 'RRULE:FREQ=DAILY;COUNT=2', 'RDATE:20260106T180000,20260109T200000')).toEqual(['05 18:00 x', '06 18:00 x', '09 20:00 x']);
    expect(rows('DTSTART;VALUE=DATE:20260105', 'RDATE;VALUE=DATE:20260107')).toEqual(['05 null x', '07 null x']);
    expect(rows('DTSTART;TZID=America/New_York:20260105T100000', 'RDATE;TZID=America/New_York:20260107T100000')).toEqual(['05 16:00 x', '07 16:00 x']);
    expect(rows('DTSTART:20260105T180000', 'RDATE;VALUE=PERIOD:20260107T180000/PT1H')).toEqual(['05 18:00 x']);
  });

  it('are left out one at a time, with their own hour in the file', () => {
    const model = modelOf(...event('UID:a', 'SUMMARY:x', 'DTSTART:20260105T180000', 'RDATE:20260107T200000,20260108T180000'));
    excludeOccurrence(model, 'a', '2026-01-07');
    expect(january(model)).toEqual(['05 18:00 x', '08 18:00 x']);
    const text = serialise(model.calendars[0]);
    expect(text).toContain('RDATE:20260107T200000,20260108T180000');
    expect(text).toContain('EXDATE:20260107T200000');
    updateEntry(model, 'a', { summary: 'y' });
    expect(january(model)).toEqual(['05 18:00 y', '08 18:00 y']);
  });

  it('are limited in number', () => {
    const many = Array.from({ length: 5000 }, (_, i) => `2026${String(1 + (i % 12)).padStart(2, '0')}01T${String(i % 24).padStart(2, '0')}0000`).join(',');
    expect(parse(file(...event('UID:a', 'DTSTART:20260105T180000', `RDATE:${many}`))).entries[0].rdate).toHaveLength(1000);
  });
});

describe('A calendar another tab writes to', () => {
  const a = event('UID:a', 'SUMMARY:A', `DTSTART:${at(10)}`);
  const b = event('UID:b', 'SUMMARY:B', `DTSTART:${at(11)}`);
  const c = event('UID:c', 'SUMMARY:C', `DTSTART:${at(12)}`);

  it('is read again when the window comes back', async () => {
    disk.set(HOME, bytes(file(...a)));
    const { model } = await boot();
    disk.set(HOME, bytes(file(...a, ...b)));
    await comeBack();
    expect($('.chip[data-uid=b]')).toBeTruthy();
    expect(model.calendars[0].dirty).toBe(false);
  });

  it('is read again when its tab comes to the front', async () => {
    disk.set(HOME, bytes(file(...a)));
    await boot();
    const tell = async (active) => { for (const [name, run] of heard) if (name === 'grt://tabs') run({ payload: { tabs: [{ label: 'one', title: '' }, { label: 'two', title: '' }], active } }); await wait(20); };
    await tell('two');
    disk.set(HOME, bytes(file(...a, ...b)));
    await wait(510);
    expect($('.chip[data-uid=b]')).toBe(null);
    await tell('one');
    expect($('.chip[data-uid=b]')).toBeTruthy();
  });

  it('takes in the changes of both without asking', async () => {
    disk.set(HOME, bytes(file(...a, ...c)));
    await boot();
    disk.set(HOME, bytes(file(...a, ...b)));
    await rename('a', 'Mine');
    expect($('#overlay').classList.contains('hidden')).toBe(true);
    expect(held()).toContain('SUMMARY:Mine');
    expect(held()).toContain('UID:b');
    expect(held()).not.toContain('UID:c');
    expect($('#save-state').textContent).toBe('Saved');
  });

  it('asks when both changed the same entry, and saves nothing until told', async () => {
    disk.set(HOME, bytes(file(...a)));
    await boot();
    disk.set(HOME, bytes(file(...event('UID:a', 'SUMMARY:Theirs', `DTSTART:${at(10)}`), ...b)));
    await rename('a', 'Mine');
    expect($('#panel-title').textContent).toBe('Changed on disk');
    $('#overlay [data-choice=cancel]').click();
    await wait(20);
    expect(held()).toContain('SUMMARY:Theirs');
    expect($('#save-state').textContent).toBe('Could not save');
    window.dispatchEvent(new Event('blur'));
    await wait(20);
    $('#overlay [data-choice=mine]').click();
    await wait(20);
    expect(held()).toContain('SUMMARY:Mine');
    expect(held()).toContain('UID:b');
  });

  it('is not emptied by a file cut short, nor by one that is no calendar', async () => {
    for (const broken of ['', 'hello', file(...a).slice(0, 60)]) {
      disk.set(HOME, bytes(file(...a, ...b)));
      const { model } = await boot();
      disk.set(HOME, bytes(broken));
      await comeBack();
      expect(model.calendars[0].entries).toHaveLength(2);
      await rename('a', 'Mine');
      expect($('#panel-title').textContent).toBe('Changed on disk');
      $('#overlay [data-choice=save]').click();
      await wait(20);
      expect(held()).toContain('UID:b');
    }
  });

  it('does not double the entries that came without a UID', async () => {
    disk.set(HOME, bytes(file(...event('SUMMARY:No name', `DTSTART:${at(10)}`), ...b)));
    const { model } = await boot();
    disk.set(HOME, bytes(file(...event('SUMMARY:No name', `DTSTART:${at(10)}`), ...b, ...c)));
    await rename('b', 'Mine');
    expect(model.calendars[0].entries.map((entry) => entry.summary).sort()).toEqual(['C', 'Mine', 'No name']);
  });
});
