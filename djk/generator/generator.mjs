#!/usr/bin/env node
// cypherdj-erzeuger (Plan 2026-09-27, vorgezogen aus Scheibe 56; ADR 010, 017, 024): Strudel-Muster → Ereignisse mit
// Beat-Stempel an den Kern, zwei Takte voraus, je Takt geweckt. Folgt der Kern-Uhr (/uhr), nicht der eigenen. Das Muster
// kommt aus einer Datei, die djk-muster atomar schreibt; ein neues gilt ab dem nächsten Takt. Läuft mit node --permission
// (nur lesen). Rückgabe 2: Startfehler (Kit fehlt), dann startet systemd nicht in Schleife neu.
import dgram from 'node:dgram';
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { kodiere, dekodiere } from '../contract/mock_core/osc.mjs';
import { ablageOrdner } from '../ui/paths.ts';
import { kompiliere } from './src/compile.mjs';
import { ladeKits } from './src/kit.mjs';
import { Planer, WECHSEL_ABSTAND } from './src/planner.mjs';
import { schreibeStatus, schreibeLebt, leseVersatz } from './src/pattern_state.mjs';
import { blendBeginn, leseLandung } from './src/group_storage.mjs';
import { entscheide, ankerBeat, standNach, standVerpasst } from './src/landung.mjs';
import { NeustartRegel } from './src/generation.mjs';
import { lossLines } from './src/quittung.mjs';
import { leseTaktart, TAKTART_DATEI } from './src/taktart_file.mjs';
import { leseHarmonie, HARMONIE_DATEI } from './src/harmonie_file.mjs';
import { leseFelder, FELDER_DATEI, FILTERZIEL_ALIAS } from './src/fields_file.mjs';
import { leseKitZiel, kitZielText, kitStand, KIT_ZIEL_DATEI } from './src/kit_target.mjs';
import { taubGruende } from './src/fields_bekannt.mjs';
import { PORT_BASIS, PORT_SCHRITT } from '../contract/ports.ts';

const I = process.env.CYPHERDJ_INSTANZ ?? '';
const V = I ? PORT_SCHRITT * (I.charCodeAt(0) - 96) : 0;
const { values: opt } = parseArgs({ options: {
  'kern-port': { type: 'string', default: String(PORT_BASIS.kern + V) },
  'abo-port': { type: 'string', default: String(PORT_BASIS.erzeuger + V) },
  'kit-ordner': { type: 'string', default: ablageOrdner('kits') },
  kit: { type: 'string', default: 'battery' },
  'kit-zusatz': { type: 'string', default: '' },  // MVP 2 Scheibe 3: Mitschnitte (rec), live nachgeladen
  muster: { type: 'string', default: `/dev/shm/cypherdj${I ? `-${I}` : ''}/erzeuger/strom1.js` },
  strom: { type: 'string', default: '1' },
  ziel: { type: 'string', default: '' },   // Studio S5: midi:<port>:<kanal> statt Kit; Baukasten S3a: bk:<graph>
  name: { type: 'string', default: 'erzeuger' },   // Studio S1: Hallo-Name je Prozess (Kern führt Abonnenten nach Name)
} });
const KERN = Number(opt['kern-port']);
const STROM = Number(opt.strom);
const log = (t) => process.stderr.write(`erzeuger: ${t}\n`);

// The kit of a kit stream (plan 2026-12-16 W1-B): the command line gives the start kit, the file `kit_ziel` beside the pattern names the
// live one (kitLesen). `ziel` is what plays now; the kit.json mtimes of both kits are watched, so a rebuilt kit reloads too.
const MIDI = opt.ziel.startsWith('midi:') || opt.ziel.startsWith('bk:');  // Baukasten S3a: Noten ohne Kit
let ziel = { basis: opt.kit, zusatz: opt['kit-zusatz'] };   // MVP 2 Scheibe 3: Mitschnitte (rec), live nachgeladen
let KIT_ZIEL = MIDI ? opt.ziel : kitZielText(ziel);
const kitLaden = (z) => ladeKits(`${opt['kit-ordner']}/${z.basis}`, z.zusatz ? `${opt['kit-ordner']}/${z.zusatz}` : '');
let kit;
let kitGesehen = '';   // kitStand of the kit that plays
let kitGen = 0;        // counts kit changes: the unknown-name report is written again for the new kit
try {
  kitGesehen = kitStand(opt['kit-ordner'], ziel);
  kit = MIDI ? { midi: true } : kitLaden(ziel);
} catch (e) {
  log(`Kit ${opt.kit} nicht lesbar: ${e.message}`);
  process.exit(2);
}

