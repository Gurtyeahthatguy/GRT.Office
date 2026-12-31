/** Events written in words, in Italian and English: the day, the time, the length and the title read from one line. */

import { describe, it, expect } from 'vitest';
import { parseQuickEvent, describeQuickEvent, quickEventMinutes, MAX_INPUT, MAX_MINUTES } from '../src/js/quick-add.js';
import { weekday, dayNumber, minutesOfDay } from '../src/js/time.js';

// Friday 25 December 2026.
const TODAY = '2026-12-25';
const it_ = (text, extra = {}) => parseQuickEvent(text, { today: TODAY, locale: 'it-IT', ...extra });
const en = (text, extra = {}) => parseQuickEvent(text, { today: TODAY, locale: 'en-GB', ...extra });
const us = (text, extra = {}) => parseQuickEvent(text, { today: TODAY, locale: 'en-US', ...extra });
const when = (r) => (r.allDay ? `${r.start.date} all day to ${r.end.date}` : `${r.start.date} ${r.start.time} to ${r.end.date} ${r.end.time}`);

describe('the examples of the plan', () => {
  it('reads cena venerdì alle 20 da Marco', () => {
    const r = it_('cena venerdì alle 20 da Marco');
    expect(r).toMatchObject({ ok: true, summary: 'Cena da Marco', allDay: false, start: { date: '2026-12-25', time: '20:00' }, end: { date: '2026-12-25', time: '21:00' }, warnings: [] });
    expect(r.understood).toEqual([{ text: 'venerdì', means: 'Friday 25 December 2026' }, { text: 'alle 20', means: '20:00' }]);
  });

  it('reads dinner Friday at 8pm', () => {
    const r = en('dinner Friday at 8pm');
    expect(r).toMatchObject({ ok: true, summary: 'Dinner', start: { date: '2026-12-25', time: '20:00' }, end: { time: '21:00' } });
    expect(describeQuickEvent(r)).toBe('Friday 25 December 2026, 20:00 to 21:00');
  });
});

describe('days of the week', () => {
  const wednesday = '2026-12-23';
  it('are the next day with that name, today included, in both languages', () => {
    const names = [['domenica', 'sunday', 27], ['lunedì', 'monday', 28], ['martedì', 'tuesday', 29], ['mercoledì', 'wednesday', 23],
      ['giovedì', 'thursday', 24], ['venerdì', 'friday', 25], ['sabato', 'saturday', 26]];
    for (const [italian, english, day] of names) {
      const date = `2026-12-${day}`;
      expect([italian, parseQuickEvent(`x ${italian}`, { today: wednesday, locale: 'it' }).start.date]).toEqual([italian, date]);
      expect([english, parseQuickEvent(`x ${english}`, { today: wednesday, locale: 'en' }).start.date]).toEqual([english, date]);
    }
  });

  it('are read without their accents, and in capitals', () => {
    expect(it_('cena venerdi').start.date).toBe('2026-12-25');
    expect(it_('CENA LUNEDÌ').start.date).toBe('2026-12-28');
  });

  it('with next or prossimo are after today, never today', () => {
    expect(en('review next friday').start.date).toBe('2027-01-01');
    expect(it_('revisione venerdì prossimo').start.date).toBe('2027-01-01');
    expect(it_('revisione prossimo venerdì').start.date).toBe('2027-01-01');
    expect(parseQuickEvent('next friday', { today: '2026-12-23' }).start.date).toBe('2026-12-25');
    expect(en('this friday').start.date).toBe('2026-12-25');
  });

  it('take short names, those that are words only with a dot or a date after them', () => {
    expect(en('call fri 3pm').start).toEqual({ date: '2026-12-25', time: '15:00' });
    expect(en('meeting thu').start.date).toBe('2026-12-31');
    expect(it_('torneo sab. alle 15').start).toEqual({ date: '2026-12-26', time: '15:00' });
    expect(it_('pranzo con Gio').understood).toEqual([]);
    expect(it_('pranzo con Gio').summary).toBe('Pranzo con Gio');
    expect(en('Lunch with Sun at 1pm').summary).toBe('Lunch with Sun');
    expect(en('picnic in the sun').understood).toEqual([]);
  });

  it('with a number are that day of the month, the next that falls on it', () => {
    expect(it_('riunione lunedì 4').start.date).toBe('2027-01-04');
    expect(en('meeting Friday the 8th').start.date).toBe('2027-01-08');
    expect(it_('mar 29 riunione')).toMatchObject({ summary: 'Riunione', start: { date: '2026-12-29' } });
  });

  it('that do not match the date given are said, the date winning', () => {
    const r = it_('venerdì 20 aperitivo');
    expect(r.start.date).toBe('2027-01-20');
    expect(r.warnings).toEqual(['Wednesday 20 January 2027 is a Wednesday, not a Friday']);
    const named = it_('compleanno venerdì 3 gennaio 2027');
    expect(named.start.date).toBe('2027-01-03');
    expect(named.warnings[0]).toMatch(/is a Sunday, not a Friday/);
  });
});

