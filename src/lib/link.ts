/**
 * Links between tools carry what you looked up (a txid, an address, an invoice). Those values go after
 * the "#": browsers keep that part to themselves, while anything after "?" is sent to the web host.
 */
import { currentNet, withNet, type Net } from './network';

const PRIVATE = ['q', 'cpfp', 'addr', 'msg', 'sig'] as const;
export type LinkKey = (typeof PRIVATE)[number];
export type LinkValues = Partial<Record<LinkKey, string>>;

const toHash = (v: LinkValues) => '#' + Object.entries(v).map(([k, x]) => `${k}=${encodeURIComponent(x)}`).join('&');

/** Link to another tool page, keeping the selected network. `path` is relative, e.g. "../stuck-bitcoin-transaction/". */
export const linkTo = (path: string, values: LinkValues, net: Net = currentNet()) => withNet(path, net) + toHash(values);

/** Values in the current link. Plain anchors ("#cpfp") are not values. Links made before 2027 used "?q=". */
export function linkValues(url: string): LinkValues {
  const u = new URL(url);
  const hash = new URLSearchParams(u.hash.slice(1));
  const out: LinkValues = {};
  for (const k of PRIVATE) { const v = hash.get(k) || u.searchParams.get(k); if (v) out[k] = v; }
  return out;
}

/** The same address with old-style "?q=" values moved behind the "#", or null if there is nothing to move. */
export function hideValues(url: string): string | null {
  const u = new URL(url);
  if (!PRIVATE.some((k) => u.searchParams.has(k))) return null;
  const values = linkValues(url);
  PRIVATE.forEach((k) => u.searchParams.delete(k));
  if (Object.keys(values).length) u.hash = toHash(values);
  return u.toString();
}
