import { ADDR, TEST_ADDR, TIP, TXID, expect, makeTx, test } from './fixtures';

const tool = (slug: string) => `tools/${slug}/`;

test.describe('amounts', () => {
  test('QR: a decimal comma is a decimal comma', async ({ page }) => {
    await page.goto(tool('bitcoin-qr-code-generator'));
    await page.fill('#qr-addr', ADDR);
    await page.fill('#qr-amount', '0,0015');
    await expect(page.locator('#qr-uri')).toHaveText(`bitcoin:${ADDR}?amount=0.0015`);
    await expect(page.locator('#qr-result')).toContainText('150,000 sats');
  });
  test('QR: an amount that can be read two ways makes no code', async ({ page }) => {
    await page.goto(tool('bitcoin-qr-code-generator'));
    await page.fill('#qr-addr', ADDR);
    await page.fill('#qr-amount', '1,234');
    await expect(page.locator('#qr-result')).toContainText('can be read two ways');
    await expect(page.locator('#qr-img')).toHaveCount(0);
  });
  test('QR: compact mode only for a bare address', async ({ page }) => {
    await page.goto(tool('bitcoin-qr-code-generator'));
    await page.fill('#qr-addr', ADDR);
    await page.selectOption('#qr-upper', 'on');
    await expect(page.locator('#qr-uri')).toHaveText(`BITCOIN:${ADDR.toUpperCase()}`);
    await page.fill('#qr-amount', '0.0015');
    await expect(page.locator('#qr-uri')).toHaveText(`bitcoin:${ADDR}?amount=0.0015`);
    await expect(page.locator('#qr-result')).toContainText('Compact mode was skipped');
  });
  test('QR: the price is fetched only for a fiat unit', async ({ page, net }) => {
    await page.goto(tool('bitcoin-qr-code-generator'));
    await page.fill('#qr-addr', ADDR);
    await page.fill('#qr-amount', '40');
    expect(net.asked).toEqual([]);
    await page.selectOption('#qr-unit', 'usd');
    await expect(page.locator('#qr-uri')).toHaveText(`bitcoin:${ADDR}?amount=0.0005`);
    expect(net.asked).toEqual(['/api/v1/prices']);
  });
  test('converter follows the box you type in', async ({ page }) => {
    await page.goto(tool('sats-btc-converter'));
    await expect(page.locator('#c-usd')).toHaveValue('80000.00');
    await page.fill('#c-btc', '0,5');
    await expect(page.locator('#c-sats')).toHaveValue('50000000');
    await expect(page.locator('#c-eur')).toHaveValue('37000.00');
    await page.fill('#c-btc', '1,234');
    await expect(page.locator('[role=alert]')).toContainText('can be read two ways');
    await expect(page.locator('#c-sats')).toHaveValue('');
    await page.fill('#c-sats', '100.000');
    await expect(page.locator('#c-btc')).toHaveValue('0.001');
  });
});

test.describe('address checker', () => {
  test('valid, mistyped and foreign input', async ({ page, net }) => {
    await page.goto(tool('bitcoin-address-checker'));
    const check = async (v: string) => { await page.fill('#addr-input', v); await page.click('#addr-form button[type=submit]'); };
    const result = page.locator('#addr-result');
    await check(ADDR); await expect(result).toContainText('Valid Bitcoin address');
    await check(ADDR.replace('5l', '51')); await expect(result).toContainText('The character "1" can never appear');
    await check('0x742d35Cc6634C0532925a3b844Bc454e4438f44e'); await expect(result).toContainText('Ethereum');
    await check('abandon '.repeat(11) + 'about'); await expect(result).toContainText('Never type or paste it into any website');
    expect(net.asked).toEqual([]);
  });
});

test.describe('message verifier', () => {
  test('accepts a valid signature and explains a wrong one', async ({ page, net }) => {
    await page.goto(tool('bitcoin-message-verifier'));
    await page.fill('#v-addr', '1PMycacnJaSqwwJqjawXBErnLsZ7RkXUAs');
    await page.fill('#v-msg', 'vires is numeris');
    await page.fill('#v-sig', 'H8JawPtQOrybrSP1WHQnQPr67B9S3qrxBrl1mlzoTJOSHEpmnF7D3+t+LX0Xei9J20B5AIdPbeL3AaTBZ4N3bY0=');
    await page.click('#v-form button[type=submit]');
    await expect(page.locator('#v-result')).toContainText('Signature matches this address');
    await page.fill('#v-msg', 'vires in numeris');
    await page.click('#v-form button[type=submit]');
    await expect(page.locator('#v-result')).toContainText('Signature does not match this address');
    expect(net.asked).toEqual([]);
  });
});

