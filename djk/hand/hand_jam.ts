// Tool `jam` (studio jam stage 1, task D1): one tool for jamming in a workbench module of STUDIO. Spec 6.1, routes I-S of the plan.
// The jam routes (GET /proj/jam, POST /proj/jam/*) are the page server's; creating a module, tracks and tempo go through the existing
// project routes (/proj/neu, /proj/aendern with the commands werkbank_spur_neu, spur_aendern, tempo_setzen) and the transport through /proj/transport.
// Moved unchanged out of hand.ts: not true here (new file); the phrase is the key by which tests/support/hand_source.mjs picks up the tool files.
import { type Json, http, mitRev, fehlerAntwort, type Werkzeug } from './hand_core.ts';
import { langText } from './commands_help.ts';

type Antwort = { code: number; j: Json };

const MAX_SPUREN = 8;
const ARGUMENTE = ['neu', 'tempo', 'vorlage', 'spur', 'instrument', 'name', 'muster', 'bezeichnung', 'ueberschreiben', 'stumm', 'szene', 'sichern', 'loeschen', 'start', 'stopp', 'nach_produktion', 'zurueck', 'take', 'takes', 'szenen', 'takte', 'schritte', 'pruefen'];
const KEIN_MODUL = 'no module is open: create one with jam {neu: "<name>"} (a workbench module for jamming)';
const KEIN_TAKE = 'a take exists once the transport has played with the jam open: start it with jam {start: true} and play (a take also counts while it runs); jam {takes: true} lists the takes';
const HINWEIS_ENTWURF = 'The module is still open and keeps playing. Open the draft with proj_oeffnen {slug}: opening switches the project and silences the jam, so say so first and wait for a word.';
// One sentence per reason code of ohne_ziel_gruende: what is missing and the next step (the server's own texts name the track)
const GRUND_SATZ: Record<string, string> = {
  kein_send: 'the track has no send to a hall or delay return, so the effect cannot sound (a workbench module has no returns of its own); give the track a send to a hall or delay return in the mixer, then write the pattern again',
  kein_kit_parameter: 'per-note sample settings play only on live streams; set pitch, start, end, envelope and choke on the sound (kits klang_einstellen) or cut the sample into pads',
  kein_knopf: 'the instrument of the track has no knob for this control (the hinweise name the roles it has and the closest one); use .k<n> for a knob by number, or another instrument',
  kein_filter: 'the track has no filter knob that the text can drive (RB-338 tracks and Baukasten graphs with a Cutoff or Resonance knob have one); use such a track or instrument',
};
const HINWEIS_FAHRTEN = 'The list hinweise names rides that were thinned, dropped or not recorded: tell the person.';
const ungueltig = (text: string): Antwort => fehlerAntwort(400, 'argument_ungueltig', text);

const istText = (x: unknown): x is string => typeof x === 'string' && x.trim() !== '';
const istSpurNr = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 1;

// The instrument text of the tool as the device of a project command: bk:<graph>, kit:<name>, rb338, surge[:<patch>], ext:<device> (hardware)
export function geraetVon(text: unknown): { geraet: Json; name: string } | null {
  if (typeof text !== 'string') return null;
  if (text.startsWith('ext:') && text.length > 4) return { geraet: { art: 'external', device: text.slice(4), parameter: {} }, name: text.slice(4) };
  if (text === 'rb338') return { geraet: { art: 'intern', name: 'rb338' }, name: 'RB338' };
  if (text === 'surge') return { geraet: { art: 'wirt', name: 'surge' }, name: 'Surge' };
  const m = /^(bk|kit|surge):(.+)$/.exec(text);
  if (!m || m[2].trim() === '') return null;
  const wert = m[2];
  if (m[1] === 'bk') return { geraet: { art: 'intern', name: 'bk', graph: wert }, name: wert };
  if (m[1] === 'kit') return { geraet: { art: 'intern', name: 'kit', kit: wert }, name: wert };
  return { geraet: { art: 'wirt', name: 'surge', patch: wert }, name: wert.split('/').pop() || 'Surge' };
}

