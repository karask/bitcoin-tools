import AxeBuilder from '@axe-core/playwright';
import { TOOLS } from '../src/lib/tools';
import { expect, test } from './fixtures';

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