test.describe('message verifier, BIP-322', () => {
  test('checks a Taproot signature locally', async ({ page, net }) => {
    await page.goto(tool('bitcoin-message-verifier'));
    await page.fill('#v-addr', 'bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3');
    await page.fill('#v-msg', 'Hello World');
    await page.fill('#v-sig', 'AUHd69PrJQEv+oKTfZ8l+WROBHuy9HKrbFCJu7U1iK2iiEy1vMU5EfMtjc+VSHM7aU0SDbak5IUZRVno2P5mjSafAQ==');
    await page.click('#v-form button[type=submit]');
    await expect(page.locator('#v-result .verdict.ok')).toContainText('Signature matches this address');
    await page.fill('#v-msg', 'Hello world');
    await page.click('#v-form button[type=submit]');
    await expect(page.locator('#v-result .verdict.bad')).toContainText('Signature does not match this address');
    expect(net.asked).toEqual([]);
  });
});

test.describe('quantum exposure', () => {
  // One key as bc1q…, 1… and 3….
  const SEGWIT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', LEGACY = '1BgGZ9tcN4rm9KBzDn7KprQz87SZ26SAMH', WRAPPED = '3JvL6Ymt8MVWiCNHC7oWU6nLeHNJKLZGLN';
  const none = { funded_txo_count: 0, funded_txo_sum: 0, spent_txo_count: 0, spent_txo_sum: 0, tx_count: 0 };
  const stats = (address: string, received: number, spent: number) => ({ [`/address/${address}`]: { address, mempool_stats: none, chain_stats: { ...none, funded_txo_count: 1, funded_txo_sum: received, spent_txo_count: spent ? 1 : 0, spent_txo_sum: spent } } });
  const check = async (page: import('@playwright/test').Page, address: string) => {
    await page.goto(tool('bitcoin-quantum-exposure-checker'));
    await page.fill('#q-input', address);
    await page.click('#q-form button[type=submit]');
  };
  const card = '#q-result .verdict';

  test('a key revealed through another address of the same key', async ({ page, net }) => {
    net.serve({ ...stats(SEGWIT, 50_000, 0), ...stats(LEGACY, 1_000, 1_000), ...stats(WRAPPED, 0, 0) });
    await check(page, SEGWIT);
    await expect(page.locator(card)).toHaveAttribute('data-state', 'exposed');
    await expect(page.locator(card)).toContainText(`the same public key also controls ${LEGACY}`);
    await expect(page.locator('#q-result')).toContainText('Consider moving these funds');
  });
  test('says which addresses it looked at, and which it could not', async ({ page, net }) => {
    net.serve({ ...stats(SEGWIT, 50_000, 0), ...stats(LEGACY, 0, 0), ...stats(WRAPPED, 0, 0) });
    await check(page, SEGWIT);
    await expect(page.locator(card)).toHaveAttribute('data-state', 'not-exposed');
    await expect(page.locator(card)).toContainText('Neither has been spent from');
    expect(net.asked).toEqual([SEGWIT, LEGACY, WRAPPED].map((a) => `/api/address/${a}`));
    net.serve({ [`/address/${WRAPPED}`]: 500 });
    await page.click('#q-form button[type=submit]');
    await expect(page.locator(card)).toContainText('One thing is missing');
    await expect(page.locator(card)).toContainText(WRAPPED);
  });
  test('reads the script of a spent 3… address', async ({ page, net }) => {
    const vin = { txid: 'cd'.repeat(32), vout: 0, sequence: 0, is_coinbase: false, scriptsig: '160014751e76e8199196d454941c45d1b3a323f1433bd6', witness: ['30', '02'], prevout: { scriptpubkey: '', scriptpubkey_type: 'p2sh', scriptpubkey_address: WRAPPED, value: 1 } };
    net.serve({ ...stats(WRAPPED, 5_000, 1_000), [`/address/${WRAPPED}/txs`]: [makeTx({ vin: [vin] })] });
    await check(page, WRAPPED);
    await expect(page.locator(card)).toContainText('wrapped SegWit address with a single key');
  });
});

