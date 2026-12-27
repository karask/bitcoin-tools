/**
 * BIP-322 message verification (verify only), https://github.com/bitcoin/bips/blob/master/bip-0322.mediawiki
 *
 * The signer signs a transaction that can never be sent: `to_sign` spends `to_spend`, whose only input commits to
 * the message and whose only output is locked by the address. Two encodings are read here:
 *   simple ("smp", or no prefix)  only the witness stack; everything else has default values
 *   full   ("ful")                the whole signed to_sign transaction
 * Covered: single keys (all address types) and plain SegWit multisig. We do not run arbitrary scripts, so anything
 * else is "unsupported", never "valid" and never "invalid". Proofs of funds ("pof") need the state of the chain.
 */
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { Transaction } from '@scure/btc-signer';
import { base64, hex } from '@scure/base';
import { NOTHING, parseTx, pushes, stripped, txidOf, type Raw } from './raw-tx';
import { equal, hash160, keyFits, multisig, scriptType, witnessProgram } from './script';

type Bytes = Uint8Array;
export type Bip322Format = 'simple' | 'full' | 'proof of funds';
export type Bip322Result =
  | { outcome: 'valid'; format: Bip322Format; multisig?: { m: number; n: number }; notes: string[] }
  | { outcome: 'invalid' | 'unsupported'; format: Bip322Format; why: string; otherKey?: Bytes };

const OP_RETURN = Uint8Array.of(0x6a);
const SIGHASH_ALL = 1;

/** The transaction that commits to the message and is locked by the address's script. */
export function toSpend(message: string, script: Bytes): Raw {
  const digest = schnorr.utils.taggedHash('BIP0322-signed-message', new TextEncoder().encode(message));
  return {
    version: 0, lockTime: 0,
    inputs: [{ txid: new Uint8Array(32), index: 0xffffffff, finalScriptSig: Uint8Array.of(0, 32, ...digest), sequence: 0 }],
    outputs: [{ amount: 0n, script }],
  };
}
export function toSign(message: string, script: Bytes): Raw {
  return {
    version: 0, lockTime: 0,
    inputs: [{ txid: hex.decode(txidOf(toSpend(message, script))), index: 0, sequence: 0 }],
    outputs: [{ amount: 0n, script: OP_RETURN }],
  };
}

/** Witness stack as in a transaction: count, then length and bytes of each item. Null if it does not add up exactly. */
function parseStack(b: Bytes): Bytes[] | null {
  let at = 0;
  const size = () => {
    const first = b[at++];
    if (first < 0xfd) return first;
    if (first !== 0xfd) return NaN;
    at += 2;
    return b[at - 2] | (b[at - 1] << 8);
  };
  const items: Bytes[] = [];
  for (let n = size(); n > 0; n--) {
    const len = size();
    if (!(at + len <= b.length)) return null;
    items.push(b.subarray(at, at + len)); at += len;
  }
  return items.length && at === b.length ? items : null;
}

const verified = (check: () => boolean) => { try { return check(); } catch { return false; } };
/** DER signature followed by its type, which has to be ALL: anything else would leave part of to_sign unsigned. */
const ecdsa = (sig: Bytes, digest: Bytes, pub: Bytes) => sig[sig.length - 1] === SIGHASH_ALL
  && verified(() => secp256k1.verify(sig.subarray(0, -1), digest, pub, { prehash: false, format: 'der', lowS: true }));

const WRONG = 'The signature does not belong to this address and this exact text. Either another key signed it, or the text or the signature was changed.';

