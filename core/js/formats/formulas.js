/** Formulas between Grid's syntax (Excel's A1) and the files': OpenFormula in ODF, Excel's own in OOXML. */

const CELL = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})/;
const COLUMN_ONLY = /^(\$?)([A-Za-z]{1,3}):(\$?)([A-Za-z]{1,3})(?![\w(])/;
const ROW_ONLY = /^(\$?)(\d{1,7}):(\$?)(\d{1,7})(?![\w(.])/;

/** Functions Excel writes with `_xlfn.`. */
const FUTURE = new Set([
  'AGGREGATE', 'ARABIC', 'BASE', 'BINOM.DIST', 'BINOM.INV', 'BITAND', 'BITOR', 'BITXOR', 'CEILING.MATH',
  'CEILING.PRECISE', 'CHISQ.DIST', 'CHISQ.INV', 'CONCAT', 'CONFIDENCE.NORM', 'COT', 'COVARIANCE.P',
  'COVARIANCE.S', 'CSC', 'DAYS', 'DECIMAL', 'EXPON.DIST', 'F.DIST', 'F.INV', 'FILTER', 'FLOOR.MATH',
  'FLOOR.PRECISE', 'FORECAST.LINEAR', 'FORMULATEXT', 'GAMMA', 'GAMMA.DIST', 'GAUSS', 'IFNA', 'IFS',
  'ISFORMULA', 'ISOWEEKNUM', 'LET', 'LOGNORM.DIST', 'MAXIFS', 'MINIFS', 'MODE.MULT', 'MODE.SNGL',
  'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV', 'NUMBERVALUE', 'PERCENTILE.EXC',
  'PERCENTILE.INC', 'PERCENTRANK.EXC', 'PERCENTRANK.INC', 'POISSON.DIST', 'QUARTILE.EXC',
  'QUARTILE.INC', 'RANDARRAY', 'RANK.AVG', 'RANK.EQ', 'SEC', 'SEQUENCE', 'SHEET', 'SHEETS', 'SINGLE',
  'SORT', 'SORTBY', 'STDEV.P', 'STDEV.S', 'SWITCH', 'T.DIST', 'T.INV', 'TEXTJOIN', 'UNICHAR',
  'UNICODE', 'UNIQUE', 'VAR.P', 'VAR.S', 'WEIBULL.DIST', 'XLOOKUP', 'XMATCH', 'XOR', 'Z.TEST',
  'CHOOSECOLS', 'CHOOSEROWS', 'DROP', 'EXPAND', 'HSTACK', 'VSTACK', 'TAKE', 'TEXTSPLIT', 'TOCOL', 'TOROW',
  'WRAPCOLS', 'WRAPROWS', 'TEXTBEFORE', 'TEXTAFTER',
  'BETA.DIST', 'BETA.INV', 'CHISQ.DIST.RT', 'CHISQ.INV.RT', 'CHISQ.TEST', 'CONFIDENCE.T', 'ERF.PRECISE', 'ERFC.PRECISE', 'F.DIST.RT', 'F.INV.RT', 'F.TEST', 'GAMMA.INV', 'GAMMALN.PRECISE', 'HYPGEOM.DIST', 'LOGNORM.INV', 'NEGBINOM.DIST', 'PERMUTATIONA', 'PHI', 'T.DIST.2T', 'T.DIST.RT', 'T.INV.2T', 'T.TEST', 'FORECAST.ETS', 'FORECAST.ETS.CONFINT', 'FORECAST.ETS.SEASONALITY', 'FORECAST.ETS.STAT', 'SKEW.P',
]);

/** Of those, the ones Excel also marks as worksheet functions. */
const WORKSHEET = new Set(['FILTER', 'SORT']);

/** Functions LibreOffice names under Microsoft's namespace in OpenFormula. */
const MICROSOFT = new Set(['CONCAT', 'IFS', 'MAXIFS', 'MINIFS', 'SWITCH', 'TEXTJOIN', 'XLOOKUP',
  'XMATCH', 'FILTER', 'SORT', 'SORTBY', 'UNIQUE', 'SEQUENCE', 'RANDARRAY', 'LET', 'FORECAST.LINEAR',
  'NETWORKDAYS.INTL', 'WORKDAY.INTL', 'CHOOSECOLS', 'CHOOSEROWS', 'DROP', 'EXPAND', 'HSTACK', 'VSTACK',
  'TAKE', 'TEXTSPLIT', 'TOCOL', 'TOROW', 'WRAPCOLS', 'WRAPROWS', 'MODE.SNGL', 'PERCENTILE.INC',
  'QUARTILE.INC', 'RANK.EQ', 'STDEV.P', 'STDEV.S', 'VAR.P', 'VAR.S', 'AGGREGATE', 'CEILING.MATH', 'CEILING.PRECISE',
  'FLOOR.MATH', 'FLOOR.PRECISE', 'ISO.CEILING', 'BAHTTEXT', 'ENCODEURL', 'FILTERXML', 'TEXTAFTER', 'TEXTBEFORE',
  'WEBSERVICE', 'PERCENTILE.EXC', 'QUARTILE.EXC',
  'BETA.DIST', 'BETA.INV', 'BINOM.DIST', 'BINOM.INV', 'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV', 'CHISQ.INV.RT', 'CHISQ.TEST', 'CONFIDENCE.NORM', 'CONFIDENCE.T', 'COVARIANCE.P', 'COVARIANCE.S', 'ERF.PRECISE', 'ERFC.PRECISE', 'EXPON.DIST', 'F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT', 'F.TEST', 'GAMMA.DIST', 'GAMMA.INV', 'GAMMALN.PRECISE', 'HYPGEOM.DIST', 'LOGNORM.DIST', 'LOGNORM.INV', 'MODE.MULT', 'NEGBINOM.DIST', 'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV', 'PERCENTRANK.EXC', 'PERCENTRANK.INC', 'POISSON.DIST', 'RANK.AVG', 'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV', 'T.INV.2T', 'T.TEST', 'WEIBULL.DIST', 'Z.TEST']);

/** Functions LibreOffice writes under a name of its own, as its oracle showed on 1 November 2026. */
const LIBREOFFICE = {
  DAYSINMONTH: 'ORG.OPENOFFICE.DAYSINMONTH', DAYSINYEAR: 'ORG.OPENOFFICE.DAYSINYEAR',
  ISLEAPYEAR: 'ORG.OPENOFFICE.ISLEAPYEAR', MONTHS: 'ORG.OPENOFFICE.MONTHS', WEEKS: 'ORG.OPENOFFICE.WEEKS',
  WEEKSINYEAR: 'ORG.OPENOFFICE.WEEKSINYEAR', YEARS: 'ORG.OPENOFFICE.YEARS', ERRORTYPE: 'ORG.OPENOFFICE.ERRORTYPE',
  STYLE: 'ORG.OPENOFFICE.STYLE', WEEKNUM_OOO: 'ORG.LIBREOFFICE.WEEKNUM_OOO', FOURIER: 'ORG.LIBREOFFICE.FOURIER',
  NETWORKDAYS_EXCEL2003: 'NETWORKDAYS', WEEKNUM_EXCEL2003: 'WEEKNUM',
  COLOR: 'ORG.LIBREOFFICE.COLOR', 'RAND.NV': 'ORG.LIBREOFFICE.RAND.NV', 'RANDBETWEEN.NV': 'ORG.LIBREOFFICE.RANDBETWEEN.NV',
  RAWSUBTRACT: 'ORG.LIBREOFFICE.RAWSUBTRACT', ROUNDSIG: 'ORG.LIBREOFFICE.ROUNDSIG', REGEX: 'ORG.LIBREOFFICE.REGEX',
  ROT13: 'ORG.OPENOFFICE.ROT13', CURRENT: 'ORG.OPENOFFICE.CURRENT', CONVERT_OOO: 'ORG.OPENOFFICE.CONVERT',
  'CEILING.XCL': 'COM.MICROSOFT.CEILING', 'FLOOR.XCL': 'COM.MICROSOFT.FLOOR', GCD_EXCEL2003: 'GCD', LCM_EXCEL2003: 'LCM',
  CUMIPMT_ADD: 'CUMIPMT', CUMPRINC_ADD: 'CUMPRINC', EFFECT_ADD: 'EFFECT', NOMINAL_ADD: 'NOMINAL',
  ISEVEN_ADD: 'ISEVEN', ISODD_ADD: 'ISODD',
  OPT_BARRIER: 'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTBARRIER',
  OPT_PROB_HIT: 'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTPROBHIT',
  OPT_PROB_INMONEY: 'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTPROBINMONEY',
  OPT_TOUCH: 'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTTOUCH',
  // Calc's additive smoothing is Excel's FORECAST.ETS family, and is written under Excel's names.
  'FORECAST.ETS.ADD': 'COM.MICROSOFT.FORECAST.ETS', 'FORECAST.ETS.PI.ADD': 'COM.MICROSOFT.FORECAST.ETS.CONFINT',
  'FORECAST.ETS.SEASONALITY': 'COM.MICROSOFT.FORECAST.ETS.SEASONALITY', 'FORECAST.ETS.STAT.ADD': 'COM.MICROSOFT.FORECAST.ETS.STAT',
  'FORECAST.ETS.MULT': 'ORG.LIBREOFFICE.FORECAST.ETS.MULT', 'FORECAST.ETS.PI.MULT': 'ORG.LIBREOFFICE.FORECAST.ETS.PI.MULT',
  'FORECAST.ETS.STAT.MULT': 'ORG.LIBREOFFICE.FORECAST.ETS.STAT.MULT',
  // The older distributions whose meaning OpenFormula changed are kept under LEGACY.
  CHIDIST: 'LEGACY.CHIDIST', CHIINV: 'LEGACY.CHIINV', CHITEST: 'LEGACY.CHITEST', FDIST: 'LEGACY.FDIST', FINV: 'LEGACY.FINV',
  NORMSDIST: 'LEGACY.NORMSDIST', NORMSINV: 'LEGACY.NORMSINV', TDIST: 'LEGACY.TDIST',
};

/** Names in an ODF file that are not Grid's name with a prefix taken off. */
const FROM_LIBREOFFICE = {
  'COM.MICROSOFT.CEILING': 'CEILING.XCL', 'COM.MICROSOFT.FLOOR': 'FLOOR.XCL', 'ORG.OPENOFFICE.CONVERT': 'CONVERT_OOO',
  'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTBARRIER': 'OPT_BARRIER',
  'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTPROBHIT': 'OPT_PROB_HIT',
  'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTPROBINMONEY': 'OPT_PROB_INMONEY',
  'COM.SUN.STAR.SHEET.ADDIN.PRICINGFUNCTIONS.GETOPTTOUCH': 'OPT_TOUCH',
  'COM.MICROSOFT.FORECAST.ETS': 'FORECAST.ETS.ADD', 'COM.MICROSOFT.FORECAST.ETS.CONFINT': 'FORECAST.ETS.PI.ADD',
  'COM.MICROSOFT.FORECAST.ETS.SEASONALITY': 'FORECAST.ETS.SEASONALITY', 'COM.MICROSOFT.FORECAST.ETS.STAT': 'FORECAST.ETS.STAT.ADD',
};

/** A sheet name as a reference writes it: quoted when it has to be. */
export function quoteSheet(name) {
  // A dot parts the sheet from the cell in OpenDocument, so a name with one is quoted; Excel reads it quoted too.
  return /^[A-Za-z_]\w*$/.test(name) && !CELL.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
}

/**
 * Splits Excel-syntax formula text into the pieces translation cares about:
 * strings, references, function names and the rest, character by character.
 */
function scanExcel(text, visit) {
  let out = '';
  let i = 0;
  let braces = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && !(text[j] === '"' && text[j + 1] !== '"')) j += text[j] === '"' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (c === '{') braces += 1;
    if (c === '}') braces -= 1;
    const rest = text.slice(i);
    const word = /^(?:'(?:[^']|'')+'|[A-Za-z_$][\w.$]*)/.exec(rest);
    if (word && !/[\w.$]/.test(text[i - 1] ?? '')) {
      const result = visit({ kind: 'word', text: rest, at: i, braces, word: word[0] });
      if (result) {
        out += result.out;
        i += result.length;
        continue;
      }
    }
    const digits = /^\$?\d{1,7}:\$?\d{1,7}/.exec(rest);
    if (digits && !/[\w.]/.test(text[i - 1] ?? '')) {
      const result = visit({ kind: 'rows', text: rest, at: i, braces });
      if (result) {
        out += result.out;
        i += result.length;
        continue;
      }
    }
    const symbol = visit({ kind: 'char', char: c, text: rest, braces });
    out += typeof symbol === 'object' && symbol ? symbol.out : symbol ?? c;
    i += typeof symbol === 'object' && symbol ? symbol.length : 1;
  }
  return out;
}

