/**
 * Reads a PSBT (v0 or v2) or a raw transaction and works out what it would do: who gets how much, what the
 * fee is, who still has to sign, and what looks wrong. Everything here is local. A raw transaction does not
 * contain the amounts it spends, so those can be added later with withPrevouts().
 *
 * A PSBT is written by whoever sent it. What it says about itself (amounts, "this output is yours") is a claim:
 * the texts here say so, and the wallet or hardware device that signs has the last word.
 */
import { RawTx } from '@scure/btc-signer';
import { RawPSBTV0, RawPSBTV2 } from '@scure/btc-signer/psbt.js';
import { base64, hex } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { describeForeign } from './foreign';
import { fmtDate } from './format';
import { equal, hash160, keyFits, multisig, scriptAddress, scriptType, witnessProgram } from './script';
import { dustFor } from './sizes';
import { describeLocktime, guessChange, locktimeEnforced, type Prevout, type Tx, type Vin, type Vout } from './tx';

export interface Key { fingerprint: string; path: string; pub: Uint8Array }
export interface DecodedInput {
  txid: string; vout: number; sequence: number;
  /** Script and amount being spent; null if the file does not say. */
  spent: { script: Uint8Array; value: number } | null;
  /** How we know the amount: the full previous transaction, a bare statement in the PSBT, or mempool.space. */
  source: 'previous-tx' | 'claimed' | 'mempool.space' | null;
  signed: 'no' | 'partly' | 'yes';
  signatures: number; needed: number | null;
  /** Signature hash types found on signatures, or demanded by the PSBT. */
  sighashes: number[];
  keys: Key[];
  redeemScript?: Uint8Array; witnessScript?: Uint8Array;
  scriptSig: Uint8Array; witness: Uint8Array[];
}
export interface DecodedOutput {
  script: Uint8Array; value: number; keys: Key[];
  /** m-of-n, if the PSBT includes the script and it is a plain multisig. */
  multisig: { m: number; n: number } | null;
}
export interface Decoded {
  format: 'psbt' | 'transaction';
  psbtVersion: number | null;
  version: number; locktime: number;
  inputs: DecodedInput[]; outputs: DecodedOutput[];
  /** Null while it can still change, i.e. until every input is SegWit or signed. */
  txid: string | null;
  /** Problems that make the file contradict itself. */
  conflicts: string[];
}

// ---------------------------------------------------------------- reading

const NOTHING = new Uint8Array(0);
type Bytes = Uint8Array;
type Der = { fingerprint: number; path: number[] };

// What btc-signer's coders return. Its own types come out as `any` here, so the fields we read are written down.
interface RawInput { txid: Bytes; index: number; finalScriptSig?: Bytes; sequence: number }
interface RawOutput { amount: bigint; script: Bytes }
interface Raw { version: number; segwitFlag?: boolean; inputs: RawInput[]; outputs: RawOutput[]; witnesses?: Bytes[][]; lockTime: number }
interface KeyMap { bip32Derivation?: [Bytes, Der][]; tapBip32Derivation?: [Bytes, { hashes: Bytes[]; der: Der }][]; redeemScript?: Bytes; witnessScript?: Bytes }
interface InputMap extends KeyMap {
  nonWitnessUtxo?: Raw; witnessUtxo?: RawOutput; partialSig?: [Bytes, Bytes][]; sighashType?: number;
  finalScriptSig?: Bytes; finalScriptWitness?: Bytes[]; tapKeySig?: Bytes; tapScriptSig?: [unknown, Bytes][];
  txid?: Bytes; index?: number; sequence?: number; requiredTimeLocktime?: number; requiredHeightLocktime?: number;
}
interface OutputMap extends KeyMap { amount?: bigint; script?: Bytes }
interface RawPsbt { global: { unsignedTx?: Raw; txVersion?: number; fallbackLocktime?: number }; inputs: InputMap[]; outputs: OutputMap[] }

const HARD = 0x80000000;
export const formatPath = (path: number[]) => ['m', ...path.map((n) => (n >= HARD ? `${n - HARD}'` : String(n)))].join('/');
const key = (pub: Uint8Array, d: Der): Key => ({ pub, fingerprint: (d.fingerprint >>> 0).toString(16).padStart(8, '0'), path: formatPath(d.path) });

