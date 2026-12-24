// The cell writer and the UNDO history of the compact deck (no DOM): what the sequence window of a machine place writes when a step is edited by hand.
// It is the write path of the large faces, once for every track / unit of the place:
//   - an edit that changes only the NOTES of a cell the project has goes out as a note diff (POST /maschine/noten, notes_writer.js), so it never overwrites
//     what another writer (a recording, the large view) put there; anything else is a whole-cell write (POST /maschine/zelle);
//   - the cell is shown at once (`lokal`, drawn ahead) and dropped when the project has the server's version (`abgleich`), never while a write is in flight;
//   - UNDO / REDO is the page-local pattern history of the faces (pattern_history.js): the cell before a hand edit is kept per cell (place, track, pattern);
//     UNDO writes it back through the same path. UNDO takes back the cell edited last, the next UNDO the one before; a refused write takes its step back out.
// A drag shows its value with `vorschau` (no write); the write at the end of the gesture keeps the cell before the gesture (`schreibe(..., { alt })`).
// baueBearbeiter({ platz, sende(pfad, daten) -> Promise<{ok, j}>, projekt() -> live project | null, stand() -> MEintrag | null, beiAenderung() })
//   -> { zelle(nr, slot), projektMit(projekt), abgleich(), vorschau(nr, slot, zelle), verwirfVorschau(nr), schreibe(nr, slot, zelle, { alt?, verlauf? }),
//        zurueck(), vor(), kannZurueck(), kannVor(), abonniere(f) -> stop }
import { neuerNotenSchreiber } from './notes_writer.js';
import { neuerMusterVerlauf, verlaufSchluessel } from './pattern_history.js';
import { spurObjekt } from './sequenz_model.js';

const ohneNoten = (z) => JSON.stringify({ ...z, noten: undefined });
const neueZelle = (slot) => ({ name: `P${slot}`, farbe: slot - 1, art: 'midi', laenge_beats: 4, noten: [] });

