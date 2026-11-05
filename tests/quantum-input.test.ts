import { describe, it, expect } from 'vitest';
import {
  isRawPubkey, detectForeign, badAddressCard, wrongNetworkCard, lookupFailedCard,
  needsChainHistory, decodeAddress,
} from '../src/lib/quantum-input';

describe('raw public key detection', () => {
  it('accepts compressed 02/03 + 64 hex (66 chars)', () => {
    expect(isRawPubkey('02' + '11'.repeat(32))).toBe(true);
    expect(isRawPubkey('03' + 'aa'.repeat(32))).toBe(true);
  });
  it('accepts uncompressed 04 + 128 hex (130 chars)', () => {
    expect(isRawPubkey('04' + '11'.repeat(64))).toBe(true);
  });
  it('rejects short/wrong prefixes', () => {
    expect(isRawPubkey('01' + '11'.repeat(32))).toBe(false);
    expect(isRawPubkey('02' + '11'.repeat(31))).toBe(false);
    expect(isRawPubkey('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4')).toBe(false);
  });
});

describe('foreign / bad input cards — never a bare "Can\'t tell"', () => {
  it('names Lightning invoices', () => {
    const c = detectForeign('lnbc1pvjluezpp5qqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqqqsyqcyq5rqwzqfqypqdpl2pkx2ctnv5sxxmmwwd5kgetjypeh2ursdae8g6twvus8g6rfwvs8qun0dfjkxaq8rkx3yf5tcsyz3d73gafnh3cax9rn449d9p5uxz9ezhhypd0elx87sjx9tyzqaul2xyz');
    expect(c?.title).toMatch(/Lightning/i);
    expect(c?.title).not.toMatch(/^Can.?t tell$/i);
  });
  it('names Ethereum 0x addresses', () => {
    const c = detectForeign('0x742d35Cc6634C0532925a3b844Bc454e4438f44e');
    expect(c?.title).toMatch(/Ethereum/i);
  });
  it('checksum typo → specific title', () => {
    const bad = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t5'; // last char flipped
    const d = decodeAddress(bad);
    expect(d.valid).toBe(false);
    if (d.valid) return;
    const c = badAddressCard(bad, d);
    expect(c.title).toMatch(/checksum/i);
    expect(c.title).not.toMatch(/^Can.?t tell$/i);
    expect(c.paragraphs.join(' ')).toMatch(/typo/i);
  });
  it('mixed-case bc1 → called out', () => {
    const bad = 'bc1qW508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4';
    const d = decodeAddress(bad);
    expect(d.valid).toBe(false);
    if (d.valid) return;
    const c = badAddressCard(bad, d);
    expect(c.title).toMatch(/upper and lower case/i);
  });
  it('unusual Base58 char 0/O/I/l → called out', () => {
    const bad = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAM0'; // trailing 0 invalid in base58 alphabet for addresses... actually 0 is never in alphabet
    const d = decodeAddress(bad);
    expect(d.valid).toBe(false);
    if (d.valid) return;
    const c = badAddressCard(bad, d);
    expect(c.title + c.paragraphs.join(' ')).toMatch(/character|never|0|O|I|l|typo/i);
    expect(c.title).not.toMatch(/^Can.?t tell$/i);
  });
  it('random junk → "isn\'t a Bitcoin address"', () => {
    const d = decodeAddress('notabitcoinaddrxxx');
    expect(d.valid).toBe(false);
    if (d.valid) return;
    const c = badAddressCard('notabitcoinaddrxxx', d);
    expect(c.title).toMatch(/isn.?t a Bitcoin address/i);
  });
});

describe('wrong network (quantum-specific copy)', () => {
  it('testnet addr on mainnet', () => {
    const c = wrongNetworkCard('testnet/signet', 'mainnet');
    expect(c.title).toMatch(/testnet\/signet/i);
    expect(c.paragraphs.join(' ')).toMatch(/only matters for real \(mainnet\) coins/i);
    expect(c.title).not.toMatch(/^Can.?t tell$/i);
  });
  it('mainnet addr on signet', () => {
    const c = wrongNetworkCard('mainnet', 'signet');
    expect(c.title).toMatch(/mainnet/i);
    expect(c.paragraphs.join(' ')).toMatch(/Signet|mainnet/i);
  });
});

describe('lookup failure', () => {
  it('uses "Can\'t check right now", not bare Can\'t tell', () => {
    const c = lookupFailedCard('mempool.space returned an error (503)');
    expect(c.state).toBe('cant-check');
    expect(c.title).toBe("Can't check right now");
    expect(c.paragraphs.join(' ')).toMatch(/mempool\.space/i);
  });
});

describe('needsChainHistory', () => {
  it('Taproot does NOT need mempool (key is in the address)', () => {
    expect(needsChainHistory('P2TR')).toBe(false);
    expect(needsChainHistory('P2A')).toBe(false);
    expect(needsChainHistory('future-segwit')).toBe(false);
  });
  it('hash-based types do', () => {
    expect(needsChainHistory('P2PKH')).toBe(true);
    expect(needsChainHistory('P2WPKH')).toBe(true);
    expect(needsChainHistory('P2SH')).toBe(true);
    expect(needsChainHistory('P2WSH')).toBe(true);
  });
});