// An entry of `szenen`: a scene name, or {szene: name, takte: 1..64} with no other key
function szenenEintrag(e: unknown): boolean {
  if (istText(e)) return true;
  if (typeof e !== 'object' || e === null || Array.isArray(e)) return false;
  const o = e as Record<string, unknown>;
  return Object.keys(o).every((x) => x === 'szene' || x === 'takte') && istText(o.szene)
    && typeof o.takte === 'number' && Number.isInteger(o.takte) && o.takte >= 1 && o.takte <= 64;
}

// Shape of the call before anything is read or sent. The groups: neu (+ tempo, vorlage) | spur (+ instrument, name, muster/stumm, ...) | szene | start | stopp.
function pruefe(p: Json): Antwort | null {
  const fremd = Object.keys(p).filter((k) => !ARGUMENTE.includes(k));
  if (fremd.length) return ungueltig(`unknown argument ${fremd.join(', ')}`);
  const schalter = (k: string): boolean | Antwort => {
    if (p[k] === undefined || p[k] === false) return false;
    return p[k] === true ? true : ungueltig(`${k}: true expected`);
  };
  const takes = schalter('takes'), produktion = schalter('nach_produktion'), schritte = schalter('schritte'), pruefen = schalter('pruefen');
  for (const x of [takes, produktion, schritte, pruefen]) if (typeof x !== 'boolean') return x;
  const start = schalter('start'), stopp = schalter('stopp'), sichern = schalter('sichern'), loeschen = schalter('loeschen');
  for (const x of [start, stopp, sichern, loeschen]) if (typeof x !== 'boolean') return x;
  if (p.stumm !== undefined && typeof p.stumm !== 'boolean') return ungueltig('stumm: true or false expected');
  if (p.ueberschreiben !== undefined && typeof p.ueberschreiben !== 'boolean') return ungueltig('ueberschreiben: true or false expected');
  for (const k of ['neu', 'vorlage', 'instrument', 'name', 'muster', 'bezeichnung', 'szene'] as const) {
    if (p[k] !== undefined && !istText(p[k])) return ungueltig(`${k}: text expected`);
  }
  if (p.spur !== undefined && !istSpurNr(p.spur)) return ungueltig('spur: a track number from 1 to 8 expected');
  if (p.tempo !== undefined && (typeof p.tempo !== 'number' || !Number.isFinite(p.tempo))) return ungueltig('tempo: a number (BPM) expected');
  if (p.take !== undefined && (typeof p.take !== 'number' || !Number.isInteger(p.take) || p.take < 1)) return ungueltig('take: a whole number from 1 expected');
  if (p.szenen !== undefined && (!Array.isArray(p.szenen) || p.szenen.length === 0 || !p.szenen.every(szenenEintrag))) {
    return ungueltig('szenen: a list of scene names or {szene, takte} (takte 1 to 64), at least one, expected');
  }
  if (p.takte !== undefined && (typeof p.takte !== 'number' || !Number.isInteger(p.takte) || p.takte < 1 || p.takte > 64)) return ungueltig('takte: a whole number from 1 to 64 expected');
  if (p.zurueck !== undefined && (typeof p.zurueck !== 'number' || !Number.isInteger(p.zurueck) || p.zurueck < 1)) return ungueltig('zurueck: a bar number (whole number from 1) expected');
  const zurueck = p.zurueck !== undefined;
  const gruppen = [p.neu !== undefined, p.spur !== undefined, p.szene !== undefined, start, stopp, takes, schritte, produktion, zurueck].filter(Boolean).length;
  if (gruppen > 1) return ungueltig('one thing per call: neu, spur, szene, start, stopp, takes, schritte, nach_produktion or zurueck');
  if (gruppen === 0) return ungueltig('nothing to do: give neu, spur, szene, start, stopp, takes, schritte, nach_produktion or zurueck (jam {} reads the module)');
  if (p.take !== undefined && !produktion && !zurueck) return ungueltig('take belongs to nach_produktion or zurueck');
  if ((p.szenen !== undefined || p.takte !== undefined) && !produktion) return ungueltig('szenen and takte belong to nach_produktion');
  if (p.take !== undefined && p.szenen !== undefined) return ungueltig('take or szenen, not both');
  if (p.takte !== undefined && p.szenen === undefined) return ungueltig('takte belongs to szenen');
  if ((p.tempo !== undefined || p.vorlage !== undefined) && p.neu === undefined) return ungueltig('tempo and vorlage belong to neu');
  if ((sichern || loeschen) && p.szene === undefined) return ungueltig('sichern and loeschen belong to szene');
  if (sichern && loeschen) return ungueltig('sichern and loeschen together');
  if (p.spur !== undefined) {
    if (p.instrument === undefined && p.muster === undefined && p.stumm === undefined) return ungueltig('spur: give instrument, muster or stumm');
    if (p.muster !== undefined && p.stumm !== undefined) return ungueltig('muster and stumm in one call: one step at a time');
    if (p.instrument !== undefined && geraetVon(p.instrument) === null) return ungueltig('instrument: bk:<graph>, kit:<name>, rb338, surge:<patch> or ext:<device> expected');
    if ((p.bezeichnung !== undefined || p.ueberschreiben !== undefined) && p.muster === undefined) return ungueltig('bezeichnung and ueberschreiben belong to muster');
    if (pruefen && p.muster === undefined) return ungueltig('pruefen belongs to muster');
    if (pruefen && p.instrument !== undefined) return ungueltig('pruefen writes nothing: not together with instrument (it would make the track)');
  } else if (['instrument', 'name', 'muster', 'bezeichnung', 'ueberschreiben', 'stumm', 'pruefen'].some((k) => p[k] !== undefined)) return ungueltig('instrument, name, muster, bezeichnung, pruefen and stumm need spur');
  return null;
}

