// TAKT-16 face in the housing (also the face of a free box, where the middle follows the kind of the selected track: an RB-338 track shows the 303 unit
// of rb_unit.js with its own REC, bank and strip, the right column then keeps the master only):
// three columns like the RB-338 box. Left: the track column (16 rows: name, playing slot, MUTE, MIX; a click selects the
// track). Middle: the TAKT face of the selected track (bar.js, unchanged). Right: the head `TRACK <n>`, the strip of the selected track (MIX, PAN,
// DELAY send, MUTE: a TAKT track has no stage of its own) and the master column (full set, DELAY FBACK). Strip writes are POST /maschine/kanal, never
// /maschine/live; a stand entry of an old stored box without master stages reads "off" and the first write creates the stage (the server does that).
// baueTaktGehaeuse(slot, ctx) -> { zeichne(), schliesse(), gehalten() }; ctx is the face context of gross.js plus `seite` (page state, `seite.spur`)
// and `beiAenderung?()` (the frame's redraw).
// REC (head of the track strip, like the RB-338 unit): arms the take of the selected track (POST /maschine/aufnahme),
// ODUB/REPL is the mode of the next arm, UNDO PASS takes back the newest pass; while REC is lit the face's trig keys are pads (bar_eingabe.js) and the held
// pads are released before the disarm is posted and when the housing closes. Optional ctx: `fokus?(spur_id)`, `noten?` (the note sender).
// Track bank (right column, like an RB-338 unit): 16 keys of the selected track, track START/STOP, CHAIN, COPY, CLEAR, all with `spur: <track>`. A click on a
// filled key launches that track and clears the pin; shift or an empty key pins the pattern for editing (page state `seite.einheiten[nr].gewaehlt`). The face
// edits the pinned pattern, else the one the track waits for or plays, else the machine's edit pattern (bearbeitZiel). The frame bank launches the whole row.
import { el } from '../page_state.js';
import { baueKanal, TAKT_FELDER } from './channel.js';
import { baueSpurenSpalte } from './tracks_spalte.js';
import { baueTaktFace } from './bar.js';
import { baueRbEinheit } from './rb_unit.js';
import { baueTaktEingabe } from './bar_eingabe.js';
import { neuerNotenSender } from './write.js';
import { baueKetteTaste } from './chain_key.js';
import { baueMusterTasten } from './pattern_key.js';
import { maschineAnsicht, bearbeitZiel } from './model.js';

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };

