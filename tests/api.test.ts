import { describe, it, expect, vi, afterEach } from 'vitest';
import { getFees, getTxOrNull, ApiError } from '../src/lib/api';
import { fmtRate } from '../src/lib/format';

const precise = { fastestFee: 1.501, halfHourFee: 0.5, hourFee: 0.183, economyFee: 0.183, minimumFee: 0.183 };
const rounded = { fastestFee: 2, halfHourFee: 1, hourFee: 1, economyFee: 1, minimumFee: 1 };
/** Answers by path; a number means "that HTTP status". */
function serve(routes: Record<string, object | number>) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    const path = new URL(url).pathname.replace(/^\/api/, '');
    calls.push(path);
    const r = routes[path] ?? 404;
    return typeof r === 'number' ? new Response('x', { status: r }) : Response.json(r);
  });
  return calls;
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('getFees', () => {
  it('uses the estimates that keep fractions of a sat', async () => {
    const calls = serve({ '/v1/fees/precise': precise, '/v1/fees/recommended': rounded });
    expect(await getFees()).toEqual(precise);
    expect(calls).toEqual(['/v1/fees/precise']);
  });
  it.each([404, 500, {}, { ...precise, hourFee: null }])('falls back to the rounded ones when they are not available (%j)', async (answer) => {
    serve({ '/v1/fees/precise': answer, '/v1/fees/recommended': rounded });
    expect(await getFees()).toEqual(rounded);
  });
  it('does not ask twice when rate-limited or offline', async () => {
    const calls = serve({ '/v1/fees/precise': 429, '/v1/fees/recommended': rounded });
    await expect(getFees()).rejects.toThrow(/rate-limiting/);
    expect(calls).toHaveLength(1);
    const offline = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    vi.stubGlobal('fetch', offline);
    await expect(getFees()).rejects.toThrow(/Could not reach/);
    expect(offline).toHaveBeenCalledTimes(1);
  });
});

it('a missing transaction is null, other failures are errors', async () => {
  serve({});
  expect(await getTxOrNull('ab')).toBeNull();
  serve({ '/tx/ab': 503 });
  await expect(getTxOrNull('ab')).rejects.toBeInstanceOf(ApiError);
});

it('fee rates below 1 sat/vB are not rounded away', () => {
  expect([0.183, 0.1, 1, 1.501, 9.999, 12.34, 100].map(fmtRate)).toEqual(['0.183 sat/vB', '0.1 sat/vB', '1 sat/vB', '1.5 sat/vB', '10 sat/vB', '12.3 sat/vB', '100 sat/vB']);
});
