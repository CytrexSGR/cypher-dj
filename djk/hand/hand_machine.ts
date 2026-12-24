// The hand tool `maschine` (groove machines S8 and L1; spec 2026-12-03-groove-machines-design section 5, INTERFACES 20.42): every aktion is one route of
//   the
// page server (`/maschine/*`). `live` is the one knob write that also ramps: with `takte` the hand itself sends a stepped ramp (at most 30 values per second)
//   and
// returns at once; the next live write or ramp on the same knob cancels it.
import { type Json, http, httpGrund, proTaktVon, type Werkzeug, MACHINE_PLACES, MACHINE_RANGE, PLACE_NUMBERS_DOTS, PLACES_WORD } from './hand_core.ts';
import { langText } from './commands_help.ts';

const RB_NAMEN = ['lautstaerke', 'wellenform', 'cutoff', 'resonanz', 'env_mod', 'decay', 'accent', 'tune'];
const RASTER = ['1/4', '1/2', '1', 'takt', '4takte', 'ende'];
export const RAMPE_MAX_PRO_SEKUNDE = 30;
const RAMPE_TAKTE_MAX = 64;

// the ramps this hand started, by knob; and the last value this hand wrote to a knob (the page has no read-back of a device value)
const rampen = new Map<string, { timer: NodeJS.Timeout | null }>();
const letzte = new Map<string, number>();
const knopf = (p: Json): string => `${String(p.platz)}/${String(p.spur)}/${String(p.param)}`;
const bricheAb = (k: string): void => { const r = rampen.get(k); if (r) { if (r.timer) clearTimeout(r.timer); rampen.delete(k); } };
/** `abbrechen` and `stille alles`: the ramps live in this process, the page server's /abbruch does not know them. */
export const bricheAlleRampen = (): void => { for (const k of [...rampen.keys()]) bricheAb(k); };
const falsch = (text: string) => ({ code: 400, j: { fehler: 'argument_ungueltig', text } as Json });

const zahl01 = (x: unknown): x is number => typeof x === 'number' && x >= 0 && x <= 1;
// The shape of a live request, checked BEFORE anything is cancelled or sent (the page still decides what depends on the machine: its type, the knob of that
//   type).
function liveFehler(p: Json): { code: number; j: Json } | null {
  if (!Number.isInteger(p.platz) || (p.platz as number) < 1 || (p.platz as number) > MACHINE_PLACES) return falsch(`platz: integer ${MACHINE_RANGE} expected`);
  if (!Number.isInteger(p.spur) || (p.spur as number) < 1 || (p.spur as number) > 16) return falsch('spur: integer 1..16 expected');
  const k = typeof p.param === 'string' ? /^k([1-9]\d?)$/.exec(p.param) : null;
  if (typeof p.param !== 'string' || !(RB_NAMEN.includes(p.param) || (k
    && Number(k[1]) <= 64))) return falsch(`param: an RB-338 knob (${RB_NAMEN.join(', ')}) or k1..k64 expected`);
  if (!zahl01(p.wert)) return falsch('wert: number 0..1 expected');
  if (p.takte !== undefined) {
    const takte = Number(p.takte);
    if (!Number.isInteger(takte) || takte < 1 || takte > RAMPE_TAKTE_MAX) return falsch(`takte: integer 1..${RAMPE_TAKTE_MAX} expected`);
    if (p.von !== undefined && !zahl01(p.von)) return falsch('von: number 0..1 expected');
  }
  return null;
}

// The start value of a ramp without `von`: the value that sounds now (`werte` of the track in the stand of the page), else the last value this hand wrote to
// that knob, else null (the caller refuses). One GET /maschine/stand; a failed read falls back to the hand's own value.
async function startWert(p: Json): Promise<number | null> {
  try {
    const r = await http('GET', '/maschine/stand');
    if (r.code === 200) {
      const e = (r.j as Record<string, { spuren?: { werte?: Record<string, unknown> }[] } | null>)[String(p.platz)];
      const w = e?.spuren?.[Number(p.spur) - 1]?.werte?.[String(p.param)];
      if (zahl01(w)) return w;
    }
  } catch { /* the stand is only a better source: fall back */ }
  return letzte.get(knopf(p)) ?? null;
}

// `neu` answers a short receipt: the place, the kind and the tracks by their position in the machine (the `spur` of the other aktionen), not the whole project.
function neuQuittung(p: Json, r: { code: number; j: Json }): { code: number; j: Json } {
  const j = r.j as { rev?: number; gruppe_id?: string; projekt?: { spuren?: { nr: number; id: string; name: string; ausgang?: { id?: string } }[] }; kanal_ausgelassen?: unknown };
  if (r.code !== 200 || !Array.isArray(j.projekt?.spuren) || typeof j.gruppe_id !== 'string') return r;
  const spuren = j.projekt.spuren.filter((s) => s.ausgang?.id === j.gruppe_id).sort((x, y) => x.nr - y.nr).map((s, i) => ({ nr: i + 1, spur_id: s.id, name: s.name }));
  return { code: 200, j: { ok: true, platz: p.platz as number, typ: p.typ as string, rev: j.rev ?? null, gruppe_id: j.gruppe_id, spuren, ...(j.kanal_ausgelassen !== undefined ? { kanal_ausgelassen: j.kanal_ausgelassen } : {}) } as Json };
}

