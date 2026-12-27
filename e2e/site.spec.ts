import AxeBuilder from '@axe-core/playwright';
import { TOOLS } from '../src/lib/tools';
import { ADDR, TXID, expect, test } from './fixtures';

const PAGES = ['', 'about/', 'privacy/', ...TOOLS.map((t) => `tools/${t.slug}/`)];

test.describe('every page', () => {
  for (const path of PAGES) {
    test(path || 'home', async ({ page }, info) => {
      // Dark is the default; the phone run covers the light theme.
      if (info.project.name === 'phone') await page.addInitScript(() => localStorage.setItem('theme', 'light'));
      await page.goto(path);
      // The name in the header is a logo, which the contrast rules exempt.
      const { violations } = await new AxeBuilder({ page }).exclude('.brand').analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`)).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 'no sideways scrolling').toBeLessThanOrEqual(0);
    });
  }
});

test('a long address in a result wraps', async ({ page }) => {
  await page.goto('tools/bitcoin-message-verifier/');
  await page.fill('#v-addr', 'bc1ppv609nr0vr25u07u95waq5lucwfm6tde4nydujnu8npg4q75mr5sxq8lt3');
  await page.fill('#v-msg', 'Hello World');
  await page.fill('#v-sig', 'AUHd69PrJQEv+oKTfZ8l+WROBHuy9HKrbFCJu7U1iK2iiEy1vMU5EfMtjc+VSHM7aU0SDbak5IUZRVno2P5mjSafAQ==');
  await page.click('#v-form button[type=submit]');
  await expect(page.locator('#v-result .verdict')).toBeVisible();
  expect(await page.locator('#v-result .verdict').evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
});

test('the policy blocks code injected into a page', async ({ page }) => {
  await page.goto('');
  const csp = await page.locator('meta[http-equiv=Content-Security-Policy]').getAttribute('content');
  expect(/script-src[^;]*/.exec(csp!)![0]).not.toContain('unsafe');
  expect(await page.locator('script:not([src]):not([type="application/ld+json"])').count()).toBe(1);
});

test('the theme choice is kept', async ({ page }) => {
  await page.goto('');
  await page.click('.theme-btn');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.goto('about/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('tool search opens a tool', async ({ page }) => {
  await page.goto('');
  await page.locator('[data-palette]:visible').first().click();
  await page.fill('#pal-q', 'lightning');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/bitcoin-payment-request-decoder/);
});

test.describe('paste anything', () => {
  test('home page: a txid, and nothing is sent before a tool is chosen', async ({ page, net }) => {
    await page.goto('');
    await page.fill('#paste-q', TXID);
    await expect(page.locator('#paste-result a')).toHaveCount(2);
    expect(net.asked).toEqual([]);
    await page.click('#paste-result a >> nth=0');
    await expect(page.locator('#tx-result')).toContainText('In plain English');
    expect(net.own.filter((u) => u.includes(TXID))).toEqual([]);
  });
  test('home page: Enter opens the first suggestion', async ({ page }) => {
    await page.goto('');
    await page.fill('#paste-q', ADDR);
    await page.press('#paste-q', 'Enter');
    await expect(page.locator('#addr-result')).toContainText('Valid Bitcoin address');
  });
  test('home page: says so when it does not recognise something', async ({ page }) => {
    await page.goto('');
    await page.fill('#paste-q', 'hello');
    await expect(page.locator('#paste-result')).toBeEmpty();
    await page.press('#paste-q', 'Enter');
    await expect(page.locator('#paste-result')).toContainText('We do not recognise that');
  });
  test('search: an address, and back to searching', async ({ page }) => {
    await page.goto('tools/bitcoin-address-checker/');
    await page.locator('[data-palette]:visible').first().click();
    await page.fill('#pal-q', ADDR);
    await expect(page.locator('#pal-found .pal-item')).toHaveCount(4);
    await expect(page.locator('#pal-list .pal-item:visible')).toHaveCount(4);
    // Same page, new value: the dialog closes and the result appears.
    await page.keyboard.press('Enter');
    await expect(page.locator('#palette')).toBeHidden();
    await expect(page.locator('#addr-result')).toContainText('Valid Bitcoin address');
    await page.locator('[data-palette]:visible').first().click();
    await page.fill('#pal-q', 'fee checker');
    await expect(page.locator('#pal-found')).toBeHidden();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/bitcoin-fee-checker/);
  });
  test('search: a seed phrase gets a warning', async ({ page }) => {
    await page.goto('');
    await page.locator('[data-palette]:visible').first().click();
    await page.fill('#pal-q', 'abandon '.repeat(11) + 'about');
    await expect(page.locator('#pal-found')).toContainText('Never type or paste it into any website');
  });
});
