import { getPrices, getHistoricalPrice } from '../lib/api';
import { parseAmount } from '../lib/amount';
import { SATS, esc } from '../lib/format';
import { $, loading, showError, verdict, onSubmit } from './ui';

const f = { sats: $<HTMLInputElement>('#c-sats'), btc: $<HTMLInputElement>('#c-btc'), usd: $<HTMLInputElement>('#c-usd'), eur: $<HTMLInputElement>('#c-eur') };
const status = $('#c-status');
let price = { USD: 0, EUR: 0 };
const warn = document.createElement('p');
warn.className = 'small';
warn.setAttribute('role', 'alert');
status.after(warn);

type Unit = keyof typeof f;
/** The box the user typed in last; the others follow it. */
let source: Unit = 'btc';
function setFrom(src: Unit) {
  source = src;
  const others = (Object.keys(f) as Unit[]).filter((k) => k !== src);
  const show = (values: Partial<Record<Unit, string>>, note = '') => {
    others.forEach((k) => { f[k].value = values[k] ?? ''; });
    warn.textContent = note;
  };
  const a = parseAmount(f[src].value, { whole: src === 'sats' });
  // Never leave an old result next to an amount we could not read.
  if (!a.ok) { show({}, a.empty ? '' : a.error); return; }
  const rate = src === 'usd' ? price.USD : src === 'eur' ? price.EUR : 0;
  if ((src === 'usd' || src === 'eur') && !rate) { show({}, 'The live price has not loaded, so dollars and euros cannot be converted right now. Sats and BTC still work.'); return; }
  const sats = src === 'sats' ? a.value : src === 'btc' ? a.value * SATS : (a.value / rate) * SATS;
  const fiat = (p: number) => (p ? ((sats / SATS) * p).toFixed(2) : '');
  show({ sats: String(Math.round(sats)), btc: (Math.round(sats) / SATS).toFixed(8).replace(/\.?0+$/, ''), usd: fiat(price.USD), eur: fiat(price.EUR) },
    sats > 21e6 * SATS ? 'Note: that is more than 21,000,000 BTC — more bitcoin than will ever exist.' : '');
}
(Object.keys(f) as Unit[]).forEach((k) => f[k].addEventListener('input', () => setFrom(k)));

(async () => {
  try {
    const p = await getPrices();
    price = { USD: p.USD, EUR: p.EUR };
    status.textContent = `1 BTC = $${p.USD.toLocaleString()} = €${p.EUR.toLocaleString()} (mempool.space, ${new Date(p.time * 1000).toLocaleTimeString()}). 1 sat = 0.00000001 BTC.`;
    setFrom(source);
  } catch (e) { status.textContent = 'Live price unavailable — sats/BTC conversion still works.'; }
})();

const hForm = $<HTMLFormElement>('#h-form');
const hDate = $<HTMLInputElement>('#h-date');
const hAmt = $<HTMLInputElement>('#h-amt');
const hOut = $('#h-result');
hDate.max = new Date().toISOString().slice(0, 10);
onSubmit(hForm, async () => {
  if (!hDate.value) return;
  const amount = parseAmount(hAmt.value);
  if (!amount.ok && !amount.empty) { hOut.innerHTML = verdict('bad', 'Check the amount', `<p>${esc(amount.error)}</p>`); return; }
  const btc = amount.ok ? amount.value : 1; // left empty: the price of one bitcoin
  const ts = Math.floor(Date.parse(hDate.value + 'T12:00:00Z') / 1000);
  loading(hOut, 'Looking up the price…');
  try {
    const p = await getHistoricalPrice(ts);
    if (!p || (!p.USD && !p.EUR)) { hOut.innerHTML = '<p>No price data for that date. Bitcoin had no meaningful market price before mid-2010.</p>'; return; }
    const d = new Date(p.time * 1000).toISOString().slice(0, 10);
    const money = (v: number, cur: 'USD' | 'EUR') => v ? new Intl.NumberFormat('en-US', { style: 'currency', currency: cur, maximumFractionDigits: 2 }).format(v) : '—';
    const row = (label: string, usd: number, eur: number, strong = false) =>
      `<tr${strong ? ' class="hl"' : ''}><td>${label}</td><td class="num">${money(usd, 'USD')}</td><td class="num">${money(eur, 'EUR')}</td></tr>`;
    const amt = `${btc.toLocaleString('en-US', { maximumFractionDigits: 8 })} BTC`;
    hOut.innerHTML = `<table class="price-table"><thead><tr><th></th><th class="num">USD</th><th class="num">EUR</th></tr></thead><tbody>
      ${row(`1 BTC on ${d}`, p.USD, p.EUR)}
      ${btc !== 1 ? row(`${amt} on ${d}`, btc * p.USD, btc * p.EUR, true) : ''}
      ${price.USD ? row(`${amt} today`, btc * price.USD, btc * price.EUR, true) : ''}
    </tbody></table><p class="small muted">Dates are UTC. Daily reference price from mempool.space; actual exchange prices varied during the day and between exchanges.</p>`;
  } catch (e) { showError(hOut, e); }
});
