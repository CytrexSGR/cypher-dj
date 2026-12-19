// The play-in bar (plan 2026-12-16 live-einspielen, S7): the ONE recording control of a machine unit. It replaces the REC / ODUB / UNDO PASS rows of the
// RB-338 unit, the TAKT-16 housing (also a free box), LOWLINE and RAWLINE; there is no second REC per housing. Built only from the masters of bedien/:
// keys (`.tb`), choice and switch chips (`chipGruppe`) and the master knob (`neuerKnopf`); it draws nothing of its own (recording_leiste.css only places).
//
// Contents (behaviour of the S2 routes, nothing new):
//   keys   REC (arm the take of the unit), STEP KEYS (the studio switch: Launchkey keys set the note of the selected Launchpad step), ODUB / REPL (mode of the next arm; while armed it re-arms), UNDO PASS (newest recorded pass), the keys the owner
//          hands over (`nachTasten`: UNDO / REDO of the hand edits stay next to UNDO PASS), REC ALL (TAKT-16 and free box: every unit in one call),
//          QUANT LAST (the newest take quantised again with the setting now in force)
//   QUANT  raster chips CELL OFF 1/4 1/8 1/8T 1/16 1/16T 1/32 (a raster finer than the cell is locked, the chip says why), STRENGTH 0..100 and SWING (=M or
//          50..80) as master knobs, VEL chips (RAW SOFT HARD 100; not on an RB-338 unit, its velocity is the accent)
//   START  NOW / LOOP / COUNT-IN chips and the CLICK switch chip; the status line (pass, notes waiting, count-in, where the focus and the REC are)
// The setting lives per unit on the server (stand `spuren[i].einspiel`, the event {platz, spur, einspiel}); this bar only reads it and writes
// POST /maschine/aufnahme_quant. A refusal (raster_nicht_tragbar, kein_muster_laeuft) is shown by the write chain; the bar then draws the stand again.
//
// baueAufnahmeLeiste(opt) -> { knoten, zeichne(), modus(), schliesse() }
//   opt.platz, opt.sende(pfad, daten), opt.stand() -> the stand entry of the place, opt.nr() -> the unit (1-based), opt.pruef() -> {zelle, slot} the raster has to fit (pruefZelle; `opt.zelle()` is the older form: just the cell), opt.editSlot() -> the pattern the housing edits
//   opt.klassen { reihe, rec, modus, undoPass }  class names the housing keeps for its keys (its tests and its CSS look for them)
//   opt.nachTasten [button]  keys right behind UNDO PASS;  opt.rb  true (or a function): an RB-338 unit (no VEL);  opt.alle() true: REC ALL exists (TAKT-16, free box)
//   opt.vorAus() -> Promise|void  awaited before a disarm (held pads and keys let go first);  opt.beiScharf()  after an arm (controller focus, keyboard)
//   opt.gridWort  'GRID' (default) | 'RATE' (RAWLINE): what a locked chip tells the player to change
import { el } from '../page_state.js';
import { chipGruppe } from '../bedien/chip.js';
import { neuerKnopf } from '../bedien/button.js';
import { rasterBeatsRolle } from '../production/notes_tools.js';
import { schrittBeats } from './schritt_grid.js';
import { gesteEnde } from './write.js';

export const RASTER_WAHL = [['zelle', 'CELL'], ['off', 'OFF'], ['1/4', '1/4'], ['1/8', '1/8'], ['1/8T', '1/8T'], ['1/16', '1/16'], ['1/16T', '1/16T'], ['1/32', '1/32']];
export const START_WAHL = [['sofort', 'NOW'], ['loop', 'LOOP'], ['vorz', 'COUNT-IN']];
export const VEL_WAHL = [['roh', 'RAW'], ['weich', 'SOFT'], ['hart', 'HARD'], ['100', '100']];
/** What the bar shows for a unit without a stand entry (the server's defaults: project/einspiel.ts EINSPIEL_VORGABE, start NOW, click off). */
export const EINSPIEL_ANFANG = Object.freeze({ raster: 'zelle', staerke: 100, swing: 'M', vel: 'roh', start: 'sofort', klick: false });
export const SWING_AUS = 49;   // the SWING knob at its minimum reads "=M": the machine's own swing; 50..80 is a swing of the raster itself
const EPS = 1e-9;

