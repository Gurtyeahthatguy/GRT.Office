/** Tools › Calculate and the formulas of tables: Writer's formula language, worked out. */

import { describe, it, expect } from 'vitest';
import { calculate, formatResult } from '../src/js/core/editor/calculate.js';

describe('a formula in the text', () => {
  it('works out arithmetic as Writer does, with either decimal mark', () => {
    expect(calculate('12*3+4')).toBe(40);
    expect(calculate('2^10')).toBe(1024);
    expect(calculate('(1+2)*3')).toBe(9);
    expect(calculate('7/2')).toBe(3.5);
    expect(calculate('1,5+1,5')).toBe(3);
    expect(calculate('-3+5')).toBe(2);
    expect(calculate('50%')).toBe(0.5);
  });

  it('knows the operators and functions by name', () => {
    expect(calculate('3 add 4 mul 2')).toBe(11);
    expect(calculate('sqrt 16')).toBe(4);
    expect(calculate('sqrt(16)+abs(-2)')).toBe(6);
    expect(calculate('sum(1|2|3)')).toBe(6);
    expect(calculate('mean 2|4')).toBe(3);
    expect(calculate('max(3;9;4)')).toBe(9);
    expect(calculate('2.567 round 2')).toBe(2.57);
    expect(calculate('3 eq 3')).toBe(1);
    expect(calculate('2 l 1')).toBe(0);
    expect(calculate('1 and 0')).toBe(0);
    expect(calculate('not 0')).toBe(1);
    expect(calculate('pi')).toBeCloseTo(Math.PI);
  });

  it('reads cells and ranges through the table that asks', () => {
    const cells = (ref) => ({ A1: 2, B1: 3, 'A1:B1': [2, 3] }[ref] ?? null);
    expect(calculate('<A1>*<B1>', cells)).toBe(6);
    expect(calculate('sum <A1:B1>', cells)).toBe(5);
  });

  it('gives null for what is not a formula, and stops on what would take too long', () => {
    expect(calculate('hello')).toBeNull();
    expect(calculate('1+')).toBeNull();
    expect(calculate('')).toBeNull();
    expect(calculate('('.repeat(500) + '1' + ')'.repeat(500))).toBeNull();
    expect(calculate('1+'.repeat(1500) + '1')).toBeNull();
  });

  it('writes the result as a number is read', () => {
    expect(formatResult(40)).toBe('40');
    expect(formatResult(1 / 3)).toBe('0.3333333333');
    expect(formatResult(2.5, ',')).toBe('2,5');
  });
});
