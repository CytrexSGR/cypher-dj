// Counts on the type chips of the library view (UI gap: GET /klaenge/karte): LOOPS and SAMPLES carry how many sounds the media library holds
// of that kind; the title names the ones only the live set can use and the biggest packs.
const TYP_CHIP = { loop: { wort: 'loop', mehrzahl: 'loops' }, oneshot: { wort: 'sample', mehrzahl: 'samples' } };
const zahl = (n) => new Intl.NumberFormat('en-GB').format(n);

/** The count and the title text per chip type from an answer of GET /klaenge/karte. Pure; null when the answer has no counts. */
export function karteAnsicht(k) {
  if (!k || typeof k !== 'object' || !k.je_typ) return null;
  const packs = (Array.isArray(k.packs) ? k.packs : []).slice(0, 3).map((p) => `${p.pack} ${zahl(p.gesamt)}`);
  const aus = {};
  for (const [typ, t] of Object.entries(TYP_CHIP)) {
    const z = k.je_typ[typ];
    if (!z || typeof z.gesamt !== 'number') continue;
    const teile = [`${zahl(z.gesamt)} ${z.gesamt === 1 ? t.wort : t.mehrzahl} in the media library`];
    if (z.nur_live > 0) teile.push(`${zahl(z.nur_live)} only for the live set`);
    if (typ === 'oneshot' && packs.length) teile.push(`biggest packs: ${packs.join(', ')}`);
    if (typ === 'loop' && k.loopbib > 0) teile.push(`${zahl(k.loopbib)} of them from your loop library`);
    aus[typ] = { zahl: zahl(z.gesamt), titel: teile.join(' \u00b7 ') };
  }
  return aus;
}

/** Puts the counts on the chips (data-typ). A chip keeps its label and gets one count span; a second call updates it. */
export function zeigeKarte(chips, k) {
  const a = karteAnsicht(k);
  if (!a) return false;
  for (const b of chips) {
    const e = a[b.dataset.typ];
    if (!e) continue;
    let s = b.querySelector('.st-zahl');
    if (!s) { s = document.createElement('span'); s.className = 'st-zahl'; b.append(' ', s); }
    s.textContent = e.zahl;
    b.title = e.titel;
  }
  return true;
}

/** Reads the map and shows it; a refusal, a missing library or a network failure leaves the chips as they are. */
export async function ladeKarte(chips, holen = (u) => fetch(u).then(async (r) => ({ status: r.status, j: await r.json().catch(() => null) }))) {
  try {
    const r = await holen('/klaenge/karte');
    return r.status === 200 && r.j?.mediathek !== 'fehlt' ? zeigeKarte(chips, r.j) : false;
  } catch { return false; }
}
