// RAWLINE, compact track field of a place (closes the lowline gap "compact track field missing", tracks_field.js): ONE track with its name tile (lit while
// a pattern plays, click = MUTE), the playing pattern (P<n>, a dot when none) and the compact strip of the track (level and MUTE, POST /maschine/kanal).
// baueRawlineSpurFeld(slot, { sende(pfad, daten), platz, stand() -> MEintrag | null, melde? }) -> { zeichne(ansicht), schliesse() }.
import { el } from '../page_state.js';
import { baueKanal } from './channel.js';
import { pultPlaceIds } from '../pult.js';

export function baueRawlineSpurFeld(slot, opt) {
  const { sende, platz } = opt;
  let zu = false;
  const wurzel = el('div', 'ma-rl-feld'); wurzel.setAttribute('role', 'group'); wurzel.setAttribute('aria-label', 'Track'); wurzel.hidden = true;
  const kachel = el('button', 'ma-rl-kachel tb tb-klein', 'T1'); kachel.setAttribute('type', 'button'); kachel.dataset.spur = '1'; kachel.setAttribute('aria-pressed',
    'false');
  kachel.addEventListener('click', () => {
    const stumm = !!opt.stand?.()?.kanal?.['1']?.mute;
    sende('/maschine/kanal', { platz, ziel: 1, mute: !stumm });
  });
  const muster = el('span', 'ma-rl-muster', '·'); muster.title = 'Playing pattern';
  const streifenSlot = el('div', 'ma-rl-streifen');
  wurzel.append(kachel, muster, streifenSlot);
  slot.append(wurzel);
  const streifen = baueKanal(streifenSlot, { sende, platz, ziel: 1, kompakt: true, kopf: null, melde: opt.melde,
    stand: () => opt.stand?.()?.kanal?.['1'] ?? null });

  function zeichne(a) {
    if (zu) return;
    const da = !!a && a.typ === 'rawline' && a.spuren.length > 0;
    wurzel.hidden = !da;
    if (!da) return;
    const s = a.spuren[0], stumm = !!a.kanal?.['1']?.mute, spielt = s?.spielt ? Number(s.spielt) : 0;
    kachel.classList.toggle('an', spielt > 0); kachel.classList.toggle('stumm', stumm);
    kachel.setAttribute('aria-pressed', String(stumm));
    kachel.title = `${s?.name || `${pultPlaceIds[platz - 1]}.1`}${stumm ? ' (muted)' : ''}`;
    muster.textContent = spielt > 0 ? `P${spielt}` : '·';
    streifen.zeichne(a.kanal?.['1'] ?? null);
  }
  return { zeichne, schliesse() { zu = true; streifen.schliesse(); wurzel.remove(); } };
}
