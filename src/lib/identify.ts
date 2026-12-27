/**
 * "Paste anything": says what a pasted text is and which tools on this site can do something with it.
 * Pure and local. Nothing is looked up; that only happens once the visitor picks a tool.
 */
import { decodeAddress, networkWarning, TYPE_LABEL } from './address';
import { describeForeign, type ForeignKind } from './foreign';
import type { LinkValues } from './link';
import type { Net } from './network';
import { TOOLS } from './tools';

export interface Action {
  /** Tool page to open, and what to fill in there. */
  slug: string; values: LinkValues;
  /** Network to open it on; undefined keeps the one in use. */
  net?: Net;
  label: string; detail: string;
}
export interface Found {
  tone: 'ok' | 'warn' | 'bad';
  title: string;
  text?: string;
  /** Best match first. Empty when no tool here can help; `text` then says what to do. */
  actions: Action[];
}

const STATUS = 'stuck-bitcoin-transaction';
const EXPLAIN = 'bitcoin-transaction-explainer';
const CHECK = 'bitcoin-address-checker';
const QR = 'bitcoin-qr-code-generator';
const QUANTUM = 'bitcoin-quantum-exposure-checker';
const REQUEST = 'bitcoin-payment-request-decoder';
const DECODE = 'bitcoin-psbt-decoder';

function action(slug: string, label: string, q: string, net?: Net): Action {
  const tool = TOOLS.find((t) => t.slug === slug)!;
  return { slug, values: { q }, net, label, detail: `${tool.name} · ${tool.local ? 'stays in your browser' : 'asks mempool.space'}` };
}

const transaction = (txid: string, net?: Net): Found => ({
  tone: 'ok', title: 'Transaction ID',
  actions: [action(EXPLAIN, 'Explain what it did', txid, net), action(STATUS, 'Has it confirmed, or is it stuck?', txid, net)],
});

function address(raw: string, net?: Net): Found {
  const a = decodeAddress(raw);
  if (!a.valid) return { tone: 'bad', title: a.error.replace(/\.$/, ''), text: a.hint, actions: [] };
  const type = TYPE_LABEL[a.type].split(' — ')[0];
  const check = action(CHECK, 'Check its type and format', a.address);
  const qr = action(QR, 'Make a QR code to get paid', a.address);
  if (a.network === 'mainnet') {
    if (a.type === 'P2A' || a.type === 'future-segwit') return { tone: 'warn', title: `Bitcoin address, ${type}`, text: a.warnings[0], actions: [check] };
    return {
      tone: 'ok', title: `Bitcoin address, ${type}`,
      actions: [check, action(STATUS, 'See payments to it', a.address, 'mainnet'), qr, action(QUANTUM, 'Has its public key been revealed?', a.address, 'mainnet')],
    };
  }
  const nets: [Net, string][] = net && net !== 'mainnet' ? [[net, net === 'signet' ? 'Signet' : 'Testnet4']] : [['signet', 'Signet'], ['testnet4', 'Testnet4']];
  return {
    tone: 'warn', title: `Test-network address, ${type}`, text: networkWarning(a) ?? undefined,
    actions: a.network === 'regtest' ? [check] : [check, ...nets.map(([n, name]) => action(STATUS, `See payments to it on ${name}`, a.address, n))],
  };
}

/** Which of the things we name but cannot open as an address does a tool here read? */
const READERS: Partial<Record<ForeignKind, (raw: string) => Action[]>> = {
  'lightning-invoice': (raw) => [action(REQUEST, 'Read it: how much, what for, until when', raw)],
  psbt: (raw) => [action(DECODE, 'See what you are about to sign', raw)],
  'raw-tx': (raw) => [action(DECODE, 'Read it: who gets paid, how much', raw)],
  pubkey: (raw) => [action(QUANTUM, 'What does a visible public key mean?', raw)],
};

export function identify(raw: string): Found | null {
  const t = raw.trim();
  if (t.length < 14) return null; // shorter than any address; still typing, or searching for a tool

  // A link to a block explorer: use the transaction or address in it.
  const link = /^https?:\/\/\S+?\/(tx|address)\/([a-z0-9]+)/i.exec(t);
  if (link) {
    const net = (/\/(signet|testnet4)\//.exec(t)?.[1] ?? 'mainnet') as Net;
    return link[1].toLowerCase() === 'tx' ? (/^[0-9a-f]{64}$/i.test(link[2]) ? transaction(link[2].toLowerCase(), net) : null) : address(link[2], net);
  }

  if (/^bitcoin:/i.test(t)) {
    return { tone: 'ok', title: 'Bitcoin payment link', actions: [action(REQUEST, 'Read it: who gets paid, how much', t)] };
  }
  const f = describeForeign(t);
  if (f) {
    if (f.kind === 'txid') return transaction(t.toLowerCase());
    const actions = READERS[f.kind]?.(t) ?? [];
    const secret = f.kind === 'seed' || f.kind === 'private-key';
    return { tone: actions.length ? 'ok' : secret ? 'bad' : 'warn', title: actions.length ? f.title.replace(/, not an? .*$/, '') : f.title, text: actions.length ? undefined : f.hint, actions };
  }
  // A valid address, or something so close to one that naming the mistake helps more than "not found".
  if (decodeAddress(t).valid || /^((bc|tb|bcrt)1\S{20,}|[13mn2][1-9A-Za-z]{24,40})$/i.test(t)) return address(t);
  return null;
}
