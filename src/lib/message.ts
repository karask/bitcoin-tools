/**
 * Bitcoin message verification (verify only — never signs). A 65-byte signature is read as BIP-137 / Electrum,
 * described here; anything else goes to lib/bip322.ts.
 *
 * Spec: https://github.com/bitcoin/bips/blob/master/bip-0137.mediawiki
 * Magic hash = double-SHA256( 0x18 || "Bitcoin Signed Message:\n" || CompactSize(len) || message )
 * Signature = 65 bytes base64: header (27–42) || r || s
 * Header encodes recovery id and claimed address type:
 *   27–30 P2PKH uncompressed, 31–34 P2PKH compressed,
 *   35–38 P2SH-P2WPKH, 39–42 P2WPKH.
 * In practice the claimed type is only a hint: Electrum always writes 27–34, whatever the address type.
 * What proves control is the recovered key, so we derive the address type that was asked about from it.
 * BIP-137 knows no Taproot and no multisig; those need BIP-322.
 */
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { base64 } from '@scure/base';
import { Address, OutScript, p2pkh, p2wpkh, p2sh, NETWORK, TEST_NETWORK } from '@scure/btc-signer';
import { decodeAddress, type AddressInfo, type AddressType, type Network } from './address';
import { verifyBip322 } from './bip322';

export type SigAddressType = 'p2pkh-uncompressed' | 'p2pkh-compressed' | 'p2sh-p2wpkh' | 'p2wpkh';
export type VerifyVerdict = 'yes' | 'no' | 'cant-check';

export interface VerifyResult {
  verdict: VerifyVerdict;
  title: string;
  reason: string;
  /** Which rules the signature was checked against. */
  scheme?: string;
  addressType?: AddressType;
  signatureType?: SigAddressType;
  /** Address derived from the recovered key + signature header (shown when it differs). */
  recoveredAddress?: string;
  network?: string;
}

const SIG_TYPE: SigAddressType[] = ['p2pkh-uncompressed', 'p2pkh-compressed', 'p2sh-p2wpkh', 'p2wpkh'];
function compactSize(n: number): Uint8Array {
  if (n < 0 || !Number.isInteger(n)) throw new Error('Invalid length');
  if (n < 253) return Uint8Array.of(n);
  if (n <= 0xffff) {
    const b = new Uint8Array(3);
    b[0] = 0xfd;
    new DataView(b.buffer).setUint16(1, n, true);
    return b;
  }
  if (n <= 0xffffffff) {
    const b = new Uint8Array(5);
    b[0] = 0xfe;
    new DataView(b.buffer).setUint32(1, n, true);
    return b;
  }
  throw new Error('Message is too long to sign under BIP-137');
}

/** BIP-137 magic hash of a UTF-8 message. Exported for tests. */
export function magicHash(message: string): Uint8Array {
  const enc = new TextEncoder();
  const msg = enc.encode(message);
  const header = enc.encode('Bitcoin Signed Message:\n');
  const prefix = new Uint8Array(1 + header.length);
  prefix[0] = header.length; // 0x18
  prefix.set(header, 1);
  const len = compactSize(msg.length);
  const buf = new Uint8Array(prefix.length + len.length + msg.length);
  buf.set(prefix);
  buf.set(len, prefix.length);
  buf.set(msg, prefix.length + len.length);
  return sha256(sha256(buf));
}

function decodeBip137Signature(bytes: Uint8Array): { recid: number; type: SigAddressType; compact: Uint8Array } | { error: string } {
  const header = bytes[0];
  if (header < 27 || header > 42) {
    return { error: `The signature’s type byte is ${header}, which is outside the BIP-137 range (27–42). It may have been altered, or belong to another coin.` };
  }
  const recid = (header - 27) & 3;
  const type = SIG_TYPE[Math.floor((header - 27) / 4)]!;
  // noble recovered format: recid byte || r || s
  const compact = new Uint8Array(65);
  compact[0] = recid;
  compact.set(bytes.slice(1), 1);
  return { recid, type, compact };
}

const BTC_NET: Record<Network, typeof NETWORK> = { mainnet: NETWORK, 'testnet/signet': TEST_NETWORK, regtest: { ...TEST_NETWORK, bech32: 'bcrt' } };

const BIP137 = 'BIP-137 / Electrum';
const PROVES = (address: string) => `Whoever produced this signature controls the private key for ${address}. That proves they can spend coins sent to it (assuming the key has not been stolen since), for this exact message. It does not prove anything about any other message or address.`;

function addressFor(pub: Uint8Array, type: SigAddressType, network: Network): string {
  const net = BTC_NET[network];
  const point = secp256k1.Point.fromBytes(pub);
  if (type === 'p2pkh-uncompressed') return p2pkh(point.toBytes(false), net).address!;
  const compressed = point.toBytes(true);
  if (type === 'p2pkh-compressed') return p2pkh(compressed, net).address!;
  if (type === 'p2sh-p2wpkh') return p2sh(p2wpkh(compressed, net), net).address!;
  return p2wpkh(compressed, net).address!;
}
/** Address forms one key can have, per address type. */
const FORMS: Record<'P2PKH' | 'P2WPKH' | 'P2SH', SigAddressType[]> = {
  P2PKH: ['p2pkh-compressed', 'p2pkh-uncompressed'], P2WPKH: ['p2wpkh'], P2SH: ['p2sh-p2wpkh'],
};

