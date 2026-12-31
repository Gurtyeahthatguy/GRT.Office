/** Calc's engineering functions: complex numbers, number bases, Bessel functions, units, as LibreOffice works them out. */

import { ERROR, isError, isBlank, toNumber, toText } from '../engine/values.js';
import { erf, erfc } from './special.js';

const num = (arg) => (arg === undefined || arg.missing ? null : toNumber(arg.value));
const firstError = (...values) => values.find((v) => isError(v)) ?? null;
const finite = (value) => (Number.isFinite(value) ? value : ERROR.num);
/** LibreOffice's floor of a number rounded to fifteen digits. */
const approxFloor = (x) => Math.floor(Number(x.toPrecision(15)));

/** A number handed to a whole-number parameter of LibreOffice's: rounded to fifteen digits, then cut toward zero. */
function int32(value) {
  if (value === null || isError(value)) return value;
  if (!Number.isFinite(value)) return ERROR.num;
  const n = value > 0 ? approxFloor(value) : value < 0 ? -approxFloor(-value) : 0;
  return n > 2147483647 || n < -2147483648 ? ERROR.num : n;
}

// Numbers written as C's %.15g, the way LibreOffice writes complex numbers

/** `%.15g`, with `%+.15g` when a sign is wanted. */
export function cNumber(value, sign = false) {
  if (value === 0) return sign ? '+0' : '0';
  const [mantissa, power] = value.toExponential(14).split('e');
  const exponent = Number(power);
  let out;
  if (exponent < -4 || exponent >= 15) {
    const digits = mantissa.replace(/\.?0+$/, '');
    out = `${digits}e${exponent < 0 ? '-' : '+'}${String(Math.abs(exponent)).padStart(2, '0')}`;
  } else {
    out = value.toFixed(Math.max(0, 14 - exponent));
    if (out.includes('.')) out = out.replace(/\.?0+$/, '');
  }
  return sign && value > 0 ? `+${out}` : out;
}

// Complex numbers

/** A complex number, with the letter of its unit or none when it was only read as a real number. */
class Complex {
  constructor(r, i = 0, unit = '') {
    this.r = r;
    this.i = i;
    this.unit = unit;
  }

  take(other) {
    if (!this.unit) this.unit = other.unit;
    return this;
  }

  abs() { return hypot(this.r, this.i); }

  arg() { return this.r === 0 && this.i === 0 ? ERROR.num : Math.atan2(this.i, this.r); }

  toString() {
    if (!Number.isFinite(this.r) || !Number.isFinite(this.i)) return ERROR.num;
    const imag = this.i !== 0;
    const real = !imag || this.r !== 0;
    let out = real ? cNumber(this.r) : '';
    if (imag) {
      if (this.i === 1) out += real ? '+' : '';
      else if (this.i === -1) out += '-';
      else out += cNumber(this.i, real);
      out += this.unit === 'j' ? 'j' : 'i';
    }
    return out;
  }
}

const isUnit = (c) => c === 'i' || c === 'j';
const isDigit = (c) => c >= '0' && c <= '9';
const isPoint = (c) => c === '.' || c === ',';
const isExponent = (c) => c === 'e' || c === 'E';
const TENS = [1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11, 1e12, 1e13, 1e14, 1e15, 1e16];
const TENTHS = [1e-1, 1e-2, 1e-3, 1e-4, 1e-5, 1e-6, 1e-7, 1e-8, 1e-9, 1e-10, 1e-11, 1e-12, 1e-13, 1e-14, 1e-15, 1e-16];

/** A number times ten to a power, as LibreOffice's pow10Exp works it out. */
function timesTen(value, power) {
  if (power === 0) return value;
  if (power > 0) return value * (power <= 16 ? TENS[power - 1] : Number(`1e${power}`));
  return value * (-power <= 16 ? TENTHS[-power - 1] : Number(`1e${power}`));
}

/**
 * LibreOffice's number reader, state for state: each digit after the point is added times a falling tenth,
 * eighteen digits at most are read, and it stops at the first other character.
 */
function readNumber(s, at) {
  let whole = 0;
  let fraction = 0;
  let tenth = 0.1;
  let power = 0;
  let digits = 18;
  let negative = false;
  let negativePower = false;
  let state = 'sign';
  let p = at;
  while (state !== 'end') {
    const c = s[p] ?? '';
    switch (state) {
      case 'sign':
        if (isDigit(c)) { whole = +c; digits -= 1; state = 'whole'; } else if (c === '-') { negative = true; state = 'start'; } else if (c === '+') state = 'start';
        else if (isPoint(c)) state = 'fraction';
        else return null;
        break;
      case 'start':
        if (isDigit(c)) { whole = +c; digits -= 1; state = 'whole'; } else if (isPoint(c)) state = 'fraction';
        // A sign followed by the unit is a one, and the sign stays to be read.
        else if (isUnit(c)) return { value: 0, next: at };
        else return null;
        break;
      case 'whole':
        if (isDigit(c)) {
          whole = whole * 10 + +c;
          digits -= 1;
          if (!digits) state = 'wholeLeft';
        } else if (isPoint(c)) state = 'fraction';
        else if (isExponent(c)) state = 'powerSign';
        else state = 'end';
        break;
      case 'wholeLeft':
        if (isDigit(c)) power += 1;
        else if (isPoint(c)) state = 'fraction';
        else if (isExponent(c)) state = 'powerSign';
        else state = 'end';
        break;
      case 'fractionLeft':
        if (isExponent(c)) state = 'powerSign';
        else if (!isDigit(c)) state = 'end';
        break;
      case 'fraction':
        if (isDigit(c)) {
          fraction += +c * tenth;
          digits -= 1;
          if (digits) tenth *= 0.1;
          else state = 'fractionLeft';
        } else if (isExponent(c)) state = 'powerSign';
        else state = 'end';
        break;
      case 'powerSign':
        if (isDigit(c)) { power = +c; state = 'power'; } else if (c === '-') { negativePower = true; state = 'power'; } else if (c !== '+') state = 'end';
        break;
      case 'power':
        if (isDigit(c)) {
          power = power * 10 + +c;
          if (power > 307) return null;
        } else state = 'end';
    }
    p += 1;
  }
  let value = whole + fraction;
  if (value !== 0) {
    if (negativePower) power = -power;
    if (Math.trunc(Math.log10(value)) + power > 307) return null;
    value = timesTen(value, power);
  }
  return { value: negative ? -value : value, next: p - 1 };
}