async function live(p: Json): Promise<{ code: number; j: Json }> {
  const k = knopf(p);
  const nein = liveFehler(p);
  if (nein) return nein;                 // an invalid request leaves a running ramp alone
  const wert = p.wert;
  const koerper = (w: unknown): Json => ({ platz: p.platz, spur: p.spur, param: p.param, wert: w });
  if (p.takte === undefined) {
    bricheAb(k);   // a new write on the same knob replaces a running ramp
    const r = await httpGrund('POST', '/maschine/live', koerper(wert));
    if (r.code === 200 && typeof wert === 'number') letzte.set(k, wert);
    return r;
  }
  const takte = Number(p.takte);
  if (typeof wert !== 'number') return falsch('wert: number 0..1 expected');
  const vonWert = p.von === undefined ? await startWert(p) : (p.von as number);
  if (vonWert === null) return falsch('von: needed (number 0..1), neither the stand nor this hand knows that knob yet');
  const von = vonWert;
  const l = await http('GET', '/lage');
  if (l.code !== 200) return l;
  const lj = l.j as { uhr?: { bpm?: number }; taktart?: unknown };
  const bpm = Number(lj.uhr?.bpm);
  if (!(bpm > 0)) return { code: 409, j: { fehler: 'kein_tempo', text: 'lage has no master tempo' } };
  bricheAb(k);   // the ramp is certain to start (as far as this hand can tell): it replaces a running ramp on the same knob
  const dauerS = takte * proTaktVon(lj) * 60 / bpm;
  const schritte = Math.max(1, Math.floor(dauerS * RAMPE_MAX_PRO_SEKUNDE));
  const wert_i = (i: number): number => Math.round((von + (wert - von) * i / schritte) * 1e6) / 1e6;
  const erste = await httpGrund('POST', '/maschine/live', { ...koerper(wert_i(1)), rampe: 0 });   // the first step answers for the whole ramp (gates, refusals)
  // the number of this ramp: the page server refuses a step once anybody else turned the knob (a refused step ends the ramp)
  const nummer = typeof erste.j.rampe === 'number' ? { rampe: erste.j.rampe } : {};
  if (erste.code !== 200) return erste;
  letzte.set(k, wert_i(1));
  const r: { timer: NodeJS.Timeout | null } = { timer: null };
  rampen.set(k, r);
  const t0 = Date.now();
  const schritt = (i: number): void => {
    if (rampen.get(k) !== r) return;
    r.timer = setTimeout(async () => {
      r.timer = null;
      if (rampen.get(k) !== r) return;
      const a = await http('POST', '/maschine/live', { ...koerper(wert_i(i)), ...nummer }).catch(() => null);
      if (rampen.get(k) !== r) return;
      if (!a || a.code !== 200) { rampen.delete(k); return; }   // a refused step (Stop Cypher, machine gone) ends the ramp
      letzte.set(k, wert_i(i));
      if (i >= schritte) rampen.delete(k); else schritt(i + 1);
    }, Math.max(0, t0 + (i - 1) * dauerS * 1000 / schritte - Date.now()));
    r.timer.unref();
  };
  if (schritte > 1) schritt(2); else rampen.delete(k);
  return { code: 200, j: { ok: true, rampe: { schritte, dauer_s: Math.round(dauerS * 1000) / 1000, von, nach: wert } } };
}

// the play-in setting of aufnahme and aufnahme_quant: quant_raster, quant_staerke, quant_swing and quant_vel become raster, staerke, swing and vel (the plain names
// belong to other fields of this tool); null when none is given
function quantVon(p: Record<string, unknown>): Json | null {
  const q: Json = {};
  for (const [von, nach] of [['quant_raster', 'raster'], ['quant_staerke', 'staerke'], ['quant_swing', 'swing'], ['quant_vel', 'vel']] as const) if (p[von] !== undefined) q[nach] = p[von];
  return Object.keys(q).length > 0 ? q : null;
}

const KLANG_FELDER = ['name', 'path', 'file', 'sha', 'loop', 'module', 'stem', 'cut', 'slice', 'pad', 'factory', 'from', 'step', 'start', 'end'] as const;

// the sounds of a TAKT-16: klang changes or reads one track, kit fills all tracks or lists the factory kits
function klaenge(p: Record<string, unknown>) {
  const d: Json = {};
  if (p.aktion === 'kit') {
    if (p.kit === undefined && p.folder === undefined) return httpGrund('GET', '/maschine/kits');
    for (const k of ['platz', 'kit', 'folder']) if (p[k] !== undefined) d[k] = p[k];
    return httpGrund('POST', '/maschine/kit', d);
  }
  for (const k of KLANG_FELDER) if (p[k] !== undefined) d[k] = p[k];
  if (Object.keys(d).length === 0) {
    return httpGrund('GET', `/maschine/klang?platz=${encodeURIComponent(String(p.platz))}&spur=${encodeURIComponent(String(p.spur))}`);
  }
  return httpGrund('POST', '/maschine/klang', { platz: p.platz, spur: p.spur, ...d });
}