/** A reference at the start of `text`: its sheet, its two corners, and its length; null if none. */
function readReference(text) {
  let sheet = null;
  let at = 0;
  const quoted = /^'((?:[^']|'')+)'!/.exec(text);
  const plain = /^([A-Za-z_][\w.]*)!/.exec(text);
  if (quoted) {
    sheet = quoted[1].replace(/''/g, "'");
    at = quoted[0].length;
  } else if (plain) {
    sheet = plain[1];
    at = plain[0].length;
  }
  const rest = text.slice(at);
  const column = COLUMN_ONLY.exec(rest);
  if (column) {
    return { sheet, from: `${column[1]}${column[2]}`, to: `${column[3]}${column[4]}`, length: at + column[0].length, whole: 'columns' };
  }
  const row = ROW_ONLY.exec(rest);
  if (row) {
    return { sheet, from: `${row[1]}${row[2]}`, to: `${row[3]}${row[4]}`, length: at + row[0].length, whole: 'rows' };
  }
  const first = CELL.exec(rest);
  if (!first) return null;
  let length = first[0].length;
  if (/[\w(.]/.test(rest[length] ?? '')) return null;
  let to = null;
  if (rest[length] === ':') {
    const second = CELL.exec(rest.slice(length + 1));
    if (second && !/[\w(.]/.test(rest[length + 1 + second[0].length] ?? '')) {
      to = second[0];
      length += 1 + second[0].length;
    }
  }
  return { sheet, from: first[0], to, length: at + length };
}

// OpenFormula to Grid

/**
 * `of:=SUM([.A1:.B2];[$Sheet2.C3])` to `=SUM(A1:B2,Sheet2!C3)`.
 * @returns {{formula: string, problems: string[]}}
 */
export function fromOpenFormula(text) {
  const problems = [];
  const source = String(text);
  if (/^msoxl:=/.test(source)) return { formula: `=${source.slice(7)}`, problems };
  const body = source.replace(/^(of|oooc):=?/, '').replace(/^=/, '');

  let out = '';
  let braces = 0;
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === '"') {
      let j = i + 1;
      while (j < body.length && !(body[j] === '"' && body[j + 1] !== '"')) j += body[j] === '"' ? 2 : 1;
      out += body.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === '[') {
      let j = i + 1;
      let quote = false;
      while (j < body.length && (quote || body[j] !== ']')) {
        if (body[j] === "'") quote = !quote;
        j += 1;
      }
      out += odfReference(body.slice(i + 1, j), problems);
      i = j;
      continue;
    }
    // An error written as it is, such as #REF! or #N/A, keeps its `!` and `/`.
    const error = c === '#' ? /^#(?:REF!|N\/A|DIV\/0!|VALUE!|NAME\?|NUM!|NULL!)/i.exec(body.slice(i)) : null;
    if (error) {
      out += error[0].toUpperCase();
      i += error[0].length - 1;
      continue;
    }
    if (c === '{') braces += 1;
    if (c === '}') braces -= 1;
    if (c === ';') out += ',';
    else if (c === '|' && braces > 0) out += ';';
    else if (c === '~') {
      problems.push('Unions of ranges (~)');
      out += ',';
    } else if (c === '!') {
      problems.push('Intersections of ranges (!)');
      out += ' ';
    } else out += c;
  }
  // Microsoft's own functions, by their plain names.
  out = out.replace(/\b((?:COM|ORG)\.[A-Z][A-Z0-9._]*)\s*\(/gi,
    (whole, name) => (FROM_LIBREOFFICE[name.toUpperCase()] ? `${FROM_LIBREOFFICE[name.toUpperCase()]}(` : whole));
  out = out.replace(/\b(?:COM\.MICROSOFT|ORG\.OPENOFFICE|ORG\.LIBREOFFICE|LEGACY)\.([A-Z][A-Z0-9._]*)\s*\(/gi, '$1(');
  return { formula: `=${out}`, problems };
}

/** One bracketed ODF reference, in Grid's syntax. */
function odfReference(inner, problems) {
  if (/^#REF!/i.test(inner) || inner.includes('#REF!')) return '#REF!';
  if (/^'[^']*'#|^[a-z]+:\/\//i.test(inner)) {
    problems.push('References to other files');
    return '#REF!';
  }
  const parts = splitOutsideQuotes(inner, ':');
  let sheet = null;
  const cells = parts.map((part) => {
    // Without quotes the last dot is the one before the cell: files GRT wrote before had such names bare.
    const match = /^\$?(?:'((?:[^']|'')*)'|([^']*))?\.([^.]*)$/.exec(part);
    if (!match) return part;
    const named = match[1] !== undefined ? match[1].replace(/''/g, "'") : (match[2] || null);
    if (named) {
      if (sheet && named !== sheet) problems.push('References across several sheets');
      sheet ??= named;
    }
    return match[3];
  });
  const prefix = sheet ? `${quoteSheet(sheet)}!` : '';
  return `${prefix}${cells.join(':')}`;
}

