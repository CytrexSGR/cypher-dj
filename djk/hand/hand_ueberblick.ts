// The hand tool `ueberblick` (wave 25): what the studio holds right now, in one read-only call, so a new session does not have to be told to look.
// It reads routes the page server already has (GET /lage /strudel /graphen /graph/plaetze /proj/routing /maschine/stand /loopdeck/stand
// /mitschnitt/stand /pegel /kits /loops /bestand, and the two reading POSTs /presets/suche and /klang liste); it adds no route and writes nothing.
// A route that does not answer is named under fehlt and its section is left out; every field is only there when it says something.
import { type Json, http, isObj, SEITE, INSTANZ, type Werkzeug, PLACE_STRIPS, PLACE_LETTERS, PLACES, BUS_PATHS, SEND_NUMBERS, LETTERS_TO, STRIPS_LIST, PLACES_WORD } from './hand_core.ts';
import { ALLE_STROEME, BK_STROEME } from '../contract/streams.ts';
import { gewissenFeld } from './hand_gewissen.ts';
import { langText } from './commands_help.ts';
import { withTitles, type GraphName } from './hand_graph_names.ts';

// color/art 0..5 (DEVICES.md): the names the human sees on the Colour FX
const FARB_EFFEKTE = ['FILTER', 'SPACE', 'DUB ECHO', 'SWEEP', 'NOISE', 'CRUSH'];   // names only; the chosen kind is read from color/art
const SURGE_GRUPPE: Readonly<Record<number, string>> = { 2: 'bass', 3: 'melodie' };
const KITS_MAX = 20;
const STILL_DB = -90;   // the level the hand treats as silence (pegel nur_hoerbar)

type Quelle = Json | unknown[] | null;
export interface Quellen {
  lage: Quelle; strudel: Record<number, Quelle>; graphen: Quelle; graphPlaetze: Quelle; routing: Quelle; maschine: Quelle; loopdeck: Quelle; mitschnitt: Quelle;
  pegel: Quelle; kits: Quelle; loops: Quelle; bestand: Quelle; presets: Quelle; klang: Quelle;
  gewissen?: Quelle;   // GET /gewissen (wave 26); absent or null leaves the field out and is no fault
}

const liste = (x: unknown): unknown[] | null => (Array.isArray(x) ? x : null);
const obj = (x: unknown): Json | null => (isObj(x) ? x : null);
const text = (x: unknown): string | undefined => (typeof x === 'string' && x !== '' ? x : undefined);

// The MIDI target a Surge stream announces (djk-start: streams 2 and 3 run with INSTR=1 on midi:1:1 and midi:2:1); a Baukasten stream announces STROM_MIDI_ZIEL
const SURGE_ZIEL: Readonly<Record<number, string>> = { 2: 'midi:1:1', 3: 'midi:2:1' };
const FADER_ZU_DB = -60;   // a fader or trim this low or lower holds the sound back
const TRIM_WEIT_DB = 6;    // a trim this far from 0 is worth a word
const regler = (lage: Json | null, pfad: string): number | undefined => { const w = obj(lage?.regler)?.[pfad]; return typeof w === 'number' ? w : undefined; };

