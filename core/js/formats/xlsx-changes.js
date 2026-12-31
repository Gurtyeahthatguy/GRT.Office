/** Edit › Track Changes in XLSX, as LibreOffice and Excel keep them: a revision log under xl/revisions, with no names and no dates. */

import { kids, kid, tag, xmlDocument } from '../xml.js';
import { parseCell, columnLetters, toExcelFormula, fromExcelFormula } from './formulas.js';
import { readPart, relationships, relsXml } from './ooxml.js';

const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const REL_REVISION_HEADERS = `${REL}/revisionHeaders`;
export const REL_USER_NAMES = `${REL}/usernames`;
const REL_REVISION_LOG = `${REL}/revisionLog`;
const GUID = '{00000000-0000-0000-0000-000000000000}';
const NO_DATE = '1970-01-01T00:00:00Z';

const place = (row, col) => `${columnLetters(col)}${row + 1}`;

/** A cell of the log, as `oc` or `nc`: its formula or value written inline. */
function logCell(name, row, col, input) {
  const r = place(row, col);
  if (input?.f !== undefined) return tag(name, { r, t: 'n' }, tag('f', {}, toExcelFormula(input.f).replace(/^=/, '')));
  if (typeof input?.v === 'number') return tag(name, { r, t: 'n' }, tag('v', {}, String(input.v)));
  if (typeof input?.v === 'boolean') return tag(name, { r, t: 'b' }, tag('v', {}, input.v ? '1' : '0'));
  return tag(name, { r, t: 'inlineStr' }, tag('is', {}, tag('t', { 'xml:space': 'preserve' }, String(input?.v ?? ''))));
}

function readLogCell(node) {
  if (!node) return null;
  const f = kid(node, S, 'f')?.textContent;
  if (f) return { f: fromExcelFormula(f) };
  const t = node.getAttribute('t');
  if (t === 'inlineStr') {
    const text = [...node.getElementsByTagNameNS(S, 't')].map((x) => x.textContent).join('');
    return text === '' ? null : { v: text };
  }
  const v = kid(node, S, 'v')?.textContent;
  if (v === undefined || v === null || v === '') return null;
  if (t === 'b') return { v: v === '1' || v === 'true' };
  if (t === 'str' || t === 's') return { v };
  return Number.isFinite(Number(v)) ? { v: Number(v) } : { v };
}

/** A line or lines as Excel names them: `2:4` for rows, `B:D` for columns. */
const lineRef = (axis, at, count) => (axis === 'row' ? `${at + 1}:${at + count}` : `${columnLetters(at)}:${columnLetters(at + count - 1)}`);

function readLineRef(ref) {
  const rows = /^\$?(\d+):\$?(\d+)$/.exec(ref);
  if (rows) return { axis: 'row', at: Number(rows[1]) - 1, count: Number(rows[2]) - Number(rows[1]) + 1 };
  const cols = /^\$?([A-Z]{1,3}):\$?([A-Z]{1,3})$/i.exec(ref);
  if (cols) {
    const a = parseCell(`${cols[1]}1`).col;
    return { axis: 'col', at: a, count: parseCell(`${cols[2]}1`).col - a + 1 };
  }
  const [first, last] = ref.split(':').map((x) => parseCell(x));
  if (!first || !last) return null;
  // A whole row or column written as cells, such as A2:XFD2.
  return last.col >= 16383 ? { axis: 'row', at: first.row, count: last.row - first.row + 1 } : { axis: 'col', at: first.col, count: last.col - first.col + 1 };
}

/**
 * The revision parts of a workbook, and the relationships the workbook gives them; nothing when no change waits.
 * @param {(sheet: object) => number} sheetIdOf the workbook's sheetId of a document sheet
 */