/** A complex number from its text, as LibreOffice's ParseString reads it, or null. */
export function parseComplex(s) {
  if (s.length === 1 && isUnit(s)) return new Complex(0, 1, s);
  const first = readNumber(s, 0);
  if (!first) return null;
  let at = first.next;
  const c = s[at];
  if (c === undefined) return new Complex(first.value, 0);
  if (c === '+' || c === '-') {
    if (isUnit(s[at + 1])) return at + 2 === s.length ? new Complex(first.value, c === '+' ? 1 : -1, s[at + 1]) : null;
    const second = readNumber(s, at);
    if (!second || !isUnit(s[second.next])) return null;
    at = second.next;
    return at + 1 === s.length ? new Complex(first.value, second.value, s[at]) : null;
  }
  if (isUnit(c)) return at + 1 === s.length ? new Complex(0, first.value, c) : null;
  return null;
}

/** A number as Calc writes it when a text is asked for: fifteen digits, in E form from 1E15 and below 1E-14. */
export function numberText(value) {
  if (value === 0) return '0';
  const [mantissa, power] = value.toExponential(14).split('e');
  const exponent = Number(power);
  if (exponent <= -15 || exponent >= 15) return `${mantissa.replace(/\.?0+$/, '')}E${exponent < 0 ? '-' : '+'}${Math.abs(exponent)}`;
  const out = value.toFixed(14 - exponent);
  return out.includes('.') ? out.replace(/\.?0+$/, '') : out;
}

