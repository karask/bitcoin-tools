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
