/** The serialized form of a transaction, for code that needs more than btc-signer's Transaction offers. */
import { RawTx } from '@scure/btc-signer';
import { hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';

type Bytes = Uint8Array;
// What btc-signer's coders return. Its own types come out as `any` here, so the fields we read are written down.
/** `txid` is in the order people see it, not in the reversed order it is stored in. */
export interface RawInput { txid: Bytes; index: number; finalScriptSig?: Bytes; sequence: number }
export interface RawOutput { amount: bigint; script: Bytes }
export interface Raw { version: number; segwitFlag?: boolean; inputs: RawInput[]; outputs: RawOutput[]; witnesses?: Bytes[][]; lockTime: number }

export const NOTHING = new Uint8Array(0);

/** Throws if the bytes are not exactly one transaction. */
export const parseTx = (bytes: Bytes) => RawTx.decode(bytes) as unknown as Raw;

/** The transaction without its witness data, which is what a txid and an old-style signature are computed over. */
export function stripped(tx: Raw): Bytes {
  const inputs = tx.inputs.map((i) => ({ ...i, finalScriptSig: i.finalScriptSig ?? NOTHING }));
  return RawTx.encode({ version: tx.version, segwitFlag: false, inputs, outputs: tx.outputs, witnesses: undefined, lockTime: tx.lockTime } as never);
}
export const txidOf = (tx: Raw): string => hex.encode(sha256(sha256(stripped(tx))).reverse());

/** Data pushes in a script, enough to find signatures, keys and scripts. An empty push (OP_0) counts as one. */
export function pushes(s: Bytes): Bytes[] {
  const out: Bytes[] = [];
  for (let i = 0; i < s.length;) {
    const op = s[i++];
    let len = op;
    if (op === 0x4c) len = s[i++];
    else if (op === 0x4d) { len = s[i] | (s[i + 1] << 8); i += 2; }
    else if (op > 75) continue;
    out.push(s.subarray(i, i + len)); i += len;
  }
  return out;
}
