import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// karask.github.io redirects to the user-site custom domain kkarasavvas.com.
// When a dedicated custom domain is configured, set SITE to it and BASE to '/'.
export default defineConfig({
  site: process.env.SITE || 'https://kkarasavvas.com',
  base: process.env.BASE || '/bitcoin-tools',
  trailingSlash: 'always',
  // Keep every script and font in its own file: the content security policy allows no inline scripts.
  vite: { build: { assetsInlineLimit: 0 } },
  // The payment tracker was merged into the stuck-transaction page: see src/pages/tools/bitcoin-payment-tracker.astro.
  integrations: [sitemap({ filter: (page) => !page.includes('/bitcoin-payment-tracker/') })],
});