// Refusals of the server read the same for the agent: no module names neu, a missing Surge host names the tool that starts it
function sprich(r: Antwort): Antwort {
  if (r.code < 400) return r;
  if (r.j.fehler === 'kein_modul') return fehlerAntwort(r.code, 'kein_modul', KEIN_MODUL);
  if (r.j.fehler === 'kein_take') return { code: r.code, j: { ...r.j, text: `${r.j.text ?? 'no such take'}; ${KEIN_TAKE}` } };
  if (r.j.fehler === 'wirt_fehlt') return { code: r.code, j: { ...r.j, text: `${r.j.text ?? 'the Surge host is not running'}; start it with instrumente {produktion}` } };
  return r;
}

// A pattern answer with ohne_ziel_gruende gets one sentence per field in ohne_ziel_saetze
function sprichZiele(r: Antwort): Antwort {
  const g = r.j.ohne_ziel_gruende;
  if (r.code >= 400 || typeof g !== 'object' || g === null) return r;
  const saetze = Object.entries(g as Record<string, string>).map(([feld, grund]) => `${feld}: ${GRUND_SATZ[grund] ?? grund}`);
  return saetze.length ? { code: r.code, j: { ...r.j, ohne_ziel_saetze: saetze } } : r;
}

// A stored text of a track that no longer evaluates: name the track by its number (the page's spur_id is not a tool argument)
async function zurueckSpur(r: Antwort): Promise<Antwort> {
  if (r.code < 400 || r.j.fehler !== 'muster_fehler' || typeof r.j.spur_id !== 'string') return r;
  const l = await lageLesen();
  const nr = 'fehler' in l ? undefined : l.spuren.findIndex((s) => s.spur_id === r.j.spur_id) + 1;
  return nr ? { code: r.code, j: { ...r.j, text: `${r.j.text ?? 'the stored text does not evaluate'} (track ${nr}); nothing was launched, rewrite that track with jam {spur: ${nr}, muster: ...}` } } : r;
}

