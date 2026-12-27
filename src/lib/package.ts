/**
 * Fee-rate math for a chain of unconfirmed transactions. Pure numbers, shared by the status check
 * (lib/tx.ts) and the CPFP builder (lib/cpfp.ts) so both always show the same estimate.
 *
 * Miners do not average a whole chain. An ancestor that already pays more than the target is mined on
 * its own merit and its extra fee helps nobody else; only the transactions that fall short have to be
 * topped up by the child.
 */
export interface Ancestor { fee: number; vsize: number }
export interface PackageInput {
  parentFee: number; parentVsize: number;
  /** Unconfirmed ancestors of the parent (they must be mined too). */
  ancestors?: Ancestor[];
  childVsize: number; targetRate: number; minRelay?: number;
}
export interface PackageResult {
  childFee: number; childRate: number;
  /** Totals over ancestors + parent + child. */
  packageFee: number; packageVsize: number;
  /** Rate at which the parent will be mined once the child is added / as it stands now. */
  packageRate: number; currentRate: number;
  reason: 'package' | 'child-self' | 'min-relay';
}

/** Round a fee up to whole sats, ignoring floating-point dust (1.1 × 200 is 220, not 221). */
export const ceilFee = (x: number) => Math.ceil(x - 1e-6);

/**
 * The rate a miner gives a transaction: its own fee averaged with every ancestor that drags it down.
 * mempool.space does not say how the ancestors depend on each other, so this assumes the worst order,
 * which can only make the fee we suggest slightly too high, never too low.
 */
export function effectiveRate(own: Ancestor, ancestors: Ancestor[] = []): number {
  let { fee, vsize } = own;
  for (const a of [...ancestors].sort((x, y) => x.fee / x.vsize - y.fee / y.vsize)) {
    if (a.fee / a.vsize >= fee / vsize) break;
    fee += a.fee; vsize += a.vsize;
  }
  return fee / vsize;
}

export function cpfpPackage(p: PackageInput): PackageResult {
  const anc = p.ancestors ?? [];
  const parent = { fee: p.parentFee, vsize: p.parentVsize };
  const short = (t: Ancestor) => p.targetRate * t.vsize - t.fee;
  // The parent sits on top of all its ancestors, so its own surplus does count towards their shortfall.
  const owed = Math.max(0, anc.reduce((s, a) => s + Math.max(0, short(a)), 0) + short(parent));
  const forSelf = p.targetRate * p.childVsize;       // the child must itself pay the target
  const forRelay = (p.minRelay ?? 1) * p.childVsize; // and at least the minimum relay fee
  const childFee = ceilFee(Math.max(forSelf + owed, forRelay));
  const reason = forRelay > forSelf + owed ? 'min-relay' : owed > 0 ? 'package' : 'child-self';
  return {
    childFee, childRate: childFee / p.childVsize,
    packageFee: anc.reduce((s, a) => s + a.fee, p.parentFee) + childFee,
    packageVsize: anc.reduce((s, a) => s + a.vsize, p.parentVsize) + p.childVsize,
    packageRate: effectiveRate({ fee: childFee, vsize: p.childVsize }, [parent, ...anc]),
    currentRate: effectiveRate(parent, anc), reason,
  };
}