export function baueTaktGehaeuse(slot, ctx) {
  let zu = false, spurGebaut = null;
  const wurzel = el('div', 'tg-gehaeuse');
  const links = el('div', 'tg-spalte tg-links'), mitte = el('div', 'tg-spalte tg-mitte'), rechts = el('div', 'tg-spalte tg-rechts');
  const kopf = el('div', 'kz-kopf tg-kopf', `TRACK ${ctx.spur()}`);
  const streifenSlot = el('div', 'tg-streifen'), masterSlot = el('div', 'tg-master');
  const recTaste = taste('tg-rec', 'REC', 'Record what you tap on the trig keys into the running pattern of this track');
  const modusTaste = taste('tg-modus', 'ODUB', 'Overdub: notes are added to the pattern');
  const undoPass = taste('tg-undo-pass', 'UNDO PASS', 'Take back the newest recorded pass of this track');
  const recReihe = el('div', 'tg-rec-reihe');
  recReihe.append(recTaste, modusTaste, undoPass);
  const bankBlock = el('div', 'tg-bank-block'), bank = el('div', 'tg-bank'), bankReihe = el('div', 'tg-bank-reihe');
  const startTaste = taste('tg-start', 'START', 'Start this track with the selected pattern');
  const stoppTaste = taste('tg-stopp', 'STOP', 'Stop this track at the grid');
  bankBlock.append(bank, bankReihe);
  rechts.append(kopf, recReihe, bankBlock, streifenSlot, masterSlot);
  wurzel.append(links, mitte, rechts);
  slot.append(wurzel);

  const stand = () => ctx.stand();
  const spalte = baueSpurenSpalte(links, { sende: ctx.sende, platz: ctx.platz, melde: ctx.melde, stand, gewaehlt: () => ctx.spur(),
    waehle: (nr) => { if (ctx.seite) ctx.seite.spur = nr; if (ctx.beiAenderung) ctx.beiAenderung(); else zeichne(); } });
  let modus = 'overdub', recZuletzt = false;
  const aufn = () => stand()?.spuren?.[ctx.spur() - 1]?.aufnahme ?? null;
  const modusJetzt = () => aufn()?.modus ?? modus;
  const spurId = () => stand()?.spuren?.[ctx.spur() - 1]?.spur_id ?? null;
  let face = null;
  const eigeneSeite = {};   // the pin without ctx.seite
  const pin = () => { const e = ctx.seite ? (ctx.seite.einheiten ??= {}) : eigeneSeite; return (e[ctx.spur()] ??= { gewaehlt: null }); };
  const lauf = () => stand()?.spuren?.[ctx.spur() - 1]?.lauf ?? null;
  const mSlot = () => bearbeitZiel(lauf(), pin().gewaehlt, ctx.editMuster());
  const ansicht = () => maschineAnsicht(stand(), ctx.platz).spuren[ctx.spur() - 1] ?? null;
  const kette = baueKetteTaste({ klasse: 'tg-kette', titel: 'Chain of this track: press pattern keys, press again to launch them in turn (Esc clears)',
    sende: (liste) => ctx.sende('/maschine/start', { platz: ctx.platz, kette: liste, spur: ctx.spur() }),
    stand: () => stand()?.spuren?.[ctx.spur() - 1]?.kette ?? null, beiAn: () => kopie.escape(), beiAenderung: () => zeichne() });
  const kopie = baueMusterTasten({ klasse: 'tg-kopie', beiAn: () => kette.escape(), beiAenderung: () => zeichne(),
    sende: (daten) => ctx.sende('/maschine/muster', { platz: ctx.platz, ...daten, spur: ctx.spur(), nach_spur: ctx.spur() }),
    markiere: (r) => bankTasten?.forEach((b, i) => b.classList.toggle('quelle', r === i + 1)) });
  kopie.kopieren.classList.add('tg-kopie'); kopie.leeren.classList.add('tg-leeren');
  const bankTasten = Array.from({ length: 16 }, (_, i) => {
    const r = i + 1, b = taste('tg-muster', String(r), `Pattern ${r} of this track`);
    b.dataset.muster = String(r);
    b.addEventListener('click', (e) => {
      if (kopie.nimm(r) || kette.nimm(r)) return;
      const startet = !e?.shiftKey && (ansicht()?.muster?.[i]?.zustand ?? 'leer') !== 'leer';
      pin().gewaehlt = startet ? null : r;   // a launch hands the edit target to the play state; shift or an empty key pins
      if (startet) ctx.sende('/maschine/start', { platz: ctx.platz, muster: r, spur: ctx.spur() });
      zeichne();
    });
    bank.append(b);
    return b;
  });
  startTaste.addEventListener('click', () => ctx.sende('/maschine/start', { platz: ctx.platz, muster: mSlot(), spur: ctx.spur() }));
  stoppTaste.addEventListener('click', () => ctx.sende('/maschine/stopp', { platz: ctx.platz, spur: ctx.spur() }));
  bankReihe.append(startTaste, stoppTaste, kette.knoten, kopie.kopieren, kopie.leeren);
  wurzel.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && (kopie.escape() || kette.escape())) { e.preventDefault?.(); e.stopPropagation?.(); }
  });
  const eingabe = baueTaktEingabe({ sender: ctx.noten ?? neuerNotenSender({ melde: ctx.melde }), platz: ctx.platz, spur: () => ctx.spur(),
    ton: () => face?.vorgabe?.().ton ?? 60, vel: () => face?.vorgabe?.().vel ?? 100 });
  // The middle face follows the kind of the selected track (a free box mixes both): an RB-338 track is a 303 unit with its own bank, REC, CHAIN and
  // strip, every other track the TAKT face. The unit is built for one track number, the TAKT face follows ctx.spur(); each is rebuilt only when needed.
  let mitteArt = null, mitteNr = 0, mitteBox = null;
  function artVon(nr) {
    if (stand()?.typ !== 'frei') return 'bk';
    const id = stand()?.spuren?.[nr - 1]?.spur_id, g = (ctx.projekt?.()?.spuren ?? []).find((x) => x.id === id)?.geraet;
    return g?.art === 'intern' && g?.name === 'rb338' ? 'rb' : 'bk';
  }
  function stelleMitte(art, nr) {
    if (art === mitteArt && (art === 'bk' || nr === mitteNr)) return;
    eingabe.aus(); recZuletzt = false;   // no pad stays down when the face changes
    face?.schliesse?.(); mitteBox?.remove();
    mitteBox = el('div', `tg-mitte-box tg-${art}`); mitte.append(mitteBox);
    face = art === 'rb' ? baueRbEinheit(mitteBox, ctx, nr)
      : baueTaktFace(mitteBox, { ...ctx, editMuster: mSlot, rec: () => (aufn() ? eingabe : null) });
    mitteArt = art; mitteNr = nr;
  }
  stelleMitte(artVon(ctx.spur()), ctx.spur());
  recTaste.addEventListener('click', () => {
    const nr = ctx.spur();
    if (aufn()) { eingabe.aus().then(() => ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: nr, an: false })); return; }
    ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: nr, an: true, modus });
    const id = spurId();
    if (id) ctx.fokus?.(id);
  });
  modusTaste.addEventListener('click', () => {
    modus = modusJetzt() === 'ersetzen' ? 'overdub' : 'ersetzen';
    if (aufn()) ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: ctx.spur(), an: true, modus });
    zeichne();
  });
  undoPass.addEventListener('click', () => { if (!undoPass.disabled) ctx.sende('/maschine/aufnahme_zurueck', { platz: ctx.platz, spur: ctx.spur() }); });
  const master = baueKanal(masterSlot, { sende: ctx.sende, platz: ctx.platz, ziel: 'master', melde: ctx.melde, stand: () => stand()?.kanal?.master ?? null });
  let streifen = null;

  function baueStreifen(nr) {
    streifen?.schliesse(); streifenSlot.replaceChildren();
    streifen = baueKanal(streifenSlot, { sende: ctx.sende, platz: ctx.platz, ziel: nr, felder: TAKT_FELDER, kopf: null, melde: ctx.melde,
      stand: () => stand()?.kanal?.[String(nr)] ?? null });
    spurGebaut = nr;
  }
  function zeichne() {
    if (zu) return;
    const nr = ctx.spur(), art = artVon(nr);
    stelleMitte(art, nr);
    for (const k of [kopf, recReihe, bankBlock, streifenSlot]) k.hidden = art === 'rb';   // the unit brings its own head, REC, bank and strip
    if (nr !== spurGebaut) baueStreifen(nr);
    kopf.textContent = `TRACK ${nr}`;
    const a = aufn(), scharf = a !== null;
    if (recZuletzt && !scharf) eingabe.aus();   // REC went off elsewhere (the hand, a refusal): no pad stays down
    recZuletzt = scharf;
    recTaste.classList.toggle('an', scharf); recTaste.setAttribute('aria-pressed', String(scharf));
    modusTaste.textContent = modusJetzt() === 'ersetzen' ? 'REPL' : 'ODUB';
    modusTaste.title = modusJetzt() === 'ersetzen' ? 'Replace: the first pass clears the pattern, then notes are added'
      : 'Overdub: notes are added to the pattern';
    undoPass.disabled = !(a?.schritte > 0);
    const ans = ansicht(), be = mSlot();
    bankTasten.forEach((b, i) => {
      const m = ans?.muster?.[i], wartetAuf = m?.zustand === 'spielt' && lauf()?.aendert === true;
      b.className = `tg-muster ${m?.zustand ?? 'leer'}${i + 1 === be ? ' bearbeitet' : ''}${wartetAuf ? ' aendert' : ''}`;
      b.title = wartetAuf ? 'Your edit sounds from the next pass' : `Pattern ${i + 1} of this track`;
      b.setAttribute('aria-pressed', String(m?.zustand === 'spielt'));
      if (m?.farbe) b.style.setProperty('--ma-farbe', m.farbe);
    });
    startTaste.disabled = (ans?.muster?.[be - 1]?.zustand ?? 'leer') === 'leer';
    kette.zeichne(); kopie.zeichne();
    spalte.zeichne();
    face.zeichne?.();
    streifen.zeichne(stand()?.kanal?.[String(nr)] ?? null);
    master.zeichne(stand()?.kanal?.master ?? null);
  }
  function schliesse() {
    if (zu) return;
    zu = true;
    eingabe.aus(); face?.schliesse?.(); spalte.schliesse(); streifen?.schliesse(); master.schliesse();
    wurzel.remove();
  }
  return { zeichne, schliesse, gehalten: () => face?.gehalten?.() ?? false };
}
