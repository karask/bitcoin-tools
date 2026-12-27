import { describe, expect, it } from 'vitest';
import { p2ms, p2pkh, p2sh, p2tr, p2wpkh, p2wsh, SigHash, TEST_NETWORK, Transaction } from '@scure/btc-signer';
import { base64, hex } from '@scure/base';
import { secp256k1, schnorr } from '@noble/curves/secp256k1.js';
import { decodeTx, formatPath, summarise, withPrevouts, type Decoded } from '../src/lib/decode-tx';
import { scriptAddress, scriptType } from '../src/lib/script';

const NOW = Date.parse('2026-12-27T12:00:00Z');
const priv = (n: number) => new Uint8Array(32).fill(n);
const pub = (n: number) => secp256k1.getPublicKey(priv(n), true);
const FP = 0xd34db33f;
const HARD = 0x80000000;
const der = (path: number[], fingerprint = FP) => ({ fingerprint, path });
const wallet = (n: number, change: 0 | 1, i = 0, coin = 0): any => [[pub(n), der([84 + HARD, coin + HARD, HARD, change, i])]];
const read = (tx: Transaction) => decodeTx(base64.encode(tx.toPSBT()));
const sum = (d: Decoded, mainnet = true) => summarise(d, mainnet, NOW);
const titles = (d: Decoded) => sum(d).warnings.map((w) => w.title);

/** An ordinary wallet PSBT: one SegWit coin of 100,000 sats, 60,000 to someone, the rest back minus the fee. */
function payment({ change = 39_000, own = true, input = {}, txOpts = {}, pay = 60_000 }: { change?: number; own?: boolean; input?: any; txOpts?: any; pay?: number } = {}) {
  const tx = new Transaction({ ...txOpts });
  tx.addInput({ txid: 'aa'.repeat(32), index: 1, sequence: 0xfffffffd, witnessUtxo: { script: p2wpkh(pub(1)).script, amount: 100_000n }, ...(own ? { bip32Derivation: wallet(1, 0) } : {}), ...input });
  tx.addOutput({ script: p2wpkh(pub(9)).script, amount: BigInt(pay) });
  tx.addOutput({ script: p2wpkh(pub(2)).script, amount: BigInt(change), ...(own ? { bip32Derivation: wallet(2, 1) } : {}) });
  return tx;
}
/** A legacy transaction that pays `amount` to `script`, to be spent by the next one. */
function funding(script: Uint8Array, amount: bigint) {
  const tx = new Transaction();
  tx.addInput({ txid: 'bb'.repeat(32), index: 0, witnessUtxo: { script: p2wpkh(pub(7)).script, amount: amount + 1_000n } });
  tx.addOutput({ script, amount });
  tx.sign(priv(7)); tx.finalize();
  return tx;
}

describe('script types and addresses', () => {
  const ms = p2ms(2, [pub(1), pub(2), pub(3)]);
  const cases: [string, Uint8Array, string, string | undefined][] = [
    ['p2pkh', p2pkh(pub(1)).script, 'p2pkh', p2pkh(pub(1)).address],
    ['p2sh', p2sh(p2wpkh(pub(1))).script, 'p2sh', p2sh(p2wpkh(pub(1))).address],
    ['p2wpkh', p2wpkh(pub(1)).script, 'v0_p2wpkh', p2wpkh(pub(1)).address],
    ['p2wsh', p2wsh(ms).script, 'v0_p2wsh', p2wsh(ms).address],
    ['p2tr', p2tr(pub(1).slice(1)).script, 'v1_p2tr', p2tr(pub(1).slice(1)).address],
    ['multisig', ms.script, 'multisig', undefined],
    ['p2pk', Uint8Array.of(33, ...pub(1), 0xac), 'p2pk', undefined],
    ['anchor', hex.decode('51024e73'), 'anchor', 'bc1pfeessrawgf'],
    ['op_return', hex.decode('6a0568656c6c6f'), 'op_return', undefined],
    ['witness v2', hex.decode('5220' + '11'.repeat(32)), 'future_segwit', undefined],
    ['nonsense', hex.decode('51'), 'unknown', undefined],
    ['empty', new Uint8Array(0), 'unknown', undefined],
  ];
  it.each(cases)('%s', (name, script, type, address) => {
    expect(scriptType(script)).toBe(type);
    if (name === 'witness v2') expect(scriptAddress(script, true)).toMatch(/^bc1z/);
    else expect(scriptAddress(script, true)).toBe(address);
  });
  it('gives test-network addresses', () => {
    for (const p of [p2pkh(pub(1), TEST_NETWORK), p2sh(p2wpkh(pub(1)), TEST_NETWORK), p2wpkh(pub(1), TEST_NETWORK), p2tr(pub(1).slice(1), undefined, TEST_NETWORK)]) {
      expect(scriptAddress(p.script, false)).toBe(p.address);
    }
  });
});

