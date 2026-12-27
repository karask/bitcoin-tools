import { currentNet, NET_NAME, parseNet } from '../lib/network';
const sel = document.getElementById('net-select') as HTMLSelectElement | null;
const banner = document.getElementById('net-banner');
if (sel) {
  sel.value = currentNet();
  sel.addEventListener('change', () => {
    const u = new URL(location.href);
    const n = parseNet(sel.value);
    if (n === 'mainnet') u.searchParams.delete('network'); else u.searchParams.set('network', n);
    // The transaction loaded in the CPFP builder does not exist on the other network.
    if (u.hash.startsWith('#cpfp=')) u.hash = '';
    if (sel.dataset.stay === undefined) { location.href = u.toString(); return; }
    history.replaceState(history.state, '', u);
    showBanner();
  });
}
function showBanner() {
  if (!banner) return;
  const net = currentNet();
  banner.hidden = net === 'mainnet';
  if (net === 'mainnet') return;
  banner.innerHTML = `<strong>${NET_NAME[net]} — test coins, no value.</strong> Results come from mempool.space’s ${NET_NAME[net]} explorer. Prices are hidden on test networks.`;
}
showBanner();
