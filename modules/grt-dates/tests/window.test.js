// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
process.env.TZ = 'Europe/Rome';
const html = readFileSync(resolve(process.cwd(), 'src/index.html'), 'utf8');
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
let disk, refuse, notes;
const enc = (t) => new TextEncoder().encode(t);
const cal = (name, ...l) => ['BEGIN:VCALENDAR', 'VERSION:2.0', `X-WR-CALNAME:${name}`, ...l, 'END:VCALENDAR', ''].join('\r\n');
const ev = (...l) => ['BEGIN:VEVENT', ...l, 'END:VEVENT'];
const now = new Date(); const day = (d) => `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(d).padStart(2, '0')}`; const iso = (d) => day(d).replace(/(....)(..)(..)/, '$1-$2-$3');
const own = (p, uid) => new RegExp(`UID:${uid}\r[\\s\\S]*?END:V`).exec(new TextDecoder().decode(disk.get(p)))?.[0] ?? '';
async function boot(initialFile = null, answers = []) {
  vi.resetModules(); document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)[1].replace(/<script[\s\S]*?<\/script>/g, ''); notes = [];
  const invoke = async (cmd, a, o) => {
    if (cmd === 'runtime_info') return { ephemeral: false, version: 't', initialFile, defaultDirectory: '/c' };
    if (cmd === 'read_settings') return {}; if (cmd === 'write_settings') return true;
    if (cmd === 'list_calendars') return { directory: '/c', calendars: [...disk.keys()].filter((p) => /^\/c\/[^/]+\.ics$/.test(p) && !p.includes('Late')).sort().map((path) => ({ name: path.split('/').pop().slice(0, -4), path })) };
    if (cmd === 'read_file') { if (!disk.has(a.path)) throw new Error('no file'); return disk.get(a.path); }
    if (cmd === 'write_file_atomic') { const p = decodeURIComponent(o.headers['x-grt-path']); if (refuse.has(p)) throw new Error('read-only'); disk.set(p, a); return undefined; }
    if (cmd === 'file_exists') return disk.has(a.path);
    if (cmd === 'plugin:dialog|open') return answers.shift() ?? null; if (cmd === 'plugin:dialog|message') { notes.push(a.message); return 'Ok'; }
    return null;
  };
  window.__TAURI__ = { core: { invoke }, event: { listen: async () => () => {} } };
  const m = await import('../src/js/main.js'); for (let i = 0; i < 20; i += 1) await tick(2); return m;
}
const $ = (q) => document.querySelector(q); const F = (k) => $(`#panel-body [data-field=${k}]`);
const edit = async (sel, fields) => { $(sel).click(); await tick(2); for (const [k, v] of Object.entries(fields)) { if (F(k).type === 'checkbox') F(k).checked = v; else F(k).value = v; } $('#panel-confirm').click(); await tick(20); };
const open = async () => { $('#btn-open').click(); await tick(20); };
beforeEach(() => { disk = new Map(); refuse = new Set(); });
const A = '/c/Alfa.ics';
describe('The program over real files', () => {
  it('file already in the list is not opened twice', async () => { disk.set(A, enc(cal('Alfa'))); const { model } = await boot(A, [A]); await open(); expect(model.calendars.length).toBe(1); });
  it('latin-1 and utf-16 are read, another file is refused', async () => {
    disk.set(A, enc(cal('Alfa'))); const t = cal('L', ...ev('UID:l', 'SUMMARY:Perch\u00e9', `DTSTART:${day(10)}T100000`)); disk.set('/x/l.ics', new Uint8Array(Buffer.from(t, 'latin1'))); disk.set('/x/u.ics', new Uint8Array(Buffer.from('\ufeff' + t.replace('UID:l', 'UID:u'), 'utf16le'))); disk.set('/x/n.ics', enc('hello'));
    const { model } = await boot(null, ['/x/l.ics', '/x/u.ics', '/x/n.ics']); await open(); await open(); await open(); expect(model.calendars.length).toBe(3); expect(model.calendars.slice(1).map((c) => c.entries[0]?.summary)).toEqual(['Perché', 'Perché']); await edit('.chip[data-uid=l]', { summary: 'Però' }); expect(own('/x/l.ics', 'l')).toContain('SUMMARY:Però'); });
  it('one that cannot be written does not stop the others', async () => { for (const [p, u] of [['/x/ro.ics', 'ro'], ['/x/z.ics', 'z']]) disk.set(p, enc(cal(u, ...ev(`UID:${u}`, 'SUMMARY:s', `DTSTART:${day(10)}T100000`)))); disk.set(A, enc(cal('Alfa'))); refuse.add('/x/ro.ics'); await boot(null, ['/x/ro.ics', '/x/z.ics']); await open(); await open(); await edit('.chip[data-uid=ro]', { summary: 'a' }); await edit('.chip[data-uid=z]', { summary: 'changed' }); expect(own('/x/z.ics', 'z')).toContain('changed'); expect($('#save-state').textContent).toBe('Could not save'); });
  it('a New York meeting renamed keeps its hour and zone, and moved takes the hour typed', async () => { const w = ['UID:n', 'SUMMARY:Call', `DTSTART;TZID=America/New_York:${day(9)}T090000`, `DTEND;TZID=America/New_York:${day(9)}T100000`, 'RRULE:FREQ=WEEKLY;COUNT=2']; disk.set(A, enc(cal('Alfa', ...ev(...w)))); await boot(); const h = $('.chip[data-uid=n] .chip-time').textContent; expect(h).toMatch(/^1[45]:00$/); await edit('.chip[data-uid=n]', { summary: 'X' }); expect(own(A, 'n')).toContain(w[2]); expect($('.chip[data-uid=n] .chip-time').textContent).toBe(h); await edit('.chip[data-uid=n]', { startTime: '16:30' }); expect($('.chip[data-uid=n] .chip-time').textContent).toBe('16:30'); expect(own(A, 'n')).toMatch(/DTEND:\d+T173000/); });
  it('a new calendar leaves a file put there meanwhile', async () => { disk.set(A, enc(cal('Alfa'))); await boot(); disk.set('/c/Work.ics', enc('BEGIN:VCALENDAR precious')); $('#btn-new-calendar').click(); await tick(2); F('name').value = 'Work'; $('#panel-confirm').click(); await tick(20); expect(new TextDecoder().decode(disk.get('/c/Work.ics'))).toContain('precious'); expect(disk.has('/c/Work 2.ics')).toBe(true); });
  it('a title changed keeps a 45 minute reminder; it can still be taken away', async () => { disk.set(A, enc(cal('Alfa', ...ev('UID:a', 'SUMMARY:s', `DTSTART:${day(10)}T100000`, 'BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT45M', 'END:VALARM')))); await boot(); await edit('.chip[data-uid=a]', { summary: 'b' }); expect(own(A, 'a')).toContain('-PT45M'); await edit('.chip[data-uid=a]', { reminder: '' }); expect(own(A, 'a')).not.toContain('VALARM'); });
  it('moving the start keeps the length', async () => { disk.set(A, enc(cal('Alfa', ...ev('UID:a', 'SUMMARY:s', `DTSTART:${day(10)}T140000`, `DTEND:${day(10)}T170000`), ...ev('UID:t', 'SUMMARY:t', `DTSTART;VALUE=DATE:${day(5)}`, `DTEND;VALUE=DATE:${day(8)}`)))); await boot(); await edit('.chip[data-uid=a]', { startDate: iso(12) }); expect(own(A, 'a')).toContain(`DTEND:${day(12)}T170000`); await edit('.chip[data-uid=t]', { startDate: iso(20) }); expect(own(A, 't')).toContain(`DTEND;VALUE=DATE:${day(23)}`); });
  it('an emptied hour keeps the one it had and the text typed', async () => { disk.set(A, enc(cal('Alfa', ...ev('UID:a', 'SUMMARY:s', `DTSTART:${day(10)}T140000`, `DTEND:${day(10)}T150000`)))); await boot(); await edit('.chip[data-uid=a]', { summary: 'typed', startTime: '' }); expect(own(A, 'a')).toContain('SUMMARY:typed'); expect(own(A, 'a')).toContain('T140000'); });
  it('a day with no DTEND renamed gets none', async () => { disk.set(A, enc(cal('Alfa', ...ev('UID:a', 'SUMMARY:s', `DTSTART;VALUE=DATE:${day(10)}`)))); await boot(); $('.chip[data-uid=a]').click(); await tick(2); expect(F('endDate').value).toBe(iso(10)); F('summary').value = 'b'; $('#panel-confirm').click(); await tick(20); expect(own(A, 'a')).not.toContain('DTEND'); });
  it('a task renamed keeps its hour and priority', async () => { disk.set(A, enc(cal('Alfa', 'BEGIN:VTODO', 'UID:k', 'SUMMARY:s', `DUE:${day(20)}T170000`, 'PRIORITY:3', 'STATUS:IN-PROCESS', 'END:VTODO'))); await boot(); await edit('.task-text[data-uid=k]', { summary: 'b' }); expect(own(A, 'k')).toContain(`DUE:${day(20)}T170000`); expect(own(A, 'k')).toContain('PRIORITY:3'); expect(own(A, 'k')).toContain('IN-PROCESS'); });
  it('search without the accent', async () => { disk.set(A, enc(cal('Alfa', ...ev('UID:a', 'SUMMARY:Perché', `DTSTART:${day(10)}T140000`)))); await boot(); $('#search').value = 'perche'; $('#search').dispatchEvent(new Event('input')); expect($('.chip[data-uid=a]')).toBeTruthy(); });
  it('one number for one week', async () => { const { viewTitle } = await import('../src/js/render.js'); const { createModel } = await import('../src/js/model.js'); const m = createModel(); m.view = 'week'; const at = (c, w) => { m.cursor = c; return viewTitle(m, w); }; expect(at('2026-12-27', 0)).toBe(at('2026-12-28', 0)); expect(at('2026-12-27', 0)).toMatch(/^Week 53/); });
  it('a trip is on each of its days and opens as one event', async () => { disk.set(A, enc(cal('Alfa', ...ev('UID:t', 'SUMMARY:t', `DTSTART;VALUE=DATE:${day(5)}`, `DTEND;VALUE=DATE:${day(8)}`)))); await boot(); expect(document.querySelectorAll('.chip[data-uid=t]').length).toBe(3); });
  it('an end typed before the start is brought to it', async () => { disk.set(A, enc(cal('Alfa', ...ev('UID:t', 'SUMMARY:t', `DTSTART;VALUE=DATE:${day(10)}`, `DTEND;VALUE=DATE:${day(12)}`)))); await boot(); await edit('.chip[data-uid=t]', { endDate: iso(5) }); expect(own(A, 't')).toContain(`DTEND;VALUE=DATE:${day(11)}`); });
});