describe('reading a PSBT', () => {
  it('says who gets what, the fee and the change', () => {
    const tx = payment();
    const d = read(tx);
    expect(d).toMatchObject({ format: 'psbt', psbtVersion: 0, version: 2, conflicts: [], txid: tx.id });
    expect(d.inputs[0]).toMatchObject({ txid: 'aa'.repeat(32), vout: 1, source: 'claimed', signed: 'no', needed: 1, signatures: 0 });
    expect(d.inputs[0].keys[0]).toMatchObject({ fingerprint: 'd34db33f', path: "m/84'/0'/0'/0/0" });
    const s = sum(d);
    expect(s).toMatchObject({ totalIn: 100_000, totalOut: 99_000, fee: 1_000, sent: 60_000, signed: 'no', testKeys: false, warnings: [] });
    expect(s.outputs.map((o) => o.role)).toEqual(['payment', 'own']);
    expect(s.outputs[0].address).toBe(p2wpkh(pub(9)).address);
    expect(s.outputs[1].why).toMatch(/^change/);
  });
  it('reads hex, line breaks and file bytes the same way', () => {
    const bytes = payment().toPSBT();
    const want = read(payment());
    expect(decodeTx(hex.encode(bytes))).toEqual(want);
    expect(decodeTx(hex.encode(bytes).toUpperCase())).toEqual(want);
    expect(decodeTx(base64.encode(bytes).replace(/(.{40})/g, '$1\n'))).toEqual(want);
    expect(decodeTx(bytes)).toEqual(want);
    expect(decodeTx(new TextEncoder().encode(base64.encode(bytes) + '\n'))).toEqual(want);
  });
  it('reads version 2', () => {
    const d = decodeTx(payment({ txOpts: { lockTime: 850_000 } }).toPSBT(2));
    expect(d).toMatchObject({ psbtVersion: 2, version: 2, locktime: 850_000 });
    expect(sum(d)).toMatchObject({ fee: 1_000, sent: 60_000 });
    expect(d.txid).toBe(payment({ txOpts: { lockTime: 850_000 } }).id);
  });
  it('falls back to a hedged guess when no keys are named', () => {
    const s = sum(read(payment({ own: false, input: { witnessUtxo: { script: p2wpkh(pub(2)).script, amount: 100_000n } } })));
    expect(s.outputs.map((o) => o.role)).toEqual(['payment', 'guess']);
    expect(s.outputs[1].why).toMatch(/also one of the inputs/);
  });
  it('does not call an output yours because a different wallet is named', () => {
    const tx = payment({ own: false, input: { bip32Derivation: wallet(1, 0) } });
    tx.updateOutput(1, { bip32Derivation: [[pub(2), der([0], 0x11111111)]] });
    expect(sum(read(tx)).outputs.some((o) => o.role === 'own')).toBe(false);
  });
  it('in a shared wallet, only an output with the same keys and threshold is change', () => {
    const fp = (n: number) => 0x10000000 + n;
    const keys = (...n: number[]): any => n.map((x) => [pub(x), der([48 + HARD, x], fp(x))]);
    const pay = (m: number, ...n: number[]) => p2wsh(p2ms(m, n.map(pub)));
    const role = (out: any) => {
      const tx = new Transaction();
      const from = pay(2, 1, 2, 3);
      tx.addInput({ ...from, txid: 'aa'.repeat(32), index: 0, witnessUtxo: { script: from.script, amount: 100_000n }, bip32Derivation: keys(1, 2, 3) });
      tx.addOutput({ script: p2pkh(pub(9)).script, amount: 60_000n });
      tx.addOutput({ ...out, amount: 39_000n });
      return sum(read(tx)).outputs[1].role;
    };
    expect(role({ ...pay(2, 3, 2, 1), bip32Derivation: keys(1, 2, 3) })).toBe('own');
    expect(role({ script: p2wpkh(pub(2)).script, bip32Derivation: keys(2) })).not.toBe('own'); // to one of the owners
    expect(role({ ...pay(1, 1, 2, 3), bip32Derivation: keys(1, 2, 3) })).not.toBe('own'); // any one of them could take it
    expect(role({ ...pay(2, 1, 2, 3, 8), bip32Derivation: keys(1, 2, 3) })).not.toBe('own'); // with a stranger added
  });
  it('flags an output labelled with a key it does not come from', () => {
    const tx = payment();
    tx.updateOutput(0, { bip32Derivation: wallet(3, 1, 5) });
    expect(read(tx).conflicts[0]).toMatch(/Output #0 is labelled/);
    expect(titles(read(tx))[0]).toMatch(/contradicts itself/);
  });
  it('knows test-network keys', () => {
    const tx = payment({ own: false, input: { bip32Derivation: wallet(1, 0, 0, 1) } });
    expect(sum(read(tx), false).testKeys).toBe(true);
  });
  it('formats key paths', () => expect(formatPath([84 + HARD, HARD, 3])).toBe("m/84'/0'/3"));
});

describe('signatures', () => {
  it('follows a single-key PSBT from unsigned to final', () => {
    const tx = payment();
    expect(read(tx).inputs[0].signed).toBe('no');
    tx.sign(priv(1));
    expect(read(tx).inputs[0]).toMatchObject({ signed: 'yes', signatures: 1, sighashes: [1] });
    const estimate = summarise(read(tx), true).size!;
    tx.finalize();
    const d = read(tx);
    expect(d.inputs[0].signed).toBe('yes');
    expect(sum(d).size).toMatchObject({ vsize: tx.vsize, weight: tx.weight, exact: true });
    expect(estimate.exact).toBe(false);
    expect(Math.abs(estimate.vsize - tx.vsize)).toBeLessThanOrEqual(1);
  });
  it('counts multisig signatures, and its size estimate holds', () => {
    for (const wrap of [(m: any) => p2wsh(m), (m: any) => p2sh(m), (m: any) => p2sh(p2wsh(m))]) {
      const p = wrap(p2ms(2, [pub(1), pub(2), pub(3)]));
      const prev = funding(p.script, 100_000n);
      const tx = new Transaction();
      tx.addInput({ ...p, txid: prev.id, index: 0, nonWitnessUtxo: prev.extract() });
      tx.addOutput({ script: p2wpkh(pub(9)).script, amount: 99_000n });
      expect(read(tx).inputs[0]).toMatchObject({ signed: 'no', signatures: 0, needed: 2, source: 'previous-tx' });
      tx.sign(priv(1));
      expect(read(tx).inputs[0]).toMatchObject({ signed: 'partly', signatures: 1, needed: 2 });
      tx.sign(priv(3));
      expect(read(tx).inputs[0]).toMatchObject({ signed: 'yes', signatures: 2 });
      const estimate = sum(read(tx)).size!;
      tx.finalize();
      expect(Math.abs(estimate.vsize - tx.vsize)).toBeLessThanOrEqual(4); // signatures are 71 or 72 bytes long
      expect(read(tx).conflicts).toEqual([]);
      const raw = decodeTx(tx.hex);
      expect(raw.inputs[0]).toMatchObject({ signed: 'yes', signatures: 2, needed: 2 });
      expect(raw.txid).toBe(tx.id);
    }
  });
  it('reads Taproot and legacy inputs', () => {
    const tr = p2tr(schnorr.getPublicKey(priv(1)));
    const old = funding(p2pkh(pub(2)).script, 50_000n);
    const tx = new Transaction();
    tx.addInput({ ...tr, txid: 'cc'.repeat(32), index: 0, witnessUtxo: { script: tr.script, amount: 50_000n } });
    tx.addInput({ txid: old.id, index: 0, nonWitnessUtxo: old.extract() });
    tx.addOutput({ script: p2tr(schnorr.getPublicKey(priv(5))).script, amount: 99_000n });
    const d = read(tx);
    expect(d.txid).toBeNull(); // the legacy signature will still change it
    const estimate = sum(d).size!;
    tx.sign(priv(1)); tx.sign(priv(2));
    expect(read(tx).inputs.map((i) => i.signed)).toEqual(['yes', 'yes']);
    tx.finalize();
    expect(Math.abs(estimate.vsize - tx.vsize)).toBeLessThanOrEqual(1);
    expect(sum(decodeTx(tx.hex)).size).toMatchObject({ vsize: tx.vsize, exact: true });
  });
});

describe('warnings', () => {
  it('about the fee', () => {
    expect(titles(read(payment({ change: 1_000 })))).toEqual(['The fee is extremely high']);
    expect(titles(read(payment({ change: 30_000 })))).toEqual(['The fee is high']);
    expect(titles(read(payment({ change: 50_000 })))).toEqual(['It spends more than it has']);
  });
  it('about signature types', () => {
    const types = (t: number) => titles(read(payment({ input: { sighashType: t } })));
    expect(types(SigHash.ALL)).toEqual([]);
    expect(types(SigHash.NONE)[0]).toMatch(/not protect/);
    expect(types(SigHash.SINGLE)[0]).toMatch(/only one of the outputs/);
    expect(types(SigHash.ALL_ANYONECANPAY)).toEqual(['Others can add coins to this transaction after it is signed']);
    expect(types(SigHash.NONE_ANYONECANPAY)).toHaveLength(2);
    // The signature itself says so, even when the PSBT field does not.
    const tx = new Transaction({ allowUnknownOutputs: true });
    tx.addInput({ txid: 'aa'.repeat(32), index: 0, witnessUtxo: { script: p2wpkh(pub(1)).script, amount: 100_000n }, sighashType: SigHash.NONE });
    tx.addOutput({ script: p2wpkh(pub(9)).script, amount: 99_000n });
    tx.sign(priv(1), [SigHash.NONE]); tx.finalize();
    expect(titles(decodeTx(tx.hex))[0]).toMatch(/not protect/);
  });
  it('about contradictions', () => {
    const prev = funding(p2wpkh(pub(1)).script, 100_000n);
    const good = payment({ input: { txid: prev.id, index: 0, nonWitnessUtxo: prev.extract() } });
    expect(read(good).conflicts).toEqual([]);
    expect(read(good).inputs[0].source).toBe('previous-tx');
    // Swap the amount in the PSBT bytes: 100,000 sats → 100,001 in the witness UTXO only.
    const h = hex.encode(good.toPSBT());
    const spk = hex.encode(p2wpkh(pub(1)).script);
    const at = h.lastIndexOf('a086010000000000' + '16' + spk);
    const bad = h.slice(0, at) + 'a1' + h.slice(at + 2);
    expect(decodeTx(bad).conflicts).toEqual(['Input #0: the file states two different amounts or addresses for the coin being spent.']);
    // A previous transaction that is not the one being spent.
    const other = h.replace(hex.encode(hex.decode(prev.id).reverse()), 'ee'.repeat(32));
    expect(decodeTx(other).conflicts[0]).toMatch(/not the one being spent/);
  });
  it('about outputs', () => {
    const make = (script: Uint8Array, amount: bigint) => {
      const tx = new Transaction({ allowUnknownOutputs: true });
      tx.addInput({ txid: 'aa'.repeat(32), index: 0, witnessUtxo: { script: p2wpkh(pub(1)).script, amount: 101_000n } });
      tx.addOutput({ script, amount });
      tx.addOutput({ script: p2wpkh(pub(9)).script, amount: 100_000n - amount });
      return sum(read(tx));
    };
    expect(make(hex.decode('6a0568656c6c6f'), 5_000n).warnings[0].title).toBe('Output #0 destroys 5,000 sats');
    expect(make(hex.decode('6a0568656c6c6f'), 0n)).toMatchObject({ warnings: [], outputs: [{ role: 'data' }, { role: 'payment' }] });
    expect(make(hex.decode('5220' + '11'.repeat(32)), 5_000n).warnings[0].title).toMatch(/no rules yet/);
    expect(make(p2wpkh(pub(3)).script, 200n).warnings[0].title).toMatch(/very small/);
    expect(make(hex.decode('51024e73'), 240n).warnings).toEqual([]);
    expect(make(hex.decode('51024e73'), 5_000n).warnings[0].title).toMatch(/spent by anyone/);
  });
  it('about amounts that cannot be proven, only for old-style coins', () => {
    const tx = new Transaction({ allowLegacyWitnessUtxo: true });
    tx.addInput({ txid: 'aa'.repeat(32), index: 0, witnessUtxo: { script: p2pkh(pub(1)).script, amount: 100_000n } });
    tx.addOutput({ script: p2wpkh(pub(9)).script, amount: 99_000n });
    expect(titles(read(tx))).toEqual(['The amount being spent cannot be verified from this file']);
  });
  it('about a locktime well in the future, not about the usual one', () => {
    const at = (lockTime: number) => titles(read(payment({ txOpts: { lockTime } })));
    expect(at(980_000)).toEqual([]);
    expect(at(1_200_000)).toEqual(['It cannot confirm yet']);
    expect(at(NOW / 1000 - 60)).toEqual([]);
    expect(at(NOW / 1000 + 86_400)).toEqual(['It cannot confirm yet']);
  });
});

describe('reading a raw transaction', () => {
  // The first payment between people: 10 BTC from Satoshi to Hal Finney.
  const HAL = '0100000001c997a5e56e104102fa209c6a852dd90660a20b2d9c352423edce25857fcd3704000000004847304402204e45e16932b8af514961a1d3a1a25fdf3f4f7732e9d624c6c61548ab5fb8cd410220181522ec8eca07de4860a4acdd12909d831cc56cbbac4622082221a8768d1d0901ffffffff0200ca9a3b00000000434104ae1a62fe09c5f51b13905f07f06b99a2f7159b2225f374cd378d71302fa28414e7aab37397f554a7df5f142c21c1b7303b8a0626f1baded5c72a704f7e6cd84cac00286bee0000000043410411db93e1dcdb8a016b49840f8c53bc1eb68a382e97b1482ecad7b148a6909a5cb2e0eaddfb84ccf9744464f82e160bfa9b8b64f9d4c03f999b8643f656b412a3ac00000000';
  it('knows its ID and outputs, but not the fee', () => {
    const d = decodeTx(HAL);
    expect(d).toMatchObject({ format: 'transaction', psbtVersion: null, version: 1, txid: 'f4184fc596403b9d638783cf57adfe4c75c605f6356fbc91338530e9831e9e16' });
    expect(sum(d)).toMatchObject({ totalIn: null, fee: null, signed: 'yes', totalOut: 50e8, warnings: [], size: { vsize: 275, exact: true } });
    expect(d.outputs.map((o) => o.value)).toEqual([10e8, 40e8]);
  });
  it('knows the fee once the spent coins are looked up', () => {
    const d = withPrevouts(decodeTx(HAL), (o) => o === '0437cd7f8525ceed2324359c2d0ba26006d92d856a9c20fa0241106ee5a597c9:0'
      ? { script: hex.decode('410411db93e1dcdb8a016b49840f8c53bc1eb68a382e97b1482ecad7b148a6909a5cb2e0eaddfb84ccf9744464f82e160bfa9b8b64f9d4c03f999b8643f656b412a3ac'), value: 50e8 } : undefined);
    expect(d.inputs[0]).toMatchObject({ source: 'mempool.space', sighashes: [1] });
    expect(sum(d)).toMatchObject({ totalIn: 50e8, fee: 0 });
  });
  it('catches a PSBT that lies about an amount', () => {
    const d = withPrevouts(read(payment()), () => ({ script: p2wpkh(pub(1)).script, value: 9_000_000 }));
    expect(d.conflicts[0]).toMatch(/worth 100,000 sats, but on the blockchain it is 9,000,000 sats/);
    expect(sum(d).fee).toBe(9_000_000 - 99_000);
  });
  it('reads one that is not signed yet', () => {
    const tx = payment();
    const d = decodeTx(hex.encode(tx.toBytes()));
    expect(d.inputs[0].signed).toBe('no');
    expect(d.txid).toBeNull();
    expect(sum(d).size).toBeNull();
  });
});

describe('things it cannot read', () => {
  it.each([
    ['', /Paste a PSBT/],
    ['f4184fc596403b9d638783cf57adfe4c75c605f6356fbc91338530e9831e9e16', /transaction ID, not a PSBT/],
    ['abandon '.repeat(11) + 'about', /seed|recovery/i],
    ['UR:CRYPTO-PSBT/HDCXLKAHSSQD', /animated QR/],
    ['hello there', /not a PSBT/],
    ['0100000001c997a5e56e104102fa', /cut off/],
    [base64.encode(payment().toPSBT()).slice(0, 80), /cut off/],
  ])('%s', (raw, msg) => expect(() => decodeTx(raw)).toThrow(msg));
  it('a PSBT nobody has filled in', () => {
    expect(() => decodeTx(new Transaction().toPSBT())).toThrow(/no inputs yet/);
  });
  it('ignores fields it does not know', () => {
    // Newer wallets add fields of their own; one more key (type 0xe0) at the start of the input map must not matter.
    const h = hex.encode(payment().toPSBT());
    const at = h.indexOf('01011f'); // the witness UTXO, first in the input map
    const d = decodeTx(`${h.slice(0, at)}01e002beef${h.slice(at)}`);
    expect(sum(d).fee).toBe(1_000);
  });
});