const sock = dgram.createSocket('udp4');
const sende = (buf) => sock.send(buf, KERN, '127.0.0.1');
let uhr = null;  // letzte /uhr: {mono_ns: BigInt, beat, bpm}
const beatJetzt = () => uhr.beat + (Number(process.hrtime.bigint() - uhr.mono_ns) / 1e9) * uhr.bpm / 60;
const msBisBeat = (b) => ((b - beatJetzt()) * 60000) / uhr.bpm;
// Plan studio-taktart: beats per bar from the file `taktart` beside the pattern (absent = 4; the page server writes it only while the meter is not 4)
const TAKTART_PFAD = path.join(path.dirname(opt.muster), TAKTART_DATEI);
const planer = new Planer({ strom: STROM, kit, sende, jetztUs: () => Number(process.hrtime.bigint() / 1000n),
  taktart: leseTaktart(path.dirname(opt.muster), 4), lane: leseHarmonie(path.dirname(opt.muster), []), tabelle: leseFelder(path.dirname(opt.muster), null) });
const FELDER_PFAD = path.join(path.dirname(opt.muster), FELDER_DATEI);   // spec regler-ueberall: field table of this stream folder
const ALIAS_PFAD = path.join(path.dirname(opt.muster), FILTERZIEL_ALIAS);   // filterziel.json of spec stromfilter, read as an alias for one build
const KIT_ZIEL_PFAD = path.join(path.dirname(opt.muster), KIT_ZIEL_DATEI);   // W1-B: kit target of this stream folder
const HARMONIE_PFAD = path.join(path.dirname(opt.muster), HARMONIE_DATEI);   // strand 7: harmony lane of this stream folder
const neustartRegel = new NeustartRegel();   // S17: announce once per kern generation, not on the heartbeat repeat
let id = BigInt(Date.now()) * 1000n;
const stromMelden = () => sende(kodiere('/erz/strom', 'hsis', [++id, 'erzeuger', STROM, KIT_ZIEL]));

// Heartbeat once per bar and every LEBT_TAKT_MS between the bars (same file and fields as StromLauf.lebt). The page server accepts a
// heartbeat up to 6 s old (ui/server.ts LEBT_FRIST_MS); a bar can be longer (4/4 at 30 BPM = 8 s, 7/4 at 60 BPM = 7 s).
const LEBT_TAKT_MS = 2000;
// The page server names the target of the stream from it.
// A failed write is logged and never stops the stream; nothing in the timing path waits for it (one small synchronous write after the bar was sent).
const lebt = () => {
  try { schreibeLebt(path.dirname(opt.muster), { strom: STROM, ziel: KIT_ZIEL }); } catch (e) { log(`lebt.json: ${e.message}`); }
};

let wecker = null;
function wecke() {  // kurz vor dem Taktanfang: die nächsten zwei Takte ersetzen
  if (!uhr) return;
  // WECHSEL_ABSTAND vor der Eins wecken: genau auf der Grenze käme das Ereignis auf der Eins beim Kern um den
  // Wecker-Jitter zu spät (gemessen 27.09.: 4 von ~5 Takten „1 Ereignisse zu spät“ bei bd*4).
  const n = Math.floor((beatJetzt() + WECHSEL_ABSTAND) / planer.proTakt + 1e-6);
  kitLesen();   // a changed target or kit.json: /erz/strom now, the plan below already uses the new names
  let unbekannt = new Set();
  try {
    unbekannt = planer.takt(n);
  } catch (e) {  // Abschluss-Review Scheibe 3 Fund 6: ein Wurf (zu viele Ereignisse auf einem Beat) beendete den Erzeuger
    log(`Takt ${n} nicht geschickt: ${e.message} (der Erzeuger läuft weiter)`);
  }
  if (unbekannt.size) log(`im Kit ${KIT_ZIEL} unbekannt: ${[...unbekannt].join(', ')}`);
  unbekanntMelden(unbekannt);
  felderMelden();
  harmonieMelden();
  lebt();
  clearTimeout(wecker);
  wecker = setTimeout(wecke, Math.max(5, msBisBeat(planer.proTakt * (n + 1) - WECHSEL_ABSTAND)));
}