export const WERKZEUGE_MASCHINE: Werkzeug[] = [
  { name: 'maschine', description: langText('maschine',
      'The groove machines: a machine is a drum or bass box on a DJ place, either an RB-338 (typ rb338, two tracks = unit 1 and unit 2, each a bass synth with the knobs lautstaerke, wellenform, cutoff, resonanz, env_mod, decay, accent, tune) or a TAKT-16 (typ takt16, 16 tracks, knobs k1..k64) or a LOWLINE (typ lowline, ONE track M<platz>.1 = a mono bass voice, knobs k1..k31) or a RAWLINE (typ rawline, ONE track M<platz>.1 = an acid bass voice with accent sweep, slide, layer oscillator with unison, echo, two LFOs, band drive and density; knobs k1..k64 except k31, the step lanes are acc = k25 and slide = k26). aktion: stand | neu | leeren | start | stopp | fill | raster | zelle | noten | muster | aufnahme | note | aufnahme_zurueck | aufnahme_quant | aufnahme_nachquant | befehle | live | text | modul | ins_studio | boxen | werkboxen | verlauf | arrangement | kanal | zufall | mutiere | midi_hinaus | midi_herein | klang | kit. TAKT-16 sounds: klang {platz, spur, path | step | ...} puts a sample on one track, kit {platz, kit} loads a whole drum kit.',
      'The groove machines: a machine is a drum or bass box on a DJ place, either an RB-338 (typ rb338, two tracks = '
    + 'unit 1 and unit 2, each a bass synth with the knobs lautstaerke, wellenform, cutoff, resonanz, env_mod, decay, accent, tune) '
    + 'or a TAKT-16 (typ takt16, 16 tracks, knobs k1..k64) or a LOWLINE (typ lowline, ONE track <letter>.1 = a mono bass voice, knobs k1..k31) '
    + 'or a RAWLINE (typ rawline, ONE track <letter>.1 = an acid bass voice with accent sweep, slide, layer oscillator with unison, echo, two LFOs, band drive '
      + 'and density; knobs k1..k64 except k31, the step lanes are acc = k25 and slide = k26). '
      + 'Each track holds 16 cells (patterns 1..16); launching pattern r starts row r on every track at one '
      + 'grid point (an empty slot stops its track). '
    + 'A free box (typ frei) holds 1..16 tracks, each an RB-338 voice or a Cypher Modular graph: neu {platz, typ: "frei", spuren: ["rb338", '
      + '"bk:takt-stimme", ...]}; it is made from the hand or the text and kept as a saved box, there is no box editor. '
    + 'aktion: stand (all ' + PLACES_WORD + ' places: tracks, each with its sound klang (the Cypher Modular graph, e.g. takt-stimme on a TAKT-16; null on an RB-338 track), cells, run state, fill), neu {platz, typ, spuren?} (answers a receipt {ok, platz, typ, rev, gruppe_id, spuren: [{nr, spur_id, name}], kanal_ausgelassen?}, not the whole project), leeren {platz}, '
      + 'start {platz, muster 1..16 | kette, raster?, spur?} (answers '
      + 'ab_beat, gestartet, gestoppt, and replaced [{platz, muster (null = a stop), takt, spuren, track?}] when a waiting launch is dropped for this one '
      + '(one waits per track, no queue; track = the automation track that held it; spur can launch patterns at a bar: maschine/<place>/muster); '
      + 'spur launches ONE unit of an RB-338, the other keeps playing; kette = 1..16 pattern numbers instead of muster: '
      + 'each run advances on the pattern end, [1,1,2,3] plays 1 twice, then 2, then 3, then starts over, until the next start or stopp; '
      + 'a refused queued launch stops it, kette_abgelehnt), stopp {platz, raster?, spur?}, '
      + 'fill {platz, an 0|1} (the fill variant plays while 1), '
    + 'raster {platz, raster} (the launch grid), zelle {platz, spur 1..16, slot 1..16, zelle: a MaschinenZelle object or null to empty the slot} (one cell, '
      + 'whole replace), '
    + 'noten {platz, spur, slot, weg?, dazu?} (edit the notes of a filled slot: weg = ids of notes to remove, dazu = new notes without id; a diff, so it '
      + 'never overwrites what another writer put there; on a playing cell it sounds from the next pass of that track and the lauf answer says aendert; '
      + 'empty slot: muster_leer), '
    + 'muster {platz, was: kopieren|leeren, muster, nach?, spur?, nach_spur?} (copy pattern muster to nach, or clear it; without spur on every track of the '
      + 'machine, with spur on that unit only, nach_spur = the target unit; a copy has fresh note ids, a clear keeps the cell with its length and kit so a '
      + 'playing pattern keeps playing silently; one undo step; launches nothing), '
    + 'aufnahme {platz, spur, an 0|1, modus?: overdub|ersetzen, quant_raster?, quant_staerke?, quant_swing?, quant_vel?, start_art?, alle?, klick?} (arm or end the '
      + 'recording take of a unit: notes sent with note while the unit plays are quantised into its playing cell and written once per pass, one undo step per pass; '
      + 'ersetzen replaces per pass only the range between the first and the last step that pass played, a pass without notes removes nothing; the quant_ fields set '
      + 'the play-in setting first: quant_raster zelle|off|1/4|1/8|1/8T|1/16|1/16T|1/32 (a raster the playing cell cannot carry is refused raster_nicht_tragbar), '
      + 'quant_staerke 0..100, quant_swing M or 50..80, quant_vel roh|weich|hart|100; start_art sofort (from the next note) | loop (from the next pass start) | vorz '
      + '(a count-in of at least one bar over the click, then from the next pass start; loop and vorz need a playing pattern, kein_muster_laeuft); alle 1 arms every '
      + 'unit of a TAKT-16 machine or a free box, all or nothing, with one shared start gate; klick 1|0 the continuous click), '
      + 'aufnahme_quant {platz, spur, quant_raster?, quant_staerke?, quant_swing?, quant_vel?, start_art?, klick?} (the play-in setting alone), '
      + 'aufnahme_nachquant {platz, spur} (QUANT LETZTE: the newest take quantised again from its raw notes with the setting now in force, one undo step for the whole take; aufnahme_ueberholt after hand work), '
      + 'note {platz, spur, ton 0..127, vel 0..127} (one played note through the unit, vel 0 = off; answers aufgenommen), '
      + 'aufnahme_zurueck {platz, spur} (undo the newest recorded pass of that unit), '
    + 'befehle {platz, befehle, label?} (one undo step; only maschine_aendern {raster, swing 50..80, perform, laenge_steps 2..128 or null} and '
      + 'maschine_zelle_setzen {spur_id, slot, zelle} and maschine_noten_setzen {spur_id, slot, weg, dazu}), '
    + 'live {platz, spur, param, wert 0..1, takte?, von?} (turn one knob at once: no project write, no undo step; param is an RB-338 knob name or k1..k64 on a '
      + 'TAKT-16, a LOWLINE or a RAWLINE; with takte 1..64 the hand sends a stepped ramp over that many bars, '
    + 'at most 30 values per second, and answers at once; von is the start value, default the value that sounds now (read from the stand), '
      + 'else the last value this hand wrote; the next live write or '
      + 'ramp on the same knob cancels a running ramp). '
    + 'kanal {platz, ziel 1..16 | "master", fader_db?, pan?, mute?, dist?, pcf?, komp?, delay?, delay_fb?} (the mixer strip of one unit, or of the master '
      + 'column of the machine; one write, one undo step; the stand shows every strip under kanal. dist 0..1 = DIST (0 = off); pcf {an, modus lp|bp|hp, '
      + 'freq 40..12000 Hz, reso 0..1} = PCF, the filter; komp 0..1 = COMP (0 = off); delay = the send of a unit into the DELAY return in dB (-200..0), '
      + 'on the master the level of that return, delay_fb 0..0.9 (master only) its feedback. The stages and the DELAY return of an RB-338 exist from the '
      + 'creation of the machine (all off), so no write is a playback load; a takt16 machine and an old project create a missing stage with the first '
      + 'write that needs it. When DELAY needs a return and all 8 are in use, only DELAY is refused '
      + '(routing_grenze, listed in abgelehnt) and the other fields are written; modul does the same: a box whose DELAY is not used makes no return and loads '
      + 'even when all 8 are in use, a used DELAY without a free return is listed in bericht.abgelehnt and the rest of the box is loaded), '
    + 'zufall {platz, spur, slot, seed, modus: noten|akzente|alles, label?} (RAWLINE or LOWLINE: a random pattern, one undo step; noten draws the notes, '
      + 'akzente the accents and slides of the notes that are there, alles both; the same seed gives the same cell; pitches from the studio key, else minor '
      + 'pentatonic on the first note of the cell; seed integer 0..4294967295), '
    + 'mutiere {platz, spur, slot, seed, staerke 0..1 (default 0.2), label?} (changes about staerke of the steps of a filled cell by one small step; one undo '
      + 'step; steps under a loop roll stay), '
    + 'midi_hinaus {platz, spur, slot} (writes the cell as a .mid file into the folder maschine-midi of the open project: accent = velocity 127, else 100, '
      + 'a slide note reaches the next start, loop rolls are not exported; answers {datei, noten}), '
    + 'midi_herein {platz, spur, slot, datei | daten_b64, name?, label?} (reads a .mid file, a file name from maschine-midi or the project folder, or '
      + 'an absolute path, into the slot: velocity 120 and up is an accent, a note that reaches over the next start is a slide, '
      + 'starts are quantised to the step rate of the cell; one undo step; name only with daten_b64; the answer counts the notes dropped in hinweise), '
    + 'text {platz, text} writes patterns as text (one write, one undo step, all or nothing; a wrong line is named, nothing is written) and answers '
      + '{ok, rev, patterns, tracks, notes, warnings} (voll: true adds the text read back), text {platz, muster 1..16} reads pattern r back as text. '
    + 'Production (S6): modul {slug, platz} (TO DECK: copies the machine of a workbench module onto an empty or track place of the live project; one undo '
      + 'step, the module is not changed; a copy, ids are renumbered), '
    + 'ins_studio {platz, name?} (TO STUDIO and SAVE BOX: writes a NEW workbench module with a copy of the machine of the place and the live tempo; the '
      + 'place keeps its machine and keeps playing; answers {slug, name}), '
    + 'boxen (lists the saved boxes: every workbench module that holds a machine, newest first, as '
      + '{slug, name, typ, einheiten, geaendert}; modul {slug, platz} loads one onto a place and carries the strips of every unit and of the master, '
      + 'the DELAY included), '
    + 'werkboxen {typ: rawline} (the factory boxes: one workbench module per factory preset, named like "RAWLINE acid mid", each with a rawline machine at '
      + 'place 1, the knob values of the preset and its patterns in the cells 1..n, so sound and patterns come together; idempotent: a box that is there '
      + 'under its slug '
      + 'is never written again, answers {angelegt: [{slug, name}], vorhanden: [{slug, name}]}; load one with modul), '
    + 'verlauf {platz} (the launch history of the place, newest run first: runs of {nr, start_beat, eintraege [{muster, ab_beat}], fill, stopp_beat?, offen}), '
    + 'arrangement {quelle: {art: "live", platz} | {art: "modul", slug}, kette | lauf, ab_beat?, gruppe_id?, rev?} (machine to arrangement into the OPEN '
      + 'project, which must not be the live project: kein_produktionsprojekt; kette = a chain of up to 64 pattern numbers 1..16, each played for its master '
        + 'length, lauf = the nr of a run of verlauf, live source only; '
    + 'one undo step; conditions and chance are rendered into notes (hit lists, swing, retrig, euclid already in); locks and kits become relative clip '
      + 'envelopes; one instrument track per machine track that sounds, silent tracks are not created and are listed in the report; '
    + 'equal windows of a pattern become linked clips; gruppe_id of an earlier result adds clips to that group; I read rev myself when you give none; answers '
      + '{rev, gruppe_id, spuren: [{id, nr, name, clips_zahl, clip_ids}], bericht, kern}, voll: true adds the whole project (80 to 280 KB); also refused: verlauf_leer). '
    + 'Notation (no brackets; length, speed, shuffle 51..80 and kit are optional): `muster 3 2bar` or `muster 3 6b` opens pattern slot 3 (the '
      + 'length is the default of its '
      + 'tracks); `spur 1 1bar speed 1/2 shuffle 66 kit cutoff .4 k7 .2` is the cell of track 1 and replaces it whole (kit = the knob values at launch); '
    + 'under it `noten bass 1/16 c1! ~ . c1^ d#1 . . c2` (pitched lane: ! accent vel 127, ^ slide into the next note of ANOTHER pitch on an RB-338, ~ tie = '
      + 'ONE longer note, a+b chord, . rest), '
    + '`noten kick 36 1/16 x...x...x.o.x...` (trigger lane: x 100, X 127, o 60), `werte vel|len|k7 1/16 ...` (velocity, length in cells, or a lock lane: '
      + 'absolute knob position 0..1 per cell, TAKT-16), '
    + '`chance <lane> 1/16 50 . ...` (1..99), `bed <lane> 1/16 1:2 . !fill pre ...` (pre nei 1st lst fill a:b, each with !), `retrig <lane> 1/16 r9 . r12v-32 '
      + '...` (rate 0..16, vfad), `euklid c2 3 8 [r1 n] [r2 n] [tro n] [op or|xor|and|sub]`; `;` starts a comment. '
    + 'A cell can have its own play direction: the line `richtung fwd|bwd|rnd|pp|pp2` under its spur line. '
    + 'The condition of a note also takes n/8 (n = 1..7: n hits spread over 8 passes, `bed bass 1/16 3/8 . 5/8`). '
    + 'A bass note takes a loop roll token after its marks, `c1!L8` (L2 L3 L4 L8 L16: the note is hit that many times, evenly over the steps it covers (L2 2 '
      + 'steps, L3 and L4 4, L8 and L16 2); the notes that start there stay silent; field schleife of the note), and a cell takes its step rate with '
      + 'the line `schritt 1/8|1/32|1/16t` under its '
      + 'spur line (1/16 is the default, field schritt of the cell: 0.5, 0.125 or 1/6 beat; richtung and the pass length follow it; '
      + 'a pass over 256 beats is refused durchlauf_zu_lang with its text line). '
    + 'On a bass track (lowline or rawline machine, or `bk:lowline-stimme` in a free box) `^` is a slide into the next note of another pitch '
      + 'like on an RB-338 (on a RAWLINE `^` sets the slide lock on the TARGET note; '
      + 'a text note without `werte len` has a 50 % gate), and the step values of the voice are lanes with their own names, in the unit of the knob: '
      + '`werte acc 1/16 1 . . 1` (accent 0..1), `slide` (0..1), `penv` (pitch envelope depth, step 0..9), `penvd` (its decay, step 1..9), '
      + '`mod` (mod step -64..64), `tune` (fine tune -50..50 cent); the names are acc slide penv penvd mod tune; a RAWLINE has the first two only (acc|slide). '
      + 'A value needs a note in its cell; every note gets a value in all six lanes, a `.` is the neutral one (0, decay 5), so one write never leaves '
      + 'an accent behind on the next note. The slide time (k31) is written by the machine from the note lengths and is refused in the text. '
    + 'klang {platz, spur, exactly one of path (an audio file) | file ("<sample root>/<path>") | sha (catalogue sample) | loop (id) | module (+stem) | '
      + 'cut (sampler cut, +slice from 0) | pad {kit, note} | factory ("<kit>/<file>") | from (copy the sound of another track) | step -1|1 (previous or next '
      + 'sound of the same folder, kit role or cut) | start and/or end 0..1 (trim: cut again from the source)} puts that sample on one TAKT-16 track; notes, '
      + 'knobs and strip stay, one undo step, the track sounds it from its next hit and the other tracks play on; klang {platz, spur} alone reads '
      + '{takt, graph, sample: null | {name, source, frames, start, end, peaks, step: {index, count}}}. The sample plays at its own pitch on note 60. '
    + 'kit {platz, kit: "<factory kit>" | folder: "<drum folder>"} fills the 16 tracks by role (kick, kick 2, snare, clap, closed hat, open hat, ride, '
      + 'crash, low tom, high tom, percussion 1 and 2, rim, bass, stab, fx; a folder is read by file and folder names), one undo step, answers {sounds, '
      + 'missing, failed}; kit {} lists the factory kits and the one a new TAKT-16 starts with. Refused: kein_takt_klang (not a TAKT track), kein_klang, '
      + 'kit_unbekannt, kit_leer, schnitt_unbekannt. '
    + 'A write onto a machine that plays takes effect at the next pass, never mid pass; launches and stops are quantised to the grid. '
    + 'Refused with 409 or 400: maschine_fehlt (no machine on that place), kein_liveprojekt, ki_gestoppt (Stop Cypher), kanal_offen and deck_laeuft (neu or '
      + 'leeren on a place whose channel is open or whose deck plays), platz_belegt, zu_viele_bk (a TAKT-16 adds 16 Cypher Modular tracks and a free box one per bk entry; refused when that would pass 32 bk tracks in the project; the text names what occupies the pool, per machine or track), '
    + 'kette_abgelehnt (the core refused a queued chain launch), zu_viele_durchlaeufe (a row needs more than 64 passes), '
    + 'durchlauf_zu_lang (a pp or pp2 pass over 256 beats at its speed), '
    + 'zu_viele_ereignisse (a stream over the caps), rev_veraltet, keine_uhr (no core clock yet), '
      + 'argument_ungueltig, argument_unbekannt.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['stand', 'neu', 'leeren', 'start', 'stopp', 'fill', 'raster', 'zelle', 'noten', 'muster', 'aufnahme', 'note',
        'aufnahme_zurueck', 'aufnahme_quant', 'aufnahme_nachquant', 'befehle', 'live', 'text', 'modul', 'ins_studio', 'boxen', 'werkboxen', 'verlauf', 'arrangement', 'kanal', 'zufall', 'mutiere',
        'midi_hinaus', 'midi_herein', 'klang', 'kit'] },
      path: { type: 'string', description: 'klang: an audio file' },
      file: { type: 'string', description: 'klang: "<sample root>/<path>"' },
      sha: { type: 'string', description: 'klang: a sample of the catalogue' },
      loop: { type: 'string', description: 'klang: the id of a loop' },
      module: { type: 'string', description: 'klang: the slug of a workbench module (+stem)' },
      stem: { type: 'string', description: 'klang with module: the stem' },
      cut: { type: 'string', description: 'klang: the id of a sampler cut (+slice)' },
      slice: { type: 'integer', minimum: 0, description: 'klang with cut: the slice, from 0' },
      pad: { type: 'object', description: 'klang: a pad of a core kit, {kit, note}', additionalProperties: true },
      factory: { type: 'string', description: 'klang: a factory sound, "<kit>/<file>"' },
      from: { type: 'integer', minimum: 1, maximum: 16, description: 'klang: copy the sound of this track' },
      step: { type: 'integer', enum: [-1, 1], description: 'klang: the previous (-1) or next (1) sound of the same folder, kit role or cut' },
      start: { type: 'number', minimum: 0, maximum: 1, description: 'klang: the sample begins here (part of the source)' },
      end: { type: 'number', minimum: 0, maximum: 1, description: 'klang: the sample ends here (part of the source)' },
      kit: { type: 'string', description: 'kit: the slug of a factory kit (omit kit and folder to list them)' },
      folder: { type: 'string', description: 'kit: a folder of drum samples' },
      platz: { type: 'integer', minimum: 1, maximum: MACHINE_PLACES, description: 'the DJ place of the machine' },
      typ: { type: 'string', enum: ['rb338', 'takt16', 'lowline', 'rawline', 'frei'],
        description: 'neu: the machine type (frei = a free box, give spuren); werkboxen: rawline' },
      spuren: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 16,
        description: 'neu with typ frei: one entry per track, "rb338" or "bk:<graph>"; refused for the other types' },
      muster: { type: 'integer', minimum: 1, maximum: 16,
        description: 'start: the pattern (row) to launch; text without text: the pattern to read; muster: the source or the pattern to clear' },
      was: { type: 'string', enum: ['kopieren', 'leeren'], description: 'muster: copy a pattern or clear it' },
      nach: { type: 'integer', minimum: 1, maximum: 16, description: 'muster kopieren: the target pattern' },
      nach_spur: { type: 'integer', minimum: 1, maximum: 16, description: 'muster kopieren with spur: the target unit (default the same unit)' },
      raster: { type: 'string', enum: RASTER,
        description: 'start, stopp: grid for this launch only; raster: the new machine grid (ende = the end of the running pass)' },
      an: { type: 'integer', enum: [0, 1], description: 'fill: 1 plays the fill variant, 0 ends it; aufnahme: 1 arms the take, 0 ends it' },
      modus: { type: 'string', enum: ['overdub', 'ersetzen', 'noten', 'akzente', 'alles'],
        description: 'aufnahme: overdub (default) adds to the cell, ersetzen replaces per pass only the step range that pass played (a pass without notes removes nothing); zufall: noten, akzente or alles' },
      quant_raster: { type: 'string', enum: ['zelle', 'off', '1/4', '1/8', '1/8T', '1/16', '1/16T', '1/32'],
        description: 'aufnahme, aufnahme_quant: the raster a played note is pulled to (zelle = the step of the cell)' },
      quant_staerke: { type: 'number', minimum: 0, maximum: 100, description: 'aufnahme, aufnahme_quant: how far a note is pulled to the raster, percent (100 = fully)' },
      quant_swing: { type: ['number', 'string'], description: 'aufnahme, aufnahme_quant: "M" (the swing of the machine) or 50..80' },
      quant_vel: { type: 'string', enum: ['roh', 'weich', 'hart', '100'], description: 'aufnahme, aufnahme_quant: the velocity curve of a played note' },
      start_art: { type: 'string', enum: ['sofort', 'loop', 'vorz'], description: 'aufnahme, aufnahme_quant: when recording starts (sofort, at the next pass start, or after a count-in)' },
      alle: { type: 'integer', enum: [0, 1], description: 'aufnahme: 1 arms or ends every unit of a TAKT-16 machine or a free box together (all or nothing, one shared start gate)' },
      klick: { type: 'integer', enum: [0, 1], description: 'aufnahme, aufnahme_quant: the continuous click of the studio, 1 on, 0 off' },
      seed: { type: 'integer', minimum: 0, maximum: 4294967295, description: 'zufall, mutiere: the seed, the same seed gives the same cell' },
      staerke: { type: 'number', exclusiveMinimum: 0, maximum: 1, description: 'mutiere: the share of steps that change, above 0 and up to 1 (default 0.2)' },
      datei: { type: 'string', description: 'midi_herein: a file name in maschine-midi (or the project folder) or an absolute path of a .mid file' },
      daten_b64: { type: 'string', description: 'midi_herein: the .mid file as base64, instead of datei' },
      ton: { type: 'integer', minimum: 0, maximum: 127, description: 'note: the note number' },
      vel: { type: 'integer', minimum: 0, maximum: 127, description: 'note: the velocity, 0 = note off' },
      spur: { type: 'integer', minimum: 1, maximum: 16,
        description: 'zelle, noten, zufall, mutiere, midi_hinaus, midi_herein, muster, aufnahme, note, aufnahme_zurueck, live, start, stopp: the track of the '
          + 'machine (1 or 2 on an RB-338: the two units); '
          + 'start and stopp with spur act on that unit only' },
      slot: { type: 'integer', minimum: 1, maximum: 16, description: 'zelle, noten, zufall, mutiere, midi_hinaus, midi_herein: the pattern slot' },
      weg: { type: 'array', items: { type: 'string' }, description: 'noten: ids of the notes to remove (an id that is gone is ignored)' },
      dazu: { type: 'array', items: { type: 'object' },
        description: 'noten: notes to add, {beat, laenge, ton, vel, chance?, schleife?: 2|3|4|8|16 (loop roll)} without id (the server gives the id)' },
      zelle: { type: ['object', 'null'],
        description: 'zelle: {name, farbe 0..15, art: "midi", laenge_beats, schritt?: 0.5|0.125|1/6 (step rate in beats, default 0.25), '
          + 'richtung?, noten: [{beat, laenge, ton, vel, schleife?}]} or null to empty the slot. RB-338 example, 16 '
          + 'sixteenths in one bar: '
        + '{"name":"A01","farbe":3,"art":"midi","laenge_beats":4,"noten":[{"beat":0,"laenge":0.2,"ton":36,"vel":127},'
        + '{"beat":0.25,"laenge":0.2,"ton":36,"vel":90},{"beat":0.5,"laenge":0.3,"ton":43,"vel":90},'
        + '{"beat":0.75,"laenge":0.2,"ton":46,"vel":90}, ... one note per 0.25 beat up to beat 3.75]}. '
        + 'vel 127 is the accent; a note that is still on when the next one starts (laenge 0.3 at beat 0.5 above) is a slide into it.' },
      befehle: { type: 'array', items: { type: 'object' },
        description: 'befehle: [{befehl: "maschine_aendern", ...} | {befehl: "maschine_zelle_setzen", spur_id, slot, zelle}]' },
      label: { type: 'string', description: 'befehle, zufall, mutiere, midi_herein: the name of the undo step' },
      text: { type: 'string', description: 'text: the notation of one or more patterns to write (omit it and give muster to read a pattern as text)' },
      slug: { type: 'string', description: 'modul: the slug of the workbench module whose machine is copied to the place' },
      name: { type: 'string', description: 'ins_studio: the name of the new module (default from the machine); ' +
        'midi_herein: the name of the file, only with daten_b64; klang: the name of the sample (default from the file)' },
      quelle: { type: 'object', description: 'arrangement: {art: "live", platz ' + PLACE_NUMBERS_DOTS + '} or {art: "modul", slug}', additionalProperties: true },
      kette: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 16 }, minItems: 1, maxItems: 64,
        description: 'arrangement: pattern numbers in play order (repeat a pattern by listing it again); start: a chain of 1..16 patterns instead of muster' },
      lauf: { type: 'integer', minimum: 1, description: 'arrangement: the nr of a run of verlauf (live source only); give kette or lauf, not both' },
      ab_beat: { type: 'number', minimum: 0, description: 'arrangement: start beat of the first clip (default 0)' },
      gruppe_id: { type: 'string', description: 'arrangement: the group of an earlier result; clips go to its tracks matched by name' },
      rev: { type: 'integer', minimum: 0, description: 'arrangement: project revision, default the current one' },
      voll: { type: 'boolean', description: 'text write: true adds text, the written patterns read back. arrangement: true = the whole project in the answer (80 to 280 KB); default: rev, gruppe_id, the tracks of the report with ids and clip ids, bericht, kern' },
      ziel: { type: ['integer', 'string'],
        description: 'kanal: the unit (a track number 1..16, 1 or 2 on an RB-338) or the string "master" for the master column' },
      fader_db: { type: 'number', minimum: -200, maximum: 6, description: 'kanal: the fader in dB' },
      pan: { type: 'number', minimum: -1, maximum: 1, description: 'kanal: the pan' },
      mute: { type: 'boolean', description: 'kanal: mute the strip' },
      dist: { type: 'number', minimum: 0, maximum: 1, description: 'kanal: DIST amount, 0 = off' },
      pcf: { type: 'object', description: 'kanal: the filter {an: boolean, modus: "lp"|"bp"|"hp", freq: 40..12000 Hz, reso: 0..1}; give only what changes',
        additionalProperties: true },
      komp: { type: 'number', minimum: 0, maximum: 1, description: 'kanal: COMP amount, 0 = off' },
      delay: { type: 'number', minimum: -200, maximum: 0,
        description: 'kanal: DELAY send of a unit in dB (master: the level of the DELAY return); -200 = off' },
      delay_fb: { type: 'number', minimum: 0, maximum: 0.9, description: 'kanal, master only: the feedback of the DELAY' },
      param: { type: 'string', description: 'live: an RB-338 knob (' + RB_NAMEN.join(', ') + ') or k1..k64 on a TAKT-16, a LOWLINE or a RAWLINE' },
      wert: { type: 'number', minimum: 0, maximum: 1, description: 'live: the knob value, or the end value of a ramp' },
      takte: { type: 'integer', minimum: 1, maximum: RAMPE_TAKTE_MAX, description: 'live: ramp over this many bars (stepped, at most 30 values per second)' },
      von: { type: 'number', minimum: 0, maximum: 1, description: 'live with takte: the start value of the ramp' } } },
    lauf: async (p) => {
      const wege: Record<string, [string, string[]]> = {
        neu: ['/maschine/neu', ['platz', 'typ', 'spuren']],
        leeren: ['/maschine/leeren', ['platz']],
        start: ['/maschine/start', ['platz', 'muster', 'kette', 'raster', 'spur']],
        stopp: ['/maschine/stopp', ['platz', 'raster', 'spur']],
        fill: ['/maschine/fill', ['platz', 'an']],
        raster: ['/maschine/raster', ['platz', 'raster']],
        zelle: ['/maschine/zelle', ['platz', 'spur', 'slot', 'zelle']],
        noten: ['/maschine/noten', ['platz', 'spur', 'slot', 'weg', 'dazu']],
        note: ['/maschine/note', ['platz', 'spur', 'ton', 'vel']],
        aufnahme_zurueck: ['/maschine/aufnahme_zurueck', ['platz', 'spur']],
        aufnahme_nachquant: ['/maschine/aufnahme_nachquant', ['platz', 'spur']],
        befehle: ['/maschine/befehle', ['platz', 'label', 'befehle']],
        kanal: ['/maschine/kanal', ['platz', 'ziel', 'fader_db', 'pan', 'mute', 'dist', 'pcf', 'komp', 'delay', 'delay_fb']],
        zufall: ['/maschine/zufall', ['platz', 'spur', 'slot', 'seed', 'modus', 'label']],
        mutiere: ['/maschine/mutiere', ['platz', 'spur', 'slot', 'seed', 'staerke', 'label']],
        midi_hinaus: ['/maschine/midi_hinaus', ['platz', 'spur', 'slot']],
        midi_herein: ['/maschine/midi_herein', ['platz', 'spur', 'slot', 'datei', 'daten_b64', 'name', 'label']],
      };
      if (p.aktion === 'stand') return httpGrund('GET', '/maschine/stand');
      if (p.aktion === 'live') return live(p);
      if (p.aktion === 'aufnahme') {
        if (p.an !== 0 && p.an !== 1) return falsch('an: 0 or 1 expected');
        const quant = quantVon(p);
        return httpGrund('POST', '/maschine/aufnahme', { platz: p.platz, spur: p.spur, an: p.an === 1, ...(p.modus !== undefined ? { modus: p.modus } : {}),
          ...(quant ? { quant } : {}), ...(p.start_art !== undefined ? { start: p.start_art } : {}), ...(p.alle !== undefined ? { alle: p.alle === 1 } : {}),
          ...(p.klick !== undefined ? { klick: p.klick === 1 } : {}) });
      }
      if (p.aktion === 'aufnahme_quant') {
        return httpGrund('POST', '/maschine/aufnahme_quant', { platz: p.platz, spur: p.spur, ...(quantVon(p) ?? {}), ...(p.start_art !== undefined ? { start: p.start_art } : {}),
          ...(p.klick !== undefined ? { klick: p.klick === 1 } : {}) });
      }
      if (p.aktion === 'modul') {
        if (typeof p.slug !== 'string' || p.slug === '') return falsch('slug: the slug of a workbench module expected');
        return httpGrund('POST', '/maschine/modul', { slug: p.slug, platz: p.platz });
      }
      if (p.aktion === 'boxen') return httpGrund('GET', '/maschine/boxen');
      if (p.aktion === 'werkboxen') return httpGrund('POST', '/maschine/werkboxen', { typ: p.typ });
      if (p.aktion === 'ins_studio') return httpGrund('POST', '/maschine/ins_studio', { platz: p.platz, ...(p.name !== undefined ? { name: p.name } : {}) });
      if (p.aktion === 'verlauf') {
        if (!Number.isInteger(p.platz) || (p.platz as number) < 1 || (p.platz as number) > MACHINE_PLACES) return falsch(`platz: integer ${MACHINE_RANGE} expected`);
        return httpGrund('GET', `/maschine/verlauf?platz=${encodeURIComponent(String(p.platz))}`);
      }
      if (p.aktion === 'arrangement') {
        if (typeof p.quelle !== 'object' || p.quelle === null) return falsch('quelle: {art: "live", platz} or {art: "modul", slug} expected');
        if ((p.kette === undefined) === (p.lauf === undefined)) return falsch('give exactly one of kette and lauf');
        if (p.kette !== undefined && !(Array.isArray(p.kette) && p.kette.length >= 1 && p.kette.length <= 64 && p.kette.every((x) => Number.isInteger(x)
          && x >= 1 && x <= 16))) return falsch('kette: 1..64 pattern numbers (integers 1..16) expected');
        if (p.lauf !== undefined && !(Number.isInteger(p.lauf) && (p.lauf as number) >= 1)) return falsch('lauf: the nr of a run of verlauf expected');
        const d: Json = { quelle: p.quelle };
        for (const k of ['kette', 'lauf', 'ab_beat', 'gruppe_id']) if (p[k] !== undefined) d[k] = p[k];
        if (p.rev !== undefined) d.rev = p.rev;
        else {   // the production writes take the current revision when none is given (narrow read, as mitRev does)
          const a = await http('GET', '/proj/aktuell?nur=rev');
          if (a.code !== 200) return a;
          const r = (a.j as { rev?: number | null }).rev;
          if (typeof r !== 'number') return { code: 409, j: { fehler: 'kein_projekt', text: 'open or create a project first (proj_oeffnen, proj_neu)' } };
          d.rev = r;
        }
        return httpGrund('POST', p.voll === true ? '/proj/maschine_arrangement' : '/proj/maschine_arrangement?antwort=kurz', d);
      }
      if (p.aktion === 'klang' || p.aktion === 'kit') return klaenge(p);
      if (p.aktion === 'muster') {
        if (p.was !== 'kopieren' && p.was !== 'leeren') return falsch('was: kopieren or leeren expected');
        const d: Json = { platz: p.platz, aktion: p.was };
        for (const k of ['muster', 'nach', 'spur', 'nach_spur']) if (p[k] !== undefined) d[k] = p[k];
        return httpGrund('POST', '/maschine/muster', d);
      }
      if (p.aktion === 'text') {
        const lese = (muster: unknown) => httpGrund('GET', `/maschine/text?platz=${encodeURIComponent(String(p.platz))}&muster=${encodeURIComponent(String(muster))}`);
        if (p.text !== undefined) {   // the write answers in short: the changed cells with all their notes are left out (voll: true reads the text back)
          const r = await httpGrund('POST', '/maschine/text', { platz: p.platz, text: p.text });
          if (r.code !== 200) return r;
          const { zellen: _zellen, ...kurz } = r.j as Json & { patterns?: unknown[] };
          if (p.voll !== true) return { code: 200, j: kurz };
          const texte = await Promise.all((kurz.patterns ?? []).map(lese));
          return { code: 200, j: { ...kurz, text: texte.map((t) => String(t.j.text ?? '')).join('') } };
        }
        if (p.platz === undefined || p.muster === undefined) return falsch('text: give text to write a pattern, or platz and muster to read one');
        return lese(p.muster);
      }
      const weg = typeof p.aktion === 'string' && Object.hasOwn(wege, p.aktion) ? wege[p.aktion] : undefined;
      if (!weg) return falsch(`unknown aktion ${String(p.aktion)}`);
      const d: Json = {};
      for (const k of weg[1]) if (p[k] !== undefined) d[k] = p[k];
      const r = await httpGrund('POST', weg[0], d);
      return p.aktion === 'neu' ? neuQuittung(p, r) : r;
    } },
];
