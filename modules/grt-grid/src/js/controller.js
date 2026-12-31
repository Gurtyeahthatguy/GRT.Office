/** Selection, navigation, editing. */

import { cleanSparklines, splitSource } from './sparklines.js';
import { cleanScenarios, inputsOf, overlap } from './scenarios.js';
import { AUTOFORMATS, partOf, keptLook } from './autoformat.js';
import { cleanTheme, themedStyles, sheetThemeStyles, SHEET_THEMES } from './themes.js';
import { cleanChanges, contentChanges, shiftChanges, changeAt, inputOf, deletedPlace } from './changes.js';
import { Engine } from './engine/recalc.js';
import { UndoStack } from './core/undo.js';
import { parseInput, currencyFormat, formatValue, isTimeFormat, typedMoment } from './format.js';
import { DEFAULT_IMPLIED } from './engine/implied.js';
import { a1, key, columnName, parseKey, ROW_COUNT, COL_COUNT } from './references.js';
import { parseCsv, toCsv, coerce, sniff } from './core/csv.js';
import { cleanVersions } from './core/formats/odf-versions.js';
import { normalisePrint, groupDepth, cleanDatabases, DATABASE_NAME, cleanLanguage, Sheet, DEFAULT_STYLES, cleanForms, cleanSplit } from './model.js';
import { ERROR } from './engine/values.js';
import { cleanLook, sameLook, SIDES } from './core/formats/cell-look.js';
import { ConditionalLooks, validate, validationAt, listOptions } from './conditions.js';
import {
  currentRegion, looksLikeHeader, sortPermutation, filteredRows, duplicateRows, splitText, seriesValues, groupBreaks, criteriaTest, shownText,
} from './data.js';
import { computePivot, readSource } from './pivot.js';
import { newSlicer, cleanSlicers } from './slicers.js';
import { recordRows, trimmed, splitValues } from './cleaning.js';
import { SHEET_VIEW_LIMITS, newViewId, noteOrder, movesBack, movesAgain } from './sheet-views.js';
import { seekGoal, solveModel } from './whatif.js';
import { breach, REFUSALS } from './protect.js';
import { traceArrows, invalidCells } from './detective.js';

/** One step of indent: a cell's indent counts levels, as Calc's and Excel's do. */
const INDENT_STEP = 1;

/**
 * A number format with one digit more or fewer after the point, in each of its parts; General becomes 0.0, quoted text is left alone.
 * @param {?string} format
 */