type Spur = { spur_id: string; nr: number; name: string };
const spurenVon = (lage: Json): Spur[] => ((lage.spuren as Spur[] | undefined) ?? []).slice().sort((a, b) => a.nr - b.nr);

async function lageLesen(): Promise<{ r: Antwort; spuren: Spur[] } | { fehler: Antwort }> {
  const r = await http('GET', '/proj/jam');
  if (r.code >= 400) return { fehler: sprich(r) };
  if (r.j.modul === null || r.j.modul === undefined) return { fehler: fehlerAntwort(409, 'kein_modul', KEIN_MODUL) };
  return { r, spuren: spurenVon(r.j) };
}

function freierName(wunsch: string, spuren: Spur[]): string {
  const da = new Set(spuren.map((s) => s.name.toLowerCase()));
  const basis = wunsch.slice(0, 76);
  let name = basis;
  for (let i = 2; da.has(name.toLowerCase()); i++) name = `${basis} ${i}`;
  return name;
}

async function neuesModul(p: Json): Promise<Antwort> {
  const r = await http('POST', '/proj/neu', { name: p.neu, werkbank: true, ...(p.vorlage === undefined ? {} : { vorlage: p.vorlage }) });
  if (r.code >= 400 || p.tempo === undefined) return r;
  const t = await mitRev(typeof r.j.rev === 'number' ? { rev: r.j.rev } : {}, '/proj/aendern', { label: 'Tempo', befehle: [{ befehl: 'tempo_setzen', bpm: p.tempo }] });
  return t.code >= 400 ? { code: t.code, j: { ...t.j, modul_angelegt: r.j } } : { code: 200, j: { ...r.j, tempo_bpm: p.tempo } };
}

async function spurStufen(p: Json, spuren: Spur[]): Promise<Antwort> {
  const n = p.spur as number;
  let spurId = spuren[n - 1]?.spur_id;
  let angelegt: Json | undefined;
  if (p.instrument !== undefined) {
    const g = geraetVon(p.instrument)!;
    if (n > MAX_SPUREN || (n > spuren.length && spuren.length >= MAX_SPUREN)) {
      return fehlerAntwort(409, 'spur_voll', `a jam holds at most ${MAX_SPUREN} tracks; change the instrument of one of the tracks 1 to ${MAX_SPUREN} with jam {spur: n, instrument: ...}`);
    }
    if (n > spuren.length + 1) return ungueltig(`spur ${n}: the module has ${spuren.length} tracks, the next new one is track ${spuren.length + 1}`);
    const befehl = n === spuren.length + 1
      ? { befehl: 'werkbank_spur_neu', name: freierName(typeof p.name === 'string' ? p.name : g.name, spuren), geraet: g.geraet }
      : { befehl: 'spur_aendern', spur_id: spurId, geraet: g.geraet, ...(typeof p.name === 'string' ? { name: p.name } : {}) };
    const r = sprich(await mitRev({}, '/proj/aendern', { label: n === spuren.length + 1 ? `Jam track ${n}` : `Jam instrument ${n}`, befehle: [befehl] }));
    if (r.code >= 400) return r;
    angelegt = r.j;
    if (p.muster === undefined && p.stumm === undefined) return r;
    if (n === spuren.length + 1) {   // the id of a new track is the server's: read the lage again
      const neu = await lageLesen();
      if ('fehler' in neu) return neu.fehler;
      spurId = neu.spuren[n - 1]?.spur_id;
    }
  }
  if (spurId === undefined) return fehlerAntwort(400, 'spur_unbekannt', `the module has ${spuren.length} tracks (1 to ${spuren.length}); add track ${spuren.length + 1} with jam {spur: ${spuren.length + 1}, instrument: ...}`);
  const r = p.muster !== undefined
    ? await http('POST', '/proj/jam/muster', { spur_id: spurId, code: p.muster, ...(p.bezeichnung === undefined ? {} : { bezeichnung: p.bezeichnung }),
      ...(p.ueberschreiben === undefined ? {} : { ueberschreiben: p.ueberschreiben }), ...(p.pruefen === true ? { pruefen: true } : {}) })
    : await http('POST', '/proj/jam/ruhe', { spur_id: spurId, ruht: p.stumm });
  const s = sprichZiele(sprich(r));
  return s.code >= 400 || angelegt === undefined ? s : { code: s.code, j: { ...s.j, instrument_gesetzt: angelegt } };
}

