import { hex } from '@scure/base';
import type { AddressInfo, AddressType } from './address';
import { pushes } from './raw-tx';
import { keyScripts, multisig, scriptAddress, witnessProgram } from './script';
import type { Tx } from './tx';
import { EARLY_P2PK_HASH160, EARLY_P2PK_MAX_BLOCK } from './p2pk-early';

/** True if this hash160 (hex) is a public key known to be paid via an early P2PK output. */
export const knownEarlyP2pk = (hash160Hex?: string) => !!hash160Hex && EARLY_P2PK_HASH160.has(hash160Hex.toLowerCase());

export interface ChainStats { funded_txo_count: number; funded_txo_sum: number; spent_txo_count: number; spent_txo_sum: number; tx_count: number; }
export interface AddressStats { chain_stats: ChainStats; mempool_stats: ChainStats; }

export type Exposure = 'exposed' | 'not-exposed' | 'depends' | 'not-applicable' | 'unknown';
export interface QuantumResult {
  exposure: Exposure;
  reason: string;
  balance: number; // confirmed + mempool, sats
  everSpent: boolean;
  reusedWithBalance: boolean;
}

export function balanceOf(s: AddressStats): number {
  return s.chain_stats.funded_txo_sum - s.chain_stats.spent_txo_sum + s.mempool_stats.funded_txo_sum - s.mempool_stats.spent_txo_sum;
}

/**
 * Other addresses made from the same public key. The key itself is unknown, but an address that shows its hash is
 * enough to compute them. If any of them was spent from, the key is public for all of them.
 */
export function sameKeyAddresses(a: Pick<AddressInfo, 'type' | 'network' | 'program'>): string[] {
  if ((a.type !== 'P2PKH' && a.type !== 'P2WPKH') || !a.program) return [];
  const s = keyScripts(a.program);
  return [a.type === 'P2PKH' ? s.segwit : s.legacy, s.wrapped].map((x) => scriptAddress(x, a.network === 'mainnet')!);
}

/** What a spend from a script address (3…, long bc1q…) put on the blockchain. */
export interface Revealed { kind: 'single-key' | 'multisig' | 'keys' | 'no-keys'; m?: number; keys: number; txid: string }
const isKey = (b: Uint8Array) => (b.length === 33 && (b[0] === 2 || b[0] === 3)) || (b.length === 65 && b[0] === 4);

/** Looks for a spend from `address` in its transactions and reads the script it had to show. Null if there is none. */
export function revealedScript(txs: Pick<Tx, 'txid' | 'vin'>[], address: string): Revealed | null {
  for (const tx of txs) {
    const vin = tx.vin.find((v) => v.prevout?.scriptpubkey_address === address);
    if (!vin) continue;
    const witness = (vin.witness ?? []).map((w) => hex.decode(w));
    const sig = pushes(hex.decode(vin.scriptsig ?? ''));
    const redeem = sig[sig.length - 1];
    const wrapped = redeem ? witnessProgram(redeem) : null;
    if (wrapped?.program.length === 20) return { kind: 'single-key', keys: 1, txid: tx.txid };
    const stack = witness.length ? witness : sig;
    const script = stack[stack.length - 1];
    if (!script) continue;
    const ms = multisig(script);
    if (ms) return { kind: 'multisig', m: ms.m, keys: ms.keys.length, txid: tx.txid };
    // Any other script: a key can be written in it, or be handed over next to it when the script holds only its hash.
    const keys = new Set([...pushes(script), ...stack.slice(0, -1)].filter(isKey).map((k) => hex.encode(k))).size;
    return { kind: keys ? 'keys' : 'no-keys', keys, txid: tx.txid };
  }
  return null;
}

/** Things learned by looking further than the address's own totals. */
export interface Findings { revealed?: Revealed | null; sameKey?: { address: string; spent: boolean }[] }

