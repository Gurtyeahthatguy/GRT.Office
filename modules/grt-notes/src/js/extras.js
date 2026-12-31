/** Obsidian's everyday helpers: notes shown inside notes, the note of the day, templates, notes named by the minute. */

import { blockContent } from './block-refs.js';

const pad = (n, size = 2) => String(n).padStart(size, '0');
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** A date written with the tokens Obsidian's date formats use: YYYY, MM, DD, HH, mm, dddd and the rest. */
export function formatDate(date, format = 'YYYY-MM-DD') {
  const tokens = {
    YYYY: () => String(date.getFullYear()), YY: () => pad(date.getFullYear() % 100),
    MMMM: () => MONTHS[date.getMonth()], MMM: () => MONTHS[date.getMonth()].slice(0, 3), MM: () => pad(date.getMonth() + 1), M: () => String(date.getMonth() + 1),
    dddd: () => DAYS[date.getDay()], ddd: () => DAYS[date.getDay()].slice(0, 3),
    DD: () => pad(date.getDate()), D: () => String(date.getDate()),
    HH: () => pad(date.getHours()), H: () => String(date.getHours()), mm: () => pad(date.getMinutes()), ss: () => pad(date.getSeconds()),
  };
  // Text in square brackets is kept as it is, as Obsidian's formats allow.
  return String(format).replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|mm|ss/g, (match, literal) => (literal !== undefined ? literal : tokens[match]()));
}

/** A template's text with its placeholders filled in: {{title}}, {{date}}, {{time}}, {{date:FORMAT}}, {{time:FORMAT}}. */
export function fillTemplate(text, { title = '', now = new Date(), dateFormat = 'YYYY-MM-DD', timeFormat = 'HH:mm' } = {}) {
  return String(text).replace(/\{\{\s*(title|date|time)(?::([^}]*))?\s*\}\}/gi, (_, name, format) => {
    const key = name.toLowerCase();
    if (key === 'title') return title;
    return formatDate(now, format?.trim() || (key === 'date' ? dateFormat : timeFormat));
  });
}

/** The blocks of one part of a note: from the heading named to the next heading as high or higher. */
export function sectionBlocks(blocks, section) {
  if (!section) return blocks;
  const wanted = section.trim().toLowerCase();
  const start = blocks.findIndex((b) => b.kind === 'heading' && (b.runs ?? []).map((r) => r.text).join('').trim().toLowerCase() === wanted);
  if (start === -1) return null;
  const level = blocks[start].level ?? 1;
  const end = blocks.findIndex((b, i) => i > start && b.kind === 'heading' && (b.level ?? 1) <= level);
  return blocks.slice(start, end === -1 ? undefined : end);
}

/** A name made of the minute it was made, as Obsidian's unique note creator writes it. */
export const uniqueName = (now = new Date()) => formatDate(now, 'YYYYMMDDHHmm');

/** A folder or note named by a vault's settings, or '' when the name would lead out of the vault. */
export function insideVault(path) {
  const text = typeof path === 'string' ? path.replace(/^\/+|\/+$/g, '') : '';
  const parts = text.split('/');
  return /[\\:\0]/.test(text) || parts.some((part) => part === '..' || part === '.') ? '' : text;
}

/** Obsidian's settings for daily notes and templates, read from the vault, with its defaults when missing. */
export async function vaultSettings(root, readText) {
  const read = async (name) => {
    try {
      // A file of the vault may hold anything: only an object of settings is taken.
      const found = JSON.parse(await readText(`${root}/.obsidian/${name}`));
      return found && typeof found === 'object' && !Array.isArray(found) ? found : {};
    } catch {
      return {};
    }
  };
  const daily = await read('daily-notes.json');
  const templates = await read('templates.json');
  const unique = await read('zk-prefixer.json');
  const word = (value, fallback) => (typeof value === 'string' && value ? value : fallback);
  const clean = (path) => insideVault(path).replace(/\.md$/i, '');
  return {
    daily: { folder: clean(daily.folder), format: word(daily.format, 'YYYY-MM-DD'), template: clean(daily.template) },
    templates: { folder: clean(templates.folder) || 'Templates', dateFormat: word(templates.dateFormat, 'YYYY-MM-DD'), timeFormat: word(templates.timeFormat, 'HH:mm') },
    unique: { folder: clean(unique.folder), format: word(unique.format, 'YYYYMMDDHHmm') },
  };
}

/** The note an embed names and the part of it: `Note#Heading`, `Note#^id`, or `#^id` for the note it is in. */
export function splitTarget(target) {
  const text = String(target ?? '');
  const hash = text.indexOf('#');
  return { title: (hash === -1 ? text : text.slice(0, hash)).trim(), part: hash === -1 ? '' : text.slice(hash + 1).trim() };
}

/**
 * The cache of notes shown inside others: each read once, read again when asked, the open note taken as it stands.
 * @param {{resolve: (title: string) => ?string, read: (path: string) => Promise<?object>, redraw: Function, live?: (path: string) => ?object[], limit?: number}} options
 */
export function embedLoader({ resolve, read, redraw, live = () => null, limit = 200 }) {
  // A path's blocks, null while it is first read, 'missing' or 'locked'.
  const cache = new Map();
  // The read whose answer counts, one for each path; a forgotten path drops the answer of the read before.
  const reading = new Map();

  const start = (path) => {
    const token = Symbol('read');
    reading.set(path, token);
    if (!cache.has(path)) cache.set(path, null);
    const settle = (next) => {
      if (reading.get(path) !== token) return;
      reading.delete(path);
      const before = cache.get(path);
      cache.delete(path);
      cache.set(path, next);
      for (const old of cache.keys()) {
        if (cache.size <= limit) break;
        if (!reading.has(old)) cache.delete(old);
      }
      if (before === null || before === undefined || JSON.stringify(before) !== JSON.stringify(next)) redraw();
    };
    let answer;
    try { answer = Promise.resolve(read(path)); } catch (error) { answer = Promise.reject(error); }
    answer.then((note) => settle(note ? (Array.isArray(note.blocks) ? note.blocks : 'missing') : 'locked'), () => settle('missing'));
  };

  const blocksOf = (path) => {
    const own = live(path);
    if (Array.isArray(own)) return own;
    if (!cache.has(path)) start(path);
    return cache.get(path);
  };

  return {
    /** Forgets one note, or every note, so the next showing reads it again. */
    forget(path) {
      if (path === undefined) {
        cache.clear();
        reading.clear();
      } else {
        cache.delete(path);
        reading.delete(path);
      }
    },
    /** Reads every note shown again, showing what it showed until the new text is in, and draws again only when one changed. */
    refresh() {
      for (const path of [...cache.keys()]) if (!reading.has(path)) start(path);
    },
    /** What an embed stands for, to see one shown inside itself: the note's path and the part, or null. */
    key(target) {
      const { title, part } = splitTarget(target);
      const path = resolve(title);
      return path ? `${path}#${part.toLowerCase()}` : null;
    },
    /** The blocks to show: null while reading, 'missing', 'locked', or 'no-part' when the note has no such heading or block. */
    content(target) {
      const { title, part } = splitTarget(target);
      const path = resolve(title);
      if (!path) return 'missing';
      const blocks = blocksOf(path);
      if (!Array.isArray(blocks)) return blocks;
      if (!part) return blocks;
      if (part.startsWith('^')) return blockContent(blocks, part.slice(1)) ?? 'no-part';
      // `Note#Chapter#Part` names the part under the chapter: the last heading is the one shown.
      return sectionBlocks(blocks, part.split('#').pop().trim()) ?? 'no-part';
    },
  };
}