export function xlsxChangeParts(document, sheetIdOf) {
  const items = document.changes?.items ?? [];
  if (!items.length) return { parts: [], rels: [] };
  const sheets = document.sheets ?? [];
  const byId = new Map(sheets.map((s) => [s.id, s]));
  let rId = 0;
  const log = [];
  for (const c of items) {
    const sheet = byId.get(c.sheet);
    if (!sheet) continue;
    const sId = String(sheetIdOf(sheet));
    if (c.type === 'content') {
      rId += 1;
      const now = sheet.cells?.[`${c.row},${c.col}`];
      const input = now && (typeof now.f === 'string' ? { f: now.f } : now.v !== undefined && now.v !== '' ? { v: now.v } : null);
      log.push(tag('rcc', { rId: String(rId), ua: 'false', sId },
        c.before ? logCell('oc', c.row, c.col, c.before) : null, logCell('nc', c.row, c.col, input)));
    } else if (c.type === 'insert') {
      rId += 1;
      log.push(tag('rrc', { rId: String(rId), ua: 'false', sId, eol: '0', ref: lineRef(c.axis, c.at, c.count), action: c.axis === 'row' ? 'insertRow' : 'insertCol' }));
    } else {
      // One line a deletion, as LibreOffice writes them, each with the cells it took.
      for (let k = 0; k < c.count; k += 1) {
        rId += 1;
        const gone = Object.entries(c.cells ?? {}).filter(([at]) => Number(at.split(',')[c.axis === 'row' ? 0 : 1]) === k).map(([at, input]) => {
          const [a, b] = at.split(',').map(Number);
          return tag('rcc', { rId: '0', ua: 'false', sId }, logCell('nc', c.axis === 'row' ? c.at : a, c.axis === 'row' ? b : c.at, input));
        });
        log.push(tag('rrc', { rId: String(rId), ua: 'false', sId, eol: '0', ref: lineRef(c.axis, c.at, 1), action: c.axis === 'row' ? 'deleteRow' : 'deleteCol' }, gone));
      }
    }
  }
  if (!log.length) return { parts: [], rels: [] };
  const headers = tag('headers', { xmlns: S, 'xmlns:r': R, guid: GUID },
    tag('header', { guid: GUID, dateTime: NO_DATE, userName: 'Unknown Author', 'r:id': 'rId1', minRId: '1', maxRId: String(rId), maxSheetId: String(sheets.length + 1) },
      tag('sheetIdMap', { count: String(sheets.length) }, sheets.map((s) => tag('sheetId', { val: String(sheetIdOf(s)) })))));
  return {
    parts: [
      { name: 'xl/revisions/revisionHeaders.xml', data: xmlDocument(headers), type: `${MAIN}.revisionHeaders+xml` },
      { name: 'xl/revisions/_rels/revisionHeaders.xml.rels', data: relsXml([{ id: 'rId1', type: REL_REVISION_LOG, target: 'revisionLog1.xml' }]) },
      { name: 'xl/revisions/revisionLog1.xml', data: xmlDocument(tag('revisions', { xmlns: S, 'xmlns:r': R }, log)), type: `${MAIN}.revisionLog+xml` },
      { name: 'xl/revisions/userNames.xml', data: xmlDocument(tag('users', { xmlns: S, 'xmlns:r': R, count: '0' })), type: `${MAIN}.userNames+xml` },
    ],
    rels: [
      { id: 'rIdUsers', type: REL_USER_NAMES, target: 'revisions/userNames.xml' },
      { id: 'rIdRevisions', type: REL_REVISION_HEADERS, target: 'revisions/revisionHeaders.xml' },
    ],
  };
}

/**
 * The changes a workbook's revision log holds, its sheets named by place as `#0`; null when it has none.
 * @param {Map<string, number>} placeOfSheetId a sheet's place by its workbook sheetId
 */
export function readXlsxChanges(pkg, headersPart, placeOfSheetId, losses) {
  const headers = headersPart ? readPart(pkg, headersPart, 'the revision headers') : null;
  if (!headers) return null;
  const rels = relationships(pkg, headersPart);
  const items = [];
  let next = 1;
  const sheetOf = (node) => {
    const at = placeOfSheetId.get(Number(node.getAttribute('sId')));
    return at === undefined ? null : `#${at}`;
  };
  for (const header of kids(headers.documentElement, S, 'header')) {
    const target = rels.get(header.getAttributeNS(R, 'id'));
    const log = target && !target.external ? readPart(pkg, target.target, 'a revision log') : null;
    if (!log) continue;
    for (const node of log.documentElement.children) {
      const sheet = sheetOf(node);
      if (!sheet || node.getAttribute('ua') === 'true') continue;
      if (node.localName === 'rcc') {
        const cell = kid(node, S, 'nc') ?? kid(node, S, 'oc');
        const at = cell && parseCell(cell.getAttribute('r') ?? '');
        if (at) items.push({ id: next++, type: 'content', sheet, row: at.row, col: at.col, before: readLogCell(kid(node, S, 'oc')) });
      } else if (node.localName === 'rrc') {
        const lines = readLineRef(node.getAttribute('ref') ?? '');
        const action = node.getAttribute('action') ?? '';
        if (!lines || !/^(insert|delete)(Row|Col)$/.test(action)) continue;
        if (action.startsWith('insert')) { items.push({ id: next++, type: 'insert', sheet, ...lines }); continue; }
        const cells = {};
        for (const gone of kids(node, S, 'rcc')) {
          const cell = kid(gone, S, 'nc');
          const at = cell && parseCell(cell.getAttribute('r') ?? '');
          const input = readLogCell(cell);
          if (!at || !input) continue;
          cells[lines.axis === 'row' ? `${at.row - lines.at},${at.col}` : `${at.row},${at.col - lines.at}`] = input;
        }
        const last = items[items.length - 1];
        if (last?.type === 'delete' && last.sheet === sheet && last.axis === lines.axis && last.at === lines.at) {
          for (const [k, input] of Object.entries(cells)) {
            const [a, b] = k.split(',').map(Number);
            last.cells[lines.axis === 'row' ? `${a + last.count},${b}` : `${a},${b + last.count}`] = input;
          }
          last.count += lines.count;
        } else items.push({ id: next++, type: 'delete', sheet, ...lines, cells });
      } else if (['rm', 'rsnm', 'ris', 'rcv', 'rcft', 'rdn', 'rqt', 'raf', 'rfmt'].includes(node.localName)) {
        losses?.add('Recorded changes that move cells, rename sheets or change formats, left out');
      }
    }
  }
  return { record: true, items };
}