const RASTER_TITEL = {
  zelle: 'Snap to the step of the cell (the default)', off: 'Keep the time you played; the rest of a step is stored as the note offset',
  '1/4': 'Quantise to quarter notes', '1/8': 'Quantise to eighth notes', '1/8T': 'Quantise to eighth triplets', '1/16': 'Quantise to sixteenth notes',
  '1/16T': 'Quantise to sixteenth triplets', '1/32': 'Quantise to thirty-second notes',
};
const START_TITEL = {
  sofort: 'Record from the first note', loop: 'Wait for the next pass of the playing pattern, then record',
  vorz: 'Count in one pass, then record (needs a playing pattern)',
};

// ---------- pure rules (tests compare tragbar with project/einspiel.ts) ----------

/** Core beats of one step of a cell: its step divided by `tempo_faktor` (project/einspiel.ts zellSchrittBeats). */
export function zellSchrittBeats(zelle) {
  const f = zelle?.tempo_faktor ?? 1;
  return schrittBeats(zelle) / (Number.isFinite(f) && f > 0 ? f : 1);
}

/** Can the cell carry the raster? The raster must not be finer than the cell step; CELL and OFF always fit; no cell: nothing to check (project/einspiel.ts tragbar). */
export function tragbar(raster, zelle) {
  if (!RASTER_WAHL.some(([id]) => id === raster)) return false;
  if (raster === 'zelle' || raster === 'off' || !zelle) return true;
  const r = rasterBeatsRolle(raster);
  return r !== null && r * (1 + EPS) >= zellSchrittBeats(zelle);
}

/**
 * The cell the server checks a raster against (areas/live/machine_recording.ts pruefZelle): the cell the unit plays now, else the first filled one of its
 * track. Every housing hands this to the bar, so a chip is locked exactly when the server would answer 409 raster_nicht_tragbar.
 * `spur` is the track object of the project (`mzellen`), `lauf` its run state (`lauf.muster`: the pattern 1..16 that plays, null when none plays).
 * Returns {zelle, slot} (both null without a filled cell).
 */
export function pruefZelle(spur, lauf) {
  const zellen = spur?.mzellen ?? [], m = lauf?.muster;
  if (Number.isInteger(m) && m >= 1 && zellen[m - 1]) return { zelle: zellen[m - 1], slot: m };
  const i = zellen.findIndex((c) => c);
  return i >= 0 ? { zelle: zellen[i], slot: i + 1 } : { zelle: null, slot: null };
}

/**
 * The options of the raster chips for a cell: a raster the cell cannot carry is `aus` and its title says why. `aendern` is true when the cell is the one the
 * housing edits (then the title also says how to change it: its GRID); when the playing pattern is another one, the title names the playing pattern.
 */
export function rasterOptionen(zelle, gridWort = 'GRID', aendern = true) {
  const hilft = aendern && zelle && zellSchrittBeats(zelle) > 0.125 + EPS;
  return RASTER_WAHL.map(([wert, text]) => {
    const frei = tragbar(wert, zelle);
    const titel = frei ? RASTER_TITEL[wert]
      : `${text} is finer than the ${aendern ? 'cell' : 'playing cell'} step${hilft ? `: set ${gridWort} to 1/32` : ''}`;
    return { wert, text, titel, aus: !frei };
  });
}

/** What the bar shows of one unit: the setting (`einspiel`, else what the take carries, else the defaults), the take and who is armed. */
export function leistenSicht(eintrag, nr) {
  const spuren = eintrag?.spuren ?? [], s = spuren[nr - 1] ?? null;
  const a = s?.aufnahme ?? null, e = s?.einspiel ?? null;
  const q = e?.quant ?? a?.quant ?? {};
  const ein = {
    raster: q.raster ?? EINSPIEL_ANFANG.raster, staerke: Number.isFinite(q.staerke) ? q.staerke : EINSPIEL_ANFANG.staerke,
    swing: q.swing === undefined ? EINSPIEL_ANFANG.swing : q.swing, vel: q.vel ?? EINSPIEL_ANFANG.vel,
    start: e?.start ?? a?.start ?? EINSPIEL_ANFANG.start, klick: e?.klick ?? a?.klick ?? EINSPIEL_ANFANG.klick,
  };
  const scharfe = spuren.map((x, i) => (x?.aufnahme ? i + 1 : 0)).filter((i) => i > 0);
  // a newest take that UNDO PASS and QUANT LAST can work on (also after the take ended); a stand without the field falls back to the open take's passes
  const letzter = s?.letzter_take === true || (a?.schritte ?? 0) > 0;
  return { s, aufnahme: a, ein, scharf: a !== null, letzter, scharfe, alleScharf: spuren.length > 0 && scharfe.length === spuren.length };
}

