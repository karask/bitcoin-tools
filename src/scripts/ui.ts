import { esc } from '../lib/format';
import { hideValues, linkValues, type LinkValues } from '../lib/link';
export const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
export function loading(el: HTMLElement, msg = 'Loading…') { el.innerHTML = `<p class="muted" role="status"><span class="spinner" aria-hidden="true"></span> ${esc(msg)}</p>`; }
export function showError(el: HTMLElement, e: unknown) {
  const msg = e instanceof Error ? e.message : String(e);
  el.innerHTML = `<div class="verdict bad" role="alert"><strong>Something went wrong</strong>${esc(msg)}</div>`;
}
export function verdict(kind: 'ok' | 'warn' | 'bad' | 'info', title: string, bodyHtml: string) {
  return `<div class="verdict ${kind}"><strong>${esc(title)}</strong>${bodyHtml}</div>`;
}
export function stat(k: string, v: string, s = '') {
  return `<div class="stat"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div>${s ? `<div class="s">${esc(s)}</div>` : ''}</div>`;
}
export function tech(html: string) { return `<details class="tech"><summary>Technical details</summary>${html}</details>`; }
export function onSubmit(form: HTMLFormElement, fn: () => Promise<void> | void) {
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]') as HTMLButtonElement | null;
    if (btn) btn.disabled = true;
    try { await fn(); } finally { if (btn) btn.disabled = false; }
  });
}
// Old-style links (?q=…) keep working, but take the value out of the address right away so a reload,
// a bookmark or a copied link no longer sends it to the web host.
const hidden = hideValues(location.href);
if (hidden) history.replaceState(history.state, '', hidden);

/** Run `fn` with the values in the link: now, and whenever a link on this page changes them. */
export function onLinkValues(fn: (v: LinkValues) => void) {
  const read = () => fn(linkValues(location.href));
  addEventListener('hashchange', read);
  // Following the same link twice changes nothing in the address, so there is no hashchange to react to.
  document.addEventListener('click', (e) => {
    const a = (e.target as Element).closest?.('a');
    if (a?.hash && a.href === location.href) read();
  });
  read();
}
/** Prefill the input from #q= and submit. */
export function fromLink(input: HTMLInputElement | HTMLTextAreaElement, form: HTMLFormElement) {
  onLinkValues(({ q }) => { if (q) { input.value = q; form.requestSubmit(); } });
}