async function jam(p: Json): Promise<Antwort> {
  if (Object.keys(p).length === 0) {
    const r = sprich(await http('GET', '/proj/jam'));
    return r.code < 400 && (r.j.modul === null || r.j.modul === undefined) ? { code: 200, j: { ...r.j, hinweis: KEIN_MODUL } } : r;
  }
  const f = pruefe(p);
  if (f) return f;
  if (p.neu !== undefined) return sprich(await neuesModul(p));
  if (p.takes === true) return sprich(await http('GET', '/proj/jam/takes'));
  if (p.schritte === true) return sprich(await http('GET', '/proj/jam/schritte'));
  if (p.nach_produktion === true) {
    const r = sprich(await http('POST', '/proj/jam/produktion', p.szenen !== undefined ? { szenen: p.szenen, ...(p.takte === undefined ? {} : { takte: p.takte }) }
      : p.take !== undefined ? { take: p.take } : {}));
    const rides = Array.isArray(r.j.hinweise) && r.j.hinweise.length > 0;
    return r.code < 400 ? { code: r.code, j: { ...r.j, hinweis: rides ? `${HINWEIS_ENTWURF} ${HINWEIS_FAHRTEN}` : HINWEIS_ENTWURF } } : r;
  }
  if (p.zurueck !== undefined) return zurueckSpur(sprich(await http('POST', '/proj/jam/zurueck', { takt: p.zurueck, ...(p.take === undefined ? {} : { take: p.take }) })));
  const l = await lageLesen();
  if ('fehler' in l) return l.fehler;
  if (p.start === true || p.stopp === true) return sprich(await http('POST', '/proj/transport', { aktion: p.start === true ? 'start' : 'stopp' }));
  if (p.szene !== undefined) {
    const aktion = p.sichern === true ? 'sichern' : p.loeschen === true ? 'loeschen' : 'starten';
    return sprich(await http('POST', '/proj/jam/szene', { aktion, name: p.szene }));
  }
  return spurStufen(p, l.spuren);
}

