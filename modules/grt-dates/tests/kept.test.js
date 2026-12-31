import { describe, it, expect } from 'vitest';
import { parse, serialise } from '../src/js/ical.js';
import { parseQuickEvent } from '../src/js/quick-add.js';
import { createModel, addCalendar, updateEntry, occurrencesBetween, keyOf } from '../src/js/model.js';
import { dueReminders, reminderText } from '../src/js/reminders.js';
process.env.TZ = 'Europe/Rome';
const cal = (...l) => ['BEGIN:VCALENDAR', 'VERSION:2.0', ...l, 'END:VCALENDAR'].join('\r\n');
describe('What a calendar keeps', () => {
  it('the date a task was completed and the parameters of a text survive', () => {
    const out = serialise(parse(cal('BEGIN:VTODO', 'UID:t', 'SUMMARY;LANGUAGE=it:Consegna', 'STATUS:COMPLETED', 'COMPLETED:20261220T113000Z', 'END:VTODO')));
    expect(out).toContain('COMPLETED:20261220T113000Z'); expect(out).toContain('SUMMARY;LANGUAGE=it:Consegna');
    const p = parse(out); const m = createModel(); addCalendar(m, { name: 'x', ...p }); updateEntry(m, 't', { completed: false }); updateEntry(m, 't', { completed: true }); expect(serialise(m.calendars[0])).not.toContain('COMPLETED:2026');
  });
  it('a range of days and a repeat are said, an ordinary phrase is not', () => {
    const w = (t) => { const e = parseQuickEvent(t, { today: '2026-12-29' }); return e.warnings.filter((x) => /Repeats|Only one day/.test(x)).length; };
    expect(w('vacanza dal 2 al 6 gennaio')).toBe(1); expect(w('palestra ogni lunedì alle 18')).toBe(1); expect(w('gym every monday at 18')).toBe(1); expect(w('trip from 2 to 6 january')).toBe(1); expect(w('visita al 3 piano domani')).toBe(0);
  });
  it('an event moved to a new hour sounds again', () => {
    const p = parse(cal('BEGIN:VEVENT', 'UID:a', 'SUMMARY:x', 'DTSTART:20260115T180000', 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT15M', 'END:VALARM', 'END:VEVENT')); const m = createModel(); addCalendar(m, { name: 'x', ...p });
    const at = (h, n) => new Date(2026, 0, 15, h, n).getTime(); const a = dueReminders(m, at(17, 40), at(17, 45))[0]; updateEntry(m, 'a', { start: { date: '2026-01-15', time: '19:00', zone: null } }); const b = dueReminders(m, at(18, 40), at(18, 45))[0]; expect(a.key).not.toBe(b.key);
  });
  it('the weekdays of a rule follow when the day changes', () => {
    const p = parse(cal('BEGIN:VEVENT', 'UID:a', 'SUMMARY:x', 'DTSTART;TZID=Asia/Tokyo:20260106T070000', 'RRULE:FREQ=WEEKLY;BYDAY=TU,FR;COUNT=4', 'END:VEVENT')); const m = createModel(); addCalendar(m, { name: 'x', ...p });
    const rows = () => occurrencesBetween(m, '2026-01-01', '2026-01-31').map((r) => `${r.date} ${r.time}`); const before = rows(); expect(before[0]).toBe('2026-01-05 23:00');
    const e = m.calendars[0].entries[0]; updateEntry(m, 'a', { start: { date: '2026-01-05', time: '23:00', zone: null } }); expect(e.rrule).toContain('BYDAY=MO,TH'); expect(rows()).toEqual(before);
  });
});