/** An argument as the text a LibreOffice text parameter receives: numbers and truth values written out. */
function stringOf(value) {
  if (isError(value)) return value;
  if (typeof value === 'number') return numberText(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (isBlank(value)) return '';
  return String(value);
}

/** One complex argument, or the error it makes. */
function complexOf(arg) {
  if (arg === undefined || arg.missing) return parseComplex('') ?? ERROR.num;
  const s = stringOf(arg.value);
  if (isError(s)) return s;
  return parseComplex(s) ?? ERROR.num;
}

/**
 * Every complex number of IMSUM's and IMPRODUCT's arguments: the first one is read as texts, numbers included,
 * the others keep their numbers; empty cells and empty texts are left out.
 */
function complexList(args) {
  const out = [];
  for (const [index, arg] of args.entries()) {
    if (arg.missing) continue;
    const values = arg.values ?? (arg.matrix ? arg.matrix.flat : [arg.value]);
    for (const value of values) {
      if (isError(value)) return value;
      if (isBlank(value) || value === '') continue;
      if (index > 0 && typeof value === 'number') { out.push(new Complex(value, 0)); continue; }
      if (index > 0 && typeof value === 'boolean') { out.push(new Complex(value ? 1 : 0, 0)); continue; }
      const parsed = parseComplex(stringOf(value));
      if (!parsed) return ERROR.num;
      out.push(parsed);
    }
  }
  return out;
}

// The complex arithmetic of glibc and GCC, which LibreOffice's std::complex uses

const DBL_MIN = 2.2250738585072014e-308;
const T = 709;

/** Sine and cosine, a tiny argument kept as it is, as glibc does. */
const sincos = (x) => (Math.abs(x) > DBL_MIN ? [Math.sin(x), Math.cos(x)] : [x, 1]);

/** e to a large power, or half of it, times a and b, without overflowing on the way. */
function scaledExp(x, a, b, half) {
  const step = Math.exp(T);
  let rest = x - T;
  let p = a * (half ? step / 2 : step);
  let q = b * (half ? step / 2 : step);
  if (rest > T) {
    rest -= T;
    p *= step;
    q *= step;
  }
  if (rest > T) return [Number.MAX_VALUE * p, Number.MAX_VALUE * q];
  const e = Math.exp(rest);
  return [e * p, e * q];
}

/** The two halves of an exact product, by Dekker's splitting. */
function twoProduct(a, b) {
  const hi = a * b;
  const C = 134217729;
  let a1 = a * C;
  a1 = a - a1 + a1;
  let b1 = b * C;
  b1 = b - b1 + b1;
  const a2 = a - a1;
  const b2 = b - b1;
  return [hi, a1 * b1 - hi + a1 * b2 + a2 * b1 + a2 * b2];
}

/** x² + y² − 1 summed exactly and rounded once, as glibc's x2y2m1. */
function x2y2m1(x, y) {
  const byAbs = (a, b) => Math.abs(a) - Math.abs(b);
  const [xh, xl] = twoProduct(x, x);
  const [yh, yl] = twoProduct(y, y);
  const v = [xl, xh, yl, yh, -1].sort(byAbs);
  for (let i = 0; i <= 3; i += 1) {
    const hi = v[i + 1] + v[i];
    v[i] = v[i + 1] - hi + v[i];
    v[i + 1] = hi;
    v.splice(i + 1, 4 - i, ...v.slice(i + 1).sort(byAbs));
  }
  return v[4] + v[3] + v[2] + v[1] + v[0];
}

/** glibc's hypot, with Borges' correction. */
export function hypot(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return Math.abs(x) === Infinity || Math.abs(y) === Infinity ? Infinity : x + y;
  const kernel = (ax, ay) => {
    let h = Math.sqrt(ax * ax + ay * ay);
    let t1;
    let t2;
    if (h <= 2 * ay) {
      const delta = h - ay;
      t1 = ax * (2 * delta - ax);
      t2 = (delta - 2 * (ax - ay)) * delta;
    } else {
      const delta = h - ax;
      t1 = 2 * delta * (ax - 2 * ay);
      t2 = (4 * delta - ay) * ay + delta * delta;
    }
    h -= (t1 + t2) / (2 * h);
    return h;
  };
  const a = Math.abs(x);
  const b = Math.abs(y);
  const ax = a < b ? b : a;
  const ay = a < b ? a : b;
  const SCALE = 2 ** -600;
  const EPS = 2 ** -54;
  if (ax > 2 ** 511) return ay <= ax * EPS ? ax + ay : kernel(ax * SCALE, ay * SCALE) / SCALE;
  if (ay < 2 ** -511) return ax >= ay / EPS ? ax + ay : kernel(ax / SCALE, ay / SCALE) * SCALE;
  if (ay <= ax * EPS) return ax + ay;
  return kernel(ax, ay);
}

/** (a + bi) / (c + di), as GCC's __divdc3 divides. */
function divide(a, b, c, d) {
  const RBIG = Number.MAX_VALUE / 2;
  const RMIN2 = Number.EPSILON;
  const RMINSCAL = 1 / Number.EPSILON;
  const RMAX2 = RBIG * RMIN2;
  const small = (p, q, big) => (Math.abs(p) < DBL_MIN && Math.abs(q) < RMAX2 && Math.abs(big) < RMAX2);
  if (Math.abs(c) < Math.abs(d)) {
    if (Math.abs(d) >= RBIG) { a /= 2; b /= 2; c /= 2; d /= 2; }
    if (Math.abs(d) < RMIN2 || small(a, b, d) || small(b, a, d)) { a *= RMINSCAL; b *= RMINSCAL; c *= RMINSCAL; d *= RMINSCAL; }
    const ratio = c / d;
    const denom = c * ratio + d;
    if (Math.abs(ratio) > DBL_MIN) return [(a * ratio + b) / denom, (b * ratio - a) / denom];
    return [(c * (a / d) + b) / denom, (c * (b / d) - a) / denom];
  }
  if (Math.abs(c) >= RBIG) { a /= 2; b /= 2; c /= 2; d /= 2; }
  if (Math.abs(c) < RMIN2 || small(a, b, c) || small(b, a, c)) { a *= RMINSCAL; b *= RMINSCAL; c *= RMINSCAL; d *= RMINSCAL; }
  const ratio = d / c;
  const denom = d * ratio + c;
  if (Math.abs(ratio) > DBL_MIN) return [(b * ratio + a) / denom, (b - a * ratio) / denom];
  return [(a + d * (b / c)) / denom, (b - d * (a / c)) / denom];
}

const csin = (x, y) => {
  let [s, c] = sincos(Math.abs(x));
  if (x < 0 || Object.is(x, -0)) s = -s;
  if (Math.abs(y) > T) return scaledExp(Math.abs(y), s, y < 0 ? -c : c, true);
  return [Math.cosh(y) * s, Math.sinh(y) * c];
};

const ccosh = (x, y) => {
  let [s, c] = sincos(y);
  if (Math.abs(x) > T) {
    if (x < 0) s = -s;
    const [re, im] = scaledExp(Math.abs(x), c, s, true);
    return [re, im];
  }
  return [Math.cosh(x) * c, Math.sinh(x) * s];
};

const ccos = (x, y) => ccosh(-y, x);

const csinh = (x, y) => {
  const [s, c] = sincos(y);
  const negative = x < 0 || Object.is(x, -0);
  const ax = Math.abs(x);
  let out = ax > T ? scaledExp(ax, c, s, true) : [Math.sinh(ax) * c, Math.cosh(ax) * s];
  if (negative) out = [-out[0], out[1]];
  return out;
};

const cexp = (x, y) => {
  const [s, c] = sincos(y);
  if (x > T) return scaledExp(x, c, s, false);
  const e = Math.exp(x);
  return [e * c, e * s];
};

const ctan = (x, y) => {
  const [s, c] = sincos(x);
  const t = 354;
  if (Math.abs(y) > t) {
    const exp2t = Math.exp(2 * t);
    const rest = Math.abs(y) - t;
    let re = (4 * s * c) / exp2t;
    re /= rest > t ? exp2t : Math.exp(2 * rest);
    return [re, y < 0 ? -1 : 1];
  }
  const [sh, ch] = Math.abs(y) > DBL_MIN ? [Math.sinh(y), Math.cosh(y)] : [y, 1];
  const den = Math.abs(sh) > Math.abs(c) * Number.EPSILON ? c * c + sh * sh : c * c;
  return [(s * c) / den, (sh * ch) / den];
};

/** glibc's clog, which keeps its precision near the unit circle. */
function clog(x, y) {
  let ax = Math.abs(x);
  let ay = Math.abs(y);
  if (ax < ay) [ax, ay] = [ay, ax];
  let scale = 0;
  if (ax > Number.MAX_VALUE / 2) {
    scale = -1;
    ax *= 0.5;
    ay = ay >= DBL_MIN * 2 ? ay * 0.5 : 0;
  } else if (ax < DBL_MIN && ay < DBL_MIN) {
    scale = 53;
    ax *= 2 ** 53;
    ay *= 2 ** 53;
  }
  let re;
  if (ax === 1 && scale === 0) re = Math.log1p(ay * ay) / 2;
  else if (ax > 1 && ax < 2 && ay < 1 && scale === 0) {
    let d = (ax - 1) * (ax + 1);
    if (ay >= Number.EPSILON) d += ay * ay;
    re = Math.log1p(d) / 2;
  } else if (ax < 1 && ax >= 0.5 && ay < Number.EPSILON / 2 && scale === 0) re = Math.log1p((ax - 1) * (ax + 1)) / 2;
  else if (ax < 1 && ax >= 0.5 && scale === 0 && ax * ax + ay * ay >= 0.5) re = Math.log1p(x2y2m1(ax, ay)) / 2;
  else re = Math.log(hypot(ax, ay)) - scale * Math.LN2;
  return [re, Math.atan2(y, x)];
}

/** glibc's csqrt, which avoids the cancellation in |z| ± x. */
function csqrt(x, y) {
  if (y === 0) {
    if (x < 0) return [0, Object.is(y, -0) ? -Math.sqrt(-x) : Math.sqrt(-x)];
    return [Math.abs(Math.sqrt(x)), y];
  }
  if (x === 0) {
    const r = Math.abs(y) >= 2 * DBL_MIN ? Math.sqrt(0.5 * Math.abs(y)) : 0.5 * Math.sqrt(2 * Math.abs(y));
    return [r, y < 0 ? -r : r];
  }
  let scale = 0;
  if (Math.abs(x) > Number.MAX_VALUE / 4) {
    scale = 1;
    x *= 0.25;
    y *= 0.25;
  } else if (Math.abs(y) > Number.MAX_VALUE / 4) {
    scale = 1;
    x = Math.abs(x) >= 4 * DBL_MIN ? x * 0.25 : 0;
    y *= 0.25;
  } else if (Math.abs(x) < 2 * DBL_MIN && Math.abs(y) < 2 * DBL_MIN) {
    scale = -27;
    x *= 2 ** 54;
    y *= 2 ** 54;
  }
  const d = hypot(x, y);
  let r;
  let s;
  if (x > 0) {
    r = Math.sqrt(0.5 * (d + x));
    if (scale === 1 && Math.abs(y) < 1) {
      s = y / r;
      r *= 2;
      scale = 0;
    } else s = 0.5 * (y / r);
  } else {
    s = Math.sqrt(0.5 * (d - x));
    if (scale === 1 && Math.abs(y) < 1) {
      r = Math.abs(y / s);
      s *= 2;
      scale = 0;
    } else r = Math.abs(0.5 * (y / s));
  }
  if (scale) {
    r *= 2 ** scale;
    s *= 2 ** scale;
  }
  return [r, y < 0 ? -Math.abs(s) : Math.abs(s)];
}

const validArc = (x) => Math.abs(x) < 2 ** 48;

/** A function of one complex number to another, with LibreOffice's formulas. */
const complexFn = (apply) => (args) => {
  const z = complexOf(args[0]);
  if (isError(z)) return z;
  const out = apply(z);
  return isError(out) ? out : out.toString();
};

const same = (z, [r, i]) => new Complex(r, i, z.unit);
const recip = ([c, d]) => divide(1, 0, c, d);
const isZero = (z) => z.r === 0 && z.i === 0;

const COMPLEX_FUNCTIONS = {
  COMPLEX: (args) => {
    const r = num(args[0]);
    const i = num(args[1]);
    const e = firstError(r, i);
    if (e) return e;
    let unit = 'i';
    if (args[2] && !args[2].missing) {
      if (isError(args[2].value)) return args[2].value;
      if (typeof args[2].value !== 'string') return ERROR.num;
      if (args[2].value === 'j') unit = 'j';
      else if (args[2].value !== 'i' && args[2].value !== '') return ERROR.num;
    }
    return new Complex(r, i, unit).toString();
  },
  IMABS: (args) => { const z = complexOf(args[0]); return isError(z) ? z : z.abs(); },
  IMAGINARY: (args) => { const z = complexOf(args[0]); return isError(z) ? z : z.i; },
  IMREAL: (args) => { const z = complexOf(args[0]); return isError(z) ? z : z.r; },
  IMARGUMENT: (args) => { const z = complexOf(args[0]); return isError(z) ? z : z.arg(); },
  IMCONJUGATE: complexFn((z) => same(z, [z.r, -z.i])),
  IMSIN: complexFn((z) => (validArc(z.r) ? same(z, z.i ? csin(z.r, z.i) : [Math.sin(z.r), 0]) : ERROR.num)),
  IMCOS: complexFn((z) => (validArc(z.r) ? same(z, z.i ? ccos(z.r, z.i) : [Math.cos(z.r), 0]) : ERROR.num)),
  IMTAN: complexFn((z) => {
    if (!validArc(z.i ? 2 * z.r : z.r)) return ERROR.num;
    return same(z, z.i ? ctan(z.r, z.i) : [Math.tan(z.r), 0]);
  }),
  IMCOT: complexFn((z) => {
    if (!validArc(z.i ? 2 * z.r : z.r)) return ERROR.num;
    return same(z, z.i ? recip(ctan(z.r, z.i)) : [1 / Math.tan(z.r), 0]);
  }),
  IMSEC: complexFn((z) => {
    if (!validArc(z.i ? 2 * z.r : z.r)) return ERROR.num;
    return same(z, z.i ? recip(ccos(z.r, z.i)) : [1 / Math.cos(z.r), 0]);
  }),
  IMCSC: complexFn((z) => {
    if (!validArc(z.i ? 2 * z.r : z.r)) return ERROR.num;
    return same(z, z.i ? recip(csin(z.r, z.i)) : [1 / Math.sin(z.r), 0]);
  }),
  IMSINH: complexFn((z) => same(z, z.i ? csinh(z.r, z.i) : [Math.sinh(z.r), 0])),
  IMCOSH: complexFn((z) => same(z, z.i ? ccosh(z.r, z.i) : [Math.cosh(z.r), 0])),
  IMSECH: complexFn((z) => {
    if (!validArc(2 * z.r)) return ERROR.num;
    return same(z, z.i ? recip(ccosh(z.r, z.i)) : [1 / Math.cosh(z.r), 0]);
  }),
  IMCSCH: complexFn((z) => same(z, z.i ? recip(csinh(z.r, z.i)) : [1 / Math.sinh(z.r), 0])),
  IMEXP: complexFn((z) => same(z, cexp(z.r, z.i))),
  IMLN: complexFn((z) => (isZero(z) ? ERROR.num : same(z, clog(z.r, z.i)))),
  IMLOG10: complexFn((z) => (isZero(z) ? ERROR.num : same(z, clog(z.r, z.i).map((v) => v / Math.LN10)))),
  IMLOG2: complexFn((z) => (isZero(z) ? ERROR.num : same(z, clog(z.r, z.i).map((v) => v / Math.LN2)))),
  IMSQRT: complexFn((z) => same(z, csqrt(z.r, z.i))),
  IMPOWER: (args) => {
    const z = complexOf(args[0]);
    const power = num(args[1]);
    const e = firstError(z, power);
    if (e) return e;
    if (isZero(z)) return power > 0 ? '0' : ERROR.num;
    if (z.i === 0 && z.r > 0) return same(z, [z.r ** power, 0]).toString();
    // libstdc++'s pow of a complex number to a real one: e to the power times its logarithm.
    const [lr, li] = clog(z.r, z.i);
    const rho = Math.exp(power * lr);
    const theta = power * li;
    return same(z, [rho * Math.cos(theta), rho * Math.sin(theta)]).toString();
  },
  IMDIV: (args) => {
    const a = complexOf(args[0]);
    const b = complexOf(args[1]);
    const e = firstError(a, b);
    if (e) return e;
    if (isZero(b)) return ERROR.num;
    return same(a, divide(a.r, a.i, b.r, b.i)).take(b).toString();
  },
  IMSUB: (args) => {
    const a = complexOf(args[0]);
    const b = complexOf(args[1]);
    const e = firstError(a, b);
    if (e) return e;
    return new Complex(a.r - b.r, a.i - b.i, a.unit).take(b).toString();
  },
  IMSUM: (args) => {
    if (!args.length) return ERROR.value;
    const list = complexList(args);
    if (isError(list)) return list;
    const z = new Complex(0, 0);
    for (const w of list) { z.r += w.r; z.i += w.i; z.take(w); }
    return z.toString();
  },
  IMPRODUCT: (args) => {
    if (!args.length) return ERROR.value;
    const list = complexList(args);
    if (isError(list)) return list;
    if (!list.length) return '0';
    const z = new Complex(list[0].r, list[0].i, list[0].unit);
    for (const w of list.slice(1)) {
      const r = z.r * w.r - z.i * w.i;
      z.i = z.r * w.i + z.i * w.r;
      z.r = r;
      z.take(w);
    }
    return z.toString();
  },
};

// Number bases: ten digits at most, the negative ones in their complement

const LIMITS = { 2: [-512, 511], 8: [-536870912, 536870911], 16: [-549755813888, 549755813887] };

/** A number written in a base back to a decimal one, or #NUM!. */
function fromBase(textValue, base) {
  if (isError(textValue)) return textValue;
  const s = String(textValue);
  if (s.length > 10) return ERROR.num;
  if (!s.length) return 0;
  let value = 0;
  for (const c of s) {
    const d = /[0-9]/.test(c) ? c.charCodeAt(0) - 48 : /[A-Z]/.test(c) ? c.charCodeAt(0) - 55 : /[a-z]/.test(c) ? c.charCodeAt(0) - 87 : base;
    if (d >= base) return ERROR.num;
    value = value * base + d;
  }
  const lead = /[0-9]/.test(s[0]) ? s.charCodeAt(0) - 48 : s.toUpperCase().charCodeAt(0) - 55;
  if (s.length === 10 && lead >= base / 2) value = -(base ** 10 - value);
  return value;
}

/** A decimal number written in a base, padded to the places asked, or #NUM!. */
function toBase(value, base, placesArg) {
  if (isError(value)) return value;
  // LibreOffice floors the number once rounded to fifteen digits.
  const n = approxFloor(value);
  const [min, max] = LIMITS[base];
  const usePlaces = placesArg !== undefined && !placesArg.missing;
  const places = usePlaces ? toNumber(placesArg.value) : 0;
  if (isError(places)) return places;
  const want = Math.trunc(places);
  if (n < min || n > max || (usePlaces && (want <= 0 || want > 10))) return ERROR.num;
  const negative = n < 0;
  const out = (negative ? base ** 10 + n : n).toString(base).toUpperCase();
  if (!usePlaces || negative) return out;
  if (out.length > want) return ERROR.num;
  return out.padStart(want, '0');
}

const convertBase = (from, to) => (args) => {
  let value;
  // DEC2BIN and DEC2OCT take a whole number, DEC2HEX any.
  if (from === 10) value = to === 16 ? num(args[0]) : int32(num(args[0]));
  else value = fromBase(args[0] === undefined || args[0].missing ? '' : stringOf(args[0].value), from);
  if (to === 10) return value;
  return toBase(value, to, args[1]);
};

// Bessel functions

/** I_n(x) by its series, as LibreOffice sums it. */
function besselI(x, n) {
  const half = x / 2;
  let term = 1;
  for (let k = 1; k <= n; k += 1) term = (term / k) * half;
  let sum = term;
  if (term !== 0) {
    let k = 1;
    do {
      term = (((term * half) / k) * half) / (k + n);
      sum += term;
      k += 1;
    } while (Math.abs(term) > Math.abs(sum) * 1e-15 && k < 2000);
  }
  return sum;
}

/**
 * J_n(x) as LibreOffice works it out: a continued fraction summed until it settles,
 * and the asymptotic form only where that would take more than nine million steps.
 */
function besselJ(x, n) {
  if (x === 0) return n === 0 ? 1 : 0;
  const sign = n % 2 === 1 && x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const most = 9000000;
  if (ax * 1.5 + n > most) {
    if (!(ax ** 0.4 > n)) return ERROR.num;
    return sign * Math.sqrt(2 / Math.PI / ax) * Math.cos(ax - n * (Math.PI / 2) - Math.PI / 4);
  }
  let u = 0;
  let g = 0;
  let deltaU = 0;
  let fBar = -1;
  let k;
  // One step of the fraction, with alpha the term of the series that comes in at k.
  const step = (alpha) => {
    const mBar = 2 * ((k - 1) % 2) * fBar;
    const gBar = mBar - (2 * k) / ax + g;
    deltaU = (fBar * alpha - g * deltaU - mBar * u) / gBar;
    u += deltaU;
    g = -1 / gBar;
    fBar *= g;
  };
  if (n === 0) {
    u = 1;
    const gBar = -2 / ax;
    deltaU = 0 / gBar;
    u += deltaU;
    g = -1 / gBar;
    fBar *= g;
    k = 2;
  } else {
    for (k = 1; k <= n - 1; k += 1) step(0);
    step(1);
    k += 1;
  }
  for (;;) {
    step(0);
    const found = Math.abs(deltaU) <= Math.abs(u) * 1e-15;
    k += 1;
    if (found) return u * sign;
    if (k > most) return ERROR.num;
  }
}

const EULER = 0.5772156649015329;

/** Y_0 and Y_1 by the same kind of fraction, as LibreOffice sums them; the asymptotic form above five million. */
function besselY01(x, one) {
  if (x > 5e6) return (one ? -1 : 1) * Math.sqrt(1 / Math.PI / x) * (Math.sin(x) + (one ? 1 : -1) * Math.cos(x));
  let u;
  let fBar = -1;
  let deltaU;
  let gBar = -2 / x;
  let signAlpha;
  if (one) {
    u = 1 / x;
    deltaU = -(1 - EULER - Math.log(x / 2)) / gBar;
    u += deltaU;
    signAlpha = -1;
  } else {
    u = Math.log(x / 2) + EULER;
    deltaU = 0 / gBar;
    signAlpha = 1;
  }
  let g = -1 / gBar;
  fBar = one ? fBar * g : -1 * g;
  for (let k = 2; k < 9000000; k += 1) {
    const odd = (k - 1) % 2;
    const mBar = 2 * odd * fBar;
    let alpha = 0;
    if (one && odd === 0) {
      const q = (k - 1) / 2;
      alpha = signAlpha * (1 / q + 1 / (q + 1));
      signAlpha = -signAlpha;
    } else if (!one && odd !== 0) {
      alpha = signAlpha * (4 / k);
      signAlpha = -signAlpha;
    }
    const gBarDeltaU = fBar * alpha - g * deltaU - mBar * u;
    gBar = mBar - (2 * k) / x + g;
    deltaU = gBarDeltaU / gBar;
    u += deltaU;
    g = -1 / gBar;
    fBar *= g;
    if (Math.abs(deltaU) <= Math.abs(u) * 1e-15) return one ? (-u * 2) / Math.PI : u * (2 / Math.PI);
  }
  return ERROR.num;
}

function besselY(x, n) {
  const y0 = besselY01(x, false);
  if (n === 0 || isError(y0)) return y0;
  const y1 = besselY01(x, true);
  if (n === 1 || isError(y1)) return y1;
  const tox = 2 / x;
  let below = y0;
  let y = y1;
  for (let k = 1; k < n; k += 1) {
    const next = k * tox * y - below;
    below = y;
    y = next;
  }
  return y;
}

/** K_0 and K_1 by Abramowitz and Stegun's polynomials, which are what LibreOffice uses. */
function besselK0(x) {
  if (x <= 2) {
    const y = (x / 2) * (x / 2);
    return -Math.log(x / 2) * besselI(x, 0) + (-0.57721566 + y * (0.42278420 + y * (0.23069756 + y * (0.3488590e-1 + y * (0.262698e-2 + y * (0.10750e-3 + y * 0.74e-5))))));
  }
  const y = 2 / x;
  return (Math.exp(-x) / Math.sqrt(x)) * (1.25331414 + y * (-0.7832358e-1 + y * (0.2189568e-1 + y * (-0.1062446e-1 + y * (0.587872e-2 + y * (-0.251540e-2 + y * 0.53208e-3))))));
}

function besselK1(x) {
  if (x <= 2) {
    const y = (x / 2) * (x / 2);
    return Math.log(x / 2) * besselI(x, 1) + (1 + y * (0.15443144 + y * (-0.67278579 + y * (-0.18156897 + y * (-0.1919402e-1 + y * (-0.110404e-2 + y * -0.4686e-4)))))) / x;
  }
  const y = 2 / x;
  return (Math.exp(-x) / Math.sqrt(x)) * (1.25331414 + y * (0.23498619 + y * (-0.3655620e-1 + y * (0.1504268e-1 + y * (-0.780353e-2 + y * (0.325614e-2 + y * -0.68245e-3))))));
}

function besselK(x, n) {
  if (n === 0) return besselK0(x);
  if (n === 1) return besselK1(x);
  const tox = 2 / x;
  let below = besselK0(x);
  let k = besselK1(x);
  for (let m = 1; m < n; m += 1) {
    const next = below + m * tox * k;
    below = k;
    k = next;
  }
  return k;
}

const bessel = (apply, positive) => (args) => {
  const x = num(args[0]);
  const order = num(args[1]);
  const e = firstError(x, order);
  if (e) return e;
  const n = int32(order);
  if (isError(n)) return n;
  if (n < 0 || (positive && x <= 0)) return ERROR.num;
  const out = apply(x, n);
  return isError(out) ? out : finite(out);
};

// Units

/** Every unit LibreOffice knows, in its order: the name, how many of it make the class's base unit, its class, and whether it takes prefixes. */
const UNITS = [
  ["g", 1.0, 'mass', true],
  ["sg", 6.85220500053478e-05, 'mass'],
  ["lbm", 0.00220462291469134, 'mass'],
  ["u", 6.022137e+23, 'mass', true],
  ["ozm", 0.0352739718003627, 'mass'],
  ["stone", 0.000157473, 'mass'],
  ["ton", 1.102311e-06, 'mass'],
  ["grain", 15.43236, 'mass'],
  ["pweight", 0.7054792, 'mass'],
  ["hweight", 1.968413e-05, 'mass'],
  ["shweight", 2.204623e-05, 'mass'],
  ["brton", 9.842065e-07, 'mass'],
  ["cwt", 2.2046226218487758e-05, 'mass'],
  ["uk_cwt", 1.9684130552221215e-05, 'mass'],
  ["lcwt", 1.9684130552221215e-05, 'mass'],
  ["uk_ton", 9.842065276110607e-07, 'mass'],
  ["LTON", 9.842065276110607e-07, 'mass'],
  ["m", 1.0, 'length', true],
  ["mi", 0.0006213711922373339, 'length'],
  ["Nmi", 0.0005399568034557236, 'length'],
  ["in", 39.37007874015748, 'length'],
  ["ft", 3.2808398950131235, 'length'],
  ["yd", 1.0936132983377078, 'length'],
  ["ang", 10000000000.0, 'length', true],
  ["Pica", 2834.6456692913384, 'length'],
  ["picapt", 2834.6456692913384, 'length'],
  ["pica", 236.220472441, 'length'],
  ["ell", 0.8748906, 'length'],
  ["parsec", 3.240779e-17, 'length', true],
  ["pc", 3.240779e-17, 'length', true],
  ["lightyear", 1.057023455773293e-16, 'length', true],
  ["ly", 1.057023455773293e-16, 'length', true],
  ["survey_mi", 0.0006213699494949494, 'length'],
  ["yr", 3.168808781402895e-08, 'time'],
  ["day", 1.1574074074074073e-05, 'time'],
  ["d", 1.1574074074074073e-05, 'time'],
  ["hr", 0.0002777777777777778, 'time'],
  ["mn", 0.016666666666666666, 'time'],
  ["min", 0.016666666666666666, 'time'],
  ["sec", 1.0, 'time', true],
  ["s", 1.0, 'time', true],
  ["Pa", 1.0, 'pressure', true],
  ["atm", 9.86923299998193e-06, 'pressure', true],
  ["at", 9.86923299998193e-06, 'pressure', true],
  ["mmHg", 0.00750061707998627, 'pressure', true],
  ["Torr", 0.007500638, 'pressure'],
  ["psi", 0.0001450377, 'pressure'],
  ["N", 1.0, 'force', true],
  ["dyn", 100000.0, 'force', true],
  ["dy", 100000.0, 'force', true],
  ["lbf", 0.224808923655339, 'force'],
  ["pond", 101.9716, 'force', true],
  ["J", 1.0, 'energy', true],
  ["e", 10000000.0, 'energy', true],
  ["c", 0.239006249473467, 'energy', true],
  ["cal", 0.238846190642017, 'energy', true],
  ["eV", 6.241457e+18, 'energy', true],
  ["ev", 6.241457e+18, 'energy', true],
  ["HPh", 3.725061111111111e-07, 'energy'],
  ["hh", 3.725061111111111e-07, 'energy'],
  ["Wh", 0.0002777777777777778, 'energy', true],
  ["wh", 0.0002777777777777778, 'energy', true],
  ["flb", 23.7304222192651, 'energy'],
  ["BTU", 0.000947815067349015, 'energy'],
  ["btu", 0.000947815067349015, 'energy'],
  ["W", 1.0, 'power', true],
  ["w", 1.0, 'power', true],
  ["HP", 0.001341022, 'power'],
  ["h", 0.001341022, 'power'],
  ["PS", 0.001359622, 'power'],
  ["T", 1.0, 'magnetism', true],
  ["ga", 10000.0, 'magnetism', true],
  ["tsp", 202.88413621105798, 'volume'],
  ["tspm", 200.0, 'volume'],
  ["tbs", 67.62804540368599, 'volume'],
  ["oz", 33.814022701842994, 'volume'],
  ["cup", 4.226752837730374, 'volume'],
  ["pt", 2.113376418865187, 'volume'],
  ["us_pt", 2.113376418865187, 'volume'],
  ["uk_pt", 1.7597539863927023, 'volume'],
  ["qt", 1.0566882094325938, 'volume'],
  ["uk_qt", 0.8798769931963512, 'volume'],
  ["gal", 0.26417205235814845, 'volume'],
  ["uk_gal", 0.2199692482990878, 'volume'],
  ["l", 1.0, 'volume', true],
  ["L", 1.0, 'volume', true],
  ["lt", 1.0, 'volume', true],
  ["m3", 0.001, 'volume', true],
  ["mi3", 2.3991275857892773e-13, 'volume'],
  ["Nmi3", 1.574262146858115e-13, 'volume'],
  ["in3", 61.02374409473229, 'volume'],
  ["ft3", 0.03531466672148859, 'volume'],
  ["yd3", 0.0013079506193143923, 'volume'],
  ["ang3", 1e+27, 'volume', true],
  ["Pica3", 22776990.435870636, 'volume'],
  ["picapt3", 22776990.435870636, 'volume'],
  ["pica3", 13181.1287245, 'volume'],
  ["barrel", 0.006289810770432105, 'volume'],
  ["bushel", 0.02837759, 'volume'],
  ["regton", 0.0003531467, 'volume'],
  ["GRT", 0.0003531467, 'volume'],
  ["Schooner", 2.3529411764705883, 'volume'],
  ["Middy", 3.508771929824561, 'volume'],
  ["Glass", 5.0, 'volume'],
  ["Sixpack", 0.5, 'volume'],
  ["Humpen", 2.0, 'volume'],
  ["ly3", 1.18101081256238e-51, 'volume'],
  ["MTON", 1.4125866688595436, 'volume'],
  ["m2", 1.0, 'area', true],
  ["mi2", 3.8610215854244587e-07, 'area'],
  ["Nmi2", 2.9155334959812285e-07, 'area'],
  ["in2", 1550.0031000062, 'area'],
  ["ft2", 10.763910416709722, 'area'],
  ["yd2", 1.1959900463010802, 'area'],
  ["ang2", 1e+20, 'area', true],
  ["Pica2", 8035216.0704321405, 'area'],
  ["picapt2", 8035216.0704321405, 'area'],
  ["pica2", 55800.1116002232, 'area'],
  ["Morgen", 0.0004, 'area'],
  ["ar", 0.01, 'area', true],
  ["acre", 0.0002471053815, 'area'],
  ["uk_acre", 0.0002471053814671653, 'area'],
  ["us_acre", 0.0002471043930466279, 'area'],
  ["ly2", 1.1172985860549147e-32, 'area'],
  ["ha", 0.0001, 'area'],
  ["m/s", 1.0, 'speed', true],
  ["m/sec", 1.0, 'speed', true],
  ["m/h", 3600.0, 'speed', true],
  ["m/hr", 3600.0, 'speed', true],
  ["mph", 2.2369362920544025, 'speed'],
  ["kn", 1.9438444924406049, 'speed'],
  ["admkn", 1.9438446603753485, 'speed'],
  ["bit", 1.0, 'information', true],
  ["byte", 0.125, 'information', true],
  ["ludicrous speed", 2.0494886343432328e-14, 'speed'],
  ["ridiculous speed", 4.015695847142429e-06, 'speed'],
];
/** Temperatures go through kelvin with a factor and an offset. */
const TEMPERATURES = [['C', 1, -273.15], ['cel', 1, -273.15], ['F', 1.8, -255.37222222222222], ['fah', 1.8, -255.37222222222222],
  ['K', 1, 0, true], ['kel', 1, 0, true], ['Reau', 0.8, -273.15], ['Rank', 1.8, 0]];
const PREFIXES = { y: -24, z: -21, a: -18, f: -15, p: -12, n: -9, u: -6, m: -3, c: -2, e: 1, h: 2, k: 3, M: 6, G: 9, T: 12, P: 15, E: 18, Z: 21, Y: 24 };
const BINARY = { k: 10, M: 20, G: 30, T: 40, P: 50, E: 60, Z: 70, Y: 80 };
const TABLE = [...UNITS.map(([name, factor, kind, prefix]) => ({ name, factor, kind, prefix: !!prefix })),
  ...TEMPERATURES.map(([name, factor, offset, prefix]) => ({ name, factor, offset, kind: 'temperature', prefix: !!prefix }))];

/** How a written unit matches one in the table: null, or the power of ten (or of two, for bits and bytes) its prefix adds. */
function level(unit, wanted) {
  let s = wanted;
  const caret = s.lastIndexOf('^');
  if (caret > 0 && caret === s.length - 2) s = s.slice(0, -2) + s[s.length - 1];
  if (unit.name === s) return 0;
  const one = unit.prefix && s.length > 1 && unit.name === s.slice(1);
  if (one || (unit.prefix && s.length > 2 && unit.name === s.slice(2) && s[0] === 'd' && s[1] === 'a')) {
    let n = s[0] === 'd' ? (one ? -1 : 1) : PREFIXES[s[0]];
    if (n === undefined) return null;
    // A square or cubic unit takes its prefix twice or three times, as cm3 does.
    const last = s[s.length - 1];
    if (last === '2') n *= 2;
    else if (last === '3') n *= 3;
    return n;
  }
  if (s.length > 2 && unit.name === s.slice(2) && unit.kind === 'information') {
    if (s[1] !== 'i') return null;
    return BINARY[s[0]] ?? null;
  }
  return null;
}

function findUnit(wanted) {
  let found = null;
  for (const unit of TABLE) {
    const n = level(unit, wanted);
    if (n === null) continue;
    found = { unit, level: n };
    if (n === 0) break;
  }
  return found;
}

const tenTo = (f, n) => (n < 0 ? f / 10 ** -n : f * 10 ** n);

/** CONVERT: one unit to another of the same class, as LibreOffice's table has them. */
export function convertUnits(value, fromName, toName) {
  const from = findUnit(fromName);
  const to = findUnit(toName);
  if (!from || !to || from.unit.kind !== to.unit.kind) return ERROR.num;
  if (from.unit.kind === 'temperature') {
    let f = from.level ? tenTo(value, from.level) : value;
    f = f / from.unit.factor - from.unit.offset;
    f = (f + to.unit.offset) * to.unit.factor;
    return to.level ? tenTo(f, -to.level) : f;
  }
  const binaryFrom = from.level > 0 && from.level % 10 === 0;
  const binaryTo = to.level > 0 && to.level % 10 === 0;
  if (from.unit.kind === 'information' && (binaryFrom || binaryTo)) {
    if (binaryFrom && binaryTo) {
      let f = value * (to.unit.factor / from.unit.factor);
      if (from.level !== to.level) f *= 2 ** (from.level - to.level);
      return f;
    }
    if (binaryFrom) return value * ((to.unit.factor / from.unit.factor) * (2 ** from.level / 10 ** to.level));
    return value * ((to.unit.factor / from.unit.factor) * (10 ** from.level / 2 ** to.level));
  }
  let f = value * (to.unit.factor / from.unit.factor);
  const n = from.level - to.level;
  if (n) f = tenTo(f, n);
  return f;
}

// The rest

export const ENGINEERING = {
  ...COMPLEX_FUNCTIONS,
  BIN2DEC: convertBase(2, 10), BIN2HEX: convertBase(2, 16), BIN2OCT: convertBase(2, 8),
  DEC2BIN: convertBase(10, 2), DEC2HEX: convertBase(10, 16), DEC2OCT: convertBase(10, 8),
  HEX2BIN: convertBase(16, 2), HEX2DEC: convertBase(16, 10), HEX2OCT: convertBase(16, 8),
  OCT2BIN: convertBase(8, 2), OCT2DEC: convertBase(8, 10), OCT2HEX: convertBase(8, 16),
  BESSELI: bessel(besselI, false),
  BESSELJ: bessel(besselJ, false),
  BESSELK: bessel(besselK, true),
  BESSELY: bessel(besselY, true),
  CONVERT: (args) => {
    const value = num(args[0]);
    if (isError(value)) return value;
    const from = args[1]?.value;
    const to = args[2]?.value;
    const e = firstError(from, to);
    if (e) return e;
    return finite(convertUnits(value, toText(from ?? ''), toText(to ?? '')));
  },
  DELTA: (args) => {
    const a = num(args[0]);
    const b = num(args[1]) ?? 0;
    const e = firstError(a, b);
    return e ?? (a === b ? 1 : 0);
  },
  GESTEP: (args) => {
    const a = num(args[0]);
    const step = num(args[1]) ?? 0;
    const e = firstError(a, step);
    return e ?? (a >= step ? 1 : 0);
  },
  ERF: (args) => {
    const low = num(args[0]);
    const high = num(args[1]);
    const e = firstError(low, high);
    if (e) return e;
    return high === null ? erf(low) : erf(high) - erf(low);
  },
  ERFC: (args) => { const x = num(args[0]); return isError(x) ? x : erfc(x); },
  FACTDOUBLE: (args) => {
    const n = int32(num(args[0]));
    if (isError(n)) return n;
    if (n < 0) return ERROR.num;
    let out = 1;
    for (let k = n % 2 === 1 ? 3 : 2; k <= n; k += 2) out *= k;
    return finite(out);
  },
};