describe('today, tomorrow and the days after', () => {
  it('are read in both languages', () => {
    const cases = { oggi: '2026-12-25', today: '2026-12-25', domani: '2026-12-26', tomorrow: '2026-12-26', dopodomani: '2026-12-27', 'the day after tomorrow': '2026-12-27' };
    for (const [word, date] of Object.entries(cases)) expect([word, it_(`call ${word}`).start.date]).toEqual([word, date]);
  });

  it('give the part of the day to a time that names none', () => {
    expect(it_('cena stasera alle 8').start).toEqual({ date: '2026-12-25', time: '20:00' });
    expect(en('drinks tonight at 9').start).toEqual({ date: '2026-12-25', time: '21:00' });
    expect(it_('cena domani sera alle 9').start).toEqual({ date: '2026-12-26', time: '21:00' });
    expect(en('tea this afternoon at 4').start.time).toBe('16:00');
    expect(it_('domattina alle 7 corsa').start).toEqual({ date: '2026-12-26', time: '07:00' });
    // A time with its own am or pm keeps it.
    expect(en('tonight at 11am').start.time).toBe('11:00');
  });

  it('count days and weeks ahead', () => {
    expect(en('review in 3 days').start.date).toBe('2026-12-28');
    expect(it_('controllo tra due settimane').start.date).toBe('2027-01-08');
    expect(it_('fra una settimana').start.date).toBe('2027-01-01');
    expect(en('in 0 days').understood).toEqual([]);
  });
});

describe('dates', () => {
  it('with the name of the month, in the year they come next', () => {
    expect(it_('pranzo il 3 gennaio')).toMatchObject({ summary: 'Pranzo', start: { date: '2027-01-03' } });
    expect(it_('25 dicembre').start.date).toBe('2026-12-25');
    expect(it_('24 dicembre').start.date).toBe('2027-12-24');
    expect(it_("l'8 febbraio").start.date).toBe('2027-02-08');
    expect(it_('1° maggio').start.date).toBe('2027-05-01');
    expect(it_('3 gen. 2028').start.date).toBe('2028-01-03');
    expect(en('the 3rd of January').start.date).toBe('2027-01-03');
    expect(en('party January 3rd, 2027').start.date).toBe('2027-01-03');
    expect(en('Jan 3 lunch').start.date).toBe('2027-01-03');
  });

  it('in numbers, read in the order of the locale', () => {
    expect(it_('festa 3/1').start.date).toBe('2027-01-03');
    expect(en('party 3/1').start.date).toBe('2027-01-03');
    expect(us('party 3/1').start.date).toBe('2027-03-01');
    expect(us('christmas 12/25/2027').start.date).toBe('2027-12-25');
    expect(it_('natale 25/12/27').start.date).toBe('2027-12-25');
    expect(it_('natale 25.12.2027').start.date).toBe('2027-12-25');
    expect(it_('2028-02-29 bisestile').start.date).toBe('2028-02-29');
  });

  it('that are not days of the calendar are said and left in the title', () => {
    const r = it_('volo il 31/2 alle 7');
    expect(r).toMatchObject({ summary: 'Volo il 31/2', start: { date: TODAY, time: '07:00' } });
    expect(r.warnings).toEqual(['"il 31/2" is not a day of the calendar']);
    expect(it_('2027-02-29 x').warnings[0]).toBe('"2027-02-29" is not a day of the calendar');
    expect(it_('32 gennaio').warnings[0]).toMatch(/not a day/);
    expect(it_('13/13').warnings[0]).toMatch(/not a day/);
  });

  it('of the month alone are the next with that number', () => {
    expect(it_('cena il 28').start.date).toBe('2026-12-28');
    expect(it_('cena il 3').start.date).toBe('2027-01-03');
    expect(en('meeting on the 31st').start.date).toBe('2026-12-31');
    expect(parseQuickEvent('il 31', { today: '2027-04-10', locale: 'it' }).start.date).toBe('2027-05-31');
  });

  it('that are past are said', () => {
    expect(it_('ricordo 3/1/2020').warnings).toContain('That day is already past');
  });

  it('do not take a month name that is only a word', () => {
    expect(en('set up the printer').understood).toEqual([]);
    expect(en('you may go').understood).toEqual([]);
    expect(en('march on')).toMatchObject({ summary: 'March on', understood: [] });
    expect(en('Mar 3 meeting').start.date).toBe('2027-03-03');
  });
});

