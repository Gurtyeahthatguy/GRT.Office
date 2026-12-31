/** Calc's engineering functions and its older statistics, with the answers LibreOffice gives. */

import { describe, it, expect } from 'vitest';
import { GridModel } from '../src/js/model.js';
import { Engine } from '../src/js/engine/recalc.js';
import { parseComplex, numberText, hypot } from '../src/js/functions/engineering.js';
import { fromOpenFormula, toOpenFormula, toExcelFormula } from '../src/js/core/formats/formulas.js';

/** Evaluates a formula in a sheet holding `fill`. */
function run(formula, fill = {}) {
  const model = new GridModel();
  const engine = new Engine(model);
  for (const [ref, value] of Object.entries(fill)) engine.setValue(model.sheet.id, Number(ref.slice(1)) - 1, ref.charCodeAt(0) - 65, value);
  engine.setFormula(model.sheet.id, 100, 0, formula);
  return model.sheet.valueAt(100, 0);
}

describe('complex numbers as LibreOffice reads and writes them', () => {
  it('adds the digits after the point one by one, as LibreOffice does', () => {
    expect(parseComplex('0.3').r).toBe(0.30000000000000004);
    expect(parseComplex('4.56e20').r).toBe(4.5600000000000007e+20);
    expect(parseComplex('1234567890123456789012e-5').r).toBe(1.234567890123457e-28);
    expect(parseComplex('5ei').i).toBe(5);
    expect(parseComplex('+i').i).toBe(1);
    expect(parseComplex('1e308')).toBeNull();
    expect(parseComplex('i+1')).toBeNull();
  });

  it('writes a number handed to a text parameter as Calc does', () => {
    expect(numberText(1 / 3)).toBe('0.333333333333333');
    expect(numberText(1e-10)).toBe('0.0000000001');
    expect(numberText(1e15)).toBe('1E+15');
    expect(numberText(2 ** 60)).toBe('1.15292150460685E+18');
    expect(run('=IMREAL(1E-10)')).toBe(1.0000000000000006e-10);
    expect(run('=IMSUM(0.3;-0.3)')).toBe('5.55111512312578e-17');
    expect(run('=IMSUM(-0.3;0.3)')).toBe('-5.55111512312578e-17');
  });

  it('works them out as glibc and GCC do', () => {
    expect(hypot(0.30000000000000004, 0.7000000000000001)).toBe(0.7615773105863909);
    expect(run('=IMPOWER("1+i";2)')).toBe('1.22464679914735e-16+2i');
    expect(run('=IMPOWER("i";2)')).toBe('-1+1.22464679914735e-16i');
    expect(run('=IMLN("0.6+0.8i")')).toBe('8.88178419700125e-17+0.927295218001612i');
    expect(run('=IMCSC("1+i")')).toBe('0.621518017170428-0.303931001628426i');
    expect(run('=IMSQRT("-2.5j")')).toBe('1.11803398874989-1.11803398874989j');
    expect(run('=IMDIV("2";"i")')).toBe('-2i');
    expect(run('=IMARGUMENT("3+4i")')).toBe(0.9272952180016122);
    expect(run('=COMPLEX(1E-20;1E20)')).toBe('1e-20+1e+20i');
    expect(run('=IMLN("0")')).toBe('#NUM!');
    expect(run('=IMSUM()')).toBe('#VALUE!');
  });
});

describe('number bases and Bessel functions', () => {
  it('takes whole numbers for DEC2BIN and DEC2OCT, any for DEC2HEX', () => {
    expect(run('=DEC2BIN(-1.5)')).toBe('1111111111');
    expect(run('=DEC2BIN(-0.5)')).toBe('0');
    expect(run('=DEC2HEX(-1.9)')).toBe('FFFFFFFFFE');
    expect(run('=DEC2HEX(-54)')).toBe('FFFFFFFFCA');
    expect(run('=BIN2DEC(TRUE())')).toBe(1);
    expect(run('=DEC2BIN(1E10)')).toBe('#NUM!');
  });

  it('sums J and Y as LibreOffice does, far out and near a root', () => {
    expect(run('=BESSELJ(1E6;1)')).toBe(-0.0007259683568547669);
    expect(run('=BESSELY(1E6;0)')).toBe(-0.0007259685223351854);
    expect(run('=BESSELJ(7.0155866698156;1)')).toBe(-5.727231056600253e-15);
    expect(run('=BESSELK(2;3)')).toBeCloseTo(0.6473854, 15);
    expect(run('=BESSELY(0;1)')).toBe('#NUM!');
  });

  it('converts units with their prefixes, binary ones included', () => {
    expect(run('=CONVERT(1;"Gibit";"Mbyte")')).toBe(134.217728);
    expect(run('=CONVERT(25;"C";"F")')).toBeCloseTo(77, 12);
    expect(run('=CONVERT(1;"kC";"K")')).toBe('#NUM!');
  });
});

describe("Calc's older statistics", () => {
  const sample = { A1: 3, A2: 1, A3: 4, A4: 1, A5: 5, B1: 9, B2: 2, B3: 6, B4: 5 };

  it('keeps their defaults and their edges', () => {
    expect(run('=CHIDIST(3;2)')).toBeCloseTo(0.22313016014843, 14);
    expect(run('=NEGBINOMDIST(-1;5;0.25)')).toBe(0.0009765625);
    expect(run('=NORMSINV(0)')).toBe('#VALUE!');
    expect(run('=HYPGEOMDIST(5;4;8;20)')).toBe('#NUM!');
    expect(run('=HYPGEOMDIST(0;4;18;20)')).toBe(0);
  });

  it('gives the errors LibreOffice gives for samples that do not fit', () => {
    expect(run('=TTEST(A1:A5;B1:B4;2;1)', sample)).toBe('#NUM!');
    expect(run('=CHITEST(A1:A4;B1:B3)', sample)).toBe('#NUM!');
    expect(run('=CHITEST(A1;B1)', sample)).toBe('#VALUE!');
    expect(run('=FTEST(A1;B1:B4)', sample)).toBe('#VALUE!');
    expect(run('=ZTEST(A1:A5;4;0)', sample)).toBe('#NUM!');
  });

  it('keeps the names LibreOffice writes in ODS and XLSX', () => {
    expect(toOpenFormula('=CHIDIST(3;2)')).toBe('of:=LEGACY.CHIDIST(3;2)');
    expect(fromOpenFormula('of:=LEGACY.NORMSINV(0.5)').formula).toBe('=NORMSINV(0.5)');
    expect(toExcelFormula('=HYPGEOMDIST(1;4;8;20)')).toBe('_xlfn.HYPGEOM.DIST(1,4,8,20,0)');
    expect(toExcelFormula('=SUM(NORMDIST(42;40;1.5);LOGINV(0.5))')).toBe('SUM(NORMDIST(42,40,1.5,1),LOGINV(0.5,0,1))');
    expect(toExcelFormula('=LOGNORMDIST(4;3.5;1.2;0)')).toBe('_xlfn.LOGNORM.DIST(4,3.5,1.2,0)');
  });
});
