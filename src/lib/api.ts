// All network calls go to the public mempool.space API only (mainnet, or its testnet4/signet mirrors).
import { currentNet, NETS, NET_NAME } from './network';
export const API = NETS.mainnet.api;
export const apiBase = () => NETS[currentNet()].api;

export class ApiError extends Error {
  /** HTTP status, or undefined if no answer arrived at all. */
  constructor(message: string, readonly status?: number) { super(message); }
}

/** Give up instead of waiting for the browser's own (often minute-long) network timeout. */
export const TIMEOUT_MS = 15_000;

async function get<T>(path: string, text = false): Promise<T> {
  let res: Response;
  try {
    res = await fetch(apiBase() + path, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    if (e instanceof DOMException && e.name === 'TimeoutError') throw new ApiError(`mempool.space did not respond within ${TIMEOUT_MS / 1000} seconds. It may be down, or blocked on your network. Please try again in a moment.`);
    throw new ApiError('Could not reach mempool.space. Check your internet connection, or try again in a moment (an ad-blocker or privacy extension may also block it).');
  }
  if (res.status === 404 || res.status === 400) throw new ApiError(`Not found. Double-check what you entered — it may contain a typo, or belong to a different network (this page is set to ${NET_NAME[currentNet()]}; change the network selector if needed).`, res.status);
  if (res.status === 429) throw new ApiError('mempool.space is rate-limiting requests right now. Please wait a minute and try again.', res.status);
  if (!res.ok) throw new ApiError(`mempool.space returned an error (${res.status}). Please try again later.`, res.status);
  return (text ? res.text() : res.json()) as Promise<T>;
}

export interface Prices { time: number; USD: number; EUR: number; }
type Fees = import('./tx').RecommendedFees;
const FEE_KEYS = ['fastestFee', 'halfHourFee', 'hourFee', 'economyFee', 'minimumFee'] as const;
export const isFees = (f: unknown): f is Fees => !!f && typeof f === 'object' && FEE_KEYS.every((k) => { const v = (f as Record<string, unknown>)[k]; return typeof v === 'number' && isFinite(v) && v > 0; });
/**
 * Current fee estimates. The "precise" endpoint keeps fractions of a sat/vB; "recommended" rounds
 * everything up to at least 1, which overstates the price when the network is quiet.
 */
export async function getFees(): Promise<Fees> {
  try {
    const f = await get<unknown>('/v1/fees/precise');
    if (isFees(f)) return f;
  } catch (e) {
    // Only an answer that the endpoint does not work here is a reason to try the older one.
    if (!(e instanceof ApiError) || e.status === undefined || e.status === 429) throw e;
  }
  return get<Fees>('/v1/fees/recommended');
}
export const getTx = (txid: string) => get<import('./tx').Tx>(`/tx/${txid}`);
export const getOutspends = (txid: string) => get<{ spent: boolean }[]>(`/tx/${txid}/outspends`);
export const getMempoolBlocks = () => get<import('./tx').MempoolBlock[]>('/v1/fees/mempool-blocks');
export const getCpfp = (txid: string) => get<unknown>(`/v1/cpfp/${txid}`);
export const getAddress = (addr: string) => get<import('./quantum').AddressStats & { address: string }>(`/address/${addr}`);
export const getAddressTxs = (addr: string) => get<import('./tx').Tx[]>(`/address/${addr}/txs`);
/** Like getTx but returns null on 404 (payment status lookups). */
export async function getTxOrNull(txid: string): Promise<import('./tx').Tx | null> {
  try { return await getTx(txid); }
  catch (e) { if (e instanceof ApiError && (e.status === 404 || e.status === 400)) return null; throw e; }
}
/** Prices only exist for real bitcoin: on test networks these reject, and callers hide fiat. */
function mainnetOnly() { if (currentNet() !== 'mainnet') throw new ApiError('Prices are not shown on test networks (test coins have no value).'); }
export const getPrices = async () => { mainnetOnly(); return get<Prices>('/v1/prices'); };
export async function getHistoricalPrice(unix: number): Promise<{ USD: number; EUR: number; time: number } | null> {
  mainnetOnly();
  const r = await get<{ prices: { time: number; USD: number; EUR: number }[] }>(`/v1/historical-price?currency=EUR&timestamp=${unix}`);
  return r.prices?.[0] ?? null;
}
export const getTxHex = (txid: string) => get<string>(`/tx/${txid}/hex`, true);
export const getTipHeight = () => get<string>('/blocks/tip/height', true).then(Number);

export const isTxid = (s: string) => /^[0-9a-fA-F]{64}$/.test(s.trim());