export function baueBearbeiter({ platz, sende, projekt, stand, beiAenderung }) {
  const verlauf = neuerMusterVerlauf();
  const spuren = new Map();   // track nr -> { lokal, offen, flug, noten, ausstehend }
  const reihe = [];           // [{ nr, slot }]: the cells edited by hand, the last one at the end (UNDO takes the last that has a step to take back)
  let rueck = null;           // the cell UNDO took back last (REDO writes it again)
  const gruppe = () => stand?.()?.gruppe_id ?? null;
  const vKey = (nr, slot) => verlaufSchluessel(platz, nr, slot, gruppe());
  const projektZelle = (nr, slot) => spurObjekt(projekt?.() ?? null, gruppe(), nr)?.mzellen?.[slot - 1] ?? null;

  function zustand(nr) {
    let s = spuren.get(nr);
    if (s) return s;
    s = { lokal: null, offen: 0, flug: 0, ausstehend: new Set() };
    s.noten = neuerNotenSchreiber({
      sende, kopf: () => ({ platz, spur: nr }), lokal: () => s.lokal, projektZelle: () => projektZelle(nr, s.lokal?.slot ?? 1),
      offen: (d) => { s.offen += d; },
      danach: () => { if (!s.noten.laeuft() && s.flug === 0) s.ausstehend.clear(); beiAenderung(); },   // answered and nothing follows: the steps are final
      fehler: () => { s.lokal = null; for (const a of s.ausstehend) verlauf.verwirf(a.k, a.e); s.ausstehend.clear(); },
    });
    spuren.set(nr, s);
    return s;
  }

  /** The cell of a track in a pattern as it is shown: the drawn-ahead one, else the project's. */
  function zelle(nr, slot) {
    const s = spuren.get(nr);
    return s?.lokal && s.lokal.slot === slot ? s.lokal.zelle : projektZelle(nr, slot);
  }

  /** The project with the drawn-ahead cells put in (a copy; the project itself is never changed), or the project itself when nothing is drawn ahead. */
  function projektMit(p) {
    const gid = gruppe();
    if (!p || !gid) return p;
    const aktiv = [...spuren.entries()].filter(([, s]) => s.lokal);
    if (!aktiv.length) return p;
    const liste = (p.spuren ?? []).filter((x) => x.ausgang?.art === 'gruppe' && x.ausgang.id === gid).sort((a, b) => a.nr - b.nr);
    const ersatz = new Map();
    for (const [nr, s] of aktiv) {
      const sp = liste[nr - 1];
      if (!sp) continue;
      const mz = [...(sp.mzellen ?? [])];
      while (mz.length < s.lokal.slot) mz.push(null);
      mz[s.lokal.slot - 1] = s.lokal.zelle;
      ersatz.set(sp, { ...sp, mzellen: mz });
    }
    return ersatz.size ? { ...p, spuren: p.spuren.map((x) => ersatz.get(x) ?? x) } : p;
  }

  // the project has the server's version: drop the drawn-ahead one (never a drag preview, never while a write is in flight)
  function abgleich() {
    for (const [nr, s] of spuren) {
      if (s.lokal && !s.lokal.vorschau && s.offen === 0 && s.flug === 0 && projektZelle(nr, s.lokal.slot) !== s.lokal.basis) s.lokal = null;
    }
  }

  function setzeLokal(nr, slot, neu, s, vorschau) {
    if (!s.lokal || s.lokal.slot !== slot) { s.lokal = { slot, spur: nr, basis: projektZelle(nr, slot), zelle: neu, vorschau }; s.noten.vergiss(); }
    s.lokal.zelle = neu; s.lokal.vorschau = vorschau;
  }
  function vorschau(nr, slot, neu) { setzeLokal(nr, slot, neu, zustand(nr), true); beiAenderung(); }
  function verwirfVorschau(nr) { const s = spuren.get(nr); if (s?.lokal?.vorschau) { s.lokal = null; beiAenderung(); } }

  /** Writes `neu` as the cell of the track in the pattern. `o.alt`: the cell before the gesture (default: the one shown); `o.verlauf === false`: no hand edit
   *  (UNDO / REDO itself): the cell before it is not kept. */
  function schreibe(nr, slot, neu, o = {}) {
    const s = zustand(nr), k = vKey(nr, slot);
    const alt = o.alt !== undefined ? o.alt : zelle(nr, slot);
    const e = o.verlauf === false ? null : verlauf.merke(k, alt ?? null, neu);
    if (e) {
      s.ausstehend.add({ k, e });
      const i = reihe.findIndex((x) => x.nr === nr && x.slot === slot);
      if (i >= 0) reihe.splice(i, 1);
      reihe.push({ nr, slot }); if (reihe.length > 16) reihe.shift();
      rueck = null;
    }
    const nurNoten = !!alt && !!projektZelle(nr, slot) && s.flug === 0 && ohneNoten(alt) === ohneNoten(neu);
    setzeLokal(nr, slot, neu, s, false);
    if (nurNoten) { beiAenderung(); return s.noten.sende(); }
    s.offen++; s.flug++;
    beiAenderung();
    return sende('/maschine/zelle', { platz, spur: nr, slot, zelle: neu }).then((r) => {
      s.offen--; s.flug--; s.noten.vergiss();
      if (!r?.ok) { s.lokal = null; if (e) { verlauf.verwirf(k, e); s.ausstehend.delete([...s.ausstehend].find((a) => a.e === e)); } }
      else if (s.offen === 0 && s.flug === 0) s.ausstehend.clear();
      beiAenderung();
      return r;
    });
  }

  const kann = (art, x) => (art === 'zurueck' ? verlauf.kannZurueck(vKey(x.nr, x.slot)) : verlauf.kannVor(vKey(x.nr, x.slot)));
  // the cell UNDO / REDO works on: UNDO the last edited one that has a step to take back; REDO the one UNDO took back last, else the last that has a step
  function ziel(art) {
    if (art === 'vor' && rueck && kann('vor', rueck)) return rueck;
    for (let i = reihe.length - 1; i >= 0; i--) if (kann(art, reihe[i])) return reihe[i];
    return null;
  }
  function schritt(art) {
    const x = ziel(art);
    if (!x) return undefined;
    const z = verlauf[art](vKey(x.nr, x.slot), zelle(x.nr, x.slot), () => neueZelle(x.slot));
    if (art === 'zurueck') rueck = x;
    return z ? schreibe(x.nr, x.slot, z, { verlauf: false }) : undefined;
  }
  return {
    zelle, projektMit, abgleich, vorschau, verwirfVorschau, schreibe,
    zurueck: () => schritt('zurueck'), vor: () => schritt('vor'),
    kannZurueck: () => ziel('zurueck') !== null,
    kannVor: () => ziel('vor') !== null,
    abonniere: (f) => verlauf.abonniere(f),
  };
}
