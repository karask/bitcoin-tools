# Bitcoin Tools

Simple, private Bitcoin tools that explain every result in plain English.

**Live:** https://kkarasavvas.com/bitcoin-tools/ (karask.github.io/bitcoin-tools redirects here)

| Tool | What it does |
|---|---|
| [Address checker](https://kkarasavvas.com/bitcoin-tools/tools/bitcoin-address-checker/) | Local validation: network, type, checksum/typo, bech32 vs bech32m |
| [Quantum exposure checker](https://kkarasavvas.com/bitcoin-tools/tools/bitcoin-quantum-exposure-checker/) | Whether an address's public key is revealed on-chain, by itself, by another address of the same key, or in a spent script |
| [Transaction explainer](https://kkarasavvas.com/bitcoin-tools/tools/bitcoin-transaction-explainer/) | Plain-English summary of any txid |
| [PSBT & transaction decoder](https://kkarasavvas.com/bitcoin-tools/tools/bitcoin-psbt-decoder/) | What a PSBT (v0, v2) or raw transaction would do, before you sign it: payments, change, fee, signatures, risks |
| [Payment status & stuck tx](https://kkarasavvas.com/bitcoin-tools/tools/stuck-bitcoin-transaction/) | Has it landed? txid or address status; wait / RBF / CPFP with target fees |
| [Converter](https://kkarasavvas.com/bitcoin-tools/tools/sats-btc-converter/) | sats / BTC / USD / EUR, live and historical |
| [Receive address QR](https://kkarasavvas.com/bitcoin-tools/tools/bitcoin-qr-code-generator/) | BIP-21 payment link + QR from an address |
| [Payment request decoder](https://kkarasavvas.com/bitcoin-tools/tools/bitcoin-payment-request-decoder/) | Decode bitcoin: URIs and Lightning BOLT11 invoices |
| [Fee checker](https://kkarasavvas.com/bitcoin-tools/tools/bitcoin-fee-checker/) | Fee rates for ~10 min / ~1 h / ~1 day, total cost in sats, USD, EUR |
| [Message verifier](https://kkarasavvas.com/bitcoin-tools/tools/bitcoin-message-verifier/) | Check a signed message against an address: BIP-137 / Electrum and BIP-322 (single key, Taproot key path, SegWit multisig) |

The box on the home page and the ⌘K search also take a pasted address, transaction ID, invoice, payment link, PSBT, raw transaction or block-explorer link, say what it is and offer the tools that fit (`src/lib/identify.ts`).

## Privacy stance

- Static site: no backend, no analytics, no cookies, no third-party scripts.
- Never asks for keys or seeds.
- Address validation runs locally. Live data (fees, prices, txids, and addresses only where a tool needs them) is fetched by your browser directly from the public [mempool.space](https://mempool.space) API, only when needed. See `/privacy/`.

## Development

```sh
npm install
npm run dev     # http://localhost:4321/bitcoin-tools/
npm test        # vitest unit tests (BIP-173/350 vectors, RBF, CPFP, fee math, quantum classification, BIP-322 vectors)
npm run check   # type check, .astro files included
npm run build   # static output in dist/
npm run test:e2e  # Playwright tests against dist/, so build first (once: npx playwright install chromium)
```

Needs Node 22.23.4 or newer. The browser tests answer for mempool.space themselves (`e2e/fixtures.ts`) and fail if a page contacts any other host, breaks the content security policy, scrolls sideways on a phone or has an accessibility problem axe can detect.

Pure logic lives in `src/lib/` (tested); small client-side scripts in `src/scripts/`; pages in `src/pages/`; shared UI (toolbox sidebar, ⌘K search, hero art, icons) in `src/components/`.

To add a tool, add an entry to `TOOLS` in `src/lib/tools.ts` (order and category matter) and create its page in `src/pages/tools/`. It then appears in the toolbox sidebar and the ⌘K search automatically.

Deployment: pushing to `main` runs the same checks as a pull request and deploys to GitHub Pages (`.github/workflows/deploy.yml`).
For a custom domain, build with `SITE=https://example.com BASE=/` and add `public/CNAME`.

## License

MIT © Kostas Karasavvas
