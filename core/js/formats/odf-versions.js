/** File › Versions in OpenDocument, as LibreOffice keeps them: each version a whole document in Versions/, listed in VersionList.xml, with no names and no dates. */

import { kids, attr, tag, xmlDocument, parseXml } from '../xml.js';
import { fromBase64 } from './odf.js';

const VL = 'http://openoffice.org/2001/versions-list';
const DC = 'http://purl.org/dc/elements/1.1/';
const NO_DATE = '1970-01-01T00:00:00';
export const VERSION_LIMITS = { count: 100, comment: 2000, bytes: 64 * 1024 * 1024 };

const isZip = (data) => data instanceof Uint8Array && data.length > 4 && data[0] === 0x50 && data[1] === 0x4b;

/** The versions a document keeps, each a comment and the ZIP of the document as it was. */
export function cleanVersions(list) {
  const out = [];
  let total = 0;
  for (const v of Array.isArray(list) ? list : []) {
    // A .grt file holds each version's bytes as base64, being JSON.
    let data = v?.data;
    if (typeof data === 'string' && data.length < VERSION_LIMITS.bytes * 1.4) { try { data = fromBase64(data); } catch { data = null; } }
    if (out.length >= VERSION_LIMITS.count || !isZip(data) || total + data.length > VERSION_LIMITS.bytes) continue;
    total += data.length;
    out.push({ comment: String(v.comment ?? '').slice(0, VERSION_LIMITS.comment), data });
  }
  return out;
}

/** The files a package gets for its versions: the list and each document, stored as they are, being ZIPs already. */
export function versionFiles(versions) {
  const kept = cleanVersions(versions);
  if (!kept.length) return [];
  const list = tag('VL:version-list', { 'xmlns:dc': DC, 'xmlns:VL': VL },
    kept.map((v, i) => tag('VL:version-entry', { 'VL:title': `Version${i + 1}`, 'VL:comment': v.comment, 'VL:creator': '', 'dc:date-time': NO_DATE })));
  return [
    { name: 'VersionList.xml', data: xmlDocument(list), mediaType: '' },
    ...kept.map((v, i) => ({ name: `Versions/Version${i + 1}`, data: v.data, mediaType: '', store: true })),
  ];
}

/** The versions a package keeps, in the order of its list; names and dates are left out, as GRT writes none. */
export function readVersions(source, losses) {
  if (typeof source === 'string' || !source?.has?.('VersionList.xml')) return [];
  let doc;
  try { doc = parseXml(source.text('VersionList.xml'), 'the list of versions'); } catch { losses?.add('The list of versions, which could not be read'); return []; }
  const out = [];
  let dropped = false;
  for (const entry of kids(doc.documentElement, VL, 'version-entry')) {
    const name = attr(entry, VL, 'title') ?? '';
    if (!/^Version\d{1,4}$/.test(name) || !source.has(`Versions/${name}`)) continue;
    if (attr(entry, VL, 'creator') || (attr(entry, DC, 'date-time') ?? NO_DATE) !== NO_DATE) dropped = true;
    out.push({ comment: attr(entry, VL, 'comment') ?? '', data: source.bytes(`Versions/${name}`) });
  }
  if (dropped) losses?.add('Names and dates on versions, left out');
  const kept = cleanVersions(out);
  if (kept.length < out.length) losses?.add('Versions past the first hundred, or too large, left out');
  return kept;
}