// Task 1.4: zuletzt geschriebener Stand; schreibeStatus ersetzt die ganze Datei, die Meldestelle ergänzt ihn nur
let letzterStand = { taub: [], taub_muster: null };   // auch bei kaputtem ersten Muster vorhanden
let gemeldet = { nr: 0, n: 0, u: 0, a: 0, p: 0, gen: 0 };   // für welches Muster, wie viele Felder, wie viele überzählige und welchen Tabellen-Stand (D4) status.json schon trägt

// Nach jedem Takt: taub + taub_muster schreiben, sobald ein neues Muster einen Takt gespielt hat (auch leer: taub_muster
// === nr heißt „geprüft“) und wenn ein späterer Takt ein weiteres Feld findet. Log nur bei Zuwachs.
function felderMelden() {
  if (!planer.nr) return;
  const gleich = gemeldet.nr === planer.nr && gemeldet.gen === planer.zielGen;   // a changed table (D4) is a new report, also when the set shrank
  const zuwachs = planer.felder.size > (gleich ? gemeldet.n : 0);
  const mehrUeber = planer.ueberzaehlig.size > (gleich ? gemeldet.u : 0);
  const mehrAusser = planer.ausserhalb.size > (gleich ? gemeldet.a : 0);
  const mehrPaare = planer.ueberzaehligPaare > (gleich ? gemeldet.p : 0);
  const mehrNoten = planer.ueberzaehligNoten > (gleich ? gemeldet.k : 0);
  if (gleich && !zuwachs && !mehrUeber && !mehrAusser && !mehrPaare && !mehrNoten) return;
  gemeldet = { nr: planer.nr, n: planer.felder.size, u: planer.ueberzaehlig.size, a: planer.ausserhalb.size, p: planer.ueberzaehligPaare, k: planer.ueberzaehligNoten, gen: planer.zielGen };
  if (mehrNoten) log(`Muster ${planer.nr}: ${planer.ueberzaehligNoten} Noten verworfen (ein Beat hält mehr, als in ein Bundle passt)`);
  if (zuwachs) log(`Muster ${planer.nr}: Strudel-Felder ohne Weg in den Kern (klingen nicht): ${[...planer.felder].join(', ')}`);
  if (mehrUeber) log(`Muster ${planer.nr}: mehr als 4 Steuerungen in einem Ereignis, gezählt und nicht geschickt: ${[...planer.ueberzaehlig].join(', ')}`);
  if (mehrAusser) log(`Muster ${planer.nr}: Töne außerhalb 0..127 verworfen: ${[...planer.ausserhalb].join(', ')}`);
  if (mehrPaare) log(`Muster ${planer.nr}: ${planer.ueberzaehligPaare} Parameterpaare der niedrigsten Priorität verworfen (ein Beat passt sonst nicht in ein Bundle)`);
  const { ueberzaehlig, ausserhalb, ueberzaehlig_paare, ueberzaehlig_noten, ...rest } = letzterStand;
  letzterStand = { ...rest, taub: [...planer.felder], taub_gruende: taubGruende([...planer.felder], !!kit?.midi, planer.tabelle), taub_muster: planer.nr,
    ...(planer.ueberzaehlig.size ? { ueberzaehlig: planer.ueberzaehlig.size } : {}),
    ...(planer.ausserhalb.size ? { ausserhalb: [...planer.ausserhalb] } : {}),
    ...(planer.ueberzaehligPaare ? { ueberzaehlig_paare: planer.ueberzaehligPaare } : {}),  // Task 1.4: Cypher sieht es über studio
    ...(planer.ueberzaehligNoten ? { ueberzaehlig_noten: planer.ueberzaehligNoten } : {}) };
  status(letzterStand);
}

// The target file or a kit.json changed: load the kit, tell the kern (/erz/strom, soft swap there) and replace the window already sent from the
// next beat. A broken file, an unreadable kit or a missing kit keeps the playing kit; the reason is logged once per distinct cause, and a
// failed attempt is not repeated until the file or a kit.json changes. Without a clock only the state changes (the first /uhr announces it).
let kitFehler = null;     // last logged kit_ziel error text
let kitVersuch = null;    // {text, stand} of the last failed load
function kitLesen() {
  if (MIDI) return;
  const datei = leseKitZiel(path.dirname(opt.muster));
  if (datei.fehler !== kitFehler) { kitFehler = datei.fehler; if (datei.fehler) log(`${datei.fehler} (the kit ${KIT_ZIEL} stays)`); }
  const neu = datei.ziel ?? ziel;
  const text = kitZielText(neu);
  const stand = kitStand(opt['kit-ordner'], neu);
  if (text === KIT_ZIEL && stand === kitGesehen) return;
  if (kitVersuch?.text === text && kitVersuch.stand === stand) return;
  try {
    const geladen = kitLaden(neu);
    kit = geladen;
    ziel = neu;
    kitGesehen = stand;
    kitVersuch = null;
    kitGen++;
    const war = KIT_ZIEL;
    KIT_ZIEL = text;
    if (uhr) stromMelden();   // first: the kern must hold the new kit when the events with the new note numbers arrive
    planer.setzeKit(kit, uhr ? beatJetzt() : -Infinity);
    log(`Kit ${war} -> ${KIT_ZIEL} (${kit.note.size} Klänge)`);
  } catch (e) {
    kitVersuch = { text, stand };
    log(`Kit ${text} nicht lesbar, ${KIT_ZIEL} bleibt: ${e.message}`);
  }
}

