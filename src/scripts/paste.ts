// "Paste anything", shared by the home page box and the ⌘K search.
import { linkTo } from '../lib/link';
import type { Action, Found } from '../lib/identify';

export type Identify = (raw: string) => Found | null;
let loading: Promise<Identify> | undefined;
/** The recognising code is fetched the first time it is needed, so ordinary page views stay light. */
export const loadIdentify = () => (loading ??= import('../lib/identify').then((m) => m.identify));

/** A link for one suggestion: a copy of the tool's own entry in the ⌘K list, which has the right icon and address. */
export function actionLink(a: Action, id: string): HTMLAnchorElement {
  const entry = document.getElementById(`pal-${a.slug}`) as HTMLAnchorElement;
  const link = entry.cloneNode(true) as HTMLAnchorElement;
  link.id = id;
  link.hidden = false;
  link.removeAttribute('data-search');
  link.style.order = '';
  link.querySelector('b')!.textContent = a.label;
  link.querySelector('small')!.textContent = a.detail;
  link.href = linkTo(entry.pathname, a.values, a.net);
  return link;
}