export function verifyBip322(message: string, script: Bytes, signature: string): Bip322Result {
  const text = signature.replace(/\s+/g, '');
  const prefix = /^(smp|ful|pof)/.exec(text)?.[1];
  let format: Bip322Format = prefix === 'ful' ? 'full' : prefix === 'pof' ? 'proof of funds' : 'simple';
  const no = (why: string, otherKey?: Bytes): Bip322Result => ({ outcome: 'invalid', format, why, otherKey });
  const cannot = (why: string): Bip322Result => ({ outcome: 'unsupported', format, why });
  if (format === 'proof of funds') return cannot('This is a BIP-322 proof of funds. Checking it means looking up whether the coins it names are still unspent, which this page does not do.');

  let bytes: Bytes;
  try { bytes = base64.decode(prefix ? text.slice(3) : text); }
  catch { return cannot('The signature is not valid base64. Copy it again, in full, from the wallet that produced it.'); }

  // ---- the transaction that was signed
  const expected = toSign(message, script);
  let tx = expected;
  let witness = format === 'simple' ? parseStack(bytes) : null;
  let scriptSig: Bytes = NOTHING;
  if (!witness) {
    if (prefix === 'smp') return cannot('The signature is incomplete or damaged. Copy it again in full.');
    try { tx = parseTx(bytes); }
    catch { return cannot('This is neither a BIP-137 nor a BIP-322 signature. It may be incomplete: copy it again in full.'); }
    format = 'full';
    const [first, ...more] = tx.inputs;
    const out = tx.outputs[0];
    if (!first || !equal(first.txid, expected.inputs[0].txid) || first.index !== 0) return no(WRONG);
    if (tx.outputs.length !== 1 || out.amount !== 0n || !equal(out.script, OP_RETURN)) return no('The signed data does not have the form that BIP-322 requires.');
    if (tx.version !== 0 && tx.version !== 2) return cannot('The signature uses a version of the format that this page does not know.');
    if (more.length) return cannot('This signature also covers other coins (a proof of funds). Checking it means looking those up, which this page does not do.');
    witness = tx.witnesses?.[0] ?? [];
    scriptSig = first.finalScriptSig ?? NOTHING;
  }
  const input = tx.inputs[0];
  const notes: string[] = [];
  if (tx.lockTime || input.sequence) notes.push(`The signer tied it to a time lock (locktime ${tx.lockTime}, sequence ${input.sequence}), so it only counts once that has passed.`);
  const yes = (ms?: { m: number; n: number }): Bip322Result => ({ outcome: 'valid', format, multisig: ms, notes });

  const segwit = () => {
    const t = new Transaction({ version: tx.version, lockTime: tx.lockTime, allowUnknownOutputs: true });
    t.addInput({ txid: input.txid, index: 0, sequence: input.sequence });
    t.addOutput({ script: OP_RETURN, amount: 0n });
    return t;
  };

  // ---- the signature, by kind of address
  const type = scriptType(script);
  if (type === 'p2pkh') {
    if (format === 'simple') return cannot('For an address that starts with 1, BIP-322 needs the full format, and this is the short one. Ask for an ordinary “sign message” signature (BIP-137) instead.');
    const [sig, pub, extra] = pushes(scriptSig);
    if (!pub || extra || witness.length) return no(WRONG);
    if (!keyFits(script, pub)) return no(WRONG, pub);
    const body = stripped({ ...tx, inputs: [{ ...input, finalScriptSig: script }] });
    return ecdsa(sig, sha256(sha256(Uint8Array.of(...body, SIGHASH_ALL, 0, 0, 0))), pub) ? yes() : no(WRONG);
  }

  if (type === 'v1_p2tr') {
    if (scriptSig.length) return no(WRONG);
    if (witness.length !== 1) return cannot('This signature uses one of the scripts hidden in the Taproot address instead of its main key. This page does not run scripts, so it cannot tell whether it is valid.');
    const [sig] = witness;
    const hashType = sig.length === 65 ? sig[64] : 0;
    if ((sig.length !== 64 && sig.length !== 65) || (sig.length === 65 && hashType !== SIGHASH_ALL)) return no(WRONG);
    const digest = segwit().preimageWitnessV1(0, [script], hashType, [0n]);
    return verified(() => schnorr.verify(sig.subarray(0, 64), digest, script.subarray(2))) ? yes() : no(WRONG);
  }

  // Everything else is SegWit version 0, directly or wrapped in a 3… address.
  let program = script;
  if (type === 'p2sh') {
    const [redeem, extra] = pushes(scriptSig);
    if (redeem) {
      if (!equal(script.subarray(2, 22), hash160(redeem))) return no(WRONG);
      if (extra || !witnessProgram(redeem)) return cannot('Behind this address is an old-style script, not wrapped SegWit. This page does not run scripts, so it cannot tell whether the signature is valid.');
      program = redeem;
    } else if (witness.length === 2 && keyFits(script, witness[1])) {
      program = Uint8Array.of(0, 20, ...hash160(witness[1]));
      notes.push('For an address that starts with 3 the format asks for one more part (the redeem script), which this signature leaves out. The key is right, but stricter software may refuse it.');
    } else return no(WRONG, witness.length === 2 && witness[1].length === 33 ? witness[1] : undefined);
  } else if (scriptSig.length) return no(WRONG);

  if (scriptType(program) === 'v0_p2wpkh') {
    const [sig, pub] = witness;
    if (witness.length !== 2) return no(WRONG);
    if (!keyFits(program, pub)) return no(WRONG, pub.length === 33 ? pub : undefined);
    const code = Uint8Array.of(0x76, 0xa9, 20, ...program.subarray(2), 0x88, 0xac);
    return ecdsa(sig, segwit().preimageWitnessV0(0, code, SIGHASH_ALL, 0n), pub) ? yes() : no(WRONG);
  }
  if (scriptType(program) === 'v0_p2wsh') {
    const inner = witness[witness.length - 1];
    if (!inner || !equal(program.subarray(2), sha256(inner))) return no(WRONG);
    const ms = multisig(inner);
    if (!ms) return cannot('Behind this address is a script other than a plain multisig. This page does not run scripts, so it cannot tell whether the signature is valid.');
    const sigs = witness.slice(1, -1);
    if (witness[0].length || sigs.length !== ms.m) return no(WRONG);
    const digest = segwit().preimageWitnessV0(0, inner, SIGHASH_ALL, 0n);
    // Signatures come in the same order as the keys; each one has to match a later key than the one before it.
    let k = 0;
    for (const sig of sigs) {
      while (k < ms.keys.length && !ecdsa(sig, digest, ms.keys[k])) k++;
      if (k++ >= ms.keys.length) return no(WRONG);
    }
    return yes({ m: ms.m, n: ms.keys.length });
  }
  return cannot('This page does not know how to check a signature for this kind of address.');
}
