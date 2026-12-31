/** Data › Statistics: Calc's analysis tools, each writing a table of live formulas over the input range. */

import { columnName } from './references.js';

const abs = (row, col) => `$${columnName(col)}$${row + 1}`;
const range = (a) => `${abs(a.top, a.left)}:${abs(a.bottom, a.right)}`;

/** A reference to the input from where the results go, the sheet named when it is another one. */
function referrer(sheetName, here) {
  let prefix = '';
  if (sheetName && sheetName !== here) {
    if (sheetName.includes("'")) throw new Error('A sheet whose name has an apostrophe cannot be referred to');
    prefix = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(sheetName) ? `${sheetName}!` : `'${sheetName}'!`;
  }
  const ref = (a) => prefix + range(a);
  ref.point = (row, col) => prefix + abs(row, col);
  return ref;
}

/** The groups of the input, each a column or a row, without the label when the first cell is one. */
export function groupsOf(area, { by = 'columns', labels = false, labelAt = () => '' } = {}) {
  const out = [];
  if (by === 'rows') {
    for (let row = area.top; row <= area.bottom; row += 1) {
      const left = area.left + (labels ? 1 : 0);
      out.push({ name: labels ? String(labelAt(row, area.left) ?? '') || `Row ${out.length + 1}` : `Row ${out.length + 1}`, area: { top: row, bottom: row, left, right: area.right } });
    }
  } else {
    for (let col = area.left; col <= area.right; col += 1) {
      const top = area.top + (labels ? 1 : 0);
      out.push({ name: labels ? String(labelAt(area.top, col) ?? '') || `Column ${out.length + 1}` : `Column ${out.length + 1}`, area: { top, bottom: area.bottom, left: col, right: col } });
    }
  }
  if (out.some((g) => g.area.top > g.area.bottom || g.area.left > g.area.right)) throw new Error('The input range has no values beside its labels');
  return out;
}

export const TOOLS = {
  sampling: 'Sampling', descriptive: 'Descriptive Statistics', anova: 'Analysis of Variance (ANOVA)', correlation: 'Correlation',
  covariance: 'Covariance', smoothing: 'Exponential Smoothing', moving: 'Moving Average', regression: 'Regression', ttest: 'Paired t-test',
  ftest: 'F-test', ztest: 'Z-test', chisquare: 'Chi-square Test', fourier: 'Fourier Analysis',
};

/**
 * The table a tool writes, as rows of cell inputs from the top left of the results.
 * @param {string} tool one of TOOLS' keys
 * @param {{area: object, at: {row: number, col: number}, sheetName?: string, here?: string, by?: string, labels?: boolean,
 *   labelAt?: Function, valueAt?: Function, alpha?: number, ...}} options
 * @returns {Array<Array<string|number|null>>}
 */
export function analysisTable(tool, options) {
  const ref = referrer(options.sheetName, options.here);
  const groups = groupsOf(options.area, options);
  const at = options.at;
  const cell = (r, c) => abs(at.row + r, at.col + c);
  const alpha = Number.isFinite(options.alpha) ? options.alpha : 0.05;
  const build = BUILDERS[tool];
  if (!build) throw new Error(`There is no tool called ${tool}`);
  return build({ ...options, ref, groups, cell, alpha });
}

const two = (groups) => {
  if (groups.length < 2) throw new Error('This test needs two variables, in two columns or two rows');
  return [groups[0], groups[1]];
};