export const WERKZEUGE_JAM: Werkzeug[] = [
  { name: 'jam', description: langText('jam',
      'Jam in a workbench module of STUDIO: up to 8 tracks, each plays a Strudel pattern as notes, and every change lands on the next bar line. A jam that should become a song belongs here and not on the DJ streams (strudel); the skill djk-jam says how to play it. Calls (one per call): {} reads the module (name, tempo, loop length, transport, take and jam bar, per track: number, name, instrument, source strudel/hand/leer, code or note count, label, author, pending change; the scenes and which one sounds).',
      'Jam in a workbench module of STUDIO: up to 8 tracks, each plays a Strudel pattern as notes, and every change lands on the next bar line. '
    + 'A jam that should become a song belongs here and not on the DJ streams (strudel); the skill djk-jam says how to play it. '
    + 'Calls (one per call): {} reads the module (name, tempo, loop length, transport, take and jam bar, per track: number, name, instrument, source strudel/hand/leer, '
    + 'code or note count, label, author, pending change; the scenes and which one sounds); without an open module it says so. '
    + '{neu: name, tempo?, vorlage?} creates and opens a workbench module (vorlage techno-130-start), refused with live_laeuft while the live set sounds. '
    + '{spur: n, instrument: bk:<graph> | kit:<name> | rb338 | surge:<patch> | ext:<device>, name?} (ext: a hardware instrument of the human, by the name it was set up with; it has no knobs for words like lpf, its controllers are k1 to k8) adds track n (the next free number) or changes the instrument of track n (1 to 8; a ninth is spur_voll; '
    + 'a Surge track without its host is wirt_fehlt, start it with instrumente {produktion}). '
    + '{spur: n, muster: code, bezeichnung?, ueberschreiben?} writes a Strudel pattern into track n (label every write); answers takt_ab (the bar it lands on, null with sofort true when the transport stands), '
    + 'periode_takte, loop_takte, naht, ohne_ziel, hinweise (Strudel warnings such as a skipped arithmetic on a control pattern: the pattern plays unchanged there; then up to 3 hints on the step map '
    + 'that this track takes part in, with the tracks named as jam {} names them: low hits together with another track, too dense above the low end, a track with no hole), and ruht true with a hinweis when the track rests (the pattern is written but silent until stumm false); refused with muster_fehler / muster_zu_gross / muster_zeit (the evaluation text) and handarbeit_vorhanden (hand work in the track: ueberschreiben true replaces it). '
    + '{spur: n, muster: code, pruefen: true} is the dry run: it evaluates and answers what the write would (the errors as refusals, hinweise, karte = the row of track n in the map with that pattern, and the findings it takes part in) and writes nothing, no bar is set. '
    + '{schritte: true} reads the step map of the module as it will sound, read-only and under 4 KB: stroeme [{strom = track number, spur = its name, stimmen [{name, schritte, raster, tief, ...}], ruht}] on the 16th grid of the first bar, '
    + 'gesamt, text (one line per voice) and the findings tief_auf_tief, ohne_loch, oben_dicht with hinweise (what to do); gekuerzt names what a large module left out. Look at it before a bass or a second percussion layer goes in. '
    + '{spur: n, stumm: true | false} rests or lifts the rest of track n at the next bar line (answers takt_ab). '
    + '{szene: name, sichern: true} saves the current state of all tracks as a scene (same name overwrites, at most 16); {szene: name} launches it at the next bar line (answers takt_ab and the tracks that change); '
    + '{szene: name, loeschen: true} deletes it (szene_unbekannt, szenen_voll). '
    + '{nach_produktion: true, take?} builds a song draft, a new production project beside the module, from the last take (or take n): every track plays what it played, from the bar it played it, every scene is a marker; '
    + '{nach_produktion: true, szenen: [names or {szene, takte}], takte?} builds it from scenes in that order (takte per scene, 1 to 64, default 8; an entry may be {szene, takte} for its own length; repeated names in a row form one section, one marker). Answers slug, name, takte; the module stays open and keeps playing, '
    + 'and opening the draft (proj_oeffnen {slug}) switches the project and silences the jam: say so first and wait for a word. {takes: true} lists the takes (take, zeit, takte, wer, laeuft). '
    + '{start: true} / {stopp: true} start and stop the transport of the module (start waits for the next bar). '
    + '{zurueck: bar, take?} brings back what every track played at that bar of a take (default the running or last take) at the next bar line, like a scene launch; answers takt_ab, sofort, spuren, take, takt; '
    + 'it brings back the tracks, not the mixer (faders, sends and knobs keep their values; a tempo change inside a take is not carried either; refused with takt_ungueltig, kein_take, muster_fehler). '
    + 'The text controls room and delay play only on a send of the track to a hall or delay return (a workbench module has none of its own: without one the answer lists ohne_ziel_saetze with kein_send); cutoff and resonance need an RB-338 track or a Baukasten graph with a Cutoff or Resonance knob; on a Baukasten graph the other role names of its knobs (drive, lpenv, wt, attack, decay, release, level, tune, detune, wobble) and k1..k64 work too (value = knob position 0..1), and a name the graph has no knob for is listed in ohne_ziel_saetze with kein_knopf. '
    + 'Faders, sends, inserts and sound parameters stay with regler, proj_aendern and klang. Refusals carry a reason and a next step: kein_modul, spur_voll, spur_unbekannt, muster_fehler, szene_unbekannt, szenen_voll, kein_take, takt_ungueltig, '
    + 'handarbeit_vorhanden, wirt_fehlt, ki_gestoppt, live_laeuft, argument_ungueltig.'),
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      neu: { type: 'string', description: 'create and open a workbench module of this name' },
      tempo: { type: 'number', description: 'with neu: project tempo in BPM, set after the module is created' },
      vorlage: { type: 'string', description: 'with neu: a module template, techno-130-start (Drums 909 and Band Drive Bass, 4 bars, 130 BPM)' },
      spur: { type: 'integer', minimum: 1, maximum: MAX_SPUREN, description: 'track number 1 to 8, in the order of the tracks of jam {}' },
      instrument: { type: 'string', description: 'with spur: bk:<graph>, kit:<name>, rb338, surge:<patch> or ext:<device>; track n = count + 1 is added, an existing n gets the new instrument' },
      name: { type: 'string', description: 'with spur and instrument: the track name (default: from the instrument)' },
      muster: { type: 'string', description: 'with spur: Strudel code of the pattern (at most 8192 characters)' },
      bezeichnung: { type: 'string', description: 'with muster: a short label of this write, shown to the person and kept in the jam log' },
      ueberschreiben: { type: 'boolean', description: 'with muster: replace hand work (notes without a pattern) in the track' },
      stumm: { type: 'boolean', description: 'with spur: true rests the track, false lifts the rest, at the next bar line' },
      szene: { type: 'string', description: 'scene name (1 to 32 characters); alone it launches the scene' },
      sichern: { type: 'boolean', description: 'with szene: save the current state under this name' },
      loeschen: { type: 'boolean', description: 'with szene: delete the scene' },
      start: { type: 'boolean', description: 'true starts the transport of the module (waits for the next bar)' },
      stopp: { type: 'boolean', description: 'true stops the transport of the module' },
      nach_produktion: { type: 'boolean', description: 'true builds a song draft (a new production project) from the last take, or from take or szenen' },
      take: { type: 'integer', minimum: 1, description: 'with nach_produktion or zurueck: the take number from jam {takes: true} (default: the running or last take)' },
      szenen: {
        type: 'array', minItems: 1, description: 'with nach_produktion: scene names in the order they play, instead of a take; an entry may be {szene, takte} for its own length',
        items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { szene: { type: 'string' }, takte: { type: 'integer', minimum: 1, maximum: 64 } },
          required: ['szene', 'takte'], additionalProperties: false }] },
      },
      takte: { type: 'integer', minimum: 1, maximum: 64, description: 'with szenen: bars per scene (default 8)' },
      zurueck: { type: 'integer', minimum: 1, description: 'bar of a take whose track states come back at the next bar line (the mixer is not reset); with take n for another take' },
      takes: { type: 'boolean', description: 'true lists the takes of the module (take, zeit, takte, wer, laeuft)' },
      schritte: { type: 'boolean', description: 'true reads the step map of the module\'s tracks with the findings (low hits together, too dense, no hole), read-only' },
      pruefen: { type: 'boolean', description: 'with spur and muster: the dry run, answers the hints and the map row of the track and writes nothing' },
    } },
    aktion: (p) => (p.stopp === true ? 'stopp' : p.nach_produktion === true ? 'nach_produktion' : p.takes === true ? 'takes' : p.schritte === true ? 'schritte' : null),
    lauf: jam },
];