describe('times', () => {
  const at = (text, read = it_) => read(text).start.time;

  it('after alle, ore, at or @, or with their minutes', () => {
    expect(at('cena alle 20')).toBe('20:00');
    expect(at('cena alle ore 20')).toBe('20:00');
    expect(at('cena ore 20:30')).toBe('20:30');
    expect(at('cena alle 20.30')).toBe('20:30');
    expect(at('cena 20:30')).toBe('20:30');
    expect(at('cena 20.30')).toBe('20:30');
    expect(at('call @ 9', en)).toBe('09:00');
    expect(at('call at 9:05', en)).toBe('09:05');
    expect(at('cena h20')).toBe('20:00');
  });

  it('with am and pm, or the part of the day', () => {
    expect(at('dinner 8pm', en)).toBe('20:00');
    expect(at('dinner at 8 p.m.', en)).toBe('20:00');
    expect(at('call 8:30am', en)).toBe('08:30');
    expect(at('call at 12am', en)).toBe('00:00');
    expect(at('lunch at 12pm', en)).toBe('12:00');
    expect(at('dentista alle 8 di sera')).toBe('20:00');
    expect(at('alle 3 del pomeriggio')).toBe('15:00');
    expect(at('alle 11 di notte')).toBe('23:00');
    expect(at('alle 2 di notte')).toBe('02:00');
    expect(at('alle 8 di mattina')).toBe('08:00');
    expect(at('call at 3 in the afternoon', en)).toBe('15:00');
    expect(at('at 9 in the evening', en)).toBe('21:00');
  });

  it('by their names, and with a half or a quarter', () => {
    expect(at('pranzo a mezzogiorno')).toBe('12:00');
    expect(at('brindisi a mezzanotte')).toBe('00:00');
    expect(at('lunch at noon', en)).toBe('12:00');
    expect(at("pranzo all'una")).toBe('13:00');
    expect(at('alle 8 e mezza')).toBe('08:30');
    expect(at('alle 8 e un quarto')).toBe('08:15');
    expect(at('alle 8 e tre quarti')).toBe('08:45');
  });

  it('leave a number alone, which may be anything', () => {
    expect(it_('festa 20').understood).toEqual([]);
    expect(it_('festa 20').summary).toBe('Festa 20');
    expect(it_('3.10 mostra').understood).toEqual([]);
  });

  it('that are not times of day are said and left', () => {
    const r = it_('alle 25');
    expect(r).toMatchObject({ summary: 'Alle 25', allDay: true });
    expect(r.warnings[0]).toBe('"alle 25" is not a time of day');
    expect(en('at 13pm').warnings[0]).toMatch(/not a time/);
    expect(it_('alle 20:75').warnings[0]).toMatch(/not a time/);
    expect(it_('alle 24').allDay).toBe(true);
  });
});

describe('how long', () => {
  const lasts = (text, read = it_) => quickEventMinutes(read(text));

  it('in hours and minutes, in both languages', () => {
    expect(lasts('riunione domani alle 9:30 per 2 ore')).toBe(120);
    expect(lasts('meeting at 9 for 2 hours', en)).toBe(120);
    expect(lasts('alle 9 per 45 minuti')).toBe(45);
    expect(lasts('at 9 for 90 min', en)).toBe(90);
    expect(lasts("alle 18 per mezz'ora")).toBe(30);
    expect(lasts('at 6pm for half an hour', en)).toBe(30);
    expect(lasts("palestra alle 18 per un'ora e mezza")).toBe(90);
    expect(lasts('gym at 6pm for an hour and a half', en)).toBe(90);
    expect(lasts('at 9 for an hour', en)).toBe(60);
    expect(lasts('at 9 for 1.5 hours', en)).toBe(90);
    expect(lasts('alle 9 per 1,5 ore')).toBe(90);
    expect(lasts('at 9 for 2 hours 30 minutes', en)).toBe(150);
    expect(lasts('alle 9 per 1 ora e 30')).toBe(90);
    expect(lasts('alle 9 per due ore')).toBe(120);
  });

  it('is an hour when not said', () => {
    expect(lasts('alle 9')).toBe(60);
  });

  it('in days, all day over those days, or from the time given', () => {
    const r = it_('ferie per 3 giorni dal lunedì prossimo');
    expect(r).toMatchObject({ summary: 'Ferie', allDay: true, start: { date: '2026-12-28' }, end: { date: '2026-12-31' } });
    expect(describeQuickEvent(r)).toBe('Monday 28 December 2026 to Wednesday 30 December 2026, all day');
    expect(when(en('trip for a week from monday'))).toBe('2026-12-28 all day to 2027-01-04');
    expect(lasts('alle 9 per 2 giorni')).toBe(2880);
  });

  it('beyond four weeks, or of nothing, is not taken', () => {
    const r = it_('viaggio per 100 giorni');
    expect(r.summary).toBe('Viaggio per 100 giorni');
    expect(r.warnings[0]).toBe(`"per 100 giorni" is longer than an event can be here, ${MAX_MINUTES / 1440} days at most`);
    expect(it_('alle 9 per 0 ore').understood.map((u) => u.text)).toEqual(['alle 9']);
    expect(it_('alle 9 per 99999999 ore').summary).toBe('Per 99999999 ore');
  });

  it('in hours with no time to start is said, the event all day', () => {
    const r = it_('studio domani per 2 ore');
    expect(r.allDay).toBe(true);
    expect(r.warnings).toEqual(['A length in hours needs a time to start at: the event is all day']);
  });
});

