import { describe, it, expect } from 'vitest';
import { linkTo, linkValues, hideValues } from '../src/lib/link';

const TXID = 'ab'.repeat(32);
const PAGE = 'https://example.org/bitcoin-tools/tools/stuck-bitcoin-transaction/';

describe('links between tools', () => {
  it('put the value after the # and keep the network', () => {
    expect(linkTo('../x/', { q: TXID }, 'mainnet')).toBe(`../x/#q=${TXID}`);
    expect(linkTo('../x/', { q: TXID }, 'signet')).toBe(`../x/?network=signet#q=${TXID}`);
  });
  it('survive any text', () => {
    const v = { addr: '1A1z', msg: 'a & b = c + d #1 ελληνικά\nline 2', sig: 'H8J+/w==' };
    expect(linkValues(PAGE + linkTo('', v, 'mainnet'))).toEqual(v);
  });
  it('a plain anchor is not a value', () => {
    expect(linkValues(PAGE + '#cpfp')).toEqual({});
    expect(linkValues(PAGE + '#main')).toEqual({});
  });
  it('old ?q= links still work, and are moved out of the part the web host sees', () => {
    expect(linkValues(`${PAGE}?q=${TXID}`)).toEqual({ q: TXID });
    expect(hideValues(`${PAGE}?q=${TXID}&network=signet`)).toBe(`${PAGE}?network=signet#q=${TXID}`);
    expect(hideValues(`${PAGE}?cpfp=${TXID}#cpfp`)).toBe(`${PAGE}#cpfp=${TXID}`);
    expect(hideValues(`${PAGE}?network=signet#q=${TXID}`)).toBeNull();
  });
});
