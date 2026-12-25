// Moved unchanged out of hand.ts: the live tools (lage to klang) of the tool table.
import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RASTER_GRENZE_TEXT } from './mischung_grid.ts';
import { WERKZEUGE_DECK, fxLauf } from './hand_deck.ts';
import { mittle, zielAufTerz, gegenZiel, chroma, tonartPasst, parseTonart, urteil, KLASSEN, SCHARF_DB, praesenzZiel, urteilStrom, tonklang, tiefVergleich, stromKanaele, type TaktEin } from './mischung.ts';
import { terzVon, TERZ_HZ } from '../ui/project/sound_contract.ts';
import { ALLE_STROEME } from '../contract/streams.ts';   // container core U7: the stream list is the shared table, not a copy here
import { RING_KANAELE, maskiererVon, nichtsGehoert, notenUndRollen, ohrTakteOhneLuecken, ringFehler } from './hand_signal.ts';   // W28 S3: stream 10 may have no ring slot: the answer says why
import { PLAYER_TRACKS, TRACKS, PLAYER_SENTENCE, TRACK_SCHEMA, oldLoopArgs } from './hand_loop_player.ts';
import { loopOrdnerVorgabe } from '../ui/paths.ts';   // strand 11 task 7.10: the loop folder the stimme CLI writes into
import { stimmeSchneidenUndLaden } from './hand_voice.ts';
import { announceClip } from './hand_voice_box.ts';
import { bricheAlleRampen } from './hand_machine.ts';
import { RASTER_ZAHLEN, MAX_SCHEIBEN } from '../ui/sampler/schnitt.ts';
import { CHAIN_FURTHER_SLOTS, CHAIN_HINT, CHAIN_PLACES_TEXT, CHAIN_SCHEMA, CHAIN_TEXT, graphLauf, graphPlaetzeLauf } from './hand_graph_chain.ts';
import { tapAntwort, TAP_DESCRIPTION } from './hand_tap.ts';
import { cueSeq, CUE_LOOP_TEXT, CUE_SEQ_TEXT } from './hand_cue.ts';

import {
  type Json, INSTANZ, stroemeListe, lageForm, http, httpGrund, zahl, deck12, deck, ab, raster, WARTE_FRIST_MAX_MS, proTaktVon, MISCHUNG_ZIELE,
  type Werkzeug, fehlerAntwort, mitRev, PLACE_STRIPS, PLACE_LETTERS, PLACE_NUMBERS, GRAPH_STREAMS, STREAMS, PLACES, ARR_TRACKS, stripsOfKind, lettersOfKind, orList, pathGroups, span, STRIPS_LIST, STRIPS_ALT, LETTERS_TO, LETTERS_DOTS, PLAYER_NUMBERS, PLACES_WORD, FREE_LETTERS_TO, FREE_NUMBERS_TO, PLACE_NUMBERS_DOTS, FREE_PLACE_NUMBERS, BUS_SPAN, placeSlot, MIX_INDEX_TEXT, PLAYER_PLACE_NUMBERS, PLAYER_LETTERS_OR, PLAYER_NUMBERS_OR, FREE_STRIPS_LIST, noPlayerRefusal,
} from './hand_core.ts';
import { graphenForm, knoepfeForm } from './hand_graphs_knoepfe.ts';
import { reglerGriffe, spurenBeenden, stilleAntwort, warteBis, WARTE_TAKTE_MAX } from './hand_live_c.ts';
import { pegelAntwort, reglerEinzeln, strudelSchreiben } from './hand_klingt.ts';
import { reglerSnap, SNAP_SCHEMA, SNAP_TEXT } from './hand_snap.ts';
import { mitGewissensruf } from './hand_gewissen.ts';
import { tempoLauf, TEMPO_AUSSEN_TEXT, LAGE_LINK_TEXT } from './hand_tempo_aussen.ts';
import { langText } from './commands_help.ts';
import { isObjJ, tonartVonClip } from './hand_key.ts';
export { tonartText } from './hand_key.ts';

// mischung je_takt: the samples of the observation grouped into bars (k * 0.5 s of real time, `proTaktProbe` = bars per sample), one verdict line each
function jeTakt(proben: { k: number; db: number[]; tp: number | null }[], proTaktProbe: number, zielDb: number[] | undefined, ziel: string | undefined): Json {
  const gruppen = new Map<number, typeof proben>();
  for (const x of proben) { const nr = Math.floor(x.k * proTaktProbe + 1e-9); (gruppen.get(nr) ?? gruppen.set(nr, []).get(nr)!).push(x); }
  return [...gruppen.entries()].sort((a, b) => a[0] - b[0]).map(([nr, g], i) => {
    const gz = zielDb ? gegenZiel(terzVon(mittle(g.map((x) => x.db))), zielDb) : undefined;
    const tps = g.map((x) => x.tp).filter((x): x is number => x !== null);
    const praes = gz?.regionen.praesenz;
    return { nr: i + 1, proben: g.length, scharf: typeof praes === 'number' && praes >= SCHARF_DB,
      urteil: urteil({ peak_db: tps.length > 0 ? Math.max(...tps) : null, regionen: gz?.regionen ?? {}, ziel }) };
  }) as unknown as Json;
}

const STROM_GRENZEN = [
  'presence is one wide band (2-6 kHz) of a six band envelope, the targets are hand-set and rough: read a sharp flag as a suspicion to check by ear',
  'the target is a whole-mix curve: a stream whose pattern holds no pitch (drums, one-shots) is named percussion and not judged for sharpness or density, the master, decks and pads are judged against it as a sum; a tonal stream is judged on its own, so a sharp flag on a lead is a hint, not a fault',
  RASTER_GRENZE_TEXT,
  'key clash is read from the written notes of the pattern (its evaluation over 8 bars, the pattern text where the evaluation is not available; octave and timing ignored), not from the audio; semitone pairs count only when a note lies outside the key (or outside the one diatonic scale that holds the notes of all streams, when no key is known); nothing here has been heard',
];
async function mischungStrom(p: Json): Promise<{ code: number; j: Json }> {
  const st = stromKanaele(p.strom, RING_KANAELE);
  if ('fehler' in st) return { code: 400, j: { fehler: 'strom_ungueltig', text: st.fehler } };
  const namen = st.namen;
  if (p.vergleich !== undefined && p.vergleich !== true && p.vergleich !== false) return { code: 400, j: { fehler: 'vergleich_ungueltig', text: 'vergleich must be true or false' } };
  if (p.vergleich === true && namen.length !== 2) return { code: 400, j: { fehler: 'vergleich_ungueltig', text: 'vergleich needs exactly two channels in strom' } };
  const takte = p.takte === undefined ? 4 : Number(p.takte);
  if (!Number.isInteger(takte) || takte < 1 || takte > 8) return { code: 400, j: { fehler: 'takte_ungueltig', text: 'with strom, takte must be an integer 1..8' } };
  const ziel = p.ziel === undefined ? 'techno' : String(p.ziel);
  if (!(ziel in MISCHUNG_ZIELE.ziele)) return { code: 400, j: { fehler: 'ziel_unbekannt', text: `ziel must be one of ${Object.keys(MISCHUNG_ZIELE.ziele).join(', ')}` } };
  const tonartArg = p.tonart === undefined ? undefined : String(p.tonart);
  if (tonartArg !== undefined && parseTonart(tonartArg) === null) return { code: 400, j: { fehler: 'tonart_ungueltig', text: 'tonart: Am, F#, C# minor or Camelot 8A' } };
  const l = await http('GET', '/lage');
  if (l.code !== 200) return l;
  const { rr, ohne } = await ohrTakteOhneLuecken(namen as string[], takte);   // a channel without a ring slot is named under its own reason, the others are judged
  if (rr.code !== 200) return rr;
  const antwort = rr.j as { bpm?: number; pro_takt?: number; takte_geliefert?: number; kanaele?: Record<string, TaktEin[]> };
  const zielDb = praesenzZiel(MISCHUNG_ZIELE.anker_hz, MISCHUNG_ZIELE.ziele[ziel]);
  // planned notes and role of each stream among the channels (erz/4 is the production sum): from the evaluation of the pattern where it is available (W28 S5)
  const { noten, rollen, fakten } = await notenUndRollen(namen as string[]);
  const stroeme: Record<string, unknown> = {};
  for (const n of namen as string[]) stroeme[n] = ohne[n] !== undefined ? { ungeprueft: true, grund: ohne[n] } : urteilStrom(antwort.kanaele?.[n] ?? [], zielDb, rollen[n], { pro_takt: antwort.pro_takt ?? 4, takt_ms: Number(antwort.bpm) > 0 ? (antwort.pro_takt ?? 4) * 60000 / Number(antwort.bpm) : null });

  const masker = maskiererVon((namen as string[]).filter((n) => ohne[n] === undefined).map((n) => ({ name: n, rolle: rollen[n], fakten: fakten[n] ?? null, takte: antwort.kanaele?.[n] ?? [] })));
  // the key: argument, else the harmony lane, else a playing deck
  const lj = l.j as { harmonie?: { tonart?: unknown }; decks?: Array<{ status?: number; camelot?: string | null }> };
  let tonartText: string | null = null, quelle = '';
  if (tonartArg !== undefined) { tonartText = tonartArg; quelle = 'argument'; }
  else if (typeof lj.harmonie?.tonart === 'string' && parseTonart(lj.harmonie.tonart) !== null) { tonartText = lj.harmonie.tonart; quelle = 'harmony lane'; }
  else {
    const d = (lj.decks ?? []).find((x) => Number(x?.status) >= 2 && typeof x.camelot === 'string' && parseTonart(x.camelot) !== null);
    if (d) { tonartText = d.camelot as string; quelle = `deck ${String(d.camelot)}`; }
  }
  const k = tonartText !== null ? parseTonart(tonartText) : null;

  return { code: 200, j: {
    ziel, ziel_grob: MISCHUNG_ZIELE.grob, bpm: antwort.bpm ?? null, pro_takt: antwort.pro_takt ?? 4, takte_geliefert: antwort.takte_geliefert ?? 0, stroeme,
    ...(p.vergleich === true ? { vergleich: Object.keys(ohne).length > 0 ? { ungeprueft: true, grund: Object.values(ohne).join(' ') } : tiefVergleich({ name: namen[0] as string, takte: antwort.kanaele?.[namen[0] as string] ?? [] }, { name: namen[1] as string, takte: antwort.kanaele?.[namen[1] as string] ?? [] }) } : {}),
    ...(k ? { tonart: { name: KLASSEN[k.tonika] + (k.moll ? 'm' : ''), quelle } } : {}),
    ...(noten.length > 0 ? { tonklang: tonklang(noten, tonartText) } : {}),
    ...(masker.length > 0 ? { maskierer: masker } : {}),
    grenzen: STROM_GRENZEN,
  } as unknown as Json };
}

