import { describe, it, expect } from 'vitest';
import { classifyExposure } from '../src/lib/quantum';
const z = { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 };
const stats = (c: Partial<typeof z>, m: Partial<typeof z> = {}) => ({ chain_stats: { ...z, ...c }, mempool_stats: { ...z, ...m } });

describe('quantum exposure', () => {
  it('P2PK always exposed', () => expect(classifyExposure('P2PK').exposure).toBe('exposed'));
  it('P2TR exposed', () => expect(classifyExposure('P2TR', stats({})).exposure).toBe('exposed'));
  it('unspent P2WPKH not exposed', () => expect(classifyExposure('P2WPKH', stats({ funded_txo_count: 1, funded_txo_sum: 1000 })).exposure).toBe('not-exposed'));
  it('spent P2PKH exposed, reuse with balance', () => {
    const r = classifyExposure('P2PKH', stats({ funded_txo_count: 2, funded_txo_sum: 3000, spent_txo_count: 1, spent_txo_sum: 1000 }));
    expect(r.exposure).toBe('exposed'); expect(r.reusedWithBalance).toBe(true); expect(r.balance).toBe(2000);
  });
  it('mempool spend counts', () => expect(classifyExposure('P2WPKH', stats({ funded_txo_count: 1, funded_txo_sum: 1000 }, { spent_txo_count: 1, spent_txo_sum: 1000 })).exposure).toBe('exposed'));
  it('spent P2SH depends', () => expect(classifyExposure('P2SH', stats({ funded_txo_count: 1, funded_txo_sum: 1, spent_txo_count: 1, spent_txo_sum: 1 })).exposure).toBe('depends'));
  it('P2WSH unspent not exposed', () => expect(classifyExposure('P2WSH', stats({})).exposure).toBe('not-exposed'));
  it('P2A n/a', () => expect(classifyExposure('P2A').exposure).toBe('not-applicable'));
});

import { knownEarlyP2pk } from '../src/lib/quantum';
import { decodeAddress, toHex } from '../src/lib/address';
describe('early P2PK keys (B1)', () => {
  const zero = { funded_txo_count: 1, funded_txo_sum: 5e9, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 1 };
  const empty = { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 };
  const stats = { chain_stats: zero, mempool_stats: empty };
  const h = (a: string) => { const d = decodeAddress(a); if (!d.valid) throw new Error(a); return toHex(d.program!); };
  for (const [a, blk] of [['1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa', 0], ['12cbQLTFMXRnSzktFkuoG3eHoMeFtpTu3S', 9], ['1HLoD9E4SDFFPDiYfNYnkBLQ85Y51J3Zb1', 2]] as const) {
    it(`${a} (block ${blk} P2PK) is exposed even though never spent`, () => {
      expect(knownEarlyP2pk(h(a))).toBe(true);
      const r = classifyExposure('P2PKH', stats, h(a));
      expect(r.exposure).toBe('exposed');
      expect(r.reason).toMatch(/P2PK/);
    });
  }
  it('an unrelated never-spent address is only "not revealed by its own history"', () => {
    const r = classifyExposure('P2WPKH', stats, h('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'));
    expect(r.exposure).toBe('not-exposed');
    expect(r.reason).toMatch(/not a guarantee/);
  });
});

import { quantumState } from '../src/lib/quantum';
describe('quantum result states', () => {
  it('exposed → exposed', () => expect(quantumState('exposed')).toBe('exposed'));
  it('spent script (depends) → exposed', () => expect(quantumState('depends')).toBe('exposed'));
  it('never spent → not-exposed (not green)', () => expect(quantumState('not-exposed')).toBe('not-exposed'));
  it('P2A → cant-tell', () => expect(quantumState(classifyExposure('P2A').exposure)).toBe('cant-tell'));
  it('unknown → cant-tell', () => expect(quantumState('unknown')).toBe('cant-tell'));
  it('missing stats → cant-tell', () => expect(quantumState(classifyExposure('P2WPKH').exposure)).toBe('cant-tell'));
  it('Taproot → exposed', () => expect(quantumState(classifyExposure('P2TR').exposure)).toBe('exposed'));
  it('P2PK → exposed', () => expect(quantumState(classifyExposure('P2PK').exposure)).toBe('exposed'));
});

it('Taproot without stats still exposed (offline-safe)', () => {
  expect(classifyExposure('P2TR').exposure).toBe('exposed');
  expect(quantumState(classifyExposure('P2TR').exposure)).toBe('exposed');
});