// W1-B: sound names of the playing pattern that the kit does not have go into status.json (unbekannt + unbekannt_muster, like taub): the list is
// written for every new pattern and every new kit (also empty: unbekannt_muster === nr means "checked") and again when a later bar finds one more.
let unbekanntStand = { nr: -1, gen: -1, namen: new Set() };
function unbekanntMelden(neu) {
  if (!planer.nr || MIDI) return;
  const frisch = unbekanntStand.nr !== planer.nr || unbekanntStand.gen !== kitGen;
  if (!frisch && ![...neu].some((n) => !unbekanntStand.namen.has(n))) return;
  const namen = new Set(frisch ? neu : [...unbekanntStand.namen, ...neu]);
  unbekanntStand = { nr: planer.nr, gen: kitGen, namen };
  status(letzterStand = { ...letzterStand, unbekannt: [...namen], unbekannt_muster: planer.nr });
}

// The meter file changed: the new bar length applies from the next bar of the NEW length (never refused); a broken file keeps the last value.
function taktartLesen() {
  const neu = leseTaktart(path.dirname(opt.muster), planer.proTakt);
  if (neu === planer.proTakt) return;
  log(`Meter ${planer.proTakt} -> ${neu} beats per bar`);
  planer.setzeTaktart(neu, uhr ? beatJetzt() : -Infinity);
  if (uhr) { clearTimeout(wecker); wecke(); }
}

// Strand 7: the clash count of the latest window goes into status.json when it changed (absent without a lane).
function harmonieMelden() {
  const h = planer.harmonie ?? undefined;
  if (JSON.stringify(h) === JSON.stringify(letzterStand.harmonie)) return;
  const { harmonie, ...rest } = letzterStand;
  status(letzterStand = h ? { ...rest, harmonie: h } : rest);
}

// The harmony lane file changed: from the first changed cycle the window already sent is replaced; a broken file keeps the last lane.
function harmonieLesen() {
  const neu = leseHarmonie(path.dirname(opt.muster), planer.lane);
  if (JSON.stringify(neu) === JSON.stringify(planer.lane)) return;
  log(`harmony lane changed (${neu.length} entries)`);
  planer.setzeLane(neu, uhr ? beatJetzt() : -Infinity);
}

// The field table file (or its alias filterziel.json) changed: a broken file keeps the last table (fields_file.mjs).
function felderLesen() {
  const neu = leseFelder(path.dirname(opt.muster), planer.tabelle);
  if (!planer.setzeFelder(neu, uhr ? beatJetzt() : -Infinity)) return;
  log(`field table: ${neu ? neu.instrument.art : 'none'}`);
  felderMelden();   // D4: the deaf fields follow the new table at once, not at the next bar
}

