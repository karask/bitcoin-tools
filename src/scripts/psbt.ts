import { base64, hex } from '@scure/base';
import { getTx } from '../lib/api';
import { decodeTx, summarise, withPrevouts, type Decoded, type OutputInfo, type Summary, type Warning } from '../lib/decode-tx';
import { esc, fmtBtc, fmtDate, fmtRate, fmtSats, plural } from '../lib/format';
import { linkTo } from '../lib/link';
import { currentNet } from '../lib/network';
import { describeLocktime, locktimeEnforced, opReturnData, signalsRbf } from '../lib/tx';
import { $, fromLink, onSubmit, stat, tech, verdict } from './ui';

const form = $<HTMLFormElement>('#psbt-form');
const input = $<HTMLTextAreaElement>('#psbt-input');
const file = $<HTMLInputElement>('#psbt-file');
const out = $('#psbt-result');

const TYPE: Record<string, string> = { p2pkh: 'legacy', p2sh: 'P2SH', v0_p2wpkh: 'SegWit', v0_p2wsh: 'SegWit script', v1_p2tr: 'Taproot', p2pk: 'pay-to-pubkey', op_return: 'data (OP_RETURN)', multisig: 'bare multisig', anchor: 'anchor', future_segwit: 'future SegWit', unknown: 'non-standard' };
/** Payments written out in the summary; the table below lists all of them. */
const LISTED = 8;
/** One request to mempool.space per coin; more than this would only get us rate-limited. */
const MAX_LOOKUPS = 40;

let shown: Decoded | null = null;

const amount = (n: number) => `<strong>${fmtSats(n)}</strong> (${fmtBtc(n)})`;
const target = (o: OutputInfo) => (o.address ? `<code>${esc(o.address)}</code>` : `a script without an address (${TYPE[o.type] ?? 'non-standard'})`);

function headline(d: Decoded, s: Summary): string {
  const payments = s.outputs.filter((o) => o.role === 'payment');
  const own = s.outputs.filter((o) => o.role === 'own');
  const guess = s.outputs.find((o) => o.role === 'guess');
  const moved = payments.length ? fmtSats(s.sent) : null;
  const title = s.signed === 'yes'
    ? `Fully signed: ${moved ? `it ${guess ? 'probably ' : ''}sends ${moved}` : 'it moves coins within one wallet'}`
    : moved ? `If this gets signed, it ${guess ? 'probably ' : ''}sends ${moved}` : own.length ? 'It moves coins within your own wallet' : 'It sends nothing to anyone';

  const p: string[] = [];
  if (payments.length === 1) p.push(`${amount(payments[0].value)} go to ${target(payments[0])}.`);
  else if (payments.length) {
    p.push(`${plural(payments.length, 'payment')}:</p><ul>${payments.slice(0, LISTED).map((o) => `<li>${amount(o.value)} to ${target(o)}</li>`).join('')}${payments.length > LISTED ? `<li>and ${payments.length - LISTED} more, listed below</li>` : ''}</ul><p>`);
  }
  if (own.length) {
    const total = own.reduce((n, o) => n + o.value, 0);
    p.push(`${amount(total)} ${payments.length ? 'come back' : 'go'} to ${own.length === 1 ? target(own[0]) : plural(own.length, 'address')}, which the file marks as ${own.length === 1 ? 'an address' : 'addresses'} of the same wallet${payments.length ? ' (change)' : ''}. Only your wallet can confirm that.`);
  }
  if (guess) p.push(`${amount(guess.value)} to ${target(guess)} are probably change going back to the sender, because ${esc(guess.why!)}. This is a guess, not a certainty.`);

  if (s.fee !== null && s.fee >= 0) p.push(`The miner gets a fee of <strong>${fmtSats(s.fee)}</strong>${s.feeRate !== null ? `, ${s.size!.exact ? '' : 'about '}${fmtRate(s.feeRate)}` : ''}.`);
  else if (s.fee === null) p.push(d.format === 'transaction' ? '<strong>The fee is unknown.</strong> A raw transaction does not say how much its inputs are worth.' : '<strong>The fee is unknown</strong>, because the file does not say how much the coins being spent are worth. Do not sign until you know it.');

  if (s.signed === 'yes') p.push('Every signature is in place. Anyone who has this can broadcast it, so do not share it unless you want it sent.');
  else {
    const multi = d.inputs.filter((i) => i.needed !== null && i.needed > 1);
    const counts = [...new Set(multi.map((i) => `${i.signatures} of ${i.needed}`))];
    p.push(s.signed === 'no' ? `Nobody has signed it yet${multi.length === d.inputs.length && counts.length === 1 ? ` (it needs ${plural(multi[0].needed!, 'signature')})` : ''}, so nothing has moved.`
      : multi.length === d.inputs.length && counts.length === 1 ? `It has ${counts[0]} signatures it needs.` : 'It is partly signed: some signatures are still missing.');
    if (payments.length) p.push('Before you sign, compare each address and amount with what the recipient gave you, on the screen of the device that signs.');
  }
  return verdict('info', title, p.map((x) => `<p>${x}</p>`).join('').replaceAll('<p></p>', ''));
}

