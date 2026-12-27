import { describe, it, expect } from 'vitest';
import { parseAmount } from '../src/lib/amount';

const text = (s: string, whole = false) => { const r = parseAmount(s, { whole }); return r.ok ? r.text : null; };
const error = (s: string, whole = false) => { const r = parseAmount(s, { whole }); return r.ok ? null : r.error; };

describe('parseAmount', () => {
  it.each([
    ['0.0015', '0.0015'], ['0,0015', '0.0015'], ['0,5', '0.5'], ['0,001', '0.001'], ['.5', '0.5'], [',5', '0.5'], ['1.', '1'],
    ['1,234.56', '1234.56'], ['1.234,56', '1234.56'], ['1.234.567,8', '1234567.8'], ['1,234,567', '1234567'],
    ['1 234,56', '1234.56'], ["1'234.56", '1234.56'], ['1_000', '1000'], ['007', '7'], ['1234,567', '1234.567'], ['1.234', '1.234'],
    ['0.00000001', '0.00000001'],
  ])('%s → %s', (raw, want) => expect(text(raw)).toBe(want));

  it('refuses to guess what "1,234" means', () => {
    expect(error('1,234')).toMatch(/two ways.*1234.*1\.234/);
  });
  it.each(['abc', '1.2.3', '1,2,3', '-5', '1e3', '1,23.4.5', '12,34.5', '.', ',', '1.234,567,8'])('%s is not a number', (raw) => {
    expect(error(raw)).toMatch(/not a number/);
  });
  it('tells empty from wrong', () => {
    expect(parseAmount('  ')).toMatchObject({ ok: false, empty: true });
    expect(parseAmount('x')).toMatchObject({ ok: false, empty: false });
  });

  describe('whole units (sats)', () => {
    it.each([['1,234', '1234'], ['100.000', '100000'], ['1.234.567', '1234567'], ['250', '250'], ['250.0', '250'], ['1,234.00', '1234']])('%s → %s', (raw, want) => expect(text(raw, true)).toBe(want));
    it.each(['1.5', '0,5', '1,234.5'])('%s has decimals', (raw) => expect(error(raw, true)).toMatch(/whole numbers/));
  });
});