const TABELLE_LIVE: Werkzeug[] = [
  { name: 'lage', description: langText('lage',
      'At the start of a session read ueberblick first (what the studio holds); this is the live state to read again and again. Current state: master clock (beat, bar, bpm, uhr.naechster_takt and uhr.naechste_phrase_takt), Stop-Cypher flag, decks ' + span(PLAYER_NUMBERS, '-') + ', the ' + PLACES_WORD + ' places and the ' + PLACES_WORD + ' containers, mixer values, the streams.',
      'At the start of a session read ueberblick first (what the studio holds); this is the live state to read again and again. Current state: master clock (beat, bar, bpm; uhr.naechster_takt and uhr.naechste_phrase_takt: the absolute bars a spur with ab takt / phrase would anchor at now), Stop-Cypher flag, decks 1-4 (track, bar in track, loop, open/closed; a deck on a SEQ place carries no track and reads status 0), the ' + PLACES_WORD + ' places (plaetze: the type of each place, leer, track, strudel, seq, loops or stems, with its group) and the ' + PLACES_WORD + ' containers (container: what each of the strips ' + LETTERS_DOTS + ' plays), mixer values (fader, trim, trim_auto, eq, kill, filter of the ' + PLACES_WORD + ' container strips ' + STRIPS_LIST + ' and of the stream aliases erz/1-3, 5-7 always, a closed fader reads -200, an absent fader means the kern has not said it yet and is never 0 dB; sends 1, 2, 3 and 4 of those same channels, decks included (earlier only send 2 showed, not 1, 3, 4), duck, reverb return, glue once off their defaults, a send that is absent is off; after a kern restart all values are empty until the new kern reports them), the loop player, FX (fx_zuweisung: per unit 1, 2, 3 the channels assigned to it), my last acknowledgements, and the studio: AUTO/pattern per instance, loaded Surge sound (after a set it reads "edited": the name then says nothing about the content), and ins_gr (only while a project insert stage computes: {"ins/komp/<n>": gain reduction in dB, "ins/saett/<n>": how far the clipper goes over its ceiling in dB (0 = never over), "ins/eq/<n>": the deepest dynamic change of the EQ stage in dB (positive = cut, negative = boost; only a stage with a dynamic band on reports), "ins/mb/<n>": the deepest band of a multiband stage in dB, "ins/mb/<n>/b1" .. "ins/mb/<n>/b3": the signed reading of each band (positive = gain reduction, negative = upward lift), "ins/trans/<n>": the largest level change of the transient shaper in the last block in dB (the size only, always 0 or more, a lift counts like a cut; an imager reports nothing), n = the slot of the stage as in proj_lage inserts; a stage that is bypassed or removed is absent after 0.5 s), hall_pool ({an, faeden, spaet, zurueck}: Hall pool of the kern for the return Halls, absent from an old kern; an false = no pool, no free cores or the pool switched itself off after repeated late blocks, the Halls then run in the callback and the sound stays the same), spur_pool ({an, modus, blocks_parallel, einheiten_worker, einheiten_caller, seriell, haengt, spaet, zurueck, bk_schlafend, bk_geschlafen_bloecke}: the pool of the kern for the track phases of the arrangement, absent only from an old kern (a kern without a pool sends zeros: an false, modus aus); modus is aus, an or auto as in force, an false = the phases run serial in the callback (also while the workers have no real-time priority), the sound stays the same; einheiten_worker counts units done on the workers, einheiten_caller the units the callback computed itself in phases that went to the pool (jobs it took back are in zurueck), haengt and spaet are late or stuck workers, bk_schlafend counts the instrument tracks asleep now (an idle graph that is not computed until its next note) and bk_geschlafen_bloecke the track blocks skipped that way), and the digital output (ausgang.zustand: gut = on, aus = OFF and silent, kampf = keeps dropping, wache_stumm = watch not running, unbewacht = silent sink; faelle = dropouts this session). Call this before every move. Arguments: felder (top-level keys to keep, uhr always stays) and kurz (true: only what changed since the last lage or warte answer this hand gave: {uhr, ki, geaendert: {dotted path: value}, entfernt, spuren: channels touched, quittungen_neu}; the first kurz call returns everything). harmonie: the live harmony lane {tonart, folge, takte_je_akkord, ab_takt, jetzt: {takt, akkord}, naechster_wechsel_takt}. abschnitt {name, takt, von_takten, bis_wechsel_takte, danach}: the section of the track the deck is in (name, bar in the track, bars since it began, bars until the next change, what follows), absent before the first and after the last section. Sections are a reading of loudness and bass share by bar against the track\'s own full level, not a listening model (names: intro, break, drop, outro, and voll for the full stretches between); a correction by hand in the content store wins.' + LAGE_LINK_TEXT),
    inputSchema: { type: 'object', properties: { kurz: { type: 'boolean' }, felder: { type: 'array', items: { type: 'string' } } } }, lauf: async (p) => lageForm(await http('GET', '/lage'), p) },
  { name: 'bestand', description: 'Tracks that can be loaded (rendered at 128 BPM): material_id, title, key (camelot), tonart_quelle (where the key comes from: {grad, erzeuger} of the content store, or {alt: bestand | katalog}), original BPM, length. Optional text filter on title or key.',
    inputSchema: { type: 'object', properties: { suche: { type: 'string' }, max: { type: 'integer', minimum: 1, maximum: 50 } } },
    lauf: async (p) => {
      const r = await http('GET', '/bestand');
      const s = String(p.suche ?? '').toLowerCase(), max = Number(p.max ?? 20);
      const liste = (r.j as unknown as Json[]).filter((e) => !s || `${e.titel} ${e.camelot}`.toLowerCase().includes(s)).slice(0, max)
        .map((e) => ({ material_id: e.material_id, titel: e.titel, camelot: e.camelot, tonart_quelle: e.tonart_quelle ?? null, quelle_bpm: e.quelle_bpm, dauer_s: e.dauer_s }));
      return { code: r.code, j: { eintraege: liste } as unknown as Json };
    } },
  { name: 'laden', description: 'Load a track onto a deck. The deck must not be playing with its fader open. Fader is closed after loading.',
    inputSchema: { type: 'object', required: ['deck', 'material_id'], properties: { deck, material_id: { type: 'string' } } },
    lauf: (p) => http('POST', '/laden', p) },
  { name: 'deck_start', description: 'Start a deck in sync with the master, on the next bar by default (with another deck playing, on the next bar in phase with it: the downbeats meet), from the downbeat of the track (or quell_beat). Works on a closed deck (fader down, how I pre-listen) and on an open one.',
    inputSchema: { type: 'object', required: ['deck'], properties: { deck, ab, quell_beat: zahl('source beat to start from (default: first downbeat)') } },
    lauf: (p) => http('POST', '/deck/start', p) },
  { name: 'deck_stopp', description: 'Stop a deck (default: now).', inputSchema: { type: 'object', required: ['deck'], properties: { deck, ab } },
    lauf: (p) => http('POST', '/deck/stopp', p) },
  { name: 'sprung', description: 'Jump inside a track: to a source beat (ziel) or by delta beats. Snapped to the raster, phase kept. Works on an open deck too.',
    inputSchema: { type: 'object', required: ['deck'], properties: { deck, ziel: zahl('target source beat'), delta: zahl('beats to jump, negative = back'), raster } },
    lauf: (p) => http('POST', '/deck/sprung', { raster: 4, ...p }) },
  { name: 'loop_nach_box', description: `Load the running loop of a DJ deck into a cell of the loop player: POST /loopdeck/laden with the source {von_deck: deck}, into the first empty cell of the player, or of the track given. ${PLAYER_SENTENCE} `
    + 'Use loopdeck laden for a chosen cell. Refused: ki_gestoppt, deck_voll (no empty cell), quelle_unbekannt (the deck has no active loop), zu_lang, audio_budget, kein_loopdeck.',
    inputSchema: { type: 'object', required: ['deck'], properties: { deck, track: TRACK_SCHEMA } },
    lauf: async (p) => oldLoopArgs(p, ['box', 'spur']) ?? httpGrund('POST', '/loopdeck/laden', { ...(p.track !== undefined ? { track: p.track } : {}), quelle: { von_deck: p.deck } }) },
  // plan live-module task 4: the live modules (the live container is the project that runs during a set; a module = one exported deck loop with its stems)
  { name: 'live_oeffnen', description: 'Open the live container, the persistent project that holds the live modules (a module sits in one place of the DJ places), creating it on first use. '
    + 'If it is already open this changes nothing. Closes the project that was open like proj_oeffnen. I cannot confirm a switch away from a RUNNING live '
    + 'container while a deck plays: that is refused with live_laeuft, the human confirms on the page. Answers slug and slots (the group id per slot, null = empty). '
    + 'A module group of an older live project that still sits at -200 dB is raised to 0 dB on the open when the channel of its container is closed; with the channel open it stays and the answer names the slot under fader.gemeldet. '
    + 'Needed once before modul_export.',
    inputSchema: { type: 'object', properties: {} },
    lauf: () => http('POST', '/live/oeffnen', {}) },
  { name: 'modul_export', description: 'Export the running loop of a deck (1, 2, 3 or 4; normally deck 3 on headphones) as a module of the live container: the loop is cut '
    + 'sample-exact from the deck rendering and sounds at once through the module Loop track, the stem separation (drums, bass, other, vocals, guitar and piano when '
    + 'present) runs in the background on the GPU (without a GPU on the CPU: slow, four stems) and replaces the loop when it is done (follow it with modul_stand). The module plays on a DJ channel: place ' + PLAYER_PLACE_NUMBERS.map((n, i) => PLACE_LETTERS[n - 1] + (i === 0 ? ' (also ' : ' (') + n + ') on ' + PLACE_STRIPS[n - 1]).join(', ') + ', through the strip of that container (trim, EQ, kill, filter, fader, PFL). '
    + 'The module group fader stays at 0 dB; the channel fader is the only gain. The trim of the place goes to 0 dB with the module (`hinweis` in the answer says so); set it afterwards if the module needs it. The channel is closed at the export (open it with regler on that strip, it is free for me), the original of each stem is the track below its stem group. '
    + 'slot ' + PLAYER_LETTERS_OR + ' (or ' + PLAYER_NUMBERS_OR + '): a module is stems and needs a player, other places answer platz_kein_player. Without slot the '
    + 'server takes the first free place whose channel is closed (order C, D, A, B). Refused with kanal_offen (the channel of that slot is open: trim plus fader above -26 dB or a planned or running ramp; PFL does not matter; without slot: every free slot is open), slot_belegt (that slot holds a module: modul_leeren first), kein_loop (no loop on the deck), kein_bibliothekstrack '
    + '(the deck does not play a library track), kein_liveprojekt (live_oeffnen first), ki_gestoppt (Stop Cypher). A busy GPU does not refuse the export: the module stays '
    + 'loop-only and modul_stand names gpu_belegt, modul_stems tries again. Answers slot, gruppe_id, laenge_beats, rev, stand.',
    inputSchema: { type: 'object', required: ['deck'], properties: { deck, slot: placeSlot() } },
    lauf: async (p) => noPlayerRefusal(p.slot) ?? http('POST', '/modul/export', p) },
  { name: 'modul_leeren', description: 'Clear a live slot: the module fades out over takte bars (0 = at once; 0, 1, 2, 4, 8 or 16) and is then removed, the slot is free again. '
    + 'Every module is saved to the module library at export and again when cleared. Refused with slot_leer (nothing in that slot) and rampe_laeuft (a fade of that slot is running).',
    inputSchema: { type: 'object', required: ['slot', 'takte'], properties: { slot: placeSlot(), takte: { type: 'integer', enum: [0, 1, 2, 4, 8, 16], description: 'bars to fade out over, 0 = at once' } } },
    lauf: (p) => http('POST', '/modul/leeren', p) },
  { name: 'modul_stems', description: 'Separate the stems of a module again when it has none: after a failed separation (gpu_belegt, stems_fehler), a busy GPU or a server restart. '
    + 'Starts the run in the background and answers at once with the slot state; follow it with modul_stand. Refused with slot_leer, modul_hat_stems (already separated), '
    + 'stems_laeuft (a run of that slot is going), kein_liveprojekt, ki_gestoppt.',
    inputSchema: { type: 'object', required: ['slot'], properties: { slot: placeSlot() } },
    lauf: (p) => http('POST', '/modul/stems', p) },
  { name: 'modul_stand', description: 'State of every live place: per slot null (empty) or {gruppe_id, name, titel, stems: {stems: wartet | laeuft | fertig | fehler, grund?, text?, auftrag_id?}}. '
    + 'wartet = decoding the loop, laeuft = separating (the percent is in proj_lage stems), fertig = the stem groups are in the module, fehler = loop-only module with the reason in grund and text.',
    inputSchema: { type: 'object', properties: {} },
    lauf: () => http('GET', '/modul/stand') },
  { name: 'modul_tonart',
    description: 'Adapt the module of the live place to the key of the deck on the master (the playing deck with the loudest channel): the whole module moves by the '
      + 'shortest semitone distance (-6..+6, major and minor relative keys counted as equal, Am to Cm is +3); MIDI notes by pitch, stem clips by warp transpose_st '
      + '(drums in repitch mode stay); the MIDI of drum tracks (drum-map graph or kit) stays, there the note picks the drum. One undo step. The shift is stored on the module, so calling it again changes nothing. GET /modul/stand shows tonart_abstand per slot. '
      + 'Answers {slot, deck, deck_tonart, abstand, bewegt, transponiert, rev}. Reasons: kein_liveprojekt, slot_leer, kein_deck (no deck plays), tonart_unbekannt (module or deck key '
      + 'unknown), ki_gestoppt.',
    inputSchema: { type: 'object', required: ['slot'], properties: { slot: placeSlot() } },
    lauf: (p) => http('POST', '/modul/tonart', { slot: p.slot }) },
  // SEQ deck v2 task 3 (spec 2026-11-14-seq-deck-design, sections 5 and 7): one tool for the sequencer decks of the DJ places; patterns are written and read as text
  { name: 'seq', description: langText('seq',
      'The SEQ decks of the DJ places (platz ' + FREE_NUMBERS_TO + ', ' + FREE_LETTERS_TO + '): a deck holds patterns, a pattern is an instrument track with one MIDI clip and free lanes (notes, values per step, curves on a knob); the lanes are a view on ordinary project clips, so what is written here is the clip in PRODUCTION. aktion: stand | anlegen | leeren | folge | modul | szene_speichern | szene_starten | szene_loeschen | szenen | cue.',
      'The SEQ decks of the DJ places (platz ' + FREE_NUMBERS_TO + ', ' + FREE_LETTERS_TO + '): a deck holds patterns, a pattern is an instrument track with one MIDI clip and free lanes (notes, values per step, curves on a knob); the lanes are a view on ordinary project clips, so what is written here is the clip in PRODUCTION. '
    + 'Actions: stand (every place: null = no deck, else {gruppe_id, folgen: [{spur_id, clip_id, name, geraet, stumm, editierbar, laenge_beats, zeilen, text}]}; text is the pattern in the notation below; a pattern that is not editable (laid out in PRODUCTION) has editierbar false and no text), anlegen {platz} (builds an empty deck), '
    + 'folge {platz, text} (writes one or several patterns from the notation) or folge {platz, name} (reads one pattern of the deck as text, ignoring case), leeren {platz} (removes the deck and its patterns), modul {platz, slug, abschnitt?} (loads a Workbench module, the slugs of proj_liste entries with werkbank true, into the deck; with abschnitt (a section id from tracker song) any project, e.g. a tracker project, hands that one section to the deck (TO DJ): at most 64 beats, refused as abschnitt_zu_lang, abschnitt_unbekannt, abschnitt_leer or zu_viele_bk (Baukasten tracks of the live project plus the section, over 32), effect commands and sample slots come along, the tracker project is not changed. Per module: one pattern per instrument track with the same instrument, notes and knob values; a place without a deck gets one, a deck that is there gets the patterns added muted and named "<name> 2", "<name> 3" and so on; an answer {ok, bericht, rev, projekt, gruppe_id} where bericht lists the patterns and what was left out: sends, inserts, master inserts, returns, groups, chain automation, the key, audio and host instrument tracks, and notes beyond beat 64; it is one undo step and all or nothing, with kein_werkbank, modul_ohne_instrument, unbekannt, the track limits as projekt_ungueltig and the gates of anlegen for a new deck). Every write answers {rev, projekt, kern, gruppe_id}, or ohne_aenderung true when the text said what the project already holds. '
    + 'One text is ONE write and one undo step: all patterns of it, or none. A pattern I make by text starts muted (stumm), the human brings it in. The deck is heard on the strip of its place (' + FREE_STRIPS_LIST + '): while the place holds a SEQ deck and no loaded track I can open that fader and trim with regler without a hearing pass, with or without a loaded track. '
    + 'NOTATION. A head line, then one line per lane: "folge <name> <instrument> <length>"; a name with spaces is in double quotes. Instruments: bk:<graph> (a Baukasten instrument), kit:<kit>, rb338, ext:<device> (a hardware instrument of the human by the name it was set up with, quoted as a whole when it has spaces; its notes leave on MIDI, k1 to k8 are its controller knobs, its sound comes back on its input). Length: 2bar, 3/4bar or 6b (beats), at most 64 beats, a multiple of 0.125 beat. For a pattern that exists, instrument and length may be left out: another length acts like the length control of the page (notes behind the new end go), another instrument is refused (argument_ungueltig, naming the playing one). A new pattern needs the instrument. The name is unique in the deck, ignoring case. '
    + 'Note lanes: "noten <lane id> [<note>] <grid> <cells>". Grids 1/4, 1/8, 1/16, 1/32. With a note (a number, a note name or a kit sound name) it is a trigger lane: one character per cell, . rest, x hit (velocity 100), X accent (127), o ghost (60); written back velocity falls into the bands up to 79, 80 to 110 and from 111. Without a note it is the pitched lane (one per pattern): tokens, . rest, a note name, ~ lengthens the note before it by one cell, c1+g1 a chord. Note names are those of the piano roll, 60 = c3, c-2 = 0, sharps d#1 (flats eb1 are read too). Spaces and | between cells are ignored (| marks bars). '
    + 'Value lanes: "werte <target> <grid> <cells> [je <length>]": a number per cell or . (no value). Targets: vel (velocity 1..127 of the notes of a note lane, the cell needs a note) and len (length in cells), with @<lane id> when the pattern has several note lanes (vel@kick); k<n> (knob n of a Baukasten instrument), a knob name without spaces (Cutoff), a knob name in double quotes ("Env amount"), a role name of the graph (the names strudel uses: cutoff, resonance/reso, lpenv, drive, wt/pos, attack, decay, release, level, tune, detune, room, delay, wobble; the knob of the graph with that label; room and delay are the hall-mix and delay-mix knobs here and in a live stream, but in a jam or PRODUCTION clip they go to a send of the track (kein_send when it has none); werte cutoff and werte resonance are knob positions 0..1 like every knob lane, not Hz or 0..40; a role on several knobs takes the lowest number and the answer lists the others in hinweise; a role the graph lacks is refused with the roles it has and the closest name, then use k<n>; on a Surge pattern (an existing Surge track of the deck) the same role names are lanes on the CC rows of the Surge table (cc<c> or the a_* name also work): the value is absolute 0..1, sent as a 7-bit CC one quantum before each note, sticky, last writer wins, nothing is restored when the pattern stops; a role without a CC row is refused with the roles the table has. A new Surge pattern cannot be created by text yet, an existing one can be edited), for the RB-338 cutoff, resonanz, lautstaerke, env_mod (also its names); transpose, fader (track level dB), pan. Knob values are absolute 0..1. Where a werte vel line exists, it sets the velocities and x X o only say that a note is there; a len line wins over ~. A knob lane is an envelope: a cell without a number has no point and holds the value before it; the first cell always carries a value (it is written back with the value of the last cell; an envelope without a point at the start reads the value over the seam there, the last point, and writing that back changes nothing). k<n> with n 1 to 64 is a target of every Baukasten instrument; a knob the graph does not have reads back with the comment "; no such knob". je gives the envelope a length of its own (then the cell count follows it). '
    + 'Curve lanes: "kurve <target> <shape> <from> <to> [stufen <n>] [saat <n>] [je <length>]" with the shapes sinus, dreieck, saege, saege_ab, rechteck, rampe, zufall (stufen 1 to 64, default 8; the period is the length of the lane: the pattern, or je), or "kurve <target> punkte <beat>:<value> ..." (a point may end in @s or @sprung for the curve form; the beat is in the lane). '
    + 'A ";" starts a comment to the end of the line; read back, knobs are written as k<n> (the RB-338 by name) with the knob name as comment, a kit sound as comment after the note of its lane. '
    + 'A lane line is the whole lane: a cell with . has no note and no point afterwards. A lane the text does not name stays as it is. Reading back the text of a pattern and writing it changes nothing: a token that says the same as the data (same velocity band, same notes, same tie count, same value to two decimals) leaves that note or point as the human set it; a werte vel or len cell reads the value of the lowest note of the cell (a chord of velocities 90 and 40 reads as 90 and stays as it is), a really different value is set on every note of the cell. A lane id, a note or a target twice in one pattern is refused with both line numbers. A pattern shows all its lanes, also more than 32 derived ones; at most 32 lanes are stored (zu_gross when a write would store more). Cells count from 0 in the messages. '
    + 'Example: "folge bass  bk:bassmusik  2bar" then "noten bass  1/16  c1 ~ . c1 . . d#1 ~ . . c1 . g0 ~ ~ . | c1 ~ . c2 . . d#1 ~ . . f1 . g1 ~ . a#0", "werte vel  1/16  120 . . 64 . . 100 . . . 70 . 115 . . . | 120 . . 90 . . 100 . . . 76 . 108 . . 64", "werte k3  1/16  .25 . . .30 . . .55 . . . .35 . .80 . . . | .25 . . .90 . . .50 . . . .62 . .75 . . .40", "kurve k4  sinus .08 .92  je 3/4bar"; a drum pattern: "folge drums  kit:909  1bar", "noten kick 36  1/16  x...x...x.o.x...", "noten hat 42  1/32  x...o...x...o...x...o...x.o.oxxX". '
    + 'A line that does not fit (cell count, unknown knob, a knob name with spaces outside quotes, a value out of range, a note a trigger lane owns) refuses the whole text with argument_ungueltig and the line, lane and cell in the text; nothing is written. A knob lane on an instrument without that knob: huellkurve_ziel. '
    + 'Gates: anlegen is refused with kanal_offen when the channel strip of the place is open (trim plus fader above -26 dB), with deck_laeuft while its player deck/<platz> plays (places ' + PLAYER_LETTERS_OR + ' only), with seq_belegt when the place already holds a deck; I cannot clear a deck whose channel is open (kanal_offen), the human can; patterns may be written while the channel is open. Undo (proj_undo), redo (proj_redo) and opening a project are not gated by kanal_offen. Other refusals: seq_fehlt (no deck in that place), kein_liveprojekt (live_oeffnen first), ki_gestoppt (Stop Cypher), argument_ungueltig. '
    + 'SCENES (eight slots over all SEQ decks, stored in the project): szene_speichern {slot} saves the CURRENT mute picture (which patterns are on, which are off; I never pass ids), '
    + 'szene_starten {slot} switches all patterns of the scene together on the NEXT BAR (patterns join at their running position, mute is a level switch; a later press wins over a pending one; '
    + 'an M click between press and bar does not cancel it: the scene executes and overwrites), szene_loeschen {slot} empties the slot, szenen lists the slots as {szenen: [null or {an, aus} counts] x 8, aktiv, wartet}. '
    + 'slot is 1 to 8. Reasons: szene_leer_slot (starting an empty slot), szene_leer (no SEQ deck exists), kein_liveprojekt, ki_gestoppt, argument_ungueltig. '
    + 'A pattern that the human arranged in PRODUCTION (several clips, a clip that does not start at 0) is refused by name. The page shows the deck in place <platz> as soon as that place is silent. ' + CUE_SEQ_TEXT),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['stand', 'anlegen', 'leeren', 'folge', 'modul', 'szene_speichern', 'szene_starten', 'szene_loeschen', 'szenen', 'cue'] }, an: { type: 'boolean', description: 'cue: false ends the cue' },
      platz: { type: 'integer', enum: [...FREE_PLACE_NUMBERS], description: 'the DJ place of the deck; needed by anlegen, leeren, folge and modul' },
      slot: { type: 'integer', enum: [1, 2, 3, 4, 5, 6, 7, 8], description: 'szene_speichern, szene_starten, szene_loeschen: the scene slot' },
      text: { type: 'string', description: 'folge: the notation, a head line and one line per lane, lines separated by a line break; one text may hold several patterns' },
      name: { type: 'string', description: 'folge: the name of a pattern of the deck; with name (and without text) the pattern is read back as text' },
      slug: { type: 'string', description: 'modul: the slug of a Workbench module (a proj_liste entry with werkbank true), or of any project with abschnitt' },
      abschnitt: { type: 'string', description: 'modul: the id of a section of that project (tracker song lists them): only that section goes to the deck' } } },
    lauf: async (p) => {
      const aktion = p.aktion;
      const falsch = (text: string) => ({ code: 400, j: { fehler: 'argument_ungueltig', text } });
      if (aktion === 'stand') return http('GET', '/seq/stand');
      if (aktion === 'szenen') return http('GET', '/seq/szenen');
      if (aktion === 'cue') return cueSeq(p);
      if (aktion === 'szene_speichern' || aktion === 'szene_starten' || aktion === 'szene_loeschen') {
        if (typeof p.slot !== 'number' || !Number.isInteger(p.slot) || p.slot < 1 || p.slot > 8) return falsch(`${aktion} needs slot (1 to 8)`);
        return http('POST', '/seq/szene', { slot: p.slot - 1, aktion: aktion.slice('szene_'.length) });
      }
      if (aktion !== 'anlegen' && aktion !== 'leeren' && aktion !== 'folge' && aktion !== 'modul') return falsch('aktion: stand, anlegen, leeren, folge, modul, szene_speichern, szene_starten, szene_loeschen or szenen expected');
      if (typeof p.platz !== 'number' || !FREE_PLACE_NUMBERS.includes(p.platz)) return falsch(`${aktion} needs platz (${FREE_NUMBERS_TO})`);
      if (aktion === 'folge') {
        if ((typeof p.text === 'string') === (typeof p.name === 'string')) return falsch('folge needs text (to write patterns) or name (to read one pattern as text), not both and not neither');
        if (typeof p.text === 'string') return http('POST', '/seq/text', { platz: p.platz, text: p.text });
        const s = await http('GET', '/seq/stand');
        if (s.code !== 200) return s;
        const eintrag = (s.j as Record<string, { folgen: { name: string; text: string | null; editierbar: boolean }[] } | null>)[String(p.platz)];
        if (!eintrag) return { code: 409, j: { fehler: 'seq_fehlt', text: `place ${p.platz} holds no SEQ deck` } };
        const f = eintrag.folgen.find((x) => x.name.toLowerCase() === String(p.name).toLowerCase());
        if (!f) return { code: 404, j: { fehler: 'folge_unbekannt', text: `place ${p.platz} has no pattern ${String(p.name)} (it has ${eintrag.folgen.map((x) => x.name).join(', ') || 'none'})` } };
        if (!f.editierbar || f.text === null) return { code: 409, j: { fehler: 'folge_nicht_editierbar', text: `pattern ${f.name} is arranged in PRODUCTION and has no text` } };
        return { code: 200, j: { platz: p.platz, name: f.name, text: f.text } };
      }
      if (aktion === 'modul') {
        if (typeof p.slug !== 'string' || p.slug === '') return falsch('modul needs slug (the slug of a Workbench module)');
        if (p.abschnitt !== undefined && (typeof p.abschnitt !== 'string' || p.abschnitt === '')) return falsch('modul: abschnitt must be a section id');
        return http('POST', '/seq/modul', { platz: p.platz, slug: p.slug, ...(p.abschnitt !== undefined ? { abschnitt: p.abschnitt } : {}) });
      }
      return http('POST', aktion === 'anlegen' ? '/seq/anlegen' : '/seq/leeren', { platz: p.platz });
    } },
  // tracker task 9 (spec 2026-11-18-tracker-design, section 5): the tracker view of the open project as text, and the section commands
  { name: 'tracker', description: langText('tracker',
      'The tracker view of the open project (the same raster as the TRACKER page): a song is a list of sections, a section is a raster of rows (rows per beat = lpb) over the instrument tracks; the raster is a view on ordinary MIDI clips, so what is written here is the clip in PRODUCTION. aktion: song | lesen | schreiben | import_mod | abschnitt_neu | abschnitt_duplizieren | abschnitt_loeschen | abschnitt_verschieben | abschnitt_laenge | abschnitt_umbenennen.',
      'The tracker view of the open project (the same raster as the TRACKER page): a song is a list of sections, a section is a raster of rows (rows per beat = lpb) over the instrument tracks; the raster is a view on ordinary MIDI clips, so what is written here is the clip in PRODUCTION. '
    + 'Actions: song (GET /tracker/song: {lpb, ticks, abschnitte: [{id, nr, name, von_beat, laenge_beats, zeilen, muster: [{spur_id, buchstabe, name, clip_id, verbund?}]}]}), lesen {abschnitt, von?, bis?, spuren?} (a section, or a range of rows (decimal) and tracks (letters, "A,B") as text), '
    + 'schreiben {text, rev?} (writes the text back), abschnitt_neu {nach?, zeilen?, name?}, abschnitt_duplizieren {id, als: verknuepft | kopie}, abschnitt_loeschen {id}, abschnitt_verschieben {id, richtung: -1 | 1}, abschnitt_laenge {id, zeilen}, abschnitt_umbenennen {id, name | null}. '
    + 'The section actions are the project commands of the same name, sent as a one-command list like proj_aendern (one undo step); id and nach are the section ids that song lists. '
    + 'TEXT. Head: "section NN "name"  rows R  lpb L  ticks T" and for a part "from XX to XX" (NN is the 0-based section number, rows in hex, both included). Then a legend line "row | A name | B name" (the letters of the instrument tracks; audio tracks are not in the text but keep their letter, so a letter can be skipped: write the letters as lesen shows them), then one line per row: the row in hex, then one block per track, separated by "|". '
    + 'A block holds its note columns (at most 8) separated by " / ", each "NOTE VOL DLY CHN RPT", then per effect column two spaces and "XXX vv". NOTE is C-3 (MIDI 60 = C-3), ... empty, === note off, lo a note below C-0 (it can be kept, not typed); on a kit track P00..P23 are the pads below C-0 (typed like any note). VOL is hex 01..7F; the effect and knob values are hex 00..FF. DLY is a signed decimal, a percentage of a sixteenth ("+25", "-10", "..." none; on a note off the delay of its end). '
    + 'CHN is a chance 01..99, RPT repeats 2..8 (".." and "." none). An effect cell is "... .." empty, an effect command "CODE vv" (stored in the clip, in the column it stands in: "VIB 46", "ARP 37"; CODE in ARP SLU SLD GLD VIB TRM VSL LVL RTG PAN OFS REV, vv two hex digits; an unknown code refuses the line), K01..K64 a knob value (a jump point of that knob at the row; the knob values of a row are one set per track, a knob the block does not list is removed from that row) or ~~~ a drawn curve (shown, never written). Codes: ARP xy (each tick the pitch cycles through +0, +x, +y semitones), SLU xx (slide up xx/16 semitone per tick), SLD xx (slide down xx/16 semitone per tick), GLD xx (glide to the note of the row by xx/16 semitone per tick), VIB xy (vibrato, speed x/64 cycle per tick, depth y/8 semitone), TRM xy (tremolo, speed x, depth y/16 of the full level), VSL xy (volume slide, up x/64 or down y/64 of the full level per tick), LVL xx (level xx/FF from this row), RTG 0y (retrigger every y ticks), PAN xx (track pan, 00 left, 80 centre, FF right), OFS xx (sample offset xx/256 of the sample), REV 01 (the note plays backwards). ";" starts a comment, blank lines and spacing do not matter. '
    + 'INS: a track whose device has a slot role (the sampler graphs) has the column "INS" right after NOTE ("NOTE INS VOL DLY CHN RPT"), the slot of the note as two decimal digits 01..32 or ".." none; INS outside 01..32, or on a cell without a note, refuses the line, and a track without the role has no INS column. '
    + 'Example: "section 00 ""  rows 64  lpb 4  ticks 6  from 00 to 03", "row | A Bass", "00  | C-3 64 ... .. .  ... ..", "01  | D-3 7F ... 50 .  ... ..", "02  | === .. ... .. .  ... ..". '
    + 'WRITING. schreiben takes the text of lesen (edited): only the rows, tracks and note columns the text names are touched, and only a cell that differs from what the raster shows is written, so the text as read gives no commands (answer {rev, ohne_aenderung: true}). Head, section number, rows, lpb, ticks and legend letters must match the project. '
    + 'The whole text is ONE undo step. A line that does not fit refuses the whole text with argument_ungueltig and zeile (1-based) and nothing is written; a "===" in a cell where no note sounds is refused ("note off where no note sounds"). When a track has notes the raster does not show (more than 8 at one time) the head ends with "hidden: <letter> <n>", and writing never touches them. Other reasons: kein_projekt, tracker_live and tracker_werkbank (the live container and Workbench modules have no tracker view), rev_veraltet, and the section reasons of the commands (abschnitt_unbekannt, abschnitt_letzter, abschnitt_rand, abschnitt_grenze, abschnitt_verknuepft, zeit_schnitt). '
    + 'Answers of the writing actions are short like proj_aendern ({rev, kern, noten_zahl per clip}). '
    + 'import_mod {pfad} makes a NEW tracker module from a ProTracker module file (.mod, at most 4 MiB), given as <sample root>/<path in the root>: the samples become one bank graph, the song one history step; answer {slug, bank, rev, bericht, text}, the text says what was left out.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['song', 'lesen', 'schreiben', 'import_mod', 'abschnitt_neu', 'abschnitt_duplizieren', 'abschnitt_loeschen', 'abschnitt_verschieben', 'abschnitt_laenge', 'abschnitt_umbenennen'] },
      abschnitt: { type: 'string', description: 'lesen: the section id (song lists them)' },
      von: { type: 'integer', minimum: 0, description: 'lesen: first row of the part (decimal)' },
      bis: { type: 'integer', minimum: 0, description: 'lesen: last row of the part (decimal, included)' },
      spuren: { type: 'string', description: 'lesen: track letters of the part, comma separated ("A,C")' },
      text: { type: 'string', description: 'schreiben: the text form of a section or part' },
      rev: { type: 'integer', minimum: 0, description: 'schreiben and the section actions: the project rev (default: the current one)' },
      id: { type: 'string', description: 'abschnitt_duplizieren, _loeschen, _verschieben, _laenge, _umbenennen: the section id' },
      nach: { type: 'string', description: 'abschnitt_neu: the section after which the new one goes (default: the end)' },
      zeilen: { type: 'integer', minimum: 1, description: 'abschnitt_neu (default 64) and abschnitt_laenge: the rows of the section' },
      name: { type: ['string', 'null'], description: 'abschnitt_neu and abschnitt_umbenennen: the name (1 to 40 characters; null removes it)' },
      als: { type: 'string', enum: ['verknuepft', 'kopie'], description: 'abschnitt_duplizieren: linked members of the pattern, or unique copies' },
      richtung: { type: 'integer', enum: [-1, 1], description: 'abschnitt_verschieben: -1 earlier, 1 later' },
      pfad: { type: 'string', description: 'import_mod: the module file as <sample root>/<path>' },
      label: { type: 'string', description: 'the history label of a section action' } } },
    lauf: async (p) => {
      const aktion = p.aktion;
      const falsch = (text: string) => ({ code: 400, j: { fehler: 'argument_ungueltig', text } });
      if (aktion === 'song') return http('GET', '/tracker/song');
      if (aktion === 'import_mod') {
        if (typeof p.pfad !== 'string' || p.pfad === '') return falsch('import_mod needs pfad (<sample root>/<path of the .mod file>)');
        return http('POST', '/tracker/import_mod', { pfad: p.pfad });
      }
      if (aktion === 'lesen') {
        if (typeof p.abschnitt !== 'string' || p.abschnitt === '') return falsch('lesen needs abschnitt (a section id, song lists them)');
        const q = new URLSearchParams({ abschnitt: p.abschnitt });
        for (const k of ['von', 'bis', 'spuren'] as const) if (p[k] !== undefined && p[k] !== null) q.set(k, String(p[k]));
        return http('GET', `/tracker/text?${q.toString()}`);
      }
      if (aktion === 'schreiben') {
        if (typeof p.text !== 'string' || p.text === '') return falsch('schreiben needs text (the text form of a section)');
        return mitRev(p, '/tracker/text', { text: p.text });
      }
      const felder: Record<string, string[]> = { abschnitt_neu: ['nach', 'zeilen', 'name'], abschnitt_duplizieren: ['id', 'als'], abschnitt_loeschen: ['id'],
        abschnitt_verschieben: ['id', 'richtung'], abschnitt_laenge: ['id', 'zeilen'], abschnitt_umbenennen: ['id', 'name'] };
      if (typeof aktion !== 'string' || !(aktion in felder)) return falsch('aktion: song, lesen, schreiben, import_mod, abschnitt_neu, abschnitt_duplizieren, abschnitt_loeschen, abschnitt_verschieben, abschnitt_laenge or abschnitt_umbenennen expected');
      const pflicht: Record<string, string[]> = { abschnitt_duplizieren: ['als'], abschnitt_verschieben: ['richtung'], abschnitt_laenge: ['zeilen'] };
      if (aktion !== 'abschnitt_neu' && typeof p.id !== 'string') return falsch(`${aktion} needs id (a section id)`);
      for (const k of pflicht[aktion] ?? []) if (p[k] === undefined) return falsch(`${aktion} needs ${k}`);
      if (aktion === 'abschnitt_umbenennen' && p.name === undefined) return falsch('abschnitt_umbenennen needs name (text, or null to remove it)');
      const befehl: Json = { befehl: aktion };
      for (const k of felder[aktion]) if (p[k] !== undefined) befehl[k] = p[k];
      return mitRev(p, '/proj/aendern', { label: typeof p.label === 'string' ? p.label : `Tracker ${aktion.replace('abschnitt_', 'section ')}`, befehle: [befehl] });
    } },
  // plan 1.11 tasks 8 and 10: the foreign plugins. Cypher may list, look at, read and set parameters; the scan and the plugin window are Andreas' hand only.
  // loop deck H1, plan L-P3: the loop player; routes /loopdeck/* and /loopset*
  { name: 'loopdeck', description: langText('loopdeck',
      `${PLAYER_SENTENCE} aktion: stand | laden | start | stopp | szene | sprung | tausch | raster | zelle | set_speichern | set_laden | sets | spur | effekt | effekte | aufnehmen | aufnahme_ende | aufnahmen | cue.`,
      `${PLAYER_SENTENCE} It sounds through its own container strip, the page shows it, nothing to set. Every action on one track names it with track ${TRACKS}. aktion: stand (player with its tracks, beat, bpm), laden {track?, zelle?, quelle} (quelle is {loop: name}, {sha}, {modul: id, stem?}, {von_deck: ` + span(PLAYER_NUMBERS, '..') + '} or {von_seq: ' + PLACE_NUMBERS_DOTS + '} (renders the SEQ deck of place ' + PLACE_NUMBERS_DOTS + ' offline, one pass of its instruments and own inserts; the answer carries `hinweis` when patterns of different lengths were capped to one loop); without a track the first empty cell of the player), '
    + 'start {track, zelle, versatz_beats?, raster?} (quantised to the grid), stopp {track?} (one track or, without it, all of them), szene {zeile, track?} (row 1..8 starts on every track, empty cells stop), sprung {track, slice 1..8} (jump inside the playing cell), tausch {track, quelle, raster?} (hot swap: loads the source into the cell that plays on that track and restarts it on the grid at the phase the old audio has, without a gap; answers ab_beat, zelle, versatz_beats), raster {raster} (the one grid), '
    + 'zelle {track, zelle, name?, farbe?, art?, gain_db?, beats?, leeren?: true}, '
    + 'spur {track, fader_db? (-200..6), mute?, filter? (-1..1), eq? {tief, mitte, hoch} (dB -200..6; tief is LO, mitte is MID, hoch is HI), kill? {tief, mitte, hoch} booleans (a kill keeps the knob value), fx? {"1", "2", "3"} booleans (the FX 1 2 3 assignment of the track, like the 1 2 3 keys of a mixer channel; 3 sends the track into the Remix bus), send? {hall, delay} (dB -200..0; the first send opens the player HALL or DELAY return)} sets the channel strip of one track, '
    + `effekt {track, graph?: name or '' to remove, an?: boolean} puts a Baukasten graph into the track effect slot or switches it, effekte lists the qualifying graphs {name, kurz, latenz}, aufnehmen {track, quelle: "container/<n>" (the strip of place n) | "master", beats (0 = open length, ends with aufnahme_ende), abgriff?: vor_fader (default for a strip) | hinter_fader (the only one for the master)} records into the first free cell of the track from the next grid point and answers {auftrag: {id, zustand}}, aufnahme_ende {id} ends an open recording on the bar line, aufnahmen lists the orders {auftraege, belegt}, set_speichern {name} (the whole player with the mixer of its tracks, not the effect slots; a set of that name is replaced, the answer says ersetzt: true and the old folder stays in .papierkorb of the set store), set_laden {name} (replaces the whole player, a track the set holds nothing for is emptied; brings the mixer back too, except on a track that sounds: the answer names those in mixer_kept), sets (the saved loop sets, spuren = the tracks each one holds cells for). `
    + 'Refused with 409 or 400: ki_gestoppt (Stop Cypher), zelle_leer, deck_voll (no empty cell), audio_budget (512 MiB of distinct audio), zu_lang (cell audio over 60 s), quelle_unbekannt, kein_loopdeck (no live container is open), nichts_gespielt (sprung on a track that never played), spur_still (tausch on a track that plays nothing), nur_loop (sprung on a one-shot cell), set_unbekannt, kein_platz (the Baukasten stages, the stages of the chain or the returns are full), graph_unbekannt (not a qualifying graph), seq_leer (von_seq: no pattern plays), seq_wirt (a pattern plays a host instrument, frozen or not), seq_still (the render is silent), render_fehlt, render_fehlgeschlagen. '
    + 'Also: projekt_offen, modul_nicht_umwandelbar, set_defekt, audio_fehlt, keine_uhr, zelle_laedt (the cell is still loading). szene and stopp may answer ok with abgelehnt [{track, grund}]: tracks that refused, the rest went through. zelle leeren: true is sent alone. ' + CUE_LOOP_TEXT),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['stand', 'laden', 'start', 'stopp', 'szene', 'sprung', 'tausch', 'raster', 'zelle', 'set_speichern', 'set_laden', 'sets', 'spur', 'effekt', 'effekte', 'aufnehmen', 'aufnahme_ende', 'aufnahmen', 'cue'] },
      abgriff: { type: 'string', enum: ['vor_fader', 'hinter_fader'], description: 'aufnehmen: tap before or behind the fader' }, id: { type: 'integer', minimum: 1, description: 'aufnahme_ende: the order id' },
      track: TRACK_SCHEMA, zelle: { type: 'integer', minimum: 1, maximum: 8 }, zeile: { type: 'integer', minimum: 1, maximum: 8 }, slice: { type: 'integer', minimum: 1, maximum: 8 },
      quelle: { type: ['object', 'string'], description: 'laden, tausch: {loop: name} | {sha} | {modul: id, stem?: name} | {von_deck: ' + span(PLAYER_NUMBERS, '..') + '} | {von_seq: ' + PLACE_NUMBERS_DOTS + '}; aufnehmen: "container/<n>" or "master"' },
      versatz_beats: { type: 'number' }, raster: { type: 'string', enum: ['1/4', '1/2', '1', 'takt', '4takte'], description: 'grid (start, tausch: for this start only; raster: the new deck grid)' },
      name: { type: 'string', description: 'zelle: cell name; set_speichern and set_laden: loop set name' }, farbe: { type: 'integer', minimum: 0, maximum: 15, description: 'cell colour 0..15' }, art: { type: 'string', enum: ['loop', 'einmal'] },
      gain_db: { type: 'number', minimum: -60, maximum: 12 }, beats: { type: 'number', minimum: 0, maximum: 64, description: 'zelle: cell length, a multiple of 0.25; aufnehmen: beats to record, 0 = open' }, leeren: { type: 'boolean' },
      fader_db: { type: 'number', minimum: -200, maximum: 6, description: 'spur: track fader in dB' }, mute: { type: 'boolean' }, filter: { type: 'number', minimum: -1, maximum: 1, description: 'spur: filter -1..1' },
      eq: { type: 'object', description: 'spur: EQ knobs in dB, -200..6', properties: { tief: { type: 'number', minimum: -200, maximum: 6 }, mitte: { type: 'number', minimum: -200, maximum: 6 }, hoch: { type: 'number', minimum: -200, maximum: 6 } } },
      kill: { type: 'object', description: 'spur: band kills, the knob value stays', properties: { tief: { type: 'boolean' }, mitte: { type: 'boolean' }, hoch: { type: 'boolean' } } },
      fx: { type: 'object', description: 'spur: FX 1 2 3 assignment of the track', properties: { '1': { type: 'boolean' }, '2': { type: 'boolean' }, '3': { type: 'boolean' } } },
      send: { type: 'object', description: 'spur: sends in dB, -200..0', properties: { hall: { type: 'number', minimum: -200, maximum: 0 }, delay: { type: 'number', minimum: -200, maximum: 0 } } },
      graph: { type: 'string', description: "effekt: graph name, '' removes the effect" }, an: { type: 'boolean', description: 'effekt: switch the effect on or off; cue: false ends the cue' } } },
    lauf: async (p) => {
      const falsch = (text: string) => ({ code: 400, j: { fehler: 'argument_ungueltig', text } });
      const alt = oldLoopArgs(p, ['deck', 'spur']); if (alt) return alt;
      const wege: Record<string, [string, string[]]> = {
        laden: ['/loopdeck/laden', ['track', 'zelle', 'quelle']],
        start: ['/loopdeck/start', ['track', 'zelle', 'versatz_beats', 'raster']],
        stopp: ['/loopdeck/stopp', ['track']],
        szene: ['/loopdeck/szene', ['track', 'zeile']],
        sprung: ['/loopdeck/sprung', ['track', 'slice']],
        tausch: ['/loopdeck/tausch', ['track', 'quelle', 'raster']],
        raster: ['/loopdeck/raster', ['raster']],
        zelle: ['/loopdeck/zelle', ['track', 'zelle', 'name', 'farbe', 'art', 'gain_db', 'beats', 'leeren']],
        set_speichern: ['/loopset/speichern', ['name']],
        set_laden: ['/loopset/laden', ['name']],
        spur: ['/loopdeck/spur', ['track', 'fader_db', 'mute', 'filter', 'eq', 'kill', 'fx', 'send']],
        effekt: ['/loopdeck/effekt', ['track', 'graph', 'an']],
        aufnehmen: ['/loopdeck/mitschnitt', ['track', 'quelle', 'beats', 'abgriff']],
        aufnahme_ende: ['/loopdeck/mitschnitt_ende', ['id']],
      };
      if (p.aktion === 'aufnahmen') return httpGrund('GET', '/loopdeck/mitschnitt');
      if (p.aktion === 'cue') return httpGrund('POST', '/cue', p.an === false ? { aus: true } : { loop: { track: p.track, zelle: p.zelle } });
      if (p.aktion === 'stand') return httpGrund('GET', '/loopdeck/stand');
      if (p.aktion === 'sets') return httpGrund('GET', '/loopsets');
      if (p.aktion === 'effekte') return httpGrund('GET', '/loopdeck/effekte');
      const weg = typeof p.aktion === 'string' && Object.hasOwn(wege, p.aktion) ? wege[p.aktion] : undefined;
      if (!weg) return falsch(`unknown aktion ${String(p.aktion)}`);
      const d: Json = {};
      for (const k of weg[1]) if (p[k] !== undefined) d[k] = p[k];
      return httpGrund('POST', weg[0], d);
    } },
  { name: 'session', description: langText('session',
      `${PLAYER_SENTENCE} The session view is its launch grid: one column per track (named L and the track number, in container L), scenes are rows 1..8 over all columns. stand returns the session stand {raster, szenen, beat, bpm, container: [{buchstabe, typ, name, spalten}]}: every column with its 8 cells ({halten: true} is a hold slot that a scene leaves alone), its play state and its mixer values. aktion: stand | start | stopp | szene | raster | szene_neu | szene_fangen | szene_aendern | szene_doppeln | szene_loeschen | zelle | huelle | scheiben | neue_zelle | zum_sampler | vorhoeren.`,
      `${PLAYER_SENTENCE} The session view is its launch grid: one column per track (named L and the track number, in container L), scenes are rows 1..8 over all columns. `
    + 'stand returns the session stand {raster, szenen, beat, bpm, container: [{buchstabe, typ, name, spalten}]}: every column with its 8 cells ({halten: true} is a hold slot that a scene leaves alone), its play state and its mixer values. '
    + 'start {spur_id, zelle: 1..8, raster?} launches one cell (grid: raster, else the cell raster, else the session grid), stopp {spur_id?} stops one column or, without spur_id, every column. '
    + '`loopdeck szene` launches a row of the tracks by their number; `session szene {zeile}` launches the row across all columns at one grid point: a filled cell starts, an empty slot stops its column, a hold slot is left alone, and a scene with a tempo also ramps the master tempo to it (over one beat, at the same grid point). '
    + 'raster {raster} sets the one launch grid of the live container (the session and the loop player). '
    + 'szene_neu {nach?: 0..7} inserts an empty row after row nach (0 = at the top; absent = after the last row with content), szene_fangen {nach?} inserts a row with copies of the cells that play now (a pending launch does not count), '
    + 'szene_doppeln {zeile} copies a row right below itself, szene_loeschen {zeile} removes a row and moves the rows below up, szene_aendern {zeile, name?, farbe? 0..15, bpm? or null, takte? or null} edits a scene (null removes bpm or takte). Each write is one undo step. '
    + 'Refused with 409, 404 or 400: kein_projekt (no live project is open; the session view never opens one), zelle_leer, spur_unbekannt (no session column with that id), keine_uhr (no core clock yet), zelle_laedt (the cell is still loading), '
    + 'zeilen_voll (all 8 rows are in use, szene_neu, szene_fangen and szene_doppeln need row 8 free), ki_gestoppt (Stop Cypher), beschaeftigt (a scene with a tempo while a freeze runs; nothing of the scene is sent), argument_ungueltig. '
    + 'Cell editor (S1b): zelle {spur_id, zelle, transponieren? semitones, rueckwaerts?, blende?, scheiben?, keylock?, raster?, name?, farbe?, gain_db?, beats?, bpm?} edits a cell (null removes a field; transponieren needs keylock), '
    + 'huelle {spur_id, zelle, ziel: gain|filter|send.hall|send.delay, punkte: [{beat, wert, form?}] or null} sets or removes an envelope, scheiben {spur_id, zelle, teilung: 1/16|1/8|takt|transienten} cuts the cell into slices, '
    + 'neue_zelle {spur_id, zelle} renders the cell with its edits into a new cell in the next free slot (answers spur_id, zelle, trocken), zum_sampler {spur_id, zelle} writes the slices as a sampler kit, vorhoeren {spur_id, zelle, slot} plays one slice for me only. '
    + 'More refusals: nur_keylock (transponieren without keylock), scheiben_ungueltig, huelle_ungueltig, zellen_ungueltig (the project holds cells that fail the checks), deck_voll, audio_budget, einmal_zu_lang (scheiben on a one-shot without beats that is longer than 64 beats at its tempo: set beats and bpm by hand). '
    + 'szene and stopp may answer ok with abgelehnt [{spur_id, grund}]: columns that refused, the rest went through. szene also lists laedt [spur_id] (cells still loading, not started) and gehalten [spur_id] (hold slots, left alone); '
    + 'a scene with a tempo answers tempo (the ramp was acknowledged) or tempo_abgelehnt (the core refused it with its reason, or kein_kern when it gave no receipt), the starts of the scene stay in either case.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['stand', 'start', 'stopp', 'szene', 'raster', 'szene_neu', 'szene_fangen', 'szene_aendern', 'szene_doppeln', 'szene_loeschen', 'zelle', 'huelle', 'scheiben', 'neue_zelle', 'zum_sampler', 'vorhoeren'] },
      spur_id: { type: 'string', description: 'start, stopp, zelle, huelle, scheiben, neue_zelle, zum_sampler, vorhoeren: the column (its track id from stand)' }, zelle: { type: 'integer', minimum: 1, maximum: 8, description: 'start: the cell (row) 1..8' },
      zeile: { type: 'integer', minimum: 1, maximum: 8, description: 'szene, szene_aendern, szene_doppeln, szene_loeschen: the row 1..8' },
      raster: { type: 'string', enum: ['1/4', '1/2', '1', 'takt', '4takte'], description: 'start: for this start only; raster: the new launch grid' },
      nach: { type: 'integer', minimum: 0, maximum: 7, description: 'szene_neu, szene_fangen: insert after this row (0 = at the top)' },
      name: { type: 'string', description: 'szene_aendern: scene name, 0..32 characters' }, farbe: { type: 'integer', minimum: 0, maximum: 15, description: 'szene_aendern: scene colour 0..15' },
      bpm: { type: ['number', 'null'], description: 'szene_aendern: launching the scene ramps the tempo here (60..200); null removes it' },
      takte: { type: ['integer', 'null'], minimum: 1, maximum: 256, description: 'szene_aendern: scene length in bars; null removes it' },
      transponieren: { type: ['integer', 'null'], minimum: -24, maximum: 24, description: 'zelle: whole semitones -24..24 (needs keylock); null removes' }, rueckwaerts: { type: ['boolean', 'null'], description: 'zelle: play backwards; null removes' },
      blende: { enum: [true, null], description: 'zelle: true fades the loop seam out and in (a fixed fade, not a length); null removes' }, scheiben: { type: ['object', 'null'], description: 'zelle: {teilung, grenzen, folge} slice set; null removes' },
      keylock: { type: ['boolean', 'null'], description: 'zelle: keep the pitch; null removes' }, gain_db: { type: ['number', 'null'], description: 'zelle: cell gain in dB' },
      beats: { type: ['number', 'null'], description: 'zelle: cell length in beats' },
      ziel: { type: 'string', enum: ['gain', 'filter', 'send.hall', 'send.delay'], description: 'huelle: the envelope target' },
      punkte: { type: ['array', 'null'], items: { type: 'object' }, description: 'huelle: [{beat, wert, form?}]; null removes the envelope' },
      teilung: { type: 'string', enum: ['1/16', '1/8', 'takt', 'transienten'], description: 'scheiben: how to cut' },
      slot: { type: 'integer', minimum: 1, maximum: 64, description: 'vorhoeren: the slice' } } },
    lauf: async (p) => {
      const wege: Record<string, [string, string[]]> = {
        start: ['/session/start', ['spur_id', 'zelle', 'raster']],
        stopp: ['/session/stopp', ['spur_id']],
        szene: ['/session/szene', ['zeile']],
        raster: ['/session/raster', ['raster']],
        szene_neu: ['/session/szene_neu', ['nach']],
        szene_fangen: ['/session/szene_fangen', ['nach']],
        szene_aendern: ['/session/szene_aendern', ['zeile', 'name', 'farbe', 'bpm', 'takte']],
        szene_doppeln: ['/session/szene_doppeln', ['zeile']],
        szene_loeschen: ['/session/szene_loeschen', ['zeile']],
        zelle: ['/session/zelle', ['spur_id', 'zelle', 'transponieren', 'rueckwaerts', 'blende', 'scheiben', 'keylock', 'raster', 'name', 'farbe', 'gain_db', 'beats', 'bpm']],
        huelle: ['/session/huelle', ['spur_id', 'zelle', 'ziel', 'punkte']],
        scheiben: ['/session/scheiben', ['spur_id', 'zelle', 'teilung']],
        neue_zelle: ['/session/neue_zelle', ['spur_id', 'zelle']],
        zum_sampler: ['/session/zum_sampler', ['spur_id', 'zelle']],
        vorhoeren: ['/session/vorhoeren', ['spur_id', 'zelle', 'slot']],
      };
      if (p.aktion === 'stand') return httpGrund('GET', '/session/stand');
      const weg = typeof p.aktion === 'string' && Object.hasOwn(wege, p.aktion) ? wege[p.aktion] : undefined;
      if (!weg) return { code: 400, j: { fehler: 'argument_ungueltig', text: `unknown aktion ${String(p.aktion)}` } };
      const d: Json = {};
      for (const k of weg[1]) if (p[k] !== undefined) d[k] = p[k];
      return httpGrund('POST', weg[0], d);
    } },
  { name: 'box', description: `Loop box: laden (name from the loop library) loads that library loop into a cell of the loop player (POST /loopdeck/laden with the source {loop: name}): track and zelle 1..8 pick the cell, without them the first empty cell is used. ${PLAYER_SENTENCE} Refused: ki_gestoppt, deck_voll, quelle_unbekannt, zu_lang, audio_budget, kein_loopdeck. `
    + 'Only laden works. start and stopp are still in the enum only so that an old call gets box_ersetzt (409) with this hint instead of a schema error: start a cell with the tool loopdeck (aktion start), stop it with loopdeck (aktion stopp).',
    inputSchema: { type: 'object', required: ['aktion'], properties: { aktion: { type: 'string', enum: ['laden', 'start', 'stopp'] }, name: { type: 'string' },
      track: TRACK_SCHEMA, zelle: { type: 'integer', minimum: 1, maximum: 8 } } },
    lauf: async (p) => {
      if (p.aktion !== 'laden') return { code: 409, j: { fehler: 'box_ersetzt', text: 'the core loop boxes are replaced by the loop player: load with box laden, start and stop cells with loopdeck start and loopdeck stopp' } };
      const alt = oldLoopArgs(p, ['box', 'deck', 'spur']); if (alt) return alt;
      if (typeof p.name !== 'string') return { code: 400, j: { fehler: 'argument_ungueltig', text: 'box laden needs name (a loop of the loop library)' } };
      return httpGrund('POST', '/loopdeck/laden', { ...(p.track !== undefined ? { track: p.track } : {}), ...(p.zelle !== undefined ? { zelle: p.zelle } : {}), quelle: { loop: p.name } });
    } },
  { name: 'regler', description: langText('regler',
      'Move a mixer control, optionally as a ramp over bars (my way to blend: channel fader, EQ, filter). Several moves in ONE call: griffe [{pfad, nach, takte?, ab?, form?}] (1..8; not together with pfad/nach): all are sent at once and land on the same bar line (a drop of four moves costs one bar, not four; each move still counts as one write for the rate limit), the answer has one entry per move {pfad, code, ok, ...the single answer} and gleicher_takt. hold_beats n (single move, no ramp) holds the value for n beats from the next beat and returns the value from before: a momentary action.' + SNAP_TEXT,
      'Move a mixer control, optionally as a ramp over bars (my way to blend: channel fader, EQ, filter). Several moves in ONE call: griffe [{pfad, nach, takte?, ab?, form?}] (1..8; not together with pfad/nach): all are sent at once and land on the same bar line (a drop of four moves costs one bar, not four; each move still counts as one write for the rate limit), the answer has one entry per move {pfad, code, ok, ...the single answer} and gleicher_takt; a refused move does not stop the others, the call is then a tool error teilweise naming each refused move (all entries in detail.griffe), argument_ungueltig when the list is empty, longer than 8, mixed with pfad/nach or an entry lacks pfad or nach. A single move (pfad, nach) is unchanged. Momentary: hold_beats n (0.25..64, not with takte or griffe) sets nach on the next beat (ab defaults to schlag) and puts the value from before back n beats later, also when Stop Cypher falls in between; e.g. the held tricks of fx-mangler on a strip: {pfad: "deck/1/bk/12", nach: 1, hold_beats: 2} repeats the hit for two beats. Paths: ' + pathGroups(stripsOfKind('deck'), ', ', 'alternatives') + '/(fader|trim|eq/tief|eq/mitte|eq/hoch|kill/tief|kill/mitte|kill/hoch|filter), ' + pathGroups(stripsOfKind('pad'), ', ', 'alternatives') + '/... (' + orList(PLACE_STRIPS, ' and ') + ' are the ' + PLACES_WORD + ' container strips of the places ' + LETTERS_DOTS + '; ' + orList(stripsOfKind('pad'), ' and ') + ' are the strips of places ' + orList(lettersOfKind('pad'), ' and ') + ', whatever the place holds; deck/N of a place that holds a SEQ deck and no loaded track opens without a hearing pass, with or without a loaded track), the player rows deck/N/stem/*, spur/<n>/pfl (0/1, the headphone cue of project track number n, before its fader and mute; the other spur/* rows belong to the project), erz/<n>/(fader|pfl|eq/*|kill/*|filter|bk/k) as aliases of the strip that plays stream n (the page server resolves them; with no strudel module placed they answer kein_strudel_modul), fx/1|2/(notenwert 1/32..4, rueckkopplung 0..0.95, rueckweg dB -200..0), duck/tiefe (dB -24..0, 0 = off: kick ducks bass and melody), duck/release (ms 50..600). <kanal>/komp/(an 0/1, schwelle dB -60..0, ratio 1..20, attack ms 0.1..100, release ms 10..1000, makeup dB 0..24, mix 0..1, sc = sidechain key: 0 own signal; on a container strip else the place number, 1 = A to ' + PLACES + ' = ' + PLACE_LETTERS[PLACES - 1] + '; on erz/<n> else the stream number): compressor per source channel (container strips and stream aliases), after EQ/filter, before the fader; off by default. erz/<n>/komp/* on a stream whose strom track has no compressor insert drives a live stream compressor of the core (same fields, on the stream before the strom track, off by default and bit-identical while off, switched with a short fade; no undo step, no project change); the EQ of a stream is erz/<n>/eq/*. color/art (sound color FX like the XDJ-XZ; the global default for every channel without an own type: 0 FILTER, 1 SPACE, 2 DUB ECHO, 3 SWEEP, 4 NOISE, 5 CRUSH; set only, use ab:jetzt) and <kanal>/color/art (' + STRIPS_ALT + ', ' + BUS_SPAN + ', erz/<n>, spur/<n>; -1 = follow the global type, the default; 0..5 = this channel only: use it to put one echo on one channel without turning every other COLOR knob into an echo; set only, ab:jetzt) and color/param (PARAMETER 0..1, default 0.5, global): the filter knob of every channel is the COLOR knob, center = dry, SPACE and DUB ECHO tails ring out when it returns to center. <kanal>/bk/1..64 (' + STRIPS_ALT + ', erz/1|2|3|5|6|7; 0..1, start value: the graph\'s own default, 0.5 where it has none; smoothed 20 ms in the engine) steer the knobs (up to 64, as many as the graph defines) of the graph loaded on that channel (effect graph or instrument graph on a container strip or an erz stream); a channel without a graph ignores them. fx/3/bk/1..64, fx/4/bk/1..64 (same range) steer the knobs of the effect graph on that send return. master/bk/1..64 (same range) steer the knobs of the effect graph on the DJ master sum (master insert, graph kanal \'master\'). Effect chains: the further slots <strip>.<n> of a strip or the master (graph) have their own knobs <strip>.<n>/bk/1..64; <slot>/on (0 bypasses, 1 plays) and <slot>/mix (0..1 dry/wet) switch and blend one slot; the playing order is set with graph {kanal, order}. Mix tools: <source>/gate/(an 0/1, schwelle dBFS -90..0, hysterese dB 0..24, ratio 1..100 = 100 hard gate, bereich dB -120..0, attack ms 0.1..500, hold ms 0..2000, release ms 1..5000, sc = sidechain key as komp/sc of a container strip) on ' + pathGroups(PLACE_STRIPS, ' and ', 'alternatives') + ' (the container strips; streams and their erz aliases have no gate rows); <source or bus>/util/(balance -1..1, breite % 0..200, bassmono Hz 0..500 = off, phase_l|phase_r|tausch|dc 0/1) on those and ' + BUS_SPAN + '; ' + BUS_SPAN + ' only: mb/an 0/1, mb/grenze_tief|grenze_hoch Hz 20..20000, mb/(tief|mitte|hoch)/(schwelle dB -60..0, ratio 1..20, attack ms 0.1..500, release ms 1..5000, knie dB 0..24, makeup dB -24..24 = trim on top of the automatic make-up, umgehen 0/1) = three-band compressor (every band adds back its own average gain reduction by itself, so compressing a band does not make it quieter; makeup 0 = automatic only), lim/(an 0/1, decke dBFS -60..0, abklingen ms 1..2000) = channel limiter (does nothing while kern.toml kanal_limiter_vorhalt_ms is 0, the default); global spektrum/kanal (' + MIX_INDEX_TEXT + ') picks the analyser source. All off or neutral by default, none of them counts as making things quieter for my autonomy. keylock (0/1, set only, default 1): one switch for all sources (decks, loop player), 1 keeps the pitch at any tempo, 0 = varispeed. <kanal>/send/2 feeds the reverb on a deck or pad strip (fx/2 return, 0 dB default; send -200..0 dB, -200 = off). On erz/<n> aliases send/1 feeds the hall return and send/2 the delay return of the strudel module (send/3 and send/4 are refused with kein_modul_send; kein_alias_ziel while the module has no such return). trim is the hand part of the gain and ADDS to trim_auto, the read-only automatic gain of the loaded track (set at load, shown in lage as <strip>/trim_auto, refused as a write; a strip with no track reads 0). Units: fader/trim/eq in dB (fader -200..0, trim -24..24, eq -200..+6), filter -1..+1, kill 0/1. Crossfader, master (master/pegel, master/kleber = threshold of the sum compressor 0..1, 0 = off), the channel targets and crossfader sides (<kanal>/ziel, <kanal>/xseite), PFL, cue/mix, cue/split, master/pfl, grp/<n>/cue and the bus faders are mine to move too. Still the human\'s hand only (nur_hand): cue/pegel (the headphone level at the human\'s ears) and deck/<n>/transport (a holder of the jog, no value; use deck_start and deck_stopp). A raise of master/pegel, of a bus/<n>/fader or of the fader or trim of a loops or stems container by more than 6 dB must be a ramp of at least 1 bar (takte >= 1), else it is refused with nur_rampe; an unknown current level counts as quiet, so a set above -20 dB needs a ramp then. Stop Cypher still stops everything, including fx/routing and the live keys (ki_gestoppt). Opening a closed container strip (fader or trim of ' + pathGroups(PLACE_STRIPS, ' or ', 'alternatives') + ', trim+fader above -26 dB) needs no hearing check for any place type; only the ramp rule (nur_rampe) applies. erz/<n> aliases, buses and the master are never gated by it. Automation tracks (spur) still may not open container strips. The human touching the control aborts my ramp (status 7 hand). A move into my own running ramp on the same path is queued to the ramp\'s end (verschoben_auf). Rejections at the start beat itself only show in lage (quittungen). Project mixer paths (spur/1..128/*, grp/1..16/*, pm/fader, the sends spur|grp/n/send/1..8, the returns ret/1..8/* and the insert stages ins/komp/1..160/* (an, schwelle, ratio, knie, attack, release, makeup, mix, schp, sc), ins/eq/1..160/* (an, out, propq, b1..b8/an|typ|freq|gain|q|steil|platz, and the dynamic bands d1..d8/dyn 0..4 (not a lane target)|schwelle dB -60..0|bereich dB -24..24, dyn_attack ms 0.1..100, dyn_release ms 5..1000) ins/saett/1..32/* (an, drive, out, mix, kurve 0..2, decke dBFS -24..0, knie dB 0..12), ins/trans/1..32/* (an, angriff dB -24..24, halten dB -24..24, tempo ms 1..100, out dB -24..12, mix 0..1), ins/bild/1..16/* (an, grenze_tief Hz 40..1000, grenze_hoch Hz 1000..12000, breite_tief 0..1, breite_mitte 0..2, breite_hoch 0..2, mono_unter Hz 0..300) and ins/lim/1..8/* (an, decke dBFS -60..0, abklingen ms 1..2000) and ins/utility/1..8/* (an, breite 0..4, mono_unter Hz, gain dB, balance) and ins/gate/1..16/* and ins/mb/1..8/* (an plus the values of the kind, mb as b1..b3/<name>, the upward group u1..u3/(schwelle dB -80..0|ratio 1..4|bereich dB 0..24) and sc 0..128 = the key, not a lane target) and the rack macros rack/1..12/m1..m4) are refused with ueber_projekt: they change only through the project (proj_aendern: spur_aendern, gruppenspur_aendern, master_aendern, send_setzen, return_aendern, insert_setzen, insert_param_setzen, insert_an, insert_entfernen, insert_ordnung, rack_setzen, rack_makro). A ramp answers von, the value the path has when the ramp starts as far as the server knows it (absent when unknown, for a set, and for a ramp that waits behind another one on the same path), so you see a fade-in that would run downwards: before a fade-in close the path first, then write the pattern, then open. A set (no ramp) that RAISES a stream fader erz/<n>/fader or a container fader deck|pad/<n>/fader is read once after it took effect (ab_beat plus half a beat, at most 3 s): when that channel is now the loudest of all channels by 3 dB or more, hinweise says so with both levels ("stream 3 is now the loudest channel at -9 dB, 5 dB above the next ..."): "more" of one part is not above everything else. No hint, no extra read for a ramp, a lowering or any other path; the hint needs a strom track in the open project for a stream. The page server adds hinweise of its own (never a refusal): a path that a running arc or track moves names it, the bars to its next move and the value it sets ("this path is moved by arc bg: its next move in 7 bars sets it to -12"); an arc or track start whose moves touch a path with a running ramp of mine names that ramp; a ramp to a stream fader that would end as the highest stream fader by 3 dB or more while two other streams play says so (the fader values the server knows, no level read).' + SNAP_TEXT),
    inputSchema: { type: 'object', properties: { pfad: { type: 'string' }, nach: zahl('target value'), snap_back: SNAP_SCHEMA,
      takte: zahl('ramp length in bars (0 = set)', { minimum: 0, maximum: 64 }), ab, form: { type: 'string', enum: ['s', 'linear'] }, hold_beats: zahl('momentary: beats the value is held before it returns', { minimum: 0.25, maximum: 64 }),
      griffe: { type: 'array', minItems: 1, maxItems: 8, description: 'several moves in one call, instead of pfad/nach: [{pfad, nach, takte?, ab?, form?}], at most 8',
        items: { type: 'object', required: ['pfad', 'nach'], additionalProperties: false, properties: { pfad: { type: 'string' }, nach: zahl('target value'), takte: zahl('ramp length in bars (0 = set)', { minimum: 0, maximum: 64 }), ab, form: { type: 'string', enum: ['s', 'linear'] } } } } } },
    lauf: (p) => (p.snap_back !== undefined ? reglerSnap(p) : p.griffe !== undefined ? reglerGriffe(p) : reglerEinzeln(p)) },
  { name: 'fx', description: 'Beat FX unit 1 or 2: art 1-8 (1 echo, 2 flanger, 3 phaser, 4 filter, 5 reverb: beats = decay time, param1 = size; 6 delay: one repeat, param1 = tone; 7 ping pong: repeats alternate left/right, param1 = feedback; 8 trans: beat gate, param1 = duty; 9 roll: records at on, repeats in beat length; 10 slip roll: like roll, re-records when beats change; 11 vinyl brake: slows to a stop over beats; 12 spiral: echo whose pitch glides when beats change, param1 = feedback), beats (one of 0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16, at every bar kind; anything else is refused with beats), wet 0..1, params 0..1 (an omitted one keeps the value of the unit for the same art, else 0.5), an. Only while AUTO is on and I am not stopped.',
    inputSchema: { type: 'object', required: ['einheit', 'art', 'beats', 'wet', 'an'], properties: { einheit: { type: 'integer', enum: [1, 2] },
      art: { type: 'integer', enum: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }, beats: { type: 'number', enum: [0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16] }, wet: zahl('0..1'), param1: zahl('0..1'), param2: zahl('0..1'), param3: zahl('0..1'), an: { type: 'boolean' } } },
    lauf: (p) => fxLauf(p) },
  { name: 'fx_zuweisung', description: 'Assign a channel to Beat FX 1 or 2 (kanal ' + STRIPS_ALT + ', master), or to unit 3, the insert on fx/3 that carries the remix graph (' + STRIPS_ALT + ', never master). A stream is assigned too: kanal erz/<n> (n of a stream that exists: 1, 2, 3, 5, 6, 7, 9, 10) switches the beat FX 1, 2 or 3 of the stream track, the same as regler on erz/<n>/fx/<einheit> with 1 or 0 (a stream without a track gets one). The answer waits for the core: a refusal is a 409 with its reason, ok only when the core took it.',
    inputSchema: { type: 'object', required: ['einheit', 'kanal', 'an'], properties: { einheit: { type: 'integer', enum: [1, 2, 3] }, kanal: { type: 'string' }, an: { type: 'boolean' } } },
    lauf: (p) => http('POST', '/fx/zuweisung', p) },
  { name: 'graphen', description: langText('graphen',
      'Baukasten graphs in the graph folder (CYPHERDJ_BK_ORDNER, else $HOME/.config/cypherdj/baukasten, which is a link to the devices folder of the home folder, by default ~/cypherdj/werke/geraete, once the layout of INSTALL.md section 8 is in use): name, art (instrument = a synth/sampler that plays the notes of a Strudel stream; effekt = an insert with an input), regler_namen (the names of its knobs, numbered 1..64) and geladen (which graph sits on which channel, as the kern reports it: console strips (chain slots <strip>.<n> included) and stream instruments, NOT the effect inserts of stream channels; geladen_geprueft_vor_ms = age of the last kern report in ms, null = not known yet) and belegt ({channel: {graph, art (instrument or effekt), platz}} for EVERY channel that carries a graph, an effect insert on a stream channel included; platz is the slot id of graph_plaetze). Every factory device has a card: the list shows line (what it is for) and roles, role and genre filter it, name returns the whole card (knobs to ride, settings, a pattern). Look before you take the same instrument again.',
      'Baukasten graphs in the graph folder (CYPHERDJ_BK_ORDNER, else $HOME/.config/cypherdj/baukasten, which is a link to the devices folder of the home folder, by default ~/cypherdj/werke/geraete, once the layout of INSTALL.md section 8 is in use): name, art (instrument = a synth/sampler that plays the notes of a Strudel stream; effekt = an insert with an input), regler_namen (the names of its knobs, numbered 1..64) and geladen (which graph sits on which channel, as the kern reports it: console strips (chain slots <strip>.<n> included) and stream instruments, NOT the effect inserts of stream channels; geladen_geprueft_vor_ms = age of the last kern report in ms, null = not known yet) and belegt ({channel: {graph, art (instrument or effekt), platz}} for EVERY channel that carries a graph, an effect insert on a stream channel included; platz is the slot id of graph_plaetze). A channel that is not in belegt is free. uebersprungen lists files that were not usable (bad name or JSON). The catalogue is large (more than 150 graphs), so the answer is short by default: per graph only name, art and kategorie. art and text narrow the list and add the one-line text of each graph (text matches name, kategorie and text, ignoring case); name returns the one graph in full with its knobs: regler_namen and knoepfe, one row per knob {k (k<n>, the knob name in a project insert or device), nr (the n in a regler path .../bk/<n>), name, min, max (the range in display units; null when the graph has no regler node for that knob), log, mitte? (centre value), vorgabe_norm (the position a freshly loaded device puts the knob at, 0..1), vorgabe (the same in display units), choices? (a selector or a stepped knob: the names of its positions in order; position = index / (number of names - 1)), marks? (any other knob: the words along its travel, evenly spaced from 0 to 1; every value between them is allowed), einheit? and format? (from the graph panel), hinweis? (one musical sentence of the box schema, ADR 047)}. The value a knob takes is always 0..1; min and max only say what that travel means. knoepfe is null with knoepfe_fehler when the panel could not be read. For an instrument graph the same answer says what the graph brings with it, read from its file: eingebaut, one row per built-in delay or echo (art delay) or reverb (art hall) {block, tempo_gebunden (delay only: true = the time is a number of beats, takt_schlaege; false = a fixed time or a time knob in ms, zeit_s and zeit_knopf), mix_knopf {nr, name, vorgabe, min? (only when the knob cannot reach 0)} or mix_fest}, and leise_vorgaben when the default attack of the amplitude envelope lets a short note come out soft. A delay that is not tied to the tempo (tempo_gebunden false) puts every note beside the beat: set its mix knob to 0 (regler <channel>/bk/<nr> 0) unless that smear is wanted. tempo_gebunden true only says the graph counts its delay in beats; the beat length is the tempo the engine is given, and for a stream graph that is not confirmed (no tempo call was found on its path, the engine default is 128 BPM), so at another tempo measure the echo before you trust it. A row of art lfo, sh or chaos (rate_hz or rate_knopf, ziel pegel, filter or tonhoehe, tiefe, tempo_gebunden false) is a modulator that keeps its own speed whatever the tempo is: a free pulse on the level or the filter sits on the beat grid at one tempo only, at another it drifts against the grid or makes a rhythm of its own, so for a groove at a tempo the graph was not made for set its rate knob to a multiple of the beat in Hz (tempo / 60 times n) or its depth knob to 0 (regler <channel>/bk/<nr> 0); tempo_gebunden true gives takt_schlaege, the length in beats, and follows the tempo. tonhoehe {folgt_noten: false, knopf {nr, name, vorgabe}} says the graph plays every note at one pitch until that knob (the key follow) is opened: regler <channel>/bk/<nr> 1; without knopf nothing in the graph changes the pitch. tief_regler [{nr, name, wert}] names the knobs that add a sub of their own (Sub, Sub level; wert = the default): written to a stream while another one holds the bass, the answer says so and names regler erz/<n>/bk/<nr> 0. voll: true returns every graph in full. Cards: a factory device is listed with line and roles; role (bass, lead, pad, chords, keys, pluck, stab, arp, melody, acid, sub, drums, kick, snare, hats, percussion, texture, drone, and for effects channel, insert, send, bus, master) and genre (techno, tech house, house, dnb, dub, acid, ambient, ...) filter by the card; name adds card {line, roles, genres, range? (low, high, sweet notes), notes? (drum kits: note -> drum), ride [{knob, name, from, to, why}] (knob positions 0..1), settings [{name, preset, knobs, for}] (preset null = turn the knobs yourself), pattern {text, bpm} or null, with, avoid, cost}. Free to read.'),
    inputSchema: { type: 'object', properties: {
      art: { type: 'string', enum: ['instrument', 'effekt'] },
      text: { type: 'string', description: 'words to find in name, kategorie, text or card, ignoring case, e.g. "acid", "reverb"' }, role: { type: 'string', description: 'card role, e.g. "bass", "lead", "pad", "percussion", "send"' }, genre: { type: 'string', description: 'card genre, e.g. "tech house", "dnb"' },
      name: { type: 'string', description: 'one graph by its id or its title in any case (titel, "Tape Dub"): the full entry with regler_namen, knoepfe (range, default and unit per knob) and its card' },
      voll: { type: 'boolean', description: 'every graph with all fields (large)' } } },
    lauf: async (p) => {
      const r = graphenForm(await http('GET', '/graphen'), p);
      if (typeof p.name !== 'string' || r.code !== 200) return r;
      return knoepfeForm(r, await http('GET', `/geraete/panel?art=bk&graph=${encodeURIComponent(String((r.j.graphen as Json[])[0]!.name))}`));
    } },
  { name: 'graph_plaetze', description: 'Every place a Baukasten graph can sit, as one list (read only; to load or clear use graph for a channel). Each slot: id (console deck/1, deck/2, pad/1, pad/2, fx/3, fx/4, master; streams strom/<n>; project inserts ins/bk/<slot>; project instrument tracks spur/<nr>/bk), ebene (pult = console strip, modul = inside a module), ort (where it sits: art + ref), arten (which graph kinds fit: effekt, instrument; a stream without a graph, such as the drum kit strom/1, has none), latenz_max (samples of latency the host takes), besitzer (kern or projekt), graph (loaded graph name, null = empty), knopf_praefix (native row prefix the knob number is appended to; empty = no live rows), knoepfe (the knobs the loaded graph names, with wert where known). Optional ebene filters to pult or modul. ' + CHAIN_PLACES_TEXT,
    inputSchema: { type: 'object', properties: { ebene: { type: 'string', enum: ['pult', 'modul'] } } },
    lauf: graphPlaetzeLauf },
  { name: 'graph', description: langText('graph',
      'Put a Baukasten graph on a channel or take it off again (name "" removes). Instruments (art instrument) go on erz/2 (bass stream) or erz/3 (melody stream) and REPLACE that stream\'s sound (Surge or the Cypher synth) until removed (after a restart of the kern alone the page server loads the graph again; a full studio stop and start begins without it); the stream keeps playing its pattern through the graph. ' + CHAIN_HINT,
      'Put a Baukasten graph on a channel or take it off again (name "" removes). Instruments (art instrument) go on erz/2 (bass stream) or erz/3 (melody stream) and REPLACE that stream\'s sound (Surge or the Cypher synth) until removed (after a restart of the kern alone the page server loads the graph again; a full studio stop and start begins without it); the stream keeps playing its pattern through the graph. More instrument streams: erz/5, erz/6, erz/7 (streams 5, 6, 7) and erz/9, erz/10 (streams 9, 10, ordinary streams like the others). Streams 5..10 are played by one extra erzeuger process (djk/start/djk-stroeme, or djk-start --bk-stroeme); without it the call fails with kein_erzeuger. Write their patterns with strudel (strom 5, 6, 7, 9, 10); a stream parked without a graph is silent. Taking the instrument off (name "") has a fallback only on erz/2 and erz/3 (the core plays the previous Surge or synth sound again) and on erz/1 (the drum kit); on erz/5, 6, 7, 9, 10 nothing sounds afterwards, and the answer says so (ohne_instrument: true and a text). erz/1 is a drum kit stream: no instrument there. Effects (art effekt) go on the container strips ' + pathGroups(PLACE_STRIPS, ' and ', 'alternatives') + ', the send returns fx/3, fx/4 or the DJ master sum (master: an insert that replaces the sum just before the master FX and the master fader; needs an eingang node and takes no latency); their knobs are fx/3/bk/1..64, fx/4/bk/1..64, master/bk/1..64 (regler). Effects also go, as an insert on the channel before its fader, on erz/1..3 (Strudel drums, bass, melody) as an insert of the container strips (' + orList(stripsOfKind('pad'), ' and ') + ' are the strips of places ' + orList(lettersOfKind('pad'), ' and ') + '), knobs <kanal>/bk/1..64; a channel holds one graph (a chain slot <strip>.<n> is a channel of its own here): an effect on erz/2, erz/3 is refused with belegt while an instrument graph plays there, and the other way round (the refusal names art, platz and the way out: graph {kanal, name: ""} takes the holder off). Sampler graphs read their files from <graph folder>/samples/ and may take a few seconds to load (the call waits up to 4 s; quittung null = no answer yet; graphen.geladen shows the kern state as soon as it has loaded). Refused while Stop Cypher is set (ki_gestoppt) and, for erz/N, while AUTO of that stream is off (auto_aus). Latency rule in one sentence: an effect graph whose latenz (graphen, samples at 48 kHz) is at most 128 goes on ' + STRIPS_ALT + ', fx/3, fx/4 and as the insert of any stream channel erz/<n> and the strip then sounds that many samples late because nothing is compensated (on a strip the latencies of the effects in its chain add up and the 128 is for the sum), the master takes none and refuses any latency (latenz_zu_hoch, 409, its text names the device, its samples and ms and where it fits), and on a send (fx/3, fx/4) set the device\'s own Mix to 100 % because the send already carries the dry signal and a device with latency would otherwise colour it. A refusal comes back as a tool error with its reason and the text of the page server (latenz_zu_hoch, pruefung, kein_eingang, ...). ' + CHAIN_TEXT),
    inputSchema: { type: 'object', required: ['kanal'], properties: {
      kanal: { type: 'string', enum: [...GRAPH_STREAMS.map((n) => 'erz/' + n), ...stripsOfKind('pad'), ...stripsOfKind('deck'), ...stripsOfKind('module'), ...stripsOfKind('loops'), 'fx/3', 'fx/4', 'master', 'erz/1', ...CHAIN_FURTHER_SLOTS] },
      name: { type: 'string', description: 'graph id or title from graphen ("Tape Dub" works), or "" to remove; leave out when only order, on or mix are meant' },
      ...CHAIN_SCHEMA } },
    lauf: graphLauf },
  // Modulation matrix (format baukasten/3): the slots of a Baukasten graph file, read and written through the page server (GET/POST /graphen/modulation).
  { name: 'modulation', description: langText('modulation',
      'Modulation matrix of a Baukasten graph (format baukasten/3): a list of slots, each one a source moving one input of a block (the cutoff of a filter, the pitch of an oscillator, the rate of an LFO ...) by a depth. The slots live in the graph file of the graph folder (see graphen), not in a project; a graph that has slots must be put on a channel again (tool graph) to play them. A live graph STREAM (erz/N) does not load geraet.modulation: it plays the slot list of its graph file. aktion: zeige | hinzu | aendere | entferne | setze | leere | zurueck.',
      'Modulation matrix of a Baukasten graph (format baukasten/3): a list of slots, each one a source moving one input of a block (the cutoff of a filter, the pitch of an oscillator, the rate of an LFO ...) by a depth. '
    + 'The slots live in the graph file of the graph folder (see graphen), not in a project; a graph that has slots must be put on a channel again (tool graph) to play them. A live graph STREAM (erz/N) does not load geraet.modulation: it plays the slot list of its graph file. To put e.g. takt:1 > filter.cutoff on one stream, write a copy (aktion hinzu with name and als = <copy>), then graph {kanal: "erz/N", name: <copy>}; an edit of a graph without als changes it for every channel and every track without a list of its own, and a graph the studio ships is refused without als (werks_graph: the next start would put the shipped file back). '
    + 'aktion zeige {name} = the slots as lines "m1  quelle > ziel  depth ..." with their mod_id (1-based position), and the answer carries the slot objects. '
    + 'hinzu {name, slot} = append one slot. aendere {name, mod_id, slot} = change the fields given in slot (the others stay). entferne {name, mod_id} = remove one slot (the later ids move up by one). '
    + 'setze {name, slots} = replace the whole list. leere {name} = remove all slots (the format stays). '
    + 'A slot is {quelle, ziel, tiefe, polaritaet?, via?, via_tiefe?, kurve?, glatt?, ebene?, rate?, bypass?}. quelle: block.port of any output (lfo.aus, env.aus), regler:k1..regler:k64 (the knob 0..1), takt:<beats>[:sinus|dreieck|saege|quadrat] (a bar-locked LFO from the host beat, no block needed: takt:1 = one cycle per beat, takt:4:saege = one saw per bar; beats above 0 up to 256), note.velocity, note.gate, note.hz (keytrack). '
    + 'ziel: block.port of a modulatable input, e.g. filter.cutoff, filter.reso, osc.hz (pitch), wt.pos, lfo.rate, env.a, hall.mix; an input that is not modulatable is refused when the graph loads and the message lists the ones that are. '
    + 'tiefe -1..1 = the share of the range the target declares (cutoff +-60 semitones, pitch +-24 semitones, LFO rate and ADSR times +-4 octaves, level +-24 dB, 0..1 targets the whole range); the offset is added to what the input plays anyway, then limited to the range. '
    + 'polaritaet bipolar (default), unipolar (0..1 from a bipolar source) or invertiert; kurve linear (default), exp, log, s; via = a second source that scales the depth (via_tiefe 0..1, default 1: 0 = no scaling, 1 = depth times the via source); '
    + 'glatt = glide of the depth in ms (0..100, default 5); ebene stimme (default, per voice) or szene (one value for all voices; needed for the sum-point effects hall, delay, chorus, phaser, vocoder, faltung with a source that is not per voice: regler:kN, regler or konst blocks, takt:<beats>, an lfo with takt); '
    + 'rate block (default, ramped every 32 samples) or audio (only for oscillator pitch, sinus.fm, wavetable.pm, fm.index); bypass 1 = off. At most 64 slots. '
    + 'The write replaces the file of the graph in the graph folder (no undo; the old text stays in the git history of the folder only if you keep one): give als = a new graph name to write a copy and leave the original alone. '
    + 'spur_id = the modulation of ONE PROJECT TRACK (an instrument track on a Baukasten graph; spur_id from proj_lage) instead of the graph file: name is then not needed (the track names its graph), als is not allowed. '
    + 'If the core refused the list of the track at the last load (an engine rule such as an unknown port), the track plays the graph file without it and zeige shows a warning (modulation_abgelehnt). The track carries its own list in its device (geraet.modulation): a track without one plays the list of its graph file, so zeige shows the list that plays (field quelle_der_liste: spur or graph) and the edits start from it; any write gives the track its own list (also an empty one, which silences the graph file\'s slots for this track). '
    + 'aktion zurueck {spur_id} = give the own list up and play the graph file\'s list again. A write is ONE undo step of the project (label "Modulation <track name>"), changes the playback like any track device change, and the graph file stays untouched. '
    + 'A preset applied to the track (presets_anwenden) with a modulation replaces the list; one without leaves it (hint modulation_unveraendert). Also refused: spur_unbekannt, geraet_falsch (not a Baukasten track), kein_projekt, rev_veraltet; a block name the graph does not have: argument_ungueltig. '
    + 'Refused locally: argument_ungueltig (bad shape or value, with slots[i].feld). Refused by the server: unbekannt (no such graph), existiert (als is taken), ki_gestoppt (Stop Cypher). The engine checks the rest at load: wrong block or port names, a voice source on a scene slot, audio rate on a target that does not allow it.'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['zeige', 'hinzu', 'aendere', 'entferne', 'setze', 'leere', 'zurueck'] },
      name: { type: 'string', description: 'the graph id or title from graphen (needed without spur_id)' },
      spur_id: { type: 'string', description: 'work on this project track instead of a graph file (see above); zurueck needs it' },
      mod_id: { type: 'integer', minimum: 1, maximum: 64, description: 'aendere, entferne: the slot, from zeige' },
      slot: { type: 'object', description: 'hinzu: the new slot; aendere: the fields to change' },
      slots: { type: 'array', maxItems: 64, items: { type: 'object' }, description: 'setze: the whole list' },
      als: { type: 'string', description: 'writes: save as a new graph of this name instead of replacing name' } } },
    lauf: async (p) => {
      const nein = (text: string) => fehlerAntwort(400, 'argument_ungueltig', text);
      const aktion = p.aktion;
      if (!['zeige', 'hinzu', 'aendere', 'entferne', 'setze', 'leere', 'zurueck'].includes(aktion as string)) return nein('aktion is one of zeige, hinzu, aendere, entferne, setze, leere, zurueck');
      if (p.spur_id !== undefined && (typeof p.spur_id !== 'string' || p.spur_id === '')) return nein('spur_id must be a non-empty track id (see proj_lage)');
      if (aktion === 'zurueck' && p.spur_id === undefined) return nein('zurueck needs spur_id (a graph file has no own list to give up)');
      if (p.spur_id !== undefined && p.als !== undefined) return nein('als belongs to a graph file; with spur_id the list is written into the track');
      if (p.spur_id === undefined && (typeof p.name !== 'string' || p.name === '')) return nein('name must be a non-empty string (a graph name from graphen)');
      if (p.als !== undefined && (typeof p.als !== 'string' || p.als === '')) return nein('als must be a non-empty graph name');
      if (aktion === 'hinzu' && !isObjJ(p.slot)) return nein('hinzu needs slot, an object');
      if (aktion === 'aendere' && !isObjJ(p.slot)) return nein('aendere needs slot, an object with the fields to change');
      if ((aktion === 'aendere' || aktion === 'entferne') && (!Number.isInteger(p.mod_id) || (p.mod_id as number) < 1)) return nein(`${aktion as string} needs mod_id, an integer from 1 (see zeige)`);
      if (aktion === 'setze' && !Array.isArray(p.slots)) return nein('setze needs slots, a list');
      // A project track: its own list (geraet.modulation) or, without one, the list of its graph file; the write goes through spur_aendern (one undo step)
      let spurSicht: { id: string; name: string; geraet: Json; warnung?: Json } | null = null;
      if (typeof p.spur_id === 'string') {
        const pr = await http('GET', '/proj/aktuell?noten=zahl');
        if (pr.code !== 200) return pr;
        const spuren = isObjJ(pr.j.projekt) && Array.isArray(pr.j.projekt.spuren) ? (pr.j.projekt.spuren as Json[]).filter(isObjJ) : null;
        if (spuren === null) return fehlerAntwort(409, 'kein_projekt', 'open or create a project first (proj_oeffnen, proj_neu)');
        const s = spuren.find((x) => x.id === p.spur_id);
        if (!s) return fehlerAntwort(404, 'spur_unbekannt', `no track ${p.spur_id} in the open project (see proj_lage)`);
        const g = s.geraet;
        if (!isObjJ(g) || g.art !== 'intern' || g.name !== 'bk' || typeof g.graph !== 'string') return fehlerAntwort(409, 'geraet_falsch', `${p.spur_id} is not a Cypher Modular (Baukasten) track`);
        spurSicht = { id: p.spur_id, name: typeof s.name === 'string' ? s.name : p.spur_id, geraet: g, ...(isObjJ(s.warnung) ? { warnung: s.warnung } : {}) };
        p = { ...p, name: g.graph };
      }
      const geholt = await http('GET', `/graphen/modulation?name=${encodeURIComponent(p.name as string)}`);
      if (geholt.code !== 200) return geholt;
      if (spurSicht !== null) {
        const eigene = spurSicht.geraet.modulation;
        geholt.j = { ...geholt.j, quelle_der_liste: Array.isArray(eigene) ? 'spur' : 'graph', spur_id: spurSicht.id,
          ...(Array.isArray(eigene) ? { slots: (eigene as Json[]).map((s, i) => ({ mod_id: i + 1, ...s })) } : {}),
          ...(spurSicht.warnung ? { warnung: spurSicht.warnung } : {}) };   // the kern refused this list at the last load: the track plays the graph file without it
      }
      const alt = (Array.isArray(geholt.j.slots) ? geholt.j.slots : []) as Json[];
      const bloss = alt.map((s) => { const { mod_id: _m, ...rest } = s; return rest as Json; });
      const zeile = (s: Json): string => `m${String(s.mod_id)}  ${String(s.quelle)} > ${String(s.ziel)}  depth ${typeof s.tiefe === 'number' ? (s.tiefe >= 0 ? '+' : '-') + Math.abs(s.tiefe).toFixed(2) : '?'}`
        + [s.polaritaet, s.kurve, s.ebene, s.rate === 'audio' ? 'audio rate' : undefined, s.via !== undefined ? `via ${String(s.via)}` : undefined, s.bypass === 1 ? 'bypassed' : undefined].filter((x) => x !== undefined).map((x) => `  ${String(x)}`).join('');
      if (aktion === 'zeige') {
        const kopf = `Modulation of ${p.name} (format ${String(geholt.j.format)}): ${alt.length === 0 ? 'no slots' : `${alt.length} slot${alt.length === 1 ? '' : 's'}`}`;
        const w = spurSicht?.warnung;
        const warnZeile = w ? [`WARNING ${String(w.grund)}: the core refused this list at the last load and plays ${p.name} without it (${String(w.text)})`] : [];
        return { code: 200, j: geholt.j, text: [kopf, ...alt.map(zeile), ...warnZeile].join('\n') };
      }
      let neu: Json[] | undefined;
      if (aktion === 'zurueck') neu = undefined;
      else if (aktion === 'leere') neu = [];
      else if (aktion === 'setze') neu = p.slots as Json[];
      else if (aktion === 'hinzu') neu = [...bloss, p.slot as Json];
      else {
        const i = (p.mod_id as number) - 1;
        if (i >= bloss.length) return nein(`mod_id ${String(p.mod_id)} does not exist: ${p.name} has ${bloss.length} slot${bloss.length === 1 ? '' : 's'}`);
        neu = aktion === 'entferne' ? bloss.filter((_, k) => k !== i) : bloss.map((s, k) => (k === i ? { ...s, ...(p.slot as Json) } : s));
      }
      if (spurSicht !== null) {
        const { modulation: _m, ...rest } = spurSicht.geraet;
        const geraet = neu === undefined ? rest : { ...rest, modulation: neu };
        return mitRev(p, '/proj/aendern', { label: `Modulation ${spurSicht.name}`, befehle: [{ befehl: 'spur_aendern', spur_id: spurSicht.id, geraet }] });
      }
      return http('POST', '/graphen/modulation', { name: p.name, slots: neu, ...(p.als !== undefined ? { als: p.als } : {}) });
    } },
  // Strand 11 task 7.10: voice phrases (WAV files made beforehand) become one slotted loop, are cut and put on an instrument channel.
  { name: 'stimme', description: 'Voice phrases as a playable instrument: turns several WAV files (one phrase each; make the WAVs first, this tool does no speech synthesis) into one loop of equal slots (stil roh = trimmed and levelled, fluester = whispered with a short echo), '
      + 'cuts it into one slice per phrase (scheiben = 4, 8, 16, 32 or 64 cuts a grid of that many equal parts instead) and puts its slice device on a stream. dateien = absolute paths of the WAVs (the order is the phrase order), takte = bars per phrase slot (default 1), name = loop name (refused when a loop of that name exists), '
      + 'kanal = erz/5, erz/6 or erz/7. Answers {loop, schnitt, graph, kanal, noten}: noten is "note n-1 = phrase n" (play note 0 for the first phrase). A refusal after the cut names loop, cut and graph in detail.',
    inputSchema: { type: 'object', required: ['dateien', 'stil', 'name', 'kanal'], properties: {
      dateien: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'absolute paths of the phrase WAV files, one phrase each' },
      stil: { type: 'string', enum: ['roh', 'fluester'] },
      takte: { type: 'integer', minimum: 1, maximum: 16, description: 'bars per phrase slot (default 1)' },
      name: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,40}$', description: 'name of the new loop' },
      kanal: { type: 'string', enum: ['erz/5', 'erz/6', 'erz/7'] },
      scheiben: { type: 'integer', enum: [...RASTER_ZAHLEN], description: 'equal parts of the whole loop (default: one slice per phrase)' } } },
    lauf: async (p) => {
      const nein = (text: string) => fehlerAntwort(400, 'argument_ungueltig', text);
      const d = p.dateien;
      if (!Array.isArray(d) || d.length === 0 || d.some((x) => typeof x !== 'string' || !path.isAbsolute(x))) return nein('dateien must be a non-empty list of absolute paths');
      if (p.stil !== 'roh' && p.stil !== 'fluester') return nein('stil must be roh or fluester');
      if (typeof p.name !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(p.name)) return nein('name must match [A-Za-z0-9_-]{1,40}');
      if (!['erz/5', 'erz/6', 'erz/7'].includes(p.kanal as string)) return nein('kanal must be erz/5, erz/6 or erz/7');
      if (p.takte !== undefined && (!Number.isInteger(p.takte) || (p.takte as number) < 1 || (p.takte as number) > 16)) return nein('takte must be an integer 1..16');
      if (p.scheiben !== undefined && !RASTER_ZAHLEN.includes(p.scheiben as number)) return nein(`scheiben must be one of ${RASTER_ZAHLEN.join(', ')}`);
      if (p.scheiben === undefined && d.length > MAX_SCHEIBEN) return nein(`at most ${MAX_SCHEIBEN} phrases`);
      const cli = process.env.DJK_STIMME_BAUEN;
      const skript = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'tools', 'voice_build.py');
      const argv = [...(d as string[]), '--stil', p.stil, '--name', p.name, '--loops', loopOrdnerVorgabe(INSTANZ), ...(p.takte !== undefined ? ['--takte', String(p.takte)] : [])];
      const lauf = await new Promise<{ ok: boolean; text: string }>((ok) => execFile(cli ?? 'python3', cli ? argv : [skript, ...argv], { timeout: 120000 }, (e, aus, err) =>
        ok(e ? { ok: false, text: err.trim() || e.message } : { ok: true, text: aus })));
      if (!lauf.ok) return fehlerAntwort(500, 'stimme_bauen_gescheitert', lauf.text);
      return stimmeSchneidenUndLaden(p, d.length, lauf.text);
    } },
  { name: 'strudel', description: langText('strudel',
      'For playing over the running decks; music that should become a song belongs to the tool jam (skill djk-jam). Send a Strudel pattern to one of the instances: strom 1 drums (erz/1), 2 bass (erz/2), 3 melody (erz/3); with the extra erzeuger process (djk-stroeme) also 5, 6, 7 (erz/5..7) and 9, 10 (erz/9, erz/10: ordinary streams), any stream of the shared table; a stream without a track gets one, and the streams above 3 sound only through a Baukasten graph (graph).',
      'For playing over the running decks; music that should become a song belongs to the tool jam (skill djk-jam). Send a Strudel pattern to one of the instances: strom 1 drums (erz/1), 2 bass (erz/2), 3 melody (erz/3); with the extra erzeuger process (djk-stroeme) also 5, 6, 7 (erz/5..7) and 9, 10 (erz/9, erz/10: ordinary streams), any stream of the shared table; a stream without a track gets one, and the streams above 3 sound only through a Baukasten graph (graph). A strudel module must be placed in a place (otherwise the call is refused with kein_strudel_modul). Plays from the next bar. Only while the human has AUTO on for that instance (auto_aus otherwise). A pattern without any onset in the 16 bars from the next bar on counts as silence, like `silence`: it releases notes that are still held at that bar line (a sparse pattern such as `.slow(32)` is silence in this sense and cuts a held long note; a pattern with an onset inside the 16 bars never does, held notes then ring to their own end). After the next bar, studio shows status.taub: Strudel fields that do not sound in this studio (fmi, hpenv ...; kit-only fields on an instrument stream); do not rely on them. taub lists at least these fields once taub_muster equals nr (fields first heard in later bars are added), and status.taub_gruende gives each name its reason: kein_knopf (this instrument has no such knob or CC; the write-time hint names the roles it has and the closest name), nur_kit (speed, cut on an instrument stream), nur_instrument (reso, pos, level, tune, wobble on a kit stream), nur_strom_fx (reverb and delay shape fields such as roomsize, delaytime and orbit: only the stream effect chain has them) or kein_weg (no way into the core, e.g. hpenv). Controls beyond the fourth of one event are not in taub: the core takes 4 and the rest is only counted in status.ueberzaehlig (a number). '
      + 'KNOBS FROM THE TEXT. On an instrument stream the role controls sound at every event. Graph (streams 2, 3, 5, 6, 7, 9, 10): cutoff (Hz) and resonance/lpq/reso (0..40, linear onto the knob) as before; every other role takes the knob position 0..1: lpenv, drive, wt/pos, attack, decay, release, level, tune, detune, room, delay (the mix knobs of the graph), wobble, and by their Strudel names pan, hcutoff/hpf, hresonance/hpq, crush, shape, sustain, glide, vibrato/vib; k1..k64 reach any knob of a graph by number (k65 is a muster_fehler). The role is the graph knob with that label (the lowest number wins when several carry it); a role the graph lacks is taub (kein_knopf), not silent. wirkt_nicht is only a hint: the knob exists but measured inaudible on this graph. .set({drive: .3}) works too. '
      + 'Surge (streams 2 and 3): only the roles that have a CC in the table of the host sound (cutoff, resonance, lpenv, drive, wt/pos, detune, wobble, decay, release, room = CC 114, delay = CC 115), only the CCs the host reports (cutoff and resonance for sure), only on MIDI channel 1, in 7-bit steps; attack, level, tune and k<n> have no CC there and are taub (kein_knopf); surge.<param> names one parameter of the table. '
      + 'Limits: 4 controls per event; on a graph only latched knobs are sample-exact, all others glide about 20 ms; on a graph a knob the text stops naming keeps its value (hold) until an event without it releases it; on Surge a CC is never released: the last value stays until a patch load or the human, and the last writer wins against fahre; on kit streams attack and release keep their kit meaning, reso, pos, level, tune and wobble are taub (nur_instrument); the pad sound fields pan, cutoff, hcutoff, resonance, shape, crush, decay, sustain, gain and more reach the kit pad as pairs (what exceeds the per-beat message budget is dropped, lowest priority first, and counted in ueberzaehlig_paare), room and delay are sends into the graphs on fx/3 and fx/4 (they sound only while a graph is loaded there), the rest as kein_weg. '
      + 'Pattern methods .rein(n) and .raus(n) fade a layer in or out: time zero is the bar where THIS pattern starts to apply (its switch bar), not the global cycle, and n is the number of bars. .rein(n) scales the level of every note onset by k squared (k = 0 at the switch bar, 1 after n bars), .raus(n) by (1-k) squared, so a .raus layer is silent after n bars but still sends its onsets; n must be > 0 (compile error otherwise). The factor multiplies gain if the pattern sets one, else velocity, else it becomes the gain. It acts per note onset: a held pad note does not fade, use a fader ramp (spur) for that. Send the next pattern without the .raus layers. '
      + 'bezeichnung (1..60 characters) names what the stream plays in plain words the human can say back ("conga", "acid line"); it is shown on the channel strip of the studio page and in lage studio.stroeme. Always name what you play. Every pattern write replaces the label, a write without bezeichnung (also silence) clears it. '
      + 'To make a stream follow a chord sequence, set the lane with harmonie and use .harm(oktave) or .akkordton(oktave) in the pattern. '
      + 'The answer carries hinweise (lines starting with Strudel:) when Strudel skipped something it survives, such as arithmetic with a plain number or string on a control pattern (use .add(n("<0 3>")), not .add("<0 3>")): the pattern then plays unchanged there. A pattern that does not evaluate, also one that would only fail while playing, is refused with the line. It also says when the stream cannot sound the pattern: an instrument graph on the stream and a pattern without note(...) (s(...) triggers nothing there), a stream without any instrument, an effect graph on the stream, or kit sounds (s) on a stream that plays an instrument. A write also carries up to three hints on the step map (low hits together with another stream, too dense above the low end, a voice with no hole), only those the new pattern takes part in, and names the fields of the pattern that do nothing on that stream (hpf, pan, a role the instrument has no knob for; lpf only on a stream without a filter target; clip and legato now shorten the notes of an instrument stream) without waiting for studio. A write that replaces a part that is playing (other material than the stream played) also says how many bars the old material played and that it is replaced at the next bar: to add a voice keep the old line and stack the new one, and replace a running part only when the human asked or after preparing it for 8 to 16 bars (no hint for a correction by the same writer within 4 bars; the dry run names it in ersetzt: {strom, takte_alt}). Check a new low or dense part with pruefen: true before it goes live: the pattern is evaluated and NOT written, and the answer carries the errors, the warnings, these hints, the step map with the pattern in place and the findings (geschrieben: false). An ok is not a sound: unless ohne_messung is true the answer waits until the new pattern has played (its switch bar, then a window of whole seconds, at most 3 s after the call) and carries klingt: {strom, pegel_db} when the stream is audible (level after the fader, the track spur/<k>; vor_fader true when the stream has no track and only the level before the fader was read), {strom, still: true, grund} when it is not (closed fader, AUTO off, no instrument, nothing on the strom track, rests only, or no level at all), {strom, ungeprueft: true, grund} when it could not be measured (a bar that starts later than the wait allows, the level read failing). Without a harmless reason a silent stream puts "this stream does not sound: do not announce it; check ..." first in hinweise: do not say a part is playing before klingt shows a level. To hear a new part before it reaches the master: close the fader (regler erz/<n>/fader), write, read klingt, then open the fader. Behind a closed fader with a sounding generator klingt.tief compares the low end of this stream with the stream that carries the kick, read from the ring before the fader: {gegen: <kick stream>, urteil, zahlen}, and hinweise says so when both are strong below 120 Hz (a stream without a ring slot, stream 10 on a kern from before the extension channel, says why in klingt.ring.grund: the level after the fader is what is read there). ohne_messung true skips the wait and the read, for a batch of writes (read pegel yourself afterwards). silence is never measured.'),
    inputSchema: { type: 'object', required: ['code'], properties: { code: { type: 'string' }, pruefen: { type: 'boolean', description: 'true: evaluate and report, write nothing (probe: true does the same)' }, strom: { type: 'integer', enum: [...ALLE_STROEME] }, bezeichnung: { type: 'string', minLength: 1, maxLength: 60, description: 'what this stream plays, in plain words ("conga", "acid line")' }, ohne_messung: { type: 'boolean', description: 'true: answer at once, do not wait for the new pattern to sound and do not read the level (for a batch of writes)' } } },
    lauf: (p) => strudelSchreiben(p) },
  { name: 'harmonie', description: 'Live harmony lane: a repeating chord sequence that the Strudel streams follow, so bass, pad and melody stay in one key and change chord together. Set it with folge, chord symbols separated by spaces ("Am7 Dm7 G7 Cmaj7"), takte_je_akkord bars per chord (1, 2, 4 or 8; default 1), optionally tonart ("A minor"; otherwise found from the chords). The lane starts at the next bar (ab takt, default) or the next phrase (ab phrase), or at anker_takt (an absolute bar; refused with anker_vorbei if it has passed); the sequence repeats from there. '
      + 'A change is ONE call: the generator re-plans every stream from that bar, so all of them land on the same downbeat. aus true switches the lane off (no folge needed). probe true only checks the symbols and answers without writing. '
      + 'In a Strudel pattern (strudel) use .harm(oktave) for scale degrees of the lane key, e.g. n("0 2 4 7").harm(2) is a bass on degrees, and .akkordton(oktave) for the tones of the lane chord, e.g. n("[0,1,2]").akkordton(4) is a pad. '
      + 'studio status.harmonie.fremd counts, per stream, planned notes that lie outside the lane. lage harmonie shows the lane now (chord now, next change bar). The lane is session state, not a project change: no undo, like strudel. Refused while Stop Cypher is set (ki_gestoppt). Bad symbols give argument_ungueltig naming the symbol. '
      + 'tonart_von_clip (a clip id, only without tonart): the key comes from the analysed content of that clip (the key segment sounding at the clip start, including a correction; see inhalt) and the answer carries tonart_quelle {clip_id, grad, erzeuger}; probe true without folge answers just that key. Without content the key is found from the chords as before and tonart_quelle is akkorde.',
    inputSchema: { type: 'object', properties: { folge: { type: 'string', description: 'chord symbols separated by spaces, e.g. "Am7 Dm7 G7 Cmaj7"; required unless aus' }, takte_je_akkord: { type: 'integer', enum: [1, 2, 4, 8] }, tonart: { type: 'string', description: 'e.g. "A minor"' }, ab: { type: 'string', enum: ['takt', 'phrase'] }, anker_takt: { type: 'integer', description: 'absolute bar where the lane starts' }, probe: { type: 'boolean' }, aus: { type: 'boolean' }, tonart_von_clip: { type: 'string', description: 'clip id: take the key from the analysed content of that clip (key segment at the clip start), only when tonart is not given' } } },
    lauf: async (p) => {
      const k: Json = {};
      for (const f of ['folge', 'takte_je_akkord', 'tonart', 'ab', 'anker_takt', 'probe', 'aus']) if (p[f] !== undefined) k[f] = p[f];
      // tonart_von_clip reads the store only when no tonart is given; every other call is the old call
      if (p.tonart_von_clip === undefined || p.tonart !== undefined || p.aus === true) return http('POST', '/harmonie', k);
      const t = await tonartVonClip(String(p.tonart_von_clip));
      if (t === null) { const r = await http('POST', '/harmonie', k); return r.code === 200 && isObjJ(r.j) ? { code: 200, j: { ...r.j, tonart_quelle: 'akkorde' } } : r; }
      if (p.probe === true && p.folge === undefined) return { code: 200, j: { tonart: t.text, probe: true, tonart_quelle: t.quelle } };
      const r = await http('POST', '/harmonie', { ...k, tonart: t.text });
      return r.code === 200 && isObjJ(r.j) ? { code: 200, j: { ...r.j, tonart_quelle: t.quelle } } : r;
    } },
  { name: 'abbrechen', description: 'Abort all my running and waiting ramps and deck commands; values stay where they are, nothing is restored. A running hold_beats action is the exception: it is let go, its value goes back at once (released [{pfad, wert}]). The answer lists liegen_geblieben [{pfad, wert}], the paths that were moving with the value the server knows for them (no wert: not known); absent when nothing was moving. A machine launch a track had already handed to the core is taken back: taken_back [{platz, muster, takt, spuren, track}] names what keeps running (muster null: stays stopped).',
    inputSchema: { type: 'object', properties: {} }, lauf: () => { bricheAlleRampen(); return http('POST', '/abbruch', {}); } },
  { name: 'tempo', description: 'Set the master tempo (60-200 BPM): a 4-beat ramp starting on the next bar. The loop player, REC, Strudel and playing decks follow; a deck also starts at any tempo. All sources keep their pitch (keylock, on by default; `keylock` via regler). lage regler.keylock: 1 on, 0 off, null unknown. With keylock off decks and the loop player follow in varispeed: their pitch moves with the tempo (128 -> 132 is +0.5 semitones). Exceptions with keylock on, still varispeed: a deck in a loop (until loops get keylock), a core started without keylock (kern.toml keylock = false), and about 0.1 s after each deck event (start, jump, hotcue) until the stretcher takes over; lage decks[].hoerweg 1 means the pitch is held. Refused while Stop Cypher is set (ki_gestoppt) and while a project freeze runs (beschaeftigt: proj_freeze, or the freeze inside proj_export; ask again when it is done). Refused with 409 tempo_karte while a project with a tempo map plays: the map holds the tempo, so switch the map off with proj_transport tempo_karte_aus (it stays off until tempo_karte_an), or change the map with proj_aendern tempo_punkt; only the own tempo control of the human takes it over. The studio keeps the last tempo: after a restart of the studio the page server sets it again once on a kern that has just started (a project sets its own tempo at its transport start).' + TEMPO_AUSSEN_TEXT,
    inputSchema: { type: 'object', properties: { bpm: zahl('target BPM', { minimum: 60, maximum: 200 }), link: { type: 'boolean' }, clock: { type: 'boolean' } } },
    lauf: (p) => tempoLauf(p, http) },
  { name: 'ansage', description: 'Show one line on the studio page over every view: what I am doing now, for an audience (demo overlay). Up to 300 characters; an empty text hides it. It fades by itself after a reading time. Speaking through cypher-say with CYPHER_SAY_ZIEL=studio sets the spoken sentence as the line already (shown in the voice colour). Optional ziel and in_takten announce a cut before it is made (the broadcast page shows that place and cuts one beat before the bar). '
      + 'With file (an absolute path of a spoken WAV I made) the clip is spoken through the effect Voice Box into the voice channel, in one call: voice_box names the sound (machine, whisper-far-behind, radio, deep-shadow, clean-in-the-mix, dub-shout, sound-system-mc, robot-chord, half-human, telephone-break; default clean-in-the-mix) and text is then the line shown with it. It needs the running voice player (kern.toml stimme_eingang, djk-demo stimme), else voice_channel_off.',
    inputSchema: { type: 'object', required: ['text'], properties: { text: { type: 'string', maxLength: 300, description: 'the line, empty = hide' },
      file: { type: 'string', description: 'speak this audio file through Voice Box (absolute path, at most 60 s)' },
      voice_box: { type: 'string', description: 'the Voice Box sound for file: a factory sound such as dub-shout, a preset id, or "start"; default clean-in-the-mix' },
      ziel: { type: 'object', description: 'where I am about to act: any of strom 1..16, kanal (e.g. erz/3), platz ' + PLACE_NUMBERS_DOTS + ', spur 1..128, pfad (a control path), einheit 1..4', additionalProperties: false,
        properties: { strom: { type: 'integer', minimum: 1, maximum: STREAMS }, kanal: { type: 'string' }, platz: { type: 'integer', minimum: 1, maximum: PLACES }, spur: { type: 'integer', minimum: 1, maximum: ARR_TRACKS }, pfad: { type: 'string' }, einheit: { type: 'integer', minimum: 1, maximum: 4 } } },
      in_takten: { type: 'number', minimum: 0, maximum: 64, description: 'the move follows in this many bars' } } },
    lauf: async (p) => {
      const line = { text: p.text, ...(p.ziel !== undefined ? { ziel: p.ziel } : {}), ...(p.in_takten !== undefined ? { in_takten: p.in_takten } : {}) };
      if (p.file === undefined) {
        return p.voice_box === undefined ? http('POST', '/ansage', line) : fehlerAntwort(400, 'argument_ungueltig', 'voice_box belongs to file, the clip to speak');
      }
      return announceClip(String(p.file), p.voice_box === undefined ? 'clean-in-the-mix' : String(p.voice_box), line);
    } },
  { name: 'warte', description: langText('warte',
      'Wait on the master clock, then return the state (lage), with the same optional kurz and felder (the diff runs against the last answer this hand gave, not against the polls inside the wait). takte N waits N bars from now, N an integer 1-64 (the bound the route holds: 64 bars at 60 BPM are 256 s, inside the 15 minute cap).',
      'Wait on the master clock, then return the state (lage), with the same optional kurz and felder (the diff runs against the last answer this hand gave, not against the polls inside the wait). '
      + 'takte N waits N bars from now, N an integer 1-64 (the bound the route holds: 64 bars at 60 BPM are 256 s, inside the 15 minute cap). bis_takt N: wait until absolute bar N begins (bars count from 1 as in lage, uhr.naechster_takt; a bar that has begun answers at once with grund schon_da; answer {grund: "takt", takt_ziel, ...lage}, at most 128 bars ahead; takte and bis_takt exclude each other: both together are refused with bis_takt, and with neither (and no bis) the call is refused with takte). '
      + 'To land a write on bar N: a Strudel write plays from the next bar, so wait with bis_takt N-1 (the start of bar N-1) and write at once, the write then sounds at bar N. With bis "spur_ende" and name (an automation track): wait until that track is vorher_takte bars (0-64, default 4) before its end and answer {grund: "vorher", rest_takte, ...lage}; '
      + 'grund "gestoppt" = the track vanished before its end (stopped), "beendet" = it ended on its own; an unknown name at the first poll is refused with spur_unbekannt. '
      + 'The wait has one fixed deadline set at the first poll (the remaining bars at 60 BPM plus 30 s, at most 15 minutes): when it is reached the answer is {bis: "frist", rest_takte, ...lage}; a master clock that has not moved for 10 s ends it with {bis: "uhr_steht", ...}. Bars are counted with the meter of lage (taktart), 4 beats when absent. '
      + 'Polls every 2 s. For a loop track ende_beat is the end of the pass that is running now, so the wait ends before this pass, not before the loop as a whole. '
      + 'When a voice has played the same material for more than twice the bars at which its role is overdue (the counter of the tool gewissen at 144 or more), a successful wait adds one line to hinweise: which voice, how many bars, and what counts as its turn; at most once per 16 bars for the same voice, never for a voice you left alone with gewissen lassen or behind a closed fader, never while Stop Cypher is on.'),
    inputSchema: { type: 'object', properties: { takte: { type: 'integer', minimum: 1, maximum: 64 }, bis_takt: { type: 'integer', minimum: 1, description: 'absolute bar (from 1) to wait for' }, bis: { type: 'string', enum: ['spur_ende'] },
      name: { type: 'string', pattern: '^[a-z0-9_-]{1,32}$', description: 'bis spur_ende: the track name' }, vorher_takte: { type: 'integer', minimum: 0, maximum: 64, default: 4 },
      kurz: { type: 'boolean' }, felder: { type: 'array', items: { type: 'string' } } } },
    lauf: async (p) => {
      if (p.bis === 'spur_ende') {
        if (typeof p.name !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(p.name)) return { code: 400, j: { fehler: 'name_fehlt', text: 'bis spur_ende needs name (the track name)' } };
        const vorher = p.vorher_takte === undefined ? 4 : Number(p.vorher_takte);
        if (!Number.isInteger(vorher) || vorher < 0 || vorher > 64) return { code: 400, j: { fehler: 'vorher_takte', text: 'vorher_takte: integer 0..64' } };
        let frist = 0, letztesEnde = Infinity, erste = true, letzterBeat = -Infinity, bewegtSeit = Date.now();
        for (;;) {
          const [sp, l] = [await http('GET', '/spur'), await http('GET', '/lage')];
          const beat = (l.j as { uhr?: { beat?: number } }).uhr?.beat;
          if (typeof beat !== 'number') return { code: l.code >= 400 ? l.code : 502, j: { fehler: 'keine_uhr', text: 'GET /lage carries no master clock beat', lage: l.j } };
          const proTakt = proTaktVon(l.j);
          const liste = Array.isArray(sp.j) ? sp.j as { name?: string; ende_beat?: number }[] : [];
          const e = liste.find((x) => x.name === p.name);
          if (e === undefined || typeof e.ende_beat !== 'number') {
            if (erste) return { code: 404, j: { fehler: 'spur_unbekannt', text: `no running automation track named ${String(p.name)}` } };
            const grund = beat < letztesEnde ? 'gestoppt' : 'beendet';
            const f = lageForm(l, p);
            return f.code === 200 ? { code: 200, j: { grund, ...f.j } } : f;
          }
          const restBeats = e.ende_beat - beat;
          if (erste) frist = Date.now() + Math.min(WARTE_FRIST_MAX_MS, Math.max(0, restBeats) * 1000 + 30_000);   // one fixed deadline: the end at 60 BPM plus 30 s, capped
          erste = false; letztesEnde = e.ende_beat;
          if (restBeats <= proTakt * vorher) {
            const f = lageForm(l, p);
            return f.code === 200 ? { code: 200, j: { grund: 'vorher', rest_takte: Math.max(0, restBeats) / proTakt, ...f.j } } : f;
          }
          if (beat > letzterBeat) { letzterBeat = beat; bewegtSeit = Date.now(); }
          const bis = Date.now() - bewegtSeit >= 10_000 ? 'uhr_steht' : Date.now() > frist ? 'frist' : null;   // a stopped clock or the deadline ends the wait
          if (bis) {
            const f = lageForm(l, p);
            return f.code === 200 ? { code: 200, j: { bis, rest_takte: Math.max(0, restBeats) / proTakt, ...f.j } } : f;
          }
          await new Promise((r) => setTimeout(r, 2000));
        }
      }
      if (p.bis_takt !== undefined) return warteBis(p);
      if (!Number.isInteger(p.takte) || Number(p.takte) < 1 || Number(p.takte) > WARTE_TAKTE_MAX) return { code: 400, j: { fehler: 'takte', text: 'takte: integer 1..64 (or bis_takt, or bis spur_ende with name)' } };
      const l0 = (await http('GET', '/lage')).j as { uhr: { beat: number } };
      const start = l0.uhr.beat, ziel = start + proTaktVon(l0) * Number(p.takte);
      const t0 = Date.now();
      // Frist: the time the bars take at the slowest master tempo (60 BPM, ramps may slow down on the way) plus 10 s; a fixed 30 s cut 8 bars short below 64 BPM (audit U28).
      const fristMs = Math.min(WARTE_FRIST_MAX_MS, proTaktVon(l0) * Number(p.takte) * 60_000 / 60 + 10_000);
      for (;;) {
        const l = await http('GET', '/lage');
        if ((l.j as { uhr: { beat: number } }).uhr.beat >= ziel) return lageForm(l, p);
        if (Date.now() - t0 > fristMs) return { code: 504, j: { fehler: 'warte_frist', text: `the master clock did not reach beat ${ziel} within ${Math.round(fristMs / 1000)} s (clock stopped?)`, lage: l.j } };
        await new Promise((r) => setTimeout(r, 100));
      }
    } },
  { name: 'hoeren', description: 'Listen to a deck behind its fader: six bands, loudness, peak, overlap with the '
      + 'running master per band, level difference, EQ suggestion (tief/mitte/hoch in dB) and bass swap hint. Works '
      + 'on a CLOSED deck: start it with deck_start first, wait 4 bars. A place that carries a SEQ deck (deck = the place number 1 to 4) is heard the same way: the SEQ deck plays into the strip of deck/N, so no deck_start is needed, the project transport (proj_transport start) must run and the pattern must not be muted. Use it again after changing EQ or trim. '
      + 'vergleich.trim_vorschlag_db is the absolute target in dB for the trim of the strip of that place (deck/1, deck/2, pad/1, pad/2 for deck 1 to 4) (current trim minus the level difference, clamped to -9..+9; trim_begrenzt true and trim_hinweis say when the clamp cut it: then the listen was far off, check what you heard before trusting the trim), meaningful only while the deck is closed; trim_unbekannt: true instead means the studio does not know the current trim (after a server restart), so no suggestion; none either if one side is silent. sync.partner names the deck that sync.deck_gegen_deck_ms was measured against, null without a running deck that has an open channel; a SEQ place is never a partner.',
    inputSchema: { type: 'object', required: ['deck'], properties: { deck: deck12,
      takte: { type: 'integer', minimum: 1, maximum: 16, default: 4, description: 'bars to measure (default: 4)' } } },
    lauf: (p) => http('GET', `/hoeren?deck=${p.deck}&takte=${p.takte ?? 4}`) },
  { name: 'studio', description: 'Patterns and owner of the Strudel instances: read ueberblick first at the start of a session for what the studio holds, this tool for the pattern text. Studio state of the Strudel instances (1 drums, 2 bass, 3 melody, plus the Baukasten streams 5, 6, 7, 9, 10 while their erzeuger runs): current pattern, AUTO flag (autonom) and author (von) per instance. Call before playing: AUTO off means the human holds that instance and my writes are refused (auto_aus). status.taub lists Strudel fields of the current pattern that do not sound here, each with a reason (kein_knopf names the roles the instrument has and the closest name; at least these once taub_muster equals nr; fields first heard in later bars are added). Role controls such as drive, attack, release or k<n> sound on instrument streams (see strudel). With a harmony lane set (harmonie), status.harmonie per stream is {noten, fremd, fremd_toene}: planned notes, and how many of them (and which tones) lie outside the lane.',
    inputSchema: { type: 'object', properties: {} },
    lauf: async () => {
      const stroeme: Json[] = [];
      let code = 200;
      for (const strom of await stroemeListe()) {
        const r = await http('GET', `/strudel?strom=${strom}`);
        code = Math.max(code, r.code);
        stroeme.push({ strom, ...r.j });
      }
      return { code, j: { stroeme } };
    } },
  { name: 'loops', description: 'Loop library: name, beats and source of every recorded loop. still true = the file is digital silence (it loads but plays nothing; do not build on it). Use the names with box (laden) and loop_klang.',
    inputSchema: { type: 'object', properties: {} }, lauf: () => http('GET', '/loops') },
  { name: 'rec', description: 'Record into the loop library. quelle (default strom1) says what is taken: strom1 = DRUMS (erz/1) before trim; strom_summe = the sum DRUMS + BASS + MELODY (erz/1+2+3) before trim, no fader, no FX, it can exceed 0 dB: set gain_db of the loop player cell; container/' + span(PLACE_NUMBERS, '..') + ' = the strip of container ' + LETTERS_DOTS + ' (' + STRIPS_LIST + ') after its fader, EQ and FX and before the crossfader, so one place alone; master = the whole mix after the limiter, including running loop player cells, delayed so that it lines up with the playback. beats 1, 2, 4, 8, 16 or 32 (in a project with n/4 other than 4/4 also 1, n, 2n, 4n, 8n up to 32; other lengths are refused with unbekannte_beats), name [a-z0-9_-]{1,32}. Starts on the next multiple of beats. Works at any steady tempo (the loop is stored at 128 BPM and plays back at the master tempo); refused with ausserhalb_bereich while a tempo ramp is running or queued, and by the core while Stop Cypher is set or when a recording overlaps.',
    inputSchema: { type: 'object', required: ['beats', 'name'], properties: { beats: { type: 'integer', minimum: 1, maximum: 32, description: 'beats of the take; the allowed values depend on the bar kind of the open project, see the tool text; others are refused with unbekannte_beats' }, name: { type: 'string', pattern: '^[a-z0-9_-]{1,32}$' }, quelle: { type: 'string', enum: ['strom1', 'strom_summe', ...PLACE_NUMBERS.map((n) => 'container/' + n), 'master'], description: 'tap to record, default strom1; see the tool text' } } },
    lauf: (p) => http('POST', '/loop', { aktion: 'rec', beats: p.beats, name: p.name, ...(p.quelle !== undefined ? { quelle: p.quelle } : {}) }) },
  { name: 'loop_klang', description: 'Turn a library loop into a Strudel sound rec0, rec1, ... (add-on to the drums kit), playable as s("rec0") without restart. Reloads the drums kit: it may cut sounding voices, so do it between phrases, not mid-fill. Refused while Stop Cypher is set or AUTO of instance 1 (drums) is off.',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string', description: 'loop name from loops' }, klang: { type: 'string', description: 'optional sound name' } } },
    lauf: (p) => http('POST', '/loop', { aktion: 'kit', name: p.name, ...(p.klang !== undefined ? { klang: p.klang } : {}) }) },
  { name: 'spur', description: langText('spur',
      'Start an automation track: a list of moves on the bar grid, anchored at the next bar (ab: takt, default) or the next phrase (ab: phrase, 8 bars). Arguments: name [a-z0-9_-]{1,32}, fahrten, ab, anker_takt, probe. The anchor is the next bar or phrase on the absolute phrase grid (bar 1 mod 8); lage uhr.naechster_takt / uhr.naechste_phrase_takt name those bars now. '
      + 'Machines: maschine/<place>/muster (nach = pattern, 0 = stop) and maschine/<place>/<unit>/<param> (nach 0..1, takte). prepare: true only stores; spur {name} then plays it on the next phrase.',
      'Start an automation track: a list of moves on the bar grid, anchored at the next bar (ab: takt, default) or the next phrase (ab: phrase, 8 bars). Arguments: name [a-z0-9_-]{1,32}, fahrten, ab, anker_takt, probe. '
      + 'The anchor is the next bar or phrase on the absolute phrase grid (bar 1 mod 8); lage uhr.naechster_takt / uhr.naechste_phrase_takt name those bars now. ab "nach:<name>" is the way to chain without a gap: it anchors at the first bar after the end of the running arc or track of that name (409 nach_ohne_bogen when none runs or it is a loop). ab "takt", "phrase" and "phrase+1" (the phrase bar after the next one) are resolved by the page server at the moment of the call: prefer them to a bar number you read earlier, which is stale after a few seconds (anker_vorbei names these anchors). anker_takt n (integer >= 1, at most 256 bars ahead) anchors at the absolute bar n instead of ab (not together with ab; anker_vorbei when it is already past, the answer names fruehester_takt). probe: true runs every check and answers the plan (anker_beat, anker_takt, ende_beat, muster, machine_starts) without scheduling anything, so you know the anchor before it fires. The answer carries takte_bis_anker (bars from the clock now to the anchor) and, when that is more than 2 bars, a hint in hinweise: the first move fires that many bars ahead, anchor with ab: takt when it should land soon. '
      + 'Each move: {ziel, ab_takt, takte?, nach?, von?, form?: "s"|"linear", muster?}. Targets (ziel): mixer paths (erz/2/filter, deck/1/eq/tief, ...), wirt:bass/<param> and wirt:melodie/<param> (Surge parameters), strom:<n> for n in 1, 2, 3, 5, 6, 7, 9, 10 (with muster: switch that stream\'s pattern at ab_takt; the Baukasten streams 5, 6, 7, 9, 10 need their generator running, else strom_ohne_erzeuger). A move on a DISCRETE Surge parameter of wirt:bass/<param> or wirt:melodie/<param> (one that is not continuous: a switch, a type, a mode) is a set: nach is the value, takte 0 or absent, no von, no form, not inside a loop. The host reloads its state at that beat, so use a silent beat: the reload cuts sounding notes. Sets of one host on the same beat travel together; spur_stopp drops sets still waiting. '
      + 'Groove machines (live project): maschine/<place>/muster with nach 1..16 launches that pattern on the one of bar ab_takt (0 = stop; no takte, von, form); it goes to the core 2 beats ahead; a stop of the track takes a waiting one back, what runs plays on (answer taken_back).'
      + 'maschine/<place>/<unit>/<param> turns a knob (names as maschine live) from bar ab_takt: nach 0..1, takte 0..64, von (default: where the knob stands at that bar), form linear (default) or s; a hand on that knob ends the running move. A value on the bar of a start is in the first note of that start, over the knobs of its pattern. Neither goes in a loop. '
      + 'replaced [{platz, muster, takt, spuren, track?}]: the waiting launches this track replaces (there is no queue, the newer one wins). '
      + 'Prepare and fire: prepare: true with fahrten runs every check of a start and stores the track under name (it outlives a restart, nothing plays; spuren {prepared: true} lists them). spur {name} without fahrten plays it on the next phrase (or give ab / anker_takt; probe works too); it stays stored. discard: true removes it. '
      + 'A pattern that does not evaluate refuses the whole track (muster_fehler with index, strom, ab_takt and the line); nothing starts. '
      + 'A track may not open a closed channel and may not touch an instance whose AUTO is off. The human touching a control aborts the move on it. Stop it with spur_stopp. '
      + 'Track mixer paths spur/1..128/* (fader, pan, mute, solo of a project track) and the group and master paths grp/1..16/* and pm/fader, the send paths spur|grp/n/send/1..8, the return paths ret/1..8/* (fader, pan, mute, solo, hall/*) and the insert stage paths ins/komp/1..160/*, ins/eq/1..160/* (also d1..d8/dyn|schwelle|bereich, dyn_attack, dyn_release), ins/saett/1..32/* (an, drive, out, mix, kurve, decke, knie), ins/trans/1..32/* (an, angriff, halten, tempo, out, mix), ins/bild/1..16/* (an, grenze_tief, grenze_hoch, breite_tief, breite_mitte, breite_hoch, mono_unter), ins/lim/1..8/* (an, decke dBFS -60..0, abklingen ms 1..2000) and ins/utility/1..8/* and ins/gate/1..16/* and ins/mb/1..8/* (b<m>/*, u<m>/schwelle|ratio|bereich, sc) and the rack macro paths rack/1..12/m1..m4 are refused with ueber_projekt: they change only through the project (proj_aendern: spur_aendern, gruppenspur_aendern, master_aendern, send_setzen, return_aendern, insert_setzen, insert_param_setzen, insert_an, insert_entfernen, insert_ordnung, rack_setzen, rack_makro). '
      + 'A track mixer automation line inside a project is a lane, not a spur: proj_aendern auto_neu / auto_punkte / auto_aendern / auto_loeschen, read it with proj_auto. '
      + 'Loop (Studio track band): schleife_takte n (1..64) plays the moves as a pass of n bars again and again until spur_stopp; every move lies inside the pass '
      + '(ab_takt <= n, a ramp ends at n+1 at the latest, no set on bar n+1, no strom: targets). A hand on a target, AUTO off or Stop Cypher ends my loop. '
      + 'aendern: true changes a running loop of mine (same name, schleife_takte required, it may change) from its next pass, never inside the current one; '
      + 'the answer gives ab_beat/ab_takt (uebernaechster: true when the next pass was already on its way). aendern exists for loops only (keine_schleife) '
      + 'and only for the owner (nur_andreas on his loops). '
      + 'A strom: move with muster may carry bezeichnung (1..60 characters, plain words for what the stream plays from that bar: "conga"); it labels the stream when that pattern is written, and a move without it clears the label. bezeichnung on any other target is refused.'),
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string', pattern: '^[a-z0-9_-]{1,32}$' },
      prepare: { type: 'boolean', description: 'true: check and store under name, play nothing' }, discard: { type: 'boolean', description: 'true: remove the prepared track' },
      fahrten: { type: 'array', items: { type: 'object', required: ['ziel', 'ab_takt'], properties: { ziel: { type: 'string' }, ab_takt: { type: 'number' }, takte: { type: 'number' },
        nach: { type: 'number' }, von: { type: 'number' }, form: { type: 'string', enum: ['s', 'linear'] }, muster: { type: 'string' },
        bezeichnung: { type: 'string', minLength: 1, maxLength: 60, description: 'strom: moves with muster only: label of the stream from that bar' } } } },
      ab: { type: 'string', pattern: '^(takt|phrase|phrase\\+1|nach:[a-z0-9_-]{1,32})$' },
      anker_takt: { type: 'integer', minimum: 1, description: 'absolute bar to anchor at (not together with ab)' }, probe: { type: 'boolean', description: 'true: check and answer the plan, schedule nothing' },
      schleife_takte: { type: 'integer', minimum: 1, maximum: 64 }, aendern: { type: 'boolean' } } },   // 1.12 S7: loop, change of a loop
    lauf: (p) => {
      if (p.discard === true) return http('POST', '/spur', { discard: p.name });
      if (p.fahrten === undefined && p.aendern !== true && p.prepare !== true) return http('POST', '/spur', { start: p.name, ...(p.ab !== undefined ? { ab: p.ab } : {}), ...(p.anker_takt !== undefined ? { anker_takt: p.anker_takt } : {}), ...(p.probe !== undefined ? { probe: p.probe } : {}) });
      const spur = { name: p.name, fahrten: p.fahrten, ...(p.schleife_takte !== undefined ? { schleife_takte: p.schleife_takte } : {}) };
      if (p.prepare === true) return http('POST', '/spur', { prepare: true, spur });
      return p.aendern === true ? http('POST', '/spur/aendern', { name: p.name, spur, ...(p.probe !== undefined ? { probe: p.probe } : {}) }) :http('POST', '/spur', { spur, ...(p.anker_takt !== undefined ? { anker_takt: p.anker_takt } : {}), ...(p.ab !== undefined || p.anker_takt === undefined ? { ab: p.ab ?? 'takt' } : {}), ...(p.probe !== undefined ? { probe: p.probe } : {}) });
    } },
  { name: 'bogen', description: langText('bogen',
      'Play an arc: layered sections on the bar grid, compiled by the server into one automation track. Arguments: name, takte (1..128), schichten, bruch, fahrten, ab, anker_takt, probe. ab is takt, phrase or phrase+1 (the phrase bar after the next one), resolved by the server at the moment of the call, so it is never stale like a bar number you read earlier (anker_vorbei names these anchors).',
      'Play an arc: layered sections on the bar grid, compiled by the server into one automation track. Arguments: name, takte (1..128), schichten, bruch, fahrten, ab, anker_takt, probe. ab is takt, phrase or phrase+1 (the phrase bar after the next one), resolved by the server at the moment of the call, so it is never stale like a bar number you read earlier (anker_vorbei names these anchors). '
      + 'schichten: each layer {strom, muster, ab_takt, bis_takt?, rein?, raus?, name?} puts a Strudel pattern on a stream (1, 2, 3, 5, 6, 7, 9, 10) from bar ab_takt of the arc (bar 1 = the anchor). bis_takt is exclusive (at most takte + 1); without it the layer keeps playing after the arc. '
      + 'Layers on the same stream are stacked, and a layer that enters or leaves later is a new section of that stream. rein n fades a layer in over n bars (1..32), raus n fades it out over the n bars before bis_takt (needs bis_takt); a fade may run across the start of another layer, the server continues it in the next section. '
      + 'bruch {ab_takt, takte, behalte: [strom]}: a break: every stream of the arc (a stream with a layer in it) that is not listed in behalte is silent for those bars and its layers come back at its end as the drop; a stream the arc has no layer on is never touched and keeps playing. '
      + 'A layer name (1..60 characters, plain words: "conga", "acid line") becomes the stream label shown on the channel strip: name every layer; layers stacked on one stream are joined with " + ". '
      + 'fahrten: optional hand-written moves as for spur (mixer paths, wirt: targets), passed into the same track. '
      + 'ab (takt, phrase, phrase+1 or nach:<name>) and anker_takt anchor the arc as for spur; ab "nach:<name>" chains an arc onto a running arc or track of that name with no gap (it starts at the first bar after its end). The answer carries abschnitte [{ab_takt, hinweise}] (at most 8 sections, at most 3 hints each, weitere_abschnitte counts the rest): the hints of single stream writes per section (stream cannot sound the pattern, low hits together, no hole, too dense), and geprueft: true when every section was checked and nothing was found; a hint never holds the start back. probe: true runs every check and answers anchor, compiled sections (kompiliert) and plan without scheduling or sending anything: probe first, then start. '
      + 'The answer is the spur answer (with takte_bis_anker and its hint) plus kompiliert (the track body) and plan [{takt, strom, text}]. When the arc carries fader moves in fahrten the answer lists them as pegelziele [{pfad, von, nach}] in time order (von = the value before the move: the previous move of the arc on that path, else where the path stands now, absent when unknown), and a stream whose LAST fader target lies at -18 dB or lower while the arc writes a pattern to it gets a hint in hinweise (at most three): fix it before the start, next to a part at full level it is close to inaudible. spuren shows a running arc with bogen.naechste (in_takten, text of its next change). '
      + 'No schleife on an arc (bogen_schleife): to repeat an arc, `warte` with bis spur_ende, then call bogen again. Stop it with spur_stopp (same name). All spur rules apply (AUTO off on a layer stream is auto_aus, nur_andreas, Stop Cypher).'),
    inputSchema: { type: 'object', required: ['name', 'takte', 'schichten'], properties: { name: { type: 'string', pattern: '^[a-z0-9_-]{1,32}$' },
      takte: { type: 'integer', minimum: 1, maximum: 128 },
      schichten: { type: 'array', items: { type: 'object', required: ['strom', 'muster', 'ab_takt'], properties: { strom: { type: 'integer' }, muster: { type: 'string' }, ab_takt: { type: 'integer', minimum: 1 },
        bis_takt: { type: 'integer', minimum: 2, description: 'exclusive end bar; absent = keeps playing' }, rein: { type: 'integer', minimum: 1, maximum: 32 }, raus: { type: 'integer', minimum: 1, maximum: 32 },
        name: { type: 'string', minLength: 1, maxLength: 60 } } } },
      bruch: { type: 'object', required: ['ab_takt', 'takte', 'behalte'], properties: { ab_takt: { type: 'integer', minimum: 1 }, takte: { type: 'integer', minimum: 1 }, behalte: { type: 'array', items: { type: 'integer' } } } },
      fahrten: { type: 'array', items: { type: 'object', required: ['ziel', 'ab_takt'], properties: { ziel: { type: 'string' }, ab_takt: { type: 'number' }, takte: { type: 'number' },
        nach: { type: 'number' }, von: { type: 'number' }, form: { type: 'string', enum: ['s', 'linear'] }, muster: { type: 'string' } } } },
      ab: { type: 'string', pattern: '^(takt|phrase|phrase\\+1|nach:[a-z0-9_-]{1,32})$' },
      anker_takt: { type: 'integer', minimum: 1, description: 'absolute bar to anchor at (not together with ab)' }, probe: { type: 'boolean', description: 'true: check and answer the plan, schedule nothing' } } },
    lauf: (p) => {
      const d: Json = { name: p.name, takte: p.takte, schichten: p.schichten };
      for (const k of ['bruch', 'fahrten', 'ab', 'anker_takt', 'probe']) if (p[k] !== undefined) d[k] = p[k];
      return http('POST', '/bogen', d);
    } },
  { name: 'spur_stopp', description: 'Stop one of MY automation tracks by name (the human\'s tracks answer nur_andreas). A stop keeps the values where the moves were and does not restore them: the answer lists liegen_geblieben [{pfad, wert}], the paths the track was moving with the value the server knows (no wert: not known).',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } } },
    lauf: (p) => http('POST', '/spur/stopp', { name: p.name }) },
  { name: 'spuren', description: 'Running automation tracks, with the parts the core or a machine rejected. prepared: true lists the stored ones instead (spur {name} plays one).',
    inputSchema: { type: 'object', properties: { prepared: { type: 'boolean' } } }, lauf: (p) => http('GET', p.prepared === true ? '/spur?prepared=1' : '/spur') },
  { name: 'szene', description: 'Live scenes: a snapshot of the whole live state that can be restored exactly. A scene holds the patterns per stream (with their phase offset), the mixer values, the loaded graphs, the Surge sounds of bass and melody, the beat FX units with their assignment and routing, the running Cypher loops, and the groove machines of the places (patterns, running pattern, knobs, strips; sichern says which in machines_text). '
      + 'A load keeps a machine that lies and runs as saved, launches what differs on the next downbeat, opens the closed strip of a restored machine (over one bar with takte 0), and never replaces a sounding place: it lists it under ausgelassen (platz_offen, ziel maschine/<place>) and leaves its strip and effects alone. '
      + 'graphen_entfernt: effects and instruments the load took off, tell the human. hinweise names running tracks that will change the restore; later {rows, takt}: knobs that follow from that bar. '
      + 'aktion: sichern (store under name [a-z0-9_-]{1,32}; szene_vorhanden when the name exists, use ersetzen to overwrite; when the human praised what plays, call gewissen gelobt), ersetzen, laden, liste, zeige (the stored content), loeschen. '
      + 'laden restores on the next bar as the track szene-<name> (takte 0..16: mixer values ramp over that many bars, 0 = at once). It saves _vor_laden first: the undo is `szene laden _vor_laden`. '
      + 'A part Cypher may not touch (AUTO off on that stream, a refused control, a missing generator) is listed under ausgelassen [{ziel, grund}]; the rest is restored. '
      + 'stille saves _vor_stille before it silences, so `szene laden _vor_stille` brings the sound back (not when everything is silent already: szene_vorher schon_still; over silent streams it writes only when a machine, its knobs or a control changed since, and then stores what sounds now; the older one is _vor_stille-1). Names starting with _ are automatic; _vor_stille and _vor_laden keep three generations (-1, -2 are the older ones). Needs the open live project (kein_projekt otherwise).',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['sichern', 'ersetzen', 'laden', 'liste', 'zeige', 'loeschen'] },
      name: { type: 'string', pattern: '^[a-z0-9_-]{1,32}$', description: 'required except for liste' },
      takte: { type: 'integer', minimum: 0, maximum: 16, description: 'laden: ramp the continuous mixer values over this many bars (default 0 = at once)' } } },
    lauf: (p) => {
      const falsch = (text: string) => ({ code: 400, j: { fehler: 'argument_ungueltig', text } });
      const AKTIONEN = ['sichern', 'ersetzen', 'laden', 'liste', 'zeige', 'loeschen'];
      if (typeof p.aktion !== 'string' || !AKTIONEN.includes(p.aktion)) return falsch(`unknown aktion ${String(p.aktion)}`);
      const d: Json = { aktion: p.aktion };
      if (p.name !== undefined) d.name = p.name;
      if (p.takte !== undefined) d.takte = p.takte;
      return http('POST', '/szene', d);
    } },
  { name: 'aufbau', description: 'Stored session setups, outside any project: the whole live state of a session (everything a scene holds, groove machines included) plus the tempo, the ' + PLACES_WORD + ' container faders (' + STRIPS_LIST + ') and the graphs of the Baukasten streams, so that one call rebuilds the studio, also after a core restart. '
      + 'aktion: sichern (store under name [a-z0-9_-]{1,32}; aufbau_vorhanden when the name exists, use ersetzen to overwrite), ersetzen, laden, liste, zeige (the stored content), loeschen (the file is kept in the papierkorb folder). '
      + 'laden opens the live container first if none is open (live_laeuft is returned when that is refused), sets the tempo, restores the graphs, and brings the scene back with every continuous value ramping over 2 bars (never nur_rampe, also from -200 dB after a restart). '
      + 'Answer: the scene answer plus live_geoeffnet, bpm and kanaele. What Cypher may not touch right now is not restored and is listed under ausgelassen [{ziel, grund}]; a container fader on a track place is restored like any other (no hearing check). Unknown name: aufbau_unbekannt.',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: ['sichern', 'ersetzen', 'laden', 'liste', 'zeige', 'loeschen'] },
      name: { type: 'string', pattern: '^[a-z0-9_-]{1,32}$', description: 'required except for liste' } } },
    lauf: (p) => {
      const AKTIONEN = ['sichern', 'ersetzen', 'laden', 'liste', 'zeige', 'loeschen'];
      if (typeof p.aktion !== 'string' || !AKTIONEN.includes(p.aktion)) return { code: 400, j: { fehler: 'argument_ungueltig', text: `unknown aktion ${String(p.aktion)}` } };
      const d: Json = { aktion: p.aktion };
      if (p.name !== undefined) d.name = p.name;
      return http('POST', '/aufbau', d);
    } },
  { name: 'stille', description: 'Silence all Strudel instances from the next bar (tails ring for about 10 s; a note that is still held at that bar line, e.g. a long note on an instrument graph, is released there too, with a kern that knows the cut, otherwise it rings to its own end): the three studio streams and every Baukasten stream (5, 6, 7, 9, 10) whose erzeuger runs. All of them are always sent; if AUTO is off on one, the others still go silent and the refusal carries detail.gesperrt [{strom, muster, spielt, streifen?}] and a text that says which stream plays on and what is left to do (close the container strip in streifen with regler, tell the human); with alles its gestoppt, nicht_gestoppt and master_pegel are in detail too. alles true: also stops what I may stop, my automation tracks (and ramps, as abbrechen), running track decks, groove machines, the loop player and the arrangement transport (SEQ decks, jam tracks); a transport the human started is refused. Answer adds gestoppt [{art, nr? | name?}] (names only what was running: the transport is listed when it was waiting or playing, or when its state could not be read, and not when it stood), nicht_gestoppt [{art, nr? | name?, grund}] (a running automation track of the human is left alone and listed there, nur_andreas) and master_pegel (the master level after it). Without alles the answer is as before. A running pattern swarm (tool schwarm) is stopped right after the snapshot and before the first silence, so it cannot write over it (schwarm_gestoppt true in the answer). A running behaviour layer (tool verhalten) is stopped right after the swarm, without writing the bases back (verhalten_gestoppt true in the answer).',
    inputSchema: { type: 'object', properties: { alles: { type: 'boolean' } } },
    lauf: async (p) => {
      const stroeme: Json[] = [], fehler: string[] = [];
      let code = 200;
      // snapshot first so that `szene laden _vor_stille` brings the sound back; a failed or slow snapshot (1.5 s) never stops the silence,
      // and over a silence the server keeps the older snapshot (schon_still)
      let sicherung: Json | string;
      try {
        const sich = await http('POST', '/szene', { aktion: 'sichern', name: '_vor_stille' }, false, AbortSignal.timeout(1500));
        sicherung = sich.code >= 400 ? { fehler: String(sich.j.fehler ?? `http ${sich.code}`) }
          : sich.j.grund === 'schon_still' ? 'schon_still' : { name: '_vor_stille' };
      } catch (e) { sicherung = { fehler: (e as Error).name === 'TimeoutError' ? 'zeitlimit' : String((e as Error).message) }; }
      // halt the visible plan, then the swarm, before the first silence; after the snapshot, which keeps the patterns for `szene laden _vor_stille`
      await http('POST', '/fahrplan', { aktion: 'halt', grund: 'stille' }).catch(() => null);   // an older server's 404 is ignored
      const schwarm = await http('POST', '/schwarm', { aktion: 'stopp' }).catch(() => null);
      const verhalten = await http('POST', '/verhalten', { aktion: 'stopp', basis_zurueck: false }).catch(() => null);   // the behaviour layer next, no write-back (it would race the silence)
      const spuren = p.alles === true ? await spurenBeenden() : null;
      for (const strom of await stroemeListe()) {
        const r = await http('POST', '/strudel', { text: 'silence', strom });
        code = Math.max(code, r.code);
        stroeme.push({ strom, code: r.code, ...r.j });
        if (r.code >= 400) fehler.push(`strom ${strom}: ${String(r.j.fehler ?? `http ${r.code}`)}`);
      }
      const antwort = await stilleAntwort(code, stroeme, sicherung, fehler, spuren);
      if (schwarm?.code === 200 && schwarm.j.gestoppt === true) antwort.j.schwarm_gestoppt = true; if (verhalten?.code === 200 && verhalten.j.gestoppt === true) antwort.j.verhalten_gestoppt = true;
      return antwort;
    } },
  { name: 'mischung', description: langText('mischung',
      'Mix check of the master over N bars (live): samples the live analysis every 500 ms for the length of takte bars (at the bpm of lage), drops samples where the engine stands (steht) or the window is silent (stumm), averages the 1/12 octave spectrum by power.',
      'Mix check of the master over N bars (live): samples the live analysis every 500 ms for the length of takte bars (at the bpm of lage), drops samples where the engine stands (steht) or the window is silent (stumm), averages the 1/12 octave spectrum by power. '
    + 'Answer {takte, proben, baender {sub, bass, mitte, praesenz, luft: dB difference to the genre target, level-matched, + = more than the target; only with ziel}, terz {hz, db, ziel_db?}, chroma {C..B, sums to 1}, tonart? {name, passt 0..1, staerkste: 3 pitch classes, staerkste_anteil, schwach_belegt: true when the chroma is nearly flat (kick-heavy material): then a low passt is no clash, check the notes with proj_noten}, lufs_s, lufs_m_mittel, peak_db (the highest peak of the samples inside the N bars, not a true peak and not the peak since a reset), korrelation, ziel_grob, urteil}. '
    + 'ziel: techno, house, deep_house, dub, techstep or minimal; the target curves are ROUGH (a hand-set club tilt, not measured: ziel_grob is true), use them as a direction. '
    + 'tonart: Am, F#, C# minor or Camelot 8A; absent = the key of a playing deck from lage if there is one, else no key line (the chroma is a guess from the spectrum, a mix of several keys shows low). '
    + 'urteil is one line: peak above -1 dB is too hot, a region off by more than 3 dB is named with its sign (presence 4 dB or more over the target is called sharp), a key match below 0.5 is named. It takes takte bars of real time. It changes nothing. '
    + 'je_takt true adds takte_je [{nr (bar of the observation, 1 = first), proben, scharf, urteil}]: the same one-line verdict for every bar of the observation, so the bar where it turned harsh is visible. '
    + 'vergleich true (with strom of exactly two channels, e.g. the kick and the bass) adds vergleich {a, b, baender_db (mean level per band over the bars that sound), differenz_db (a minus b per band), fuehrt_unter_120_hz (the channel with more level in the sub band, or gleich within 1.5 dB, or keiner when one is silent), zeile}: the ring has six bands and none ends at 120 Hz, so the sub band (30-90 Hz) decides and the tief band (90-250 Hz) is only in the difference. '
    + 'strom ["erz/5", "erz/6", "master" ...] (a number N means erz/N: [1, 2, 3] is erz/1, erz/2, erz/3; a wrong entry is refused with the valid channels) switches to the PER STREAM and PER BAR check, and it answers at once because it looks BACK at the last takte whole bars (1..8; the ring holds about 15 s, so fewer bars come back at a slow tempo: takte_geliefert) in the 1 ms envelope ring of the kern: any channel of oszilloskop (deck/1|2, erz/1..4, erz/5..7, erz/9, erz/10, pad/1..2, ' + pathGroups([...stripsOfKind('module'), ...stripsOfKind('loops')], ', ', 'span') + ', master, cue; erz/8 has no ring slot; erz/10 needs a core of 2026-12-05 or later, an older one answers kein_ring_kanal). '
    + 'Answer {ziel, ziel_grob, bpm, pro_takt, takte_geliefert, stroeme {<name>: {urteil (one line over the bars), takte [{takt (bar number of lage), urteil (ONE LINE PER BAR), scharf_db, einsaetze, rms_db}]}}, tonart? {name, quelle}, tonklang? {paare, stroeme}, grenzen}. '
    + 'A bar line says silent, sharp (2-6 kHz against the 90 Hz-2 kHz body, over the genre target by 4 dB or more as the bar mean, or 9 dB or more in its loudest 100 ms), busy (17 onsets or more per bar on a tonal stream, i.e. denser than 16th notes) or ok, and always the number of onsets (the transient density; the onset detector keeps a 50 ms dead time, so about 37 per bar at 128 bpm is its ceiling (the old 100 ms pause capped it near 18, so `busy` is now reachable at fast tempos)). The genre target describes a whole mix: master, deck, pad and cue are judged against it as sums (density only said), a stream whose pattern text holds no pitch (hats, claps, one-shots) is called percussion and not judged for sharpness or density, a tonal stream is judged on its own. '
    + 'tonklang compares the PLANNED notes of the streams (the pitches of the evaluated pattern of erz/1..3, 5..7, 9 over 8 bars, so note(cat(...)) and chords count, the pattern text where the evaluation is not available: this is what is written, not what sounds; degrees that follow the harmony lane cannot clash and are named as such): stroeme {noten, ausserhalb_anteil (share outside the key), urteil} and paare [{stroeme, halbton_anteil}] for pairs whose pitch classes sit a semitone apart while at least one of the two lies outside the key (B/C and E/F inside the key are no clash; with no key, outside the one diatonic scale that fits the notes of all streams best; octave and timing ignored). maskierer [{strom, klaenge, gegen, praesenz_db, melodie_praesenz_db, differenz_db, urteil}] (only when there is one): a kit or sample stream (sound names s(...), no pitch) whose 2-6 kHz level before its fader is at most 3 dB under the melody\'s, or above it, is a possible masker; the melody is the tonal stream with the highest mean pitch among strom, the level is the power mean of the presence band over the bars looked at, the onsets are those of the pattern. A stream with pitches is never called percussion, a stream without pitches is never judged for sharpness. '
    + 'The key comes from tonart, else the harmony lane, else a playing deck. Honest limits are in grenzen: the presence band is wide, the targets are rough, and nobody has heard these verdicts yet. Errors of the ring pass through (kein_ring_kanal: this kern does not write that channel, restart the studio to get erz/5, 9). A channel without a ring slot (erz/10 on a kern from before the extension channel) is named in stroeme under {ungeprueft: true, grund} and the other channels are still judged; asked alone it is a 409 whose text says why.'),
    inputSchema: { type: 'object', properties: { takte: { type: 'integer', minimum: 1, maximum: 16, default: 4, description: '1..16 bars of real time (master check); with strom 1..8 whole bars looked back at' },
      ziel: { type: 'string', enum: Object.keys(MISCHUNG_ZIELE.ziele), description: 'genre target; with strom the default is techno' }, tonart: { type: 'string', description: 'Am, F#, C# minor or Camelot 8A' },
      je_takt: { type: 'boolean', description: 'master check: add one verdict line per bar of the observation' },
      vergleich: { type: 'boolean', description: 'with strom of exactly two channels: add the low end comparison of the two (default false)' },
      strom: { type: 'array', maxItems: 8, items: { oneOf: [{ type: 'string', enum: RING_KANAELE }, { type: 'integer', minimum: 1 }] }, description: 'ring channels to check per bar, e.g. ["erz/5", "erz/6"]; a number N means erz/N, so [1, 2, 3] is erz/1, erz/2, erz/3' } } },
    lauf: async (p) => {
      if (p.strom !== undefined) return mischungStrom(p);
      if (p.vergleich === true) return { code: 400, j: { fehler: 'vergleich_ungueltig', text: 'vergleich needs strom with exactly two channels' } };
      const takte = p.takte === undefined ? 4 : Number(p.takte);
      if (!Number.isInteger(takte) || takte < 1 || takte > 16) return { code: 400, j: { fehler: 'takte_ungueltig', text: 'takte must be an integer 1..16' } };
      const ziel = p.ziel === undefined ? undefined : String(p.ziel);
      if (ziel !== undefined && !(ziel in MISCHUNG_ZIELE.ziele)) return { code: 400, j: { fehler: 'ziel_unbekannt', text: `ziel must be one of ${Object.keys(MISCHUNG_ZIELE.ziele).join(', ')}` } };
      const tonartArg = p.tonart === undefined ? undefined : String(p.tonart);
      if (tonartArg !== undefined && parseTonart(tonartArg) === null) return { code: 400, j: { fehler: 'tonart_ungueltig', text: 'tonart: Am, F#, C# minor or Camelot 8A' } };
      const l = await http('GET', '/lage');
      if (l.code !== 200) return l;
      const lj = l.j as { uhr?: { bpm?: number }; decks?: unknown; taktart?: unknown };
      const bpm = Number(lj.uhr?.bpm);
      if (!(bpm > 0)) return { code: 409, j: { fehler: 'kein_tempo', text: 'lage has no master tempo' } };
      const n = Math.max(1, Math.ceil(takte * proTaktVon(lj) * 60 / bpm / 0.5));
      const proben: number[][] = [], lufsM: number[] = [], korrs: number[] = [];
      const jeProbe: { k: number; db: number[]; tp: number | null }[] = [];   // for je_takt: which sample lies in which bar
      let tpMax: number | null = null, lufsS: number | null = null;
      for (let k = 0; k < n; k++) {
        if (k > 0) await new Promise((ok) => setTimeout(ok, 500));
        const [r, m] = [await http('GET', '/analyse/live'), await http('GET', '/analyse/pegel')];
        const mj = (m.code === 200 && m.j !== null && typeof m.j === 'object' ? m.j : null) as Record<string, Json> | null;
        if (mj && typeof mj.lufs_s === 'number') lufsS = mj.lufs_s;
        const j = (r.code === 200 && r.j !== null && typeof r.j === 'object' ? r.j : null) as Record<string, any> | null;
        if (!j || j.leer !== false || j.steht === true || j.stumm === true) continue;
        const db = j.spektrum?.db;
        if (!Array.isArray(db) || db.length !== 120) return { code: 502, j: { fehler: 'antwort_ungueltig', text: 'GET /analyse/live: the spectrum is not 120 bands' } };
        proben.push(db as number[]);
        jeProbe.push({ k, db: db as number[], tp: typeof j.true_peak_dbtp === 'number' ? j.true_peak_dbtp : null });
        if (typeof j.lufs_m === 'number') lufsM.push(j.lufs_m);
        if (typeof j.true_peak_dbtp === 'number') tpMax = tpMax === null ? j.true_peak_dbtp : Math.max(tpMax, j.true_peak_dbtp);   // peak of the window of one sample, collected inside the N bars only
        if (typeof j.stereo?.korrelation === 'number') korrs.push(j.stereo.korrelation);
      }
      if (proben.length === 0) return nichtsGehoert();
      const db120 = mittle(proben), terz = terzVon(db120), chr = chroma(db120);
      const zielDb = ziel ? zielAufTerz(MISCHUNG_ZIELE.anker_hz, MISCHUNG_ZIELE.ziele[ziel]) : undefined;
      const gz = zielDb ? gegenZiel(terz, zielDb) : undefined;
      let tonartName = tonartArg;
      if (tonartName === undefined && Array.isArray(lj.decks)) {
        const d = (lj.decks as Array<{ status?: number; camelot?: string | null }>).find((x) => Number(x?.status) >= 2 && typeof x.camelot === 'string' && parseTonart(x.camelot) !== null);
        if (d) tonartName = d.camelot as string;
      }
      const ton = tonartName !== undefined ? tonartPasst(chr, tonartName) : null;
      const mean = (a: number[]): number | null => (a.length > 0 ? a.reduce((x, y) => x + y, 0) / a.length : null);
      const antwort = {
        takte, proben: proben.length,
        ...(gz ? { baender: gz.regionen } : {}),
        terz: { hz: [...TERZ_HZ], db: terz, ...(zielDb ? { ziel_db: zielDb } : {}) },
        chroma: Object.fromEntries(KLASSEN.map((c, i) => [c, chr[i]])),
        ...(ton ? { tonart: ton } : {}),
        lufs_s: lufsS, lufs_m_mittel: mean(lufsM), peak_db: tpMax, korrelation: mean(korrs), ziel_grob: MISCHUNG_ZIELE.grob,
        urteil: urteil({ peak_db: tpMax, regionen: gz?.regionen ?? {}, tonart: ton, ziel }),
        ...(p.je_takt === true ? { takte_je: jeTakt(jeProbe, 0.5 * bpm / 60 / proTaktVon(lj), zielDb, ziel) } : {}),
      };
      return { code: 200, j: antwort as unknown as Json };
    } },
  { name: 'pegel', description: langText('pegel',
      'Levels of the last N seconds (1..10, default 3) per channel (strom/<n> for each stream: its own output before the fader, so a hot Baukasten graph shows here; its track spur/<k> and group grp/<k> after the fader; a regler erz/<n>/fader shows up on that spur/<k>, never as erz/<n>; ' + pathGroups([...stripsOfKind('pad'), ...stripsOfKind('deck')], ', ', 'span') + ' (the container strips), spur/1..128 for each production track that has content, grp/1..16 for each group that has members or child groups, ret/1..8 for each return, pm (the production master after its fader, before the glue compressor, master/pegel and the set limiter), master (after the glue compressor, master/pegel and the set limiter), cue): number of samples, peak dBFS (max_db, -200 = silence) and median of the audible peaks (median_db, null if silent). graph_late_blocks on a strom/<n> counts the audio blocks in which its instrument graph was not computed in time, so the stream was silent there (too many or too heavy graphs at once; text then says so).',
      'Levels of the last N seconds (1..10, default 3) per channel (strom/<n> for each stream: its own output before the fader, so a hot Baukasten graph shows here; its track spur/<k> and group grp/<k> after the fader; a regler erz/<n>/fader shows up on that spur/<k>, never as erz/<n>; ' + pathGroups([...stripsOfKind('pad'), ...stripsOfKind('deck')], ', ', 'span') + ' (the container strips), spur/1..128 for each production track that has content, grp/1..16 for each group that has members or child groups, ret/1..8 for each return, pm (the production master after its fader, before the glue compressor, master/pegel and the set limiter), master (after the glue compressor, master/pegel and the set limiter), cue): number of samples, peak dBFS (max_db, -200 = silence) and median of the audible peaks (median_db, null if silent). graph_late_blocks on a strom/<n> counts the audio blocks in which its instrument graph was not computed in time, so the stream was silent there (too many or too heavy graphs at once; text then says so). The peak is the sample peak after the track fader, not loudness: a 808 kick and a quiet pad can show the same peak and sound very different. For loudness per track use proj_lautheit. Read it after every change. Nothing here enforces a master level: the set limiter ceiling (limiter_dbtp in kern.toml, default -1 dBTP) is what proj_export compares the peak with (ueber_decke, ziel true_peak_dbtp), so keep the master peak under it and let the kick lead. pm above master is no error: with a loud sum the set limiter holds master at its ceiling while pm keeps rising, and pm can read above 0 dBFS (float, nothing clips in front of the limiter); the difference is what the limiter takes off, and proj_export reads the pm point, so its peak is over the ceiling by that much. nur_hoerbar: true drops the channels with max_db at or below -90 and adds kanaele_gesamt (how many channels the page server reported); when none is left the answer says still: true and text "all <n> channels are silent: the studio runs, nothing plays", and a level route that reports no channel at all says keine_daten: true and that this is not a silent studio. When the master is silent while a group grp/<k> carries level, text says "the master is silent but grp/3 carries level: a container fader is closed (read lage pad/1/fader)" with the strip of the place that holds the group (also without nur_hoerbar); mischung answers its nichts_gehoert error with the same sentence.'),
    inputSchema: { type: 'object', properties: { sek: { type: 'integer', minimum: 1, maximum: 10, default: 3, description: 'window in seconds (default: 3)' }, nur_hoerbar: { type: 'boolean' } } },
    lauf: (p) => pegelAntwort(p) },
  { name: 'oszilloskop', description: langText('oszilloskop',
      'Scope for the last N seconds (1..15, default 5) of one channel (`kanal`): peak, RMS, onsets, pump depth per beat, click suspects and an envelope line, '
      + 'from the 1 ms envelope of the kern, not from samples. A stream channel (erz/5..7, 9) is read before its fader, like strom/<n> in pegel: a stream whose '
      + 'fader is closed still shows its level here; the level after the fader is spur/<k> in pegel. erz/9 is one too, erz/10 needs a core of 2026-12-05 or later. '
      + 'With `tap` instead: the live tap, real stereo samples of one point as it sounds now (master, cue, '
      + 'a place strip, strom/<n>, spur/<n>, grp/<n>, ret/<n> or pm with :pre or :post, ins/<kind>/<n>:in|:out): peak, RMS, pitch, stereo correlation and width, '
      + 'third octaves; two points at a time, 409 no_free_slot names the holders. Reads only, changes no sound.',
      'Scope for the last N seconds (1..15, default 5) of one channel: peak and when it happened, RMS, onsets (rises over a threshold, with time and strength), pump depth (how deep the low band swings per beat at the current tempo, null without tempo, plus the dip in dB of each beat and where in the beat its minimum sits; on a bass or pad channel this is sidechain pumping, on a drum channel it is only the decay of the hits), click suspects, and a one-line envelope. '
      + 'Honest limits: this is the 1 ms envelope of the kern (peak and band RMS per millisecond, taken after EQ and filter, before the fader), not samples. A short spike that stands out against its neighbours is only a click SUSPECT; a real jump in the sample values is invisible here. '
      + 'Times are milliseconds before the end of the window (-1200 ms = 1.2 s ago). Channels: ' + STRIPS_ALT + ' (the container strips), erz/1..4 (erz/4 = the production sum), erz/5, erz/6, erz/7, erz/9 and erz/10 (the Baukasten streams, before their fader; erz/10 needs a core of 2026-12-05 or later, an older one answers kein_ring_kanal), master (before the master fader and limiter), cue. A deck that is not loaded reads as silence. A stream channel (erz/5..7, 9) is read before its fader, like strom/<n> in pegel: a stream whose fader is closed still shows its level here; the level after the fader is the track spur/<k> in pegel. '
      + 'Errors: kanal and sek out of range are 400, kein_ring (409) means the kern writes no envelope ring (kern off), kein_ring_kanal (409) means this running kern does not write that channel (a kern from before erz/5 and erz/9 were added: restart the studio). For a verdict per bar and the sharpness of a stream use mischung with strom. Reads only, changes nothing. '
      + TAP_DESCRIPTION),
    inputSchema: { type: 'object', properties: { kanal: { type: 'string', enum: RING_KANAELE, description: 'channel to look at (needed unless tap is given)' },
      sek: { type: 'integer', minimum: 1, maximum: 15, default: 5, description: 'window in seconds (default: 5)' },
      tap: { type: 'string', description: 'live tap point instead of kanal, e.g. spur/1:pre, ret/2, ins/eq/1:out, master' } } },
    lauf: async (p) => {
      if (p.tap !== undefined) return tapAntwort(String(p.tap));
      const sek = p.sek ?? 5;
      const r = await http('GET', `/oszi?kanal=${encodeURIComponent(String(p.kanal ?? ''))}&sek=${encodeURIComponent(String(sek))}`);
      return r.code === 200 ? { ...r, text: osziText(r.j) } : ringFehler(r, String(p.kanal ?? ''));
    } },
  { name: 'klang', description: langText('klang',
      'Surge XT sounds on the BASS (strom 2) and MELODY (strom 3) instances. gruppe: bass|melodie. aktion: liste | zeige | lade | setze | fahre | speichere | hoere | params | param.',
      'Surge XT sounds on the BASS (strom 2) and MELODY (strom 3) instances. gruppe: bass|melodie. aktion: '
      + 'liste (find factory/own patches by regex, e.g. filter "Leads/Acidofil"; no gruppe needed; a patch the studio reports under another name is found by both and shows that name as a third column, e.g. Keys/Soft Suitcase = Softsuit; lade takes either), zeige (current values, optional regex filter), lade (load a patch by name, e.g. "Chords/Minor Chord Retro Stab"), '
      + 'setze (werte {NAME: number}; non-continuous parameters reload the state = audible click; with ab (jetzt|schlag|takt|phrase) or ab_beat (a core beat) the set is queued and the host reloads at that beat, so pick a silent beat: the reload cuts sounding notes; the answer gives ab_beat and ab_takt), fahre (parameter, ziel, sekunden, optional von: stepless fade, e.g. volume -12 over 15 s from -40), '
      + 'speichere (save the running sound under name [a-z0-9_-]{1,32}), hoere (play a note directly on the host: note 0..127, dauer seconds). '
      + 'If the instance plays Cypher Modular (our own synth, see instrumente) instead of Surge: params (Knob 1..64 with value 0..1 and the knob names from the graph, e.g. "Knob 1": "Cutoff"; free like zeige) '
      + 'and param (name "Knob 1".."Knob 8", wert 0..1, set at once, smoothed 20 ms in the synth); the Surge actions do not apply there. '
      + 'If the host plays a foreign plugin instrument (instrumente bass/melodie "plugin", e.g. Vital): every action except liste is refused kein_surge (409); use plugins parameter/param with gruppe. '
      + 'lade also accepts a whole line of liste (source, tab, path: the source column is dropped); when an instrument graph sits on that stream (erz/2 bass, erz/3 melodie) the patch loads but is not heard, and the answer says so in hinweise (take the graph off with graph). An unknown aktion is refused with the list of the valid ones. Blend with fahre, never hard-set volume while playing. The role names of a Strudel pattern on these streams (cutoff, reso, drive, lpenv, pos ...) already move Surge through the CC table of the host (7-bit steps, no sample accuracy per note); a CC value is sticky and the last writer wins, so do not fahre a parameter the pattern names at the same time, and a role the pattern stops naming stays at its last value until a patch load. Writing actions are refused while Stop Cypher is set or AUTO of that instance is off; zeige and liste are free. Values must not start with "-".'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      gruppe: { type: 'string', enum: ['bass', 'melodie'], description: 'required except for liste' },
      aktion: { type: 'string', enum: ['liste', 'zeige', 'lade', 'setze', 'fahre', 'speichere', 'hoere', 'params', 'param'] },
      name: { type: 'string', description: 'lade: patch name or path; speichere: [a-z0-9_-]{1,32}; param: "Knob 1".."Knob 8"' },
      wert: { type: 'number', minimum: 0, maximum: 1, description: 'param: knob position 0..1' },
      werte: { type: 'object', additionalProperties: { type: 'number' }, description: 'setze: {PARAMETER: number}' },
      ab: { type: 'string', enum: ['jetzt', 'schlag', 'takt', 'phrase'], description: 'setze: reload at this grid point (ab_beat wins when both are given)' },
      ab_beat: { type: 'number', description: 'setze: reload at this core beat' },
      parameter: { type: 'string', description: 'fahre: continuous Surge parameter, e.g. volume, a_filter1_cutoff' },
      ziel: { type: 'number' }, sekunden: { type: 'number', minimum: 0, maximum: 600 }, von: { type: 'number' },
      filter: { type: 'string', description: 'regex for zeige / liste' },
      note: { type: 'integer', minimum: 0, maximum: 127 }, dauer: { type: 'number', description: 'hoere: seconds' } } },
    lauf: (p) => http('POST', '/klang', p) },
];
// W31 G2: warte carries the line of a far overdue voice (the page decides when)
// loop and pad live in hand_deck.ts (rollslip task 5), right after sprung where they were; a spread in the table literal loses the typing
export const WERKZEUGE_LIVE: Werkzeug[] = TABELLE_LIVE.flatMap((w) => (w.name === 'sprung' ? [w, ...WERKZEUGE_DECK] : [w]))
  .map((w) => (w.name === 'warte' ? mitGewissensruf(w) : w));

