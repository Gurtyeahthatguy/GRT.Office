/** Edit › Database › Advanced Settings and Tools › Table Filter: what Base keeps in the data source of content.xml, and what Tables does with it. */

/** The settings Tables honours, each with the name LibreOffice gives it in a .odb. */
export const ADVANCED = [
  { key: 'checkRequired', label: 'Form data input checks for required fields', setting: 'FormsCheckRequiredFields', default: true,
    hint: 'A form says which required field is empty before saving, rather than leaving it to the database.' },
  { key: 'appendAlias', label: 'Append the table alias name in SELECT statements', attribute: 'append-table-alias-name', default: false,
    hint: 'The query design gives each table its own name as an alias.' },
  { key: 'asBeforeAlias', label: 'Use keyword AS before table alias names', setting: 'GenerateASBeforeCorrelationName', default: false,
    hint: 'The query design writes FROM "Orders" AS "o" rather than FROM "Orders" "o".' },
  { key: 'crlf', label: 'End text lines with CR+LF', setting: 'PreferDosLikeLineEnds', default: false,
    hint: 'The SQL the query design writes ends its lines as Windows does.' },
];

// A file from outside is hostile: so many settings and no longer.
const LIMITS = { settings: 200, values: 100, value: 64 * 1024, patterns: 2000, attributes: 50 };

/** The settings of a database with nothing chosen yet. */
export function defaultSettings() {
  return {
    ...Object.fromEntries(ADVANCED.map((a) => [a.key, a.default])),
    hiddenTables: [],
    others: [],
    attributes: {},
  };
}

/** Settings as stored, anything unknown or of the wrong kind back at its default. */
export function cleanSettings(stored) {
  const out = defaultSettings();
  if (!stored || typeof stored !== 'object') return out;
  for (const a of ADVANCED) if (typeof stored[a.key] === 'boolean') out[a.key] = stored[a.key];
  if (Array.isArray(stored.hiddenTables)) out.hiddenTables = stored.hiddenTables.filter((p) => typeof p === 'string').slice(0, LIMITS.patterns);
  if (Array.isArray(stored.others)) out.others = stored.others.filter((o) => o && typeof o.name === 'string' && Array.isArray(o.values)).slice(0, LIMITS.settings);
  if (stored.attributes && typeof stored.attributes === 'object') {
    out.attributes = Object.fromEntries(Object.entries(stored.attributes).filter(([k, v]) => /^[a-z0-9-]{1,60}$/.test(k) && typeof v === 'string').slice(0, LIMITS.attributes));
  }
  return out;
}

/** Whether a LIKE pattern of Base's table filter takes a name, % any run of characters and _ any one, without a regular expression. */
export function likeMatch(pattern, name) {
  const p = [...pattern];
  const n = [...name];
  let i = 0;
  let j = 0;
  let star = -1;
  let mark = 0;
  while (j < n.length) {
    if (i < p.length && (p[i] === '_' || p[i] === n[j])) {
      i += 1;
      j += 1;
    } else if (i < p.length && p[i] === '%') {
      star = i;
      i += 1;
      mark = j;
    } else if (star !== -1) {
      i = star + 1;
      mark += 1;
      j = mark;
    } else {
      return false;
    }
  }
  while (i < p.length && p[i] === '%') i += 1;
  return i === p.length;
}

// Patterns with % cost more to match, so a hostile file gets only a few of them.
const WILD = { count: 10, length: 128 };

/** The tables a Base filter leaves out: Base writes names with the schema before them, PUBLIC for its own databases. */
export function hiddenBy(patterns, names) {
  if (!patterns?.length || patterns.includes('%') || patterns.includes('PUBLIC.%')) return [];
  const exact = new Set(patterns);
  const wild = patterns.filter((p) => /[%_]/.test(p) && p.length <= WILD.length).slice(0, WILD.count);
  const shows = (name) => exact.has(name) || exact.has(`PUBLIC.${name}`) || wild.some((p) => likeMatch(p, name) || likeMatch(p, `PUBLIC.${name}`));
  return names.filter((name) => !shows(name));
}

/** The filter Base reads back: every table still shown, by name, or all of them. */
export function filterOf(hidden, names) {
  const shown = names.filter((name) => !hidden.includes(name));
  return hidden.length && shown.length ? shown.map((name) => `PUBLIC.${name}`) : ['%'];
}

/** The fields a form leaves empty that the table needs, a counter key aside. */
export function missingRequired(columns, values) {
  return columns.filter((c) => c.notNull && (c.default === null || c.default === undefined) && !(c.primaryKey && /INT/i.test(c.type ?? '')))
    .filter((c) => values[c.name] === null || values[c.name] === undefined || values[c.name] === '')
    .map((c) => c.name);
}

/**
 * The data source a .odb describes, read into Tables' settings; what Tables does not use is kept to be written back.
 * @param {{attributes: Object<string, string>, settings: {name: string, type: string, list: boolean, values: string[]}[], filter: string[]}} source
 * @param {string[]} names the tables of the file
 */
export function settingsFromOdb(source, names = []) {
  const out = defaultSettings();
  if (!source) return out;
  const attributes = { ...source.attributes };
  for (const a of ADVANCED.filter((each) => each.attribute)) {
    if (a.attribute in attributes) out[a.key] = attributes[a.attribute] === 'true';
    delete attributes[a.attribute];
  }
  out.attributes = Object.fromEntries(Object.entries(attributes).filter(([k, v]) => /^[a-z0-9-]{1,60}$/.test(k) && typeof v === 'string').slice(0, LIMITS.attributes));
  const settings = (source.settings ?? []).slice(0, LIMITS.settings);
  for (const s of settings) {
    const known = ADVANCED.find((a) => a.setting === s.name);
    if (known) out[known.key] = s.values[0] === 'true';
    else if (!/^GRT/.test(s.name)) out.others.push({ name: s.name, type: s.type, list: Boolean(s.list), values: s.values.slice(0, LIMITS.values).map((v) => String(v).slice(0, LIMITS.value)) });
  }
  out.hiddenTables = hiddenBy((source.filter ?? []).slice(0, LIMITS.patterns), names);
  return out;
}

/** Tables' settings as the data source of a .odb: attributes, settings and the table filter; `extra` adds settings of GRT's own. */
export function settingsToOdb(settings, names = [], extra = []) {
  const s = cleanSettings(settings);
  const attributes = { 'is-table-name-length-limited': 'false', ...s.attributes };
  for (const a of ADVANCED.filter((each) => each.attribute)) attributes[a.attribute] = String(s[a.key]);
  attributes['max-row-count'] ??= '100';
  const list = ADVANCED.filter((a) => a.setting).map((a) => ({ name: a.setting, type: 'boolean', list: false, values: [String(s[a.key])] }));
  return {
    attributes,
    settings: [...list, ...s.others.filter((o) => !list.some((l) => l.name === o.name)), ...extra],
    filter: filterOf(s.hiddenTables, names),
  };
}
