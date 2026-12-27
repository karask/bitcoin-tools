/** Reads output scripts: what kind they are and which address they stand for. Type names follow mempool.space. */
import { base58, bech32, bech32m } from '@scure/base';
import { sha256 } from '@noble/hashes/sha2.js';
import { ripemd160 } from '@noble/hashes/legacy.js';

export type ScriptType =
  | 'p2pkh' | 'p2sh' | 'v0_p2wpkh' | 'v0_p2wsh' | 'v1_p2tr' | 'anchor' | 'future_segwit'
  | 'p2pk' | 'multisig' | 'op_return' | 'unknown';

export const hash160 = (b: Uint8Array) => ripemd160(sha256(b));
export const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Witness version (0–16) and program, or null if the script is not SegWit. */
export function witnessProgram(s: Uint8Array): { version: number; program: Uint8Array } | null {
  if (s.length < 4 || s.length > 42 || s[1] !== s.length - 2) return null;
  if (s[0] !== 0 && (s[0] < 0x51 || s[0] > 0x60)) return null;
  return { version: s[0] === 0 ? 0 : s[0] - 0x50, program: s.subarray(2) };
}

/** m-of-n and the public keys of a plain multisig script, or null. */
export function multisig(s: Uint8Array): { m: number; keys: Uint8Array[] } | null {
  if (s.length < 3 || s[s.length - 1] !== 0xae || s[0] < 0x51 || s[0] > 0x60) return null;
  const keys: Uint8Array[] = [];
  let i = 1;
  while (i < s.length - 2) {
    const len = s[i];
    if (len !== 33 && len !== 65) return null;
    keys.push(s.subarray(i + 1, i + 1 + len));
    i += 1 + len;
  }
  const m = s[0] - 0x50;
  return i === s.length - 2 && s[i] - 0x50 === keys.length && m <= keys.length ? { m, keys } : null;
}

export function scriptType(s: Uint8Array): ScriptType {
  if (s.length === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 20 && s[23] === 0x88 && s[24] === 0xac) return 'p2pkh';
  if (s.length === 23 && s[0] === 0xa9 && s[1] === 20 && s[22] === 0x87) return 'p2sh';
  const w = witnessProgram(s);
  if (w) {
    if (w.version === 0) return w.program.length === 20 ? 'v0_p2wpkh' : w.program.length === 32 ? 'v0_p2wsh' : 'unknown';
    if (w.version === 1 && w.program.length === 32) return 'v1_p2tr';
    if (w.version === 1 && w.program.length === 2 && w.program[0] === 0x4e && w.program[1] === 0x73) return 'anchor';
    return 'future_segwit';
  }
  if (s[0] === 0x6a) return 'op_return';
  if ((s.length === 35 && s[0] === 33 || s.length === 67 && s[0] === 65) && s[s.length - 1] === 0xac) return 'p2pk';
  if (multisig(s)) return 'multisig';
  return 'unknown';
}

const base58check = (version: number, payload: Uint8Array) => {
  const body = Uint8Array.of(version, ...payload);
  return base58.encode(Uint8Array.of(...body, ...sha256(sha256(body)).subarray(0, 4)));
};

export function scriptAddress(s: Uint8Array, mainnet: boolean): string | undefined {
  const type = scriptType(s);
  if (type === 'p2pkh') return base58check(mainnet ? 0x00 : 0x6f, s.subarray(3, 23));
  if (type === 'p2sh') return base58check(mainnet ? 0x05 : 0xc4, s.subarray(2, 22));
  const w = witnessProgram(s);
  if (!w || type === 'unknown') return undefined;
  const words = [w.version, ...bech32.toWords(w.program)];
  return (w.version === 0 ? bech32 : bech32m).encode(mainnet ? 'bc' : 'tb', words);
}

/** Does this address come from this public key? Null if it cannot be told from the two alone. */
export function keyFits(script: Uint8Array, pub: Uint8Array): boolean | null {
  const compressed = pub.length === 33;
  switch (scriptType(script)) {
    case 'p2pkh': return equal(script.subarray(3, 23), hash160(pub));
    case 'v0_p2wpkh': return compressed && equal(script.subarray(2), hash160(pub));
    case 'p2sh': return compressed && equal(script, keyScripts(hash160(pub)).wrapped);
    default: return null;
  }
}
/** The three output scripts that lock coins to one compressed public key, given its hash. All show only hashes. */
export const keyScripts = (hash: Uint8Array) => ({
  legacy: Uint8Array.of(0x76, 0xa9, 20, ...hash, 0x88, 0xac),
  segwit: Uint8Array.of(0, 20, ...hash),
  wrapped: Uint8Array.of(0xa9, 20, ...hash160(Uint8Array.of(0, 20, ...hash)), 0x87),
});