export function decimalsChanged(format, by) {
  if (!format || /^general$/i.test(format)) return by > 0 ? '0.0' : format;
  return format.split(';').map((part) => {
    // The last run of digit places outside quotes and brackets is the number's.
    let plain = part.replace(/"[^"]*"|\[[^\]]*\]|\\./g, (m) => ' '.repeat(m.length));
    // In scientific notation the digits after E are the exponent's.
    const exponent = plain.search(/[Ee][+-]/);
    if (exponent >= 0) plain = plain.slice(0, exponent);
    const match = /[0#?](?:[0#?,]*)(\.([0#?]*))?(?![\s\S]*[0#?])/.exec(plain);
    if (!match) return part;
    const decimals = match[2]?.length ?? 0;
    const wanted = Math.max(0, Math.min(15, decimals + by));
    const end = match.index + match[0].length;
    const start = match[1] ? match.index + match[0].length - match[1].length : end;
    return `${part.slice(0, start)}${wanted ? `.${'0'.repeat(wanted)}` : ''}${part.slice(end)}`;
  }).join(';');
}

export class SheetController {
  /**
   * @param {import('./model.js').GridModel} model
   * @param {{onChange?: Function}} options
   */
  constructor(model, options = {}) {
    this.model = model;
    this.engine = new Engine(model);
    this.undo = new UndoStack(model);
    this.onChange = options.onChange ?? (() => {});

    /** The cell the keyboard acts on. */
    /** How the sheet is shown, not saved with it: formulas instead of results, grid lines, the active row and column, values by kind. */
    this.view = { formulas: false, gridlines: true, crosshair: false, values: false, comments: false, hiddenMarks: false, pageBreaks: false };
    this.active = { row: 0, col: 0 };
    /**
     * The other corner of the selected block; equal to `active` when single.
     */
    this.anchor = { row: 0, col: 0 };
    /** Text being typed, or null when not editing. */
    this.editing = null;
    /**
     * What the cell said when the edit began, so an untouched edit writes
     * nothing.
     */
    this.editingOrigin = null;

    /** Whether changes are checked against the protections; off only while one is set or taken off. */
    this.guarding = true;
    /** Read-only, as Calc's Edit Mode turned off: kept for this session, not saved. */
    this.readOnly = false;
    /** Other sheets selected with the active one, which take the same changes. */
    this.grouped = new Set();
    /** Which cells of the selection count, or null for all of them. */
    this.only = null;

    this.engine.recalculateAll();
    this.computeFiltered();
  }

  get sheet() {
    return this.model.sheet;
  }

  get sheetId() {
    return this.model.sheet.id;
  }

  // Selection

  get selection() {
    return {
      top: Math.min(this.active.row, this.anchor.row),
      bottom: Math.max(this.active.row, this.anchor.row),
      left: Math.min(this.active.col, this.anchor.col),
      right: Math.max(this.active.col, this.anchor.col),
    };
  }

  /**
   * Narrows the selection to some of its cells, as Calc's Select Visible Rows Only and Select Unprotected Cells do;
   * copying, clearing and formatting then touch only those, until the selection moves.
   * @param {?'rows'|'cols'|'unprotected'} only
   */
  narrowSelection(only) {
    this.commitEdit();
    this.only = only;
    this.onChange({ selection: true });
  }

  /** Whether a cell is one of those selected, the narrowing counted. */
  inSelection(row, col) {
    const { top, bottom, left, right } = this.selection;
    if (row < top || row > bottom || col < left || col > right) return false;
    return this.keeps(row, col);
  }

  /** Whether the narrowing of the selection keeps a cell. */
  keeps(row, col) {
    if (this.only === 'rows') return !this.sheet.isHidden('row', row) && !this.sheet.filtered.has(row);
    if (this.only === 'cols') return !this.sheet.isHidden('col', col);
    if (this.only === 'unprotected') return !this.cellLocked(row, col) || !this.sheet.protection;
    return true;
  }

  get selectionIsSingle() {
    return this.active.row === this.anchor.row && this.active.col === this.anchor.col;
  }

  /** The address shown in the name box: `A1` or `A1:C4`. */
  get selectionLabel() {
    const { top, bottom, left, right } = this.selection;
    return this.selectionIsSingle ? a1(top, left) : `${a1(top, left)}:${a1(bottom, right)}`;
  }

  select(row, col, { extend = false } = {}) {
    this.commitEdit();
    this.active = { row: Math.max(0, row), col: Math.max(0, col) };
    if (!extend) this.anchor = { ...this.active };
    this.only = null;
    this.onChange({ selection: true });
  }

  selectRange(top, left, bottom, right) {
    this.commitEdit();
    this.active = { row: top, col: left };
    this.anchor = { row: bottom, col: right };
    this.only = null;
    this.onChange({ selection: true });
  }

  /** Selects a whole column, as clicking its header does. */
  selectColumn(col, rows = this.reach('row')) {
    this.selectRange(0, col, rows, col);
  }

  /** How far selecting a whole row or column goes: past everything the sheet holds, a thousand at least. */
  reach(axis) {
    const bounds = this.sheet.usedBounds();
    return Math.max(999, (axis === 'row' ? bounds?.bottom : bounds?.right) ?? 0);
  }

  selectRow(row, cols = this.reach('col')) {
    this.selectRange(row, 0, row, cols);
  }

  /** Moves the active cell. */
  move(rowDelta, colDelta, { extend = false, jump = false } = {}) {
    this.commitEdit();

    let { row, col } = this.active;

    if (jump) {
      ({ row, col } = this.edgeFrom(row, col, rowDelta, colDelta));
    } else {
      row = Math.max(0, row + rowDelta);
      col = Math.max(0, col + colDelta);
    }

    this.active = { row, col };
    if (!extend) this.anchor = { ...this.active };
    this.only = null;
    this.onChange({ selection: true });
    return this.active;
  }

  /** Where Ctrl+arrow lands. */
  edgeFrom(row, col, rowDelta, colDelta) {
    if (rowDelta === 0 && colDelta === 0) return { row, col };

    const filled = (r, c) => this.sheet.cell(r, c) !== null;
    const bounds = this.sheet.usedBounds();
    const limit = ROW_COUNT;

    const beyond = (r, c) => {
      if (r < 0 || c < 0) return true;
      if (!bounds) return true;
      return r > bounds.bottom + 1 || c > bounds.right + 1;
    };

    let r = row;
    let c = col;

    const runningThroughData = filled(r + rowDelta, c + colDelta);

    for (let i = 0; i < limit; i += 1) {
      const nextRow = r + rowDelta;
      const nextCol = c + colDelta;
      if (beyond(nextRow, nextCol)) break;

      if (runningThroughData) {
        if (!filled(nextRow, nextCol)) break;
        r = nextRow;
        c = nextCol;
      } else {
        r = nextRow;
        c = nextCol;
        if (filled(r, c)) break;
      }
    }

    return { row: Math.max(0, r), col: Math.max(0, c) };
  }

  // Editing

  /** The text the formula bar shows: the formula if there is one. */
  get activeText() {
    if (this.editing !== null) return this.editing;
    const { row, col } = this.active;
    const formula = this.sheet.formulaAt(row, col);
    if (formula && this.formulaHidden(row, col)) return '';
    if (formula) return formula;
    const value = this.sheet.valueAt(row, col);
    if (value === null) return '';
    // Text that would be read as a number or a formula is shown with its apostrophe, so editing keeps it text.
    if (typeof value === 'string' && parseInput(value).value !== value) return `'${value}`;
    // A date is edited as a date, not as the number of its day.
    return typedMoment(value, this.formatOfStyle(this.sheet.cell(row, col)?.s ?? null)) ?? String(value);
  }

  /** Starts editing, optionally with a first character. */
  beginEdit(initial = null) {
    if (this.editing === null) {
      const refusal = this.editRefusal(this.active.row, this.active.col);
      if (refusal) {
        this.onChange({ refused: refusal });
        return null;
      }
    }
    if (this.editing === null) this.editingOrigin = this.activeText;
    this.editing = initial ?? this.editing ?? this.editingOrigin;
    this.onChange({ editing: true });
    return this.editing;
  }

  /** The edit buffer now says this. */
  updateEdit(text) {
    if (this.editing === null) this.editingOrigin = this.activeText;
    this.editing = String(text ?? '');
  }

  cancelEdit() {
    if (this.editing === null) return false;
    this.editing = null;
    this.editingOrigin = null;
    this.onChange({ editing: false });
    return true;
  }

  /** Writes what was typed into the cell. */
  commitEdit() {
    if (this.editing === null) return false;

    const text = this.editing;
    const unchanged = text === this.editingOrigin;
    this.editing = null;
    this.editingOrigin = null;

    if (unchanged) {
      this.onChange({ editing: false });
      return false;
    }

    const corrected = this.correct ? this.correct(text) : text;
    this.setCell(this.active.row, this.active.col, corrected);
    this.lastAction = { name: 'type', args: [corrected] };
    return true;
  }

  /**
   * Puts text in a cell, deciding whether it is a formula, a number or a
   * label.
   */
  setCell(row, col, text) {
    const parsed = this.readTyped(this.sheet, row, col, text);
    // A value a rule refuses is not written when the rule says stop; the caller is told either way.
    const rule = parsed.kind === 'formula' ? null : validationAt(this.sheet, row, col);
    if (rule) {
      const verdict = validate(rule, parsed.kind === 'blank' ? null : parsed.value, row, col, this.sheet, this.engine);
      if (!verdict.ok) {
        parsed.refused = rule.error ?? { style: 'stop' };
        if ((rule.error?.style ?? 'stop') === 'stop') {
          this.onChange({ refused: parsed.refused });
          return parsed;
        }
      }
    }

    this.record(() => {
      if (parsed.kind === 'blank') this.engine.clearContent(this.sheetId, row, col);
      else if (parsed.kind === 'formula') {
        this.engine.setFormula(this.sheetId, row, col, parsed.value);
        this.imply(row, col);
      } else this.engine.setValue(this.sheetId, row, col, parsed.value);

      if (parsed.percent) this.showPercent(row, col);
      if (parsed.format) this.showMoment(this.sheet, row, col, parsed.format);
    });
    if (parsed.refused) this.onChange({ refused: parsed.refused, written: true });

    return parsed;
  }

  /** What a typed text is in a cell: a date stays the text it is where the cell is formatted as text or its rule lists texts. */
  readTyped(sheet, row, col, text) {
    const parsed = parseInput(text);
    if (!parsed.format) return parsed;
    const asText = this.formatOfStyle(sheet.cell(row, col)?.s ?? null)?.trim() === '@' || validationAt(sheet, row, col)?.type === 'list';
    return asText ? { kind: 'value', value: String(text).trim() } : parsed;
  }

  /** A date or an hour typed into a cell with no number format shows as it was typed. */
  showMoment(sheet, row, col, format) {
    const id = sheet.cell(row, col)?.s ?? null;
    const has = this.formatOfStyle(id);
    if (has && !/^\s*general\s*$/i.test(has)) return;
    sheet.set(row, col, { s: this.styleFor({ ...(id ? this.model.styles[id] ?? {} : {}), format }, id) });
  }

  /** A percentage typed into a cell shows as one, in the look the cell has. */
  showPercent(row, col) {
    const id = this.sheet.cell(row, col)?.s ?? null;
    const before = id ? this.model.styles[id] ?? {} : {};
    if (before.format?.includes('%')) return;
    this.sheet.set(row, col, { s: id ? this.styleFor({ ...before, format: '0.00%' }, id) : 'percent' });
  }

  /** A formula typed into a cell with no number format gives it the one its result implies, as Calc shows =TODAY() as a date. */
  imply(row, col) {
    const id = this.sheet.cell(row, col)?.s ?? null;
    const before = id ? this.model.styles[id] ?? {} : {};
    if (before.format && !/^\s*general\s*$/i.test(before.format)) return;
    const currency = currencyFormat();
    const format = this.engine.impliedFormat(this.sheetId, row, col, { ...DEFAULT_IMPLIED, currency: `${currency};[RED]-${currency}` });
    if (format) this.sheet.set(row, col, { s: this.styleFor({ ...before, format }, id) });
  }

  /** Writes into a cell of any sheet as typing does; a form control's way to change its linked cell. */
  setCellOn(sheetId, row, col, text) {
    if (sheetId === this.sheetId) return this.setCell(row, col, text);
    const target = this.model.sheetById(sheetId);
    const parsed = target ? this.readTyped(target, row, col, text) : parseInput(text);
    this.record(() => {
      if (parsed.kind === 'blank') this.engine.clearContent(sheetId, row, col);
      else if (parsed.kind === 'formula') this.engine.setFormula(sheetId, row, col, parsed.value);
      else this.engine.setValue(sheetId, row, col, parsed.value);
      if (parsed.format) this.showMoment(target, row, col, parsed.format);
    });
    return parsed;
  }

  /** File › Wizards › Euro Converter: amounts in a former currency turned to euros, or back, rounded to cents and given the new currency's format. */
  convertCurrency({ rate, toEuro = true, format, scope = 'selection', only = null }) {
    if (!(rate > 0)) return 0;
    const area = scope === 'selection' ? this.selection : null;
    const sheets = scope === 'document' ? this.model.sheets : [this.sheet];
    let count = 0;
    this.record(() => {
      for (const sheet of sheets) {
        for (const [at, cell] of [...sheet.cells]) {
          const { row, col } = parseKey(at);
          if (area && (row < area.top || row > area.bottom || col < area.left || col > area.right)) continue;
          // Formulas follow the amounts they read, so only typed amounts change.
          if (cell.f !== undefined || typeof cell.v !== 'number') continue;
          if (sheet === this.sheet && !this.keeps(row, col)) continue;
          const id = cell.s ?? null;
          if (only && !only(this.formatOfStyle(id))) continue;
          this.engine.setValue(sheet.id, row, col, Math.round((toEuro ? cell.v / rate : cell.v * rate) * 100) / 100);
          sheet.set(row, col, { s: this.styleFor({ ...(id ? this.model.styles[id] ?? {} : {}), format }, id) });
          count += 1;
        }
      }
      this.model.dirty = true;
    });
    return count;
  }

  /** File › Versions › Save New Version: the document's ZIP as it is now, kept with a comment; versions stay out of undo. */
  addVersion(comment, data) {
    if (this.readOnly) { this.onChange({ refused: REFUSALS.readOnly }); return false; }
    this.model.versions = cleanVersions([...this.model.versions, { comment, data }]);
    this.model.dirty = true;
    this.onChange({ edited: true });
    return true;
  }

  removeVersion(index) {
    if (this.readOnly || !this.model.versions[index]) return false;
    this.model.versions = this.model.versions.filter((_, i) => i !== index);
    this.model.dirty = true;
    this.onChange({ edited: true });
    return true;
  }

  /** File › Versions › Restore: the document as a version holds it, in one step undo takes back. */
  restoreVersion(document) {
    return this.record(() => {
      const kept = this.model.versions;
      this.model.load(document);
      this.model.versions = kept;
      this.model.dirty = true;
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.computeFiltered();
      this.active = { row: 0, col: 0 };
      this.anchor = { row: 0, col: 0 };
    });
  }

  /** Form › Open in Design Mode and Automatic Control Focus, kept with the document. */
  setFormOption(name, on) {
    if (!['openInDesign', 'autoFocus'].includes(name)) return;
    this.record(() => { this.model.formOptions[name] = Boolean(on); this.model.dirty = true; });
  }

  /** Form › Form Properties: the active sheet's forms, each a name and the cells its records come from. */
  setForms(forms) {
    this.record(() => { this.sheet.forms = cleanForms(forms); this.model.dirty = true; });
  }

  /** Empties every cell in the selection. */
  clearSelection() {
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) if (this.keeps(row, col)) this.engine.clearContent(this.sheetId, row, col);
      }
    });
  }

  // Comments

  noteAt(row, col) {
    const note = this.sheet.cell(row, col)?.n;
    return typeof note === 'string' && note !== '' ? note : null;
  }

  /** Gives the active cell a comment; empty text takes it away. */
  setNote(text, { row = this.active.row, col = this.active.col } = {}) {
    const clean = String(text ?? '').slice(0, 100_000);
    this.record(() => {
      this.sheet.set(row, col, { n: clean.trim() === '' ? null : clean });
      this.model.dirty = true;
    });
  }

  /** Takes the comments off every selected cell, or off every cell of the sheet. */
  deleteNotes({ everywhere = false } = {}) {
    const { top, bottom, left, right } = everywhere ? { top: 0, bottom: Infinity, left: 0, right: Infinity } : this.selection;
    this.record(() => {
      for (const [at, cell] of [...this.sheet.cells]) {
        const [row, col] = at.split(',').map(Number);
        if (cell.n && row >= top && row <= bottom && col >= left && col <= right) this.sheet.set(row, col, { n: null });
      }
      this.model.dirty = true;
    });
  }

  linkAt(row, col) {
    const link = this.sheet.cell(row, col)?.l;
    return typeof link === 'string' && link !== '' ? link : null;
  }

  /** Gives the active cell a link and, when given, the text it shows; an empty address takes the link away. */
  setLink(href, text = null, { row = this.active.row, col = this.active.col } = {}) {
    this.record(() => {
      const shown = text ?? this.sheet.valueAt(row, col);
      if (text !== null && text !== '' && !this.sheet.formulaAt(row, col)) this.engine.setValue(this.sheetId, row, col, text);
      else if ((shown === null || shown === '') && href) this.engine.setValue(this.sheetId, row, col, href);
      this.sheet.set(row, col, { l: href ? String(href).trim() : null });
      this.model.dirty = true;
    });
  }

  /** Marks the selected cells to be covered in a redacted copy, or uncovers them when all are. */
  toggleRedact() {
    const { top, bottom, left, right } = this.selection;
    let all = true;
    for (let row = top; row <= bottom && all; row += 1) for (let col = left; col <= right; col += 1) if (!this.sheet.cell(row, col)?.rd) { all = false; break; }
    this.record(() => {
      for (let row = top; row <= bottom; row += 1) for (let col = left; col <= right; col += 1) this.sheet.set(row, col, { rd: !all });
      this.model.dirty = true;
    });
  }

  /** Shows the active cell's comment all the time, or only when the pointer is on the cell. */
  setNoteShown(shown) {
    const { row, col } = this.active;
    if (!this.noteAt(row, col)) return;
    this.record(() => {
      this.sheet.set(row, col, { ns: shown });
      this.model.dirty = true;
    });
  }

  applyStyleTo(row, col, style) {
    this.sheet.set(row, col, { s: style });
    this.model.dirty = true;
  }

  /** Applies a named style to everything selected. */
  applyStyle(style) {
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) {
          this.sheet.set(row, col, { s: style === 'normal' ? null : style });
        }
      }
      this.model.dirty = true;
    });
  }

  // Formatting

  /**
   * Changes how the selected cells look; each keeps its named style underneath.
   * @param {Object|Function} change fields to set, or (look, row, col) => the new look
   */
  formatCells(change, area = this.selection) {
    this.record(() => {
      for (let row = area.top; row <= area.bottom; row += 1) {
        for (let col = area.left; col <= area.right; col += 1) {
          if (!this.keeps(row, col)) continue;
          const id = this.sheet.cell(row, col)?.s ?? null;
          const before = id ? this.model.styles[id] ?? {} : {};
          const look = typeof change === 'function' ? change(before, row, col) : { ...before, ...change };
          this.sheet.set(row, col, { s: this.styleFor(look, id) });
        }
      }
      this.model.dirty = true;
    });
  }

  /** The style that gives a look, made the first time; it remembers the named style it was built on. */
  styleFor(look, fromId = null) {
    const from = fromId ? this.model.styles[fromId] : null;
    const parent = from?.name ? fromId : from?.parent ?? null;
    const clean = cleanLook(look);
    if (parent && sameLook(clean, this.model.styles[parent])) return parent;
    if (!parent && Object.keys(clean).length === 0) return null;
    const wanted = parent ? { ...clean, parent } : clean;
    const json = JSON.stringify(wanted);
    for (const [id, style] of Object.entries(this.model.styles)) if (!style.name && JSON.stringify(style) === json) return id;
    let n = Object.keys(this.model.styles).length + 1;
    while (this.model.styles[`look-${n}`]) n += 1;
    this.model.styles[`look-${n}`] = wanted;
    return `look-${n}`;
  }

  /**
   * Sums the numbers above the active cell, or to its left when there are none above, as LibreOffice's AutoSum does;
   * with a range of numbers selected, the sum goes in the cell below it.
   */
  autoSum() {
    const { top, bottom, left, right } = this.selection;
    const numeric = (row, col) => typeof this.engine.valueAt(this.sheetId, row, col) === 'number';
    let at = { row: this.active.row, col: this.active.col };
    if (bottom > top && left === right) at = { row: bottom + 1, col: left };
    let first = at.row - 1;
    while (first >= 0 && numeric(first, at.col)) first -= 1;
    let formula = null;
    if (first < at.row - 1) formula = `=SUM(${a1(first + 1, at.col)}:${a1(at.row - 1, at.col)})`;
    else {
      let start = at.col - 1;
      while (start >= 0 && numeric(at.row, start)) start -= 1;
      if (start < at.col - 1) formula = `=SUM(${a1(at.row, start + 1)}:${a1(at.row, at.col - 1)})`;
    }
    if (!formula) return false;
    this.setCell(at.row, at.col, formula);
    this.select(at.row, at.col);
    return true;
  }

  /** A number format over the selection, such as currency or percent. */
  setNumberFormat(format) {
    this.formatCells((look) => ({ ...look, format }));
  }

  /** Add or Delete Decimal Place: one more or one fewer digit after the point, in every part of each cell's format. */
  changeDecimals(by) {
    this.formatCells((look) => ({ ...look, format: decimalsChanged(look.format ?? null, by) }));
  }

  /** Increase or Decrease Indent, a step at a time, as Calc's buttons do. */
  changeIndent(by) {
    this.formatCells((look) => {
      const indent = Math.max(0, Math.min(15 * INDENT_STEP, (look.indent ?? 0) + by * INDENT_STEP));
      const out = { ...look, indent };
      if (!indent) delete out.indent;
      return out;
    });
  }

  /** Turns bold, italic, underline or strike on over the selection, or off when every cell has it. */
  toggleLook(field) {
    const { top, bottom, left, right } = this.selection;
    let all = true;
    for (let row = top; row <= bottom && all; row += 1) {
      for (let col = left; col <= right && all; col += 1) all = Boolean(this.styleAt(row, col)[field]);
    }
    // Single and double underline are one choice, as in Calc.
    const other = { underline: 'double', double: 'underline' }[field];
    this.formatCells((look) => ({ ...look, [field]: !all, ...(other && !all ? { [other]: false } : {}) }));
  }

  /**
   * Goal Seek: the value of the variable cell that makes the formula cell give the target.
   * The cells are left as they were; keepValue() writes the answer.
   */
  goalSeek({ formula, variable, target }) {
    if (!this.sheet.formulaAt(formula.row, formula.col)) return { error: 'The formula cell holds no formula' };
    if (this.sheet.formulaAt(variable.row, variable.col)) return { error: 'The variable cell must hold a value, not a formula' };
    const before = this.sheet.valueAt(variable.row, variable.col);
    const start = typeof before === 'number' ? before : 0;
    const dirty = this.model.dirty;
    const read = (x) => {
      this.engine.setValues(this.sheetId, [{ ...variable, value: x }]);
      return this.sheet.valueAt(formula.row, formula.col);
    };
    try {
      return seekGoal(read, start, target);
    } finally {
      this.putBack([{ ...variable, value: before }], dirty);
    }
  }

  /**
   * Solver: tries values in the variable cells, then puts back what was there.
   * @param {{objective: {row: number, col: number}, goal: string, target?: number, variables: {row: number, col: number}[],
   *   constraints: {cell: {row: number, col: number}, op: string, rhs: number}[], nonNegative?: boolean, integer?: boolean,
   *   engine?: string, seconds?: number}} spec
   */
  solve(spec) {
    const { objective, variables, constraints } = spec;
    if (variables.length === 0) return { error: 'Name the cells Solver may change' };
    if (variables.length > 200) return { error: 'Solver changes at most 200 cells' };
    if (constraints.length > 500) return { error: 'Solver takes at most 500 limiting conditions' };
    if (variables.some((v) => this.sheet.formulaAt(v.row, v.col))) return { error: 'The cells Solver changes must hold values, not formulas' };
    const index = (cell) => variables.findIndex((v) => v.row === cell.row && v.col === cell.col);
    const integers = new Set(spec.integer ? variables.map((_, j) => j) : []);
    const binaries = new Set();
    const limits = [];
    const sides = [];
    for (const k of constraints) {
      if (k.op === 'int' || k.op === 'bin') {
        const j = index(k.cell);
        if (j < 0) return { error: 'Integer and binary conditions go on the cells Solver changes' };
        (k.op === 'int' ? integers : binaries).add(j);
        continue;
      }
      if (!Number.isFinite(k.rhs)) return { error: 'Each condition needs a number to compare with' };
      limits.push({ index: sides.length, op: k.op, rhs: k.rhs });
      sides.push(k.cell);
    }
    const before = variables.map((v) => ({ ...v, value: this.sheet.valueAt(v.row, v.col) }));
    const dirty = this.model.dirty;
    const number = (row, col) => {
      const value = this.sheet.valueAt(row, col);
      return typeof value === 'number' && Number.isFinite(value) ? value : null;
    };
    const evaluate = (x) => {
      this.engine.setValues(this.sheetId, variables.map((v, j) => ({ ...v, value: x[j] })));
      return { objective: number(objective.row, objective.col), lhs: sides.map((c) => number(c.row, c.col)) };
    };
    try {
      const result = solveModel({
        start: before.map((b) => (typeof b.value === 'number' ? b.value : 0)),
        evaluate, constraints: limits, goal: spec.goal, target: spec.target,
        integers, binaries, nonNegative: !!spec.nonNegative, engine: spec.engine ?? 'auto', seconds: spec.seconds ?? 10,
      });
      return { ...result, variables };
    } finally {
      this.putBack(before, dirty);
    }
  }

  /** Writes the values a search found, as one step to undo. */
  keepValues(cells) {
    this.record(() => this.engine.setValues(this.sheetId, cells));
  }

  /** Puts trial cells back as they were, without a step to undo. */
  putBack(cells, dirty) {
    this.engine.setValues(this.sheetId, cells);
    this.model.dirty = dirty;
    this.looks = null;
  }

  /** Changes the case of the text in the selected cells; numbers and formulas stay as they are. */
  changeTextCase(change) {
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) {
          const cell = this.sheet.cell(row, col);
          if (!cell || cell.f || typeof cell.v !== 'string' || /^#[A-Z/0!?]+[!?A]?$/.test(cell.v)) continue;
          const next = change(cell.v);
          if (next !== cell.v) this.engine.setValue(this.sheetId, row, col, next);
        }
      }
    });
  }

  /** The number format a style shows, its own or the one it inherits. */
  formatOfStyle(id) {
    for (let at = id, steps = 0; at && steps < 20; steps += 1) {
      const style = this.model.styles[at];
      if (!style) return null;
      if (style.format) return style.format;
      at = style.parent ?? null;
    }
    return null;
  }

  /** The look of a cell, from its style. */
  styleAt(row, col) {
    const id = this.sheet.cell(row, col)?.s;
    return id ? this.model.styles[id] ?? {} : {};
  }

  /**
   * Draws borders over the selection: around it, inside it, everywhere, on one side, or none.
   * @param {'outline'|'inner'|'all'|'none'|'top'|'bottom'|'left'|'right'} where
   */
  setBorders(where, border = { style: 'solid', width: 1, color: '#000000' }) {
    const area = this.selection;
    this.formatCells((look, row, col) => {
      const borders = { ...(look.borders ?? {}) };
      const edge = { top: row === area.top, bottom: row === area.bottom, left: col === area.left, right: col === area.right };
      for (const side of SIDES) {
        const on = where === 'all' || where === side && edge[side] || where === 'outline' && edge[side] || where === 'inner' && !edge[side];
        if (where === 'none') delete borders[side];
        else if (on) borders[side] = { ...border };
      }
      return { ...look, borders };
    }, area);
  }

  /** Takes off what was set by hand, leaving each cell's named style. */
  clearDirectFormatting() {
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) {
          const id = this.sheet.cell(row, col)?.s;
          if (!id) continue;
          const style = this.model.styles[id];
          this.sheet.set(row, col, { s: style?.name ? id : style?.parent ?? null });
        }
      }
      this.model.dirty = true;
    });
  }

  /** The named style under a cell's look. */
  namedStyleAt(row, col) {
    const id = this.sheet.cell(row, col)?.s;
    const style = id ? this.model.styles[id] : null;
    return style?.name ? id : style?.parent ?? 'normal';
  }

  /** A named style from the active cell's look, applied to the selection. */
  newStyle(name) {
    const id = `named-${name.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}`;
    const look = cleanLook(this.styleAt(this.active.row, this.active.col));
    this.record(() => {
      this.model.styles[id] = { ...look, name };
    });
    this.applyStyle(id);
    return id;
  }

  /** Gives a named style the active cell's look; every cell using it changes. */
  updateStyle(id) {
    const style = this.model.styles[id];
    if (!style?.name) return;
    const look = cleanLook(this.styleAt(this.active.row, this.active.col));
    this.record(() => {
      this.model.styles[id] = { ...look, name: style.name };
      this.model.dirty = true;
    });
  }

  /** The named style of the active cell, Default when it has none. */
  get activeStyle() {
    return this.sheet.cell(this.active.row, this.active.col)?.s ?? 'normal';
  }

  /** The named styles, for the list to choose from. */
  get namedStyles() {
    return Object.entries(this.model.styles).filter(([, style]) => style.name).map(([id, style]) => ({ id, name: style.name }));
  }

  // Pivot tables

  /** The pivot table whose results cover a cell of the sheet in view. */
  pivotAt(row, col) {
    return this.sheet.pivots.find((p) => p.area && row >= p.area.top && row <= p.area.bottom && col >= p.area.left && col <= p.area.right) ?? null;
  }

  /** The cells a pivot table would fill, worked out from its source now. */
  pivotResult(pivot, sheetId = this.sheetId) {
    const source = readSource(pivot.source, this.engine, sheetId);
    return source.error ? { error: source.error } : computePivot(pivot, source);
  }

  /** Whether writing a pivot table's results at a corner would cover cells that hold something else. */
  pivotCovers(result, corner, sheet = this.sheet, own = null) {
    for (let r = 0; r < result.cells.length; r += 1) {
      for (let c = 0; c < result.cells[r].length; c += 1) {
        const row = corner.row + r;
        const col = corner.col + c;
        const inOwn = own && row >= own.top && row <= own.bottom && col >= own.left && col <= own.right;
        if (!inOwn && sheet.cell(row, col)?.v !== undefined) return true;
      }
    }
    return false;
  }

  /** The named styles pivot tables use, made the first time, as LibreOffice names them. */
  pivotStyles() {
    this.model.styles['pivot-category'] ??= { name: 'Pivot Table Category', bold: true };
    this.model.styles['pivot-result'] ??= { name: 'Pivot Table Result', bold: true, bg: '#e8eef7' };
  }

  /** Writes a pivot table's results into its sheet, emptying what it showed before. */
  writePivot(sheet, pivot, result) {
    if (pivot.area) {
      for (let row = pivot.area.top; row <= pivot.area.bottom; row += 1) {
        for (let col = pivot.area.left; col <= pivot.area.right; col += 1) this.engine.clear(sheet.id, row, col);
      }
    }
    this.pivotStyles();
    const corner = pivot.area ? { row: pivot.area.top, col: pivot.area.left } : pivot.corner;
    result.cells.forEach((line, r) => {
      const kind = r >= result.bodyTop ? result.kinds[r - result.bodyTop] : 'header';
      line.forEach((value, c) => {
        const row = corner.row + r;
        const col = corner.col + c;
        if (value !== null) this.engine.setValue(sheet.id, row, col, value);
        const style = kind === 'total' || kind === 'subtotal' ? 'pivot-result' : kind === 'header' && r >= result.headerTop ? 'pivot-category' : null;
        if (style && (value !== null || kind !== 'header')) sheet.set(row, col, { s: style });
      });
    });
    const width = Math.max(1, ...result.cells.map((l) => l.length));
    pivot.area = { top: corner.row, left: corner.col, bottom: corner.row + result.cells.length - 1, right: corner.col + width - 1 };
    delete pivot.corner;
  }

  /**
   * Makes a pivot table: on a new sheet, or at a cell of a sheet.
   * @param {{source: string}} pivot
   * @param {{sheetId?: string, row?: number, col?: number}} where nothing means a new sheet
   */
  createPivot(pivot, where = {}) {
    const result = this.pivotResult(pivot);
    if (result.error) return { error: result.error };
    let made = null;
    this.record(() => {
      let sheet = where.sheetId ? this.model.sheetById(where.sheetId) : null;
      if (!sheet) {
        let n = 1;
        while (this.model.sheetNamed(`Pivot Table_${this.sheet.name}_${n}`)) n += 1;
        sheet = this.model.addSheet(`Pivot Table_${this.sheet.name}_${n}`);
      }
      made = { id: `pivot-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`, ...structuredClone(pivot), corner: { row: where.row ?? 0, col: where.col ?? 0 } };
      this.writePivot(sheet, made, result);
      sheet.pivots.push(made);
      this.model.activeSheetId = sheet.id;
      this.active = { row: made.area.top, col: made.area.left };
      this.anchor = { ...this.active };
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.model.dirty = true;
    });
    this.onChange({ sheet: true });
    return { id: made.id, ...(result.partial ? { partial: true } : {}) };
  }

  /** Works a pivot table out again from its source, with changes to its fields when given. */
  updatePivot(id, changes = {}, { over = false } = {}) {
    const sheet = this.model.sheets.find((s) => s.pivots.some((p) => p.id === id));
    const pivot = sheet?.pivots.find((p) => p.id === id);
    if (!pivot) return { error: 'No such pivot table' };
    const next = { ...pivot, ...structuredClone(changes) };
    const result = this.pivotResult(next, sheet.id);
    if (result.error) return { error: result.error };
    if (!over && pivot.area && this.pivotCovers(result, { row: pivot.area.top, col: pivot.area.left }, sheet, pivot.area)) {
      return { error: `The pivot table on ${sheet.name} has grown over cells that are not empty`, covers: true };
    }
    this.record(() => {
      Object.assign(pivot, next);
      this.writePivot(sheet, pivot, result);
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.model.dirty = true;
    });
    return { id, ...(result.partial ? { partial: true } : {}) };
  }

  /** Every pivot table of the document worked out again. */
  refreshPivots() {
    const done = this.model.sheets.flatMap((sheet) => sheet.pivots.map((p) => p.id)).map((id) => this.updatePivot(id));
    return done.filter((result) => result.error || result.partial);
  }

  deletePivot(id) {
    const sheet = this.model.sheets.find((s) => s.pivots.some((p) => p.id === id));
    const pivot = sheet?.pivots.find((p) => p.id === id);
    if (!pivot) return;
    this.record(() => {
      for (let row = pivot.area.top; row <= pivot.area.bottom; row += 1) {
        for (let col = pivot.area.left; col <= pivot.area.right; col += 1) this.engine.clear(sheet.id, row, col);
      }
      sheet.pivots = sheet.pivots.filter((p) => p.id !== id);
      for (const each of this.model.sheets) each.slicers = each.slicers.filter((slicer) => slicer.pivot !== id);
      this.model.dirty = true;
    });
  }

  // Charts

  /** Puts a chart on the sheet in view, beside the data it draws unless placed. */
  insertChart(chart) {
    const area = this.dataArea();
    const id = `chart-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
    const placed = {
      width: 480, height: 300, anchor: { row: area.top, col: area.right + 2, dx: 0, dy: 0 }, ...structuredClone(chart), id, sheet: this.sheetId,
    };
    this.record(() => {
      this.model.charts.push(placed);
      this.model.dirty = true;
    });
    this.chosenChart = id;
    return id;
  }

  updateChart(id, changes) {
    const chart = this.model.charts.find((c) => c.id === id);
    if (!chart) return;
    this.record(() => {
      Object.assign(chart, structuredClone(changes));
      this.model.dirty = true;
    });
  }

  deleteChart(id) {
    this.record(() => {
      this.model.charts = this.model.charts.filter((c) => c.id !== id);
      this.model.dirty = true;
    });
    if (this.chosenChart === id) this.chosenChart = null;
  }

  /** Chooses a chart for moving, resizing or deleting; null goes back to the cells. */
  chooseChart(id) {
    this.chosenChart = id;
    this.onChange({});
  }

  // Data cleaning

  /** The table Data Cleaning works on: the AutoFilter's when the active cell is in it, else the data around it; and whether its first row is headings. */
  cleaningArea() {
    const filter = this.sheet.filter;
    const { row, col } = this.active;
    const inFilter = filter && row >= filter.area.top && row <= filter.area.bottom && col >= filter.area.left && col <= filter.area.right;
    const area = inFilter ? { ...filter.area } : this.dataArea();
    return { area, header: Boolean(inFilter) || looksLikeHeader(this.sheet, area) };
  }

  /**
   * Gives cells new text, kept as text whatever it looks like, as one step; locked cells are left as they are.
   * @param {{row: number, col: number, text: string}[]} changes
   * @returns {number} the cells changed
   */
  setTexts(changes) {
    let count = 0;
    this.record(() => {
      for (const { row, col, text } of changes) {
        if (this.editRefusal(row, col)) continue;
        this.engine.setValue(this.sheetId, row, col, String(text));
        count += 1;
      }
      this.model.dirty = true;
    });
    return count;
  }

  /** Writes a text into a cell as it would be typed, a formula kept as text, clearing it when empty. */
  writeTyped(row, col, text) {
    const parsed = this.readTyped(this.sheet, row, col, text);
    if (parsed.kind === 'blank') this.engine.clear(this.sheetId, row, col);
    else this.engine.setValue(this.sheetId, row, col, parsed.kind === 'formula' ? String(text).trim() : parsed.value);
    if (parsed.format) this.showMoment(this.sheet, row, col, parsed.format);
  }

  /**
   * Gives every record of a column holding one of the texts another value, as one step; formulas are left alone.
   * An AutoFilter that kept an old text keeps the new one.
   * @returns {number} the cells changed
   */
  replaceValues(area, col, changes, { header = true } = {}) {
    const map = new Map(changes.filter((c) => c.from !== c.to).map((c) => [c.from, c.to]));
    if (!map.size) return 0;
    let count = 0;
    this.record(() => {
      for (const row of recordRows(area, header)) {
        if (this.sheet.formulaAt(row, col)) continue;
        const text = shownText(this.sheet, row, col, this.model.styles);
        if (!map.has(text)) continue;
        this.writeTyped(row, col, map.get(text));
        count += 1;
      }
      const filter = this.sheet.filter;
      const rule = filter?.columns?.[String(col - filter.area.left)];
      if (rule?.values) rule.values = [...new Set(rule.values.map((v) => (map.has(v) ? String(map.get(v)) : v)))];
      this.computeFiltered();
      this.model.dirty = true;
    });
    return count;
  }

  /** The cells a cleaning works on: the selection, or the active cell's column of the table when one cell is chosen; rows the filter hides are left out. */
  cleaningCells() {
    const { top, bottom, left, right } = this.selection;
    let rows;
    let cols;
    if (top === bottom && left === right) {
      const { area, header } = this.cleaningArea();
      rows = recordRows(area, header);
      cols = [left];
    } else {
      rows = [];
      for (let row = top; row <= bottom; row += 1) rows.push(row);
      cols = [];
      for (let col = left; col <= right; col += 1) cols.push(col);
    }
    return { rows: rows.filter((row) => !this.sheet.filtered.has(row)), cols };
  }

  /**
   * Data › Data Cleaning: trims spaces, turns text that reads as a number into one, or fills blank cells from the one above.
   * @param {'trim'|'numbers'|'blanks'} kind
   * @returns {number} the cells changed
   */
  cleanCells(kind) {
    const { rows, cols } = this.cleaningCells();
    let count = 0;
    this.record(() => {
      for (const col of cols) {
        let above;
        for (const row of rows) {
          const value = this.sheet.valueAt(row, col);
          const formula = this.sheet.formulaAt(row, col);
          if (kind === 'blanks') {
            const blank = !formula && (value === null || value === undefined || value === '');
            if (blank && above !== undefined) { this.engine.setValue(this.sheetId, row, col, above); count += 1; }
            if (!blank) above = value;
            continue;
          }
          if (formula || typeof value !== 'string') continue;
          if (kind === 'trim') {
            const next = trimmed(value);
            if (next === value) continue;
            if (next === '') this.engine.clear(this.sheetId, row, col); else this.engine.setValue(this.sheetId, row, col, next);
            count += 1;
          } else if (kind === 'numbers') {
            const parsed = parseInput(trimmed(value));
            if (typeof parsed.value !== 'number' || parsed.percent) continue;
            this.engine.setValue(this.sheetId, row, col, parsed.value);
            if (parsed.format) this.showMoment(this.sheet, row, col, parsed.format);
            count += 1;
          }
        }
      }
      this.model.dirty = true;
    });
    return count;
  }

  /**
   * Data › Data Cleaning › Split into Rows: a cell holding several values at a separator becomes as many records,
   * the other cells of its row repeated in each.
   * @returns {number} the rows added
   */
  splitIntoRows(col, separator, { area, header } = this.cleaningArea()) {
    let added = 0;
    const records = recordRows(area, header).reverse();
    this.record(() => {
      for (const row of records) {
        const value = this.sheet.valueAt(row, col);
        if (this.sheet.formulaAt(row, col) || typeof value !== 'string') continue;
        const parts = splitValues(value, separator);
        if (parts.length < 2) continue;
        const extra = parts.length - 1;
        this.engine.applyStructuralChange(this.sheetId, { axis: 'row', at: row + 1, count: extra });
        for (let k = 1; k <= extra; k += 1) {
          for (let c = area.left; c <= area.right; c += 1) {
            if (c === col) continue;
            const formula = this.sheet.formulaAt(row, c);
            if (formula) this.engine.setFormula(this.sheetId, row + k, c, this.engine.translateFormula(formula, k, 0));
            else {
              const v = this.sheet.valueAt(row, c);
              if (v !== null && v !== undefined) this.engine.setValue(this.sheetId, row + k, c, v);
            }
          }
          this.writeTyped(row + k, col, parts[k]);
          // The new row looks like the one it came from.
          for (let c = area.left; c <= area.right; c += 1) {
            const from = this.sheet.cell(row, c);
            const to = this.sheet.cell(row + k, c);
            if (from?.s && to) to.s = from.s;
          }
        }
        this.writeTyped(row, col, parts[0]);
        added += extra;
      }
      this.computeFiltered();
      this.model.dirty = true;
    });
    return added;
  }

  // Slicers and timelines

  /**
   * Insert › Slicer and Timeline: a box on the sheet in view filtering its table, or a pivot table when one is named.
   * A table with no AutoFilter gets one over the data around the active cell first.
   */
  insertSlicer(kind, field, { pivot = null } = {}) {
    const area = pivot ? null : this.sheet.filter?.area ?? this.dataArea();
    const anchor = pivot
      ? (() => { const p = this.model.sheets.flatMap((s) => s.pivots).find((each) => each.id === pivot); return { row: p?.area?.top ?? 0, col: (p?.area?.right ?? 0) + 2 }; })()
      : { row: area.top, col: area.right + 2 };
    const slicer = newSlicer(kind, field, { pivot, anchor });
    // A new slicer goes beside those already at the same cell, not over them.
    const beside = this.sheet.slicers.filter((s) => s.anchor.row === anchor.row && s.anchor.col === anchor.col);
    slicer.anchor.dx = beside.reduce((x, s) => Math.max(x, (s.anchor.dx ?? 0) + s.width + 12), 0);
    const kept = this.record(() => {
      if (!pivot && !this.sheet.filter) this.sheet.filter = { area: { ...area }, columns: {} };
      this.sheet.slicers.push(slicer);
      this.refilter();
      this.model.dirty = true;
    });
    if (!kept) return null;
    this.chosenChart = null;
    this.chosenSlicer = slicer.id;
    this.onChange({});
    return slicer.id;
  }

  slicerById(id) {
    return this.sheet.slicers.find((s) => s.id === id) ?? null;
  }

  /** Moves or resizes a slicer, or changes a timeline's level. */
  updateSlicer(id, changes) {
    const slicer = this.slicerById(id);
    if (!slicer) return;
    this.record(() => {
      const [clean] = cleanSlicers([{ ...slicer, ...structuredClone(changes) }]);
      if (clean) Object.assign(slicer, clean);
      this.model.dirty = true;
    });
    this.onChange({});
  }

  /** Takes a slicer away; the filter it set stays, as in Calc and Excel. */
  deleteSlicer(id) {
    this.record(() => {
      this.sheet.slicers = this.sheet.slicers.filter((s) => s.id !== id);
      this.model.dirty = true;
    });
    if (this.chosenSlicer === id) this.chosenSlicer = null;
    this.onChange({});
  }

  /** Chooses a slicer for moving, resizing or deleting; null goes back to the cells. */
  chooseSlicer(id) {
    this.chosenSlicer = id;
    if (id) this.chosenChart = null;
    this.onChange({});
  }

  /**
   * What a slicer lets through: the items given, or every item when null.
   * On a table it sets its column of the AutoFilter; on a pivot table, the pivot table's filter on its field.
   */
  setSlicerChoice(id, keys) {
    const slicer = this.slicerById(id);
    if (!slicer) return;
    this.setSlicerFilter(slicer, keys ? { values: keys.map(String) } : null);
  }

  /** What a timeline lets through: the dates from the first day of a span to before its last, or every date when null. */
  setTimelineSpan(id, span) {
    const slicer = this.slicerById(id);
    if (!slicer) return;
    const [from, to] = span ?? [];
    const kept = span && Number.isFinite(from) && Number.isFinite(to) && from < to;
    if (slicer.pivot) this.setSlicerFilter(slicer, kept ? { range: { from, to } } : null);
    else this.setSlicerFilter(slicer, kept ? { conditions: [{ op: '>=', value: String(from) }, { op: '<', value: String(to) }], join: 'and' } : null);
  }

  setSlicerFilter(slicer, rule) {
    if (slicer.pivot) {
      const sheet = this.model.sheets.find((s) => s.pivots.some((p) => p.id === slicer.pivot));
      const pivot = sheet?.pivots.find((p) => p.id === slicer.pivot);
      if (!pivot) return;
      const same = (f) => f.field.toLowerCase() === slicer.field.toLowerCase();
      const own = (pivot.filters ?? []).find(same);
      let filters = (pivot.filters ?? []).filter((f) => !same(f));
      // A filter the slicer added goes when the slicer lets everything through again.
      if (rule) filters = [...filters, { field: own?.field ?? slicer.field, ...rule, ...(own && !own.slicer ? {} : { slicer: true }) }];
      else if (own && !own.slicer) filters = [...filters, { field: own.field }];
      const done = this.updatePivot(pivot.id, { filters });
      if (done.error) this.onChange({ refused: { title: 'Pivot table', message: `${done.error}: the filter is as it was.` } });
      return;
    }
    const filter = this.sheet.filter;
    if (!filter) return;
    const fields = [];
    for (let col = filter.area.left; col <= filter.area.right; col += 1) fields.push(shownText(this.sheet, filter.area.top, col, this.model.styles).trim().toLowerCase());
    const index = fields.indexOf(slicer.field.trim().toLowerCase());
    if (index !== -1) this.setFilterColumn(filter.area.left + index, rule);
  }

  // Copying

  /** The selection, as text and as something that can be pasted back. */
  copy() {
    const { top, bottom, left, right } = this.selection;
    const cells = [];
    const text = [];
    const rows = [];
    const cols = [];

    // Narrowed to the visible rows or columns, the others are left out of what is copied.
    const rowKept = (row) => this.only !== 'rows' || this.keeps(row, left);
    const colKept = (col) => this.only !== 'cols' || this.keeps(top, col);
    for (let row = top; row <= bottom; row += 1) {
      if (!rowKept(row)) continue;
      rows.push(row);
      const line = [];
      const textLine = [];
      for (let col = left; col <= right; col += 1) {
        if (!colKept(col)) continue;
        const cell = this.sheet.cell(row, col);
        line.push(cell ? { ...cell } : null);
        textLine.push(cell?.v ?? '');
      }
      cells.push(line);
      text.push(textLine);
    }

    for (let col = left; col <= right; col += 1) if (colKept(col)) cols.push(col);
    return {
      origin: { row: top, col: left },
      // Where each line came from, since the rows and columns left out put them out of step.
      rows,
      cols,
      cells,
      text: toCsv(text, { separator: '\t' }),
    };
  }

  /** Copies the selection and empties it, comments and links with it; what was copied. */
  cut() {
    const taken = this.copy();
    const { top, bottom, left, right } = this.selection;
    const done = this.record(() => {
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) {
          if (!this.keeps(row, col)) continue;
          this.engine.clearContent(this.sheetId, row, col);
          this.sheet.set(row, col, { n: null, ns: null, l: null });
        }
      }
    });
    return done === false ? null : taken;
  }

  /** Pastes at the active cell. */
  paste(payload) {
    if (!payload) return false;
    const { row: toRow, col: toCol } = this.active;

    this.record(() => {
      if (payload.cells) {
        payload.cells.forEach((line, r) => {
          line.forEach((cell, c) => {
            const row = toRow + r;
            const col = toCol + c;
            if (!cell) { this.engine.clear(this.sheetId, row, col); return; }

            if (cell.f) {
              const from = cameFrom(payload, r, c);
              const moved = this.engine.translateFormula(cell.f, row - from.row, col - from.col);
              this.engine.setFormula(this.sheetId, row, col, moved, !!cell.i);
            } else {
              this.engine.setValue(this.sheetId, row, col, cell.v ?? null);
            }
            if (cell.s) this.sheet.set(row, col, { s: cell.s });
            this.sheet.set(row, col, { n: cell.n ?? null, ns: cell.ns ?? null, l: cell.l ?? null });
          });
        });
        return;
      }

      const rows = parseCsv(payload.text ?? '', { separator: '\t' });
      rows.forEach((line, r) => {
        line.forEach((field, c) => {
          this.setCellQuietly(toRow + r, toCol + c, field);
        });
      });
    });

    return true;
  }

  /**
   * Pastes part of what was copied: some kinds of content, turned on its side, or combined with what is there.
   * @param {{origin: {row: number, col: number}, cells: Array}} payload copied inside Grid
   * @param {{text?: boolean, numbers?: boolean, formulas?: boolean, formats?: boolean, transpose?: boolean,
   *   skipEmpty?: boolean, operation?: 'add'|'subtract'|'multiply'|'divide'|null}} options
   */
  pasteSpecial(payload, { text = true, numbers = true, formulas = true, formats = true, transpose = false, skipEmpty = false, operation = null } = {}) {
    if (!payload?.cells) return false;
    const { row: toRow, col: toCol } = this.active;
    const combine = {
      add: (a, b) => a + b, subtract: (a, b) => a - b, multiply: (a, b) => a * b, divide: (a, b) => (b === 0 ? ERROR.div0 : a / b),
    }[operation] ?? null;
    this.record(() => {
      payload.cells.forEach((line, r) => {
        line.forEach((cell, c) => {
          const row = toRow + (transpose ? c : r);
          const col = toCol + (transpose ? r : c);
          if (!cell) {
            if (!skipEmpty && text && numbers && formulas && !combine) this.engine.clear(this.sheetId, row, col);
            return;
          }
          const kind = cell.f ? 'formulas' : typeof cell.v === 'number' ? 'numbers' : 'text';
          const wanted = { text, numbers, formulas }[kind];
          if (wanted) {
            if (cell.f) {
              const from = cameFrom(payload, r, c);
              this.engine.setFormula(this.sheetId, row, col, transpose
                ? this.engine.transposeFormula(cell.f, from, { row, col })
                : this.engine.translateFormula(cell.f, row - from.row, col - from.col), !!cell.i);
            } else if (combine && typeof cell.v === 'number') {
              const here = this.sheet.valueAt(row, col);
              const base = typeof here === 'number' ? here : here === null || here === undefined || here === '' ? 0 : null;
              if (base !== null && !this.sheet.cell(row, col)?.f) this.engine.setValue(this.sheetId, row, col, combine(base, cell.v));
            } else {
              this.engine.setValue(this.sheetId, row, col, cell.v ?? null);
            }
          }
          if (formats && cell.s) this.sheet.set(row, col, { s: cell.s });
        });
      });
    });
    return true;
  }

  /**
   * Fills the selection with random numbers.
   * @param {{kind: 'uniform'|'integer'|'normal', a: number, b: number, decimals?: number|null}} options
   *   a and b are the bounds, or the mean and standard deviation of a normal distribution
   */
  fillRandom({ kind = 'uniform', a = 0, b = 1, decimals = null }, random = Math.random) {
    if (![a, b].every(Number.isFinite)) return false;
    const [low, high] = a <= b ? [a, b] : [b, a];
    const draw = {
      uniform: () => low + random() * (high - low),
      integer: () => Math.ceil(low) + Math.floor(random() * (Math.floor(high) - Math.ceil(low) + 1)),
      // Box and Muller's method.
      normal: () => a + b * Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random()),
    }[kind];
    if (!draw) return false;
    const places = Number.isInteger(decimals) && decimals >= 0 ? Math.min(decimals, 15) : null;
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) {
          const value = draw();
          this.engine.setValue(this.sheetId, row, col, places === null ? value : Number(value.toFixed(places)));
        }
      }
    });
    return true;
  }

  /** Like setCell, but without its own undo entry. */
  setCellQuietly(row, col, text) {
    const parsed = this.readTyped(this.sheet, row, col, text);
    if (parsed.kind === 'blank') this.engine.clearContent(this.sheetId, row, col);
    else if (parsed.kind === 'formula') this.engine.setFormula(this.sheetId, row, col, parsed.value);
    else this.engine.setValue(this.sheetId, row, col, parsed.value);
    if (parsed.format) this.showMoment(this.sheet, row, col, parsed.format);
  }

  /** Fills the selection from its first row or column. */
  /**
   * Copies the first row or column of the selection over the rest, toward the side named, formulas moved with it.
   * @param {'down'|'up'|'right'|'left'} direction
   */
  fill(direction) {
    if (direction === 'down') return this.fillDown();
    const { top, bottom, left, right } = this.selection;
    const across = direction === 'right' || direction === 'left';
    if (across ? right <= left : bottom <= top) return false;
    this.record(() => {
      const lines = across ? [top, bottom] : [left, right];
      for (let line = lines[0]; line <= lines[1]; line += 1) {
        const from = { right: [line, left], left: [line, right], up: [bottom, line] }[direction];
        const source = this.sheet.cell(from[0], from[1]);
        const cells = across
          ? Array.from({ length: right - left }, (_, i) => [line, direction === 'right' ? left + 1 + i : left + i])
          : Array.from({ length: bottom - top }, (_, i) => [top + i, line]);
        for (const [row, col] of cells) {
          if (!source) this.engine.clear(this.sheetId, row, col);
          else if (source.f) this.engine.setFormula(this.sheetId, row, col, this.engine.translateFormula(source.f, row - from[0], col - from[1]), !!source.i);
          else this.engine.setValue(this.sheetId, row, col, source.v ?? null);
          if (source) this.sheet.set(row, col, { s: source.s ?? null });
        }
      }
    });
    return true;
  }

  /** Every cell of the rows, or of the columns, the selection touches. */
  selectWhole(axis) {
    const { top, bottom, left, right } = this.selection;
    if (axis === 'row') this.selectRange(top, 0, bottom, this.reach('col'));
    else this.selectRange(0, left, this.reach('row'), right);
  }

  /** The block of data around the active cell, selected. */
  selectDataArea() {
    const area = this.dataArea();
    this.selectRange(area.top, area.left, area.bottom, area.right);
  }

  /** Row heights or column widths over the selection, in pixels; a measure function gives each its best fit. */
  setSize(axis, size, measure = null) {
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      const [from, to] = axis === 'row' ? [top, bottom] : [left, right];
      for (let i = from; i <= to; i += 1) {
        const value = measure ? measure(i) : size;
        if (axis === 'row') this.sheet.setRowHeight(i, value);
        else this.sheet.setColumnWidth(i, value);
      }
      this.model.dirty = true;
    });
    this.onChange({ layout: true });
  }

  /** Every formula worked out again from the start, whatever the engine thinks has changed. */
  recalculateHard() {
    this.engine.recalculateAll();
    this.onChange({ edited: true });
  }

  fillDown() {
    const { top, bottom, left, right } = this.selection;
    if (bottom <= top) return false;

    this.record(() => {
      for (let col = left; col <= right; col += 1) {
        const source = this.sheet.cell(top, col);
        const second = this.sheet.cell(top + 1, col);
        const step = seriesStep(source, second);

        for (let row = top + 1; row <= bottom; row += 1) {
          if (!source) { this.engine.clear(this.sheetId, row, col); continue; }
          if (source.f) {
            const moved = this.engine.translateFormula(source.f, row - top, 0);
            this.engine.setFormula(this.sheetId, row, col, moved, !!source.i);
          } else if (step !== null) {
            this.engine.setValue(this.sheetId, row, col, source.v + step * (row - top));
          } else {
            this.engine.setValue(this.sheetId, row, col, source.v ?? null);
          }
          this.sheet.set(row, col, { s: source.s ?? null });
        }
      }
    });

    return true;
  }

  // Data

  /** The block a data command works on: the selection, or the data around the cell when one is selected. */
  dataArea() {
    if (!this.selectionIsSingle) return this.selection;
    return currentRegion(this.sheet, this.active.row, this.active.col);
  }

  /** Whether a block's first row names its columns. */
  hasHeader(area) {
    return looksLikeHeader(this.sheet, area);
  }

  /**
   * Sorts a block by one or more of its columns, or of its rows.
   * @param {{area?: Object, keys: {index: number, order: 1|-1}[], header?: boolean, byColumns?: boolean, caseSensitive?: boolean}} plan
   */
  sort(plan) {
    const area = plan.area ?? this.dataArea();
    const header = plan.header ?? this.hasHeader(area);
    const moves = sortPermutation(this.sheet, area, { ...plan, header });
    this.record(() => {
      const byColumns = Boolean(plan.byColumns);
      // In a named view the sort is the view's: it is kept with it, and undone for everyone else.
      const active = this.sheet.activeSheetView;
      const view = active && this.sheet.sheetViews.find((v) => v.id === active.id);
      this.moveLines(this.sheet, area, moves, byColumns, Boolean(view) && !byColumns);
      this.engine.rebuild();
      this.engine.recalculateAll();
      if (view && !byColumns) {
        view.sort = { area: { ...area }, keys: plan.keys.map((k) => ({ ...k })), header, caseSensitive: Boolean(plan.caseSensitive) };
        noteOrder(active.orders, area, moves);
      }
      this.refilter();
      this.model.dirty = true;
    });
    return moves.length;
  }

  /**
   * Moves whole rows, or columns, of a block to new places, formulas going with them as a copy would; no step of its own.
   * For a view, a formula that would read above the sheet from its new row keeps its text, as `o`, for when its row goes back.
   */
  moveLines(sheet, area, moves, byColumns = false, forView = false) {
    const taken = new Map();
    for (const { from } of moves) {
      const line = [];
      const span = byColumns ? [area.top, area.bottom] : [area.left, area.right];
      for (let i = span[0]; i <= span[1]; i += 1) {
        const [row, col] = byColumns ? [i, from] : [from, i];
        line.push(sheet.cell(row, col));
        sheet.cells.delete(key(row, col));
      }
      taken.set(from, line);
    }
    for (const { from, to } of moves) {
      const line = taken.get(from);
      line.forEach((cell, offset) => {
        if (!cell) return;
        const [row, col] = byColumns ? [area.top + offset, to] : [to, area.left + offset];
        const { o: kept, ...moved } = cell;
        // A formula moves with its row the way a copy would, as LibreOffice and Excel sort them.
        if (moved.f) {
          const whole = kept?.now === moved.f ? kept : { f: moved.f, by: 0 };
          const by = whole.by + to - from;
          moved.f = by === 0 ? whole.f : this.engine.translateFormula(whole.f, byColumns ? 0 : by, byColumns ? by : 0);
          const broken = (text) => text.split(ERROR.ref).length;
          if (forView && broken(moved.f) > broken(whole.f)) moved.o = { f: whole.f, by, now: moved.f };
        }
        sheet.cells.set(key(row, col), moved);
      });
    }
  }

  // Sheet views

  /** Puts a sheet's rows back in the order Default has them and its Default filter back; the view keeps its own filter. */
  leaveSheetView(sheet) {
    const active = sheet.activeSheetView;
    if (!active) return null;
    const view = sheet.sheetViews.find((v) => v.id === active.id);
    if (view) view.filter = sheet.filter ? structuredClone(sheet.filter) : null;
    for (const order of [...active.orders].reverse()) this.moveLines(sheet, { top: 0, bottom: 0, left: order.left, right: order.right }, movesBack(order), false, true);
    sheet.filter = active.base ? structuredClone(active.base) : null;
    sheet.activeSheetView = null;
    return active;
  }

  /** Shows a named view: its filter in place of Default's, and its sort made again. */
  enterSheetView(sheet, view) {
    sheet.activeSheetView = { id: view.id, base: sheet.filter ? structuredClone(sheet.filter) : null, orders: [] };
    sheet.filter = view.filter ? structuredClone(view.filter) : null;
    if (view.sort) {
      const moves = sortPermutation(sheet, view.sort.area, view.sort);
      this.moveLines(sheet, view.sort.area, moves, false, true);
      noteOrder(sheet.activeSheetView.orders, view.sort.area, moves);
    }
  }

  /** View › Sheet Views: shows a named view, or Default when null, as one step. */
  showSheetView(id) {
    const view = id ? this.sheet.sheetViews.find((v) => v.id === id) : null;
    if (id && !view) return false;
    if ((this.sheet.activeSheetView?.id ?? null) === (id ?? null)) return true;
    return this.record(() => {
      this.leaveSheetView(this.sheet);
      if (view) this.enterSheetView(this.sheet, view);
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.computeFiltered();
    });
  }

  /** A new view with the filter and sort shown now, shown at once. */
  newSheetView(name) {
    const clean = String(name ?? '').trim().slice(0, SHEET_VIEW_LIMITS.name);
    if (!clean || this.sheet.sheetViews.length >= SHEET_VIEW_LIMITS.perSheet) return null;
    const current = this.sheet.sheetViews.find((v) => v.id === this.sheet.activeSheetView?.id);
    const view = {
      id: newViewId(), name: clean,
      filter: this.sheet.filter ? structuredClone(this.sheet.filter) : null,
      sort: current?.sort ? structuredClone(current.sort) : null,
    };
    const kept = this.record(() => {
      this.leaveSheetView(this.sheet);
      this.sheet.sheetViews.push(view);
      this.enterSheetView(this.sheet, view);
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.computeFiltered();
      this.model.dirty = true;
    });
    return kept ? view.id : null;
  }

  renameSheetView(id, name) {
    const clean = String(name ?? '').trim().slice(0, SHEET_VIEW_LIMITS.name);
    const view = this.sheet.sheetViews.find((v) => v.id === id);
    if (!view || !clean) return false;
    return this.record(() => { view.name = clean; this.model.dirty = true; });
  }

  /** Deletes a view; the sheet shows Default when it was the one shown. */
  deleteSheetView(id) {
    if (!this.sheet.sheetViews.some((v) => v.id === id)) return false;
    return this.record(() => {
      if (this.sheet.activeSheetView?.id === id) {
        this.leaveSheetView(this.sheet);
        this.engine.rebuild();
        this.engine.recalculateAll();
        this.computeFiltered();
      }
      this.sheet.sheetViews = this.sheet.sheetViews.filter((v) => v.id !== id);
      this.model.dirty = true;
    });
  }

  /**
   * The document as everyone else opens it: each sheet in its Default view, in Grid's own form or as other formats take it.
   * The views shown come back afterwards, rows in the same order.
   */
  documentJSON(kind = 'export') {
    const take = () => (kind === 'grt' ? this.model.toJSON() : this.model.exportJSON());
    const shown = this.model.sheets.filter((sheet) => sheet.activeSheetView);
    if (!shown.length) return take();
    const kept = shown.map((sheet) => ({ sheet, filter: sheet.filter ? structuredClone(sheet.filter) : null, active: this.leaveSheetView(sheet) }));
    this.engine.rebuild();
    this.engine.recalculateAll();
    this.computeFiltered();
    try {
      return take();
    } finally {
      for (const { sheet, filter, active } of kept) {
        for (const order of active.orders) this.moveLines(sheet, { top: 0, bottom: 0, left: order.left, right: order.right }, movesAgain(order), false, true);
        sheet.filter = filter;
        sheet.activeSheetView = active;
      }
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.computeFiltered();
    }
  }

  /** Turns the autofilter on over a block, or off. */
  setFilter(area) {
    this.record(() => {
      this.sheet.filter = area ? { area: { ...area }, columns: {} } : null;
      this.refilter();
      this.model.dirty = true;
    });
  }

  /** What one column of the filter lets through; null shows every row again. */
  setFilterColumn(col, rule) {
    const filter = this.sheet.filter;
    if (!filter) return;
    this.record(() => {
      const offset = String(col - filter.area.left);
      if (rule) filter.columns[offset] = rule; else delete filter.columns[offset];
      this.refilter();
      this.model.dirty = true;
    });
  }

  /**
   * Data › More Filters › Advanced Filter: rows hidden by the criteria range, or the rows that pass copied elsewhere.
   * @returns {number} the rows that pass
   */
  advancedFilter({ area, criteria, sheet: criteriaSheet = null, caseSensitive = false, unique = false, copyTo = null }) {
    const source = criteriaSheet ? this.model.sheets.find((each) => each.name === criteriaSheet) : this.sheet;
    if (!source) throw new Error(`There is no sheet called ${criteriaSheet}`);
    criteriaTest(this.sheet, area, source, criteria, { caseSensitive });
    const advanced = { criteria: { ...criteria }, ...(criteriaSheet && criteriaSheet !== this.sheet.name ? { sheet: criteriaSheet } : {}), ...(caseSensitive ? { caseSensitive } : {}), ...(unique ? { unique } : {}) };
    const hidden = filteredRows(this.sheet, { area, columns: {}, advanced }, (name) => this.model.sheets.find((each) => each.name === name) ?? null);
    const passing = [];
    for (let row = area.top + 1; row <= area.bottom; row += 1) if (!hidden.has(row)) passing.push(row);
    if (copyTo) {
      this.record(() => {
        [area.top, ...passing].forEach((row, i) => {
          for (let col = area.left; col <= area.right; col += 1) this.engine.setValue(this.sheetId, copyTo.row + i, copyTo.col + col - area.left, this.sheet.valueAt(row, col));
        });
      });
    } else {
      this.record(() => {
        this.sheet.filter = { area: { ...area }, columns: {}, advanced };
        this.refilter();
        this.model.dirty = true;
      }, 'filter');
    }
    return passing.length;
  }

  /** Insert › Sparkline: the sparkline in a cell of this sheet, with its group. */
  sparklineAt(row, col) {
    for (const group of this.sheet.sparklines) {
      const item = group.items.find((i) => i.row === row && i.col === col);
      if (item) return { group, item };
    }
    return null;
  }

  /**
   * Insert › Sparkline: one group drawing `source` in the cells of `target`, a row or column of data each; those cells' old sparklines go.
   * @returns {string|null} why it could not, or null.
   */
  insertSparklines({ source, sheet = null, target, look }) {
    const cells = [];
    for (let r = target.top; r <= target.bottom; r += 1) for (let c = target.left; c <= target.right; c += 1) cells.push({ row: r, col: c });
    if (target.top !== target.bottom && target.left !== target.right) return 'The sparklines go into one row or one column of cells.';
    const split = splitSource(source, cells);
    if (!split) return cells.length === 1 ? 'The data of one sparkline is a single row or column.' : `The data needs ${cells.length} rows or columns, one for each cell.`;
    const items = cells.map((at, i) => ({ ...at, area: split[i].area, ...(sheet ? { sheet } : {}) }));
    this.record(() => {
      this.dropSparklines(cells);
      this.sheet.sparklines = cleanSparklines([...this.sheet.sparklines, { ...look, items }]);
      this.model.dirty = true;
    });
    return null;
  }

  /** Takes the sparklines out of some cells, leaving their groups' others. */
  dropSparklines(cells) {
    const gone = new Set(cells.map((c) => `${c.row},${c.col}`));
    this.sheet.sparklines = this.sheet.sparklines
      .map((group) => ({ ...group, items: group.items.filter((i) => !gone.has(`${i.row},${i.col}`)) }))
      .filter((group) => group.items.length);
  }

  /** The sparklines in the selection. */
  selectedSparklines() {
    const { top, left, bottom, right } = this.selection;
    return this.sheet.sparklines.flatMap((group) => group.items.filter((i) => i.row >= top && i.row <= bottom && i.col >= left && i.col <= right).map((item) => ({ group, item })));
  }

  /** Format › Sparklines › Delete Sparkline: those in the selection. */
  deleteSparklines() {
    const found = this.selectedSparklines();
    if (!found.length) return false;
    return this.record(() => { this.dropSparklines(found.map((f) => f.item)); this.model.dirty = true; });
  }

  /** Format › Sparklines › Delete Sparkline Group: every group with a sparkline in the selection. */
  deleteSparklineGroups() {
    const groups = new Set(this.selectedSparklines().map((f) => f.group));
    if (!groups.size) return false;
    return this.record(() => { this.sheet.sparklines = this.sheet.sparklines.filter((g) => !groups.has(g)); this.model.dirty = true; });
  }

  /** Format › Sparklines › Edit Sparkline Group: a new look for the group of the active cell's sparkline. */
  editSparklineGroup(look) {
    const found = this.sparklineAt(this.active.row, this.active.col);
    if (!found) return false;
    return this.record(() => {
      this.sheet.sparklines = cleanSparklines(this.sheet.sparklines.map((g) => (g === found.group ? { ...look, items: g.items } : g)));
      this.model.dirty = true;
    });
  }

  /** Format › Sparklines › Group Sparklines: the selection's sparklines in one group, with the active cell's look or the first one's. */
  groupSparklines() {
    const found = this.selectedSparklines();
    if (found.length < 2) return false;
    const lead = this.sparklineAt(this.active.row, this.active.col)?.group ?? found[0].group;
    const items = found.map((f) => f.item);
    return this.record(() => {
      this.dropSparklines(items);
      const { items: _, ...look } = lead;
      this.sheet.sparklines = cleanSparklines([...this.sheet.sparklines, { ...look, items }]);
      this.model.dirty = true;
    });
  }

  /** Format › Sparklines › Ungroup Sparklines: each of the selection's sparklines in a group of its own. */
  ungroupSparklines() {
    const found = this.selectedSparklines();
    if (!found.length) return false;
    return this.record(() => {
      this.dropSparklines(found.map((f) => f.item));
      const alone = found.map(({ group, item }) => { const { items: _, ...look } = group; return { ...look, items: [item] }; });
      this.sheet.sparklines = cleanSparklines([...this.sheet.sparklines, ...alone]);
      this.model.dirty = true;
    });
  }

  /**
   * Sheet › Insert Sheet from File: copies of another document's sheets, put at `at`, their looks taken as this document's own.
   * @returns {number} how many came in.
   */
  importSheets(document, names, at = this.model.sheets.length) {
    const chosen = (document?.sheets ?? []).filter((x) => names.includes(x.name));
    if (!chosen.length) return 0;
    const resolve = (id, depth = 0) => {
      const style = document.styles?.[id];
      if (!style || depth > 20) return {};
      const { name: _, parent, ...look } = style;
      return { ...(parent ? resolve(parent, depth + 1) : {}), ...look };
    };
    let first = null;
    const done = this.record(() => {
      const ids = new Map();
      let place = Math.max(0, Math.min(at, this.model.sheets.length));
      for (const source of chosen) {
        const cells = {};
        for (const [at2, cell] of Object.entries(source.cells ?? {})) {
          const { s: id, ...rest } = cell;
          if (id && !ids.has(id)) ids.set(id, this.styleFor(resolve(id)));
          const s = id ? ids.get(id) : null;
          cells[at2] = s ? { ...rest, s } : rest;
        }
        const taken = new Set(this.model.sheets.map((x) => x.name.toLowerCase()));
        let name = source.name;
        for (let n = 2; taken.has(name.toLowerCase()); n += 1) name = `${source.name}_${n}`;
        const sheet = new Sheet({ ...source, id: null, name, cells, pivots: [] });
        this.model.sheets.splice(place, 0, sheet);
        place += 1;
        first ??= sheet.id;
      }
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.computeFiltered();
      this.model.dirty = true;
    });
    if (!done) return 0;
    this.switchSheet(first);
    return chosen.length;
  }

  /**
   * Tools › Scenarios: the selected cells' values kept under a name, shown now in place of the others on the same cells.
   * @returns {string|null} why it could not, or null.
   */
  addScenario({ name, comment = '', color = '#c0c0c0', border = true, copyBack = true, protect = true }) {
    const clean = String(name ?? '').trim();
    if (!clean) return 'A scenario needs a name.';
    if (this.sheet.scenarios.some((x) => x.name.toLowerCase() === clean.toLowerCase())) return `There is already a scenario called ${clean}.`;
    const areas = [{ ...this.selection }];
    const made = { name: clean, comment, color, border, copyBack, protect, areas, cells: inputsOf(this.sheet, areas), active: true };
    this.record(() => {
      const others = this.sheet.scenarios.map((x) => (overlap(x, made) ? { ...x, active: false } : x));
      this.sheet.scenarios = cleanScenarios([...others, made]);
      this.model.dirty = true;
    });
    return null;
  }

  /** Shows a scenario: the one it replaces keeps what was typed since, when it copies back, and its values go into the cells. */
  showScenario(name) {
    const target = this.sheet.scenarios.find((x) => x.name === name);
    if (!target) return false;
    return this.record(() => {
      const sheetId = this.sheetId;
      const next = this.sheet.scenarios.map((x) => {
        if (x === target) return x;
        if (!x.active || !overlap(x, target)) return x;
        return { ...x, active: false, ...(x.copyBack ? { cells: inputsOf(this.sheet, x.areas) } : {}) };
      });
      for (const a of target.areas) {
        for (let row = a.top; row <= a.bottom; row += 1) {
          for (let col = a.left; col <= a.right; col += 1) {
            const cell = target.cells[`${row},${col}`];
            if (!cell) this.engine.clearContent(sheetId, row, col);
            else if (cell.f !== undefined) this.engine.setFormula(sheetId, row, col, cell.f);
            else this.engine.setValue(sheetId, row, col, cell.v);
          }
        }
      }
      this.sheet.scenarios = cleanScenarios(next.map((x) => (x === target ? { ...x, active: true } : x)));
      this.model.dirty = true;
    });
  }

  /** Tools › Scenarios on a scenario's cells: its name, comment and options changed, or the scenario taken out. */
  editScenario(name, changes) {
    const at = this.sheet.scenarios.findIndex((x) => x.name === name);
    if (at < 0) return false;
    const renamed = changes.name !== undefined ? String(changes.name).trim() : name;
    if (!renamed || this.sheet.scenarios.some((x, i) => i !== at && x.name.toLowerCase() === renamed.toLowerCase())) return false;
    return this.record(() => {
      this.sheet.scenarios = cleanScenarios(this.sheet.scenarios.map((x, i) => (i === at ? { ...x, ...changes, name: renamed } : x)));
      this.model.dirty = true;
    });
  }

  deleteScenario(name) {
    if (!this.sheet.scenarios.some((x) => x.name === name)) return false;
    return this.record(() => {
      this.sheet.scenarios = this.sheet.scenarios.filter((x) => x.name !== name);
      this.model.dirty = true;
    });
  }

  /** Sheet › Right-To-Left: the active sheet's columns run from the right. */
  setRightToLeft(on) {
    this.record(() => { this.sheet.rightToLeft = Boolean(on); this.model.dirty = true; });
  }

  /** Format › AutoFormat Styles: a format's looks given to an area of at least three rows and three columns. */
  autoFormat(name, options = {}, area = this.selection) {
    const format = AUTOFORMATS.find((f) => f.name === name);
    if (!format) return 'There is no such format';
    if (area.bottom - area.top < 2 || area.right - area.left < 2) return 'Select at least three rows and three columns';
    this.formatCells((before, row, col) => {
      const look = keptLook(format.look(partOf(row, area.top, area.bottom), partOf(col, area.left, area.right)), options);
      const kept = { ...before };
      delete kept.name;
      return { ...kept, ...look };
    }, area);
    return null;
  }

  /** Format › Theme: the document's colours, the accent styles recoloured to match; null puts LibreOffice's back. */
  setTheme(theme) {
    const clean = cleanTheme(theme);
    this.record(() => {
      this.model.theme = clean;
      if (clean) this.model.styles = themedStyles(this.model.styles, clean);
      else for (const id of ['accent1', 'accent2', 'accent3', 'header', 'heading1', 'heading2']) this.model.styles[id] = structuredClone(DEFAULT_STYLES[id]);
      this.model.dirty = true;
    }, 'format');
  }

  /** Format › Spreadsheet Theme: the built-in cell styles given one set's font and colours. */
  applySheetTheme(name) {
    const theme = SHEET_THEMES.find((t) => t.name === name);
    if (!theme) return false;
    this.record(() => {
      this.model.styles = sheetThemeStyles(theme.name === 'Default' ? { ...this.model.styles, ...structuredClone(DEFAULT_STYLES) } : this.model.styles, theme);
      this.model.dirty = true;
    }, 'format');
    return true;
  }

  /** Edit › Track Changes › Record: what a change just made did, added to the changes waiting. */
  noteChanges(before) {
    const changes = this.model.changes;
    let id = changes.items.reduce((n, c) => Math.max(n, c.id), 0) + 1;
    const s = this.structural;
    if (s) {
      const shifted = shiftChanges(changes.items, s.sheet, s);
      if (s.count > 0) shifted.push({ id, type: 'insert', sheet: s.sheet, axis: s.axis, at: s.at, count: s.count });
      else {
        const removed = -s.count;
        const cells = {};
        for (const [at, cell] of Object.entries(before.sheets.find((x) => x.id === s.sheet)?.cells ?? {})) {
          const [row, col] = at.split(',').map(Number);
          const line = s.axis === 'row' ? row : col;
          const input = inputOf(cell);
          if (input && line >= s.at && line < s.at + removed) cells[s.axis === 'row' ? `${row - s.at},${col}` : `${row},${col - s.at}`] = input;
        }
        shifted.push({ id, type: 'delete', sheet: s.sheet, axis: s.axis, at: s.at, count: removed, cells });
      }
      changes.items = shifted;
      return;
    }
    for (const found of contentChanges(before.sheets, this.model.sheets.map((x) => ({ id: x.id, cells: Object.fromEntries(x.cells) })))) {
      const existing = changeAt(changes, found.sheet, found.row, found.col);
      if (existing) {
        // Typed back to what it was: nothing is left to accept or reject.
        const now = inputOf(this.model.sheetById(found.sheet)?.cell(found.row, found.col));
        if (JSON.stringify(now) === JSON.stringify(existing.before)) changes.items = changes.items.filter((c) => c !== existing);
        continue;
      }
      changes.items.push({ id, type: 'content', ...found });
      id += 1;
    }
  }

  /** A change to the tracking itself, which is never recorded as a change. */
  untrackedRecord(mutate) {
    this.untracked = true;
    try {
      return this.record(mutate);
    } finally {
      this.untracked = false;
    }
  }

  /** Edit › Track Changes › Record: on or off; a protected recording stays on. */
  setRecording(on) {
    if (!on && this.model.changes.lock) return false;
    return this.untrackedRecord(() => { this.model.changes.record = Boolean(on); this.model.dirty = true; });
  }

  /** Edit › Track Changes › Show: whether the changed cells are marked. */
  setShowChanges(on) {
    this.model.changes.show = Boolean(on);
    this.onChange({});
  }

  /** Edit › Track Changes › Protect: a lock that keeps recording on and the changes as they are, or null to take it off. */
  setChangesLock(lock) {
    return this.untrackedRecord(() => { this.model.changes.lock = lock ? structuredClone(lock) : null; if (lock) this.model.changes.record = true; this.model.dirty = true; });
  }

  /** Edit › Track Changes › Comment: words kept with a change. */
  commentChange(id, text) {
    if (!this.model.changes.items.some((c) => c.id === id)) return false;
    return this.untrackedRecord(() => {
      this.model.changes.items = this.model.changes.items.map((c) => (c.id === id ? { ...c, comment: String(text ?? '').slice(0, 2000) } : c));
      this.model.dirty = true;
    });
  }

  /** Edit › Track Changes › Manage › Accept: the changes stay as they are and leave the list. */
  acceptChanges(ids) {
    if (this.model.changes.lock) return false;
    const gone = new Set(ids);
    return this.untrackedRecord(() => {
      this.model.changes.items = this.model.changes.items.filter((c) => !gone.has(c.id));
      this.model.dirty = true;
    });
  }

  /** Edit › Track Changes › Manage › Reject: each change undone, the latest first, and taken off the list. */
  rejectChanges(ids) {
    if (this.model.changes.lock) return false;
    const chosen = new Set(ids);
    return this.untrackedRecord(() => {
      const put = (sheet, row, col, input) => {
        if (!input) this.engine.clearContent(sheet, row, col);
        else if (input.f !== undefined) this.engine.setFormula(sheet, row, col, input.f);
        else this.engine.setValue(sheet, row, col, input.v);
      };
      const order = this.model.changes.items.filter((c) => chosen.has(c.id)).sort((a, b) => b.id - a.id);
      for (const wanted of order) {
        const item = this.model.changes.items.find((c) => c.id === wanted.id);
        if (!item || !this.model.sheetById(item.sheet)) continue;
        let rest = this.model.changes.items.filter((c) => c !== item);
        if (item.type === 'content') put(item.sheet, item.row, item.col, item.before);
        else {
          const change = { axis: item.axis, at: item.at, count: item.type === 'insert' ? -item.count : item.count };
          this.engine.applyStructuralChange(item.sheet, change);
          rest = shiftChanges(rest, item.sheet, change);
          if (item.type === 'delete') for (const [at, input] of Object.entries(item.cells)) { const p = deletedPlace(item, at); put(item.sheet, p.row, p.col, input); }
        }
        this.model.changes.items = rest;
      }
      this.model.dirty = true;
    });
  }

  /**
   * Edit › Track Changes › Compare Document: every cell that differs from the same sheet of an older copy, as a change from it.
   * @returns {number} how many cells differ.
   */
  compareWith(document) {
    const found = [];
    for (const mine of this.model.sheets) {
      const theirs = (document?.sheets ?? []).find((x) => x.name === mine.name);
      if (!theirs) continue;
      found.push(...contentChanges([{ id: mine.id, cells: theirs.cells ?? {} }], [{ id: mine.id, cells: Object.fromEntries(mine.cells) }]));
    }
    this.untrackedRecord(() => {
      let id = this.model.changes.items.reduce((n, c) => Math.max(n, c.id), 0) + 1;
      for (const f of found) {
        if (changeAt(this.model.changes, f.sheet, f.row, f.col)) continue;
        this.model.changes.items.push({ id, type: 'content', ...f });
        id += 1;
      }
      this.model.changes.show = true;
      this.model.dirty = true;
    });
    return found.length;
  }

  /**
   * Edit › Track Changes › Merge Document: the changes another copy recorded in its cells, made here as changes waiting.
   * @returns {number} how many came in.
   */
  mergeFrom(document) {
    const theirs = cleanChanges(document?.changes).items.filter((c) => c.type === 'content');
    const sheetOf = (id) => (/^#\d+$/.test(id) ? document.sheets?.[Number(id.slice(1))] : (document.sheets ?? []).find((x) => x.id === id));
    let count = 0;
    this.untrackedRecord(() => {
      let id = this.model.changes.items.reduce((n, c) => Math.max(n, c.id), 0) + 1;
      for (const change of theirs) {
        const source = sheetOf(change.sheet);
        const mine = source && this.model.sheets.find((x) => x.name === source.name);
        if (!mine) continue;
        const now = inputOf(source.cells?.[`${change.row},${change.col}`]);
        const before = inputOf(mine.cell(change.row, change.col));
        if (JSON.stringify(now) === JSON.stringify(before)) continue;
        if (!now) this.engine.clearContent(mine.id, change.row, change.col);
        else if (now.f !== undefined) this.engine.setFormula(mine.id, change.row, change.col, now.f);
        else this.engine.setValue(mine.id, change.row, change.col, now.v);
        if (!changeAt(this.model.changes, mine.id, change.row, change.col)) {
          this.model.changes.items.push({ id, type: 'content', sheet: mine.id, row: change.row, col: change.col, before, ...(change.comment ? { comment: change.comment } : {}) });
          id += 1;
        }
        count += 1;
      }
      this.model.changes.show = true;
      this.model.dirty = true;
    });
    return count;
  }

  /** Tools › Language › For All Text: the document's language, in the file; empty goes back to the program's own. */
  setLanguage(tag) {
    return this.record(() => {
      this.model.language = cleanLanguage(tag);
      this.model.dirty = true;
    });
  }

  /** Every named database range, with the sheet it is on. */
  get databases() {
    return this.model.sheets.flatMap((sheet) => sheet.databases.map((d) => ({ ...d, sheetId: sheet.id, sheetName: sheet.name })));
  }

  /** Data › Define Range: names a range of this sheet, or changes the one of that name; false when the name is taken elsewhere or not a name. */
  defineDatabase({ name, area, header = true, provider = undefined }) {
    if (!DATABASE_NAME.test(String(name ?? ''))) return false;
    const other = this.databases.find((d) => d.name.toUpperCase() === name.toUpperCase());
    return this.record(() => {
      if (other) {
        const owner = this.model.sheetById(other.sheetId);
        owner.databases = owner.databases.filter((d) => d.name.toUpperCase() !== name.toUpperCase());
      }
      const kept = provider === undefined ? other?.provider : provider;
      this.sheet.databases = cleanDatabases([...this.sheet.databases, { name, area: { ...area }, header, ...(kept ? { provider: kept } : {}) }]);
      this.model.dirty = true;
    });
  }

  /**
   * Data › Data Provider: a table read from a file written from a cell, as a named range that remembers where it came from.
   * Refreshing the same name first empties what it last wrote.
   */
  importTable({ name, at, rows, provider }) {
    if (!DATABASE_NAME.test(String(name ?? ''))) return false;
    const old = this.databases.find((d) => d.name.toUpperCase() === name.toUpperCase());
    const width = rows.reduce((most, r) => Math.max(most, r.length), 1);
    const area = { top: at.row, left: at.col, bottom: at.row + Math.max(1, rows.length) - 1, right: at.col + width - 1 };
    return this.record(() => {
      if (old) {
        const owner = this.model.sheetById(old.sheetId);
        for (let r = old.area.top; r <= old.area.bottom; r += 1) for (let c = old.area.left; c <= old.area.right; c += 1) this.engine.setValue(owner.id, r, c, null);
        owner.databases = owner.databases.filter((d) => d.name !== old.name);
      }
      rows.forEach((line, r) => line.forEach((v, c) => this.engine.setValue(this.sheetId, at.row + r, at.col + c, v ?? null)));
      this.sheet.databases = cleanDatabases([...this.sheet.databases, { name, area, header: true, provider }]);
      this.model.dirty = true;
    });
  }

  /** Data › Define Range › Delete. */
  deleteDatabase(name) {
    const found = this.databases.find((d) => d.name.toUpperCase() === String(name).toUpperCase());
    if (!found) return false;
    return this.record(() => {
      const owner = this.model.sheetById(found.sheetId);
      owner.databases = owner.databases.filter((d) => d.name !== found.name);
      this.model.dirty = true;
    });
  }

  /** Data › Select Range: goes to a named range and selects it. */
  selectDatabase(name) {
    const found = this.databases.find((d) => d.name.toUpperCase() === String(name).toUpperCase());
    if (!found) return false;
    if (found.sheetId !== this.sheetId) this.switchSheet(found.sheetId);
    this.selectRange(found.area.top, found.area.left, found.area.bottom, found.area.right);
    return true;
  }

  /** Works out again which rows the filter hides. */
  refilter() {
    this.computeFiltered();
    this.onChange({ edited: false, layout: true });
  }

  /** The rows each sheet's filter hides, which are worked out rather than kept, so a restored state needs them again. */
  computeFiltered() {
    const named = (name) => this.model.sheets.find((each) => each.name === name) ?? null;
    for (const sheet of this.model.sheets) sheet.filtered = filteredRows(sheet, sheet.filter, named, this.model.styles);
  }

  /** Empties the rows of a block that repeat an earlier one, and closes the gaps. */
  removeDuplicates({ area = this.dataArea(), header = this.hasHeader(area), columns = null } = {}) {
    const repeated = new Set(duplicateRows(this.sheet, area, { header, columns }));
    if (repeated.size === 0) return 0;
    this.record(() => {
      let to = area.top + (header ? 1 : 0);
      for (let row = to; row <= area.bottom; row += 1) {
        if (repeated.has(row)) continue;
        for (let col = area.left; col <= area.right; col += 1) {
          const cell = this.sheet.cell(row, col);
          this.sheet.cells.delete(key(row, col));
          if (cell) this.sheet.cells.set(key(to, col), cell.f ? { ...cell, f: this.engine.translateFormula(cell.f, to - row, 0) } : cell);
        }
        to += 1;
      }
      for (let row = to; row <= area.bottom; row += 1) {
        for (let col = area.left; col <= area.right; col += 1) this.sheet.cells.delete(key(row, col));
      }
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.model.dirty = true;
    });
    return repeated.size;
  }

  /** Splits the text of a column into the columns to its right. */
  textToColumns(options = {}) {
    const { top, bottom, left } = this.selection;
    this.record(() => {
      for (let row = top; row <= bottom; row += 1) {
        const value = this.sheet.valueAt(row, left);
        if (typeof value !== 'string') continue;
        splitText(value, options).forEach((part, offset) => this.setCellQuietly(row, left + offset, part));
      }
    });
  }

  /**
   * Data › Multiple Operations: the chosen block filled with formulas that work the given formulas out again for each value
   * in its first column, its first row, or both.
   * @returns {?string} why nothing was written, or null
   */
  multipleOperations({ area, formulas, rowInput = null, colInput = null }) {
    if (!rowInput && !colInput) return 'Give a row input cell, a column input cell, or both';
    const cellRef = (ref) => `$${columnName(ref.col)}$${ref.row + 1}`;
    const targets = [];
    for (let r = formulas.top; r <= formulas.bottom; r += 1) for (let c = formulas.left; c <= formulas.right; c += 1) targets.push(cellRef({ row: r, col: c }));
    const cells = [];
    if (rowInput && colInput) {
      if (targets.length !== 1) return 'With both input cells, give one formula';
      for (let r = area.top + 1; r <= area.bottom; r += 1) {
        for (let c = area.left + 1; c <= area.right; c += 1) {
          cells.push([r, c, `=MULTIPLE.OPERATIONS(${targets[0]},${cellRef(colInput)},$${columnName(area.left)}${r + 1},${cellRef(rowInput)},${columnName(c)}$${area.top + 1})`]);
        }
      }
    } else if (colInput) {
      targets.forEach((target, j) => {
        for (let r = area.top; r <= area.bottom; r += 1) cells.push([r, area.left + 1 + j, `=MULTIPLE.OPERATIONS(${target},${cellRef(colInput)},$${columnName(area.left)}${r + 1})`]);
      });
    } else {
      targets.forEach((target, j) => {
        for (let c = area.left; c <= area.right; c += 1) cells.push([area.top + 1 + j, c, `=MULTIPLE.OPERATIONS(${target},${cellRef(rowInput)},${columnName(c)}$${area.top + 1})`]);
      });
    }
    if (!cells.length) return 'The block needs room beside its values for the results';
    this.record(() => { for (const [r, c, f] of cells) this.setCellQuietly(r, c, f); });
    return null;
  }

  /** How many cells a table written from here would cover that already have content. */
  filledIn(row, col, table) {
    let count = 0;
    table.forEach((line, r) => line.forEach((_, c) => { if (this.sheet.cell(row + r, col + c)) count += 1; }));
    return count;
  }

  /** Writes rows of inputs from a cell down and right, in one step that Undo takes back; blanks clear. */
  writeTable(row, col, table) {
    return this.record(() => {
      table.forEach((line, r) => line.forEach((v, c) => this.setCellQuietly(row + r, col + c, v === null || v === undefined ? '' : String(v))));
    });
  }

  /** Fills the selection with a series, from its first cell along the rows or the columns. */
  fillSeries({ direction = 'down', type = 'linear', step = 1, unit = 'day', stop = null, start = null } = {}) {
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      const down = direction === 'down';
      const outer = down ? [left, right] : [top, bottom];
      const length = down ? bottom - top + 1 : right - left + 1;
      for (let o = outer[0]; o <= outer[1]; o += 1) {
        const first = down ? this.sheet.valueAt(top, o) : this.sheet.valueAt(o, left);
        const from = start ?? (typeof first === 'number' ? first : 1);
        seriesValues(from, length, { type, step, unit, stop }).forEach((value, i) => {
          const [row, col] = down ? [top + i, o] : [o, left + i];
          this.engine.setValue(this.sheetId, row, col, value);
        });
      }
    });
  }

  /** Replaces the formulas in the selection with what they show. */
  formulasToValues() {
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      for (let row = top; row <= bottom; row += 1) {
        for (let col = left; col <= right; col += 1) {
          if (this.sheet.formulaAt(row, col)) this.engine.setValue(this.sheetId, row, col, this.sheet.valueAt(row, col));
        }
      }
    });
  }

  /** Adds a subtotal row after every group of a sorted block, and a grand total at the end. */
  subtotals({ area = this.dataArea(), groupCol, columns, fn = 9 }) {
    const breaks = groupBreaks(this.sheet, area, groupCol);
    this.record(() => {
      let start = area.top + 1;
      let inserted = 0;
      for (const at of breaks) {
        const row = at + inserted;
        this.engine.applyStructuralChange(this.sheetId, { axis: 'row', at: row, count: 1 });
        const label = this.sheet.valueAt(row - 1, groupCol);
        this.engine.setValue(this.sheetId, row, groupCol, `${label ?? ''} Total`.trim());
        for (const col of columns) {
          const name = a1(start + inserted, col).replace(/\d+$/, '');
          this.engine.setFormula(this.sheetId, row, col, `=SUBTOTAL(${fn},${name}${start + inserted + 1}:${name}${row})`);
        }
        inserted += 1;
        start = at;
      }
      const last = area.bottom + inserted + 1;
      this.engine.applyStructuralChange(this.sheetId, { axis: 'row', at: last, count: 1 });
      this.engine.setValue(this.sheetId, last, groupCol, 'Grand Total');
      for (const col of columns) {
        const name = a1(0, col).replace(/\d+$/, '');
        this.engine.setFormula(this.sheetId, last, col, `=SUBTOTAL(${fn},${name}${area.top + 2}:${name}${last})`);
      }
    });
  }

  // Finding

  /** Whether a cell matches what is looked for: its value, or its formula when asked. */
  matches(row, col, pattern, { inFormulas = false } = {}) {
    const formula = inFormulas ? this.sheet.formulaAt(row, col) : null;
    const value = formula ?? this.sheet.valueAt(row, col);
    if (value === null || value === undefined || value === '') return false;
    pattern.lastIndex = 0;
    return pattern.test(String(value));
  }

  /** The next cell after the active one that matches, wrapping round the sheet; null when none does. */
  findNext(query, options = {}) {
    const pattern = searchPattern(query, options);
    if (!pattern) return null;
    const places = [...this.sheet.cells.keys(), ...this.sheet.spills.keys()]
      .map((k) => k.split(',').map(Number))
      .sort((a, b) => (options.byColumns ? a[1] - b[1] || a[0] - b[0] : a[0] - b[0] || a[1] - b[1]));
    const after = (p) => (options.byColumns
      ? p[1] > this.active.col || (p[1] === this.active.col && p[0] > this.active.row)
      : p[0] > this.active.row || (p[0] === this.active.row && p[1] > this.active.col));
    const ordered = options.backwards ? places.reverse() : places;
    const start = options.backwards ? ordered.findIndex((p) => !after(p) && !(p[0] === this.active.row && p[1] === this.active.col))
      : ordered.findIndex(after);
    for (let i = 0; i < ordered.length; i += 1) {
      const p = ordered[((start === -1 ? 0 : start) + i) % ordered.length];
      if (this.matches(p[0], p[1], pattern, options)) {
        this.select(p[0], p[1]);
        return { row: p[0], col: p[1] };
      }
    }
    return null;
  }

  /** Replaces in every matching cell of the sheet, or of the selection; returns how many changed. */
  replaceAll(query, replacement, options = {}) {
    const pattern = searchPattern(query, { ...options, global: true });
    if (!pattern) return 0;
    const area = options.selectionOnly ? this.selection : null;
    let count = 0;
    // Only a regular expression gives $1 and $& a meaning; otherwise the text goes in as written.
    const written = options.regex ? replacement : () => replacement;
    this.record(() => {
      for (const [at, cell] of [...this.sheet.cells]) {
        const [row, col] = at.split(',').map(Number);
        if (area && (row < area.top || row > area.bottom || col < area.left || col > area.right)) continue;
        if (cell.f) {
          if (!options.inFormulas) continue;
          pattern.lastIndex = 0;
          if (!pattern.test(cell.f)) continue;
          const text = options.wholeCell ? replacement : cell.f.replace(pattern, written);
          this.engine.setFormula(this.sheetId, row, col, text);
          count += 1;
        } else if (cell.v !== undefined && cell.v !== null) {
          const shown = String(cell.v);
          pattern.lastIndex = 0;
          if (!pattern.test(shown)) continue;
          this.setCellQuietly(row, col, options.wholeCell ? replacement : shown.replace(pattern, written));
          count += 1;
        }
      }
    });
    return count;
  }

  /** Defines names from the labels in the selection's first row or first column. */
  namesFromLabels({ top = true } = {}) {
    const { top: t, bottom, left, right } = this.selection;
    const sheetName = this.sheet.name;
    const quoted = /^[A-Za-z_][A-Za-z0-9_]*$/.test(sheetName) ? sheetName : `'${sheetName.replace(/'/g, "''")}'`;
    let made = 0;
    this.record(() => {
      const lines = top ? range(left, right) : range(t, bottom);
      for (const line of lines) {
        const label = top ? this.sheet.valueAt(t, line) : this.sheet.valueAt(line, left);
        const name = String(label ?? '').trim().replace(/[^A-Za-z0-9_.]+/g, '_').replace(/^(\d)/, '_$1');
        if (!name) continue;
        const ref = top
          ? `${columnName(line)}$${t + 2}:$${columnName(line)}$${bottom + 1}`
          : `$${columnName(left + 1)}$${line + 1}:$${columnName(right)}$${line + 1}`;
        this.engine.setName(name, `=${quoted}!${top ? '$' : ''}${ref}`);
        made += 1;
      }
    });
    return made;
  }

  // Merging, hiding, freezing

  /** Shows a block as one cell; the other cells' content goes, as LibreOffice asks first. */
  merge(area = this.selection) {
    if (area.top === area.bottom && area.left === area.right) return false;
    this.record(() => {
      this.sheet.merges = this.sheet.merges.filter((m) => m.bottom < area.top || m.top > area.bottom || m.right < area.left || m.left > area.right);
      for (let row = area.top; row <= area.bottom; row += 1) {
        for (let col = area.left; col <= area.right; col += 1) {
          if (row !== area.top || col !== area.left) this.engine.clear(this.sheetId, row, col);
        }
      }
      this.sheet.merges.push({ ...area });
      this.active = { row: area.top, col: area.left };
      this.anchor = { row: area.bottom, col: area.right };
      this.model.dirty = true;
    });
    return true;
  }

  /** Whether merging the block would lose content beyond its first cell. */
  mergeLoses(area = this.selection) {
    for (let row = area.top; row <= area.bottom; row += 1) {
      for (let col = area.left; col <= area.right; col += 1) {
        if ((row !== area.top || col !== area.left) && this.sheet.cell(row, col)?.v !== undefined) return true;
      }
    }
    return false;
  }

  unmerge(area = this.selection) {
    this.record(() => {
      this.sheet.merges = this.sheet.merges.filter((m) => m.bottom < area.top || m.top > area.bottom || m.right < area.left || m.left > area.right);
      this.model.dirty = true;
    });
  }

  /** Hides or shows the selected rows or columns. */
  setHidden(axis, hidden) {
    const { top, bottom, left, right } = this.selection;
    const [from, to] = axis === 'row' ? [top, bottom] : [left, right];
    this.record(() => {
      for (let i = from; i <= to; i += 1) this.sheet.setHidden(axis, i, hidden);
      this.model.dirty = true;
    });
    this.onChange({ layout: true });
  }

  /** Keeps the rows above and the columns left of the active cell in view; nothing frozen at A1. */
  freeze(rows = this.active.row, cols = this.active.col) {
    this.record(() => {
      this.sheet.frozen = { rows, cols };
      if (rows || cols) this.sheet.split = null;
      this.model.dirty = true;
    });
  }

  /** View › Split Window: panes above and to the left that scroll on their own, in place of frozen ones; null takes them away. */
  setSplit(split) {
    this.record(() => {
      this.sheet.split = cleanSplit(split);
      if (this.sheet.split) this.sheet.frozen = { rows: 0, cols: 0 };
      this.model.dirty = true;
    });
    this.onChange({ layout: true });
  }

  // Cells

  /** Inserts empty cells, pushing the ones below or to the right along. */
  insertCells(shift = 'down') {
    const { top, bottom, left, right } = this.selection;
    this.record(() => {
      if (shift === 'down') {
        const area = { top, left, bottom: ROW_COUNT - 1, right };
        this.engine.moveBlock(this.sheetId, area, bottom - top + 1, 0);
      } else {
        const area = { top, left, bottom, right: COL_COUNT - 1 };
        this.engine.moveBlock(this.sheetId, area, 0, right - left + 1);
      }
    });
  }

  /** Deletes cells, pulling the ones below or to the right into their place; references to them break. */
  deleteCells(shift = 'up') {
    const area = this.selection;
    this.record(() => {
      this.engine.breakReferences(this.sheetId, area, shift === 'up');
      for (let row = area.top; row <= area.bottom; row += 1) {
        for (let col = area.left; col <= area.right; col += 1) this.sheet.cells.delete(key(row, col));
      }
      if (shift === 'up') {
        const below = { top: area.bottom + 1, left: area.left, bottom: ROW_COUNT - 1, right: area.right };
        this.engine.moveBlock(this.sheetId, below, -(area.bottom - area.top + 1), 0);
      } else {
        const beside = { top: area.top, left: area.right + 1, bottom: area.bottom, right: COL_COUNT - 1 };
        this.engine.moveBlock(this.sheetId, beside, 0, -(area.right - area.left + 1));
      }
    });
  }

  // Rows and columns

  insertRows(at, count = 1) {
    this.structural = { sheet: this.sheetId, axis: 'row', at, count: count };
    try {
      this.record(() => this.engine.applyStructuralChange(this.sheetId, { axis: 'row', at, count }));
    } finally {
      this.structural = null;
    }
  }

  deleteRows(at, count = 1) {
    this.structural = { sheet: this.sheetId, axis: 'row', at, count: -count };
    try {
      this.record(() => this.engine.applyStructuralChange(this.sheetId, { axis: 'row', at, count: -count }));
    } finally {
      this.structural = null;
    }
  }

  insertColumns(at, count = 1) {
    this.structural = { sheet: this.sheetId, axis: 'col', at, count: count };
    try {
      this.record(() => this.engine.applyStructuralChange(this.sheetId, { axis: 'col', at, count }));
    } finally {
      this.structural = null;
    }
  }

  deleteColumns(at, count = 1) {
    this.structural = { sheet: this.sheetId, axis: 'col', at, count: -count };
    try {
      this.record(() => this.engine.applyStructuralChange(this.sheetId, { axis: 'col', at, count: -count }));
    } finally {
      this.structural = null;
    }
  }

  // Sheets

  addSheet(name = null) {
    this.record(() => {
      const sheet = this.model.addSheet(name);
      this.model.activeSheetId = sheet.id;
      this.engine.rebuild();
    });
  }

  /** Renames a sheet and the formulas, names and charts that name it; false when the name is taken or empty. */
  renameSheet(id, name) {
    const sheet = this.model.sheetById(id);
    const cleaned = String(name ?? '').trim();
    if (!sheet || !cleaned || /[\[\]*?:/\\]/.test(cleaned) || cleaned.length > 100) return false;
    if (this.model.sheets.some((s) => s !== sheet && s.name.toLowerCase() === cleaned.toLowerCase())) return false;
    if (cleaned === sheet.name) return true;
    this.record(() => {
      const old = sheet.name;
      this.model.renameSheet(id, cleaned);
      this.engine.renameSheetReferences(old, cleaned);
      this.engine.rebuild();
    });
    return true;
  }

  /** Deletes a sheet; what pointed at it shows #REF!. */
  deleteSheet(id) {
    const sheet = this.model.sheetById(id);
    if (!sheet || this.model.sheets.length <= 1) return false;
    this.record(() => {
      this.model.removeSheet(id);
      this.engine.renameSheetReferences(sheet.name, null);
      this.engine.rebuild();
    });
    this.onChange({ sheet: true });
    return true;
  }

  /** Hides or shows a sheet. */
  setSheetHidden(id, hidden) {
    const sheet = this.model.sheetById(id);
    if (!sheet || sheet.hidden === hidden) return false;
    if (hidden && this.model.sheets.filter((s) => !s.hidden).length <= 1) return false;
    this.record(() => this.model.setSheetHidden(id, hidden));
    if (hidden) this.onChange({ sheet: true });
    return true;
  }

  /** Moves a sheet to a position, or copies it there under a new name. */
  moveSheet(id, to, { copy = false, name = null } = {}) {
    if (!this.model.sheetById(id)) return false;
    this.record(() => {
      if (copy) {
        const made = this.model.copySheet(id, to, name);
        this.model.activeSheetId = made.id;
        this.engine.rebuild();
      } else this.model.moveSheet(id, to);
    });
    this.onChange({ sheet: true });
    return true;
  }

  /** Sets the colour of a sheet's tab; null takes it away. */
  setTabColour(id, colour) {
    if (!this.model.sheetById(id)) return false;
    this.record(() => this.model.setTabColour(id, colour));
    return true;
  }

  /** Goes to the next or previous shown sheet. */
  stepSheet(direction) {
    const shown = this.model.sheets.filter((s) => !s.hidden);
    const at = shown.findIndex((s) => s.id === this.model.activeSheetId);
    const next = shown[at + direction];
    return next ? this.switchSheet(next.id) : false;
  }

  /** Turns one of the ways of showing the sheet on or off. */
  toggleView(key) {
    if (!(key in this.view)) return;
    this.view[key] = !this.view[key];
    this.onChange({});
  }

  switchSheet(id, { keepGroup = false } = {}) {
    this.commitEdit();
    if (!this.model.sheetById(id)) return false;
    if (!keepGroup || !this.grouped.has(id)) this.grouped.clear();
    this.model.activeSheetId = id;
    this.active = { row: 0, col: 0 };
    this.anchor = { row: 0, col: 0 };
    this.onChange({ sheet: true });
    return true;
  }

  // Group and outline

  /** The selected rows or columns as a run. */
  selectedRun(axis) {
    const { top, bottom, left, right } = this.selection;
    return axis === 'rows' ? { start: top, end: bottom } : { start: left, end: right };
  }

  /**
   * Groups the selected rows or columns, inside any group they fall in, at most seven deep.
   * @param {'rows'|'cols'} axis
   * @returns {?string} why it could not, or null
   */
  group(axis, run = this.selectedRun(axis)) {
    const list = this.sheet.groups[axis];
    if (list.some((g) => g.start === run.start && g.end === run.end)) return 'These are grouped already';
    const crosses = list.some((g) => (g.start < run.start && g.end >= run.start && g.end < run.end) || (run.start < g.start && run.end >= g.start && run.end < g.end));
    if (crosses) return 'A group cannot cross the edge of another';
    if (groupDepth(list, run) >= 7) return 'Groups go at most seven deep';
    this.record(() => {
      this.sheet.groups[axis] = [...list, { ...run }].sort((a, b) => a.start - b.start || b.end - a.end);
      this.model.dirty = true;
    }, axis === 'rows' ? 'rows' : 'columns');
    return null;
  }

  /** Takes away the innermost group the selection lies in, its details shown again. */
  ungroup(axis, run = this.selectedRun(axis)) {
    const list = this.sheet.groups[axis];
    const holding = list.filter((g) => g.start <= run.start && g.end >= run.end);
    const target = holding.sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
    if (!target) return false;
    this.record(() => {
      if (target.hidden) this.showGroupLines(axis, target, list.filter((g) => g !== target));
      this.sheet.groups[axis] = list.filter((g) => g !== target);
      this.model.dirty = true;
    }, axis === 'rows' ? 'rows' : 'columns');
    this.onChange({ layout: true });
    return true;
  }

  /** Shows the lines of a group, but not those an inner group still keeps hidden. */
  showGroupLines(axis, group, others = this.sheet.groups[axis]) {
    const line = axis === 'rows' ? 'row' : 'col';
    for (let i = group.start; i <= group.end; i += 1) {
      const kept = others.some((g) => g !== group && g.hidden && g.start >= group.start && g.end <= group.end && i >= g.start && i <= g.end);
      if (!kept) this.sheet.setHidden(line, i, false);
    }
  }

  /** Hides or shows the details of one group. */
  setGroupHidden(axis, group, hidden) {
    const line = axis === 'rows' ? 'row' : 'col';
    this.record(() => {
      const found = this.sheet.groups[axis].find((g) => g.start === group.start && g.end === group.end);
      if (!found) return;
      if (hidden) {
        found.hidden = true;
        for (let i = found.start; i <= found.end; i += 1) this.sheet.setHidden(line, i, true);
      } else {
        delete found.hidden;
        this.showGroupLines(axis, found);
      }
      this.model.dirty = true;
    }, axis === 'rows' ? 'rows' : 'columns');
    this.onChange({ layout: true });
  }

  /** Hides the details of the innermost shown group at the active cell, by rows and by columns. */
  hideDetails() {
    let done = false;
    for (const axis of ['rows', 'cols']) {
      const at = axis === 'rows' ? this.active.row : this.active.col;
      const open = this.sheet.groups[axis].filter((g) => !g.hidden && g.start <= at && g.end >= at).sort((a, b) => (a.end - a.start) - (b.end - b.start))[0];
      if (open) { this.setGroupHidden(axis, open, true); done = true; }
    }
    return done;
  }

  /** Shows the details of a hidden group at the active cell or just after it, as Calc's button below a group does. */
  showDetails() {
    let done = false;
    for (const axis of ['rows', 'cols']) {
      const at = axis === 'rows' ? this.active.row : this.active.col;
      const shut = this.sheet.groups[axis].filter((g) => g.hidden && ((g.start <= at && g.end >= at) || g.end + 1 === at || g.start - 1 === at))
        .sort((a, b) => (b.end - b.start) - (a.end - a.start))[0];
      if (shut) { this.setGroupHidden(axis, shut, false); done = true; }
    }
    return done;
  }

  /** Takes every group off the sheet, every line they hid shown again. */
  removeOutline() {
    this.record(() => {
      for (const axis of ['rows', 'cols']) {
        const line = axis === 'rows' ? 'row' : 'col';
        for (const g of this.sheet.groups[axis]) if (g.hidden) for (let i = g.start; i <= g.end; i += 1) this.sheet.setHidden(line, i, false);
        this.sheet.groups[axis] = [];
      }
      this.model.dirty = true;
    }, 'rows');
    this.onChange({ layout: true });
  }

  /**
   * Groups what formulas sum up, as Calc's AutoOutline: the rows a formula reads just above it, the columns just left of it.
   * @returns {number} how many groups were made
   */
  autoOutline() {
    const found = { rows: new Map(), cols: new Map() };
    for (const [at] of this.sheet.formulas()) {
      const [row, col] = at.split(',').map(Number);
      const held = this.engine.graph.precedents.get(`${this.sheetId}!${row},${col}`);
      for (const r of held?.ranges ?? []) {
        if (r.sheetId !== this.sheetId) continue;
        if (r.left === col && r.right === col && r.bottom === row - 1 && r.top < r.bottom) found.rows.set(`${r.top},${r.bottom}`, { start: r.top, end: r.bottom });
        if (r.top === row && r.bottom === row && r.right === col - 1 && r.left < r.right) found.cols.set(`${r.left},${r.right}`, { start: r.left, end: r.right });
      }
    }
    let made = 0;
    this.record(() => {
      for (const axis of ['rows', 'cols']) {
        const list = [...this.sheet.groups[axis]];
        for (const run of [...found[axis].values()].sort((a, b) => (b.end - b.start) - (a.end - a.start))) {
          const crosses = list.some((g) => (g.start === run.start && g.end === run.end) || (g.start < run.start && g.end >= run.start && g.end < run.end) || (run.start < g.start && run.end >= g.start && run.end < g.end));
          if (crosses || groupDepth(list, run) >= 7) continue;
          list.push(run);
          made += 1;
        }
        this.sheet.groups[axis] = list.sort((a, b) => a.start - b.start || b.end - a.end);
      }
      this.model.dirty = true;
    }, 'rows');
    this.onChange({ layout: true });
    return made;
  }

  // Detective

  /** The traces asked for on a sheet, and what they draw; kept while the document is open, as Calc keeps them. */
  detectiveOf(sheetId = this.sheetId) {
    this.detective ??= new Map();
    if (!this.detective.has(sheetId)) this.detective.set(sheetId, { traces: [], arrows: [], invalid: [], marking: false });
    return this.detective.get(sheetId);
  }

  /** Adds a level to a trace on the active cell, or starts one. */
  trace(kind, row = this.active.row, col = this.active.col) {
    this.commitEdit();
    const d = this.detectiveOf();
    const found = d.traces.find((t) => t.kind === kind && t.row === row && t.col === col);
    if (found && kind !== 'error') found.levels += 1;
    else if (!found) d.traces.push({ kind, row, col, levels: 1 });
    this.refreshTraces();
    return d.arrows.length;
  }

  /** Takes a level off the precedent or dependent trace of the active cell, or off the last one started. */
  untrace(kind) {
    const d = this.detectiveOf();
    const own = d.traces.find((t) => t.kind === kind && t.row === this.active.row && t.col === this.active.col);
    const found = own ?? [...d.traces].reverse().find((t) => t.kind === kind);
    if (!found) return;
    found.levels -= 1;
    if (found.levels <= 0) d.traces.splice(d.traces.indexOf(found), 1);
    this.refreshTraces();
  }

  /** Takes every arrow and circle off the sheet. */
  clearTraces() {
    const d = this.detectiveOf();
    d.traces = [];
    d.marking = false;
    this.refreshTraces();
  }

  /** Circles the cells their validation rule refuses, until the traces are taken off. */
  markInvalid() {
    this.detectiveOf().marking = true;
    this.refreshTraces();
    return this.detectiveOf().invalid.length;
  }

  /** Works the arrows and circles out again from the cells as they are now. */
  refreshTraces(sheetId = this.sheetId) {
    const d = this.detectiveOf(sheetId);
    const sheet = this.model.sheetById(sheetId);
    d.arrows = sheet ? traceArrows(this.engine, sheetId, d.traces) : [];
    d.invalid = sheet && d.marking ? invalidCells(sheet, this.engine) : [];
    this.onChange({ layout: true });
  }

  /** Whether the arrows follow each change, as Calc's AutoRefresh; on unless turned off. */
  get autoRefresh() {
    return this.detectiveAuto !== false;
  }

  setAutoRefresh(on) {
    this.detectiveAuto = Boolean(on);
    if (on) this.refreshTraces();
  }

  // Sheets selected together

  /** The sheets that change together, in the order of the document; the active one alone when none are grouped. */
  get groupedSheets() {
    return this.model.sheets.filter((s) => s.id === this.sheetId || this.grouped.has(s.id));
  }

  /**
   * Sheet › Fill Cells › Fill Sheets: the selection of the active sheet copied to the same cells of the others selected with it.
   * @param {{text?: boolean, numbers?: boolean, formulas?: boolean, comments?: boolean, formats?: boolean, skipEmpty?: boolean}} what
   * @returns {boolean}
   */
  fillSheets(what) {
    const others = this.groupedSheets.filter((x) => x.id !== this.sheetId);
    if (!others.length) return false;
    const { top, left, bottom, right } = this.selection;
    const source = this.sheet;
    return this.record(() => {
      for (const other of others) {
        for (let row = top; row <= bottom; row += 1) {
          for (let col = left; col <= right; col += 1) {
            const cell = source.cell(row, col);
            const empty = !cell || (cell.f === undefined && (cell.v === undefined || cell.v === null || cell.v === ''));
            if (empty && what.skipEmpty) continue;
            const kind = empty ? 'empty' : cell.f !== undefined ? 'formulas' : typeof cell.v === 'number' ? 'numbers' : 'text';
            if (kind === 'empty' ? what.text || what.numbers || what.formulas : what[kind]) {
              if (kind === 'empty') this.engine.clearContent(other.id, row, col);
              else if (kind === 'formulas') this.engine.setFormula(other.id, row, col, cell.f);
              else this.engine.setValue(other.id, row, col, cell.v);
            }
            if (what.formats) other.set(row, col, { s: cell?.s ?? null });
            if (what.comments) other.set(row, col, { n: cell?.n ?? null, ns: cell?.ns ?? null });
          }
        }
      }
      this.model.dirty = true;
    });
  }

  /** Selects several sheets, so what is typed or formatted on one goes to the same cells of each. */
  selectSheets(ids) {
    this.commitEdit();
    const wanted = new Set(ids.filter((id) => this.model.sheetById(id) && !this.model.sheetById(id).hidden));
    if (!wanted.has(this.sheetId) && wanted.size) this.model.activeSheetId = [...wanted][0];
    this.grouped = wanted.size > 1 ? wanted : new Set();
    this.onChange({ sheet: true });
  }

  /** Adds a sheet to the selected ones, or takes it out, as a Ctrl+click on its tab does. */
  toggleGrouped(id) {
    const ids = new Set(this.groupedSheets.map((s) => s.id));
    if (ids.has(id) && id !== this.sheetId) ids.delete(id);
    else ids.add(id);
    this.selectSheets([...ids]);
  }

  /** Selects the sheets from the active one to the next or previous shown one, as Calc's Select to Next Sheet. */
  selectToSheet(direction) {
    const shown = this.model.sheets.filter((s) => !s.hidden);
    const chosen = shown.filter((s) => this.grouped.has(s.id) || s.id === this.sheetId);
    const edge = direction > 0 ? chosen[chosen.length - 1] : chosen[0];
    const next = shown[shown.indexOf(edge) + direction];
    if (next) this.selectSheets([...chosen.map((s) => s.id), next.id]);
  }

  // Printing

  /** Changes how a sheet prints, as one step that can be undone. */
  setPrint(sheetId, changes) {
    const target = this.model.sheetById(sheetId);
    if (!target) return;
    const next = normalisePrint({ ...target.print, ...changes });
    if (JSON.stringify(next) === JSON.stringify(target.print)) return;
    this.record(() => {
      target.print = next;
      this.model.dirty = true;
    });
  }

  /** Starts a new page above the selection's top row, or stops doing so. */
  toggleRowBreak() {
    const row = this.selection.top;
    if (row === 0) return;
    const breaks = new Set(this.sheet.print.rowBreaks);
    if (breaks.has(row)) breaks.delete(row); else breaks.add(row);
    this.setPrint(this.sheetId, { rowBreaks: [...breaks] });
  }

  /** Starts a new page left of the selection's first column, or stops doing so. */
  toggleColumnBreak() {
    const col = this.selection.left;
    if (col === 0) return;
    const breaks = new Set(this.sheet.print.colBreaks);
    if (breaks.has(col)) breaks.delete(col); else breaks.add(col);
    this.setPrint(this.sheetId, { colBreaks: [...breaks] });
  }

  // Undo

  // Conditional formatting and validity

  /** The look conditional formatting gives a cell of the sheet in view. */
  conditionalStyleAt(row, col) {
    if (this.sheet.conditions.length === 0) return null;
    if (!this.looks || this.looks.sheet !== this.sheet) this.looks = new ConditionalLooks(this.sheet, this.engine);
    return this.looks.at(row, col);
  }

  /** Adds a conditional format over a block; it is tried after the ones already there. */
  addCondition(rule) {
    this.record(() => {
      this.sheet.conditions.push(structuredClone(rule));
      this.model.dirty = true;
    });
  }

  /** Removes every conditional format that touches a block. */
  clearConditions(area = this.selection) {
    this.record(() => {
      this.sheet.conditions = this.sheet.conditions.filter((rule) => !overlaps(rule.area, area));
      this.model.dirty = true;
    });
  }

  /** Sets what a block accepts, replacing the rules it had; null removes them. */
  setValidation(rule, area = this.selection) {
    this.record(() => {
      this.sheet.validations = this.sheet.validations.filter((each) => !overlaps(each.area, area));
      if (rule) this.sheet.validations.push({ ...structuredClone(rule), area: { ...area } });
      this.model.dirty = true;
    });
  }

  /** The rule on what a cell accepts, if it has one. */
  validationAt(row, col) {
    return validationAt(this.sheet, row, col);
  }

  /** The choices a cell offers from a list rule, or null. */
  choicesAt(row, col) {
    const rule = validationAt(this.sheet, row, col);
    return rule?.type === 'list' && rule.dropdown !== false ? listOptions(rule, this.sheet, this.engine) : null;
  }

  /**
   * Runs a change as one undo step, unless the document is read-only or a protection refuses it.
   * @param {Function} mutate
   * @param {?string} kind what the change is, for what a protected sheet allows: format, rows, insertRows, sort and the others
   * @returns {boolean} whether the change was kept
   */
  record(mutate, kind = null) {
    if (this.readOnly) {
      this.onChange({ refused: REFUSALS.readOnly });
      return false;
    }
    // Inside a change spread over several sheets, the outer step holds the undo and the check.
    if (this.spreading) {
      mutate();
      return true;
    }
    this.looks = null;
    this.stamp = (this.stamp ?? 0) + 1;
    const before = this.model.snapshot();
    const selectionBefore = { active: { ...this.active }, anchor: { ...this.anchor } };

    mutate();
    const why = this.guarding && this.protected ? breach(before, this.model.snapshot(), kind ?? this.kindNow ?? null) : null;
    if (why) {
      this.revert(before);
      this.onChange({ refused: REFUSALS[why] });
      return false;
    }

    if (this.model.changes.record && !this.untracked) this.noteChanges(before);
    this.undo.past.push({ ...before, selection: selectionBefore });
    if (this.undo.past.length > this.undo.limit) this.undo.past.shift();
    this.undo.future.length = 0;

    if (this.autoRefresh && this.detective?.size) for (const id of this.detective.keys()) this.refreshTraces(id);
    this.onChange({ edited: true });
    return true;
  }

  /** Does again what was last done, on the cells now selected, as Calc's Edit › Repeat. */
  repeat() {
    const last = this.lastAction;
    if (!last) return false;
    if (last.name === 'type') return this.setCell(this.active.row, this.active.col, last.args[0]);
    return this[last.name](...structuredClone(last.args));
  }

  /** Puts the document back as it was, results and filters worked out again. */
  revert(state) {
    this.model.restore(state);
    this.engine.rebuild();
    this.engine.recalculateAll();
    this.computeFiltered();
  }

  // Protection

  /** Whether anything in the document is protected, so a change is checked against it. */
  get protected() {
    return Boolean(this.model.structure || this.model.sheets.some((s) => s.protection));
  }

  /** Whether a cell is locked by its sheet's protection. */
  cellLocked(row, col, sheet = this.sheet) {
    if (!sheet.protection) return false;
    const id = sheet.cell(row, col)?.s;
    return !(id && this.model.styles[id]?.unlocked);
  }

  /** Whether a cell's formula is kept out of sight by its sheet's protection. */
  formulaHidden(row, col, sheet = this.sheet) {
    if (!sheet.protection) return false;
    const id = sheet.cell(row, col)?.s;
    return Boolean(id && this.model.styles[id]?.hideFormula);
  }

  /** Why a cell cannot be typed into, or null. */
  editRefusal(row, col) {
    if (this.readOnly) return REFUSALS.readOnly;
    return this.cellLocked(row, col) ? REFUSALS.cells : null;
  }

  /** Runs a change that a protection would refuse, for the changes that set or take off a protection. */
  unguarded(mutate) {
    this.guarding = false;
    try {
      return this.record(mutate);
    } finally {
      this.guarding = true;
    }
  }

  /**
   * Protects the sheet, or takes its protection off with null; the password was checked by the caller.
   * @param {?{lock: Object, allow: Object}} protection
   */
  setSheetProtection(protection, id = this.sheetId) {
    return this.unguarded(() => {
      const sheet = this.model.sheetById(id);
      sheet.protection = protection ? { lock: structuredClone(protection.lock ?? {}), allow: { ...protection.allow } } : null;
      this.model.dirty = true;
    });
  }

  /** Protects the order, names and number of sheets, or takes that off with null. */
  setStructureProtection(lock) {
    return this.unguarded(() => {
      this.model.structure = lock ? structuredClone(lock) : null;
      this.model.dirty = true;
    });
  }

  /** Turns read-only on or off; nothing changes while it is on, as in Calc's Edit Mode. */
  setReadOnly(on) {
    this.commitEdit();
    this.readOnly = Boolean(on);
    this.onChange({ layout: true });
  }

  step(direction) {
    this.looks = null;
    this.stamp = (this.stamp ?? 0) + 1;
    const stack = direction > 0 ? this.undo.future : this.undo.past;
    const entry = stack[stack.length - 1];
    if (!entry) return false;

    const moved = direction > 0 ? this.undo.redo() : this.undo.undo();
    if (!moved) return false;

    if (entry.selection) {
      this.active = { ...entry.selection.active };
      this.anchor = { ...entry.selection.anchor };
    }

    // The engine holds parsed trees keyed by cell, and restoring a snapshot
    // replaces every cell object, so the trees have to be rebuilt.
    this.engine.rebuild();
    this.engine.recalculateAll();
    this.computeFiltered();
    if (this.autoRefresh && this.detective?.size) for (const id of this.detective.keys()) this.refreshTraces(id);

    this.onChange({ edited: true });
    return true;
  }

  // CSV

  /**
   * What a CSV file looks like, so the interface can ask before importing.
   */
  static inspectCsv(text) {
    return sniff(text);
  }

  importCsv(text, { separator = ',', decimal = '.' } = {}) {
    const rows = parseCsv(text, { separator });

    this.record(() => {
      const sheet = this.sheet;
      sheet.cells.clear();
      // What was laid over the old cells goes with them.
      sheet.merges = [];
      sheet.filter = null;
      sheet.activeSheetView = null;

      rows.forEach((line, row) => {
        line.forEach((field, col) => {
          const value = coerce(field, { decimal });
          if (value !== null) sheet.set(row, col, { v: value });
        });
      });

      // The other sheets may read this one.
      this.engine.rebuild();
      this.engine.recalculateAll();
      this.computeFiltered();
      this.model.dirty = true;
    });

    return { rows: rows.length, columns: rows.reduce((most, r) => Math.max(most, r.length), 0) };
  }

  exportCsv({ separator = ',' } = {}) {
    const bounds = this.sheet.usedBounds();
    if (!bounds) return '';

    const rows = [];
    for (let row = bounds.top; row <= bounds.bottom; row += 1) {
      const line = [];
      for (let col = bounds.left; col <= bounds.right; col += 1) {
        const value = this.sheet.valueAt(row, col) ?? '';
        const format = typeof value === 'number' ? this.formatOfStyle(this.sheet.cell(row, col)?.s) : null;
        // Dates and times go out as they show, since their number means nothing elsewhere.
        line.push(isTimeFormat(format) ? formatValue(value, format) : value);
      }
      rows.push(line);
    }

    return toCsv(rows, { separator, neutralise: true });
  }
}