const warningBox = (w: Warning) => verdict(w.level, w.title, `<p>${esc(w.text)}</p>`);

const coinRow = (n: number, whereHtml: string, notes: (string | undefined)[], value: string) => `<tr><td>#${n}</td><td><span class="mono">${whereHtml}</span><br><span class="small muted">${notes.filter(Boolean).join(' · ')}</span></td><td class="num">${value}</td></tr>`;
const coinTable = (title: string, where: string, rows: string[]) => `<h3>${title}</h3><div class="scroll"><table><tr><th><span class="sr-only">Number</span></th><th>${where}</th><th class="num">Amount</th></tr>${rows.join('')}</table></div>`;

function outputsTable(d: Decoded, s: Summary): string {
  const note: Record<OutputInfo['role'], string> = { payment: '', own: 'same wallet', guess: 'maybe change', data: 'no recipient' };
  const rows = s.outputs.map((o) => {
    const data = opReturnData(s.tx.vout[o.index]);
    const to = o.address ?? (data ? `${data.text ? `“${data.text.slice(0, 200)}”` : data.hex.slice(0, 200) || 'empty'}` : hex.encode(d.outputs[o.index].script) || 'empty script');
    return coinRow(o.index, esc(to), [TYPE[o.type] ?? o.type, note[o.role]], fmtSats(o.value));
  });
  return coinTable('Where the coins go', 'To', rows);
}

const SOURCE = { 'previous-tx': 'proven by the previous transaction in the file', claimed: 'as stated in the file', 'mempool.space': 'from mempool.space' };
const SIGHASH: Record<number, string> = { 0: 'DEFAULT', 1: 'ALL', 2: 'NONE', 3: 'SINGLE', 0x81: 'ALL | ANYONECANPAY', 0x82: 'NONE | ANYONECANPAY', 0x83: 'SINGLE | ANYONECANPAY' };

function inputsTable(d: Decoded, s: Summary): string {
  const rows = d.inputs.map((i, n) => {
    const prev = s.tx.vin[n].prevout;
    const signed = i.signed === 'yes' ? 'signed' : i.needed && i.needed > 1 ? `${i.signatures} of ${i.needed} signatures` : i.signed === 'partly' ? 'partly signed' : 'not signed';
    return coinRow(n, prev ? esc(prev.scriptpubkey_address ?? prev.scriptpubkey) : `<a href="${linkTo('../bitcoin-transaction-explainer/', { q: i.txid })}">${i.txid.slice(0, 16)}…</a>:${i.vout}`, [prev ? TYPE[prev.scriptpubkey_type] : '', signed], prev ? fmtSats(prev.value) : 'unknown');
  });
  return coinTable('Which coins are spent', 'From', rows);
}

function details(d: Decoded, s: Summary): string {
  const lt = describeLocktime(d.locktime);
  const row = (k: string, v: string, mono = false) => `<tr><td>${k}</td><td${mono ? ' class="mono"' : ''}>${v}</td></tr>`;
  const keys = [...d.inputs.map((x, n) => ({ x, n: `input #${n}` })), ...d.outputs.map((x, n) => ({ x, n: `output #${n}` }))]
    .flatMap(({ x, n }) => x.keys.map((k) => `${n}: ${k.fingerprint} ${esc(k.path)}`));
  return tech(`<table>
    ${row('Format', d.format === 'psbt' ? `PSBT version ${d.psbtVersion} (BIP-${d.psbtVersion ? 370 : 174})` : 'Raw transaction')}
    ${row('txid', d.txid ? esc(d.txid) : 'Not known until it is fully signed', true)}
    ${row('Transaction version', `${d.version}${d.version === 3 ? ' (TRUC)' : ''}`)}
    ${row('Size', s.size ? `${s.size.exact ? '' : 'about '}${s.size.vsize} vB · ${s.size.weight} WU` : 'Not known: a spending script is missing or not one we can size')}
    ${row('Locktime', lt.kind === 'none' ? '0 (none)' : `${lt.kind === 'height' ? `block ${lt.value.toLocaleString('en-US')}` : esc(fmtDate(lt.value))}${locktimeEnforced(s.tx) ? '. It cannot be mined earlier. Most wallets set this to the current block' : '. Not enforced: all sequences are final'}`)}
    ${row('Replaceable (RBF)', signalsRbf(s.tx) ? 'Signalled: the fee can be raised after sending' : 'Not signalled. Many nodes allow replacing it anyway')}
    ${row('Inputs', d.inputs.map((i) => `${i.txid}:${i.vout} seq 0x${i.sequence.toString(16)}${i.source ? `, amount ${SOURCE[i.source]}` : ''}${i.sighashes.length ? `, signature type ${i.sighashes.map((t) => SIGHASH[t] ?? `0x${t.toString(16)}`).join(', ')}` : ''}`).join('<br>'), true)}
    ${keys.length ? row('Wallet keys named in the file', keys.slice(0, 40).join('<br>') + (keys.length > 40 ? `<br>and ${keys.length - 40} more` : ''), true) : ''}
  </table><p class="small">Decoded in your browser. Key fingerprints and paths help a wallet find its key. They are not secret keys, but they do link your addresses to one wallet.</p>`);
}

