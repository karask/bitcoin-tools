import { $, verdict } from './ui';
import { esc } from '../lib/format';
import { actionLink, loadIdentify } from './paste';
import type { Found } from '../lib/identify';

const form = $<HTMLFormElement>('#paste');
const input = $<HTMLInputElement>('#paste-q');
const out = $('#paste-result');

function show(found: Found | null, asked: boolean) {
  out.replaceChildren();
  if (!found) {
    if (asked) out.innerHTML = verdict('warn', 'We do not recognise that', '<p>Paste a Bitcoin address, a transaction ID, a Lightning invoice, a payment link, a PSBT or a link to a block explorer. Check that it was copied in full.</p>');
    return;
  }
  if (!found.actions.length) { out.innerHTML = verdict(found.tone, found.title, found.text ? `<p>${esc(found.text)}</p>` : ''); return; }
  const list = document.createElement('div');
  list.className = 'paste-found';
  list.innerHTML = `<p class="paste-what"><strong>${esc(found.title)}</strong>${found.text ? ` <span class="small muted">${esc(found.text)}</span>` : ''}</p>`;
  found.actions.forEach((a, i) => {
    const link = actionLink(a, `paste-${i}`);
    link.removeAttribute('role');
    link.removeAttribute('aria-selected');
    list.append(link);
  });
  out.append(list);
}

let latest = 0;
async function update(asked = false) {
  const run = ++latest;
  const value = input.value;
  const found = value.trim() ? (await loadIdentify())(value) : null;
  if (run !== latest) return;
  show(found, asked && !!value.trim());
  if (asked) out.querySelector('a')?.click();
}
input.addEventListener('focus', () => { loadIdentify(); }, { once: true });
input.addEventListener('input', () => update());
form.addEventListener('submit', (e) => { e.preventDefault(); update(true); });
if (input.value) update(); // kept by the browser after "back"
