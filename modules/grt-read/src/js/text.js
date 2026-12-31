/** The words of a page as they read, from the pieces pdf.js gives. */

/** A page's text: pieces joined as they come, since pdf.js marks the spaces and the line ends itself. */
export const textOf = (content) => content.items.map((item) => (item.str ?? '') + (item.hasEOL ? '\n' : '')).join('');

/** Text as it is searched: ligatures as letters, any run of spaces as one. */
const plain = (text) => text.normalize('NFKC').replace(/\u00AD/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

/** A word cut at a line's end. */
const CUT = /(\p{L})[-\u00AD\u2010]\s*\n\s*(?=\p{Ll})/gu;

/** Whether a page has some words; one cut at a line's end is looked for whole, and with the hyphen it may have of its own. */
export function hasWords(text, query) {
  const needle = plain(query);
  return needle !== '' && [text, text.replace(CUT, '$1'), text.replace(CUT, '$1-')].some((each) => plain(each).includes(needle));
}
