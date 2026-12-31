/** Calendars with hostile repeat rules, dates, durations and offsets: parsed, expanded over a century and written back. */

import { it, expect } from 'vitest';
import { parse, serialise } from '../../src/js/ical.js';
import { createModel, addCalendar, occurrencesBetween } from '../../src/js/model.js';
import { SEED, SLOW_MS, BUG, randomFrom, finding } from '../../../../scripts/fuzz/common.mjs';

const BASE = `BEGIN:VCALENDAR
VERSION:2.0
X-WR-CALNAME:Fuzz
BEGIN:VTIMEZONE
TZID:Europe/Rome
BEGIN:STANDARD
DTSTART:19701025T030000
RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU
TZOFFSETFROM:+0200
TZOFFSETTO:+0100
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:19700329T020000
RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU
TZOFFSETFROM:+0100
TZOFFSETTO:+0200
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:a
DTSTART;TZID=Europe/Rome:20260105T090000
DTEND;TZID=Europe/Rome:20260105T100000
RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=40
EXDATE;TZID=Europe/Rome:20260107T090000
SUMMARY:Weekly
BEGIN:VALARM
TRIGGER:-PT15M
ACTION:DISPLAY
END:VALARM
END:VEVENT
BEGIN:VEVENT
UID:b
DTSTART;VALUE=DATE:20260301
DTEND;VALUE=DATE:20260303
RRULE:FREQ=MONTHLY;BYMONTHDAY=1,-1;BYSETPOS=1;INTERVAL=2;UNTIL=20301231
SUMMARY:Monthly
END:VEVENT
BEGIN:VEVENT
UID:c
DTSTART:20260310T120000Z
DURATION:P1DT2H
RRULE:FREQ=DAILY;BYHOUR=9,17;BYMINUTE=0,30
SUMMARY:Daily
END:VEVENT
BEGIN:VTODO
UID:d
DUE:20260320T170000Z
SUMMARY:Task
RRULE:FREQ=YEARLY;BYWEEKNO=1,52;BYDAY=FR
END:VTODO
END:VCALENDAR
`;
const VALUES = ['FREQ=SECONDLY', 'FREQ=MINUTELY;INTERVAL=0', 'COUNT=999999999', 'COUNT=-5', 'INTERVAL=-1', 'INTERVAL=1000000000', 'BYSETPOS=-366', 'BYMONTHDAY=0', 'BYMONTHDAY=31;BYMONTH=2', 'BYDAY=99MO', 'BYDAY=-99FR', 'BYWEEKNO=53', 'BYYEARDAY=-366', 'UNTIL=99991231', 'UNTIL=00010101', 'BYHOUR=25', 'BYSECOND=0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54,55,56,57,58,59', 'WKST=XX', ''];
const OTHERS = [['DTSTART;TZID=Europe/Rome:', ['99991231T000000', '00000000T000000', '2026', 'x']], ['DURATION:', ['P999999999D', '-P1D', 'PT0S', 'P']], ['TRIGGER:', ['-P99999W', 'x']], ['TZOFFSETTO:', ['+9999', '-2400', '']], ['DTSTART:1970', ['0', '99999999T999999']]];
it('survives changed calendars', () => {
  const random = randomFrom(SEED);
  const pick = (l) => l[Math.floor(random() * l.length)];
  const findings = [];
  for (let round = 0; round < Number(process.env.ROUNDS ?? 1500); round += 1) {
    let text = BASE;
    const did = [];
    for (let k = 1 + Math.floor(random() * 3); k > 0; k -= 1) {
      if (random() < 0.6) {
        const r = pick([...text.matchAll(/RRULE:([^\n]*)/g)]);
        const parts = r[1].split(';');
        const value = pick(VALUES);
        if (random() < 0.5) parts[Math.floor(random() * parts.length)] = value; else parts.push(value);
        text = text.slice(0, r.index) + `RRULE:${parts.filter(Boolean).join(';')}` + text.slice(r.index + r[0].length);
        did.push(`RRULE:${parts.join(';')}`);
      } else {
        const [prefix, values] = pick(OTHERS);
        const at = text.indexOf(prefix);
        if (at < 0) continue;
        const value = pick(values);
        text = text.slice(0, at + prefix.length) + value + text.slice(text.indexOf('\n', at));
        did.push(`${prefix}${value}`);
      }
    }
    const what = `round ${round} ${did.join(' / ')}`;
    const start = performance.now();
    try {
      const parsed = parse(text);
      const model = createModel();
      addCalendar(model, { name: 'F', entries: parsed.entries, timezones: parsed.timezones });
      occurrencesBetween(model, '2026-01-01', '2027-01-01');
      occurrencesBetween(model, '1900-01-01', '2100-01-01');
      serialise(parsed);
    } catch (error) { if (BUG.test(error.constructor.name)) findings.push(finding('BUG', what, error)); }
    const ms = performance.now() - start;
    if (ms > SLOW_MS) findings.push(finding('SLOW', `${what} ${Math.round(ms)} ms`));
  }
  expect(findings).toEqual([]);
}, 1800000);