/** The open notes of the take of unit `nr` as a Set of 0-based cell steps (ghost steps). Empty without a take. */
export function geisterSchritte(eintrag, nr) {
  const g = eintrag?.spuren?.[nr - 1]?.aufnahme?.geister;
  return new Set(Array.isArray(g) ? g.map((x) => x?.schritt).filter((i) => Number.isInteger(i) && i >= 0) : []);
}
/** The ghost notes of unit `nr` as [{schritt, ton}] (the pitch is for the views that have a pitch row). */
export function geisterNoten(eintrag, nr) {
  const g = eintrag?.spuren?.[nr - 1]?.aufnahme?.geister;
  return Array.isArray(g) ? g.filter((x) => Number.isInteger(x?.schritt) && x.schritt >= 0) : [];
}
/** The count-in number of unit `nr` (VORZ) or null. */
export function einzaehlVon(eintrag, nr) {
  const n = eintrag?.spuren?.[nr - 1]?.aufnahme?.einzaehl;
  return Number.isFinite(n) ? n : null;
}
/** A count-in label for a step view: the master label `.chip-fest` (lit, in the colour of its area), hidden without a count-in. `zeige(eintrag, nr)` sets it. */
export function baueEinzaehler() {
  const k = el('span', 'al-einzaehl chip chip-fest chip-klein an'); k.hidden = true; k.setAttribute('role', 'status'); k.title = 'Count-in before the recording starts';
  return { knoten: k, zeige(eintrag, nr) { const n = einzaehlVon(eintrag, nr); k.hidden = n === null; k.textContent = n === null ? '' : `COUNT-IN ${n}`; } };
}

/** The status line: pass, notes waiting, the count-in number, and where the focus and the REC are when they differ. '' without a take anywhere. */
export function statusText(eintrag, nr) {
  const sicht = leistenSicht(eintrag, nr), a = sicht.aufnahme, spuren = eintrag?.spuren ?? [];
  const name = (i) => spuren[i - 1]?.name || `T${i}`;
  const teile = [];
  if (a) {
    if (a.pass > 0) teile.push(`PASS ${a.pass}`);
    if (a.offen > 0) teile.push(`${a.offen} open`);
    if (Number.isFinite(a.einzaehl)) teile.push(`COUNT-IN ${a.einzaehl}`);
    else if (Number.isFinite(a.ab_beat) && a.einzaehl === null && a.start !== 'sofort') teile.push('waiting for the start');
    if (teile.length === 0) teile.push('REC');
  }
  const andere = sicht.scharfe.filter((i) => i !== nr);
  if (andere.length > 0) teile.push(a ? `also REC on ${andere.map(name).join(', ')}` : `focus on ${name(nr)}, REC on ${andere.map(name).join(', ')}`);
  return teile.join(' · ');
}

// ---------- the bar ----------

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };

export function baueAufnahmeLeiste(opt) {
  const { platz } = opt, kl = opt.klassen ?? {}, gridWort = opt.gridWort ?? 'GRID';
  let modus = 'overdub', zu = false, rasterKey = '';
  const nr = () => (typeof opt.nr === 'function' ? opt.nr() : opt.nr);
  const sicht = () => leistenSicht(opt.stand(), nr());
  const sende = (pfad, daten) => Promise.resolve(opt.sende(pfad, daten));
  // a write of the setting: the stand answers with the event {platz, spur, einspiel}; after a refusal (or when the event does not come) the bar draws the stand again
  const schreibeEinst = (teil) => sende('/maschine/aufnahme_quant', { platz, spur: nr(), ...teil }).then((r) => { zeichne(); return r; });

  const wurzel = el('div', `al-leiste${kl.reihe ? ` ${kl.reihe}` : ''}`);
  const tasten = el('div', 'al-reihe al-tasten'), quant = el('div', 'al-reihe al-quant'), start = el('div', 'al-reihe al-start');

  // ----- keys -----
  const rec = taste(`tb ${kl.rec ?? 'al-rec'} tb-rec`, 'REC', 'Record what you play into the running pattern');
  const modusTaste = taste(`tb ${kl.modus ?? 'al-modus'}`, 'ODUB', 'Overdub: notes are added to the pattern');
  const undoPass = taste(`tb ${kl.undoPass ?? 'al-undo-pass'}`, 'UNDO PASS', 'Take back the newest recorded pass');
  const alle = taste('tb al-alle tb-rec', 'REC ALL', 'Arm every unit of the machine together (one start, one count-in)');
  const nachQuant = taste('tb al-nachquant', 'QUANT LAST', 'Quantise the newest take again with the setting now in force');
  alle.hidden = true;
  // STEP KEYS: one switch of the whole studio (page server, stand `schritt_tasten`); on, a Launchkey key sets the note of the step selected on the Launchpad
  const schrittTasten = taste('tb al-schritttasten', 'STEP KEYS', 'On: a key of the Launchkey sets the note of the step selected on the Launchpad. Off: a key only plays');
  schrittTasten.addEventListener('click', () => sende('/maschine/schritt_tasten', { an: opt.stand()?.schritt_tasten !== true }).then(zeichne));
  rec.addEventListener('click', () => schalte(false));
  alle.addEventListener('click', () => schalte(true));
  modusTaste.addEventListener('click', () => {
    modus = modusJetzt() === 'ersetzen' ? 'overdub' : 'ersetzen';
    if (sicht().scharf) sende('/maschine/aufnahme', { platz, spur: nr(), an: true, modus });
    zeichne();
  });
  undoPass.addEventListener('click', () => { if (!undoPass.disabled) sende('/maschine/aufnahme_zurueck', { platz, spur: nr() }); });
  nachQuant.addEventListener('click', () => { if (!nachQuant.disabled) sende('/maschine/aufnahme_nachquant', { platz, spur: nr() }); });
  tasten.append(rec, schrittTasten, modusTaste, undoPass, ...(opt.nachTasten ?? []), alle, nachQuant);
  const modusJetzt = () => sicht().aufnahme?.modus ?? modus;

  // REC: disarm lets go of held notes first (the off is posted before the disarm); arm sends the mode, tells the controller focus and takes the keys.
  // REC ALL does the same for every unit of the machine (`alle: true`), the one of this bar being the selected one
  function schalte(alleEinheiten) {
    const s = sicht(), an = alleEinheiten ? !s.alleScharf : !s.scharf;
    const mehr = alleEinheiten ? { alle: true } : {};
    if (!an) {
      Promise.resolve(opt.vorAus?.()).then(() => sende('/maschine/aufnahme', { platz, spur: nr(), an: false, ...mehr }));
      return;
    }
    sende('/maschine/aufnahme', { platz, spur: nr(), an: true, modus, ...mehr });
    opt.beiScharf?.();
  }

  // ----- QUANT: raster chips, STRENGTH, SWING, VEL -----
  const rasterSlot = el('span', 'al-raster');
  let raster = null;
  // the cell the server checks (opt.pruef() -> {zelle, slot}, see pruefZelle) and whether it is the one the housing edits (opt.editSlot())
  const rasterArgs = () => {
    const p = opt.pruef?.() ?? { zelle: opt.zelle?.() ?? null, slot: null }, edit = opt.editSlot?.();
    return [p.zelle ?? null, gridWort, !(Number.isInteger(edit) && Number.isInteger(p.slot)) || edit === p.slot];
  };
  function baueRaster() {
    const optionen = rasterOptionen(...rasterArgs());
    rasterKey = optionen.map((o) => (o.aus ? '0' : '1')).join('');
    raster = chipGruppe(optionen, { wert: sicht().ein.raster, beschriftung: 'Quantise raster', datenName: 'raster', klein: true,
      beiWahl: (w) => schreibeEinst({ raster: w }) });
    rasterSlot.replaceChildren(raster.knoten);
  }
  baueRaster();
  const knopfBox = (name, titel, wert, beiWert, beiEnde, o) => {
    const box = el('span', 'al-knopf-box'), anzeige = el('span', 'al-wert');
    const k = neuerKnopf(wert, (v) => { beiWert(v); anzeige.textContent = o.text(v); }, { klasse: 'knopf al-knopf', label: name, titel, min: o.min, max: o.max,
      neutral: o.neutral, schritt: o.schritt, feinSchritt: 1, rund: 1 });
    k.knoten.dataset.leiste = o.id;   // not `regler`: that marks a knob of the sound, written into the cell
    gesteEnde(k.knoten, beiEnde);
    k.knoten.addEventListener('dblclick', beiEnde);   // the knob already ran beiWert(neutral); this writes it
    anzeige.textContent = o.text(wert);
    box.append(k.knoten, el('span', 'al-name', name), anzeige);
    return { box, k, anzeige, o };
  };
  let staerkeHand = 100, swingHand = SWING_AUS;
  const staerke = knopfBox('STRENGTH', 'How far a played note moves to the raster: 0 keeps your time, 100 snaps fully', 100, (v) => { staerkeHand = v; },
    () => schreibeEinst({ staerke: staerkeHand }), { id: 'staerke', min: 0, max: 100, neutral: 100, schritt: 5, text: (v) => String(Math.round(v)) });
  const swingText = (v) => (v <= SWING_AUS ? '=M' : String(Math.round(v)));
  const swing = knopfBox('SWING', 'Swing of the raster in percent (50..80); =M keeps the machine\'s own swing', SWING_AUS, (v) => { swingHand = v; },
    () => schreibeEinst({ swing: swingHand <= SWING_AUS ? 'M' : swingHand }), { id: 'swing', min: SWING_AUS, max: 80, neutral: SWING_AUS, schritt: 1, text: swingText });
  const vel = chipGruppe(VEL_WAHL.map(([wert, text]) => ({ wert, text, titel: `Velocity: ${text.toLowerCase()}` })), { wert: 'roh', beschriftung: 'Velocity curve',
    datenName: 'vel', klein: true, beiWahl: (w) => schreibeEinst({ vel: w }) });
  const velBox = el('span', 'al-vel'); velBox.append(el('span', 'al-name', 'VEL'), vel.knoten);
  quant.append(el('span', 'al-name', 'QUANT'), rasterSlot, staerke.box, swing.box, velBox);

  // ----- START chips, CLICK, status -----
  const startWahl = chipGruppe(START_WAHL.map(([wert, text]) => ({ wert, text, titel: START_TITEL[wert] })), { wert: 'sofort', beschriftung: 'Start of the take',
    datenName: 'start', klein: true, beiWahl: (w) => schreibeEinst({ start: w }) });
  const klick = chipGruppe([{ wert: 'klick', text: 'CLICK', titel: 'Click track while you play in' }], { art: 'schalter', wert: [], beschriftung: 'Click',
    datenName: 'klick', klein: true, beiWahl: () => schreibeEinst({ klick: !sicht().ein.klick }) });
  const status = el('span', 'al-status'); status.setAttribute('role', 'status');
  start.append(el('span', 'al-name', 'START'), startWahl.knoten, klick.knoten, status);
  wurzel.append(tasten, quant, start);

  function zeichne() {
    if (zu) return;
    const s = sicht(), a = s.aufnahme, e = s.ein;
    rec.classList.toggle('an', s.scharf); rec.setAttribute('aria-pressed', String(s.scharf));
    const ersetzen = modusJetzt() === 'ersetzen';
    modusTaste.textContent = ersetzen ? 'REPL' : 'ODUB';
    modusTaste.title = ersetzen ? 'Replace: the first pass clears the pattern, then notes are added' : 'Overdub: notes are added to the pattern';
    undoPass.disabled = !s.letzter;
    const st = opt.stand()?.schritt_tasten === true;
    schrittTasten.classList.toggle('an', st); schrittTasten.setAttribute('aria-pressed', String(st));
    const darfAlle = typeof opt.alle === 'function' ? opt.alle() === true : false;
    alle.hidden = !darfAlle;
    alle.classList.toggle('an', darfAlle && s.alleScharf); alle.setAttribute('aria-pressed', String(darfAlle && s.alleScharf));
    // QUANT LAST and UNDO PASS work on the newest take, which the server keeps after the take ended too (stand `letzter_take`)
    nachQuant.disabled = !s.letzter;
    // the raster chips: a new cell may carry other rasters (locked chips are rebuilt, the order and look stay)
    const frei = rasterOptionen(...rasterArgs()).map((o) => (o.aus ? '0' : '1')).join('');
    if (frei !== rasterKey) baueRaster();
    raster.setze(e.raster);
    if (!staerke.k.gegriffen()) { staerkeHand = e.staerke; staerke.k.setze(e.staerke); staerke.anzeige.textContent = staerke.o.text(e.staerke); }
    const sw = e.swing === 'M' ? SWING_AUS : e.swing;
    if (!swing.k.gegriffen()) { swingHand = sw; swing.k.setze(sw); swing.anzeige.textContent = swingText(sw); }
    vel.setze(e.vel);
    velBox.hidden = typeof opt.rb === 'function' ? opt.rb() === true : opt.rb === true;   // an RB-338 unit plays accents, not velocities
    startWahl.setze(e.start);
    klick.setze(e.klick ? ['klick'] : []);
    status.textContent = statusText(opt.stand(), nr());
  }
  zeichne();
  return { knoten: wurzel, zeichne, modus: modusJetzt, schliesse() { zu = true; wurzel.remove(); } };
}
