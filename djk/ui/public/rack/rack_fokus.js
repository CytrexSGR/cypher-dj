// The drum rack tells the controller focus which page of pads it shows (drum rack W3-C). The pads of a controller (LPD8, Launchkey) play the rack of stream 1:
// the page server maps pad k to rack pad k of the page that was told here (areas/controller/pads_stream.ts), so the page id is `rack-<pads per page>-<page from 1>`.
//   * a touch of the rack (pointerdown) puts the rack of stream 1 in front: POST /controller/fokus {kanal: 'erz/1', seite} through the shared sender (controller_fokus.js);
//   * afterwards a change of the page or of the kit's notes is told again, but only while the rack is the source that spoke last and is shown, so a synth in front is never
//     pulled back; the window focus asks the rack like any source.
// Only stream 1 plays from the pads (W3-C): the rack of another stream binds nothing.
import { fokus as geteilterFokus } from '../controller_fokus.js';
import { stromKanal } from '../kanaele.js';

const QUELLE = 'rack';
export const rackSeitenId = (pro, seite) => `rack-${pro}-${seite + 1}`;

/** `opt`: { wurzel, strom, pro (pads per page), seite () -> 0-based page, noten () -> the pads of the kit, fokus? }. Returns { pruefe } to call after every redraw. */
export function bindeRackFokus({ wurzel, strom, pro, seite, noten, fokus = geteilterFokus }) {
  if (strom !== 1) return { pruefe() {} };
  const zeigt = () => !!wurzel.isConnected && !wurzel.hidden && wurzel.offsetParent !== null;
  const auswahl = () => ({ kanal: stromKanal(1), seite: rackSeitenId(pro, seite()) });
  const signatur = () => `${pro}|${seite()}|${(noten() ?? []).map((p) => (typeof p === 'number' ? p : p?.note)).join(',')}`;
  let gemeldet = '';
  fokus.registriere(QUELLE, () => (gemeldet !== '' && zeigt() ? auswahl() : null));
  const melde = () => {
    if (!zeigt()) return false;
    gemeldet = signatur();
    fokus.melde(auswahl(), QUELLE, { erzwingen: true });
    return true;
  };
  wurzel.addEventListener('pointerdown', melde);
  // the drums tab and the drums row (strudel_module.js via meldeStimme) put the shown rack in front the same way as a touch of the rack
  if (wurzel.dataset) wurzel.dataset.rackFokus = String(strom);
  wurzel._rackFokus = melde;
  return {
    pruefe() {
      if (gemeldet === '' || !zeigt() || fokus.zuletzt() !== QUELLE) return;
      const s = signatur();
      if (s === gemeldet) return;
      gemeldet = s;
      fokus.melde(auswahl(), QUELLE, { erzwingen: true });
    },
  };
}