test.describe('fees', () => {
  test('keeps fractions of a sat', async ({ page, net }) => {
    net.serve({ '/v1/fees/precise': { fastestFee: 1.501, halfHourFee: 0.5, hourFee: 0.183, economyFee: 0.183, minimumFee: 0.183 } });
    await page.goto(tool('bitcoin-fee-checker'));
    await expect(page.locator('#fee-result')).toContainText('0.183 sat/vB');
    await expect(page.locator('#fee-result')).toContainText('26 sats');
    await expect(page.locator('#fee-result')).toContainText('some wallets will not let you go below 1');
  });
});

test.describe('transactions', () => {
  test('explains a transaction, and a lookup never reaches our own web host', async ({ page, net }) => {
    await page.goto(tool('bitcoin-transaction-explainer'));
    await page.fill('#tx-input', TXID);
    await page.click('#tx-form button[type=submit]');
    await expect(page.locator('#tx-result')).toContainText('not yet confirmed');
    await page.click('text=Is it stuck?');
    await expect(page.locator('#stuck-result')).toContainText('paying less than the current market rate');
    await page.click('text=Build the CPFP transaction below');
    await expect(page.locator('#cpfp-build')).toBeVisible();
    expect(net.own.filter((u) => u.includes(TXID))).toEqual([]);
  });
  test('old ?q= links still work and are cleaned up', async ({ page }) => {
    await page.goto(tool('bitcoin-transaction-explainer') + `?q=${TXID}`);
    await expect(page.locator('#tx-result')).toContainText('In plain English');
    expect(new URL(page.url()).search).toBe('');
    expect(new URL(page.url()).hash).toBe(`#q=${TXID}`);
  });
  test('the selected network survives every link', async ({ page, net }) => {
    net.serve({ [`/address/${TEST_ADDR}/txs`]: [makeTx({ vout: [{ scriptpubkey: '', scriptpubkey_type: 'v0_p2wpkh', scriptpubkey_address: TEST_ADDR, value: 1234 }] })] });
    await page.goto(tool('bitcoin-transaction-explainer') + `?network=signet#q=${TXID}`);
    await page.click('text=Is it stuck?');
    await expect(page.locator('#net-select')).toHaveValue('signet');
    await expect(page.locator('#stuck-result')).toContainText('market rate');
    await page.fill('#stuck-txid', TEST_ADDR);
    await page.click('#stuck-form button[type=submit]');
    await page.click(`a[href="#q=${TXID}"]`);
    await expect(page.locator('#stuck-result')).toContainText('market rate');
    expect(net.asked.length).toBeGreaterThan(0);
    expect(net.asked.filter((p) => !p.startsWith('/signet/api/'))).toEqual([]);
  });
  test('an address in capitals finds its payments', async ({ page, net }) => {
    net.serve({ [`/address/${ADDR}/txs`]: [makeTx({ status: { confirmed: true, block_height: TIP - 5, block_time: 1_798_000_000 } })] });
    await page.goto(tool('stuck-bitcoin-transaction'));
    await page.fill('#stuck-txid', ADDR.toUpperCase());
    await page.click('#stuck-form button[type=submit]');
    await expect(page.locator('#stuck-result')).toContainText('landed');
    await expect(page.locator('#stuck-result')).toContainText('50,000 sats');
  });
});

test.describe('CPFP builder', () => {
  const load = async (page: import('@playwright/test').Page) => {
    await page.goto(tool('stuck-bitcoin-transaction') + `#cpfp=${TXID}`);
    await page.fill('#cpfp-dest', ADDR);
    await page.selectOption('#cpfp-speed', 'custom');
    await page.fill('#cpfp-custom', '10');
    await page.click('#cpfp-build button[type=submit]');
  };
  test('builds a PSBT', async ({ page }) => {
    await load(page);
    // 10 sat/vB × (141 + 110) vB − 141 sats already paid
    await expect(page.locator('#cpfp-result')).toContainText('Fee 2,369 sats');
    await expect(page.locator('#cpfp-psbt')).toHaveValue(/^cHNidP/);
    // The decoder, which reads the file on its own, must come to the same answer.
    await page.click('text=See what it does in the PSBT decoder');
    await expect(page.locator('#psbt-result .verdict').first()).toContainText('fee of 2,369 sats');
    await expect(page.locator('#psbt-result .verdict.bad')).toHaveCount(0);
  });
  test('a well-paying ancestor does not pass for a healthy payment', async ({ page, net }) => {
    net.serve({ [`/v1/cpfp/${TXID}`]: { ancestors: [{ txid: 'ef'.repeat(32), fee: 50_000, weight: 2000 }], effectiveFeePerVsize: 1 } });
    await load(page);
    await expect(page.locator('#cpfp-result')).toContainText('Fee 2,369 sats');
    await expect(page.locator('#cpfp-result')).toContainText('(was 1 sat/vB)');
  });
  test('refuses when the ancestors cannot be loaded', async ({ page, net }) => {
    net.serve({ [`/v1/cpfp/${TXID}`]: 500 });
    await page.goto(tool('stuck-bitcoin-transaction') + `#cpfp=${TXID}`);
    await expect(page.locator('#cpfp-step2')).toContainText('no PSBT built');
  });
  test('a version 3 parent gets a version 3 child', async ({ page, net }) => {
    net.serve({ [`/tx/${TXID}`]: makeTx({ version: 3 }) });
    await load(page);
    await page.click('#cpfp-result summary');
    await expect(page.locator('#cpfp-result')).toContainText('3 (TRUC, to match the stuck transaction)');
  });
});

