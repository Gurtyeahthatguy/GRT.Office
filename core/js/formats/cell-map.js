/** A large sheet's cells kept in a Map while it is read, and given as the plain object the document format promises only when asked. */

/** A cell of a sheet's cells, whether they are a Map or a plain object. */
export const cellAt = (cells, at) => (cells instanceof Map ? cells.get(at) : cells[at]);

/** Puts a cell into a sheet's cells, whether they are a Map or a plain object. */
export function putCell(cells, at, cell) {
  if (cells instanceof Map) cells.set(at, cell); else cells[at] = cell;
}

/**
 * Makes a sheet read from a file carry its cells as a Map in `grtCells`, which Grid's model takes as it is;
 * `cells` turns into the plain object the first time anything reads it, and the Map is let go then.
 * @param {Object} sheet a sheet as a reader returns it, with a `cells` key already in place
 * @param {Map<string, Object>} map
 */
export function lazyCells(sheet, map) {
  const settle = (value) => {
    Object.defineProperty(sheet, 'cells', { value, writable: true, enumerable: true, configurable: true });
    sheet.grtCells = null;
  };
  Object.defineProperty(sheet, 'grtCells', { value: map, writable: true, enumerable: false, configurable: true });
  Object.defineProperty(sheet, 'cells', {
    enumerable: true,
    configurable: true,
    get() {
      const object = {};
      for (const [at, cell] of map) object[at] = cell;
      settle(object);
      return object;
    },
    set(value) { settle(value); },
  });
  return sheet;
}