/** Coins whose amount we do not know, or only have the file's word for. */
const unproven = (d: Decoded) => [...new Set(d.inputs.filter((i) => (!i.source || i.source === 'claimed') && !/^0+$/.test(i.txid)).map((i) => i.txid))];

function lookupBox(d: Decoded): string {
  const ids = unproven(d);
  if (!ids.length) return '';
  const missing = d.inputs.some((i) => !i.spent);
  if (ids.length > MAX_LOOKUPS) return `<p class="small muted">The amounts of ${ids.length} coins would have to be looked up one by one, which is more than this page does.</p>`;
  return `<p id="psbt-lookup"><button type="button" class="secondary">${missing ? 'Look up the amounts and the fee' : 'Double-check the amounts'}</button> <span class="small muted">Optional. Asks mempool.space for ${plural(ids.length, 'earlier transaction')} that ${ids.length === 1 ? 'is' : 'are'} being spent. The ${d.format === 'psbt' ? 'PSBT' : 'transaction'} itself is not sent.</span></p>`;
}

function render(d: Decoded, note = '') {
  shown = d;
  const net = currentNet();
  const s = summarise(d, net === 'mainnet');
  const bad = s.warnings.filter((w) => w.level === 'bad');
  const rest = s.warnings.filter((w) => w.level !== 'bad');
  let html = bad.map(warningBox).join('') + headline(d, s) + rest.map(warningBox).join('');
  if (s.testKeys && net === 'mainnet') html += verdict('info', 'This looks like a test-network transaction', '<p>The wallet keys named in it are for test coins. Choose Testnet4 or Signet above to see the addresses the way your wallet shows them.</p>');
  html += note + lookupBox(d);
  html += `<div class="stats">${stat('Fee', s.fee === null || s.fee < 0 ? 'Unknown' : fmtSats(s.fee), s.feeRate === null ? '' : `${s.size!.exact ? '' : 'about '}${fmtRate(s.feeRate)}`)}${stat('Total spent', s.totalIn === null ? 'Unknown' : fmtSats(s.totalIn), plural(d.inputs.length, 'input'))}${stat('Signatures', { yes: 'Complete', partly: 'Some missing', no: 'None yet' }[s.signed])}</div>`;
  html += outputsTable(d, s) + inputsTable(d, s);
  if (d.txid && s.signed === 'yes') html += `<p class="small">Already sent? <a href="${linkTo('../stuck-bitcoin-transaction/', { q: d.txid })}">Check its status</a> on mempool.space.</p>`;
  out.innerHTML = html + details(d, s);
  out.querySelector('#psbt-lookup button')?.addEventListener('click', (e) => { (e.currentTarget as HTMLButtonElement).disabled = true; void lookUp(d); });
}

async function lookUp(d: Decoded) {
  const ids = unproven(d);
  const coins = new Map<string, { script: Uint8Array; value: number }>();
  let failed: unknown = null;
  const queue = [...ids];
  const worker = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try { (await getTx(id)).vout.forEach((o, n) => coins.set(`${id}:${n}`, { script: hex.decode(o.scriptpubkey), value: o.value })); }
      catch (e) { failed = e; }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (shown !== d) return; // something else was decoded in the meantime
  render(withPrevouts(d, (o) => coins.get(o)), failed ? verdict('warn', 'Not every amount could be looked up', `<p>${esc(failed instanceof Error ? failed.message : String(failed))}</p>`) : '');
}

function decode(data: string | Uint8Array) {
  shown = null;
  try { render(decodeTx(data)); }
  catch (e) { out.innerHTML = verdict('bad', 'Could not read this', `<p>${esc(e instanceof Error ? e.message : String(e))}</p>`); }
}

async function openFile(f: File | undefined) {
  if (!f) return;
  if (f.size > 5_000_000) { shown = null; out.innerHTML = verdict('bad', 'This file is too large', '<p>A PSBT is rarely larger than a few hundred kilobytes. Is this the right file?</p>'); return; }
  const bytes = new Uint8Array(await f.arrayBuffer());
  const binary = bytes[0] === 0x70 && bytes[4] === 0xff;
  input.value = binary ? base64.encode(bytes) : new TextDecoder().decode(bytes).trim();
  decode(bytes);
}

onSubmit(form, () => decode(input.value));
$('#psbt-open').addEventListener('click', () => file.click());
file.addEventListener('change', () => { void openFile(file.files?.[0]); file.value = ''; });
input.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });
input.addEventListener('drop', (e) => { const f = e.dataTransfer?.files[0]; if (f) { e.preventDefault(); void openFile(f); } });
// Addresses look different on a test network, and amounts looked up on the other network no longer apply.
$('#net-select').addEventListener('change', () => { if (shown && input.value.trim()) decode(input.value); });
fromLink(input, form);
