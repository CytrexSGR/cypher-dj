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

// The page answers a machine write with the whole project (it draws from it): the agent gets a receipt, not 100 000 characters. What the page did not
// write (`abgelehnt` and its sentence `text`) comes first, so no cut of a long answer can lose it. `neu` and `modul` also name the tracks by their
// position in the machine (the `spur` of the other aktionen).
type ProjektSpur = { nr: number; id: string; name: string; ausgang?: { id?: string } };
function quittung(p: Json, r: { code: number; j: Json }): { code: number; j: Json } {
  const { projekt, ok: _ok, abgelehnt, text, ...rest } = r.j as Json & { projekt?: { spuren?: ProjektSpur[] } };
  if (r.code !== 200 || projekt === null || typeof projekt !== 'object') return r;
  const spuren = (p.aktion === 'neu' || p.aktion === 'modul') && Array.isArray(projekt.spuren)
    ? projekt.spuren.filter((s) => s.ausgang?.id === rest.gruppe_id).sort((x, y) => x.nr - y.nr).map((s, i) => ({ nr: i + 1, spur_id: s.id, name: s.name })) : undefined;
  return { code: 200, j: { ok: true, abgelehnt, text, ...(p.aktion === 'neu' ? { platz: p.platz, typ: p.typ } : {}), ...rest, spuren } };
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
  let erste = await httpGrund('POST', '/maschine/live', { ...koerper(wert_i(1)), rampe: 0 });   // the first step answers for the whole ramp (gates, refusals)
  // a page server still running from before the ramp number refuses the field: the ramp then goes without it
  if (erste.code === 400 && erste.j.fehler === 'argument_unbekannt' && erste.j.detail === 'rampe') erste = await httpGrund('POST', '/maschine/live', koerper(wert_i(1)));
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

const KLANG_FELDER = ['name', 'path', 'file', 'sha', 'loop', 'module', 'stem', 'cut', 'slice', 'pad', 'factory', 'from', 'step', 'start', 'end', 'slices'] as const;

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
      'The groove machines: a machine is a drum or bass box on a DJ place, either an RB-338 (typ rb338, two tracks = unit 1 and unit 2, each a bass synth with the knobs lautstaerke, wellenform, cutoff, resonanz, env_mod, decay, accent, tune) or a TAKT-16 (typ takt16, 16 tracks, knobs k1..k64) or a LOWLINE (typ lowline, ONE track M<platz>.1 = a mono bass voice, knobs k1..k31) or a RAWLINE (typ rawline, ONE track M<platz>.1 = an acid bass voice with accent sweep, slide, layer oscillator with unison, echo, two LFOs, band drive and density; knobs k1..k64 except k31, the step lanes are acc = k25 and slide = k26). aktion: stand | neu | leeren | start | stopp | fill | raster | zelle | noten | muster | aufnahme | note | aufnahme_zurueck | aufnahme_quant | aufnahme_nachquant | befehle | live | text | modul | ins_studio | boxen | werkboxen | verlauf | arrangement | kanal | zufall | mutiere | midi_hinaus | midi_herein | cue | from_audio | klang | kit | life | keep | again | spur | satz | run | run_do (run = the plan of named parts over all places; run_do {run: {do: set|go|next|again|out|jump|keep, line}}). Free box: neu {typ: "frei"}, then satz (a starting set) or spur {was: neu|weg|tauschen}. TAKT-16 sounds: klang {platz, spur, path | step | ...} puts a sample on one track, kit {platz, kit} loads a whole drum kit. Break track: kit {} lists the factory breaks, spur {was: neu, factory, slices: 32} adds one. Sketch: arrangement {quelle, form: club | tech-house | schranz | dnb | dub, minutes: 4 | 6 | 7} lays a box out as a whole song.',
      'The groove machines: a machine is a drum or bass box on a DJ place, either an RB-338 (typ rb338, two tracks = '
    + 'unit 1 and unit 2, each a bass synth with the knobs lautstaerke, wellenform, cutoff, resonanz, env_mod, decay, accent, tune) '
    + 'or a TAKT-16 (typ takt16, 16 tracks, knobs k1..k64) or a LOWLINE (typ lowline, ONE track <letter>.1 = a mono bass voice, knobs k1..k31) '
    + 'or a RAWLINE (typ rawline, ONE track <letter>.1 = an acid bass voice with accent sweep, slide, layer oscillator with unison, echo, two LFOs, band drive '
      + 'and density; knobs k1..k64 except k31, the step lanes are acc = k25 and slide = k26). '
      + 'Each track holds 16 cells (patterns 1..16); launching pattern r starts row r on every track at one '
      + 'grid point (an empty slot stops its track). '
    + 'A free box (typ frei) holds 1..16 tracks, each an RB-338 voice or a Cypher Modular graph: neu {platz, typ: "frei", spuren: ["rb338", '
      + '"bk:takt-stimme", ...]}; it is made from the hand or the text and kept as a saved box, there is no box editor. '
    + 'An empty free box (neu without spuren) is filled with spur {platz, was: "neu", geraet: "rb338" | "bk:<graph>" | factory: "<folder>/<file>", slices?: '
      + '16|32} (slices makes it a break track: note n plays slice n, n+64 reversed), spur {platz, was: "tauschen", spur, geraet | factory} (the notes stay; a factory break is cut into slices also without slices, a break track keeps its count and its slice pattern, slices: 0 = one hit), '
      + 'spur {platz, was: "weg", spur}, or satz {platz, satz} (a starting set; satz without satz lists them). klang {platz, spur, slices: 16|32|0} cuts the '
      + 'sound of a track into slices or makes it one hit again. '
    + 'Factory breaks (two bar drum loops to cut): kit {} lists them beside the kits as breaks [{factory: "breaks/<slug>.flac", label, name, bpm, bars, '
      + 'slices, genre, part, feel}]; take factory and slices from the entry. bpm is the tempo the break was made for; a break track plays one slice per '
      + 'step at the studio tempo, below bpm with a hole after each slice, which knob k6 (Repitch) closes at the price of the pitch. klang {platz, spur, '
      + 'step: 1|-1} on a break track takes the next or previous break of the list. '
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
    + 'befehle {platz, befehle, label?} (one undo step; only maschine_aendern {raster, swing 50..80, perform, laenge_steps 2..128 or null, groove} and '
      + 'maschine_zelle_setzen {spur_id, slot, zelle} and maschine_noten_setzen {spur_id, slot, weg, dazu}; '
      + 'groove = the feel of one loop on the hats and percussion, kick and written patterns untouched: {name: straight|light-swing|shuffle|pushed-hats|'
      + 'late-clap|rolling-conga|broken-2step|dub-steppers, amount 0..100}, {from: track id, slot?} (the feel of that written track), {hits: [{step, '
      + 'off, vel}]} (the voices of /pattern/from_audio), {amount} alone, or null), '
    + 'live {platz, spur, param, wert 0..1, takte?, von?} (turn one knob at once: no project write, no undo step; param is an RB-338 knob name or k1..k64 on a '
      + 'TAKT-16, a LOWLINE or a RAWLINE; with takte 1..64 the hand sends a stepped ramp over that many bars, '
    + 'at most 30 values per second, and answers at once; von is the start value, default the value that sounds now (read from the stand), '
      + 'else the last value this hand wrote; the next live write or '
      + 'ramp on the same knob cancels a running ramp). '
    + 'kanal {platz, ziel 1..16 | "master", fader_db?, pan?, mute?, dist?, pcf?, komp?, delay?, delay_fb?, rev?, duck?, rev_decay?, rev_lowcut?, '
      + 'rev_highcut?, duck_from?, duck_release?} (the mixer strip of one unit, or of the master '
      + 'column of the machine; one write, one undo step; the stand shows every strip under kanal. dist 0..1 = DIST (0 = off); pcf {an, modus lp|bp|hp, '
      + 'freq 40..12000 Hz, reso 0..1} = PCF, the filter; komp 0..1 = COMP (0 = off); delay = the send of a unit into the DELAY return in dB (-200..0), '
      + 'on the master the level of that return, delay_fb 0..0.9 (master only) its feedback. The stages and the DELAY return of an RB-338 exist from the '
      + 'creation of the machine (all off), so no write is a playback load; a takt16 machine and an old project create a missing stage with the first '
      + 'write that needs it. When DELAY needs a return and all 8 are in use, only DELAY is refused '
      + '(routing_grenze, listed in abgelehnt) and the other fields are written; modul does the same: a box whose DELAY is not used makes no return and loads '
      + 'even when all 8 are in use, a used DELAY without a free return is listed in bericht.abgelehnt and the rest of the box is loaded. '
      + 'Room and pumping: rev = the send of a unit into the hall of its machine in dB (-200..0, on the master the level of the hall); the first send '
      + 'makes the hall, one return per machine; master only: rev_decay 0.2..12 s, rev_lowcut 20..1000 Hz, rev_highcut 1000..16000 Hz. duck 0..1 '
      + '(unit only) = how deep the key track of the same machine pushes this one down, a compressor keyed before the key\'s fader, so a muted key '
      + 'keeps pumping in the machine (a muted track with its own steps is a ghost kick; in an arrangement silence a key with its fader, not mute); '
      + 'the key is the kick track unless the master sets duck_from (track number, '
      + '0 = kick), and the key itself does not duck; duck_release 20..600 ms, 0 = follows the tempo. A machine with one track has no DUCK; abgelehnt '
      + 'and text say what was not written), '
    + 'zufall {platz, spur, slot, seed, modus: noten|akzente|alles, label?} (RAWLINE or LOWLINE: a random pattern, one undo step; noten draws the notes, '
      + 'akzente the accents and slides of the notes that are there, alles both; the same seed gives the same cell; pitches from the studio key, else minor '
      + 'pentatonic on the first note of the cell; seed integer 0..4294967295), '
    + 'mutiere {platz, spur, slot, seed, staerke 0..1 (default 0.2), label?} (changes about staerke of the steps of a filled cell by one small step; one undo '
      + 'step; steps under a loop roll stay), '
    + 'life {platz, amount?, every?, seed?, off?} (LIFE, how much a machine pattern changes by itself: amount 0..100 percent, 0 = exactly as written; '
      + 'a new variation per pass or every 2, 4 or 8 passes; off = the list of tracks that keep still; the stored pattern is never changed. The '
      + 'variations follow the song position, so chains and restarts go on (patterns with 1:2 conditions or chance count from their start). Drums keep '
      + 'kick, the hits on the beat and the offbeat hat below 60 and vary velocity, ghosts, drops, shifts and rolls; bass and acid lines keep root and '
      + 'rhythm and vary accent and slide, further up octave and neighbouring notes; chords change the inversion only; sliced breaks swap slices of the '
      + 'same kind. 10..25 is subtle, 30..50 clearly alive, above 60 it rearranges. One undo step; it sounds from the next pass. '
      + 'With only platz: reads the setting and which steps of each variation differ), '
    + 'keep {platz, next?} (KEEP: writes what was just heard into its patterns, one undo step, and those patterns then play as written until life is '
      + 'set again; next: true writes it into the next free pattern and the playing one lives on; within the first beat of a pass it takes the pass '
      + 'before; answers {written, muster}), '
    + 'again {platz, an: 0|1} (AGAIN: while 1 every pass repeats the variation that is playing, 0 lets it move on; nothing is stored), '
    + 'midi_hinaus {platz, spur, slot} (writes the cell as a .mid file into the folder maschine-midi of the open project: accent = velocity 127, else 100, '
      + 'a slide note reaches the next start, loop rolls are not exported; answers {datei, noten}), '
    + 'midi_herein {platz, spur, slot, datei | daten_b64, name?, label?} (reads a .mid file, a file name from maschine-midi or the project folder, or '
      + 'an absolute path, into the slot: velocity 120 and up is an accent, a note that reaches over the next start is a slide, '
      + 'starts are quantised to the step rate of the cell; one undo step; name only with daten_b64; the answer counts the notes dropped in hinweise), '
    + 'text {platz, text} writes patterns as text (one write, one undo step, all or nothing; a wrong line is named, nothing is written) and answers '
      + '{ok, rev, patterns, tracks, notes, warnings} (voll: true adds the text read back), text {platz, muster 1..16} reads pattern r back as text. '
    + 'from_audio {deck | loop_track, cell | live_module, bars?, to?, platz?} (the drum pattern of what sounds there: the running loop of deck 1..4, else 8 bars '
      + 'from its playhead; a loop player cell; or the Drums stem of a live module. Kick, snare, clap, closed and open hat, ride with velocity and offset '
      + 'against the grid (swing stays), folded into bars 1, 2 (default) or 4. to: show (default, writes nothing) | machine (the first empty pattern of the drum '
      + 'box on platz, an empty place gets a free box of six drums-909 tracks in the order kick, snare, clap, hat, open hat, ride) | seq (a new pattern beat '
      + 'on the SEQ deck of platz, plus the bass line it hears as a muted pattern bass on synth-neuro; then the answer says notes.bass = how many notes, '
      + 'bass_state ok | none | unsure | full and, if some were left out, bass_unclear; unsure = no bass was written because its notes are not certain, '
        + 'full = no free synth track was left for it). '
      + 'The answer holds counts and the Strudel text of the drum pattern; nothing is started. A few seconds; a mix is separated first) '
    + 'notes_from_audio {deck | loop_track, cell | live_module, bars?, to?: show | seq, platz?} (the notes of the chords and melody there, from the stem '
      + 'other: the first bars (1, 2 default, 4) of what from_audio would read. to: show (default, the notes as step, len, midi, vel) | seq (a new muted pattern '
      + 'notes on the SEQ deck of platz, on fm-epiano). About one note in four is wrong or missing: tell the human to check by ear. key_warning = the notes '
      + 'agree badly with the known key of the track; nothing is corrected) '
    + 'grab {platz | loop_player: 1, bars? 1 (default)|2|4, slices? 16 (default)|8, box?} (the AUDIO of what plays there, not its drum pattern: takes the '
      + 'next bars of that place or the loop player (1 bar from the next bar line, 2 and 4 from the next block of that length), before the fader, as a new break '
      + 'track in a groove box and starts that one track in time; box, else the box in front, else the earlier Grab box, else a new box on a free place; muted '
      + 'when the channel of the box is open or the box already has a track that is on. The answer comes after the take and names box, track and whether it is muted) '
    + 'Production (S6): modul {slug, platz} (TO DECK: copies the machine of a workbench module onto an empty or track place of the live project; one undo '
      + 'step, the module is not changed; a copy, ids are renumbered), '
    + 'ins_studio {platz, name?} (TO STUDIO and SAVE BOX: writes a NEW workbench module with a copy of the machine of the place and the live tempo; the '
      + 'place keeps its machine and keeps playing; answers {slug, name}), '
    + 'boxen (lists the saved boxes: every workbench module that holds a machine, newest first, as '
      + '{slug, name, typ, einheiten, geaendert}; modul {slug, platz} loads one onto a place and carries the strips of every unit and of the master, '
      + 'the DELAY included), '
    + 'werkboxen (without typ: the factory boxes by genre, {boxes: [{id, name, genre, bpm, typ, tracks}]}, load one with modul {platz, werk}; typ frei or '
      + 'takt16 writes them as workbench modules) | werkboxen {typ: rawline} (one workbench module per factory preset, named like "RAWLINE acid mid", each with a rawline machine at '
      + 'place 1, the knob values of the preset and its patterns in the cells 1..n, so sound and patterns come together; idempotent: a box that is there '
      + 'under its slug '
      + 'is never written again, answers {angelegt: [{slug, name}], vorhanden: [{slug, name}]}; load one with modul), '
    + 'verlauf {platz} (the launch history of the place, newest run first: runs of {nr, start_beat, eintraege [{muster, ab_beat}], fill, stopp_beat?, offen}), '
    + 'arrangement {quelle: {art: "live", platz} | {art: "modul", slug}, kette | lauf | form, minutes?, ab_beat?, gruppe_id?, rev?} (machine to arrangement '
      + 'into the OPEN project, which must not be the live project: kein_produktionsprojekt; kette = a chain of up to 64 pattern numbers 1..16, each played '
        + 'for its master length, lauf = the nr of a run of verlauf, live source only; form = SKETCH, the box as the first version of a whole track: '
        + 'club | tech-house | schranz | dnb | dub, about minutes 4 | 6 (default) | 7, DJ intro and outro without bass, groove, build, drop, a break of 32 '
        + 'bars, second drop, fills at phrase ends, section markers and slow filter and reverb moves as automation; always a new group, on a song with clips '
        + 'it starts behind them; the report lists sections, moves and what each track was taken for; '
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
    + 'cue {platz, muster, spur?} puts ONE pattern on the headphones only (the whole row, or with spur that unit alone), rendered with the knob values as they sound now, '
      + 'looped from the next bar at the live tempo (never the master, the project stays as it is); cue {an: 0} ends it. The answer carries cue {name, phase, bpm, beats} and '
      + 'pegel {rms_db, peak_db}; muster_leer = nothing to hear, kein_kopfhoerer = no headphone output, nothing starts. Launching the pattern ends its cue. '
    + 'klang {platz, spur, exactly one of path (an audio file) | file ("<sample root>/<path>") | sha (catalogue sample) | loop (id) | module (+stem) | '
      + 'cut (sampler cut, +slice from 0) | pad {kit, note} | factory ("<kit>/<file>") | from (copy the sound of another track) | step -1|1 (previous or next '
      + 'sound of the same folder, kit role or cut) | start and/or end 0..1 (trim: cut again from the source)} puts that sample on one TAKT-16 track; notes, '
      + 'knobs and strip stay, one undo step, the track sounds it from its next hit and the other tracks play on; klang {platz, spur} alone reads '
      + '{takt, graph, sample: null | {name, source, frames, start, end, peaks, step: {index, count}}}. The sample plays at its own pitch on note 60. '
    + 'kit {platz, kit: "<factory kit>" | folder: "<drum folder>"} fills the 16 tracks by role (kick, kick 2, snare, clap, closed hat, open hat, ride, '
      + 'crash, low tom, high tom, percussion 1 and 2, rim, bass, stab, fx; a folder is read by file and folder names), one undo step, answers {sounds '
      + '(only the tracks of the machine that took one), changed, missing, failed, note (why nothing changed)}; kit {} lists the factory kits, the one a new TAKT-16 starts with and the factory breaks. Refused: kein_takt_klang (not a TAKT '
      + 'track), kein_klang, '
      + 'kit_unbekannt, kit_leer, schnitt_unbekannt. '
    + 'A write answers a receipt, not the project (arrangement voll: true does): ok, rev, gruppe_id, and, when a part was not done, abgelehnt with its '
      + 'sentence text, first. '
    + 'The run (one plan over all places, his page shows it): run reads {line, end, entries, parts, running: {part, time, times, bars_left, next}}. '
      + 'run_do {run: {do, ...}}: set {line: "A 2x, break 1x, B 3x" or "2x1 1x2 1x3", a last word stop|loop; a part named by a number is that pattern on every '
      + 'machine that has it; parts: {name: {bars?, machines: {"<place number>": pattern, 0 = stop}, streams: {"<stream>": pattern text}, moves: [{ziel, nach, '
      + 'ab?: bar, takte?}]} or null}, end: hold|stop|first}, go {from?: entry 0.., ab?: phrase, at_bar?}, next, again, out, jump {index}, keep {part?, append?} '
      + '(what plays now becomes a part). Every change lands on a bar line; a pattern started by hand on a box stays until the next part. Refused: run_line, '
      + 'run_parts, run_empty, run_part_missing, run_running, run_stopped, run_last, nur_andreas (out of the human run). '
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
        'midi_hinaus', 'midi_herein', 'cue', 'from_audio', 'notes_from_audio', 'grab', 'klang', 'kit', 'life', 'keep', 'again', 'spur', 'satz', 'run', 'run_do'] },
      run: { type: 'object', description: 'run_do: {do: set|go|next|again|out|jump|keep, line?, parts?, end?, from?, ab?, at_bar?, index?, part?, append?}', additionalProperties: true },
      loop_player: { type: 'integer', enum: [0, 1], description: 'grab: 1 = take from the loop player instead of the place platz' },
      box: { type: 'integer', minimum: 1, maximum: MACHINE_PLACES, description: 'grab: the box it goes to (omit to let the studio choose)' },
      deck: { type: 'integer', minimum: 1, maximum: 4, description: 'from_audio, notes_from_audio: the track deck to read' },
      loop_track: { type: 'integer', minimum: 1, maximum: 8, description: 'from_audio, notes_from_audio: the loop player track of the cell to read' },
      cell: { type: 'integer', minimum: 1, maximum: 8, description: 'from_audio, notes_from_audio: the loop player cell to read' },
      live_module: { type: 'integer', minimum: 1, maximum: MACHINE_PLACES, description: 'from_audio, notes_from_audio: the place of the live module whose Drums stem (notes_from_audio: Other stem) to read' },
      bars: { type: 'integer', enum: [1, 2, 4], description: 'from_audio, notes_from_audio: length of the pattern (default 2)' },
      to: { type: 'string', enum: ['show', 'machine', 'seq'], description: 'from_audio, notes_from_audio: where the pattern goes (default show; machine and seq need platz; notes_from_audio: show or seq)' },
      geraet: { type: 'string', description: 'spur neu, tauschen: "rb338" or "bk:<graph>" (or factory instead)' },
      slices: { type: 'integer', enum: [0, 4, 8, 16, 32, 64], description: 'klang: cut the sound into slices (0 = one hit); spur with factory: 16 or 32' },
      satz: { type: 'string', description: 'satz: the id of a starting set (omit to list them)' },
      werk: { type: 'string', description: 'modul: the id of a factory box, instead of slug (werkboxen without typ lists them)' },
      path: { type: 'string', description: 'klang: an audio file' },
      file: { type: 'string', description: 'klang: "<sample root>/<path>"' },
      sha: { type: 'string', description: 'klang: a sample of the catalogue' },
      loop: { type: 'string', description: 'klang: the id of a loop' },
      module: { type: 'string', description: 'klang: the slug of a workbench module (+stem)' },
      stem: { type: 'string', description: 'klang with module: the stem' },
      cut: { type: 'string', description: 'klang: the id of a sampler cut (+slice)' },
      slice: { type: 'integer', minimum: 0, description: 'klang with cut: the slice, from 0' },
      pad: { type: 'object', description: 'klang: a pad of a core kit, {kit, note}', additionalProperties: true },
      factory: { type: 'string', description: 'klang, spur: a factory sound, "<kit>/<file>", or a break "breaks/<slug>.flac" (kit {} lists them)' },
      from: { type: 'integer', minimum: 1, maximum: 16, description: 'klang: copy the sound of this track' },
      step: { type: 'integer', enum: [-1, 1], description: 'klang: the previous (-1) or next (1) sound of the same folder, kit role or cut' },
      start: { type: 'number', minimum: 0, maximum: 1, description: 'klang: the sample begins here (part of the source)' },
      end: { type: 'number', minimum: 0, maximum: 1, description: 'klang: the sample ends here (part of the source)' },
      kit: { type: 'string', description: 'kit: the slug of a factory kit (omit kit and folder to list them)' },
      folder: { type: 'string', description: 'kit: a folder of drum samples' },
      amount: { type: 'integer', minimum: 0, maximum: 100, description: 'life: how much the pattern changes by itself, percent; 0 = as written' },
      every: { type: 'integer', enum: [1, 2, 4, 8], description: 'life: a new variation every this many passes' },
      off: { type: 'array', items: { type: 'integer', minimum: 1, maximum: 16 }, description: 'life: the tracks that keep still ([] = every track lives)' },
      next: { type: 'boolean', description: 'keep: into the next free pattern instead of the playing one' },
      platz: { type: 'integer', minimum: 1, maximum: MACHINE_PLACES, description: 'the DJ place of the machine' },
      typ: { type: 'string', enum: ['rb338', 'takt16', 'lowline', 'rawline', 'frei'],
        description: 'neu: the machine type (frei = a free box, empty without spuren); werkboxen: rawline, frei or takt16 (omit to list the factory boxes)' },
      spuren: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 16,
        description: 'neu with typ frei: one entry per track, "rb338", "bk:<graph>" or "ext:<device>" (hardware); refused for the other types' },
      muster: { type: 'integer', minimum: 1, maximum: 16,
        description: 'start: the pattern (row) to launch; text without text: the pattern to read; muster: the source or the pattern to clear' },
      was: { type: 'string', enum: ['kopieren', 'leeren', 'neu', 'weg', 'tauschen'],
        description: 'muster: copy a pattern or clear it; spur: add, remove or swap a track of a free box' },
      nach: { type: 'integer', minimum: 1, maximum: 16, description: 'muster kopieren: the target pattern' },
      nach_spur: { type: 'integer', minimum: 1, maximum: 16, description: 'muster kopieren with spur: the target unit (default the same unit)' },
      raster: { type: 'string', enum: RASTER,
        description: 'start, stopp: grid for this launch only; raster: the new machine grid (ende = the end of the running pass)' },
      an: { type: 'integer', enum: [0, 1], description: 'fill: 1 plays the fill variant, 0 ends it; aufnahme: 1 arms the take, 0 ends it; cue: 0 ends the cue' },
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
      seed: { type: 'integer', minimum: 0, maximum: 4294967295, description: 'zufall, mutiere: the seed, the same seed gives the same cell; life: another seed, other variations' },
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
      lauf: { type: 'integer', minimum: 1, description: 'arrangement: the nr of a run of verlauf (live source only); give exactly one of kette, lauf, form' },
      form: { type: 'string', enum: ['club', 'tech-house', 'schranz', 'dnb', 'dub'], description: 'arrangement: SKETCH, lay the box out as a whole song of this form' },
      minutes: { type: 'integer', enum: [4, 6, 7], description: 'arrangement with form: about this long (default 6)' },
      ab_beat: { type: 'number', minimum: 0, description: 'arrangement: start beat of the first clip (default 0)' },
      gruppe_id: { type: 'string', description: 'arrangement: the group of an earlier result; clips go to its tracks matched by name' },
      rev: { type: 'number', minimum: -200,
        description: 'kanal: REV, the send of a unit into the machine hall in dB (-200..0; master: the level of the hall); -200 = off. arrangement: the project revision (whole number), default the current one' },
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
      rev_decay: { type: 'number', minimum: 0.2, maximum: 12, description: 'kanal, master only: the decay of the hall in seconds' },
      rev_lowcut: { type: 'number', minimum: 20, maximum: 1000, description: 'kanal, master only: the low cut of the hall in Hz' },
      rev_highcut: { type: 'number', minimum: 1000, maximum: 16000, description: 'kanal, master only: the high cut of the hall in Hz' },
      duck: { type: 'number', minimum: 0, maximum: 1, description: 'kanal, unit only: DUCK by the key track, 0 = off' },
      duck_from: { type: 'integer', minimum: 0, maximum: 16, description: 'kanal, master only: the track that is the DUCK key, 0 = the kick track' },
      duck_release: { type: 'number', minimum: 0, maximum: 600, description: 'kanal, master only: the DUCK release in ms (20..600), 0 = follows the tempo' },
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
        kanal: ['/maschine/kanal', ['platz', 'ziel', 'fader_db', 'pan', 'mute', 'dist', 'pcf', 'komp', 'delay', 'delay_fb', 'rev', 'rev_decay', 'rev_lowcut',
          'rev_highcut', 'duck', 'duck_from', 'duck_release']],
        zufall: ['/maschine/zufall', ['platz', 'spur', 'slot', 'seed', 'modus', 'label']],
        mutiere: ['/maschine/mutiere', ['platz', 'spur', 'slot', 'seed', 'staerke', 'label']],
        midi_hinaus: ['/maschine/midi_hinaus', ['platz', 'spur', 'slot']],
        midi_herein: ['/maschine/midi_herein', ['platz', 'spur', 'slot', 'datei', 'daten_b64', 'name', 'label']],
        life: ['/maschine/life', ['platz', 'amount', 'every', 'seed', 'off']],
        keep: ['/maschine/keep', ['platz', 'next']],
        again: ['/maschine/again', ['platz', 'an']],
      };
      if (p.aktion === 'life' && ['amount', 'every', 'seed', 'off'].every((k) => p[k] === undefined)) {
        return httpGrund('GET', `/maschine/life?platz=${encodeURIComponent(String(p.platz))}${p.muster !== undefined ? `&muster=${encodeURIComponent(String(p.muster))}` : ''}`);
      }
      if (p.aktion === 'stand') return httpGrund('GET', '/maschine/stand');
      if (p.aktion === 'run') return httpGrund('GET', '/run');
      if (p.aktion === 'run_do') {
        const { do: aktion, ...d } = (p.run ?? {}) as Json;
        return httpGrund('POST', '/run', { ...d, aktion });
      }
      if (p.aktion === 'cue') {
        return httpGrund('POST', '/cue', p.an === 0 ? { aus: true } : { maschine: { platz: p.platz, muster: p.muster, ...(p.spur !== undefined ? { spur: p.spur } : {}) } });
      }
      if (p.aktion === 'from_audio') {
        const d: Json = {};
        for (const k of ['deck', 'loop_track', 'cell', 'bars', 'to']) if (p[k] !== undefined) d[k] = p[k];
        if (p.live_module !== undefined) d.module = p.live_module;
        if (p.platz !== undefined && p.to !== undefined && p.to !== 'show') d.place = p.platz;
        const r = await httpGrund('POST', '/pattern/from_audio', d);
        if (r.code !== 200) return r;
        const { voices: _voices, ...kurz } = r.j as Json & { voices?: unknown };   // the Strudel text says the same, shorter
        return { code: 200, j: kurz };
      }
      if (p.aktion === 'notes_from_audio') {
        const d: Json = {};
        for (const k of ['deck', 'loop_track', 'cell', 'bars', 'to']) if (p[k] !== undefined) d[k] = p[k];
        if (p.live_module !== undefined) d.module = p.live_module;
        if (p.platz !== undefined && p.to !== undefined && p.to !== 'show') d.place = p.platz;
        const r = await httpGrund('POST', '/pattern/notes_from_audio', d);
        const j = r.j as Json & { notes?: unknown; written?: unknown };
        if (r.code !== 200 || !j.written) return r;
        const { notes: _notes, ...short } = j;                  // written: the pattern holds them
        return { code: 200, j: short };
      }
      if (p.aktion === 'grab') {
        const d: Json = { place: p.loop_player === 1 ? MACHINE_PLACES + 1 : p.platz };   // the loop player is the place after the machine places
        for (const k of ['bars', 'slices', 'box']) if (p[k] !== undefined) d[k] = p[k];
        return httpGrund('POST', '/grab', d);
      }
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
      if (p.aktion === 'spur') {
        if (p.was !== 'neu' && p.was !== 'weg' && p.was !== 'tauschen') return falsch('was: neu, weg or tauschen expected');
        const d: Json = { platz: p.platz, aktion: p.was };
        for (const k of ['spur', 'geraet', 'factory', 'slices']) if (p[k] !== undefined) d[k] = p[k];
        return httpGrund('POST', '/maschine/spur', d);
      }
      if (p.aktion === 'satz') {
        return p.satz === undefined ? httpGrund('GET', '/maschine/saetze') : httpGrund('POST', '/maschine/satz', { platz: p.platz, satz: p.satz });
      }
      if (p.aktion === 'modul') {
        if (p.werk !== undefined) return httpGrund('POST', '/maschine/modul', { werk: p.werk, platz: p.platz });
        if (typeof p.slug !== 'string' || p.slug === '') return falsch('slug: the slug of a workbench module (or werk: a factory box) expected');
        return httpGrund('POST', '/maschine/modul', { slug: p.slug, platz: p.platz });
      }
      if (p.aktion === 'boxen') return httpGrund('GET', '/maschine/boxen');
      if (p.aktion === 'werkboxen') return p.typ === undefined ? httpGrund('GET', '/maschine/werkboxen') : httpGrund('POST', '/maschine/werkboxen', { typ: p.typ });
      if (p.aktion === 'ins_studio') return httpGrund('POST', '/maschine/ins_studio', { platz: p.platz, ...(p.name !== undefined ? { name: p.name } : {}) });
      if (p.aktion === 'verlauf') {
        if (!Number.isInteger(p.platz) || (p.platz as number) < 1 || (p.platz as number) > MACHINE_PLACES) return falsch(`platz: integer ${MACHINE_RANGE} expected`);
        return httpGrund('GET', `/maschine/verlauf?platz=${encodeURIComponent(String(p.platz))}`);
      }
      if (p.aktion === 'arrangement') {
        if (typeof p.quelle !== 'object' || p.quelle === null) return falsch('quelle: {art: "live", platz} or {art: "modul", slug} expected');
        if ([p.kette, p.lauf, p.form].filter((x) => x !== undefined).length !== 1) return falsch('give exactly one of kette, lauf and form');
        if (p.kette !== undefined && !(Array.isArray(p.kette) && p.kette.length >= 1 && p.kette.length <= 64 && p.kette.every((x) => Number.isInteger(x)
          && x >= 1 && x <= 16))) return falsch('kette: 1..64 pattern numbers (integers 1..16) expected');
        if (p.lauf !== undefined && !(Number.isInteger(p.lauf) && (p.lauf as number) >= 1)) return falsch('lauf: the nr of a run of verlauf expected');
        const d: Json = { quelle: p.quelle };
        for (const k of ['kette', 'lauf', 'form', 'minutes', 'ab_beat', 'gruppe_id']) if (p[k] !== undefined) d[k] = p[k];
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
      return httpGrund('POST', weg[0], d);
    } },
];

// Every answer of the tool goes through the receipt; `arrangement` with voll: true is the one call that asks for the whole project.
for (const w of WERKZEUGE_MASCHINE) {
  const ruf = w.lauf;
  w.lauf = async (p) => (p.voll === true ? ruf(p) : quittung(p, await ruf(p)));
}
