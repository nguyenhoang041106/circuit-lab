/** Engineering notation as it is written on parts: 4.7k, 4k7, 100nF, 1M, 2R2. */
const SCALE = { f: 1e-15, p: 1e-12, n: 1e-9, u: 1e-6, 'µ': 1e-6, 'μ': 1e-6, m: 1e-3, k: 1e3, K: 1e3, meg: 1e6, M: 1e6, G: 1e9, T: 1e12, R: 1, '': 1 };
// Unit words that may follow the number; they carry no information here.
const UNIT = '(?:[FfHhVvAaSsRr]|Ω|[Oo]hms?|[Hh][Zz])?';

export function parseValue(text) {
  const s = String(text).trim();
  // "4k7": the prefix stands where the decimal point would be.
  let m = s.match(new RegExp(`^([+-]?\\d+)(meg|[fpnuµμmkKMGTR])(\\d+)\\s*${UNIT}$`));
  if (m) return finite(Number(`${m[1]}.${m[3]}`) * SCALE[m[2]]);
  m = s.match(new RegExp(`^([+-]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][+-]?\\d+)?)\\s*(meg|[fpnuµμmkKMGT])?\\s*${UNIT}$`));
  if (!m) return NaN;
  return finite(Number(m[1]) * SCALE[m[2] ?? '']);
}

const finite = (x) => (Number.isFinite(x) ? x : NaN);

const PREFIXES = [['T', 1e12], ['G', 1e9], ['M', 1e6], ['k', 1e3], ['', 1], ['m', 1e-3], ['µ', 1e-6], ['n', 1e-9], ['p', 1e-12], ['f', 1e-15]];

/** A short readable form such as "4.7 kΩ". Anything below 1 f is shown as zero. */
export function formatValue(x, unit = '', digits = 4) {
  if (!Number.isFinite(x)) return '–';
  if (Math.abs(x) < 1e-15) return `0 ${unit}`.trim();
  const rounded = Number(x.toPrecision(digits));
  const [prefix, scale] = PREFIXES.find(([, s]) => Math.abs(rounded) >= s) ?? PREFIXES.at(-1);
  return `${Number((rounded / scale).toPrecision(digits))} ${prefix}${unit}`.trim();
}
