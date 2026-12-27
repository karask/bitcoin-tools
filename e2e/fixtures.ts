import { test as base, expect } from '@playwright/test';

export { expect };

export const TXID = 'ab'.repeat(32);
export const ADDR = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
export const TEST_ADDR = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx';
export const FEES = { fastestFee: 20, halfHourFee: 15, hourFee: 10, economyFee: 5, minimumFee: 1 };
export const TIP = 929_000;

const out = (address: string, value: number, type = 'v0_p2wpkh') => ({ scriptpubkey: '0014e8df018c7e326cc253faac7e46cdc51e68542c42', scriptpubkey_type: type, scriptpubkey_address: address, value });
/** An unconfirmed 1-in-2-out payment of 50,000 sats to ADDR at 1 sat/vB. */
export function makeTx(p: Record<string, unknown> = {}) {
  return {
    txid: TXID, version: 2, locktime: 0, size: 222, weight: 561, fee: 141, status: { confirmed: false },
    vin: [{ txid: 'cd'.repeat(32), vout: 0, prevout: out('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', 100_000), scriptsig: '', witness: ['00', '00'], is_coinbase: false, sequence: 0xfffffffd }],
    vout: [out(ADDR, 50_000), out('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', 49_859)],
    ...p,
  };
}

/** Answers for mempool.space, by path below /api (or /signet/api, /testnet4/api). A number is an HTTP error. */
export type Routes = Record<string, unknown>;
export const defaults = (): Routes => ({
  '/v1/fees/precise': FEES,
  // Five full blocks are waiting; 1 sat/vB is at the very end of the queue.
  '/v1/fees/mempool-blocks': [15, 12, 8, 5, 1].map((min) => ({ blockVSize: 997_000, medianFee: min + 2, feeRange: [min, min + 2, 60], nTx: 3000 })),
  '/v1/prices': { time: 1_798_000_000, USD: 80_000, EUR: 74_000 },
  '/blocks/tip/height': TIP,
  [`/tx/${TXID}`]: makeTx(),
  [`/tx/${TXID}/outspends`]: [{ spent: false }, { spent: false }],
  [`/v1/cpfp/${TXID}`]: { ancestors: [], effectiveFeePerVsize: 1 },
});

interface Net {
  /** Change what mempool.space answers. */
  serve(routes: Routes): void;
  /** Paths asked from mempool.space, including the network prefix, e.g. "/signet/api/tx/…". */
  asked: string[];
  /** Full URLs asked from the site's own web server. */
  own: string[];
}

export const test = base.extend<{ net: Net }>({
  net: [async ({ page, baseURL }, use) => {
    const routes = defaults();
    const net: Net = { serve: (r) => { Object.assign(routes, r); }, asked: [], own: [] };
    const elsewhere: string[] = [];
    const problems: string[] = [];
    page.on('request', (r) => { if (r.url().startsWith(new URL(baseURL!).origin)) net.own.push(r.url()); });
    page.on('pageerror', (e) => problems.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy|Uncaught/i.test(m.text())) problems.push(m.text()); });
    await page.route((u) => u.origin !== new URL(baseURL!).origin && u.protocol.startsWith('http'), async (route) => {
      const u = new URL(route.request().url());
      if (u.origin !== 'https://mempool.space') { elsewhere.push(u.href); return route.abort(); }
      net.asked.push(u.pathname);
      const answer = routes[u.pathname.replace(/^(\/(signet|testnet4))?\/api/, '')] ?? 404;
      const headers = { 'access-control-allow-origin': '*' };
      if (typeof answer === 'number' && answer >= 400 && answer < 600) return route.fulfill({ status: answer, headers, body: 'error' });
      return route.fulfill({ headers, ...(typeof answer === 'object' ? { json: answer } : { body: String(answer) }) });
    });
    await use(net);
    expect(elsewhere, 'the site must talk to nobody but mempool.space').toEqual([]);
    expect(problems, 'no script errors or blocked resources').toEqual([]);
  }, { auto: true }],
});