// one stream. The kind comes from what the routes prove: a graph loaded into erz/<n> (graphen.geladen) says baukasten whatever the MIDI target is; the
// heartbeat target (ziel, as /strudel answers it) says kit, midi or the Surge sound of 2 and 3. A target of null with an answering route is no generator.
function stromEintrag(strom: number, studio: Json | undefined, strudel: Json | null, klang: Json | undefined, geladen: Json | null, graphArt: Map<string, string> | null, pegel: Json | null, lage: Json | null): Json {
  const z = text(strudel?.ziel);
  const graph = text(geladen?.[`erz/${strom}`]);
  const e: Json = { strom, kanal: `erz/${strom}` };
  const keinErzeuger = (BK_STROEME as readonly number[]).includes(strom) ? studio === undefined : (strudel !== null && z === undefined);
  if (keinErzeuger) e.erzeuger = false;
  if (z !== undefined) e.ziel = z;
  let spielt_mit: string | null | undefined;
  if (z?.startsWith('kit:')) {
    const kit = z.slice(4);
    e.art = 'kit'; e.name = kit; e.rolle = 'drums'; spielt_mit = 's()';
    if (kit.includes('+')) e.kit_teile = kit.split('+');   // wave 31 S3: a composite kit names its parts; kits {aktion: "zeige", name} lists their sounds
  }
  else if (graph !== undefined) {
    e.art = 'baukasten'; e.graph = graph;
    if (graphArt?.get(graph) === 'effekt') { e.graph_art = 'effekt'; spielt_mit = null; } else spielt_mit = 'note()';
  } else if (geladen !== null && (BK_STROEME as readonly number[]).includes(strom) && !keinErzeuger && !z?.startsWith('bk:')) {
    // a Baukasten stream is the Baukasten whatever MIDI target it announces; with the graph list known and no graph in erz/<n> it carries no instrument (wave 26)
    e.art = 'keins'; spielt_mit = null;
  } else if (z !== undefined && SURGE_ZIEL[strom] === z && obj(studio?.instrument)?.art === 'plugin') {
    // the bass or melody host plays a foreign plugin instrument (instrumente bass/melodie plugin): the stream says so and names it
    e.art = 'plugin'; e.rolle = SURGE_GRUPPE[strom]; spielt_mit = 'note()';
    const n = text(obj(studio?.instrument)?.name); if (n !== undefined) e.instrument = n;
  } else if (z !== undefined && SURGE_ZIEL[strom] === z) {
    e.art = 'surge'; e.rolle = SURGE_GRUPPE[strom]; spielt_mit = 'note()';
    const k = text(klang?.[SURGE_GRUPPE[strom]]); if (k !== undefined) e.klang = k;
  } else if (z?.startsWith('midi:')) { e.art = 'midi'; e.name = z.slice(5); spielt_mit = 'note()'; }
  else if (z?.startsWith('bk:')) { e.art = 'baukasten'; e.graph = z.slice(3); spielt_mit = 'note()'; }
  if (spielt_mit !== undefined) e.spielt_mit = spielt_mit;
  if (studio !== undefined) {
    e.autonom = studio.autonom !== false;
    const von = text(studio.von); if (von !== undefined) e.von = von;
    const bez = text(studio.bezeichnung); if (bez !== undefined) e.bezeichnung = bez;
    e.muster = typeof studio.text_kurz === 'string' && !/^\s*(silence)?\s*;?\s*$/.test(studio.text_kurz);   // an empty text and `silence` play nothing
  }
  const fader = regler(lage, `erz/${strom}/fader`); if (fader !== undefined) e.fader_db = fader;
  const trim = regler(lage, `erz/${strom}/trim`); if (trim !== undefined && trim !== 0) e.trim_db = trim;
  // pegel strom/<n> is the output BEFORE the fader and the strip: a signal here is not yet sound in the room
  const k = obj(pegel?.[`strom/${strom}`]);
  if (pegel !== null) { e.signal_vor_fader = k !== null && Number(k.max_db) > STILL_DB; if (k !== null && typeof k.max_db === 'number') e.spitze_db = k.max_db; }
  return e;
}

// W31 G6: a closed container strip holds back the WHOLE place (the module of a Strudel place included), so the hint says what opens it. Every place type
// opens as a ramp without a hearing check (owner decision 2026-12-16). The type table is containerFrei (ui/hand_operation.ts).
export const OEFFNEN_DB = -8, OEFFNEN_TAKTE = 4;
export function streifenZuHinweis(buchstabe: string, streifen: string, typ: string, db: number): string {
  const kopf = `place ${buchstabe}: fader at ${db} dB holds the sound back`;
  const ruf = `regler ${streifen}/fader ${OEFFNEN_DB} ${OEFFNEN_TAKTE}`;
  if (typ === 'strudel' || typ === 'leer' || typ === 'loops' || typ === 'stems' || typ === 'maschine') {
    return `${kopf}: its whole ${typ === 'leer' ? 'empty' : typ === 'maschine' ? 'machine' : typ} place is silent while the strip is closed. Open it as a ramp, e.g. ${ruf} (to ${OEFFNEN_DB} dB over ${OEFFNEN_TAKTE} bars), and set the level the mix needs after`;
  }
  if (typ === 'seq') return `${kopf}: a SEQ deck opens as a ramp, e.g. ${ruf}, no hearing check needed`;
  return `${kopf}: open the strip as a ramp, e.g. ${ruf}; no hearing check is needed`;
}