/** Check with BIP-322, for signatures that are not 65 bytes long. */
function verifyModern(addr: AddressInfo, message: string, signature: string): VerifyResult {
  const script = OutScript.encode(Address(BTC_NET[addr.network]).decode(addr.address));
  const r = verifyBip322(message, script, signature);
  const base = { scheme: `BIP-322, ${r.format}`, addressType: addr.type, network: addr.network };
  if (r.outcome !== 'valid') {
    if (r.outcome === 'unsupported') return { ...base, verdict: 'cant-check', title: 'This signature cannot be checked here', reason: r.why };
    let other: string | undefined;
    // The bytes in the place of the key may be no key at all; then there is no address to name.
    try { if (r.otherKey) other = addressFor(r.otherKey, FORMS[addr.type as keyof typeof FORMS][0], addr.network); } catch { /* keep the general reason */ }
    return {
      ...base, verdict: 'no', title: 'Signature does not match this address', recoveredAddress: other,
      reason: `${other ? `The signature carries the public key of a different address (${other}).` : r.why} That does not prove control of ${addr.address}. Check that you have the exact text: every space, line break and capital letter counts.`,
    };
  }
  const ms = r.multisig;
  return {
    ...base, verdict: 'yes', title: 'Signature matches this address',
    reason: [ms ? `This is a multisig address, and ${ms.m} of its ${ms.n} keys signed this exact message, which is as many as it takes to spend from it. It does not prove anything about any other message or address.` : PROVES(addr.address), ...r.notes].join(' '),
  };
}

/**
 * Verify that `signature` is a signature of `message` by the key (or keys) behind `address`.
 * Never asks for or handles private keys. Pure crypto — no network.
 */
export function verifyMessage(address: string, message: string, signature: string): VerifyResult {
  const addr = decodeAddress(address);
  if (!addr.valid) {
    return { verdict: 'cant-check', title: 'Not a valid Bitcoin address', reason: addr.error + (addr.hint ? ` ${addr.hint}` : '') };
  }
  if (addr.type === 'P2A' || addr.type === 'future-segwit') {
    return {
      verdict: 'cant-check', title: 'This kind of address cannot sign messages',
      reason: 'It does not belong to a key that this page knows how to check a signature against.',
      addressType: addr.type, network: addr.network,
    };
  }
  const cleaned = signature.replace(/\s+/g, '');
  if (!cleaned) return { verdict: 'cant-check', title: 'No signature yet', reason: 'Paste the signature: a long base64 text from a wallet’s “sign message” feature.', addressType: addr.type, network: addr.network };
  let bytes: Uint8Array | null = null;
  try { bytes = base64.decode(cleaned); } catch { /* perhaps one with a BIP-322 prefix */ }
  if (bytes?.length !== 65) return verifyModern(addr, message, cleaned);

  if (addr.type === 'P2TR' || addr.type === 'P2WSH') {
    return {
      verdict: 'cant-check', title: `This signature type does not work for ${addr.type === 'P2TR' ? 'a Taproot' : 'this'} address`,
      reason: `This is an older kind of signature (BIP-137), which only exists for addresses with a single key that start with 1, 3 or bc1q. ${addr.type === 'P2TR' ? 'Taproot addresses (bc1p…)' : 'Script addresses (long bc1q…, usually multisig)'} need a BIP-322 signature. We will not guess: ask the signer for one of those.`,
      scheme: BIP137, addressType: addr.type, network: addr.network,
    };
  }
  const sig = decodeBip137Signature(bytes);
  if ('error' in sig) {
    return { verdict: 'cant-check', title: 'Could not read the signature', reason: sig.error, addressType: addr.type, network: addr.network };
  }

  // Message may be empty (some wallets allow it); we still hash it.
  let pub: Uint8Array;
  try {
    pub = secp256k1.recoverPublicKey(sig.compact, magicHash(message), { prehash: false });
  } catch {
    return {
      verdict: 'no', title: 'Signature is not valid',
      reason: 'The signature bytes do not recover a public key for this message. It was not produced by BIP-137 signing of this exact text, or it has been altered.',
      scheme: BIP137, addressType: addr.type, signatureType: sig.type, network: addr.network,
    };
  }

  const claimed = addr.address;
  const forms = FORMS[addr.type];
  // Wrapped SegWit is the only 3… form with a single key; a multisig 3… address simply never matches.
  const matched = forms.find((t) => addressFor(pub, t, addr.network) === claimed);

  if (matched) {
    const p2shNote = addr.type === 'P2SH'
      ? ' For addresses starting with 3, this confirms the common single-signature wrapped-SegWit form (P2SH-P2WPKH) used by Electrum and many wallets — not an arbitrary multisig script.'
      : '';
    return {
      verdict: 'yes',
      title: 'Signature matches this address',
      reason: PROVES(claimed) + p2shNote,
      scheme: BIP137, addressType: addr.type, signatureType: matched, recoveredAddress: claimed, network: addr.network,
    };
  }

  // Show the other key in the address form that was asked about: the header alone does not say which was meant.
  const recoveredAddress = addressFor(pub, forms.includes(sig.type) ? sig.type : forms[0], addr.network);
  return {
    verdict: 'no',
    title: 'Signature does not match this address',
    reason: `Under this message the signature recovers to a different address (${recoveredAddress}). That does not prove control of ${claimed}. Either another key signed it, or the message is not exactly the text that was signed: every space, line break and capital letter counts.`,
    scheme: BIP137, addressType: addr.type, signatureType: sig.type, recoveredAddress, network: addr.network,
  };
}