const BUILDERS = {
  sampling({ groups, valueAt, method = 'random', size = 1, period = 1, replace = false, random = Math.random }) {
    const columns = groups.map((g) => {
      const values = [];
      for (let r = g.area.top; r <= g.area.bottom; r += 1) for (let c = g.area.left; c <= g.area.right; c += 1) values.push(valueAt(r, c));
      if (method === 'periodic') {
        const step = Math.max(1, Math.floor(period));
        return values.filter((_, i) => (i + 1) % step === 0);
      }
      const n = Math.max(0, Math.floor(size));
      if (replace) return Array.from({ length: n }, () => values[Math.floor(random() * values.length)]);
      const pool = [...values];
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const j = Math.floor(random() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      return pool.slice(0, Math.min(n, pool.length));
    });
    const length = Math.max(0, ...columns.map((c) => c.length));
    return [groups.map((g) => g.name), ...Array.from({ length }, (_, i) => columns.map((c) => c[i] ?? null))];
  },

  descriptive({ groups, ref }) {
    const rows = [
      ['Mean', (r) => `=AVERAGE(${r})`], ['Standard Error', (r) => `=SQRT(VAR(${r})/COUNT(${r}))`], ['Mode', (r) => `=MODE(${r})`],
      ['Median', (r) => `=MEDIAN(${r})`], ['First Quartile', (r) => `=QUARTILE(${r},1)`], ['Third Quartile', (r) => `=QUARTILE(${r},3)`],
      ['Variance', (r) => `=VAR(${r})`], ['Standard Deviation', (r) => `=STDEV(${r})`], ['Kurtosis', (r) => `=KURT(${r})`],
      ['Skewness', (r) => `=SKEW(${r})`], ['Range', (r) => `=MAX(${r})-MIN(${r})`], ['Minimum', (r) => `=MIN(${r})`],
      ['Maximum', (r) => `=MAX(${r})`], ['Sum', (r) => `=SUM(${r})`], ['Count', (r) => `=COUNT(${r})`],
    ];
    return [[null, ...groups.map((g) => g.name)], ...rows.map(([name, f]) => [name, ...groups.map((g) => f(ref(g.area)))])];
  },

  anova({ groups, ref, cell, alpha, factor = 'single', by }) {
    if (factor === 'two') {
      if (by === 'rows') throw new Error('Two-factor ANOVA reads its factor levels from columns');
      return twoFactor({ groups, ref, cell, alpha });
    }
    const k = groups.length;
    const all = groups.map((g) => ref(g.area)).join(',');
    const summary = groups.map((g) => {
      const r = ref(g.area);
      return [g.name, `=COUNT(${r})`, `=SUM(${r})`, `=AVERAGE(${r})`, `=VAR(${r})`];
    });
    const top = 4 + k;
    const within = groups.map((g) => `DEVSQ(${ref(g.area)})`).join('+');
    return [
      ['ANOVA - Single Factor'],
      ['Alpha', alpha],
      ['Groups', 'Count', 'Sum', 'Mean', 'Variance'],
      ...summary,
      [],
      ['Source of Variation', 'SS', 'df', 'MS', 'F', 'P-value', 'F critical'],
      ['Between Groups', `=DEVSQ(${all})-${cell(top + 2, 1)}`, k - 1, `=${cell(top + 1, 1)}/${cell(top + 1, 2)}`, `=${cell(top + 1, 3)}/${cell(top + 2, 3)}`,
        `=F.DIST.RT(${cell(top + 1, 4)},${cell(top + 1, 2)},${cell(top + 2, 2)})`, `=F.INV.RT(${cell(1, 1)},${cell(top + 1, 2)},${cell(top + 2, 2)})`],
      ['Within Groups', `=${within}`, `=COUNT(${all})-${k}`, `=${cell(top + 2, 1)}/${cell(top + 2, 2)}`],
      ['Total', `=${cell(top + 1, 1)}+${cell(top + 2, 1)}`, `=${cell(top + 1, 2)}+${cell(top + 2, 2)}`],
    ];
  },

  correlation({ groups, ref }) { return matrix(groups, ref, 'Correlations', 'CORREL'); },
  covariance({ groups, ref }) { return matrix(groups, ref, 'Covariances', 'COVAR'); },

  smoothing({ groups, ref, cell, smoothing = 0.2, by }) {
    const factor = Number.isFinite(smoothing) && smoothing > 0 && smoothing < 1 ? smoothing : 0.2;
    const length = lengthOf(groups[0], by);
    const rows = [['Alpha', factor], groups.map((g) => g.name)];
    for (let i = 0; i < length; i += 1) {
      rows.push(groups.map((g, j) => {
        if (i === 0) return `=${pointOf(g, 0, by, ref)}`;
        return `=${cell(0, 1)}*${pointOf(g, i - 1, by, ref)}+(1-${cell(0, 1)})*${cell(1 + i, j)}`;
      }));
    }
    return rows;
  },

  moving({ groups, ref, interval = 2, by }) {
    const n = Math.max(1, Math.floor(interval));
    const length = lengthOf(groups[0], by);
    const rows = [groups.map((g) => g.name)];
    for (let i = 0; i < length; i += 1) {
      rows.push(groups.map((g) => (i + 1 < n ? '=NA()' : `=AVERAGE(${ref(windowOf(g, i - n + 1, i, by))})`)));
    }
    return rows;
  },

  regression({ groups, ref, cell, model = 'linear', confidence = 0.95, intercept = true, by }) {
    if (by === 'rows') throw new Error('Regression reads its variables from columns');
    if (groups.length < 2) throw new Error('Regression needs the independent variables and, last, the dependent one');
    const y0 = ref(groups[groups.length - 1].area);
    const xs = groups.slice(0, -1);
    const xRange = ref({ top: xs[0].area.top, bottom: xs[0].area.bottom, left: xs[0].area.left, right: xs[xs.length - 1].area.right });
    const [y, x] = model === 'logarithmic' ? [y0, `LN(${xRange})`] : model === 'power' ? [`LN(${y0})`, `LN(${xRange})`] : [y0, xRange];
    const k = xs.length;
    const fit = `LINEST(${y},${x},${intercept ? 1 : 0},1)`;
    const stat = (r, c) => `=INDEX(${fit},${r},${c})`;
    const names = { linear: 'Linear', logarithmic: 'Logarithmic', power: 'Power' };
    const coefficients = [
      ...(intercept ? [['Intercept', stat(1, k + 1), stat(2, k + 1)]] : []),
      ...xs.map((g, i) => [g.name, stat(1, k - i), stat(2, k - i)]),
    ];
    const top = 13;
    const level = Math.min(0.9999, Math.max(0.5, confidence));
    return [
      ['Regression', names[model] ?? 'Linear'],
      ['Confidence level', level],
      [],
      ['Regression Statistics'],
      ['R²', stat(3, 1)],
      ['Standard Error', stat(3, 2)],
      ['Count of X variables', k],
      ['Observations', `=COUNT(${y0})`],
      ['Adjusted R²', `=1-(1-${cell(4, 1)})*(${cell(7, 1)}-1)/${stat(4, 2).slice(1)}`],
      [],
      ['Analysis of Variance (ANOVA)'],
      ['Source', 'df', 'SS', 'MS', 'F', 'Significance F'],
      ['Regression', k, stat(5, 1), `=${cell(12, 2)}/${cell(12, 1)}`, stat(4, 1), `=F.DIST.RT(${cell(12, 4)},${cell(12, 1)},${cell(13, 1)})`],
      ['Residual', stat(4, 2), stat(5, 2), `=${cell(13, 2)}/${cell(13, 1)}`],
      ['Total', `=${cell(12, 1)}+${cell(13, 1)}`, `=${cell(12, 2)}+${cell(13, 2)}`],
      [],
      ['', 'Coefficients', 'Standard Error', 't-Statistic', 'P-value', 'Lower', 'Upper'],
      ...coefficients.map((row, i) => {
        const r = top + 4 + i;
        const t = `${cell(r, 2)}`;
        return [...row, `=${cell(r, 1)}/${t}`, `=T.DIST.2T(ABS(${cell(r, 3)}),${cell(13, 1)})`,
          `=${cell(r, 1)}-T.INV.2T(1-${cell(1, 1)},${cell(13, 1)})*${t}`, `=${cell(r, 1)}+T.INV.2T(1-${cell(1, 1)},${cell(13, 1)})*${t}`];
      }),
    ];
  },

  ttest({ groups, ref, cell, alpha, difference = 0 }) {
    const [a, b] = two(groups).map((g) => ref(g.area));
    return [
      ['Paired t-test'],
      ['Alpha', alpha],
      ['Hypothesized Mean Difference', difference],
      [null, groups[0].name, groups[1].name],
      ['Mean', `=AVERAGE(${a})`, `=AVERAGE(${b})`],
      ['Variance', `=VAR(${a})`, `=VAR(${b})`],
      ['Observations', `=COUNT(${a})`, `=COUNT(${b})`],
      ['Pearson Correlation', `=CORREL(${a},${b})`],
      ['Observed Mean Difference', `=${cell(4, 1)}-${cell(4, 2)}`],
      ['Variance of the Differences', `=VAR(${a})+VAR(${b})-2*COVARIANCE.S(${a},${b})`],
      ['df', `=${cell(6, 1)}-1`],
      ['t Stat', `=(${cell(8, 1)}-${cell(2, 1)})/SQRT(${cell(9, 1)}/${cell(6, 1)})`],
      ['P (T<=t) one-tail', `=T.DIST.RT(ABS(${cell(11, 1)}),${cell(10, 1)})`],
      ['t Critical one-tail', `=T.INV(1-${cell(1, 1)},${cell(10, 1)})`],
      ['P (T<=t) two-tail', `=T.DIST.2T(ABS(${cell(11, 1)}),${cell(10, 1)})`],
      ['t Critical two-tail', `=T.INV.2T(${cell(1, 1)},${cell(10, 1)})`],
    ];
  },

  ftest({ groups, ref, cell, alpha }) {
    const [a, b] = two(groups).map((g) => ref(g.area));
    const f = cell(6, 1);
    const df = `${cell(5, 1)},${cell(5, 2)}`;
    return [
      ['F-test'],
      ['Alpha', alpha],
      [null, groups[0].name, groups[1].name],
      ['Mean', `=AVERAGE(${a})`, `=AVERAGE(${b})`],
      ['Variance', `=VAR(${a})`, `=VAR(${b})`],
      ['df', `=COUNT(${a})-1`, `=COUNT(${b})-1`],
      ['F', `=${cell(4, 1)}/${cell(4, 2)}`],
      ['P (F<=f) right-tail', `=F.DIST.RT(${f},${df})`],
      ['F Critical right-tail', `=F.INV.RT(${cell(1, 1)},${df})`],
      ['P (F<=f) left-tail', `=F.DIST(${f},${df},1)`],
      ['F Critical left-tail', `=F.INV(${cell(1, 1)},${df})`],
      ['P two-tail', `=2*MIN(${cell(7, 1)},${cell(9, 1)})`],
      ['F Critical two-tail', `=F.INV(${cell(1, 1)}/2,${df})`, `=F.INV.RT(${cell(1, 1)}/2,${df})`],
    ];
  },

  ztest({ groups, ref, cell, alpha, difference = 0 }) {
    const [a, b] = two(groups).map((g) => ref(g.area));
    return [
      ['z-test'],
      ['Alpha', alpha],
      ['Hypothesized Mean Difference', difference],
      [null, groups[0].name, groups[1].name],
      ['Known Variance', `=VAR(${a})`, `=VAR(${b})`],
      ['Mean', `=AVERAGE(${a})`, `=AVERAGE(${b})`],
      ['Observations', `=COUNT(${a})`, `=COUNT(${b})`],
      ['Observed Mean Difference', `=${cell(5, 1)}-${cell(5, 2)}`],
      ['z', `=(${cell(7, 1)}-${cell(2, 1)})/SQRT(${cell(4, 1)}/${cell(6, 1)}+${cell(4, 2)}/${cell(6, 2)})`],
      ['P (Z<=z) one-tail', `=1-NORM.S.DIST(ABS(${cell(8, 1)}),1)`],
      ['z Critical one-tail', `=NORM.S.INV(1-${cell(1, 1)})`],
      ['P (Z<=z) two-tail', `=2*(1-NORM.S.DIST(ABS(${cell(8, 1)}),1))`],
      ['z Critical two-tail', `=NORM.S.INV(1-${cell(1, 1)}/2)`],
    ];
  },

  chisquare({ groups, ref, cell, alpha }) {
    const area = { top: groups[0].area.top, bottom: groups[groups.length - 1].area.bottom, left: groups[0].area.left, right: groups[groups.length - 1].area.right };
    const rows = area.bottom - area.top + 1;
    const cols = area.right - area.left + 1;
    if (rows < 2 || cols < 2) throw new Error('The test of independence needs a table of at least two rows and two columns');
    const whole = ref(area);
    const rowRange = (r) => ref({ top: area.top + r, bottom: area.top + r, left: area.left, right: area.right });
    const colRange = (c) => ref({ top: area.top, bottom: area.bottom, left: area.left + c, right: area.left + c });
    const expectedTop = 7;
    const expected = { top: 0, bottom: rows - 1, left: 0, right: cols - 1 };
    const expectedRange = `${cell(expectedTop + expected.top, 0)}:${cell(expectedTop + expected.bottom, expected.right)}`;
    return [
      ['Test of Independence (Chi-Square)'],
      ['Alpha', alpha],
      ['df', (rows - 1) * (cols - 1)],
      ['P-value', `=CHISQ.TEST(${whole},${expectedRange})`],
      ['Test Statistic', `=CHISQ.INV.RT(${cell(3, 1)},${cell(2, 1)})`],
      ['Critical Value', `=CHISQ.INV.RT(${cell(1, 1)},${cell(2, 1)})`],
      ['Expected frequencies'],
      ...Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (__, c) => `=SUM(${rowRange(r)})*SUM(${colRange(c)})/SUM(${whole})`)),
    ];
  },

  fourier({ groups, ref, inverse = false, polar = false, by }) {
    const g = groups[0];
    const length = lengthOf(g, by);
    const f = `FOURIER(${ref(groups.length > 1 ? { top: g.area.top, bottom: groups[1].area.bottom, left: g.area.left, right: groups[1].area.right } : g.area)},${by === 'rows' ? 0 : 1},${inverse ? 1 : 0},${polar ? 1 : 0})`;
    const rows = [[inverse ? 'Inverse Fourier Transform' : 'Fourier Transform'], polar ? ['Magnitude', 'Phase'] : ['Real', 'Imaginary']];
    for (let i = 1; i <= length; i += 1) rows.push([`=INDEX(${f},${i},1)`, `=INDEX(${f},${i},2)`]);
    return rows;
  },
};

