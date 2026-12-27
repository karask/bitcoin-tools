/**
 * Names the things people paste into an address box by mistake: invoices, transaction IDs, other
 * coins' addresses, extended keys and, most importantly, secrets. Pure, no DOM, no network.
 */
export type ForeignKind =
  | 'seed' | 'private-key' | 'xpub' | 'txid' | 'pubkey' | 'psbt' | 'raw-tx'
  | 'lightning-invoice' | 'bolt12' | 'lnurl' | 'lightning-address'
  | 'silent-payment' | 'ethereum' | 'bitcoin-cash' | 'other-coin';

export interface Foreign {
  kind: ForeignKind;
  /** One plain sentence: what this is. */
  title: string;
  /** What to do instead. */
  hint: string;
  /** Slug of the tool on this site that can read it, if there is one. */
  tool?: string;
}

const SECRET = 'Never type or paste it into any website, including this one: whoever sees it can take all the coins it controls. Nothing was sent from this page. If it has been on another website, move your coins to a new wallet.';

const COINS: Record<string, string> = {
  ltc: 'Litecoin', tltc: 'Litecoin testnet', dgb: 'DigiByte', vtc: 'Vertcoin', grs: 'Groestlcoin', btg: 'Bitcoin Gold',
  mona: 'Monacoin', nmc: 'Namecoin', addr: 'Cardano', cosmos: 'Cosmos', osmo: 'Osmosis', bnb: 'BNB', zs: 'Zcash', u: 'Zcash',
};
const B32 = '[qpzry9x8gf2tvdw0s3jn54khce6mua7l]';

export function describeForeign(raw: string): Foreign | null {
  const t = raw.trim();
  const l = t.toLowerCase();

  // Secrets first: whatever else it might be, the warning matters most.
  const words = l.split(/\s+/);
  if ([12, 15, 18, 21, 24].includes(words.length) && words.every((w) => /^[a-z]{3,8}$/.test(w))) {
    return { kind: 'seed', title: 'This looks like a seed phrase (your wallet’s secret words)', hint: SECRET };
  }
  if (/^([5][1-9A-HJ-NP-Za-km-z]{50}|[KLc][1-9A-HJ-NP-Za-km-z]{51}|9[1-9A-HJ-NP-Za-km-z]{50})$/.test(t) || /^[xyztuv]prv[1-9A-HJ-NP-Za-km-z]{100,}$/i.test(t)) {
    return { kind: 'private-key', title: 'This looks like a private key', hint: SECRET };
  }

  if (/^[xyztuv]pub[1-9A-HJ-NP-Za-km-z]{100,}$/i.test(t)) {
    return { kind: 'xpub', title: 'This is an extended public key (xpub), not an address', hint: 'It reveals every address of a wallet, so keep it private. It cannot spend coins, but whoever has it can see all your payments. Copy a single receive address from your wallet instead.' };
  }
  if (/^[0-9a-f]{64}$/.test(l)) {
    return { kind: 'txid', title: 'This looks like a transaction ID, not an address', hint: 'Open it in the Transaction explainer, or check whether it has confirmed in Payment status.', tool: 'bitcoin-transaction-explainer' };
  }
  if (/^(0[23][0-9a-f]{64}|04[0-9a-f]{128})$/.test(l)) {
    return { kind: 'pubkey', title: 'This looks like a public key, not an address', hint: 'Public keys are not used as addresses by modern wallets.', tool: 'bitcoin-quantum-exposure-checker' };
  }
  if (/^(cHNidP|70736274ff)/i.test(t)) {
    return { kind: 'psbt', title: 'This is a PSBT (a transaction waiting to be signed), not an address', hint: 'Open it in the PSBT decoder to see what it does before you sign it.', tool: 'bitcoin-psbt-decoder' };
  }
  if (/^0[1-3]000000[0-9a-f]{100,}$/.test(l)) {
    return { kind: 'raw-tx', title: 'This is a raw transaction, not an address', hint: 'Open it in the PSBT and transaction decoder to see what it does.', tool: 'bitcoin-psbt-decoder' };
  }

  if (/^(lightning:)?ln(bcrt|bc|tbs|tb)[0-9]*[munp]?1/.test(l) || /^lightning:ln(bc|tb)/.test(l)) {
    return { kind: 'lightning-invoice', title: 'This is a Lightning invoice, not a Bitcoin address', hint: 'Open it in the Payment request decoder to see the amount, what it is for and when it expires.', tool: 'bitcoin-payment-request-decoder' };
  }
  if (/^(lightning:)?lno1/.test(l)) {
    return { kind: 'bolt12', title: 'This is a Lightning offer (BOLT12), not a Bitcoin address', hint: 'Paste it into a Lightning wallet that supports offers.' };
  }
  if (/^(lightning:)?lnurl1/.test(l)) {
    return { kind: 'lnurl', title: 'This is an LNURL (a Lightning link), not a Bitcoin address', hint: 'Paste it into a Lightning wallet; reading it means contacting the server behind it.' };
  }
  if (/^[^\s@:/?]+@[^\s@]+\.[a-z]{2,}$/.test(l)) {
    return { kind: 'lightning-address', title: 'This looks like a Lightning address or an email, not a Bitcoin address', hint: 'Paste it into a Lightning wallet, or ask the recipient for an on-chain address (bc1…, 1… or 3…).' };
  }
  if (/^t?sp1/.test(l) && l.length > 60) {
    return { kind: 'silent-payment', title: 'This is a silent payment address (BIP-352)', hint: 'It is a real way to be paid in bitcoin, but it never appears on the blockchain: your wallet turns it into a fresh Taproot address for each payment. You need a wallet that supports silent payments to send to it. This tool cannot check it for typos yet.' };
  }
  if (/^0x[0-9a-f]{40}$/.test(l)) {
    return { kind: 'ethereum', title: 'This looks like an Ethereum address, not a Bitcoin address', hint: 'Ethereum addresses start with 0x and have 40 more characters. Coins on Ethereum (including “wrapped” bitcoin) cannot be sent to or from a Bitcoin address.' };
  }
  if (/^(bitcoincash:)?[qp][qpzry9x8gf2tvdw0s3jn54khce6mua7l]{41}$/.test(l)) {
    return { kind: 'bitcoin-cash', title: 'This looks like a Bitcoin Cash address, not a Bitcoin address', hint: 'Bitcoin Cash (BCH) is a different coin. Do not send bitcoin to it; ask for an address that starts with bc1, 1 or 3.' };
  }
  // Bech32 is written in one case. Requiring that keeps legacy testnet addresses such as n1Gk… out of here.
  const oneCase = t === l || t === t.toUpperCase();
  const hrp = oneCase ? new RegExp(`^([a-z]{1,12})1${B32}{20,}$`).exec(l)?.[1] : undefined;
  if (hrp && !['bc', 'tb', 'bcrt'].includes(hrp)) {
    const coin = COINS[hrp];
    return coin
      ? { kind: 'other-coin', title: `This looks like a ${coin} address, not a Bitcoin address`, hint: `${coin} is a different coin. Do not send bitcoin to it; ask for an address that starts with bc1, 1 or 3.` }
      : { kind: 'other-coin', title: `The prefix “${hrp}1” does not belong to Bitcoin`, hint: 'Bitcoin addresses of this kind start with “bc1” (mainnet), “tb1” (testnet/signet) or “bcrt1” (regtest). This may be an address for a different coin.' };
  }
  return null;
}
