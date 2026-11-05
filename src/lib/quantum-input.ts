/**
 * Input classification helpers for the quantum exposure checker UI.
 * Pure — no DOM, no network. Covered by vitest.
 */
import { decodeAddress, type AddressResult, type Network } from './address';
import { looksLikeBolt11 } from './bolt11';
import type { Net } from './network';
import { NET_NAME, addressFitsNet } from './network';

export const RAW_PUBKEY_RE = /^(02|03)[0-9a-f]{64}$|^04[0-9a-f]{128}$/i;

export function isRawPubkey(s: string): boolean {
  return RAW_PUBKEY_RE.test(s.trim());
}

export interface InputCard {
  /** UI state class. Bad input and lookup failure both use the grey card. */
  state: 'cant-tell' | 'cant-check';
  title: string;
  bodyHtml: string; // already-safe plain text paragraphs; caller may wrap
  paragraphs: string[];
}

/** Detect non-Bitcoin inputs the address decoder would otherwise mangle. */
export function detectForeign(raw: string): InputCard | null {
  const t = raw.trim();
  if (!t) return { state: 'cant-tell', title: 'Enter a Bitcoin address', paragraphs: ['Paste a Bitcoin address (bc1…, 1…, 3…) or a raw public key to check.'] };
  if (looksLikeBolt11(t) || /^lightning:/i.test(t)) {
    return {
      state: 'cant-tell',
      title: 'This is a Lightning invoice, not a Bitcoin address',
      paragraphs: [
        'Lightning invoices (lnbc… / lightning:…) are payment requests for the Lightning Network. They do not have a public key sitting on the Bitcoin blockchain the way an address does, so this tool cannot check them.',
        'If you want to read what the invoice asks for, use the Payment request decoder instead.',
      ],
    };
  }
  if (/^0x[0-9a-fA-F]{40}$/.test(t)) {
    return {
      state: 'cant-tell',
      title: 'This looks like an Ethereum address, not a Bitcoin address',
      paragraphs: [
        'Ethereum addresses start with 0x and are 40 hex characters. Bitcoin addresses look different (bc1…, 1…, 3…). Paste a Bitcoin address instead.',
      ],
    };
  }
  return null;
}

/**
 * Turn a failed decodeAddress() into a specific reason card.
 * Prefers the decoder's own checksum / charset messages, then names foreign types.
 */
export function badAddressCard(raw: string, decoded: Extract<AddressResult, { valid: false }>): InputCard {
  const foreign = detectForeign(raw);
  if (foreign && foreign.title !== 'Enter a Bitcoin address') return foreign;

  const e = decoded.error;
  const hint = decoded.hint;

  if (/checksum does not match/i.test(e)) {
    return {
      state: 'cant-tell',
      title: "This looks like a Bitcoin address, but the checksum doesn't match",
      paragraphs: [
        "There's probably a typo — a wrong character, or a letter that was copied incompletely. Bitcoin addresses include a built-in checksum so mistakes are caught before any money is sent.",
        'Do not send to this address. Get the correct one again from the recipient, and prefer copy-and-paste over retyping.',
        ...(hint ? [hint] : []),
      ],
    };
  }
  if (/mixes upper-case and lower-case/i.test(e)) {
    return {
      state: 'cant-tell',
      title: 'This address mixes upper and lower case',
      paragraphs: [
        'Bech32 Bitcoin addresses (bc1…) must be all lower-case or all upper-case — mixed case is invalid and usually means the address was retyped by hand.',
        hint || 'Copy the address again from the original source rather than retyping it.',
      ],
    };
  }
  if (/character ".*" can never appear/i.test(e) || /never contain/i.test(e + (hint || ''))) {
    return {
      state: 'cant-tell',
      title: 'This address contains a character that Bitcoin addresses never use',
      paragraphs: [
        e,
        hint || 'Legacy addresses never use 0, O, I or l (they look alike). Bech32 addresses never use 1 (after the prefix), b, i or o. A typo is likely — copy and paste instead of typing.',
      ],
    };
  }
  if (/payment link|bitcoin:/i.test(e)) {
    return {
      state: 'cant-tell',
      title: 'This is a payment link, not a bare address',
      paragraphs: [e, hint || 'Remove the “bitcoin:” part and anything after a “?” to check the address itself.'],
    };
  }
  if (/not a Bitcoin network prefix|unknown version byte|another cryptocurrency|Litecoin|Dogecoin/i.test(e + (hint || ''))) {
    return {
      state: 'cant-tell',
      title: 'This is not a Bitcoin address',
      paragraphs: [e, ...(hint ? [hint] : ['It may belong to another cryptocurrency. Paste a Bitcoin address (bc1…, 1…, 3…) instead.'])],
    };
  }
  if (/spaces or line breaks/i.test(e)) {
    return {
      state: 'cant-tell',
      title: 'The address contains spaces or line breaks',
      paragraphs: [e, hint || 'A real address is one continuous string — remove any spaces and try again.'],
    };
  }
  // Generic fallback — still specific, never a bare "Can't tell".
  return {
    state: 'cant-tell',
    title: "This isn't a Bitcoin address",
    paragraphs: [e, ...(hint ? [hint] : ['Paste a Bitcoin address (bc1…, 1…, 3…) or a raw public key (66 or 130 hex characters).'])],
  };
}

/** Network mismatch for the quantum tool — quantum exposure only matters for real coins. */
export function wrongNetworkCard(addrNet: Network, selected: Net): InputCard {
  if (selected === 'mainnet' && addrNet === 'testnet/signet') {
    return {
      state: 'cant-tell',
      title: 'This is a testnet/signet address, not a mainnet one',
      paragraphs: [
        'Quantum exposure only matters for real (mainnet) coins. Test-network coins have no value.',
        'If you still want to look this address up on a test explorer, switch the network selector above to Testnet4 or Signet.',
      ],
    };
  }
  if (selected !== 'mainnet' && addrNet === 'mainnet') {
    return {
      state: 'cant-tell',
      title: 'This is a mainnet address, but a test network is selected',
      paragraphs: [
        `The network selector is set to ${NET_NAME[selected]}. Switch it to Mainnet to check a real-bitcoin address.`,
        'Quantum exposure only matters for real (mainnet) coins.',
      ],
    };
  }
  if (addrNet === 'regtest') {
    return {
      state: 'cant-tell',
      title: 'This is a regtest address',
      paragraphs: [
        'Regtest is a local development network that mempool.space cannot see. Quantum exposure only matters for real (mainnet) coins.',
      ],
    };
  }
  // Shouldn't happen if addressFitsNet was checked, but keep a specific fallback.
  return {
    state: 'cant-tell',
    title: 'Address is for a different network',
    paragraphs: [`This address belongs to ${addrNet}, but the selector is set to ${NET_NAME[selected]}.`],
  };
}

export function lookupFailedCard(detail?: string): InputCard {
  return {
    state: 'cant-check',
    title: "Can't check right now",
    paragraphs: [
      "Couldn't reach mempool.space to read this address's history. Without that history we won't guess whether the public key has been revealed.",
      'Check your connection and try again in a minute. An ad-blocker or privacy extension can also block the request.',
      ...(detail ? [detail] : []),
    ],
  };
}

/** True when on-chain history is required to decide exposure. Taproot is NOT — the key is in the address. */
export function needsChainHistory(type: string): boolean {
  return type === 'P2PKH' || type === 'P2WPKH' || type === 'P2SH' || type === 'P2WSH';
}

export { addressFitsNet, decodeAddress };