/** The cell a place of what was copied came from. */
const cameFrom = ({ origin, rows, cols }, r, c) => ({ row: rows?.[r] ?? origin.row + r, col: cols?.[c] ?? origin.col + c });

/** The step between two cells of a numeric series, or null. */
function seriesStep(first, second) {
  if (!first || !second) return null;
  if (first.f || second.f) return null;
  if (typeof first.v !== 'number' || typeof second.v !== 'number') return null;
  return second.v - first.v;
}

export { columnName, key };

const overlaps = (a, b) => !(a.bottom < b.top || a.top > b.bottom || a.right < b.left || a.left > b.right);

const range = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** What is looked for as a regular expression: escaped unless asked, the whole cell when asked. */
function searchPattern(query, { matchCase = false, wholeCell = false, regex = false, global = false } = {}) {
  if (!query) return null;
  let source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeCell) source = `^(?:${source})$`;
  try {
    return new RegExp(source, `${matchCase ? '' : 'i'}${global ? 'g' : ''}`);
  } catch {
    return null;
  }
}

/** The changes Edit › Repeat can do again, since each acts on the selection rather than a place it was given. */
const REPEATABLE = {
  clearSelection: 0, setBorders: 2, clearDirectFormatting: 0, applyStyle: 1, toggleLook: 1, setNumberFormat: 1, changeDecimals: 1,
  changeIndent: 1, changeTextCase: 1, deleteNotes: 1, fillDown: 0, fill: 1, setHidden: 2, formulasToValues: 0, merge: 0, unmerge: 0,
  formatCells: 1,
};
for (const [name, most] of Object.entries(REPEATABLE)) {
  const plain = SheetController.prototype[name];
  SheetController.prototype[name] = function remembered(...args) {
    const outer = this.repeating;
    this.repeating = true;
    try {
      return plain.apply(this, args);
    } finally {
      this.repeating = outer;
      // Only what was asked for from outside is remembered, and only when it acts on the selection alone.
      if (!outer && args.length <= most && args.every((a) => typeof a !== 'function')) this.lastAction = { name, args: structuredClone(args) };
    }
  };
}