function twoFactor({ groups, ref, cell, alpha }) {
  // Without replication: each row of the input a sample, each column a factor level, one value in every cell.
  const columns = groups;
  const top = columns[0].area.top;
  const bottom = columns[0].area.bottom;
  const r = bottom - top + 1;
  const c = columns.length;
  if (r < 2 || c < 2) throw new Error('Two-factor ANOVA needs at least two rows and two columns of values');
  const left = columns[0].area.left;
  const right = columns[c - 1].area.right;
  const rowRange = (i) => ref({ top: top + i, bottom: top + i, left, right });
  const all = ref({ top, bottom, left, right });
  const head = 3;
  const summaryRows = [
    ...Array.from({ length: r }, (_, i) => [`Row ${i + 1}`, `=COUNT(${rowRange(i)})`, `=SUM(${rowRange(i)})`, `=AVERAGE(${rowRange(i)})`, `=VAR(${rowRange(i)})`]),
    ...columns.map((g) => [g.name, `=COUNT(${ref(g.area)})`, `=SUM(${ref(g.area)})`, `=AVERAGE(${ref(g.area)})`, `=VAR(${ref(g.area)})`]),
  ];
  const rowMeans = `${cell(head, 3)}:${cell(head + r - 1, 3)}`;
  const colMeans = `${cell(head + r, 3)}:${cell(head + r + c - 1, 3)}`;
  const t = head + r + c + 2;
  const line = (i, name, ss, df) => [name, ss, df, `=${cell(t + i, 1)}/${cell(t + i, 2)}`,
    `=${cell(t + i, 3)}/${cell(t + 2, 3)}`, `=F.DIST.RT(${cell(t + i, 4)},${cell(t + i, 2)},${cell(t + 2, 2)})`, `=F.INV.RT(${cell(1, 1)},${cell(t + i, 2)},${cell(t + 2, 2)})`];
  return [
    ['ANOVA - Two Factor'],
    ['Alpha', alpha],
    ['Groups', 'Count', 'Sum', 'Mean', 'Variance'],
    ...summaryRows,
    [],
    ['Source of Variation', 'SS', 'df', 'MS', 'F', 'P-value', 'F critical'],
    line(0, 'Rows', `=DEVSQ(${rowMeans})*${c}`, r - 1),
    line(1, 'Columns', `=DEVSQ(${colMeans})*${r}`, c - 1),
    ['Error', `=${cell(t + 3, 1)}-${cell(t, 1)}-${cell(t + 1, 1)}`, (r - 1) * (c - 1), `=${cell(t + 2, 1)}/${cell(t + 2, 2)}`],
    ['Total', `=DEVSQ(${all})`, r * c - 1],
  ];
}

function matrix(groups, ref, title, fn) {
  return [
    [title, ...groups.map((g) => g.name)],
    ...groups.map((g, i) => [g.name, ...groups.map((h, j) => (j <= i ? `=${fn}(${ref(g.area)},${ref(h.area)})` : null))]),
  ];
}

const lengthOf = (g, by) => (by === 'rows' ? g.area.right - g.area.left + 1 : g.area.bottom - g.area.top + 1);
const pointOf = (g, i, by, ref) => (by === 'rows' ? ref.point(g.area.top, g.area.left + i) : ref.point(g.area.top + i, g.area.left));
const windowOf = (g, from, to, by) => (by === 'rows'
  ? { top: g.area.top, bottom: g.area.top, left: g.area.left + from, right: g.area.left + to }
  : { top: g.area.top + from, bottom: g.area.top + to, left: g.area.left, right: g.area.left });
