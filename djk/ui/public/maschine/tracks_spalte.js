// Track column of the housing (TAKT-16 face): one row per member track of the machine: the name (T1..Tn), the slot the track plays (`·` when silent, the
// waiting slot blinks), and the compact strip of the track (MUTE and MIX, writes POST /maschine/kanal {platz, ziel: nr}). A click on the row outside the strip
// selects the track. Rows are built once per track count and updated in place. The stand entry is `stand().spuren[i].lauf` (a stand without per-track `lauf`
// falls back to the machine's `lauf`), `stand().spuren[i].kette` (a running chain, shown as text) and `stand().kanal[nr]` for the strip.
// baueSpurenSpalte(slot, { sende, platz, melde?, stand() -> MEintrag | null, gewaehlt() -> 1..n, waehle(nr), name?(nr) -> text shown where a track
// has no sample }) -> { zeichne(), schliesse() }.
import { el } from '../page_state.js';
import { baueKanal } from './channel.js';
import { pultPlaceIds } from '../pult.js';
import { ketteText } from './chain_key.js';

// true when `knoten` is `von` or sits below it
const unter = (knoten, von) => { for (let k = knoten; k; k = k.parentElement) if (k === von) return true; return false; };

export function baueSpurenSpalte(slot, opt) {
  const { sende, platz } = opt;
  let zu = false;
  const wurzel = el('div', 'ma-spur-spalte');
  wurzel.setAttribute('role', 'group'); wurzel.setAttribute('aria-label', 'Tracks');
  slot.append(wurzel);
  const zeilen = [];   // { nr, wurzel, name, lauf, kette, streifen }

  function baueZeile(nr) {
    const z = el('div', 'ma-spur-zeile');
    z.dataset.spur = String(nr);
    z.setAttribute('role', 'button'); z.setAttribute('aria-pressed', 'false');
    const name = el('span', 'ma-spur-name', `T${nr}`), lauf = el('span', 'ma-spur-lauf', '·'), kette = el('span', 'ma-spur-kette', '');
    const streifenSlot = el('div', 'ma-spur-streifen');
    const klang = el('span', 'ma-spur-klang', '');   // the sample of a TAKT track; hidden for every other track
    klang.hidden = true;
    z.append(name, klang, lauf, streifenSlot, kette);
    z.addEventListener('click', (e) => { if (!unter(e.target, streifenSlot)) opt.waehle(nr); });
    const streifen = baueKanal(streifenSlot, { sende, platz, ziel: nr, kompakt: true, kopf: null, melde: opt.melde,
      stand: () => opt.stand()?.kanal?.[String(nr)] ?? null });
    wurzel.append(z);
    return { nr, wurzel: z, name, klang, lauf, kette, streifen };
  }

  function zeichne() {
    if (zu) return;
    const e = opt.stand();
    const spuren = e?.spuren ?? [];
    while (zeilen.length < spuren.length) zeilen.push(baueZeile(zeilen.length + 1));
    while (zeilen.length > spuren.length) { const z = zeilen.pop(); z.streifen.schliesse(); z.wurzel.remove(); }
    const gewaehlt = opt.gewaehlt();
    for (const z of zeilen) {
      const s = spuren[z.nr - 1];
      z.name.title = s?.name || `${pultPlaceIds[platz - 1]}.${z.nr}`;
      const was = s?.sample ?? opt.name?.(z.nr) ?? '';   // the sample of the track, else the instrument of a free box
      z.klang.textContent = was; z.klang.title = was; z.klang.hidden = !was;
      const l = s?.lauf ?? e?.lauf ?? null;
      z.lauf.textContent = l?.muster ? String(l.muster) : '·';
      z.lauf.classList.toggle('wartend', l?.wartend?.muster != null);
      z.kette.textContent = ketteText(s?.kette); z.kette.hidden = !z.kette.textContent;   // a running track chain, e.g. `CHAIN 1 [1] 2`
      const an = z.nr === gewaehlt;
      z.wurzel.classList.toggle('an', an); z.wurzel.setAttribute('aria-pressed', String(an));
      z.streifen.zeichne(e?.kanal?.[String(z.nr)] ?? null);
    }
  }
  return { zeichne, schliesse() { zu = true; for (const z of zeilen) z.streifen.schliesse(); zeilen.length = 0; wurzel.remove(); } };
}