// Oscilloscope answer as compact text: figures first, then one line of block characters (peak per group of points, -60..0 dB).
export function osziText(j: Json): string {
  const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);
  const liste = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
  const kuerze = (xs: string[], max: number): string => (xs.length > max ? [...xs.slice(0, max), `+${xs.length - max} more`] : xs).join(', ');
  const einsaetze = liste(j.einsaetze).map((e) => `${num((e as Json).t_ms)} ms +${num((e as Json).db)} dB`);
  const klicks = liste(j.klick_verdacht).map((t) => `${num(t)} ms`);
  const verfuegbar = num(j.verfuegbar_ms), angefragt = num(j.angefragt_ms);
  const bpm = typeof j.bpm === 'number' ? ` (${j.bpm} BPM)` : '';
  const pump = typeof j.pumptiefe_db === 'number' ? `${j.pumptiefe_db} dB per beat${bpm}` : 'unknown (no tempo, or less than one beat of data)';
  const jeSchlag = liste(j.pump_je_schlag).map((b) => `${num((b as Json).tiefe_db)} dB at ${num((b as Json).min_pos)}`);
  const hoch = liste(j.huellkurve_max_db).map(num);
  const ZEICHEN = 60, STUFEN = '\u2581\u2582\u2583\u2584\u2585\u2586\u2587\u2588';
  let linie = '';
  for (let z = 0; z < Math.min(ZEICHEN, hoch.length); ++z) {
    const g = hoch.slice(Math.floor((z * hoch.length) / ZEICHEN), Math.max(Math.floor(((z + 1) * hoch.length) / ZEICHEN), Math.floor((z * hoch.length) / ZEICHEN) + 1));
    const m = Math.max(...g);
    linie += m <= -60 ? ' ' : STUFEN[Math.min(7, Math.floor(((m + 60) / 60) * 8))];
  }
  return [
    `Scope ${String(j.kanal)}, last ${Math.round(verfuegbar / 100) / 10} s${verfuegbar < angefragt ? ` (only ${verfuegbar} of ${angefragt} ms available)` : ''}, 1 ms envelope, no samples`,
    `Peak ${num(j.spitze_db)} dB at ${num(j.spitze_t_ms)} ms | RMS ${num(j.rms_db)} dB (-200 = silence)`,
    `Onsets (${einsaetze.length}): ${einsaetze.length ? kuerze(einsaetze, 12) : 'none'}`,
    `Pump depth: ${pump}`,
    ...(jeSchlag.length ? [`Pump per beat (oldest first, dip dB at position in beat 0..1): ${kuerze(jeSchlag, 16)}`] : []),
    `Click suspects (${klicks.length}): ${klicks.length ? kuerze(klicks, 10) : 'none'}`,
    `Envelope (peak, ${Math.round(verfuegbar / ZEICHEN)} ms per character, blank <= -60 dB, full block = 0 dB, right edge = now): ${linie}`,
  ].join('\n');
}
