import { currentNet } from '../lib/network';
import { TYPE_LABEL, toHex, type AddressInfo } from '../lib/address';
import { getAddress, getAddressTxs } from '../lib/api';
import { classifyExposure, quantumState, revealedScript, sameKeyAddresses, type Findings, type QuantumState } from '../lib/quantum';
import {
  isRawPubkey, detectForeign, badAddressCard, wrongNetworkCard, lookupFailedCard,
  needsChainHistory, decodeAddress, addressFitsNet, type InputCard,
} from '../lib/quantum-input';
import { fmtBtc, esc } from '../lib/format';
import { $, loading, stat, tech, onSubmit, fromLink } from './ui';

const ICON: Record<QuantumState | 'cant-check', string> = {
  exposed: '<path d="M12 3.5 2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  'not-exposed': '<path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z"/>',
  'cant-tell': '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8M12 17.2v.1"/>',
  'cant-check': '<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.8M12 17.2v.1"/>',
};
const CLS: Record<QuantumState | 'cant-check', string> = {
  exposed: 'qs-exposed',
  'not-exposed': 'qs-safe',
  'cant-tell': 'qs-unknown',
  'cant-check': 'qs-unknown',
};

function card(state: QuantumState | 'cant-check', title: string, bodyHtml: string) {
  return `<div class="verdict qs ${CLS[state]}" data-state="${state}"><span class="qs-ico" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${ICON[state]}</svg></span><strong>${esc(title)}</strong>${bodyHtml}</div>`;
}
function fromInputCard(c: InputCard, extraHtml = '') {
  const body = c.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('') + extraHtml;
  return card(c.state, c.title, body);
}

const PUBKEY_BODY = `<p>This is a public key, not an address. Coins locked directly to a public key (P2PK, used in early Bitcoin) are fully exposed. If this key also controls an address, that address’s key is exposed too.</p>`;

const form = $<HTMLFormElement>('#q-form');
const input = $<HTMLInputElement>('#q-input');
const out = $('#q-result');
const clearBtn = $<HTMLButtonElement>('#q-clear');

const syncClear = () => { clearBtn.hidden = input.value.length === 0; };
function clearAll() {
  input.value = '';
  out.innerHTML = '';
  syncClear();
  input.focus();
}
input.addEventListener('input', syncClear);
input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && input.value) { e.preventDefault(); clearAll(); } });
clearBtn.addEventListener('click', clearAll);

out.addEventListener('click', (e) => {
  const t = e.target as HTMLElement | null;
  if (t?.id === 'q-retry' || t?.closest?.('#q-retry')) form.requestSubmit();
});

function doList(moveFunds: boolean) {
  return `<h3>What to do</h3><ul>
    <li><strong>There is no immediate danger.</strong> No quantum computer today can derive a private key from a Bitcoin public key. This is about long-term preparedness, not an emergency.</li>
    <li><strong>Don’t reuse addresses.</strong> Use a fresh receive address for every payment (most wallets do this automatically).</li>
    ${moveFunds ? '<li><strong>Consider moving these funds</strong> to a fresh, never-used address from your wallet when convenient — ideally a hash-based type (bc1q…) that you will spend from in one go. Do not rush or pay a high fee for this.</li>' : ''}
    <li><strong>Follow quantum-resistance proposals</strong> such as <a href="https://github.com/bitcoin/bips/blob/master/bip-0360.mediawiki">BIP-360</a>. It would add addresses that never show a public key while coins sit there. If Bitcoin adopts it, or a later proposal with quantum-safe signatures, moving funds there will be the long-term fix.</li></ul>`;
}

type Stats = Awaited<ReturnType<typeof getAddress>>;
const classify = (a: AddressInfo, s?: Stats, found?: Findings) => classifyExposure(a.type, s, a.type === 'P2PKH' || a.type === 'P2WPKH' ? toHex(a.program!) : undefined, found);

/** Look where the totals of the address cannot tell: the same key's other addresses, or the script a spend revealed. */
async function lookFurther(a: AddressInfo, s: Stats): Promise<Findings> {
  const r = classify(a, s);
  if (r.exposure === 'depends') return { revealed: await getAddressTxs(a.address).then((txs) => revealedScript(txs, a.address)).catch(() => null) };
  if (r.exposure !== 'not-exposed') return {};
  const looked = await Promise.all(sameKeyAddresses(a).map((address) => getAddress(address)
    .then((x) => ({ address, spent: x.chain_stats.spent_txo_count + x.mempool_stats.spent_txo_count > 0 })).catch(() => null)));
  return { sameKey: looked.filter((x) => x !== null) };
}

