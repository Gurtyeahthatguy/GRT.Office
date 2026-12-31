/** How a sheet's window is laid out, shared by the writers of ODS and XLSX. */

const DEFAULT_SIZE = { rows: 24, cols: 96 };

/**
 * The first line a split window's main pane shows: the one right after the lines its top or left pane fills,
 * as when the window was split.
 */
export function paneStart(sheet, axis) {
  const split = sheet.split;
  const first = axis === 'rows' ? split.top : split.left;
  const span = axis === 'rows' ? split.y : split.x;
  const lines = sheet[axis] ?? {};
  const key = axis === 'rows' ? 'h' : 'w';
  let index = first;
  for (let filled = 0; filled < span && index < first + 100_000; index += 1) {
    const line = lines[index];
    filled += line?.hidden ? 0 : line?.[key] ?? DEFAULT_SIZE[axis];
  }
  return index;
}
