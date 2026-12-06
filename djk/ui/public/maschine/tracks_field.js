// Compact track field of a TAKT-16 machine or a free box in the place view: one small tile per track (2 rows of 8 for sixteen tracks), labelled T1..Tn
// (or the track name, shortened). A tile is lit when the track has a cell in the pattern it plays, dimmed when its unit is muted; a click toggles MUTE of
// that track through the route of the housing (POST /maschine/kanal {platz, ziel: nr, mute}). No knobs here.
// baueSpurenFeld(slot, { sende(pfad, daten), platz, stand() -> MEintrag | null }) -> { zeichne(ansicht), schliesse() }.
import { el } from '../page_state.js';

const LABEL_MAX = 5;
// T<nr> for a track without an own name: no name, T<nr>, or the default name M<place>.<nr> (any place number when the place is not given)
export const feldLabel = (s, nr, platz) => {
  const n = typeof s?.name === 'string' ? s.name.trim() : '';
  const standard = platz === undefined ? new RegExp(`^M\\d+\\.${nr}$`).test(n) : n === `M${platz}.${nr}`;
  return !n || n === `T${nr}` || standard ? `T${nr}` : n.length > LABEL_MAX ? `${n.slice(0, LABEL_MAX - 1)}…` : n;
};

export function baueSpurenFeld(slot, opt) {
  const { sende, platz } = opt;
  let zu = false;
  const wurzel = el('div', 'ma-spur-feld');
  wurzel.setAttribute('role', 'group'); wurzel.setAttribute('aria-label', 'Tracks');
  wurzel.hidden = true;
  slot.append(wurzel);
  const kacheln = [];   // { nr, knoten }

  function baueKachel(nr) {
    const b = el('button', 'ma-spur-kachel', `T${nr}`);
    b.setAttribute('type', 'button'); b.dataset.spur = String(nr); b.setAttribute('aria-pressed', 'false');
    b.addEventListener('click', () => {
      const stumm = !!opt.stand?.()?.kanal?.[String(nr)]?.mute;
      sende('/maschine/kanal', { platz, ziel: nr, mute: !stumm });
    });
    wurzel.append(b);
    return { nr, knoten: b };
  }

  function zeichne(a) {
    if (zu) return;
    const e = opt.stand?.() ?? null;
    const n = a && (a.typ === 'takt16' || a.typ === 'frei') ? Math.min(16, a.spuren.length) : 0;
    wurzel.hidden = n === 0;
    wurzel.dataset.spuren = String(n);
    while (kacheln.length < n) kacheln.push(baueKachel(kacheln.length + 1));
    while (kacheln.length > n) kacheln.pop().knoten.remove();
    for (const k of kacheln) {
      const s = a.spuren[k.nr - 1];
      const stumm = !!a.kanal?.[String(k.nr)]?.mute;
      const zellen = e?.spuren?.[k.nr - 1]?.zellen;
      const an = !!s?.spielt && zellen?.[s.spielt - 1] != null;
      k.knoten.textContent = feldLabel(s, k.nr);   // no place number: a default name of any place (a box carried over from another place) shows as T<nr>
      k.knoten.title = `${s?.name || `M${platz}.${k.nr}`}${stumm ? ' (muted)' : ''}`;
      k.knoten.classList.toggle('an', an); k.knoten.classList.toggle('stumm', stumm);
      k.knoten.setAttribute('aria-pressed', String(stumm));
    }
  }
  return { zeichne, schliesse() { zu = true; kacheln.length = 0; wurzel.remove(); } };
}
