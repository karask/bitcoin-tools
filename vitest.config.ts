import { defineConfig } from 'vitest/config';

// Unit tests only: they run without a network. Browser tests live in e2e/ and run with Playwright.
export default defineConfig({ test: { include: ['tests/**/*.test.ts'] } });