test.describe('PSBT decoder', () => {
  // The two examples on the page: 100,000 sats to ADDR and change, from a coin of 250,000 sats.
  const GOOD = 'cHNidP8BAHECAAAAAfpeumDntIxO4plEnHHXZifF/uKNsLXQ10/0QlguLnhjAAAAAAD9////AqCGAQAAAAAAFgAU6N8BjH4ybMJT+qx+Rs3FHmhULEIvRwIAAAAAABYAFPA3dmp20orfIsPrqg1oJem5VGt66CwOAAABAR+Q0AMAAAAAABYAFBwXcO0X2fOgMTj67xYHjxqCLronIgYCBZt0qW+mdmaJjWWAJrdxF4TxmnUgMBu0lNvmTemFHEkYXJ4ijVQAAIAAAACAAAAAgAAAAAAHAAAAAAAiAgJQZAZkUAFp1PHWB9a+RILvYbkGA2RqAp3wRCIciRZ6bhhcniKNVAAAgAAAAIAAAACAAQAAAAMAAAAA';
  const RISKY = 'cHNidP8BAHECAAAAAfpeumDntIxO4plEnHHXZifF/uKNsLXQ10/0QlguLnhjAAAAAAD9////AqCGAQAAAAAAFgAU6N8BjH4ybMJT+qx+Rs3FHmhULEKPwAAAAAAAABYAFPA3dmp20orfIsPrqg1oJem5VGt66CwOAAABAR+Q0AMAAAAAABYAFBwXcO0X2fOgMTj67xYHjxqCLronAQMEAgAAACIGAgWbdKlvpnZmiY1lgCa3cReE8Zp1IDAbtJTb5k3phRxJGFyeIo1UAACAAAAAgAAAAIAAAAAABwAAAAAAIgICUGQGZFABadTx1gfWvkSC72G5BgNkagKd8EQiHIkWem4YXJ4ijVQAAIAAAACAAAAAgAEAAAADAAAAAA==';
  // The first payment between people, 10 BTC from Satoshi to Hal Finney.
  const HAL = '0100000001c997a5e56e104102fa209c6a852dd90660a20b2d9c352423edce25857fcd3704000000004847304402204e45e16932b8af514961a1d3a1a25fdf3f4f7732e9d624c6c61548ab5fb8cd410220181522ec8eca07de4860a4acdd12909d831cc56cbbac4622082221a8768d1d0901ffffffff0200ca9a3b00000000434104ae1a62fe09c5f51b13905f07f06b99a2f7159b2225f374cd378d71302fa28414e7aab37397f554a7df5f142c21c1b7303b8a0626f1baded5c72a704f7e6cd84cac00286bee0000000043410411db93e1dcdb8a016b49840f8c53bc1eb68a382e97b1482ecad7b148a6909a5cb2e0eaddfb84ccf9744464f82e160bfa9b8b64f9d4c03f999b8643f656b412a3ac00000000';
  const HAL_COIN = '0437cd7f8525ceed2324359c2d0ba26006d92d856a9c20fa0241106ee5a597c9';
  const SATOSHI = '410411db93e1dcdb8a016b49840f8c53bc1eb68a382e97b1482ecad7b148a6909a5cb2e0eaddfb84ccf9744464f82e160bfa9b8b64f9d4c03f999b8643f656b412a3ac';
  const url = 'tools/bitcoin-psbt-decoder/';

  test('says who gets what, without asking anyone', async ({ page, net }) => {
    await page.goto(url);
    await page.fill('#psbt-input', GOOD);
    await page.click('#psbt-form button[type=submit]');
    const first = page.locator('#psbt-result .verdict').first();
    await expect(first).toContainText('If this gets signed, it sends 100,000 sats');
    await expect(first).toContainText(ADDR);
    await expect(first).toContainText('149,295 sats (0.00149295 BTC) come back to');
    await expect(first).toContainText('fee of 705 sats, about 5 sat/vB');
    await expect(first).toContainText('Nobody has signed it yet');
    await expect(page.locator('#psbt-result .verdict.bad')).toHaveCount(0);
    expect(net.asked).toEqual([]);
  });
  test('puts the dangers first', async ({ page }) => {
    await page.goto(url);
    await page.click('text=one you should not sign');
    const bad = page.locator('#psbt-result .verdict.bad');
    await expect(bad).toHaveCount(2);
    await expect(bad.nth(0)).toContainText('would not protect where the money goes');
    await expect(bad.nth(1)).toContainText('The fee is extremely high');
    await expect(page.locator('#psbt-result .verdict').first()).toHaveClass(/bad/);
  });
  test('opens a .psbt file', async ({ page }) => {
    await page.goto(url);
    await page.setInputFiles('#psbt-file', { name: 'payment.psbt', mimeType: 'application/octet-stream', buffer: Buffer.from(GOOD, 'base64') });
    await expect(page.locator('#psbt-result')).toContainText('it sends 100,000 sats');
    await expect(page.locator('#psbt-input')).toHaveValue(GOOD);
  });
  test('looks up the fee of a raw transaction only when asked', async ({ page, net }) => {
    net.serve({ [`/tx/${HAL_COIN}`]: makeTx({ txid: HAL_COIN, vout: [{ scriptpubkey: SATOSHI, scriptpubkey_type: 'p2pk', value: 50e8 }] }) });
    await page.goto(url);
    await page.fill('#psbt-input', HAL);
    await page.click('#psbt-form button[type=submit]');
    await expect(page.locator('#psbt-result')).toContainText('The fee is unknown');
    expect(net.asked).toEqual([]);
    await page.click('#psbt-lookup button');
    await expect(page.locator('#psbt-result')).toContainText('The miner gets a fee of 0 sats');
    await expect(page.locator('#psbt-lookup')).toHaveCount(0);
    expect(net.asked).toEqual([`/api/tx/${HAL_COIN}`]);
  });
  test('catches a file that lies about an amount', async ({ page, net }) => {
    await page.goto(url);
    await page.fill('#psbt-input', GOOD);
    await page.click('#psbt-form button[type=submit]');
    await page.click('#psbt-lookup button');
    await expect(page.locator('#psbt-result .verdict.warn')).toContainText('Not every amount could be looked up');
    net.serve({ [net.asked[0].replace('/api', '')]: makeTx({ vout: [{ scriptpubkey: `0014${'11'.repeat(20)}`, scriptpubkey_type: 'v0_p2wpkh', value: 9_000_000 }] }) });
    await page.click('#psbt-lookup button');
    await expect(page.locator('#psbt-result .verdict').first()).toContainText('This file contradicts itself');
    await expect(page.locator('#psbt-result .verdict').first()).toContainText('on the blockchain it is 9,000,000 sats');
  });
  test('switching the network keeps the text and changes the addresses', async ({ page }) => {
    await page.goto(url);
    await page.fill('#psbt-input', GOOD);
    await page.click('#psbt-form button[type=submit]');
    await expect(page.locator('#psbt-result')).toContainText(ADDR);
    await page.selectOption('#net-select', 'signet');
    await expect(page.locator('#psbt-result')).toContainText('tb1q');
    await expect(page.locator('#psbt-input')).toHaveValue(GOOD);
    await expect(page.locator('#net-banner')).toBeVisible();
    expect(page.url()).toContain('network=signet');
  });
  test('says what is wrong with other input', async ({ page }) => {
    await page.goto(url);
    await page.fill('#psbt-input', GOOD.slice(0, 100));
    await page.click('#psbt-form button[type=submit]');
    await expect(page.locator('#psbt-result .verdict.bad')).toContainText('cut off');
    await page.fill('#psbt-input', TXID);
    await page.click('#psbt-form button[type=submit]');
    await expect(page.locator('#psbt-result .verdict.bad')).toContainText('transaction ID');
  });
});