/** Transaction ID: double SHA-256 of the transaction without witness data, shown byte-reversed. */
function txidOf(tx: Raw): string {
  const inputs = tx.inputs.map((i) => ({ ...i, finalScriptSig: i.finalScriptSig ?? NOTHING }));
  const raw = RawTx.encode({ version: tx.version, segwitFlag: false, inputs, outputs: tx.outputs, witnesses: undefined, lockTime: tx.lockTime } as never);
  return hex.encode(sha256(sha256(raw)).reverse());
}

/** Last byte of anything shaped like a DER signature: 30 len … sighash. */
const ecdsaSighash = (x: Uint8Array) => (x.length >= 9 && x.length <= 73 && x[0] === 0x30 && x[1] === x.length - 3 ? x[x.length - 1] : null);

/** Data pushes in a scriptSig, enough to find signatures and scripts. */
function pushes(s: Uint8Array): Uint8Array[] {
  const out: Uint8Array[] = [];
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
/** Signatures in a finished input that spends a plain multisig, or null if it is something else. */
function multisigCount(scriptSig: Uint8Array, witness: Uint8Array[]): { have: number; needed: number } | null {
  const items = witness.length ? witness : pushes(scriptSig);
  const ms = items.length > 1 ? multisig(items[items.length - 1]) : null;
  return ms && { have: items.filter((x) => ecdsaSighash(x) !== null).length, needed: ms.m };
}
function finalSighashes(scriptSig: Uint8Array, witness: Uint8Array[], spent: Uint8Array | null): number[] {
  const taproot = spent ? scriptType(spent) === 'v1_p2tr' : witness.length === 1 && scriptSig.length === 0;
  if (taproot) return witness.length === 1 && witness[0].length === 65 ? [witness[0][64]] : [];
  return [...pushes(scriptSig), ...witness].map(ecdsaSighash).filter((x): x is number => x !== null);
}

function fromRaw(bytes: Uint8Array): Decoded {
  const tx = RawTx.decode(bytes) as unknown as Raw;
  const inputs = tx.inputs.map((x, i): DecodedInput => {
    const witness = tx.witnesses?.[i] ?? [];
    const scriptSig = x.finalScriptSig ?? NOTHING;
    const ms = multisigCount(scriptSig, witness);
    const done = ms ? ms.have >= ms.needed : scriptSig.length > 0 || witness.length > 0;
    return {
      txid: hex.encode(x.txid), vout: x.index, sequence: x.sequence, spent: null, source: null,
      signed: done ? 'yes' : ms?.have ? 'partly' : 'no', signatures: ms?.have ?? 0, needed: ms?.needed ?? null, sighashes: finalSighashes(scriptSig, witness, null), keys: [], scriptSig, witness,
    };
  });
  const outputs = tx.outputs.map((o) => ({ script: o.script, value: Number(o.amount), keys: [], multisig: null }));
  // An unsigned legacy input still changes the ID when its signature is added.
  return { format: 'transaction', psbtVersion: null, version: tx.version, locktime: tx.lockTime, inputs, outputs, txid: inputs.every((i) => i.signed === 'yes') ? txidOf(tx) : null, conflicts: [] };
}

/** BIP-370: which locktime a v2 PSBT ends up with. */
function v2Locktime(inputs: InputMap[], fallback = 0): number {
  const wanting = inputs.filter((i) => i.requiredTimeLocktime !== undefined || i.requiredHeightLocktime !== undefined);
  if (!wanting.length) return fallback;
  const heights = wanting.map((i) => i.requiredHeightLocktime);
  if (heights.every((h) => h !== undefined)) return Math.max(...(heights as number[]));
  return Math.max(...wanting.map((i) => i.requiredTimeLocktime ?? 0));
}

function readPsbt(bytes: Uint8Array) {
  try {
    const p = RawPSBTV0.decode(bytes) as unknown as RawPsbt;
    const t = p.global.unsignedTx!;
    return {
      psbtVersion: 0, version: t.version, locktime: t.lockTime, maps: p.inputs, outMaps: p.outputs,
      ins: t.inputs.map((i) => ({ txid: i.txid, index: i.index, sequence: i.sequence })),
      outs: t.outputs.map((o) => ({ amount: o.amount, script: o.script })),
    };
  } catch (v0) {
    try {
      const p = RawPSBTV2.decode(bytes) as unknown as RawPsbt;
      return {
        psbtVersion: 2, version: p.global.txVersion!, locktime: v2Locktime(p.inputs, p.global.fallbackLocktime), maps: p.inputs, outMaps: p.outputs,
        ins: p.inputs.map((i) => ({ txid: i.txid!, index: i.index!, sequence: i.sequence ?? 0xffffffff })),
        outs: p.outputs.map((o) => ({ amount: o.amount!, script: o.script! })),
      };
    } catch { throw v0; }
  }
}

/** Are the redeem and witness script in the file the ones this output commits to? True if there is nothing to compare. */
function scriptsFit(script: Uint8Array, m: KeyMap): boolean {
  if (m.redeemScript && scriptType(script) === 'p2sh' && !equal(script.subarray(2, 22), hash160(m.redeemScript))) return false;
  const w = witnessProgram(m.redeemScript ?? script);
  return !(m.witnessScript && w?.version === 0 && w.program.length === 32 && !equal(w.program, sha256(m.witnessScript)));
}

function fromPsbt(bytes: Uint8Array): Decoded {
  let p: ReturnType<typeof readPsbt>;
  try { p = readPsbt(bytes); }
  catch { throw new Error('This starts like a PSBT but cannot be read. It is probably cut off or damaged: copy it again in full, or export it as a file.'); }
  const conflicts: string[] = [];
  const keysOf = (m: KeyMap) => [...(m.bip32Derivation ?? []).map(([pub, d]) => key(pub, d)), ...(m.tapBip32Derivation ?? []).map(([pub, d]) => key(pub, d.der))];

  const inputs = p.ins.map((x, n): DecodedInput => {
    const m = p.maps[n] ?? {};
    const txid = hex.encode(x.txid);
    let spent: DecodedInput['spent'] = null;
    let source: DecodedInput['source'] = null;
    const prev = m.nonWitnessUtxo;
    if (prev) {
      const o = prev.outputs[x.index];
      if (txidOf(prev) !== txid || !o) conflicts.push(`Input #${n}: the previous transaction included in the file is not the one being spent.`);
      else { spent = { script: o.script, value: Number(o.amount) }; source = 'previous-tx'; }
    }
    if (m.witnessUtxo) {
      const w = { script: m.witnessUtxo.script, value: Number(m.witnessUtxo.amount) };
      if (spent && (w.value !== spent.value || !equal(w.script, spent.script))) conflicts.push(`Input #${n}: the file states two different amounts or addresses for the coin being spent.`);
      if (!spent) { spent = w; source = 'claimed'; }
    }
    if (spent && !scriptsFit(spent.script, m)) conflicts.push(`Input #${n}: the spending conditions in the file do not belong to the coin being spent.`);
    const scriptSig = m.finalScriptSig ?? NOTHING;
    const witness = m.finalScriptWitness ?? [];
    const final = scriptSig.length > 0 || witness.length > 0;
    const partial = m.partialSig ?? [];
    const tapSigs = (m.tapKeySig ? 1 : 0) + (m.tapScriptSig?.length ?? 0);
    const script = m.witnessScript ?? m.redeemScript;
    const type = spent && scriptType(spent.script);
    const wrapped = m.redeemScript && witnessProgram(m.redeemScript);
    const single = type === 'v0_p2wpkh' || type === 'p2pkh' || type === 'p2pk' || (wrapped && wrapped.version === 0 && wrapped.program.length === 20) || !!m.tapKeySig;
    const needed = (script && multisig(script)?.m) || (single ? 1 : null);
    const signatures = partial.length + tapSigs;
    const sighashes = [
      ...(m.sighashType !== undefined ? [m.sighashType] : []),
      ...partial.map(([, s]) => s[s.length - 1]),
      ...[m.tapKeySig, ...(m.tapScriptSig ?? []).map(([, s]) => s)].flatMap((s) => (s?.length === 65 ? [s[64]] : [])),
      ...finalSighashes(scriptSig, witness, spent?.script ?? null),
    ];
    return {
      txid, vout: x.index, sequence: x.sequence, spent, source,
      signed: final || (needed !== null && signatures >= needed) ? 'yes' : signatures ? 'partly' : 'no',
      signatures, needed, sighashes: [...new Set(sighashes)],
      keys: keysOf(m),
      redeemScript: m.redeemScript, witnessScript: m.witnessScript, scriptSig, witness,
    };
  });
  const outputs = p.outs.map((o, n): DecodedOutput => {
    const m = p.outMaps[n] ?? {};
    const keys = keysOf(m);
    const foreignKey = keys.length === 1 && !m.witnessScript && keyFits(o.script, keys[0].pub) === false;
    if (foreignKey || !scriptsFit(o.script, m)) {
      conflicts.push(`Output #${n} is labelled as belonging to a wallet key, but its address does not come from it.`);
    }
    const inner = m.witnessScript ?? m.redeemScript;
    const ms = inner ? multisig(inner) : null;
    return { script: o.script, value: Number(o.amount), keys, multisig: ms && { m: ms.m, n: ms.keys.length } };
  });

  // Signatures of native SegWit inputs live outside the part that is hashed, so the ID is already known.
  const fixed = inputs.every((i) => i.spent && witnessProgram(i.spent.script));
  const txid = fixed ? txidOf({ version: p.version, lockTime: p.locktime, inputs: p.ins, outputs: p.outs }) : null;
  return { format: 'psbt', psbtVersion: p.psbtVersion, version: p.version, locktime: p.locktime, inputs, outputs, txid, conflicts };
}

const PSBT_MAGIC = Uint8Array.of(0x70, 0x73, 0x62, 0x74, 0xff);
const isPsbt = (b: Uint8Array) => equal(b.subarray(0, 5), PSBT_MAGIC);

/** Reads pasted text or the bytes of a .psbt / .txn file. Throws an Error with a plain-English message. */
export function decodeTx(input: string | Uint8Array): Decoded {
  let bytes: Uint8Array;
  if (typeof input !== 'string') {
    if (!isPsbt(input)) return decodeTx(new TextDecoder().decode(input)); // a file that holds text
    bytes = input;
  } else {
    const t = input.trim();
    if (!t) throw new Error('Paste a PSBT or a raw transaction, or choose a file.');
    const foreign = describeForeign(t);
    if (foreign && foreign.kind !== 'psbt' && foreign.kind !== 'raw-tx') throw new Error(`${foreign.title.replace(/, not an? .*$/, '')}, not a PSBT or a raw transaction. ${foreign.hint}`);
    if (/^(ur:|B\$)/i.test(t)) throw new Error('This is one part of an animated QR code. Export the PSBT as a file or as text (base64) instead.');
    const s = t.replace(/\s+/g, '');
    if (/^([0-9a-f]{2})+$/i.test(s)) bytes = hex.decode(s.toLowerCase());
    else {
      try { bytes = base64.decode(s); }
      catch { throw new Error('This is not a PSBT or a raw transaction. A PSBT is a long text that starts with “cHNidP”; a raw transaction is a long row of the characters 0–9 and a–f. It may also be cut off: copy it again in full.'); }
    }
  }
  let d: Decoded;
  if (isPsbt(bytes)) d = fromPsbt(bytes);
  else {
    try { d = fromRaw(bytes); }
    catch { throw new Error('This cannot be read as a Bitcoin transaction. It is probably cut off or damaged: copy it again in full.'); }
  }
  if (!d.inputs.length || !d.outputs.length) throw new Error(`This ${d.format === 'psbt' ? 'PSBT' : 'transaction'} has no ${d.inputs.length ? 'outputs' : 'inputs'} yet. Whoever made it has not finished it.`);
  return d;
}

/** Adds the coins being spent, as reported by mempool.space. `lookup` gets "txid:vout". */
export function withPrevouts(d: Decoded, lookup: (outpoint: string) => { script: Uint8Array; value: number } | undefined): Decoded {
  const conflicts = [...d.conflicts];
  const inputs = d.inputs.map((i, n): DecodedInput => {
    const real = lookup(`${i.txid}:${i.vout}`);
    if (!real) return i;
    if (i.spent && (i.spent.value !== real.value || !equal(i.spent.script, real.script))) {
      conflicts.push(`Input #${n}: the file says this coin is worth ${i.spent.value.toLocaleString('en-US')} sats, but on the blockchain it is ${real.value.toLocaleString('en-US')} sats${equal(i.spent.script, real.script) ? '' : ' at a different address'}.`);
    }
    return { ...i, spent: real, source: 'mempool.space', sighashes: i.sighashes.length ? i.sighashes : finalSighashes(i.scriptSig, i.witness, real.script) };
  });
  return { ...d, inputs, conflicts };
}

// ---------------------------------------------------------------- size

const varint = (n: number) => (n < 253 ? 1 : n < 65536 ? 3 : 5);
const ECDSA = 72; // DER signature with its sighash byte; most are 71 or 72 bytes long

/** Weight of one input once signed: [weight outside the witness, witness bytes], or null if its script is unknown. */
function inputWeight(i: DecodedInput): [number, number] | null {
  const outpoint = 40; // txid, index, sequence
  const base = (scriptSig: number) => 4 * (outpoint + varint(scriptSig) + scriptSig);
  const stack = (items: number[]) => varint(items.length) + items.reduce((s, n) => s + varint(n) + n, 0);
  if (i.scriptSig.length || i.witness.length) return [base(i.scriptSig.length), i.witness.length ? stack(i.witness.map((w) => w.length)) : 0];
  if (!i.spent) return null;
  const type = scriptType(i.spent.script);
  if (type === 'v0_p2wpkh') return [base(0), stack([ECDSA, 33])];
  if (type === 'v1_p2tr') return [base(0), stack([64])];
  if (type === 'p2pkh') return [base(1 + ECDSA + 34), 0];
  if (type === 'p2pk') return [base(1 + ECDSA), 0];
  const nested = type === 'p2sh' && i.redeemScript ? witnessProgram(i.redeemScript) : null;
  if (nested?.program.length === 20) return [base(23), stack([ECDSA, 33])];
  const script = type === 'v0_p2wsh' || nested ? i.witnessScript : type === 'p2sh' ? i.redeemScript : undefined;
  const ms = script && multisig(script);
  if (!ms) return null;
  if (type === 'p2sh' && !nested) return [base(1 + ms.m * (1 + ECDSA) + (script.length > 255 ? 3 : script.length > 75 ? 2 : 1) + script.length), 0];
  return [base(nested ? 35 : 0), stack([0, ...new Array(ms.m).fill(ECDSA), script.length])];
}

/** Virtual size: exact when every input is signed, a close estimate otherwise, null if a script is unknown. */
export function sizeOf(d: Decoded): { vsize: number; weight: number; exact: boolean } | null {
  const ins = d.inputs.map(inputWeight);
  if (ins.some((w) => !w)) return null;
  const known = ins as [number, number][];
  const segwit = known.some(([, w]) => w > 0);
  let weight = 4 * (8 + varint(d.inputs.length) + varint(d.outputs.length)) + (segwit ? 2 : 0);
  for (const [base, wit] of known) weight += base + (segwit ? wit || 1 : 0);
  for (const o of d.outputs) weight += 4 * (8 + varint(o.script.length) + o.script.length);
  return { weight, vsize: Math.ceil(weight / 4), exact: d.inputs.every((i) => i.signed === 'yes' && (i.scriptSig.length || i.witness.length)) };
}

// ---------------------------------------------------------------- meaning

export interface Warning { level: 'bad' | 'warn' | 'info'; title: string; text: string }
export interface OutputInfo {
  index: number; value: number; type: string; address?: string;
  /** "own": the PSBT says it belongs to the same wallet. "guess": it looks like change. "data": carries no coins to anyone. */
  role: 'payment' | 'own' | 'guess' | 'data';
  why?: string;
}
export interface Summary {
  totalIn: number | null; totalOut: number;
  fee: number | null; feeRate: number | null;
  size: ReturnType<typeof sizeOf>;
  outputs: OutputInfo[];
  /** Sum of the outputs that are not marked as change, data or the wallet's own. */
  sent: number;
  signed: 'no' | 'partly' | 'yes';
  /** The key paths belong to a test network (BIP-44 coin type 1). */
  testKeys: boolean;
  warnings: Warning[];
  /** The same transaction in mempool.space's shape, for the helpers in lib/tx.ts. */
  tx: Tx;
}

function asTx(d: Decoded, mainnet: boolean): Tx {
  const out = (script: Uint8Array, value: number): Vout => ({ scriptpubkey: hex.encode(script), scriptpubkey_type: scriptType(script), scriptpubkey_address: scriptAddress(script, mainnet), value });
  const vin = d.inputs.map((i): Vin => ({
    txid: i.txid, vout: i.vout, sequence: i.sequence, scriptsig: hex.encode(i.scriptSig), witness: i.witness.map((w) => hex.encode(w)),
    is_coinbase: /^0{64}$/.test(i.txid), prevout: i.spent ? (out(i.spent.script, i.spent.value) as Prevout) : null,
  }));
  const size = sizeOf(d);
  return { txid: d.txid ?? '', version: d.version, locktime: d.locktime, vin, vout: d.outputs.map((o) => out(o.script, o.value)), size: 0, weight: size?.weight ?? 0, fee: 0, status: { confirmed: false } };
}

const sats = (n: number) => `${n.toLocaleString('en-US')} sats`;

function sighashWarnings(d: Decoded): Warning[] {
  const types = new Set(d.inputs.flatMap((i) => i.sighashes));
  const out: Warning[] = [];
  const base = (t: number) => t & 0x1f;
  if ([...types].some((t) => base(t) === 2)) out.push({ level: 'bad', title: 'The signature would not protect where the money goes', text: 'An input uses signature type NONE. Whoever gets hold of the signed transaction could replace every output and send the coins to themselves. No ordinary payment needs this: do not sign.' });
  if ([...types].some((t) => base(t) === 3)) out.push({ level: 'warn', title: 'The signature covers only one of the outputs', text: 'An input uses signature type SINGLE. The other outputs can be changed after you sign. Some marketplaces and protocols use this on purpose; in an ordinary payment it is a warning sign.' });
  if ([...types].some((t) => t & 0x80)) out.push({ level: 'warn', title: 'Others can add coins to this transaction after it is signed', text: 'An input uses signature type ANYONECANPAY. That is normal for crowdfunding and some marketplaces, and unusual anywhere else.' });
  if ([...types].some((t) => ![0, 1, 2, 3, 0x81, 0x82, 0x83].includes(t))) out.push({ level: 'warn', title: 'Unknown signature type', text: 'An input asks for a signature type that Bitcoin does not define. Wallets should refuse to sign it.' });
  return out;
}

/** Rough block height at a moment, counted from block 840,000 (20 April 2024) at one block per ten minutes. */
const heightAt = (ms: number) => 840_000 + (ms / 1000 - 1_713_571_767) / 600;
const MAX_SATS = 21_000_000 * 100_000_000;

export function summarise(d: Decoded, mainnet: boolean, now = Date.now()): Summary {
  const tx = asTx(d, mainnet);
  const known = d.inputs.every((i) => i.spent);
  const totalIn = known ? d.inputs.reduce((s, i) => s + i.spent!.value, 0) : null;
  const totalOut = d.outputs.reduce((s, o) => s + o.value, 0);
  const coinbase = tx.vin.some((v) => v.is_coinbase);
  const fee = totalIn === null || coinbase ? null : totalIn - totalOut;
  const size = sizeOf(d);
  const warnings: Warning[] = [];

  // Whose outputs are they? A PSBT may name the wallet keys behind inputs and outputs by fingerprint.
  // It has to be the same set of keys with the same threshold: in a shared wallet, an output that only one of the
  // owners can spend is a payment to that owner, not change.
  const owners = (keys: Key[]) => keys.map((k) => k.fingerprint).sort().join();
  const labelled = d.outputs.map((o) => {
    const set = owners(o.keys);
    if (!set || set.includes('00000000') || (o.multisig && o.multisig.n !== o.keys.length)) return false;
    return d.inputs.some((i) => owners(i.keys) === set && (!o.multisig || i.needed === null || i.needed === o.multisig.m));
  });
  const guess = labelled.some(Boolean) ? null : guessChange(tx);
  const outputs = d.outputs.map((o, index): OutputInfo => {
    const info = { index, value: o.value, type: tx.vout[index].scriptpubkey_type, address: tx.vout[index].scriptpubkey_address };
    if (info.type === 'op_return') return { ...info, role: 'data' };
    if (labelled[index]) {
      const change = o.keys.every((k) => /\/1\/\d+$/.test(k.path));
      return { ...info, role: 'own', why: `${change ? 'change' : 'an address of the same wallet'}: key ${o.keys.map((k) => k.fingerprint).join(', ')} is also behind the inputs` };
    }
    if (guess?.index === index) return { ...info, role: 'guess', why: guess.reason };
    return { ...info, role: 'payment' };
  });
  const sent = outputs.filter((o) => o.role === 'payment').reduce((s, o) => s + o.value, 0);

  if (d.conflicts.length) warnings.push({ level: 'bad', title: 'This file contradicts itself: do not sign it', text: d.conflicts.join(' ') });
  if (fee !== null && fee < 0) warnings.push({ level: 'bad', title: 'It spends more than it has', text: `The outputs add up to ${sats(-fee)} more than the inputs. The network would reject this transaction.` });
  if (totalOut > MAX_SATS) warnings.push({ level: 'bad', title: 'It sends more bitcoin than can exist', text: 'The network would reject this transaction.' });
  warnings.push(...sighashWarnings(d));

  const feeRate = fee !== null && fee >= 0 && size ? fee / size.vsize : null;
  if (fee !== null && fee > 0) {
    // Compared with what is being paid; if everything stays in the wallet, with the amount moved.
    const basis = sent || totalOut;
    const share = basis > 0 ? fee / basis : 1;
    const pct = share >= 10 ? `${Math.round(share)} times` : `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}% of`;
    if ((share >= 0.5 && fee >= 5_000) || (feeRate !== null && feeRate >= 1_000)) warnings.push({ level: 'bad', title: 'The fee is extremely high', text: `It pays ${sats(fee)} to the miner, ${pct} the amount ${sent ? 'being sent' : 'moved'}. A fee cannot be taken back. Unless you meant this, do not sign.` });
    else if ((share >= 0.1 && fee >= 5_000) || (feeRate !== null && feeRate >= 300)) warnings.push({ level: 'warn', title: 'The fee is high', text: `It pays ${sats(fee)} to the miner, ${pct} the amount ${sent ? 'being sent' : 'moved'}. Compare it with the current rates before you sign.` });
  }

  d.outputs.forEach((o, n) => {
    const type = tx.vout[n].scriptpubkey_type;
    if (type === 'op_return' && o.value > 0) warnings.push({ level: 'bad', title: `Output #${n} destroys ${sats(o.value)}`, text: 'Coins sent to a data output (OP_RETURN) can never be spent by anyone.' });
    else if (type === 'future_segwit') warnings.push({ level: 'bad', title: `Output #${n} goes to an address type that has no rules yet`, text: 'Until Bitcoin defines them, anyone can take coins sent there.' });
    else if (type === 'anchor' && o.value > 1_000) warnings.push({ level: 'warn', title: `Output #${n} can be spent by anyone`, text: `It is an anchor output, meant to hold a tiny amount for raising the fee, but it holds ${sats(o.value)}.` });
    else if (type !== 'op_return' && type !== 'anchor' && o.value < dustFor(type)) warnings.push({ level: 'warn', title: `Output #${n} is very small`, text: `${sats(o.value)} is below the ${dustFor(type)} sats that nodes accept for this kind of address, so most of them would not pass the transaction on.` });
  });

  // Wallets routinely set the locktime to the current block, so only one that is well ahead is worth a word.
  const lock = describeLocktime(d.locktime);
  if (locktimeEnforced(tx) && (lock.kind === 'time' ? lock.value * 1000 > now : lock.kind === 'height' && mainnet && lock.value > heightAt(now) + 5_000)) {
    warnings.push({ level: 'warn', title: 'It cannot confirm yet', text: `The transaction is locked until ${lock.kind === 'time' ? fmtDate(lock.value) : `block ${lock.value.toLocaleString('en-US')}, which is weeks or more away`}. Until then nobody can use it, and the sender can still spend the coins elsewhere.` });
  }

  const claimed = d.inputs.filter((i) => i.source === 'claimed' && !witnessProgram(i.spent!.script) && !(i.redeemScript && witnessProgram(i.redeemScript)));
  if (claimed.length) warnings.push({ level: 'warn', title: 'The amount being spent cannot be verified from this file', text: 'For older (non-SegWit) coins the file should include the full previous transaction, and it does not. Hardware wallets refuse such files, because a false amount hides a huge fee.' });

  const signed = d.inputs.every((i) => i.signed === 'yes') ? 'yes' : d.inputs.some((i) => i.signed !== 'no') ? 'partly' : 'no';
  const testKeys = [...d.inputs, ...d.outputs].some((x) => x.keys.some((k) => /^m\/\d+'\/1'/.test(k.path)));
  return { totalIn, totalOut, fee, feeRate, size, outputs, sent, signed, testKeys, warnings, tx };
}