function musterLesen(erstes = false) {   // erstes: the read from the first /uhr after start (a stored landing beat is stale then)
  let text;
  try {
    text = fs.readFileSync(opt.muster, 'utf8');
  } catch {
    return;  // noch kein Muster: Stille
  }
  const landung = leseLandung(path.dirname(opt.muster));
  const art = entscheide({ landung, erstesLesen: erstes, nr: planer.nr });
  if (art === 'ignorieren') return;   // restore after a missed group landing: the pattern that plays stays
  const jetztB = uhr ? beatJetzt() : -Infinity;
  const vorab = planer.abFuer(jetztB);
  const versatz = leseVersatz(path.dirname(opt.muster));   // task 5.1; the anchor stays the switch bar (inner time + .late)
  const anker = blendBeginn(path.dirname(opt.muster), ankerBeat({ art, zielBeat: landung?.ziel_beat, vorab }), erstes);
  const r = kompiliere(text, { anker: (Number.isFinite(anker) ? anker / planer.proTakt : 0) - versatz });
  if (r.fehler) {
    log(`${opt.muster}: ${r.fehler} (das alte Muster bleibt)`);
    status(letzterStand = { ...letzterStand, nr: planer.nr, ab_beat: null, fehler: r.fehler });  // altes Muster bleibt: sein taub auch
    return;
  }
  // the landing check reads the clock again AFTER the synchronous compile, so the compile time counts against the reserve
  const jetztZiel = art === 'ziel' ? (uhr ? beatJetzt() : -Infinity) : jetztB;
  const ab = art === 'ziel' ? planer.setzeAuf(r.muster, jetztZiel, versatz, landung.ziel_beat) : planer.setze(r.muster, jetztB, versatz);
  if (ab === null) {   // group landing beat too close or past: the old pattern stays
    log(`pattern for group ${landung.gruppe} missed beat ${landung.ziel_beat} (now ${jetztZiel}): the old pattern stays`);
    return status(letzterStand = standVerpasst(letzterStand, { ...landung, beat: jetztZiel }));
  }
  log(`Muster ${planer.nr} gilt ab Beat ${ab}`);
  status(letzterStand = standNach(art, landung, planer.nr, ab));
}

// Plan 2 T6: status.json neben dem Muster (ab welchem Beat es gilt), für das Feld der Seite. Ohne Schreibrecht läuft der
// Erzeuger weiter, nur ohne Stand.
function status(stand) {
  // S15: "noten" tells the page server how this process turns pattern values into notes (kit indices or MIDI notes), so it
  // can refuse an instrument graph on a kit stream. It is fixed at process start and travels with every write.
  try { schreibeStatus(path.dirname(opt.muster), { ...stand, noten: MIDI ? 'midi' : 'kit' }); } catch (e) { log(`status.json: ${e.message}`); }
}

sock.on('message', (buf) => {
  let m;
  try {
    m = dekodiere(buf);
  } catch {
    return;
  }
  if (m.adresse === '/uhr') {
    const erste = !uhr;
    uhr = { mono_ns: m.werte[1], beat: m.werte[2], bpm: m.werte[3] };
    if (erste) {
      stromMelden();
      musterLesen(true);
      wecke();
      setInterval(lebt, LEBT_TAKT_MS).unref();   // only after the first /uhr: before it the process names no target
    } else if (planer.clockWentBack(uhr.beat)) {   // no /e/neustart comes with it (generation 0); the page server announces the stream then
      log(`the clock went back to beat ${uhr.beat.toFixed(1)}: planning starts over`);
      wecke();
    }
  } else if (m.adresse === '/k/willkommen') {
    neustartRegel.willkommen(m.werte[1]);
  } else if (m.adresse === '/e/neustart') {  // Kern neu: Strom und Schlange sind weg (Plan, Entscheidung 5)
    if (!neustartRegel.neustart(m.werte[0])) return;   // S17: the heartbeat repeat of the same generation changes nothing
    stromMelden();
    planer.vergiss();
    wecke();
  } else if (m.adresse === '/erz/quittung' && m.werte[0] === STROM) {
    for (const line of lossLines(m.werte)) log(`stream ${STROM}: ${line}`);
  }
});

kitLesen();   // a kit_ziel that is already there (restart of the process) wins over --kit; the first /uhr announces it

sock.bind(Number(opt['abo-port']), '127.0.0.1', () => {
  const abo = sock.address().port;
  const hallo = () => sende(kodiere('/k/hallo', 'sii', [opt.name, abo, 1]));
  hallo();
  setInterval(hallo, 1000);
  fs.watchFile(opt.muster, { interval: 100 }, () => musterLesen());
  fs.watchFile(TAKTART_PFAD, { interval: 100 }, () => taktartLesen());
  fs.watchFile(HARMONIE_PFAD, { interval: 100 }, () => harmonieLesen());
  fs.watchFile(KIT_ZIEL_PFAD, { interval: 100 }, () => kitLesen());
  fs.watchFile(FELDER_PFAD, { interval: 100 }, () => felderLesen());
  fs.watchFile(ALIAS_PFAD, { interval: 100 }, () => felderLesen());
  status(letzterStand);   // S15: report the note mode at once, a restarted process must not leave the previous process's file
  log(`bereit: Kern udp ${KERN}, Abo udp ${abo}, Kit ${opt.kit} (${kit.note?.size ?? 'midi'} Klänge), Muster ${opt.muster}`);
});
process.on('SIGTERM', () => process.exit(0));