describe('from one time to another', () => {
  it('is read in both languages', () => {
    expect(when(it_('Conferenza dalle 9 alle 17:30 il 12 marzo 2027'))).toBe('2027-03-12 09:00 to 2027-03-12 17:30');
    expect(when(en('standup from 9 to 9:15am next monday'))).toBe('2026-12-28 09:00 to 2026-12-28 09:15');
    expect(when(en('party from 8 to 11pm'))).toBe('2026-12-25 20:00 to 2026-12-25 23:00');
    expect(when(it_('lezione tra le 8 e le 10'))).toBe('2026-12-25 08:00 to 2026-12-25 10:00');
    expect(when(it_('cena dalle 8 alle 11 di sera'))).toBe('2026-12-25 20:00 to 2026-12-25 23:00');
    expect(when(it_('film 22:30-00:30'))).toBe('2026-12-25 22:30 to 2026-12-26 00:30');
    expect(when(en('call 2-3pm'))).toBe('2026-12-25 14:00 to 2026-12-25 15:00');
  });

  it('past midnight ends the next day', () => {
    expect(when(it_('festa dalle 22 alle 2'))).toBe('2026-12-25 22:00 to 2026-12-26 02:00');
  });

  it('wins over a length, which is said to be left aside', () => {
    const r = it_('dalle 9 alle 11 per 3 ore');
    expect(when(r)).toBe('2026-12-25 09:00 to 2026-12-25 11:00');
    expect(r.warnings[0]).toMatch(/left aside/);
  });

  it('does not read two numbers with a dash as times', () => {
    expect(it_('turno 20-22').understood).toEqual([]);
  });
});

describe('the title', () => {
  it('is what is left, its first letter a capital', () => {
    expect(it_('pranzo con Luca il 3 gennaio alle 13').summary).toBe('Pranzo con Luca');
    expect(en('call mum tomorrow at 6pm').summary).toBe('Call mum');
    expect(it_('🎉 festa domani alle 21 🎉').summary).toBe('🎉 festa 🎉');
    expect(it_('Riunione, domani alle 9').summary).toBe('Riunione');
    expect(en('ßauna tomorrow').summary).toBe('ßauna');
  });

  it('loses only the joining words that went with the day or the time', () => {
    expect(it_('La cena di Natale').summary).toBe('La cena di Natale');
    expect(it_('Cena venerdì da Marco').summary).toBe('Cena da Marco');
    expect(it_('venerdì alle terme').summary).toBe('Alle terme');
    expect(en('meeting at the office tomorrow').summary).toBe('Meeting at the office');
  });

  it('may be empty, when the line is only a day', () => {
    expect(it_('3 gennaio')).toMatchObject({ ok: true, summary: '', allDay: true });
  });
});

describe('a line with no day and no time', () => {
  it('is all day today, and says so', () => {
    const r = it_('comprare il pane');
    expect(r).toMatchObject({ ok: true, summary: 'Comprare il pane', allDay: true, start: { date: TODAY, time: null }, end: { date: '2026-12-26', time: null } });
    expect(r.warnings).toEqual(['No day or time was found in it: the event is today, all day']);
    expect(describeQuickEvent(r)).toBe('Friday 25 December 2026, all day');
  });
});

