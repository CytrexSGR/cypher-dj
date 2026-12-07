// One 303 unit of the RB-338 face: 16 step keys, the edit row of the selected step (note keyboard, octave, accent, slide, gate), LEN and the knob row.
// It edits the cell of machine track `nr` (1-based) in the edit pattern, read from the live project through rb_schritte.js, and writes the WHOLE cell with
// POST /maschine/zelle (one gesture = one write). The drawing follows an edit at once (optimistic) and the server's version after the next read.
// Bank: the unit's own 16 pattern keys. A key launches THIS unit (POST /maschine/start {platz, muster, spur: nr}); a shift-click or an empty key only selects
// the pattern for editing. The selection is the page state `ctx.seite.einheiten[nr].gewaehlt` (absent: the machine's edit pattern, ctx.editMuster()).
// Unit API: baueRbEinheit(slot, ctx, nr) -> { zeichne(), schliesse() }; rb338.js stacks the units into the face.
// REC (left column): arms the recording take of THIS unit (POST /maschine/aufnahme), lit from the stand (`spuren[nr-1].aufnahme`). While REC is lit the face
// keyboard and the computer keys play the unit (rb_eingabe.js), the step editor does not edit, DOWN/UP move the playing octave, ACCENT latches the velocity.
// Knobs: while dragged, `ctx.live(key, value, nr)` (optional, one call per move) lets the sound follow; the cell (`regler`) is written once at gesture end.
import { el } from '../page_state.js';
import { knopf } from '../session/strip.js';
import { starteTakt } from '../session/waves.js';
import { laufSchritt, maschineAnsicht, bearbeitZiel } from './model.js';
import { neuerNotenSchreiber } from './notes_writer.js';
import { gesteEnde, neuerNotenSender } from './write.js';
import { baueRbEingabe } from './rb_eingabe.js';
import { baueKanal } from './channel.js';
import { baueKetteTaste } from './chain_key.js';
import { baueMusterTasten } from './pattern_key.js';
import { RB_BASIS, schritteAusZelle, zelleAusSchritten, setzeSchritt } from './rb_schritte.js';

const NAMEN = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
const SCHWARZ = new Set([1, 3, 6, 8, 10]);
const TASTEN_TEXT = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', 'C'];
export const RB_KNOEPFE = [['cutoff', 'CUTOFF'], ['resonanz', 'RESONANCE'], ['env_mod', 'ENV MOD'], ['decay', 'DECAY'], ['accent', 'ACCENT'], ['tune', 'TUNE'], ['lautstaerke',
  'VOLUME']];
export const HINWEIS = 'This pattern has notes the face does not show (kept as they are)';
const EPS = 1e-6;
const SHUFFLE_PROZENT = 66;   // what SHUFFLE writes into the cell (the model takes 51..80)
const KNOPF_NEUTRAL = 0.5;   // where a knob sits and what a double click writes; never shown as a value (reglerWert is null without a source)

/** Note name in the page's naming: 60 = c3, 36 = c1. */
export const tonName = (ton) => `${NAMEN[((ton % 12) + 12) % 12]}${Math.floor(ton / 12) - 2}`;

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const tippFeld = (t) => { const tag = String(t?.tagName ?? '').toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  || t?.isContentEditable === true; };
const zelleLaenge = (z) => Math.min(16, Math.max(2, Math.round((z?.laenge_beats ?? 4) * 4)));

// true when the cell holds notes the step keys cannot show: off the 16th grid, beyond the end, flagged pitches, or a chord on one step
function verborgenes(zelle, schritte) {
  if (!zelle) return false;
  const L = schritte.length, belegt = new Set();
  if (schritte.some((s) => s.ausserhalb)) return true;
  for (const n of zelle.noten || []) {
    const q = n.beat * 4;
    if (!(n.beat >= 0) || Math.abs(q - Math.round(q)) > EPS || Math.floor(q + EPS) >= L) return true;
    const i = Math.floor(q + EPS);
    if (belegt.has(i)) return true;
    belegt.add(i);
  }
  return false;
}