import { p2ms, p2sh, p2wpkh, p2wsh, Transaction } from '@scure/btc-signer';
import { hex } from '@scure/base';
import { secp256k1 } from '@noble/curves/secp256k1.js';
import { revealedScript, sameKeyAddresses } from '../src/lib/quantum';
import { decodeTx, summarise } from '../src/lib/decode-tx';
describe('the same key in other addresses', () => {
  // Private key 1, in its three compressed forms.
  const LEGACY = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH', SEGWIT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', WRAPPED = '3JvL6Ymt8MVWiCNHC7oWU6nLeHNJKLZGLN';
  const of = (a: string) => { const d = decodeAddress(a); if (!d.valid) throw new Error(a); return sameKeyAddresses(d); };
  it('computes them', () => {
    expect(of(LEGACY)).toEqual([SEGWIT, WRAPPED]);
    expect(of(SEGWIT)).toEqual([LEGACY, WRAPPED]);
    expect(of(p2wpkh(secp256k1.getPublicKey(new Uint8Array(32).fill(1)), { bech32: 'tb', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef }).address!)[0]).toMatch(/^[mn]/);
  });
  it('cannot for addresses that do not show a key hash', () => {
    for (const a of [WRAPPED, 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3']) expect(of(a)).toEqual([]);
  });
  const unspent = stats({ funded_txo_count: 1, funded_txo_sum: 1000 });
  it('a spend from one exposes the other', () => {
    const r = classifyExposure('P2WPKH', unspent, undefined, { sameKey: [{ address: LEGACY, spent: true }, { address: WRAPPED, spent: false }] });
    expect(r).toMatchObject({ exposure: 'exposed', everSpent: false, reusedWithBalance: false, balance: 1000 });
    expect(r.reason).toContain(LEGACY);
  });
  it('no spend anywhere leaves it unexposed', () => {
    expect(classifyExposure('P2WPKH', unspent, undefined, { sameKey: [{ address: LEGACY, spent: false }] }).exposure).toBe('not-exposed');
  });
});

describe('the script a spend revealed', () => {
  const priv = (n: number) => new Uint8Array(32).fill(n);
  const pub = (n: number) => secp256k1.getPublicKey(priv(n), true);
  /** A signed spend from `pay`, in the shape mempool.space reports it. */
  function spend(pay: any) {
    const prev = new Transaction();
    prev.addInput({ txid: 'aa'.repeat(32), index: 0, witnessUtxo: { script: p2wpkh(pub(9)).script, amount: 20_000n } });
    prev.addOutput({ script: pay.script, amount: 10_000n });
    prev.sign(priv(9)); prev.finalize();
    const tx = new Transaction();
    tx.addInput({ ...pay, txid: prev.id, index: 0, nonWitnessUtxo: prev.extract() });
    tx.addOutput({ script: p2wpkh(pub(9)).script, amount: 9_000n });
    tx.sign(priv(1)); tx.finalize();
    return { ...summarise(decodeTx(tx.toPSBT()), true).tx, txid: tx.id };
  }
  const single = p2sh(p2wpkh(pub(1)));
  const ms = p2ms(1, [pub(1), pub(2), pub(3)]);
  it('one key in wrapped SegWit', () => {
    const tx = spend(single);
    expect(revealedScript([tx], single.address!)).toEqual({ kind: 'single-key', keys: 1, txid: tx.txid });
  });
  it.each([['P2SH', p2sh(ms)], ['P2WSH', p2wsh(ms)], ['P2WSH in P2SH', p2sh(p2wsh(ms))]])('multisig, %s', (_, pay) => {
    expect(revealedScript([spend(single), spend(pay)], pay.address!)).toMatchObject({ kind: 'multisig', m: 1, keys: 3 });
  });
  const other = (script: string, witness: string[]) => [{ txid: 'bb'.repeat(32), vin: [{ txid: '', vout: 0, sequence: 0, is_coinbase: false, scriptsig: '', witness: [...witness, script], prevout: { scriptpubkey: '', scriptpubkey_type: 'v0_p2wsh', scriptpubkey_address: 'X', value: 1 } }] }];
  it('other scripts: counts the keys in and next to it', () => {
    const key = hex.encode(pub(1)), key2 = hex.encode(pub(2));
    expect(revealedScript(other(`6321${key}67029000b27521${key2}68ac`, ['3044', '01']), 'X')).toMatchObject({ kind: 'keys', keys: 2 });
    expect(revealedScript(other(`76a914${'11'.repeat(20)}88ac`, ['3044', key]), 'X')).toMatchObject({ kind: 'keys', keys: 1 });
    expect(revealedScript(other('a820' + '11'.repeat(32) + '87', ['22'.repeat(32)]), 'X')).toMatchObject({ kind: 'no-keys', keys: 0 });
  });
  it('nothing if the address was not spent from', () => expect(revealedScript([spend(single)], 'someone else')).toBeNull());
  it('is explained', () => {
    const spent = stats({ funded_txo_count: 1, funded_txo_sum: 1, spent_txo_count: 1, spent_txo_sum: 1 });
    const say = (revealed: any) => classifyExposure('P2WSH', spent, undefined, { revealed: { txid: '', ...revealed } });
    expect(say({ kind: 'multisig', m: 2, keys: 3 })).toMatchObject({ exposure: 'exposed', reason: expect.stringMatching(/2-of-3 .* all 3 public keys .* break 2 of them/) });
    expect(say({ kind: 'single-key', keys: 1 }).exposure).toBe('exposed');
    expect(say({ kind: 'no-keys', keys: 0 }).exposure).toBe('not-applicable');
    expect(classifyExposure('P2WSH', spent, undefined, { revealed: null }).exposure).toBe('depends');
  });
});
