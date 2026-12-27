/** Receiver-side CPFP: package math, child size estimate, safety checks and unsigned PSBT. */
import { Transaction, OutScript, Address, NETWORK, TEST_NETWORK } from '@scure/btc-signer';
import { hex, base64 } from '@scure/base';
import type { Ancestor } from './package';

export type InputKind = 'p2wpkh' | 'p2tr' | 'p2sh-p2wpkh' | 'p2pkh';
export type OutKind = 'p2wpkh' | 'p2tr' | 'p2sh' | 'p2pkh' | 'p2wsh';

// Typical vbytes (ECDSA sig ≈72 B worst-ish; Taproot key-path 64-B Schnorr sig).
export const INPUT_VB: Record<InputKind, number> = { p2wpkh: 68, p2tr: 57.5, 'p2sh-p2wpkh': 91, p2pkh: 148 };
export const OUTPUT_VB: Record<OutKind, number> = { p2wpkh: 31, p2tr: 43, p2sh: 32, p2pkh: 34, p2wsh: 43 };
/** Bitcoin Core default dust thresholds at 3 sat/vB dust relay fee. */
export const DUST: Record<OutKind, number> = { p2pkh: 546, p2sh: 540, p2wpkh: 294, p2wsh: 330, p2tr: 330 };

/** mempool.space scriptpubkey_type → input kind we can size. P2SH needs the user to confirm it's wrapped SegWit. */
export function inputKindFromType(t: string, p2shIsWrappedSegwit = false): InputKind | null {
  if (t === 'v0_p2wpkh') return 'p2wpkh';
  if (t === 'v1_p2tr') return 'p2tr';
  if (t === 'p2pkh') return 'p2pkh';
  if (t === 'p2sh' && p2shIsWrappedSegwit) return 'p2sh-p2wpkh';
  return null; // p2wsh, bare/unknown multisig, p2pk, unconfirmed p2sh type …
}
export function outKindFromAddressType(t: string): OutKind | null {
  return ({ P2PKH: 'p2pkh', P2SH: 'p2sh', P2WPKH: 'p2wpkh', P2WSH: 'p2wsh', P2TR: 'p2tr' } as Record<string, OutKind>)[t] ?? null;
}

/** 1-input → 1-output child vsize (rounded up). */
export function childVsize(input: InputKind, output: OutKind): number {
  const segwit = input !== 'p2pkh';
  return Math.ceil(10 + (segwit ? 0.5 : 0) + INPUT_VB[input] + OUTPUT_VB[output]);
}

export { cpfpPackage, type Ancestor, type PackageInput, type PackageResult } from './package';

export type Safety = { ok: true; sendValue: number; feeShare: number; warn: string | null } | { ok: false; error: string };
export function checkSafety(value: number, childFee: number, out: OutKind): Safety {
  const sendValue = value - childFee;
  if (sendValue < 0) return { ok: false, error: `The fee needed (${childFee.toLocaleString()} sats) is larger than the output itself (${value.toLocaleString()} sats). CPFP from this output cannot work at this target — pick a slower target, or wait.` };
  if (sendValue < DUST[out]) return { ok: false, error: `After the fee, only ${sendValue.toLocaleString()} sats would remain, below the ${DUST[out]}-sat dust limit for this destination type. Nodes would refuse to relay it. Pick a slower target, or wait.` };
  const feeShare = childFee / value;
  const warn = feeShare > 0.5
    ? `Warning: the fee would be ${(feeShare * 100).toFixed(0)}% of this output. You would lose more than half of it to fees. Waiting is probably better.`
    : feeShare > 0.2 ? `Heads up: the fee is ${(feeShare * 100).toFixed(0)}% of this output — expensive. Consider a slower target or waiting.` : null;
  return { ok: true, sendValue, feeShare, warn };
}

/** nVersion of a TRUC transaction (BIP-431, "topologically restricted until confirmation"). */
export const TRUC_VERSION = 3;
/** An unconfirmed TRUC transaction may only be spent by another TRUC transaction, and vice versa (BIP-431 rule 2). */
export const childVersion = (parentVersion?: number) => (parentVersion === TRUC_VERSION ? TRUC_VERSION : 2);
/** Why nodes would reject any child of this TRUC transaction, or null if a child is allowed. */
export function trucObstacle(parentVersion: number, unconfirmedAncestors: number): string | null {
  if (parentVersion !== TRUC_VERSION || unconfirmedAncestors === 0) return null;
  return 'This is a “version 3” (TRUC) transaction, and it already depends on another unconfirmed one. Nodes allow only one parent and one child in such a chain, so they would reject any further child. The sender’s wallet has to raise the fee.';
}

export interface ChildPsbtInput {
  parentTxid: string; vout: number; value: number; scriptHex: string; kind: InputKind;
  parentHex?: string; destination: string; sendValue: number; mainnet: boolean; locktime?: number;
  /** nVersion of the stuck transaction; decides the version of the child (see childVersion). */
  parentVersion?: number;
}
export function buildChildPsbt(c: ChildPsbtInput): { base64: string; bytes: Uint8Array } {
  const net = c.mainnet ? NETWORK : TEST_NETWORK;
  const tx = new Transaction({ version: childVersion(c.parentVersion), lockTime: c.locktime ?? 0, allowUnknownOutputs: false });
  const input: Parameters<Transaction['addInput']>[0] = {
    txid: c.parentTxid, index: c.vout, sequence: 0xfffffffd,
    witnessUtxo: { script: hex.decode(c.scriptHex), amount: BigInt(c.value) },
  };
  if (c.kind === 'p2pkh') {
    if (!c.parentHex) throw new Error('Legacy (P2PKH) inputs need the full parent transaction.');
    input.nonWitnessUtxo = hex.decode(c.parentHex);
    delete (input as { witnessUtxo?: unknown }).witnessUtxo;
  }
  tx.addInput(input);
  tx.addOutput({ script: OutScript.encode(Address(net).decode(c.destination)), amount: BigInt(c.sendValue) });
  const bytes = tx.toPSBT();
  return { base64: base64.encode(bytes), bytes };
}

export type AncestorLoad = { ok: true; ancestors: Ancestor[] } | { ok: false };
/**
 * Validate a mempool.space /api/v1/cpfp/:txid response. A missing, failed or malformed
 * response is NOT treated as "no ancestors" — the caller must refuse to build, since
 * ignoring unconfirmed ancestors would under-pay the package.
 */
export function parseAncestors(resp: unknown): AncestorLoad {
  if (!resp || typeof resp !== 'object') return { ok: false };
  const a = (resp as { ancestors?: unknown }).ancestors;
  if (!Array.isArray(a)) return { ok: false };
  const out: Ancestor[] = [];
  for (const x of a) {
    const fee = (x as { fee?: unknown })?.fee, weight = (x as { weight?: unknown })?.weight;
    if (typeof fee !== 'number' || typeof weight !== 'number' || !isFinite(fee) || !isFinite(weight) || fee < 0 || weight <= 0) return { ok: false };
    out.push({ fee, vsize: Math.ceil(weight / 4) });
  }
  return { ok: true, ancestors: out };
}

/** Fetch + validate ancestors; any network error or bad shape yields { ok: false }. */
export async function loadAncestors(fetcher: () => Promise<unknown>): Promise<AncestorLoad> {
  try { return parseAncestors(await fetcher()); } catch { return { ok: false }; }
}
