import { describe, expect, it } from 'vitest';
import { Address, NETWORK, OutScript, p2ms, p2pkh, p2sh, p2tr, p2wpkh, p2wsh, SigHash, Transaction } from '@scure/btc-signer';
import { base64, hex } from '@scure/base';
import { schnorr, secp256k1 } from '@noble/curves/secp256k1.js';
import { toSign, toSpend } from '../src/lib/bip322';
import { magicHash, verifyMessage } from '../src/lib/message';
import { txidOf } from '../src/lib/raw-tx';

const scriptOf = (a: string) => OutScript.encode(Address(NETWORK).decode(a));

// Published with BIP-322.
const SEGWIT = 'bc1q9vza2e8x573nczrlzms0wvx3gsqjx7vavgkx0l';
const TAPROOT = 'bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3';
const VECTORS: [string, string, string][] = [
  [SEGWIT, '', 'AkcwRAIgM2gBAQqvZX15ZiysmKmQpDrG83avLIT492QBzLnQIxYCIBaTpOaD20qRlEylyxFSeEA2ba9YOixpX8z46TSDtS40ASECx/EgAxlkQpQ9hYjgGu6EBCPMVPwVIVJqO4XCsMvViHI='],
  [SEGWIT, 'Hello World', 'AkcwRAIgZRfIY3p7/DoVTty6YZbWS71bc5Vct9p9Fia83eRmw2QCICK/ENGfwLtptFluMGs2KsqoNSk89pO7F29zJLUx9a/sASECx/EgAxlkQpQ9hYjgGu6EBCPMVPwVIVJqO4XCsMvViHI='],
  [TAPROOT, 'Hello World', 'AUHd69PrJQEv+oKTfZ8l+WROBHuy9HKrbFCJu7U1iK2iiEy1vMU5EfMtjc+VSHM7aU0SDbak5IUZRVno2P5mjSafAQ=='],
];

describe('published BIP-322 vectors', () => {
  it.each([
    ['', 'c5680aa69bb8d860bf82d4e9cd3504b55dde018de765a91bb566283c545a99a7', '1e9654e951a5ba44c8604c4de6c67fd78a27e81dcadcfe1edf638ba3aaebaed6'],
    ['Hello World', 'b79d196740ad5217771c1098fc4a4b51e0535c32236c71f1ea4d61a2d603352b', '88737ae86f2077145f93cc4b153ae9a1cb8d56afa511988c149c5c8c9d93bddf'],
  ])('transaction IDs for "%s"', (message, spend, sign) => {
    expect(txidOf(toSpend(message, scriptOf(SEGWIT)))).toBe(spend);
    expect(txidOf(toSign(message, scriptOf(SEGWIT)))).toBe(sign);
  });
  it.each(VECTORS)('%s "%s"', (address, message, signature) => {
    for (const s of [signature, `smp${signature}`, signature.replace(/(.{30})/g, '$1\n')]) {
      expect(verifyMessage(address, message, s)).toMatchObject({ verdict: 'yes', scheme: 'BIP-322, simple' });
    }
    expect(verifyMessage(address, message + ' ', signature).verdict).toBe('no');
    expect(verifyMessage(address === SEGWIT ? TAPROOT : SEGWIT, message, signature).verdict).not.toBe('yes');
  });
});

const priv = (n: number) => new Uint8Array(32).fill(n);
const pub = (n: number) => secp256k1.getPublicKey(priv(n), true);
const MSG = 'Γειά σου, κόσμε! ₿';

/** Signs as a wallet would: a btc-signer transaction spending to_spend. */
function sign(pay: any, message: string, keys: number[], opts: { lockTime?: number; sequence?: number; version?: number; sighash?: number } = {}) {
  const spend = toSpend(message, pay.script);
  const tx = new Transaction({ version: opts.version ?? 0, lockTime: opts.lockTime, allowUnknownOutputs: true, allowLegacyWitnessUtxo: true, allowUnknownInputs: true });
  tx.addInput({ ...pay, txid: txidOf(spend), index: 0, sequence: opts.sequence ?? 0, witnessUtxo: { script: pay.script, amount: 0n }, sighashType: opts.sighash });
  tx.addOutput({ script: hex.decode('6a'), amount: 0n });
  for (const k of keys) tx.sign(priv(k), opts.sighash ? [opts.sighash] : undefined, new Uint8Array(32));
  tx.finalize();
  const witness = tx.getInput(0).finalScriptWitness ?? [];
  const stack = Uint8Array.of(witness.length, ...witness.flatMap((w) => [w.length, ...w]));
  return { address: pay.address as string, simple: base64.encode(stack), full: base64.encode(tx.extract()) };
}
const single = { segwit: p2wpkh(pub(1)), taproot: p2tr(schnorr.getPublicKey(priv(1))), wrapped: p2sh(p2wpkh(pub(1))), legacy: p2pkh(pub(1)) };

