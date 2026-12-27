/** Typical transaction sizes in virtual bytes, and the smallest output nodes relay, per script type. */
export type InputKind = 'p2wpkh' | 'p2tr' | 'p2sh-p2wpkh' | 'p2pkh';
export type OutKind = 'p2wpkh' | 'p2tr' | 'p2sh' | 'p2pkh' | 'p2wsh';

/** One signature per input: 72 bytes for ECDSA (close to the worst case), 64 for a Taproot key-path spend. */
export const INPUT_VB: Record<InputKind, number> = { p2wpkh: 68, p2tr: 57.5, 'p2sh-p2wpkh': 91, p2pkh: 148 };
export const OUTPUT_VB: Record<OutKind, number> = { p2wpkh: 31, p2tr: 43, p2sh: 32, p2pkh: 34, p2wsh: 43 };
/** Bitcoin Core default dust thresholds at 3 sat/vB dust relay fee. */
export const DUST: Record<OutKind, number> = { p2pkh: 546, p2sh: 540, p2wpkh: 294, p2wsh: 330, p2tr: 330 };

/** Size of a transaction whose inputs are all of one kind, rounded up. */
export function txVsize(input: InputKind, inputs: number, output: OutKind, outputs: number): number {
  const segwit = input !== 'p2pkh';
  return Math.ceil(10 + (segwit ? 0.5 : 0) + inputs * INPUT_VB[input] + outputs * OUTPUT_VB[output]);
}

const OUT_KIND: Record<string, OutKind> = { p2pkh: 'p2pkh', p2sh: 'p2sh', v0_p2wpkh: 'p2wpkh', v0_p2wsh: 'p2wsh', v1_p2tr: 'p2tr' };
/** Dust limit by mempool.space scriptpubkey_type; unknown types get the highest one. */
export const dustFor = (scriptType: string): number => DUST[OUT_KIND[scriptType] ?? 'p2pkh'];