export function baueRbEinheit(slot, ctx, nr) {
  let zu = false, sel = 0, lokal = null, offen = 0, abo = null;
  let modus = 'overdub', spielOkt = 0, spielAkzent = false, recZuletzt = false;   // REC: mode of the next arm, playing octave, accent latch
  const notenSender = ctx.noten ?? neuerNotenSender({ melde: ctx.melde });
  let zelleFlug = 0;   // whole-cell writes in flight
  const lokalWerte = {};   // knob values the hand holds (until the cell shows them)
  const schmutzig = new Set();
  const eigeneSeite = { gewaehlt: null };   // the unit's page state without ctx.seite

  const wurzel = el('div', 'rb-face rb-einheit'); wurzel.tabIndex = 0; wurzel.setAttribute('tabindex', '0'); wurzel.dataset.einheit = String(nr);
  const kopf = el('div', 'rb-einheit-kopf', `UNIT ${nr}`);
  const kette = baueKetteTaste({ klasse: 'rb-kette', titel: `Chain of unit ${nr}: press pattern keys, press again to launch them in turn (Esc clears)`,
    sende: (liste) => ctx.sende('/maschine/start', { platz: ctx.platz, kette: liste, spur: nr }),
    stand: () => ctx.stand()?.spuren?.[nr - 1]?.kette ?? null, beiAn: () => kopie.escape(), beiAenderung: () => zeichne() });
  const kopie = baueMusterTasten({ klasse: 'rb-kopie', beiAn: () => kette.escape(), beiAenderung: () => zeichne(),
    sende: (daten) => ctx.sende('/maschine/muster', { platz: ctx.platz, ...daten, spur: nr, nach_spur: nr }),
    markiere: (r) => bankTasten?.forEach((b, i) => b.classList.toggle('quelle', r === i + 1)) });
  const bank = el('div', 'rb-bank');
  const bankTasten = Array.from({ length: 16 }, (_, i) => {
    const r = i + 1, b = taste('rb-muster', String(r), `Pattern ${r} of unit ${nr}`);
    b.dataset.muster = String(r);
    b.addEventListener('click', (e) => {
      if (kopie.nimm(r) || kette.nimm(r)) return;
      const zustand = ansichtEinheit()?.muster?.[i]?.zustand ?? 'leer';
      const startet = !e?.shiftKey && zustand !== 'leer';
      einheitSeite().gewaehlt = startet ? null : r;   // a launch hands the edit target to the play state; shift or an empty key pins
      if (startet) ctx.sende('/maschine/start', { platz: ctx.platz, muster: r, spur: nr });
      zeichne();
    });
    bank.append(b);
    return b;
  });
  const schrittReihe = el('div', 'rb-schritte');
  const schrittTasten = [];
  for (let i = 0; i < 16; i++) {
    const b = taste('rb-schritt', '', `Step ${i + 1}`); b.dataset.schritt = String(i);
    const name = el('span', 'rb-name', '·'), marken = el('span', 'rb-marken', '');
    b.append(name, marken);
    b.addEventListener('click', () => { if (b.disabled) return; sel = i; zeichne(); });
    b.addEventListener('dblclick', () => {
      if (b.disabled || rec()) return;
      sel = i; aendere({ gate: schritteJetzt()[i].gate === 'note' ? 'pause' : 'note' }); });
    schrittTasten.push({ b, name, marken });
    schrittReihe.append(b);
  }

  const bearbeitReihe = el('div', 'rb-bearbeiten');
  const klavier = el('div', 'rb-klavier'), tastenKlaviatur = [];
  for (let t = 0; t <= 12; t++) {
    const b = taste(`rb-taste${SCHWARZ.has(t) ? ' schwarz' : ''}`, TASTEN_TEXT[t], `Key ${TASTEN_TEXT[t]}`); b.dataset.taste = String(t);
    b.addEventListener('click', () => { if (!rec()) aendere({ gate: 'note', taste: t }); });
    tastenKlaviatur.push(b); klavier.append(b);
  }
  const oktaveBox = el('div', 'rb-oktave');
  const runter = taste('rb-okt', 'DOWN', 'Octave down'); runter.dataset.okt = '-1';
  const hoch = taste('rb-okt', 'UP', 'Octave up'); hoch.dataset.okt = '1';
  const oktaveWert = el('span', 'rb-okt-wert', '–');
  for (const b of [runter, hoch]) b.addEventListener('click', () => {
    if (b.disabled) return;
    if (rec()) spieleOktave(Number(b.dataset.okt)); else aendereOktave(Number(b.dataset.okt));
  });
  oktaveBox.append(runter, oktaveWert, hoch);
  const akzent = taste('rb-akzent', 'ACCENT', 'Accent (a)'), slide = taste('rb-slide', 'SLIDE', 'Slide into the next note (s)');
  akzent.addEventListener('click', () => {
    if (akzent.disabled) return;
    if (rec()) { spielAkzent = !spielAkzent; zeichne(); } else aendere({ akzent: !schritteJetzt()[sel].akzent });
  });
  slide.addEventListener('click', () => { if (!slide.disabled && !rec()) aendere({ slide: !schritteJetzt()[sel].slide }); });
  const gateBox = el('div', 'rb-gates'), gateTasten = {};
  for (const [g, text, titel] of [['note', 'NOTE', 'Note'], ['pause', 'REST', 'Rest (space)'], ['halten', 'TIE', 'Tie: the note before goes on (t)']]) {
    const b = taste('rb-gate', text, titel); b.dataset.gate = g;
    b.addEventListener('click', () => { if (!b.disabled && !rec()) aendere({ gate: g }); });
    gateTasten[g] = b; gateBox.append(b);
  }
  const laenge = el('label', 'rb-len-box', 'STEPS ');
  const lenFeld = el('input', 'rb-len'); lenFeld.setAttribute('type', 'number'); lenFeld.setAttribute('min', '2'); lenFeld.setAttribute('max', '16');
    lenFeld.setAttribute('step', '1');
  lenFeld.addEventListener('change', () => aendereLaenge(Number(lenFeld.value)));
  laenge.append(lenFeld);
  // left column: STEPS (the cell length), SHUFFLE (the cell's own swing), BACK and STEP (move the selected step, no write)
  const shuffle = taste('rb-shuffle', 'SHUFFLE', `Shuffle: the pattern's own swing (${SHUFFLE_PROZENT} percent)`);
  shuffle.addEventListener('click', () => { if (!shuffle.disabled) aendereShuffle(); });
  const zurueck = taste('rb-zurueck', 'BACK', 'Select the step before (wraps)'), weiter = taste('rb-weiter', 'STEP', 'Select the next step (wraps)');
  zurueck.addEventListener('click', () => springe(-1));
  weiter.addEventListener('click', () => springe(1));
  // unit START / STOP: launch the selected pattern of THIS unit, stop THIS unit (the other unit keeps playing)
  const start = taste('rb-start', 'START', 'Start this unit with the selected pattern'), stopp = taste('rb-stopp', 'STOP', 'Stop this unit at the grid');
  start.addEventListener('click', () => { if (!start.disabled) ctx.sende('/maschine/start', { platz: ctx.platz, muster: mSlot(), spur: nr }); });
  stopp.addEventListener('click', () => ctx.sende('/maschine/stopp', { platz: ctx.platz, spur: nr }));
  // REC row: REC, ODUB/REPL (mode of the next arm; while armed it re-arms), UNDO PASS (the newest recorded pass of this unit)
  const recTaste = taste('rb-rec', 'REC', 'Record what you play into the running pattern (the keyboard plays)');
  const modusTaste = taste('rb-modus', 'ODUB', 'Overdub: notes are added to the pattern');
  const undoPass = taste('rb-undo-pass', 'UNDO PASS', 'Take back the newest recorded pass of this unit');
  recTaste.addEventListener('click', () => schalteRec());
  modusTaste.addEventListener('click', () => {
    modus = modusJetzt() === 'ersetzen' ? 'overdub' : 'ersetzen';
    if (rec()) ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: nr, an: true, modus });
    zeichne();
  });
  undoPass.addEventListener('click', () => { if (!undoPass.disabled) ctx.sende('/maschine/aufnahme_zurueck', { platz: ctx.platz, spur: nr }); });
  const recReihe = el('div', 'rb-rec-reihe');
  recReihe.append(recTaste, modusTaste, undoPass);
  const linkeSpalte = el('div', 'rb-links');
  linkeSpalte.append(laenge, shuffle, start, stopp);
  const werkzeuge = el('div', 'rb-werkzeuge');   // right of the keyboard: DOWN UP ACCENT SLIDE BACK STEP and the gate keys
  werkzeuge.append(oktaveBox, akzent, slide, zurueck, weiter, gateBox);
  bearbeitReihe.append(klavier, werkzeuge);

  const knopfReihe = el('div', 'rb-knoepfe'), knoepfe = {};
  for (const [key, text] of RB_KNOEPFE) {
    const box = el('div', 'rb-knopf-box'); box.dataset.regler = key;
    const k = knopf(reglerWert(key) ?? KNOPF_NEUTRAL, (v) => beiKnopf(key, v), { klasse: 'knopf rb-knopf', label: text, titel: text, min: 0, max: 1,
      neutral: KNOPF_NEUTRAL, rund: 1000,
      schritt: key === 'tune' ? 1 / 24 : 0.02 });
    k.knoten.dataset.regler = key;
    gesteEnde(k.knoten, () => { if (schmutzig.has(key)) schreibeRegler(key, lokalWerte[key]); });
    // the knob itself already ran beiKnopf(neutral) (strip.js dblclick: value, lokalWerte, ctx.live); this writes the cell
    k.knoten.addEventListener('dblclick', () => schreibeRegler(key, KNOPF_NEUTRAL));
    knoepfe[key] = k;
    box.append(k.knoten, el('span', 'rb-knopf-name', text));
    knopfReihe.append(box);
  }
  const wfBox = el('div', 'rb-wf-box'), wfTasten = [];
  for (const [w, text] of [[0, 'SAW'], [1, 'SQR']]) {
    const b = taste('rb-wf', text, 'Waveform'); b.dataset.wf = String(w);
    b.addEventListener('click', () => { lokalWerte.wellenform = w; ctx.live?.('wellenform', w, nr); schreibeRegler('wellenform', w); });
    wfTasten.push(b); wfBox.append(b);
  }
  knopfReihe.prepend(wfBox);   // WAVEFORM first, like the box
  const hinweis = el('p', 'rb-hinweis', HINWEIS); hinweis.hidden = true;
  // three columns: left = bank, STEPS, SHUFFLE, START/STOP; middle = knob row, keyboard step editor, step keys; right = the unit's mixer strip
  const links = el('div', 'rb-spalte rb-spalte-links'), mitte = el('div', 'rb-spalte rb-spalte-mitte'), rechts = el('div', 'rb-spalte rb-spalte-rechts');
  links.append(kopf, bank, kette.knoten, kopie.kopieren, kopie.leeren, linkeSpalte, recReihe);
  mitte.append(knopfReihe, bearbeitReihe, schrittReihe, hinweis);
  const streifen = baueKanal(rechts, { sende: ctx.sende, platz: ctx.platz, ziel: nr, melde: ctx.melde, stand: () => ctx.stand()?.kanal?.[String(nr)] ?? null });
  wurzel.append(links, mitte, rechts);
  slot.append(wurzel);
  const eingabe = baueRbEingabe({ tasten: tastenKlaviatur, wurzel, oktave: () => spielOkt, akzent: () => spielAkzent, sender: notenSender,
    platz: ctx.platz, nr });

  // ---------- reading ----------
  // page state of this unit (shared with every face of the place); without ctx.seite the unit keeps it itself
  function einheitSeite() {
    if (!ctx.seite) return eigeneSeite;
    ctx.seite.einheiten ??= {};
    return (ctx.seite.einheiten[nr] ??= { gewaehlt: null });
  }
  const spurId = () => ctx.stand()?.spuren?.[nr - 1]?.spur_id ?? spurObjekt()?.id ?? null;
  const rec = () => !!ctx.stand()?.spuren?.[nr - 1]?.aufnahme;
  const modusJetzt = () => ctx.stand()?.spuren?.[nr - 1]?.aufnahme?.modus ?? modus;
  function ansichtEinheit() { return maschineAnsicht(ctx.stand(), ctx.platz).spuren[nr - 1] ?? null; }
  // the run state of this unit: its own `lauf` of the stand, else the machine's (a stand without per-track state)
  function laufEinheit() { const st = ctx.stand(); return st?.spuren?.[nr - 1]?.lauf ?? st?.lauf; }
  function mSlot() { return bearbeitZiel(ctx.stand()?.spuren?.[nr - 1]?.lauf, einheitSeite().gewaehlt, ctx.editMuster()); }
  function spurObjekt(p = ctx.projekt()) {
    const gid = ctx.stand()?.gruppe_id;
    return (p?.spuren ?? []).filter((s) => s.ausgang?.art === 'gruppe' && s.ausgang.id === gid).sort((a, b) => a.nr - b.nr)[nr - 1] ?? null;
  }
  function projektZelle() { return spurObjekt()?.mzellen?.[mSlot() - 1] ?? null; }
  function zelleJetzt() {
    if (lokal && lokal.slot === mSlot()) return lokal.zelle;
    return projektZelle();
  }
  function schritteJetzt() { const z = zelleJetzt(); return schritteAusZelle(z, zelleLaenge(z)); }
  // the value a knob shows: the hand > the value that sounds (stand `werte`: live value, device value or default) > the cell kit > null (no value known,
  // the knob keeps its place)
  function reglerWert(key) {
    const zahl = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    return zahl(lokalWerte[key]) ?? zahl(ctx.stand()?.spuren?.[nr - 1]?.werte?.[key]) ?? zahl(zelleJetzt()?.regler?.[key]);
  }

  // ---------- writing ----------
  function schreibeZelle(zelle) {
    const s = mSlot();
    if (!lokal || lokal.slot !== s) lokal = { slot: s, basis: projektZelle(), zelle };
    lokal.zelle = zelle;
    offen++; zelleFlug++;
    zeichne();
    return ctx.sende('/maschine/zelle', { platz: ctx.platz, spur: nr, slot: s, zelle }).then((r) => {
      offen--; zelleFlug--; noten.vergiss();
      if (!r?.ok) { lokal = null; for (const k of Object.keys(lokalWerte)) delete lokalWerte[k]; }
      zeichne();
    });
  }
  const neueZelle = (schritte) => zelleAusSchritten(schritte, null, { name: `P${mSlot()}`, farbe: mSlot() - 1 });
  // A step edit of a cell the server has is a note diff (POST /maschine/noten); the shared sender keeps the follow-up and foreign-id rules.
  const noten = neuerNotenSchreiber({
    sende: (u, k) => ctx.sende(u, k), kopf: () => ({ platz: ctx.platz, spur: nr }), lokal: () => lokal, projektZelle: () => projektZelle(),
    offen: (d) => { offen += d; }, danach: () => zeichne(),
    fehler: () => { lokal = null; for (const k of Object.keys(lokalWerte)) delete lokalWerte[k]; },
  });
  const sendeNoten = () => noten.sende();
  function schreibeSchritte(schritte) {
    const alt = zelleJetzt();
    if (!alt || !projektZelle() || zelleFlug > 0) return schreibeZelle(alt ? zelleAusSchritten(schritte, alt) : neueZelle(schritte));
    const s = mSlot();
    if (!lokal || lokal.slot !== s) { lokal = { slot: s, basis: projektZelle(), zelle: alt }; noten.vergiss(); }
    lokal.zelle = zelleAusSchritten(schritte, alt);
    zeichne();
    return sendeNoten();
  }
  function schreibeRegler(key, wert) {
    const alt = zelleJetzt() ?? neueZelle(schritteAusZelle(null, 16));
    schmutzig.delete(key);
    return schreibeZelle({ ...alt, regler: { ...(alt.regler ?? {}), [key]: wert } });
  }
  function beiKnopf(key, v) { lokalWerte[key] = v; schmutzig.add(key); ctx.live?.(key, v, nr); }

  function aendere(aenderung) {
    const s = schritteJetzt();
    if (sel >= s.length) return;
    schreibeSchritte(setzeSchritt(s, sel, aenderung));
  }
  function aendereOktave(d) {
    const s = schritteJetzt()[sel];
    if (!s || s.gate !== 'note') return;
    const o = Math.max(-1, Math.min(2, s.oktave + d));
    if (o !== s.oktave) aendere({ oktave: o });
  }
  function spieleOktave(d) {
    const o = Math.max(-1, Math.min(2, spielOkt + d));
    if (o !== spielOkt) { spielOkt = o; zeichne(); }
  }
  // touching the unit anywhere makes it the focus of the controllers (their notes go here); the head carries the id for the KEYS mark (ctl_track_marker.js)
  wurzel.addEventListener('pointerdown', () => { const id = spurId(); if (id) ctx.fokus?.(id); });
  // REC key: disarm lets go of held notes first (the off is posted before the disarm), arm sends the mode, tells the controller focus and takes the keys
  function schalteRec() {
    if (rec()) {
      eingabe.aus().then(() => ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: nr, an: false }));
      return;
    }
    ctx.sende('/maschine/aufnahme', { platz: ctx.platz, spur: nr, an: true, modus });
    const id = spurId();
    if (id) ctx.fokus?.(id);
    wurzel.focus?.();
  }
  function springe(d) {
    const n = schritteJetzt().length;
    sel = (sel + d + n) % n;
    zeichne();
  }
  function aendereShuffle() {
    const alt = zelleJetzt() ?? neueZelle(schritteAusZelle(null, 16));
    const { swing, ...rest } = alt;
    schreibeZelle(swing === undefined ? { ...rest, swing: SHUFFLE_PROZENT } : rest);
  }
  function aendereLaenge(n) {
    if (!Number.isFinite(n)) { zeichne(); return; }
    const neuL = Math.min(16, Math.max(2, Math.round(n)));
    const alt = zelleJetzt();
    const s = schritteJetzt();
    if (neuL === s.length && alt) { zeichne(); return; }
    const schritte = neuL <= s.length ? s.slice(0, neuL) : [...s, ...(alt ? schritteAusZelle(alt, neuL).slice(s.length)
      : Array.from({ length: neuL - s.length }, () => ({ gate: 'pause', taste: 0, oktave: 0, akzent: false, slide: false })))];
    if (sel >= neuL) sel = neuL - 1;
    let zelle = alt ? zelleAusSchritten(schritte, alt) : neueZelle(schritte);
    // the end of the cell moved in: notes at or after it go (the writer keeps what it cannot place)
    zelle = { ...zelle, laenge_beats: neuL / 4, noten: (zelle.noten ?? []).filter((n) => n.beat < neuL / 4 - EPS) };
    schreibeZelle(zelle);
  }

  // ---------- keyboard ----------
  wurzel.addEventListener('keydown', (e) => {
    if (tippFeld(e.target) || e.target?.closest?.('.rb-knopf')) return;
    if (e.key === 'Escape' && (kopie.escape() || kette.escape())) { e.preventDefault?.(); e.stopPropagation?.(); return; }
    const s = schritteJetzt(), cur = s[sel];
    const tu = (f) => { e.preventDefault?.(); f(); };
    if (rec()) {   // REC lit: the keys play (rb_eingabe.js); only the arrows are used, for the playing octave
      if (e.key === 'ArrowUp') tu(() => spieleOktave(1));
      else if (e.key === 'ArrowDown') tu(() => spieleOktave(-1));
      return;
    }
    switch (e.key) {
      case 'ArrowLeft': return tu(() => { sel = Math.max(0, sel - 1); zeichne(); });
      case 'ArrowRight': return tu(() => { sel = Math.min(s.length - 1, sel + 1); zeichne(); });
      case 'ArrowUp': return tu(() => { if (cur?.gate === 'note' && cur.taste < 12) aendere({ taste: cur.taste + 1 }); });
      case 'ArrowDown': return tu(() => { if (cur?.gate === 'note' && cur.taste > 0) aendere({ taste: cur.taste - 1 }); });
      case 'a': return tu(() => { if (cur?.gate === 'note') aendere({ akzent: !cur.akzent }); });
      case 's': return tu(() => { if (cur?.gate === 'note') aendere({ slide: !cur.slide }); });
      case 't': return tu(() => { if (!gateTasten.halten.disabled) aendere({ gate: 'halten' }); });
      case ' ': return tu(() => aendere({ gate: cur?.gate === 'note' ? 'pause' : 'note' }));
      default:
    }
  });

  // ---------- drawing ----------
  function licht() {
    if (zu) return;
    const lauf = laufEinheit();
    const z = zelleJetzt();
    const spielt = lauf && lauf.muster != null && lauf.muster === mSlot();
    const i = spielt ? laufSchritt(lauf, z, ctx.beat()) : null;
    schrittTasten.forEach((t, n) => t.b.classList.toggle('laeuft', n === i));
  }
  function takt() {
    const lauf = laufEinheit();
    const soll = !!lauf && lauf.muster != null && lauf.muster === mSlot();
    if (soll && !abo) abo = starteTakt(licht);
    else if (!soll && abo) { abo(); abo = null; }
  }
  function zeichne() {
    if (zu) return;
    const sid = spurId();
    if (sid) kopf.dataset.spur = sid;
    const pz = projektZelle();
    if (lokal && offen === 0 && (lokal.slot !== mSlot() || pz !== lokal.basis)) {
      lokal = null; noten.vergiss();
    }   // the project has the server's version
    const ans = ansichtEinheit();
    bankTasten.forEach((b, i) => {
      const m = ans?.muster?.[i];
      const wartetAuf = m?.zustand === 'spielt' && laufEinheit()?.aendert === true;
      b.className = `rb-muster ${m?.zustand ?? 'leer'}${i + 1 === mSlot() ? ' bearbeitet' : ''}${wartetAuf ? ' aendert' : ''}`;
      b.title = wartetAuf ? 'Your edit sounds from the next pass' : `Pattern ${i + 1} of unit ${nr}`;
      b.setAttribute('aria-pressed', String(m?.zustand === 'spielt'));
      if (m?.farbe) b.style.setProperty('--ma-farbe', m.farbe);
    });
    const z = zelleJetzt();
    const s = schritteAusZelle(z, zelleLaenge(z));
    if (sel >= s.length) sel = s.length - 1;
    schrittTasten.forEach((t, i) => {
      const st = s[i], aus = i >= s.length;
      t.b.disabled = aus;
      t.b.classList.toggle('aus', aus);
      t.b.classList.toggle('gewaehlt', i === sel && !aus);
      t.b.setAttribute('aria-pressed', String(i === sel && !aus));
      t.b.dataset.gate = aus ? 'pause' : st.gate;
      t.name.textContent = aus ? '' : st.gate === 'note' ? tonName(RB_BASIS + 12 * st.oktave + st.taste) : st.gate === 'halten' ? '—' : '·';
      t.marken.textContent = aus || st.gate !== 'note' ? '' : `${st.akzent ? 'ACC' : ''}${st.akzent && st.slide ? ' ' : ''}${st.slide ? 'SLD' : ''}`;
    });
    const cur = s[sel];
    const note = cur?.gate === 'note';
    tastenKlaviatur.forEach((b, t) => b.classList.toggle('an', note && cur.taste === t));
    oktaveWert.textContent = note ? String(cur.oktave) : '–';
    runter.disabled = !note || cur.oktave <= -1; hoch.disabled = !note || cur.oktave >= 2;
    akzent.disabled = !note; slide.disabled = !note;
    akzent.classList.toggle('an', note && cur.akzent); slide.classList.toggle('an', note && cur.slide);
    const aufn = ctx.stand()?.spuren?.[nr - 1]?.aufnahme ?? null, scharf = aufn !== null;
    if (scharf !== recZuletzt) { recZuletzt = scharf; if (scharf) eingabe.an(); else eingabe.aus(); }
    recTaste.classList.toggle('an', scharf); recTaste.setAttribute('aria-pressed', String(scharf));
    modusTaste.textContent = modusJetzt() === 'ersetzen' ? 'REPL' : 'ODUB';
    modusTaste.title = modusJetzt() === 'ersetzen' ? 'Replace: the first pass clears the pattern, then notes are added'
      : 'Overdub: notes are added to the pattern';
    undoPass.disabled = !(aufn?.schritte > 0);
    lenFeld.disabled = scharf; lenFeld.title = scharf ? 'Stop REC to change the length' : '';
    if (scharf) {   // the keyboard plays: the octave field shows the playing octave, ACCENT is the velocity latch
      runter.disabled = spielOkt <= -1; hoch.disabled = spielOkt >= 2; akzent.disabled = false; slide.disabled = true;
      oktaveWert.textContent = String(spielOkt);
      akzent.classList.toggle('an', spielAkzent); slide.classList.remove('an');
    }
    gateTasten.halten.disabled = sel === 0 || s[sel - 1]?.gate === 'pause';
    for (const g of Object.keys(gateTasten)) gateTasten[g].classList.toggle('an', cur?.gate === g);
    lenFeld.value = String(s.length);
    shuffle.classList.toggle('an', z?.swing !== undefined);
    shuffle.setAttribute('aria-pressed', String(z?.swing !== undefined));
    for (const key of Object.keys(lokalWerte)) if (!schmutzig.has(key) && !(knoepfe[key]?.gegriffen())) delete lokalWerte[key];   // the cell shows them now
    for (const [key] of RB_KNOEPFE) { const w = reglerWert(key); if (w !== null && !knoepfe[key].gegriffen()) knoepfe[key].setze(w); }
    const wf = (reglerWert('wellenform') ?? 0) >= 0.5 ? 1 : 0;
    wfTasten.forEach((b) => b.classList.toggle('an', Number(b.dataset.wf) === wf));
    hinweis.hidden = !verborgenes(z, s);
    kette.zeichne(); kopie.zeichne();
    takt();
    licht();
    streifen.zeichne(ctx.stand()?.kanal?.[String(nr)] ?? null);
  }

  return {
    zeichne,
    schliesse() { zu = true; eingabe.schliesse(); streifen.schliesse(); if (abo) { abo(); abo = null; } wurzel.remove(); },
  };
}