export function baueUeberblick(q: Quellen): Json {
  const aus: Json = {};
  const fehlt: Json[] = [];
  const hinweise: string[] = [];
  const lage = obj(q.lage), graphen = obj(q.graphen), pegel = obj(obj(q.pegel)?.kanaele);
  // `geladen` is the kern's picture (console strips and stream instruments); `belegt` (wave 26) adds the effect inserts of the stream channels, so a stream on an effect graph is seen
  const belegt = obj(graphen?.belegt);
  const geladen = graphen === null ? null : { ...(obj(graphen.geladen) ?? {}), ...Object.fromEntries(Object.entries(belegt ?? {}).filter(([, v]) => text(obj(v)?.graph) !== undefined).map(([k, v]) => [k, text(obj(v)?.graph)])) };
  const graphArt = graphen !== null && liste(graphen.graphen) !== null
    ? new Map((graphen.graphen as unknown[]).filter(isObj).map((g) => [String(g.name), String(g.art)] as [string, string])) : null;

  // clock, Stop Cypher, project, mix recorder
  const routing = obj(q.routing);
  const uhr: Json = {}, ki = obj(lage?.ki), lu = obj(lage?.uhr);
  if (lu && typeof lu.bpm === 'number') uhr.bpm = lu.bpm;
  if (lu && typeof lu.takt === 'number') uhr.takt = lu.takt;
  if (Array.isArray(lage?.taktart)) uhr.taktart = lage.taktart; else if (lage !== null) uhr.taktart = [4, 4];
  if (lu && typeof lu.laeuft === 'boolean') uhr.laeuft = lu.laeuft;
  if (Object.keys(uhr).length > 0) aus.uhr = uhr;
  if (ki && typeof ki.gestoppt === 'boolean') { aus.ki = { gestoppt: ki.gestoppt }; if (ki.gestoppt) hinweise.push('Stop Cypher is set: my writes are held until the human releases it'); }
  const slug = text(routing?.slug); if (slug !== undefined) aus.projekt = slug;
  const mit = obj(q.mitschnitt);
  if (mit?.laeuft === true) aus.aufnahme = { laeuft: true, ...(typeof mit.sekunden === 'number' ? { sekunden: mit.sekunden } : {}) };

  // the eight streams: the capacity is fixed, what each one holds is read
  const stroeme: Json = { ids: [...ALLE_STROEME], hinweis: `${ALLE_STROEME.length} Strudel streams in all, there is no ninth: merge two parts into one stream or use the SEQ deck and the loop player` };
  if (lage !== null) {
    const studio = obj(lage.studio), klang = obj(studio?.klang) ?? undefined;
    const nachNr = new Map((liste(studio?.stroeme) ?? []).filter(isObj).map((s) => [Number(s.strom), s] as [number, Json]));
    const eintraege = ALLE_STROEME.map((n) => stromEintrag(n, nachNr.get(n), obj(q.strudel[n]), klang, geladen, graphArt, pegel, lage));
    stroeme.liste = eintraege;
    const ohne = ALLE_STROEME.filter((n) => !nachNr.has(n));
    if (ohne.length > 0) stroeme.ohne_erzeuger = ohne;
    const ohneInstrument = eintraege.filter((e) => e.art === 'keins').map((e) => e.strom as number);
    if (ohneInstrument.length > 0) hinweise.push(`${ohneInstrument.length > 1 ? 'streams' : 'stream'} ${ohneInstrument.join(', ')} ${ohneInstrument.length > 1 ? 'carry' : 'carries'} no instrument: load one with graph {kanal: "erz/${ohneInstrument[0]}", name}; graphen lists them`);
    for (const e of eintraege) {
      const n = e.strom as number;
      if (e.erzeuger === false) fehlt.push({ was: `stream ${n}: no generator`, startet: (BK_STROEME as readonly number[]).includes(n) ? 'djk/start/djk-stroeme (the Baukasten generator, streams 5 6 7 9 10)' : 'the Surge or kit generator of this stream (djk-start)' });
      if (e.graph_art === 'effekt') hinweise.push(`stream ${n} sits on the effect graph ${String(e.graph)}: an instrument pattern stays silent there`);
      if (e.autonom === false && e.muster === true) hinweise.push(`stream ${n}: AUTO is off and a pattern plays, the human holds it and my writes are refused`);
      if (typeof e.spitze_db === 'number' && e.spitze_db > 0) hinweise.push(`stream ${n} reads ${e.spitze_db} dBFS before the fader: above 0`);
      if (typeof e.fader_db === 'number' && e.fader_db <= FADER_ZU_DB) hinweise.push(`stream ${n}: fader at ${e.fader_db} dB holds the sound back`);
      if (typeof e.trim_db === 'number' && Math.abs(e.trim_db) >= TRIM_WEIT_DB) hinweise.push(`stream ${n}: trim ${e.trim_db} dB is far from 0`);
    }
  }
  aus.stroeme = stroeme;
  const gewissen = gewissenFeld(q.gewissen); if (gewissen !== null) aus.gewissen = gewissen;   // the counter per voice: only when a stream is due

  // the places of the console and what sits in them; the strip level (pegel deck/<n>, pad/<n>) is AFTER the fader, so it is what the place really sounds
  const stripSignal = (i: number): boolean | undefined => (pegel === null ? undefined : Number(obj(pegel[PLACE_STRIPS[i]])?.max_db) > STILL_DB);
  const maschine = obj(q.maschine);
  const player = obj(obj(q.loopdeck)?.player);
  const maschinenTyp = new Map<number, string>(Object.entries(maschine ?? {}).filter(([, v]) => isObj(v)).map(([k, v]) => [Number(k), String((v as Json).typ)]));
  if (lage !== null) {
    const p = liste(lage.plaetze);
    if (p === null) aus.plaetze_hinweis = 'no live project is open: the places belong to the live project (live_oeffnen)';
    else aus.plaetze = p.filter(isObj).slice(0, PLACES).map((x, i) => {
      const e: Json = { platz: PLACE_LETTERS[i], streifen: PLACE_STRIPS[i], typ: x.typ };
      if (x.typ === 'maschine' && maschinenTyp.has(i + 1)) e.inhalt = maschinenTyp.get(i + 1);
      const fader = regler(lage, `${PLACE_STRIPS[i]}/fader`); if (fader !== undefined) e.fader_db = fader;
      const trim = regler(lage, `${PLACE_STRIPS[i]}/trim`); if (trim !== undefined && trim !== 0) e.trim_db = trim;
      const sig = stripSignal(i); if (sig !== undefined) e.signal = sig;
      if (typeof e.fader_db === 'number' && e.fader_db <= FADER_ZU_DB) hinweise.push(streifenZuHinweis(PLACE_LETTERS[i], PLACE_STRIPS[i], String(x.typ), e.fader_db));
      if (typeof e.trim_db === 'number' && Math.abs(e.trim_db) >= TRIM_WEIT_DB) hinweise.push(`place ${PLACE_LETTERS[i]}: trim ${e.trim_db} dB is far from 0`);
      return e;
    });
  }
  const signalVonPlatz = (n: number | undefined): Json => { const s = n !== undefined ? stripSignal(n - 1) : undefined; return s === undefined ? {} : { signal: s }; };
  if (maschine !== null) {
    const m = [...maschinenTyp].map(([k, typ]) => ({ platz: PLACE_LETTERS[k - 1], typ, ...signalVonPlatz(k) }));
    if (m.length > 0) aus.maschinen = m;
  }
  if (player !== null) {
    const tracks = (liste(player.tracks) ?? []).filter(isObj);
    const cells = tracks.flatMap((t) => liste(t.zellen) ?? []);
    const np = typeof player.place === 'number' ? player.place : undefined;
    aus.loopplayer = { ...(np !== undefined ? { platz: PLACE_LETTERS[np - 1] } : {}), tracks: tracks.length,
      zellen: cells.filter((c) => c !== null).length, von: cells.length, ...signalVonPlatz(np) };
  }
  // effects: the send returns that carry a graph, which stream sends into which return, the Colour FX kind that is chosen now
  const effekte: Json = {};
  const sl = liste(obj(q.graphPlaetze)?.plaetze);
  if (sl !== null) {
    const rueck = sl.filter(isObj).filter((s) => /^fx\//.test(String(s.id)));
    if (rueck.length > 0) effekte.rueckwege = rueck.map((s) => ({ id: String(s.id), ...(text(s.graph) !== undefined ? { graph: String(s.graph), art: graphArt?.get(String(s.graph)) ?? 'effekt' } : { frei: true }) }));
  }
  if (lage !== null) {
    const sendet: Record<string, number[]> = {};
    for (const n of ALLE_STROEME) { const r = SEND_NUMBERS.filter((k) => { const w = regler(lage, `erz/${n}/send/${k}`); return w !== undefined && w !== -200; }); if (r.length > 0) sendet[`strom/${n}`] = r; }
    if (Object.keys(sendet).length > 0) effekte.sendet = sendet;
    const art = regler(lage, 'color/art') ?? 0;
    const eigen: Record<string, string> = {};   // channels with an own colour type (<k>/color/art >= 0); the others follow the global one
    for (const k of [...PLACE_STRIPS, ...BUS_PATHS, ...ALLE_STROEME.map((n) => `erz/${n}`)]) {
      const w = regler(lage, `${k}/color/art`);
      if (w !== undefined && w >= 0) eigen[k] = FARB_EFFEKTE[w] ?? String(w);
    }
    effekte.farb_effekt = { art, name: FARB_EFFEKTE[art] ?? String(art), alle: FARB_EFFEKTE, ...(Object.keys(eigen).length > 0 ? { eigen } : {}) };
  }
  if (Object.keys(effekte).length > 0) aus.effekte = effekte;

  // graphs: which place carries one, how many places are free (the counts sit under vorrat)
  if (graphen !== null && sl !== null) {
    aus.graphen = {
      belegt: Object.fromEntries(sl.filter(isObj).filter((s) => text(s.graph) !== undefined).map((s) => [String(s.id), String(s.graph)])),
      frei: sl.filter(isObj).filter((s) => text(s.graph) === undefined).length, werkzeug: 'graph_plaetze' };
  }

  // stock: the counts, each with the tool that lists it
  const b: Json = {};
  const bestand = liste(q.bestand); if (bestand !== null) b.tracks = { n: bestand.length, werkzeug: 'bestand' };
  const loops = liste(q.loops);
  if (loops !== null) { const still = loops.filter((l) => isObj(l) && l.still === true).length; b.loops = { n: loops.length, ...(still > 0 ? { still } : {}), werkzeug: 'loops' }; }
  const kits = liste(obj(q.kits)?.kits); if (kits !== null) b.kits = { n: kits.length, namen: kits.filter(isObj).map((k) => String(k.name)).slice(0, KITS_MAX), werkzeug: 'kits' };
  if (graphArt !== null) { const n: Record<string, number> = {}; for (const a of graphArt.values()) n[a] = (n[a] ?? 0) + 1; b.graphen = { ...n, werkzeug: 'graphen' }; }
  const presets = obj(q.presets); if (presets !== null && typeof presets.gesamt === 'number') b.presets = { n: presets.gesamt, werkzeug: 'presets_suchen' };
  const klangListe = obj(q.klang);
  if (klangListe !== null && typeof klangListe.text === 'string') {
    b.surge_patches = { n: klangListe.text.split('\n').filter((z) => z.trim() !== '').length, ...(klangListe.abgeschnitten === true ? { mindestens: true } : {}), werkzeug: 'klang (aktion liste)' };
  }
  if (Object.keys(b).length > 0) aus.vorrat = b;

  const namen: [string, Quelle][] = [['lage', q.lage], ['graphen', q.graphen], ['graph_plaetze', q.graphPlaetze], ['proj_routing', q.routing], ['maschine', q.maschine], ['loopdeck', q.loopdeck],
    ['mitschnitt', q.mitschnitt], ['pegel', q.pegel], ['kits', q.kits], ['loops', q.loops], ['bestand', q.bestand], ['presets', q.presets], ['klang', q.klang]];
  for (const [n, v] of namen) if (v === null) fehlt.push({ was: `route ${n} did not answer`, startet: 'the page server (check lage)' });
  if (ALLE_STROEME.every((n) => q.strudel[n] === null || q.strudel[n] === undefined)) fehlt.push({ was: 'route strudel did not answer', startet: 'the page server (check lage)' });
  if (fehlt.length > 0) aus.fehlt = fehlt;
  if (hinweise.length > 0) aus.hinweise = hinweise;
  aus.weiter = 'skills: djk-live to play over streams and decks, djk-jam for a jam that becomes a song, djk-production, djk-craft for what to play, djk-measure before you say how something sounds, djk-set for library, USB stick and broadcast, djk-release to hand a finished track out, djk-stage for the visual stage; tools: lage, studio, graph_plaetze, bestand_karte';
  return withTitles('ueberblick', aus, (graphen !== null && liste(graphen.graphen) !== null ? graphen.graphen : []) as GraphName[]);   // the title beside every graph id
}

// a route that answers with an error or not at all is null, never a thrown error
// `netz` counts the routes that did not answer at all (the connection failed, as against an answer with an error status): when every route is of that
// kind the studio is switched off (finding 7), and `studioAus` says so in one line instead of one line per route.
async function lies(methode: 'GET' | 'POST', pfad: string, daten?: Json, netz?: { n: number }): Promise<Quelle> {
  try { const r = await http(methode, pfad, daten); return r.code < 400 ? r.j : null; } catch { if (netz) netz.n++; return null; }
}
export function studioAus(seite = SEITE, instanz = INSTANZ): Json {
  const start = instanz ? `djk-start --instanz ${instanz}` : 'djk-start';
  return { studio: 'aus', text: `The studio is off (the page server at ${seite} does not answer). Start it with ${start}, then call ueberblick again.` };
}

export const WERKZEUGE_UEBERBLICK: Werkzeug[] = [
  { name: 'ueberblick', description: langText('ueberblick',
      'Read this once at the start of a session, before anything else: what the studio holds right now, in one read-only call (it changes nothing).',
      'Read this once at the start of a session, before anything else: what the studio holds right now, in one read-only call (it changes nothing). '
      + 'stroeme: the Strudel streams 1, 2, 3, 5, 6, 7, 9, 10 (eight in all, there is no ninth), each with kanal, kind (kit, surge, plugin, baukasten, midi, keins; plugin = the bass or melody host plays a foreign plugin instrument, instrument says which, e.g. Vital), name or graph (a drum stream on a composite kit says kit_teile, the parts of techno+rec: kits {aktion: zeige, name: "techno+rec"} lists their sounds), the pattern kind to write (spielt_mit), who holds it (autonom false = the human holds it, my writes are refused), whether it plays something (muster, false for silence or an empty text), fader_db and trim_db, and signal_vor_fader: the output BEFORE the fader over the last 3 s, so true is not yet sound in the room and false can be a pattern that rarely plays. A Baukasten stream without a graph says art keins and spielt_mit null (one hint names them all: it carries no instrument, load one with graph); a stream without generator says erzeuger false (and appears under fehlt with what starts it); a stream on an effect graph says graph_art effekt (an instrument pattern stays silent there). '
      + 'plaetze: the ' + PLACES_WORD + ' DJ places ' + LETTERS_TO + ' (strips ' + STRIPS_LIST + ') with typ, inhalt, fader_db, trim_db when not 0, and signal (the strip AFTER its fader, that one is what the place sounds); maschinen and loopplayer (the loop player, always there beside the places: its place, tracks, filled cells zellen of von) carry the signal of their place. '
      + 'gewissen {hoechster: {strom, rolle, takte_alt, gewissen, urteil}, faellige}: only when a stream has held the same material long enough to be due (the counter per voice, tool gewissen); set_watch in it: one line of the set watch, only while something is over its line (too much at once, a trick too often, no rest, one key too long). '
      + 'effekte: send returns with graph and kind, which stream sends where, the Colour FX kind chosen now. graphen: which place carries a graph. vorrat: counts of tracks, loops, kits, graphs, presets and Surge sounds, each with the tool that lists it. '
      + 'hinweise: what to know before the first note (Stop Cypher, AUTO off with a pattern, a trim far from 0, a level above 0 dBFS, a closed fader). fehlt: what did not answer or does not run, and what starts it. weiter names the skills. Only fields that say something are present.'),
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    aktion: () => 'liste',
    lauf: async () => {
      const netz = { n: 0 };
      const l = (m: 'GET' | 'POST', p: string, d?: Json): Promise<Quelle> => lies(m, p, d, netz);
      const [lage, graphen, graphPlaetze, routing, maschine, loopdeck, mitschnitt, pegel, kits, loops, bestand, presets, klang, gewissen, ...strudel] = await Promise.all([
        l('GET', '/lage'), l('GET', '/graphen'), l('GET', '/graph/plaetze'), l('GET', '/proj/routing'), l('GET', '/maschine/stand'), l('GET', '/loopdeck/stand'),
        l('GET', '/mitschnitt/stand'), l('GET', '/pegel?sek=3'), l('GET', '/kits'), l('GET', '/loops'), l('GET', '/bestand'),
        l('POST', '/presets/suche', { grenze: 1 }), l('POST', '/klang', { aktion: 'liste' }), l('GET', '/gewissen'),
        ...ALLE_STROEME.map((n) => l('GET', `/strudel?strom=${n}`)),
      ]);
      if (netz.n === 14 + ALLE_STROEME.length) return { code: 200, j: studioAus() };   // every route failed to connect: the studio is off
      return { code: 200, j: baueUeberblick({ lage, graphen, graphPlaetze, routing, maschine, loopdeck, mitschnitt, pegel, kits, loops, bestand, presets, klang, gewissen,
        strudel: Object.fromEntries(ALLE_STROEME.map((n, i) => [n, strudel[i]])) }) };
    } },
];