/** Classify public-key exposure. `stats` may be omitted for types that do not need on-chain data. */
export function classifyExposure(type: AddressType | 'P2PK', stats?: AddressStats, hash160Hex?: string, found: Findings = {}): QuantumResult {
  const balance = stats ? balanceOf(stats) : 0;
  const everSpent = stats ? stats.chain_stats.spent_txo_count + stats.mempool_stats.spent_txo_count > 0 : false;
  const reusedWithBalance = everSpent && balance > 0;
  const twin = found.sameKey?.find((s) => s.spent);
  const r = (exposure: Exposure, reason: string): QuantumResult => ({ exposure, reason, balance, everSpent, reusedWithBalance });
  switch (type) {
    case 'P2PK':
      return r('exposed', 'Pay-to-public-key outputs put the full public key directly on the blockchain, so it is always visible.');
    case 'P2TR':
      return r('exposed', 'Taproot addresses contain a (tweaked) public key directly in the address, so the key is visible to anyone who sees the address — even before it is spent from.');
    case 'P2PKH':
    case 'P2WPKH':
      if (knownEarlyP2pk(hash160Hex))
        return r('exposed', `The public key behind this address is already on the blockchain: the same key received coins in an early pay-to-public-key (P2PK) output (blocks 0–${EARLY_P2PK_MAX_BLOCK}), which shows the full key. That is true even though this address itself may never have been spent from.`);
      if (!stats) return r('unknown', 'On-chain history is needed to tell whether the public key has been revealed.');
      if (everSpent) return r('exposed', 'This address has been spent from at least once. Spending reveals the public key on the blockchain, so it is now public.');
      if (twin) return r('exposed', `This address itself has never been spent from, but the same public key also controls ${twin.address}, and that address has been. The spend put the key on the blockchain, so it is public for both.`);
      return r('not-exposed', 'This address only shows a hash of the public key, and it has never been spent from, so its own history has not revealed the public key. That is not a guarantee: the same key could have been revealed elsewhere (see the note below).');
    case 'P2SH':
    case 'P2WSH':
      if (!stats) return r('unknown', 'On-chain history is needed to tell whether the script has been revealed.');
      if (everSpent && found.revealed) {
        const { kind, m, keys } = found.revealed;
        if (kind === 'single-key') return r('exposed', 'This is a wrapped SegWit address with a single key. It has been spent from, and that put its public key on the blockchain.');
        if (kind === 'multisig') return r('exposed', `This is a ${m}-of-${keys} multisig address. It has been spent from, and that put ${keys === 1 ? 'its public key' : `all ${keys} public keys`} on the blockchain. ${m === 1 ? 'Breaking any one of them would be enough to take the coins.' : `An attacker would have to break ${m} of them to take the coins.`}`);
        if (kind === 'keys') return r('exposed', `This address is locked by a script. It has been spent from, and that put the script on the blockchain together with ${keys === 1 ? 'one public key' : `${keys} public keys`}. What someone could do with ${keys === 1 ? 'it' : 'them'} depends on the script.`);
        return r('not-applicable', 'This address is locked by a script that was revealed when it was spent from, and there is no public key in it.');
      }
      return everSpent
        ? r('depends', 'This address has been spent from, so its script was revealed. Whether public keys were exposed depends on that script: for wrapped SegWit (P2SH-P2WPKH) and most multisig setups, the public keys are now visible.')
        : r('not-exposed', 'This address only shows a hash of its script, and it has never been spent from, so its own history has not revealed the script or its keys. That is not a guarantee: the same keys could have been revealed elsewhere (see the note below).');
    case 'P2A':
      return r('not-applicable', 'Pay-to-Anchor outputs contain no public key at all; they are anyone-can-spend anchors used for fee bumping.');
    default:
      return r('unknown', 'This address uses a SegWit version whose rules are not defined yet, so exposure cannot be determined. Addresses that start with bc1z are the ones the BIP-360 proposal would use. Until Bitcoin adopts rules for them, anyone could take coins sent there.');
  }
}

/** The three user-facing result states. */
export type QuantumState = 'exposed' | 'not-exposed' | 'cant-tell';

/**
 * Fold the detailed classification into the three result states shown on the page.
 * - exposed: key on-chain (spent, early P2PK, Taproot) — and spent script addresses,
 *   whose keys are visible for wrapped SegWit and typical multisig.
 * - not-exposed: never spent; the address's own history has not revealed the key.
 * - cant-tell: no key to judge (P2A), undefined SegWit version, or missing data.
 */
export function quantumState(exposure: Exposure): QuantumState {
  switch (exposure) {
    case 'exposed':
    case 'depends':
      return 'exposed';
    case 'not-exposed':
      return 'not-exposed';
    default:
      return 'cant-tell';
  }
}
