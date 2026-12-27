import { describe, it, expect } from 'vitest';
import { identify } from '../src/lib/identify';
import { TOOLS } from '../src/lib/tools';

const ADDR = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const TEST = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
const TXID = 'f4184fc596403b9d638783cf57adfe4c75c605f6356fbc91338530e9831e9e16';
const slugs = (s: string) => identify(s)?.actions.map((a) => a.slug);

describe('paste anything', () => {
  it('address', () => {
    const f = identify(`  ${ADDR.toUpperCase()}\n`)!;
    expect(f.title).toBe('Bitcoin address, Native SegWit (P2WPKH)');
    expect(f.actions.map((a) => a.slug)).toEqual(['bitcoin-address-checker', 'stuck-bitcoin-transaction', 'bitcoin-qr-code-generator', 'bitcoin-quantum-exposure-checker']);
    expect(f.actions.every((a) => a.values.q === ADDR)).toBe(true);
    // A mainnet address is of no use on Signet, whatever is selected on the page.
    expect(f.actions[1].net).toBe('mainnet');
  });
  it('test-network address: offers both networks, because it cannot know which', () => {
    expect(identify(TEST)!.actions.map((a) => a.net)).toEqual([undefined, 'signet', 'testnet4']);
  });
  it('transaction ID', () => {
    const f = identify(TXID.toUpperCase())!;
    expect(f.actions.map((a) => [a.slug, a.values.q])).toEqual([['bitcoin-transaction-explainer', TXID], ['stuck-bitcoin-transaction', TXID]]);
  });
  it('invoices and payment links', () => {
    const inv = 'lightning:lnbc2500u1pvjluezsp5zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zyg3zygspp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypq';
    expect(slugs(inv)).toEqual(['bitcoin-payment-request-decoder']);
    expect(identify(inv)!.title).toBe('This is a Lightning invoice');
    expect(slugs(`bitcoin:${ADDR}?amount=0.1`)).toEqual(['bitcoin-payment-request-decoder']);
  });
  it('links to block explorers', () => {
    expect(identify(`https://mempool.space/tx/${TXID}#flow`)!.actions[0]).toMatchObject({ values: { q: TXID }, net: 'mainnet' });
    expect(identify(`https://mempool.space/signet/tx/${TXID}`)!.actions[0].net).toBe('signet');
    expect(identify(`https://blockstream.info/address/${ADDR}`)!.title).toMatch(/^Bitcoin address/);
    expect(identify('https://mempool.space/tx/123')).toBeNull();
    expect(identify('https://example.org/')).toBeNull();
  });
  it('a mistyped address says what is wrong instead of "not found"', () => {
    const f = identify(ADDR.replace('5l', '51'))!;
    expect(f).toMatchObject({ tone: 'bad', actions: [] });
    expect(f.title).toMatch(/character "1"/);
  });
  it('a PSBT or a raw transaction goes to the decoder', () => {
    const psbt = 'cHNidP8BAHUCAAAAASaBcTce3/KF6Tet7qSze3gADAVmy7OtZGQXE8pCFxv2AAAAAAD+////AtPf9QUAAAAAGXapFNDFmQPFusKGh2DpD9UhpGZap2UgiKwA';
    expect(identify(psbt)).toMatchObject({ tone: 'ok', title: 'This is a PSBT (a transaction waiting to be signed)', actions: [{ slug: 'bitcoin-psbt-decoder', values: { q: psbt } }] });
    expect(identify('0200000001' + 'ab'.repeat(80))).toMatchObject({ tone: 'ok', actions: [{ slug: 'bitcoin-psbt-decoder' }] });
  });
  it('secrets get a warning and no tool', () => {
    expect(identify('abandon '.repeat(11) + 'about')).toMatchObject({ tone: 'bad', actions: [] });
    expect(identify('5HueCGU8rMjxEXxiPuD5BDku4MkFqeZyd4dZ1jvhTVqvbTLvyTJ')).toMatchObject({ tone: 'bad', actions: [] });
  });
  it('other coins: named, not opened', () => {
    expect(identify('ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9')).toMatchObject({ tone: 'warn', actions: [] });
  });
  it.each(['', 'fee', 'stuck transaction', 'payment request decoder', 'bc1q', 'bc1qar0srrr7xfk'])('"%s" is a search, not a paste', (s) => expect(identify(s)).toBeNull());
  it('says honestly which suggestions look something up', () => {
    for (const a of identify(ADDR)!.actions) {
      const tool = TOOLS.find((t) => t.slug === a.slug)!;
      expect(a.detail).toContain(tool.local ? 'stays in your browser' : 'asks mempool.space');
    }
  });
});