function splitOutsideQuotes(text, separator) {
  const parts = [];
  let quote = false;
  let current = '';
  for (const c of text) {
    if (c === "'") quote = !quote;
    if (c === separator && !quote) {
      parts.push(current);
      current = '';
    } else current += c;
  }
  parts.push(current);
  return parts;
}

// Grid to OpenFormula

/** `=SUM(A1:B2,Sheet2!C3)` to `of:=SUM([.A1:.B2];[$Sheet2.C3])`. */
export function toOpenFormula(formula) {
  const body = String(formula).replace(/^=/, '');
  const out = scanExcel(body, (piece) => {
    if (piece.kind === 'word' || piece.kind === 'rows') {
      const reference = readReference(piece.text);
      if (reference) {
        const sheet = reference.sheet ? `$${quoteSheet(reference.sheet)}` : '';
        const from = `${sheet}.${reference.from}`;
        const text = reference.to ? `[${from}:.${reference.to}]` : `[${from}]`;
        return { out: text, length: reference.length };
      }
      if (piece.kind === 'word') {
        const name = /^[A-Za-z_][\w.]*/.exec(piece.text)?.[0];
        if (name && piece.text[name.length] === '(' && MICROSOFT.has(name.toUpperCase())) {
          return { out: `COM.MICROSOFT.${name.toUpperCase()}`, length: name.length };
        }
        if (name && piece.text[name.length] === '(' && LIBREOFFICE[name.toUpperCase()]) {
          return { out: LIBREOFFICE[name.toUpperCase()], length: name.length };
        }
        if (name) return { out: name, length: name.length };
      }
      return null;
    }
    // A reference that was lost is written as LibreOffice writes it.
    if (piece.char === '#' && /^#REF!/i.test(piece.text)) return { out: '[#REF!]', length: 5 };
    // Columns of an array constant are split by `;` there, and rows by `|`.
    if (piece.char === ',') return ';';
    if (piece.char === ';') return piece.braces > 0 ? '|' : ';';
    return null;
  });
  return `of:=${out}`;
}

// Excel's own

/** `_xlfn.CONCAT(A1,B1)` to `=CONCAT(A1,B1)`. */
export function fromExcelFormula(text) {
  const plain = String(text).replace(/\b(?:_xl(?:fn|ws)\.)+(?=[A-Za-z])/g, '')
    .replace(/(^|[^\w.])([A-Za-z][\w.]*)\s*\(/g, (whole, before, name) => (FROM_EXCEL[name.toUpperCase()] ? `${before}${FROM_EXCEL[name.toUpperCase()]}(` : whole));
  // Excel's CEILING and FLOOR round as Calc's .XCL versions do, not as Calc's own.
  return `=${plain.replace(/(^|[^\w.])(CEILING|FLOOR)\s*\(/gi, (_, before, name) => `${before}${name.toUpperCase()}.XCL(`)}`;
}

/** Grid's names that Excel knows under another. */
const TO_EXCEL = {
  'CEILING.XCL': 'CEILING', 'FLOOR.XCL': 'FLOOR', GCD_EXCEL2003: 'GCD', LCM_EXCEL2003: 'LCM', CUMIPMT_ADD: 'CUMIPMT',
  CUMPRINC_ADD: 'CUMPRINC', EFFECT_ADD: 'EFFECT', NOMINAL_ADD: 'NOMINAL', ISEVEN_ADD: 'ISEVEN', ISODD_ADD: 'ISODD',
  SKEWP: '_xlfn.SKEW.P', 'FORECAST.ETS.ADD': '_xlfn.FORECAST.ETS', 'FORECAST.ETS.PI.ADD': '_xlfn.FORECAST.ETS.CONFINT',
  'FORECAST.ETS.SEASONALITY': '_xlfn.FORECAST.ETS.SEASONALITY', 'FORECAST.ETS.STAT.ADD': '_xlfn.FORECAST.ETS.STAT',
};

/** Excel's names that are Grid's under another. */
const FROM_EXCEL = {
  'SKEW.P': 'SKEWP', 'FORECAST.ETS': 'FORECAST.ETS.ADD', 'FORECAST.ETS.CONFINT': 'FORECAST.ETS.PI.ADD',
  'FORECAST.ETS.STAT': 'FORECAST.ETS.STAT.ADD',
};

/** Calc's older functions whose optional arguments Excel lacks, written in full as LibreOffice writes them. */
const FILLED = {
  HYPGEOMDIST: (a) => `_xlfn.HYPGEOM.DIST(${[...a.slice(0, 4), a[4] ?? '0'].join(',')})`,
  LOGINV: (a) => `LOGINV(${[a[0], a[1] ?? '0', a[2] ?? '1'].join(',')})`,
  LOGNORMDIST: (a) => (a.length >= 4 ? `_xlfn.LOGNORM.DIST(${a.join(',')})` : `LOGNORMDIST(${[a[0], a[1] ?? '0', a[2] ?? '1'].join(',')})`),
  NORMDIST: (a) => `NORMDIST(${[...a.slice(0, 3), a[3] ?? '1'].join(',')})`,
};

/** Where a text in double quotes, or a sheet name in single ones, ends; a doubled quote stays inside. */
function quoteEnd(text, at) {
  const q = text[at];
  let j = at + 1;
  while (j < text.length && !(text[j] === q && text[j + 1] !== q)) j += text[j] === q ? 2 : 1;
  return j;
}

/** The calls to those functions in an Excel formula, rewritten, the ones inside them too. */
function fillCalls(text) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '"' || text[i] === "'") {
      const end = quoteEnd(text, i);
      out += text.slice(i, end + 1);
      i = end + 1;
      continue;
    }
    const call = /^([A-Za-z_][\w.]*)\(/.exec(text.slice(i));
    if (!call || /[\w.$]/.test(text[i - 1] ?? '')) { out += text[i]; i += 1; continue; }
    const rule = FILLED[call[1].toUpperCase()];
    // The arguments, split where a comma stands outside brackets, braces and quotes.
    const args = [];
    let depth = 0;
    let start = i + call[0].length;
    let j = start;
    for (; j < text.length; j += 1) {
      const c = text[j];
      if (c === '"' || c === "'") { j = quoteEnd(text, j); continue; }
      if (c === '(' || c === '{') depth += 1;
      else if ((c === ')' || c === '}') && depth > 0) depth -= 1;
      else if (c === ')') break;
      else if (c === ',' && depth === 0) { args.push(text.slice(start, j)); start = j + 1; }
    }
    if (j >= text.length) { out += text.slice(i); break; }
    const last = text.slice(start, j);
    if (args.length || last !== '') args.push(last);
    const inner = args.map(fillCalls);
    out += rule ? rule(inner) : `${call[1]}(${inner.join(',')})`;
    i = j + 1;
  }
  return out;
}

/** `=CONCAT(A1;B1)` to `_xlfn.CONCAT(A1,B1)`, as Excel stores it. */
export function toExcelFormula(formula) {
  const body = String(formula).replace(/^=/, '');
  const written = scanExcel(body, (piece) => {
    if (piece.kind === 'word') {
      const reference = readReference(piece.text);
      if (reference) return { out: piece.text.slice(0, reference.length), length: reference.length };
      const name = /^[A-Za-z_][\w.]*/.exec(piece.text)?.[0];
      if (name && piece.text[name.length] === '(' && FUTURE.has(name.toUpperCase())) {
        const prefix = WORKSHEET.has(name.toUpperCase()) ? '_xlfn._xlws.' : '_xlfn.';
        return { out: `${prefix}${name.toUpperCase()}`, length: name.length };
      }
      if (name && piece.text[name.length] === '(' && TO_EXCEL[name.toUpperCase()]) return { out: TO_EXCEL[name.toUpperCase()], length: name.length };
      // Calc's own CEILING and FLOOR, which take a mode, are Excel's .MATH ones, as LibreOffice writes them.
      if (name && piece.text[name.length] === '(' && /^(CEILING|FLOOR)$/i.test(name)) return { out: `_xlfn.${name.toUpperCase()}.MATH`, length: name.length };
      if (name) return { out: name, length: name.length };
      return null;
    }
    if (piece.kind === 'rows') return null;
    if (piece.char === ';') return ',';
    return null;
  });
  return /(HYPGEOMDIST|LOGINV|LOGNORMDIST|NORMDIST)\(/i.test(written) ? fillCalls(written) : written;
}

/**
 * A formula moved by some rows and columns, as Excel's shared formulas are:
 * relative parts move, `$` parts stay.
 */
export function shiftFormula(formula, rows, cols) {
  const body = String(formula).replace(/^=/, '');
  const moveCell = (cell) => {
    const match = CELL.exec(cell);
    if (!match) return cell;
    const [, absCol, letters, absRow, digits] = match;
    const col = absCol ? letters : columnLetters(columnIndex(letters) + cols);
    const row = absRow ? digits : String(Number(digits) + rows);
    if (!col || Number(row) < 1) return '#REF!';
    return `${absCol}${col}${absRow}${row}`;
  };
  const moveColumn = (part) => {
    const match = /^(\$?)([A-Za-z]{1,3})$/.exec(part);
    return match[1] ? part : columnLetters(columnIndex(match[2]) + cols) ?? '#REF!';
  };
  const moveRow = (part) => {
    const match = /^(\$?)(\d+)$/.exec(part);
    return match[1] ? part : String(Number(match[2]) + rows);
  };
  const moved = scanExcel(body, (piece) => {
    if (piece.kind !== 'word' && piece.kind !== 'rows') return null;
    const reference = readReference(piece.text);
    if (!reference) {
      if (piece.kind === 'word') {
        const name = /^[A-Za-z_][\w.]*/.exec(piece.text)?.[0];
        return name ? { out: name, length: name.length } : null;
      }
      return null;
    }
    const prefix = reference.sheet ? `${quoteSheet(reference.sheet)}!` : '';
    let text;
    if (reference.whole === 'columns') text = `${moveColumn(reference.from)}:${moveColumn(reference.to)}`;
    else if (reference.whole === 'rows') text = `${moveRow(reference.from)}:${moveRow(reference.to)}`;
    else text = reference.to ? `${moveCell(reference.from)}:${moveCell(reference.to)}` : moveCell(reference.from);
    return { out: `${prefix}${text}`, length: reference.length };
  });
  return `=${moved}`;
}

export function columnIndex(letters) {
  let index = 0;
  for (const c of letters.toUpperCase()) index = index * 26 + (c.charCodeAt(0) - 64);
  return index - 1;
}

export function columnLetters(index) {
  if (index < 0 || index > 16383) return null;
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** `B3` as a zero-based row and column. */
export function parseCell(address) {
  const text = typeof address === 'string' ? address : String(address);
  const out = { row: 0, col: 0 };
  return parseCellIn(text, 0, text.length, out) ? out : null;
}

/** Reads a cell's name between two places of a text into `out`, without copying it; false when it is not one. */
export function parseCellIn(text, from, to, out) {
  // Read a character at a time: a large sheet names a million cells this way.
  let i = text.charCodeAt(from) === 36 && from < to ? from + 1 : from;
  const start = i;
  let col = 0;
  for (; i < to; i += 1) {
    let c = text.charCodeAt(i);
    if (c >= 97 && c <= 122) c -= 32;
    if (c < 65 || c > 90) break;
    col = col * 26 + (c - 64);
  }
  if (i - start < 1 || i - start > 3) return false;
  if (i < to && text.charCodeAt(i) === 36) i += 1;
  const digits = i;
  let row = 0;
  for (; i < to; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 48 || c > 57) return false;
    row = row * 10 + (c - 48);
  }
  if (i === digits) return false;
  out.row = row - 1;
  out.col = col - 1;
  return true;
}