function renderResult(a: AddressInfo, s: Stats | undefined, found: Findings = {}) {
  const r = classify(a, s, found);
  const state = quantumState(r.exposure);
  const title = state === 'exposed' ? 'Public key exposed'
    : state === 'not-exposed' ? 'Key not exposed yet'
    : r.exposure === 'not-applicable' ? 'No public key involved' : 'Cannot determine exposure for this address type';
  const lasts = state === 'not-exposed' ? '<p><strong>This only lasts until the address spends.</strong> The first spend reveals the key on-chain.</p>' : '';
  const others = sameKeyAddresses(a);
  const checked = found.sameKey ?? [];
  const codes = (list: string[]) => list.map((x) => `<code>${esc(x)}</code>`).join(' and ');
  const sameKey = state !== 'not-exposed' || !others.length ? ''
    : checked.length === others.length ? `<p>We also looked at the other addresses of the same key, ${codes(others)}. Neither has been spent from.</p>`
    : `<p><strong>One thing is missing.</strong> The same key also has the ${others.length - checked.length === 1 ? 'address' : 'addresses'} ${codes(others.filter((o) => !checked.some((c) => c.address === o)))}, and we could not look ${others.length - checked.length === 1 ? 'it' : 'them'} up. A spend from there would have revealed the key too.</p>`;
  let html = card(state, title, `<p>${esc(r.reason)}</p>${sameKey}${lasts}${r.reusedWithBalance ? `<p><strong>This address was spent from and still holds ${fmtBtc(r.balance)}.</strong> Those remaining coins sit behind a public key that is already visible.</p>` : ''}${r.exposure === 'not-exposed' ? '<p class="small">Note: a public key can also be revealed off-chain — for example if you shared an extended public key (xpub) with a service, or signed a message with this address — or on-chain in another form, if the same key was also used in a different output type (for example an early pay-to-public-key output, as with the famous genesis-block address). This tool checks this address’s own history, the other addresses of the same key, and a list of keys paid in P2PK outputs in blocks 0–999 — that list is not complete, so a key used in a later P2PK output would not be caught.</p>' : ''}${(a.type === 'P2SH' || a.type === 'P2WSH') && !found.revealed ? '<p class="small">For script addresses (P2SH/P2WSH), what is exposed depends on which script and keys were revealed when it was spent; Taproot script paths similarly only reveal the branch that was used.</p>' : ''}`);
  if (s) html += `<div class="stats">${stat('Type', TYPE_LABEL[a.type].split(' — ')[0])}${stat('Current balance', fmtBtc(r.balance))}${stat('Times spent from', String(s.chain_stats.spent_txo_count + s.mempool_stats.spent_txo_count))}</div>`;
  else if (a.type === 'P2TR') html += `<div class="stats">${stat('Type', TYPE_LABEL[a.type].split(' — ')[0])}${stat('History lookup', 'Not needed — key is in the address')}</div>`;
  html += doList(state === 'exposed' && r.balance > 0);
  html += tech(`<p>Classification: <code>${r.exposure}</code>. Hash-based types (P2PKH, P2WPKH, P2SH, P2WSH) reveal the public key or script in the spending input; the address is treated as exposed if <code>chain_stats.spent_txo_count + mempool_stats.spent_txo_count &gt; 0</code>, for itself or for another address made from the same public key hash.${found.revealed ? ` The script was read from the spend in transaction <code>${esc(found.revealed.txid)}</code>.` : ''} P2TR outputs contain the x-only output key directly. A quantum attacker with a key exposed only at spend time would have to act within the confirmation window (“short-range”), whereas keys exposed at rest allow “long-range” attacks.</p>${s ? `<pre>${esc(JSON.stringify(s, null, 2))}</pre>` : ''}`);
  out.innerHTML = html;
}

onSubmit(form, async () => {
  const raw = input.value.trim();

  if (isRawPubkey(raw)) {
    out.innerHTML = card('exposed', 'Public key exposed', PUBKEY_BODY);
    return;
  }

  const foreign = detectForeign(raw);
  if (foreign) { out.innerHTML = fromInputCard(foreign); return; }

  const a = decodeAddress(raw);
  if (!a.valid) { out.innerHTML = fromInputCard(badAddressCard(raw, a)); return; }
  if (!addressFitsNet(a.network, currentNet())) {
    out.innerHTML = fromInputCard(wrongNetworkCard(a.network, currentNet()));
    return;
  }

  // Taproot (and types that never need history): classify locally even if mempool is down.
  if (!needsChainHistory(a.type)) {
    renderResult(a, undefined);
    return;
  }

  loading(out, 'Checking the address history on mempool.space…');
  try {
    const s = await getAddress(a.address);
    renderResult(a, s, await lookFurther(a, s));
  } catch (e) {
    // If the key is known from the early-P2PK list we can still answer without history.
    const offline = classify(a);
    if (quantumState(offline.exposure) === 'exposed') {
      renderResult(a, undefined);
      return;
    }
    const detail = e instanceof Error ? e.message : String(e);
    const c = lookupFailedCard(detail);
    out.innerHTML = fromInputCard(c, `<p><button type="button" id="q-retry" class="secondary">Try again</button></p>`);
  }
});
fromLink(input, form);
syncClear();