/** The changes that go to every selected sheet when several are, each on the same cells. */
const SPREAD = ['setCell', 'clearSelection', 'formatCells', 'setBorders', 'clearDirectFormatting'];
for (const name of SPREAD) {
  const plain = SheetController.prototype[name];
  SheetController.prototype[name] = function spread(...args) {
    if (this.spreading || this.grouped.size < 2) return plain.apply(this, args);
    const home = this.sheetId;
    const ids = this.groupedSheets.map((s) => s.id);
    let result;
    this.record(() => {
      this.spreading = true;
      try {
        for (const id of ids) {
          this.model.activeSheetId = id;
          const out = plain.apply(this, args);
          if (id === home) result = out;
        }
      } finally {
        this.spreading = false;
        this.model.activeSheetId = home;
      }
    });
    return result;
  };
}

/** What each change is, for what a protected sheet allows; worked out from the arguments where they say. */
const KINDS = {
  formatCells: 'format', setBorders: 'format', clearDirectFormatting: 'format', applyStyle: 'format', applyStyleTo: 'format',
  toggleLook: 'format', setNumberFormat: 'format', changeDecimals: 'format', changeIndent: 'format', updateStyle: 'format', newStyle: 'format',
  setSize: (axis) => (axis === 'row' ? 'rows' : 'columns'), setHidden: (axis) => (axis === 'row' ? 'rows' : 'columns'),
  insertRows: 'insertRows', deleteRows: 'deleteRows', insertColumns: 'insertColumns', deleteColumns: 'deleteColumns',
  sort: 'sort', setFilter: 'filter', setFilterColumn: 'filter', refilter: 'filter',
  showSheetView: 'filter', newSheetView: 'filter', deleteSheetView: 'filter',
  insertSlicer: 'filter', setSlicerChoice: 'filter', setTimelineSpan: 'filter',
  createPivot: 'pivot', updatePivot: 'pivot', refreshPivots: 'pivot', deletePivot: 'pivot', setLink: 'link',
};
for (const [name, kind] of Object.entries(KINDS)) {
  const plain = SheetController.prototype[name];
  SheetController.prototype[name] = function kinded(...args) {
    const outer = this.kindNow;
    this.kindNow ??= typeof kind === 'function' ? kind(...args) : kind;
    try {
      return plain.apply(this, args);
    } finally {
      this.kindNow = outer;
    }
  };
}