describe('signatures made here', () => {
  it.each(Object.entries(single))('full format, %s', (_, pay) => {
    const s = sign(pay, MSG, [1]);
    for (const sig of [`ful${s.full}`, s.full]) {
      expect(verifyMessage(s.address, MSG, sig)).toMatchObject({ verdict: 'yes', scheme: 'BIP-322, full' });
      expect(verifyMessage(s.address, MSG + '.', sig).verdict).toBe('no');
    }
    const other = sign(pay === single.taproot ? p2tr(schnorr.getPublicKey(priv(2))) : pay, MSG, [pay === single.taproot ? 2 : 1]);
    if (pay === single.taproot) expect(verifyMessage(s.address, MSG, `ful${other.full}`).verdict).toBe('no');
  });
  it.each([['segwit', single.segwit], ['taproot', single.taproot]])('simple format, %s', (_, pay) => {
    const s = sign(pay, MSG, [1]);
    expect(verifyMessage(s.address, MSG, `smp${s.simple}`).verdict).toBe('yes');
  });
  it('multisig: says how many signed', () => {
    const pay = p2wsh(p2ms(2, [pub(1), pub(2), pub(3)]));
    const s = sign(pay, MSG, [1, 3]);
    const r = verifyMessage(s.address, MSG, s.simple);
    expect(r.verdict).toBe('yes');
    expect(r.reason).toMatch(/2 of its 3 keys signed/);
    expect(verifyMessage(s.address, 'other', s.simple).verdict).toBe('no');
    // The same signature twice is one signer, not two.
    const bytes = base64.decode(s.simple);
    const len = bytes[2]; const first = bytes.slice(2, 3 + len); const len2 = bytes[3 + len];
    const twice = Uint8Array.of(4, 0, ...first, ...first, ...bytes.slice(4 + len + len2));
    expect(verifyMessage(s.address, MSG, base64.encode(twice)).verdict).toBe('no');
  });
  it('multisig inside a 3… address', () => {
    const s = sign(p2sh(p2wsh(p2ms(1, [pub(1), pub(2)]))), MSG, [2]);
    expect(verifyMessage(s.address, MSG, `ful${s.full}`).verdict).toBe('yes');
  });
  it('a 3… address with the short format: right key, with a caveat', () => {
    const s = sign(single.wrapped, MSG, [1]);
    const r = verifyMessage(s.address, MSG, s.simple);
    expect(r.verdict).toBe('yes');
    expect(r.reason).toMatch(/stricter software may refuse/);
  });
  it('names the address of another key', () => {
    const s = sign(p2wpkh(pub(2)), MSG, [2]);
    const r = verifyMessage(single.segwit.address!, MSG, s.simple);
    expect(r).toMatchObject({ verdict: 'no', recoveredAddress: s.address });
    expect(r.reason).toContain(s.address);
  });
  it('mentions a time lock', () => {
    const r = verifyMessage(single.segwit.address!, MSG, `ful${sign(single.segwit, MSG, [1], { version: 2, lockTime: 1_000_000, sequence: 5 }).full}`);
    expect(r.verdict).toBe('yes');
    expect(r.reason).toMatch(/time lock \(locktime 1000000, sequence 5\)/);
  });
});

describe('what it must not accept', () => {
  const s = sign(single.segwit, MSG, [1]);
  it('a signature that does not cover the output', () => {
    for (const pay of [single.segwit, single.taproot]) {
      const loose = sign(pay, MSG, [1], { sighash: SigHash.NONE });
      expect(verifyMessage(loose.address, MSG, loose.simple).verdict).toBe('no');
    }
  });
  it('anything altered', () => {
    const bytes = base64.decode(s.simple);
    for (const at of [10, 40, 60, bytes.length - 1]) {
      const b = bytes.slice(); b[at] ^= 1;
      expect(verifyMessage(s.address, MSG, base64.encode(b)).verdict).toBe('no');
    }
  });
  it('another transaction in the full format', () => {
    const tx = new Transaction();
    tx.addInput({ txid: 'aa'.repeat(32), index: 0, witnessUtxo: { script: single.segwit.script, amount: 1_000n } });
    tx.addOutput({ script: single.segwit.script, amount: 500n });
    tx.sign(priv(1)); tx.finalize();
    expect(verifyMessage(s.address, MSG, `ful${base64.encode(tx.extract())}`).verdict).toBe('no');
  });
});

describe('what it cannot check, and says so', () => {
  const s = sign(single.segwit, MSG, [1]);
  it.each([
    ['proof of funds', s.address, `pof${s.full}`, /proof of funds/],
    ['cut off', s.address, `smp${s.simple.slice(0, 60)}`, /incomplete/],
    ['not base64', s.address, 'smp%%%', /not valid base64/],
    ['something else', s.address, base64.encode(new Uint8Array(40).fill(7)), /neither a BIP-137 nor a BIP-322/],
    ['short format for a 1… address', single.legacy.address!, s.simple, /needs the full format/],
  ])('%s', (_, address, sig, why) => {
    const r = verifyMessage(address, MSG, sig);
    expect(r.verdict).toBe('cant-check');
    expect(r.reason).toMatch(why);
  });
  it('a script that is not a multisig', () => {
    const inner = hex.decode('51');
    const program = p2wsh({ type: 'unknown', script: inner } as any);
    expect(verifyMessage(program.address!, MSG, base64.encode(Uint8Array.of(1, 1, ...inner))).reason).toMatch(/does not run scripts/);
  });
  it('an old-style signature for Taproot', () => {
    const sig = secp256k1.sign(magicHash(MSG), priv(1), { format: 'recovered', prehash: false });
    const r = verifyMessage(single.taproot.address!, MSG, base64.encode(Uint8Array.of(31 + sig[0], ...sig.slice(1))));
    expect(r.verdict).toBe('cant-check');
    expect(r.reason).toMatch(/BIP-322 signature/);
  });
});
