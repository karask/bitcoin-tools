/**
 * Reads an amount the way people actually type it: "0.0015", "0,0015", "1,234.56", "1.234,56", "1 000 000".
 * Money is at stake, so anything that can be read two ways ("1,234") is refused with an explanation
 * instead of guessed. Pure, no DOM.
 */
export type ParsedAmount =
  /** `text` is a plain decimal with a dot and no grouping; it keeps every digit that was typed. */
  | { ok: true; text: string; value: number }
  | { ok: false; empty: boolean; error: string };

export interface ParseAmountOpts {
  /** The unit has no fractions (sats): separators can only be thousands separators. */
  whole?: boolean;
}

const NOT_A_NUMBER = 'That is not a number. Use digits only, for example 0.0015.';
const NOT_WHOLE = 'Sats are whole numbers, so there can be no decimals.';

const fail = (error: string, empty = false): ParsedAmount => ({ ok: false, empty, error });
function done(int: string, frac = ''): ParsedAmount {
  const whole = int.replace(/^0+(?=\d)/, '') || '0';
  const text = frac ? `${whole}.${frac}` : whole;
  return { ok: true, text, value: Number(text) };
}
/** "1,234,567": one to three digits, then groups of exactly three. */
const isGrouped = (s: string, sep: string) => new RegExp(`^[1-9]\\d{0,2}(\\${sep}\\d{3})+$`).test(s);
const strip = (s: string, sep: string) => s.split(sep).join('');

export function parseAmount(raw: string, { whole = false }: ParseAmountOpts = {}): ParsedAmount {
  // Spaces (all kinds), underscores and apostrophes are only ever thousands separators.
  const s = raw.trim().replace(/[\s_'’]/g, '');
  if (!s) return fail('Enter an amount.', true);
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return fail(NOT_A_NUMBER);

  const dots = s.split('.').length - 1;
  const commas = s.split(',').length - 1;

  if (dots && commas) {
    // Whichever comes last is the decimal separator: 1,234.56 or 1.234,56.
    const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    const group = dec === '.' ? ',' : '.';
    const [int, frac, ...rest] = s.split(dec);
    if (rest.length || !isGrouped(int, group)) return fail(NOT_A_NUMBER);
    if (whole && /[1-9]/.test(frac)) return fail(NOT_WHOLE);
    return done(strip(int, group), whole ? '' : frac);
  }
  if (!dots && !commas) return done(s);

  const sep = dots ? '.' : ',';
  if (dots + commas > 1) return isGrouped(s, sep) ? done(strip(s, sep)) : fail(NOT_A_NUMBER);

  const [int, frac] = s.split(sep);
  const looksGrouped = isGrouped(s, sep);
  if (whole) {
    if (looksGrouped) return done(int + frac);
    return /[1-9]/.test(frac) ? fail(NOT_WHOLE) : done(int);
  }
  // A single dot is always a decimal point, as everywhere else on this site and in Bitcoin itself.
  if (sep === ',' && looksGrouped) {
    return fail(`“${s}” can be read two ways. Write ${int}${frac} for ${Number(int + frac).toLocaleString('en-US')}, or ${int}.${frac} for ${int} point ${frac}.`);
  }
  return done(int, frac);
}