describe('nonsense', () => {
  it('that is not text, or is empty, is refused with a reason', () => {
    for (const input of [null, undefined, 42, {}, [], () => 'x', '', '   ', '\n\t']) {
      const r = parseQuickEvent(input, { today: TODAY });
      expect(r.ok).toBe(false);
      expect(r.reason).toMatch(/Type what the event is/);
    }
  });

  it('that is too long is refused', () => {
    expect(parseQuickEvent('a'.repeat(MAX_INPUT + 1)).reason).toMatch(/too long/);
    expect(parseQuickEvent('a'.repeat(MAX_INPUT)).ok).toBe(true);
  });

  it('with control characters reads them as spaces', () => {
    const r = it_('cena\u0000venerdì\u0007alle 20');
    expect(r).toMatchObject({ summary: 'Cena', start: { time: '20:00' } });
  });

  it('of marks and joining words is a title, nothing more', () => {
    expect(it_('!!!')).toMatchObject({ ok: true, summary: '!!!', allDay: true });
    expect(it_('per per per')).toMatchObject({ ok: true, summary: 'Per per per' });
    expect(it_('alle alle alle').understood).toEqual([]);
    expect(it_('venerdìvenerdì').understood).toEqual([]);
  });

  it('takes the first day and the first time, and leaves the others in the title', () => {
    const r = en('monday or tuesday at 9 or at 10');
    expect(r.start).toEqual({ date: '2026-12-28', time: '09:00' });
    expect(r.summary).toBe('Or tuesday or at 10');
  });

  it('with a bad today falls back to the real one', () => {
    expect(parseQuickEvent('domani', { today: 'yesterday' }).ok).toBe(true);
  });

  it('never throws, and always gives a real day, a real time and an end after the start', () => {
    const pieces = ['cena', 'alle', '20', '8pm', ':', '/', '.', '-', 'venerdì', 'next', 'per', 'for', '2', 'ore', 'hours', '3/1', '31/2', 'il', 'the', '3rd',
      'gennaio', 'mar', 'may', 'domani', 'stasera', 'dalle', 'to', 'e', 'mezza', "un'ora", '99', '00:00', '23:59', '12am', '1e9', '∞', '🎉', 'ß', 'İ', '\u202e', "'", '"', '<b>', 'di sera'];
    let seed = 7;
    const random = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let n = 0; n < 3000; n += 1) {
      const words = Array.from({ length: 1 + Math.floor(random() * 9) }, () => pieces[Math.floor(random() * pieces.length)]);
      const line = words.join(random() < 0.8 ? ' ' : '');
      const r = parseQuickEvent(line, { today: TODAY, locale: random() < 0.5 ? 'it-IT' : 'en-US' });
      expect(r.ok, line).toBe(true);
      expect(r.start.date, line).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isFinite(dayNumber(r.start.date)), line).toBe(true);
      if (r.allDay) {
        expect(r.start.time, line).toBeNull();
        expect(dayNumber(r.end.date) > dayNumber(r.start.date), line).toBe(true);
      } else {
        expect(minutesOfDay(r.start.time) < 1440, line).toBe(true);
        const span = (dayNumber(r.end.date) - dayNumber(r.start.date)) * 1440 + minutesOfDay(r.end.time) - minutesOfDay(r.start.time);
        expect(span > 0 && span <= MAX_MINUTES, line).toBe(true);
      }
      expect(typeof r.summary).toBe('string');
      expect(r.summary.length <= line.length).toBe(true);
    }
  });

  it('that would make the patterns work hard is read at once', () => {
    const started = Date.now();
    for (const line of [' '.repeat(MAX_INPUT), 'per '.repeat(125), '1'.repeat(MAX_INPUT), '1:'.repeat(250), 'alle '.repeat(100), 'dalle 1 '.repeat(62), '3/'.repeat(250), 'venerdì '.repeat(62)]) {
      parseQuickEvent(line.slice(0, MAX_INPUT), { today: TODAY });
    }
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('what is shown before saving', () => {
  it('says the day and the time, or all day', () => {
    expect(describeQuickEvent(it_('film 22:30-00:30'))).toBe('Friday 25 December 2026, 22:30 to Saturday 26 December 2026, 00:30');
    expect(describeQuickEvent({ ok: false })).toBe('');
    expect(quickEventMinutes(it_('domani'))).toBeNull();
  });

  it('names the weekday of the day it found', () => {
    const r = it_('cena il 3 gennaio');
    expect(weekday(r.start.date)).toBe(0);
    expect(r.understood).toEqual([{ text: 'il 3 gennaio', means: 'Sunday 3 January 2027' }]);
  });
});
