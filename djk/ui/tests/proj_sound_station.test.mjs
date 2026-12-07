// Find sound part 2, task 4: the station round (areas/proj/sound_station.ts, reached through KlangRunde.starte({spur_id, station})). Doubles for the render
// (records the variants and answers one fake WAV per variant), the measuring step, the session access (probe = the reducer on the fake open project, the
// union load, the control rows), the bar scheduler and the timers. The graph folder is an own temp copy of the demo graph; nothing leaves it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { KlangRunde } from '../areas/proj/sound_runde.ts';
import { Ausgabe, AusgabeFehler } from '../areas/proj/output.ts';
import { fuehreListeAus } from '../project/commands.ts';
import { neuesProjekt } from '../project/model.ts';
import { VERGLEICH_TOTMANN_MS } from '../project/sound_runde_contract.ts';
import { KR_NAME } from '../project/sound_graphs.ts';

const WURZEL = path.resolve(import.meta.dirname, '..', '..');
const DEMO = path.join(WURZEL, 'instruments', 'modular_dsp', 'demos', 'sem-house-akkord.json');
const PANEL = path.join(WURZEL, 'instruments', 'modular_dsp', 'paneele', 'sem-house-akkord.json');
const NULL = { hell: 0, sub: 0, hoehen: 0, bewegung: 0, fuelle: 0, breite: 0, punch: 0, pegel: 0 };
const lauf = (p, b) => fuehreListeAus(p, b, { quelle: 'andreas' }).projekt;
const tick = () => new Promise((ok) => setImmediate(ok));
const KNOEPFE = { k1: 0.3, k2: 0.2, k3: 0.5, k4: 0.4, k5: 0.6, k6: 0.1 };
const BP = { op: 'quelle_umlegen', alt: 'filter.aus', neu: 'filter.bp' };
const BANDPASS = { id: 'bandpass', titel: 'Band-pass', entscheidung: 'which filter output feeds the amp', alternativen: [
  { id: 'bp', text: 'band-pass', ops: [BP] },
  { id: 'bp-res', text: 'band-pass, more resonance', ops: [BP], werte: { k2: 0.44 } },
  { id: 'bp-low', text: 'band-pass, about 450 Hz', ops: [BP], werte: { k1: 0.252 } }] };

function ordner() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ks-'));
  fs.copyFileSync(DEMO, path.join(dir, 'sem-house-akkord.json'));
  if (fs.existsSync(PANEL)) { fs.mkdirSync(path.join(dir, 'panels')); fs.copyFileSync(PANEL, path.join(dir, 'panels', 'sem-house-akkord.json')); }
  process.env.CYPHERDJ_BK_ORDNER = dir;
  return dir;
}
const krDateien = (dir) => fs.readdirSync(dir).filter((f) => KR_NAME.test(f.replace(/\.json$/, '')));
const NOTEN = [0, 1, 2, 3].map((k) => ({ beat: k, laenge: 0.5, ton: 36 + k, vel: 100 }));

// a render variant is described by the graph and the knob values of its track; `schlecht` names a graph the "translator" refuses
function aufbau({ schlecht = null, projOrdner = null, analyseFehlt = null, maschine = null, schlechtGrund = 'render_fehler' } = {}) {
  const dir = ordner();
  const projekt = lauf(neuesProjekt('T'), [
    { befehl: 'spur_neu', art: 'instrument', name: 'Chord', geraet: { art: 'intern', name: 'bk', graph: 'sem-house-akkord', parameter: { ...KNOEPFE } } },
    { befehl: 'clip_neu', spur_id: 's1', art: 'midi', start_beat: 0, laenge_beats: 4, noten: NOTEN },
    { befehl: 'master_aendern', fader_db: 0 }]);
  if (maschine) { projekt.werkbank = { schema: 1 }; Object.assign(projekt, lauf(projekt, [{ befehl: 'maschine_neu', platz: 1, typ: maschine }])); }
  const st = { slug: 'p', projekt, wrev: 7 }, calls = [], timer = [], offen = [], stop = { an: false };
  let pegelRegel = () => 0;
  const schliess = [];
  // like the real probe: a device graph that has no file in the folder is refused
  const probe = (b) => {
    for (const x of b) if (x.geraet?.graph && !fs.existsSync(path.join(dir, `${x.geraet.graph}.json`))) throw new Error(`geraet.graph: unknown graph ${x.geraet.graph}`);
    return lauf(st.projekt, [...b]);
  };
  const verlauf = [];   // the history the project would show: `angewendet(label)` adds an applied change
  const zugang = { offen: () => ({ slug: st.slug, ...(projOrdner ? { ordner: projOrdner } : {}), projekt: st.projekt, verlauf: { liste: () => verlauf } }), probe, wiedergabeRev: () => st.wrev, beiSchliessen: (f) => { schliess.push(f); },
    ladeUnion: async (u) => { calls.push(['lade', u === null ? null : u]); },
    hoereZeilen: async (z, q) => { calls.push(['zeilen', z, q]); },
    hoereBk: async () => { calls.push(['bk']); } };
  const taktD = { zielBeat: () => 4, takt: () => 4,
    zeilen: (plan, q, ab, z) => new Promise((ok) => { calls.push(['teile', plan, ab, z]); offen.push({ ab, ok }); }),
    abbruch: async () => { calls.push(['abbruch']); for (const p of offen.splice(0)) p.ok({ ausgefuehrt: false }); } };
  const renderLog = [];
  // with `maschine` the real refusal runs on the open project (a module holding that machine); without it the double has none, as before
  const pruefe = maschine ? { pruefeOfflineSpielbar: Ausgabe.prototype.pruefeOfflineSpielbar.bind({ offen: () => ({ projekt: st.projekt }) }) } : {};
  const ausgabe = { ...pruefe, rendereKlangVarianten: async (spurId, varianten, von, bis, nimm, opt) => {
    renderLog.push({ spurId, varianten, von, bis, opt });
    const beschr = varianten.map((v, i) => {
      if (!('projekt' in v)) return { g: 'sem-house-akkord', p: {} };
      const g = v.projekt.spuren.find((s) => s.id === spurId).geraet;
      return { g: g.graph, p: g.parameter, i };
    });
    if (schlecht && beschr.some((b) => schlecht(b, dir))) throw new AusgabeFehler(schlechtGrund, 'the translator refused the graph: port filter.x is unwired');
    return nimm({ rev: projekt.rev, slug: 'p', tempo_bpm: 120, teile: beschr.map((b) => ({ datei: JSON.stringify(b), spitze_db: -3, frames: 96000 })) });
  } };
  // the fake features: another graph is brighter, more resonance is brighter still
  const merkmaleVon = async (datei) => {
    const b = JSON.parse(datei), m = { ...NULL };
    if (analyseFehlt && analyseFehlt(b)) throw new AusgabeFehler('render_fehler', 'the analysis failed', 'worker gone');
    if (b.g !== 'sem-house-akkord') m.hell = 0.3;
    if (b.p?.k2 !== undefined && Math.abs(b.p.k2 - KNOEPFE.k2) > 1e-9) m.hell += 0.2;
    // a second and a third feature, so that the places of a round differ in more than the word "brighter" (a word is never repeated in a round)
    // (the alternatives of a station batch: place 2 differs in movement, place 3 in sub, place 1 only in "brighter")
    const k = (n) => b.p?.[n];
    const marke = k('k3') === 0.77 ? 'gleich' : [0.71, 0.72].includes(k('k4')) ? 'hell_sub' : [0.74, 0.75].includes(k('k4')) ? 'hell' : null;
    if (k('k3') === 0.66) { m.hell = 0.02; b.i = 0; }                              // differs from A, but far below any word
    if (marke === 'gleich') { m.hell = 0; m.bewegung = 0; m.sub = 0; b.i = 0; }   // measures exactly like A
    if (marke === 'hell_sub') { m.hell = 0.3; m.sub = 4; b.i = 0; }                // brighter and more sub, equally strong
    if (marke === 'hell') { m.hell = 0.3; b.i = 0; }                               // brighter only
    if (b.i >= 1 && m.hell === 0) m.hell = 0.1 * b.i;   // an alternative that changes no graph and no knob of the fake still differs from A
    if (b.i === 2) m.bewegung = 4;
    if (b.i === 3) m.sub = 4;
    m.pegel = -10 * m.hell + pegelRegel(b);
    return { m, bild: [] };
  };
  const r = new KlangRunde({ ausgabe, zugang, takt: taktD, merkmaleVon, unterschied: (a, v) => Math.abs(v.m.hell - a.m.hell) * 5, graphOrdner: () => dir,
    tabelle: () => Array.from({ length: 6 }, (_, i) => ({ name: `k${i + 1}`, label: `K${i + 1}`, min: 0, max: 1, log: false, vorgabe: 0.5 })),
    quelle: () => 'cypher', kiGestoppt: () => stop.an, pruefeSchreiben: () => { if (stop.an) throw new AusgabeFehler('ki_gestoppt', 'Stop Cypher is set'); }, warte: async () => {}, setzeTimer: (f, ms) => { const h = { f, ms }; timer.push(h); return h; }, loescheTimer: (h) => { h.weg = true; } });
  const quittiere = async (ausgefuehrt = true) => { const p = offen.shift(); p.ok({ ausgefuehrt }); await tick(); return p; };
  return { r, st, dir, stop, angewendet: (label) => { verlauf.push({ rev: st.projekt.rev + 1, label, art: 'aendern' }); }, setzePegel: (f) => { pegelRegel = f; }, calls, renderLog, timer, offen, quittiere, schliess: () => schliess.forEach((f) => f('p')), probe };
}

test('a module with an RB-338 or a TAKT-16: the station round starts, no maschine_nicht_offline', async () => {
  for (const typ of ['rb338', 'takt16']) {
    const x = aufbau({ maschine: typ });
    assert.ok(x.st.projekt.spuren.some((s) => s.mzellen), 'the module holds the machine');
    const s = x.r.starte({ spur_id: 's1', station: BANDPASS });
    assert.equal(s.zustand, 'misst', typ);
    await x.r.warteFertig();
    assert.equal(x.renderLog.length, 1, `${typ}: the render stand-in was called`);
  }
});

test('band-pass station offers its places', async () => {
  const x = aufbau();
  const s = x.r.starte({ spur_id: 's1', station: BANDPASS });
  assert.equal(s.zustand, 'misst');
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fertig');
  assert.deepEqual(l.plaetze.map((p) => p.platz), ['A', 'B', 'C', 'D']);
  assert.deepEqual(l.plaetze.map((p) => p.alternative), [undefined, 'bp', 'bp-res', 'bp-low']);
  assert.ok(l.plaetze[1].text.startsWith('band-pass · '));
  assert.ok(l.plaetze[2].text.startsWith('band-pass, more resonance · '));
  assert.equal(l.station.id, 'bandpass');
  assert.deepEqual(l.station.abgelehnt, []);
  assert.equal(l.schritt, 'normal');
  assert.equal(x.renderLog.length, 1, 'one render call');
  const v = x.renderLog[0].varianten;
  assert.equal(v.length, 4);
  assert.deepEqual(v[0], {});
  for (const k of v.slice(1)) assert.match(k.projekt.spuren[0].geraet.graph, KR_NAME);
  assert.equal(x.renderLog[0].opt.env.CYPHERDJ_BK_ORDNER, x.dir);
  const laden = x.calls.filter((c) => c[0] === 'lade');
  assert.equal(laden.length, 1);
  assert.ok(laden[0][1].spuren.length > x.st.projekt.spuren.length, 'the union holds variant strips');
  assert.equal(krDateien(x.dir).length, 1, 'the three alternatives share one graph, one hidden file');
});

test('places carry strength, level and word computed from the right measurement', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const [a, b, c] = x.r.lage().plaetze;
  assert.equal(a.pegel_db, 0);
  assert.ok(Math.abs(b.staerke - 1.5) < 1e-9, `strength of B is ${b.staerke}`);
  assert.equal(b.pegel_db, -3);
  assert.equal(c.pegel_db, -5);
  assert.ok(Number.isFinite(c.staerke) && c.staerke > b.staerke);
  assert.ok(b.ausgleich_db > 0, `level match of B is ${b.ausgleich_db}`);
  assert.ok(b.wort && !b.wort.includes('NaN'));
});

test('listening switches by rows only', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const nr = x.r.lage().runde;
  x.calls.length = 0;
  await x.r.hoere({ platz: 'B', runde: nr });
  assert.equal(x.calls.filter((c) => c[0] === 'lade').length, 0, 'no union load while listening');
  const z = x.calls.find((c) => c[0] === 'zeilen')[1];
  const mutes = z.filter((r) => /\/mute$/.test(r.pfad));
  assert.ok(mutes.length >= 2, 'mute rows of the original and of the variant strip');
  assert.equal(x.r.lage().aktiv, 'B');
  await x.r.hoere({ platz: 'C', runde: nr, vergleich: true });
  await tick();
  const t = x.calls.find((c) => c[0] === 'teile');
  assert.equal(t[1], 'klang');
  assert.ok(t[3].length >= 1);
  assert.equal(x.calls.filter((c) => c[0] === 'lade').length, 0);
  await x.r.ende();
});

test('pick keeps the knobs and names a device', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const nr = x.r.lage().runde;
  const plan = await x.r.waehle({ platz: 'B', runde: nr });
  const b0 = plan.befehle[0];
  assert.equal(b0.befehl, 'spur_aendern');
  assert.match(b0.geraet.graph, /^sem-house-akkord-[0-9a-f]{6}$/);
  assert.deepEqual(b0.geraet.parameter, KNOEPFE);
  assert.equal(plan.label, 'Find sound: Band-pass: band-pass');
  assert.equal(plan.rev, x.st.projekt.rev);
  assert.ok(fs.existsSync(path.join(x.dir, `${b0.geraet.graph}.json`)));
  assert.ok(fs.existsSync(path.join(x.dir, 'panels', `${b0.geraet.graph}.json`)));
  const c = await x.r.waehle({ platz: 'C', runde: nr });
  assert.deepEqual(c.befehle[0].geraet.parameter, { ...KNOEPFE, k2: 0.44 });
  assert.equal(c.befehle[0].geraet.graph, b0.geraet.graph, 'same structure, same device');
  assert.equal(c.befehle.at(-1).befehl, 'stammbaum_setzen');
  await assert.rejects(() => x.r.zurueck({ runde: nr }), (e) => e.grund === 'kein_stammbaum', 'no tree before a pick is written');
  await x.r.ende();
});

test('station pick adds a node and back restores the graph', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const nr = x.r.lage().runde;
  const plan = await x.r.waehle({ platz: 'C', runde: nr });
  const geraet = plan.befehle[0].geraet, letzt = plan.befehle.at(-1);
  assert.equal(letzt.befehl, 'stammbaum_setzen');
  assert.equal(letzt.spur_id, 's1');
  const baum = letzt.stammbaum;
  assert.equal(baum.graph, 'sem-house-akkord');
  assert.deepEqual(baum.knoten[0], { id: 'n1', eltern: null, werte: KNOEPFE, text: 'start' });
  assert.deepEqual(baum.knoten[1], { id: 'n2', eltern: 'n1', graph: geraet.graph, station: 'inline/bandpass', werte: { k2: 0.44 },
    text: 'Band-pass: band-pass, more resonance' });
  assert.equal(baum.aktiv, 'n2');
  x.st.projekt = lauf(x.st.projekt, plan.befehle);                    // the caller sends the plan to POST /proj/aendern
  assert.equal(x.st.projekt.spuren[0].geraet.graph, geraet.graph);
  const z = await x.r.zurueck({ runde: nr });
  assert.equal(z.befehle[0].befehl, 'spur_aendern');
  assert.equal(z.befehle[0].geraet.graph, 'sem-house-akkord');
  assert.deepEqual(z.befehle[0].geraet.parameter, KNOEPFE, 'the old graph comes back with its knob values');
  assert.equal(z.befehle.at(-1).befehl, 'stammbaum_setzen');
  assert.equal(z.befehle.at(-1).stammbaum.aktiv, 'n1');
  assert.equal(z.label, 'Find sound: back to start');
  x.st.projekt = lauf(x.st.projekt, z.befehle);
  const s = x.st.projekt.spuren[0];
  assert.equal(s.geraet.graph, 'sem-house-akkord');
  assert.deepEqual(s.geraet.parameter, KNOEPFE);
  assert.equal(s.stammbaum.knoten.length, 2, 'the station node stays as a branch');
  await x.r.ende();
  // a knob round on the device continues the tree (the tree is valid for the track's graph)
  x.st.projekt = lauf(x.st.projekt, [{ befehl: 'stammbaum_setzen', spur_id: 's1', stammbaum: baum },
    { befehl: 'spur_aendern', spur_id: 's1', geraet: geraet }]);
  x.r.starte({ spur_id: 's1' });
  const l = x.r.lage();
  assert.deepEqual(l.stammbaum, baum);
  assert.equal(l.zurueck_moeglich, true);
  const k = await x.r.zurueck({ runde: l.runde });
  assert.equal(k.befehle[0].befehl, 'spur_aendern');
  assert.equal(k.befehle[0].geraet.graph, 'sem-house-akkord');
  await x.r.ende();
});

test('a refused graph is listed, the others offered', async () => {
  const x = aufbau();
  const st = { ...BANDPASS, alternativen: [
    { id: 'bad', text: 'wired twice', ops: [{ op: 'kante_neu', von: 'note.hz', nach: 'filter.x' }] }, BANDPASS.alternativen[0], BANDPASS.alternativen[1]] };
  x.r.starte({ spur_id: 's1', station: st });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fertig');
  assert.deepEqual(l.plaetze.map((p) => p.alternative), [undefined, 'bp', 'bp-res']);
  assert.equal(l.station.abgelehnt.length, 1);
  assert.equal(l.station.abgelehnt[0].id, 'bad');
  assert.equal(l.station.abgelehnt[0].grund, 'graph_op');
  assert.equal(x.renderLog[0].varianten.length, 3);
  await x.r.ende();
});

test('a graph the render refuses is listed and the batch is retried one by one', async () => {
  const x = aufbau({ schlecht: (b, dir) => b.g.startsWith('kr-') && fs.readFileSync(path.join(dir, `${b.g}.json`), 'utf8').includes('filter.bp') });
  const st = { id: 's', titel: 'T', entscheidung: 'e', alternativen: [
    { id: 'gut', text: 'good', ops: [{ op: 'knoten_wert', id: 'pegel', feld: 'b', wert: 0.4 }] }, { id: 'schlecht', text: 'bad', ops: [BP] }] };
  x.r.starte({ spur_id: 's1', station: st });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fertig');
  assert.deepEqual(l.plaetze.map((p) => p.alternative), [undefined, 'gut']);
  assert.deepEqual(l.station.abgelehnt.map((a) => [a.id, a.grund]), [['schlecht', 'render_fehler']]);
  assert.match(l.station.abgelehnt[0].text, /translator refused/);
  assert.deepEqual(x.renderLog.map((c) => c.varianten.length), [3, 1, 1, 1], 'the batch, then A and each candidate alone');
  await x.r.ende();
});

test('every alternative refused ends in station_leer and leaves nothing behind', async () => {
  const x = aufbau();
  const st = { id: 's', titel: 'T', entscheidung: 'e', alternativen: [{ id: 'bad', text: 'bad', ops: [{ op: 'kante_neu', von: 'note.hz', nach: 'filter.x' }] }] };
  x.r.starte({ spur_id: 's1', station: st });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fehler');
  assert.equal(l.grund, 'station_leer');
  assert.equal(l.station.abgelehnt.length, 1);
  assert.deepEqual(krDateien(x.dir), []);
  assert.equal(x.renderLog.length, 0);
});

test('ende reloads the stored playback and deletes only the round files', async () => {
  const x = aufbau();
  const fremd = path.join(x.dir, 'kr-aaaaaaaaaaaa.json');
  fs.writeFileSync(fremd, '{}');
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  assert.equal(krDateien(x.dir).length, 2);
  await x.r.ende();
  assert.deepEqual(krDateien(x.dir), ['kr-aaaaaaaaaaaa.json'], 'the file written before the round stays');
  assert.equal(x.calls.filter((c) => c[0] === 'lade' && c[1] === null).length, 1);
  assert.throws(() => x.r.lage(), (e) => e.grund === 'keine_runde');
});

test('a new start, a project close and the idle end clean up as ende does', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  assert.equal(krDateien(x.dir).length, 1);
  x.r.starte({ spur_id: 's1' });                                       // a knob round replaces the station round
  assert.deepEqual(krDateien(x.dir), []);
  assert.equal(x.r.lage().station, undefined, 'a knob round has no station field');
  await x.r.warteFertig();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  assert.equal(krDateien(x.dir).length, 1);
  x.schliess();
  assert.deepEqual(krDateien(x.dir), []);
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const idle = x.timer.filter((h) => !h.weg).find((h) => h.ms !== VERGLEICH_TOTMANN_MS);
  idle.f();
  await tick();
  assert.deepEqual(krDateien(x.dir), []);
});

test('a knob round is unchanged', async () => {
  const x = aufbau();
  const s = x.r.starte({ spur_id: 's1' });
  assert.equal('station' in s, false);
  await x.r.warteFertig();
  await x.r.ende();
});

test('a malformed station is refused before anything is written', () => {
  const x = aufbau();
  for (const st of [null, {}, { ...BANDPASS, alternativen: [] }, { ...BANDPASS, extra: 1 },
    { ...BANDPASS, alternativen: [...BANDPASS.alternativen, ...BANDPASS.alternativen] },
    { ...BANDPASS, alternativen: [{ id: 'x', text: 'x', ops: [{ op: 'nix' }] }] }]) {
    assert.throws(() => x.r.starte({ spur_id: 's1', station: st }), (e) => e.grund === 'argument_ungueltig', JSON.stringify(st)?.slice(0, 60));
  }
  assert.throws(() => x.r.starte({ spur_id: 'nope', station: BANDPASS }), (e) => e.grund === 'spur_unbekannt');
  assert.deepEqual(krDateien(x.dir), []);
});

// --- task 6: the round runs a build path ---------------------------------------------------------------------------------------------------------
const mitKick = (x) => { x.st.projekt = lauf(x.st.projekt, [{ befehl: 'spur_neu', art: 'instrument', name: 'Kick', geraet: { art: 'intern', name: 'bk', graph: 'sem-house-akkord', parameter: { ...KNOEPFE } } }]); return x.st.projekt.spuren.at(-1).id; };

test('path start runs the next station', async () => {
  const x = aufbau();
  const s = x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  assert.equal(s.station.id, 'hohl');
  assert.equal(s.station.bauweg, 'dub-akkord');
  assert.equal(s.station.nr, 1);
  assert.equal(s.station.anzahl, 10);
  await x.r.warteFertig();
  const nr = x.r.lage().runde;
  const plan = await x.r.waehle({ platz: 'B', runde: nr });
  x.st.projekt = lauf(x.st.projekt, plan.befehle);   // the project took the plan
  await x.r.ende();
  const s2 = x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  assert.equal(s2.station.id, 'bits');
  assert.equal(s2.station.nr, 2);
  await x.r.warteFertig();
  await x.r.ende();
});

test('a pick the project did not take leaves its station open', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  await x.r.waehle({ platz: 'B', runde: x.r.lage().runde });   // plan answered, never applied
  await x.r.ende();
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl');
  await x.r.warteFertig();
  await x.r.ende();
});

test('a refused pick plan leaves no device file behind', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const nr = x.r.lage().runde;
  x.st.projekt = lauf(x.st.projekt, [{ befehl: 'spur_loeschen', spur_id: 's1' }]);   // the plan now names a missing track
  const vorher = fs.readdirSync(x.dir).sort();
  await assert.rejects(() => x.r.waehle({ platz: 'B', runde: nr }), (e) => e.grund === 'befehl_fehler');
  assert.deepEqual(fs.readdirSync(x.dir).sort().filter((f) => !KR_NAME.test(f.replace(/\.json$/, ''))), vorher.filter((f) => !KR_NAME.test(f.replace(/\.json$/, ''))));
  await x.r.ende();
});

test('a station that needs the echo is refused before it', () => {
  const x = aufbau();
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'echofilter' }), (e) => e.grund === 'station_braucht' && /fx-echo/.test(e.detail));
  assert.deepEqual(krDateien(x.dir), []);
});

test('duck needs a kick', async () => {
  const x = aufbau();
  const kick = mitKick(x);
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'duck' }), (e) => e.grund === 'station_braucht');
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'duck', kick_id: kick });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fertig', l.text);
  const plan = await x.r.waehle({ platz: 'B', runde: l.runde });
  const d = plan.befehle.find((b) => b.befehl === 'duck_durch_kick');
  assert.deepEqual([d.spur_id, d.kick_id], ['s1', kick]);
  await x.r.ende();
});

test('a path with every station picked answers bauweg_fertig, one with stations left that lack something stays station_braucht', () => {
  const x = aufbau();
  const stationen = JSON.parse(fs.readFileSync(path.join(WURZEL, 'ui', 'project', 'bauwege', 'dub-akkord.json'), 'utf8')).stationen;
  mitGewaehlt(x, stationen.filter((st) => !st.braucht).map((st) => st.id));
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }), (e) => e.grund === 'station_braucht' && /fx-echo/.test(e.detail), 'first one left');
  mitGewaehlt(x, stationen.map((st) => st.id));
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }),
    (e) => e.grund === 'bauweg_fertig' && e.text === 'every station of this build path is picked' && e.detail === '');
  assert.deepEqual(krDateien(x.dir), []);
});

test('unknown path and station', () => {
  const x = aufbau();
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'nope' }), (e) => e.grund === 'bauweg_unbekannt');
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'nope' }), (e) => e.grund === 'station_unbekannt');
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: BANDPASS }), (e) => e.grund === 'argument_ungueltig');
  assert.throws(() => x.r.starte({ spur_id: 's1', station: 'bandpass' }), (e) => e.grund === 'argument_ungueltig');
});

test('a pick writes nothing while Stop Cypher is set and leaves no device behind when it fails', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const nr = x.r.lage().runde;
  const vorher = fs.readdirSync(x.dir).sort();
  x.stop.an = true;
  await assert.rejects(() => x.r.waehle({ platz: 'B', runde: nr }), (e) => e.grund === 'ki_gestoppt');
  assert.deepEqual(fs.readdirSync(x.dir).sort(), vorher, 'no device file');
  x.stop.an = false;
  // the project moved on: the pick is refused before a file is written
  mitKick(x); x.st.projekt = { ...x.st.projekt, rev: x.st.projekt.rev + 1 };
  await assert.rejects(() => x.r.waehle({ platz: 'B', runde: nr }), (e) => e.grund === 'runde_veraltet');
  assert.deepEqual(fs.readdirSync(x.dir).sort(), vorher);
  await x.r.ende();
});

test('a candidate far louder than A is not offered (same ceiling as the knob round)', async () => {
  const x = aufbau();
  const st = { id: 's', titel: 'T', entscheidung: 'e', alternativen: [
    { id: 'leise', text: 'quiet', ops: [BP] }, { id: 'laut', text: 'loud', werte: { k2: 0.99 } }] };
  x.setzePegel((b) => (b.p?.k2 === 0.99 ? 30 : 0));
  x.r.starte({ spur_id: 's1', station: st });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.deepEqual(l.plaetze.map((p) => p.alternative), [undefined, 'leise']);
  assert.deepEqual(l.station.abgelehnt.map((a) => [a.id, a.grund]), [['laut', 'pegel_deckel']]);
  await x.r.ende();
});

test('a request renews the files of a running round', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const datei = path.join(x.dir, krDateien(x.dir)[0]);
  const alt = new Date(Date.now() - 3600_000);
  fs.utimesSync(datei, alt, alt);
  x.r.lage();
  assert.ok(Date.now() - fs.statSync(datei).mtimeMs < 60_000, 'mtime renewed by the request');
  const { raeumeRundenGraphen } = await import('../areas/proj/runden.ts');
  assert.deepEqual(raeumeRundenGraphen(() => {}, x.dir), [], 'a running round is not swept');
  await x.r.ende();
});

test('server start sweeps old round graphs', async () => {
  const { baueRunden, raeumeRundenGraphen } = await import('../areas/proj/runden.ts');
  const dir = ordner();
  const alt = path.join(dir, 'kr-aaaaaaaaaaaa.json'), neu = path.join(dir, 'kr-bbbbbbbbbbbb.json');
  fs.writeFileSync(alt, '{}'); fs.writeFileSync(neu, '{}');
  const stunde = new Date(Date.now() - 3600_000);
  fs.utimesSync(alt, stunde, stunde);
  const log = [];
  const ctx = { quelle: () => 'andreas', kiGestoppt: () => false, log: (z) => log.push(z), verteile() {} };
  const zugang = { offen: () => null, probe: () => null, wiedergabeRev: () => 0, beiSchliessen() {} };
  baueRunden(ctx, {}, zugang, { zielBeat: () => 0 });
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.startsWith('kr-')), ['kr-bbbbbbbbbbbb.json'], 'only the old round file is gone');
  assert.ok(fs.existsSync(path.join(dir, 'sem-house-akkord.json')));
  // a sweep error is logged and never thrown
  const fehler = [];
  assert.deepEqual(raeumeRundenGraphen((z) => fehler.push(z), path.join(dir, 'missing')), []);
  assert.equal(fehler.length, 1);
});

// --- follow-up 1: for a station only the loud side protects the ears --------------------------------------------------------------------------------
test('a candidate far quieter than A is offered and says how much quieter it stays', async () => {
  const x = aufbau();
  const st = { id: 's', titel: 'T', entscheidung: 'e', alternativen: [
    { id: 'leise', text: 'band-pass', ops: [BP] }, { id: 'laut', text: 'loud', werte: { k2: 0.99 } }] };
  x.setzePegel((b) => (b.g !== 'sem-house-akkord' ? -30 : b.p?.k2 === 0.99 ? 30 : 0));
  x.r.starte({ spur_id: 's1', station: st });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fertig');
  assert.deepEqual(l.plaetze.map((p) => p.alternative), [undefined, 'leise']);
  assert.equal(l.plaetze[1].ausgleich_db, 6, 'the match adds what the fader allows');
  assert.match(l.plaetze[1].text, /^band-pass · .+ · 27 dB quieter$/);
  assert.deepEqual(l.station.abgelehnt.map((a) => [a.id, a.grund]), [['laut', 'pegel_deckel']]);
  await x.r.ende();
});

test('a slightly quieter candidate carries no note, the loud side keeps its rule', async () => {
  const { stationImDeckel, leiserRestDb, imDeckel } = await import('../project/sound_runde.ts');
  assert.equal(stationImDeckel(-3, 0), true);
  assert.equal(leiserRestDb(-3, 0), 0);
  assert.equal(leiserRestDb(-10, 0), 4);
  assert.equal(stationImDeckel(-40, 0), true);
  assert.equal(stationImDeckel(20, 0), false);
  assert.equal(stationImDeckel(7, 0), true, 'a louder one the match can follow');
  assert.equal(stationImDeckel(0.5, 0), true);
  assert.equal(stationImDeckel(-40, 0), true);
  assert.equal(imDeckel(-40, 0), false, 'the knob round keeps its rule');
});

// --- follow-up 2: a station that cannot be offered is skipped, it does not block the path ----------------------------------------------------------
const ALLE_LAUT = (b) => (Object.keys(b.p ?? {}).length ? 30 : 0);   // every candidate (not A, whose knob table is empty) is far louder: all refused
const WEG_K = 'p|s1|dub-akkord';
// the project holds a family tree whose chain below the root carries these stations of dub-akkord (what the picks of the path would have written)
const mitGewaehlt = (x, ids) => {
  const knoten = [{ id: 'n1', eltern: null, werte: { ...KNOEPFE }, text: 'start' },
    ...ids.map((id, i) => ({ id: `n${i + 2}`, eltern: `n${i + 1}`, station: `dub-akkord/${id}`, werte: {}, text: id }))];
  x.st.projekt = lauf(x.st.projekt, [{ befehl: 'stammbaum_setzen', spur_id: 's1', stammbaum: { graph: 'sem-house-akkord', aktiv: `n${knoten.length}`, knoten } }]);
};

test('a station with no alternative left is skipped: the next start goes on, the state says so', async () => {
  const x = aufbau();
  x.setzePegel(ALLE_LAUT);
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fehler');
  assert.equal(l.grund, 'station_leer');
  assert.equal(l.station.id, 'hohl');
  assert.equal(l.station.uebersprungen, true);
  assert.ok(l.station.abgelehnt.length > 0 && l.station.abgelehnt.every((a) => a.grund === 'pegel_deckel'));
  assert.deepEqual([...x.r.st.uebersprungen.get(WEG_K)], ['hohl']);
  await x.r.ende();
  x.setzePegel(() => 0);
  const s2 = x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  assert.equal(s2.station.id, 'bits', 'the next start goes on to the next station');
  assert.equal(s2.station.nr, 2);
  assert.equal(s2.station.uebersprungen, undefined, 'a working station is not marked');
  await x.r.warteFertig();
  await x.r.ende();
});

test('a station started by its id runs even when skipped; a pick or a working run clears the mark', async () => {
  const x = aufbau();
  x.r.st.uebersprungen.set(WEG_K, new Set(['hohl']));
  const s = x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'hohl' });
  assert.equal(s.station.id, 'hohl', 'by id, never skipped silently');
  assert.equal(x.r.st.uebersprungen.get(WEG_K).has('hohl'), false, 'the start by id clears the mark');
  await x.r.warteFertig();
  assert.equal(x.r.lage().zustand, 'fertig');
  await x.r.ende();
  x.r.st.uebersprungen.set(WEG_K, new Set(['hohl']));
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'hohl' });
  x.r.st.uebersprungen.get(WEG_K).add('hohl');   // marked again while the round runs
  await x.r.warteFertig();
  await x.r.waehle({ platz: 'B', runde: x.r.lage().runde });
  assert.equal(x.r.st.uebersprungen.get(WEG_K).has('hohl'), false, 'a pick clears the mark');
  await x.r.ende();
});

test('a station by id that fails again is marked again and says so', async () => {
  const x = aufbau();
  x.setzePegel(ALLE_LAUT);
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'hohl' });
  await x.r.warteFertig();
  assert.equal(x.r.lage().station.uebersprungen, true);
  assert.equal(x.r.st.uebersprungen.get(WEG_K).has('hohl'), true);
  await x.r.ende();
});

test('every station picked or skipped answers bauweg_fertig, a skipped station is not offered again', () => {
  const x = aufbau();
  const stationen = JSON.parse(fs.readFileSync(path.join(WURZEL, 'ui', 'project', 'bauwege', 'dub-akkord.json'), 'utf8')).stationen;
  const ids = stationen.map((st) => st.id);
  mitGewaehlt(x, ids.slice(0, 4));
  x.r.st.uebersprungen.set(WEG_K, new Set(ids.slice(4)));
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }), (e) => e.grund === 'bauweg_fertig');
  x.r.st.uebersprungen.set(WEG_K, new Set(ids.slice(5)));
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, ids[4], 'the one not skipped is next');
});

test('the state of a station round carries the family tree, the path of picks and the way back', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  const vor = x.r.lage();
  assert.equal(vor.stammbaum, null, 'no tree before a pick');
  assert.deepEqual(vor.weg, []);
  assert.equal(vor.zurueck_moeglich, false);
  await x.r.warteFertig();
  const plan = await x.r.waehle({ platz: 'B', runde: x.r.lage().runde });
  x.angewendet(plan.label);
  x.st.projekt = lauf(x.st.projekt, plan.befehle);
  await x.r.ende();
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  const l = x.r.lage();
  assert.equal(l.station.id, 'bits');
  assert.equal(l.stammbaum.aktiv, 'n2');
  assert.equal(l.stammbaum.knoten.length, 2);
  assert.deepEqual(l.weg.map((k) => [k.id, k.zweige]), [['n1', 0], ['n2', 0]]);
  assert.match(l.weg[1].text, /^Thin and hollow: /);
  assert.equal(l.zurueck_moeglich, true);
  await x.r.warteFertig();
  // a tree that belongs to another graph than the track's is not shown
  const spur = x.st.projekt.spuren[0];
  x.st.projekt = lauf(x.st.projekt, [{ befehl: 'spur_aendern', spur_id: 's1', geraet: { ...spur.geraet, graph: 'sem-house-akkord' } }]);
  const f = x.r.lage();
  assert.equal(f.stammbaum, null);
  assert.deepEqual(f.weg, []);
  assert.equal(f.zurueck_moeglich, false);
  await x.r.ende();
});

test('a tree of an earlier pick shows in an inline station round too', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const plan = await x.r.waehle({ platz: 'B', runde: x.r.lage().runde });
  x.st.projekt = lauf(x.st.projekt, plan.befehle);
  await x.r.ende();
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  const a = x.r.lage();
  assert.equal(a.zurueck_moeglich, true, 'the active node has a parent');
  assert.deepEqual(a.weg.map((k) => k.id), ['n1', 'n2']);
  await x.r.ende();
});

// --- follow-up: "picked" comes from the family tree ---------------------------------------------------------------------------------------------------
test('a pick whose plan was never applied does not count, even with its label in the history', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  const plan = await x.r.waehle({ platz: 'B', runde: x.r.lage().runde });
  x.angewendet(plan.label);   // the history shows a change with this label, but the project never took the plan: no tree node
  await x.r.ende();
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl');
  await x.r.warteFertig();
  await x.r.ende();
});

test('BACK to a node before a station frees it again, the next start offers it', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  const plan = await x.r.waehle({ platz: 'B', runde: x.r.lage().runde });
  x.st.projekt = lauf(x.st.projekt, plan.befehle);
  await x.r.ende();
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'bits', 'hohl is picked');
  await x.r.warteFertig();
  const z = await x.r.zurueck({ runde: x.r.lage().runde });
  x.st.projekt = lauf(x.st.projekt, z.befehle);
  await x.r.ende();
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl', 'after BACK hohl is offered again');
  await x.r.ende();
});

test('BACK takes the inserts of the undone pick with it: a new pick of the station leaves one stage, not two', async () => {
  const x = aufbau();
  const waehleC = async () => {   // station hohl, place C = low cut 200 Hz = one EQ stage
    x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
    await x.r.warteFertig();
    const plan = await x.r.waehle({ platz: 'C', runde: x.r.lage().runde });
    x.st.projekt = lauf(x.st.projekt, plan.befehle);
    await x.r.ende();
  };
  await waehleC();
  const stufen = () => x.st.projekt.spuren[0].inserts ?? [];
  assert.equal(stufen().length, 1);
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });   // the next station is open, then BACK
  await x.r.warteFertig();
  const z = await x.r.zurueck({ runde: x.r.lage().runde });
  assert.ok(z.befehle.some((b) => b.befehl === 'insert_entfernen'), 'the plan removes the stage the pick added');
  x.st.projekt = lauf(x.st.projekt, z.befehle);
  await x.r.ende();
  assert.equal(stufen().length, 0, 'the project is as before the pick');
  await waehleC();
  assert.equal(stufen().length, 1, 'picked once after BACK: one stage');
});

test('BACK restores the values of a stage a later pick changed and keeps the stage of the earlier pick', async () => {
  const x = aufbau();
  const baum = { graph: 'sem-house-akkord', aktiv: 'n3', knoten: [
    { id: 'n1', eltern: null, werte: KNOEPFE, text: 'start' },
    { id: 'n2', eltern: 'n1', werte: {}, text: 'Echo: free', station: 'dub-akkord/echo', inserts: { neu: ['i1'] } },
    { id: 'n3', eltern: 'n2', werte: {}, text: 'Filter: hc', station: 'dub-akkord/echofilter', inserts: { vorher: { i1: { k4: 0.5 } } } }] };
  x.st.projekt = lauf(x.st.projekt, [{ befehl: 'insert_setzen', strang_id: 's1', pos: 0, art: 'bk', graph: 'fx-echo' },
    { befehl: 'insert_werte_setzen', insert_id: 'i1', werte: { k4: 0.2 } }, { befehl: 'stammbaum_setzen', spur_id: 's1', stammbaum: baum }]);
  x.r.starte({ spur_id: 's1', station: BANDPASS });
  await x.r.warteFertig();
  const z = await x.r.zurueck({ runde: x.r.lage().runde });
  x.st.projekt = lauf(x.st.projekt, z.befehle);
  await x.r.ende();
  const ins = x.st.projekt.spuren[0].inserts;
  assert.equal(ins.length, 1, 'the echo of the earlier node stays');
  assert.equal(ins[0].werte.k4, 0.5, 'its value is the one before the undone pick');
});

test('a path on a track whose graph does not fit is refused before anything is written', async () => {
  const x = aufbau();
  fs.copyFileSync(path.join(WURZEL, 'instruments', 'modular_dsp', 'demos', 'kick-synth.json'), path.join(x.dir, 'kick-synth.json'));
  x.st.projekt = lauf(x.st.projekt, [{ befehl: 'spur_neu', art: 'instrument', name: 'Kick', geraet: { art: 'intern', name: 'bk', graph: 'kick-synth', parameter: {} } }]);
  const vorher = JSON.stringify(x.st.projekt), dateien = fs.readdirSync(x.dir).sort();
  assert.throws(() => x.r.starte({ spur_id: 's2', bauweg: 'dub-akkord' }), (e) => e.grund === 'bauweg_passt_nicht'
    && /Dub chord/.test(e.detail) && /kick-synth/.test(e.detail) && /station/.test(e.detail), 'the sentence names the path, the graph and the station');
  assert.equal(JSON.stringify(x.st.projekt), vorher, 'the project is untouched');
  assert.deepEqual(fs.readdirSync(x.dir).sort(), dateien, 'no file written');
  assert.throws(() => x.r.lage(), (e) => e.grund === 'keine_runde', 'no round started');
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl', 'the fitting track starts');
  await x.r.ende();
});

test('picked stations survive a restart of the server: they are in the project', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  const plan = await x.r.waehle({ platz: 'B', runde: x.r.lage().runde });
  x.st.projekt = lauf(x.st.projekt, plan.befehle);
  await x.r.ende();
  const y = aufbau();   // a new server on the same project
  y.st.projekt = x.st.projekt;
  fs.cpSync(x.dir, y.dir, { recursive: true });   // the device graph the pick wrote sits in the graph folder
  assert.equal(y.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'bits');
  await y.r.warteFertig();
  await y.r.ende();
});

test('a node of another path or of a branch off the way to the active node does not count', async () => {
  const x = aufbau();
  const knoten = [{ id: 'n1', eltern: null, werte: { ...KNOEPFE }, text: 'start' },
    { id: 'n2', eltern: 'n1', station: 'dub-akkord/hohl', werte: {}, text: 'a' },     // a branch, not on the way to n4
    { id: 'n3', eltern: 'n1', station: 'anderer-weg/bits', werte: {}, text: 'b' },
    { id: 'n4', eltern: 'n3', werte: {}, text: 'manual' }];
  x.st.projekt = lauf(x.st.projekt, [{ befehl: 'stammbaum_setzen', spur_id: 's1', stammbaum: { graph: 'sem-house-akkord', aktiv: 'n4', knoten } }]);
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl');
  await x.r.warteFertig();
  await x.r.ende();
});

// --- follow-up: bauweg_fertig ends the old round of the track ---------------------------------------------------------------------------------------
test('a start that answers bauweg_fertig ends the skipped round that was still there', async () => {
  const x = aufbau();
  const ids = JSON.parse(fs.readFileSync(path.join(WURZEL, 'ui', 'project', 'bauwege', 'dub-akkord.json'), 'utf8')).stationen.map((st) => st.id);
  mitGewaehlt(x, ids.filter((id) => id !== 'hohl'));
  x.setzePegel(ALLE_LAUT);
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  assert.equal(x.r.lage().station.uebersprungen, true, 'the last station is skipped');
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }), (e) => e.grund === 'bauweg_fertig');
  assert.equal(x.r.st.laeuft(), false, 'the old round is gone, a poll cannot adopt it again');
  assert.throws(() => x.r.lage(), (e) => e.grund === 'keine_runde');
  assert.deepEqual(krDateien(x.dir), []);
});

test('bauweg_fertig leaves a round of another track alone', async () => {
  const x = aufbau();
  const kick = mitKick(x);
  const ids = JSON.parse(fs.readFileSync(path.join(WURZEL, 'ui', 'project', 'bauwege', 'dub-akkord.json'), 'utf8')).stationen.map((st) => st.id);
  mitGewaehlt(x, ids);
  x.r.starte({ spur_id: kick, station: BANDPASS });
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }), (e) => e.grund === 'bauweg_fertig');
  assert.equal(x.r.st.laeuft(), true, 'the round of the kick track continues');
  await x.r.warteFertig();
  await x.r.ende();
});

// --- follow-up: state.station carries the kick track of the request ---------------------------------------------------------------------------------
test('state.station.kick_id is the kick track of the start, null without one', async () => {
  const x = aufbau();
  const kick = mitKick(x);
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', kick_id: kick }).station.kick_id, kick);
  await x.r.warteFertig();
  assert.equal(x.r.lage().station.kick_id, kick);
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.kick_id, null);
  assert.equal(x.r.starte({ spur_id: 's1', station: BANDPASS }).station.kick_id, null, 'an inline station without a kick');
  await x.r.warteFertig();
  await x.r.ende();
});

// --- follow-up: the mark of a station started by its id is cleared only after the start passed every check -----------------------------------------------
test('a refused start by id keeps the skip mark', async () => {
  const x = aufbau();
  x.r.st.uebersprungen.set(WEG_K, new Set(['hohl']));
  fs.renameSync(path.join(x.dir, 'sem-house-akkord.json'), path.join(x.dir, 'weg.json'));   // the graph file check refuses the start
  assert.throws(() => x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'hohl' }), (e) => e.grund === 'argument_ungueltig');
  assert.equal(x.r.st.uebersprungen.get(WEG_K).has('hohl'), true, 'the refused start left the mark');
  fs.renameSync(path.join(x.dir, 'weg.json'), path.join(x.dir, 'sem-house-akkord.json'));
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'hohl' });
  assert.equal(x.r.st.uebersprungen.get(WEG_K).has('hohl'), false, 'the start that passed clears it');
  await x.r.warteFertig();
  await x.r.ende();
});

// --- the skipped mark outlives a restart (sidecar next to the project) and a temporary render failure is not a skip ------------------------------
const SIDECAR = '.klang-uebersprungen.json';
const neuerProjOrdner = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ks-proj-'));

test('the skipped mark is stored next to the project and a restarted server still goes past the station', async () => {
  const po = neuerProjOrdner();
  const x = aufbau({ projOrdner: po });
  x.setzePegel(ALLE_LAUT);
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  assert.equal(x.r.lage().station.uebersprungen, true);
  const datei = path.join(po, SIDECAR);
  assert.deepEqual(JSON.parse(fs.readFileSync(datei, 'utf8')).wege, { 's1|dub-akkord': ['hohl'] });
  assert.ok(!fs.readdirSync(po).some((n) => n.endsWith('.tmp')), 'no temp file stays');
  await x.r.ende();
  // a new server: a new object, the same project folder
  const y = aufbau({ projOrdner: po });
  assert.equal(y.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'bits', 'the mark survived');
  await y.r.warteFertig();
  await y.r.ende();
});

test('a start by id and a pick clear the stored mark too', async () => {
  const po = neuerProjOrdner();
  fs.writeFileSync(path.join(po, SIDECAR), JSON.stringify({ version: 1, wege: { 's1|dub-akkord': ['hohl', 'bits'] } }));
  const x = aufbau({ projOrdner: po });
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord', station: 'hohl' });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(po, SIDECAR), 'utf8')).wege, { 's1|dub-akkord': ['bits'] });
  await x.r.warteFertig();
  await x.r.waehle({ platz: 'B', runde: x.r.lage().runde });
  await x.r.ende();
});

test('an unreadable or foreign sidecar is ignored and a missing project folder never breaks a round', async () => {
  const po = neuerProjOrdner();
  fs.writeFileSync(path.join(po, SIDECAR), '{not json');
  const x = aufbau({ projOrdner: po });
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl');
  await x.r.warteFertig();
  await x.r.ende();
  const z = aufbau({ projOrdner: path.join(po, 'gibt', 'es', 'nicht') });
  z.setzePegel(ALLE_LAUT);
  z.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await z.r.warteFertig();
  assert.equal(z.r.lage().station.uebersprungen, true, 'the mark still holds in memory');
  await z.r.ende();
});

test('a station whose alternatives only failed in the analysis is not marked skipped: the next start offers it again', async () => {
  const po = neuerProjOrdner();
  const x = aufbau({ analyseFehlt: (b) => Object.keys(b.p ?? {}).length > 0, projOrdner: po });
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.grund, 'station_leer');
  assert.ok(l.station.abgelehnt.length > 0 && l.station.abgelehnt.every((a) => a.grund === 'render_fehler'));
  assert.equal(l.station.uebersprungen, undefined);
  assert.equal(x.r.st.uebersprungen.get(WEG_K)?.has('hohl') ?? false, false);
  assert.ok(!fs.existsSync(path.join(po, SIDECAR)));
  await x.r.ende();
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl');
  await x.r.warteFertig();
  await x.r.ende();
});

test('a station refused only for a missing sample file is not marked skipped and nothing is stored: the next start offers it again', async () => {
  const po = neuerProjOrdner();
  const x = aufbau({ schlecht: (b) => Object.keys(b.p ?? {}).length > 0, schlechtGrund: 'probe_datei_fehlt', projOrdner: po });
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.grund, 'station_leer');
  assert.ok(l.station.abgelehnt.length > 0 && l.station.abgelehnt.every((a) => a.grund === 'probe_datei_fehlt'));
  assert.equal(l.station.uebersprungen, undefined, 'a missing file is a state of the moment');
  assert.equal(x.r.st.uebersprungen.get(WEG_K)?.has('hohl') ?? false, false);
  assert.ok(!fs.existsSync(path.join(po, SIDECAR)), 'no mark is stored across a restart');
  await x.r.ende();
  assert.equal(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl');
  await x.r.ende();
});

test('a station whose graphs the translator refuses for good is marked skipped: the next start goes on', async () => {
  const po = neuerProjOrdner();
  const x = aufbau({ schlecht: (b) => Object.keys(b.p ?? {}).length > 0, projOrdner: po });
  x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.grund, 'station_leer');
  assert.ok(l.station.abgelehnt.length > 0 && l.station.abgelehnt.every((a) => a.grund === 'render_fehler'));
  assert.equal(l.station.uebersprungen, true);
  assert.equal(x.r.st.uebersprungen.get(WEG_K)?.has('hohl'), true);
  await x.r.ende();
  assert.notEqual(x.r.starte({ spur_id: 's1', bauweg: 'dub-akkord' }).station.id, 'hohl');
  await x.r.warteFertig();
  await x.r.ende();
});

const ALT = (id, werte) => ({ id, text: id, ops: [BP], werte });
const station = (id, alternativen) => ({ id, titel: 'T', entscheidung: 'e', alternativen });

test('a place that measures exactly like A is not offered and is listed as refused', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: station('s', [ALT('echt'), { id: 'gleich', text: 'same', werte: { k3: 0.77 } }]) });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.equal(l.zustand, 'fertig');
  assert.deepEqual(l.plaetze.map((p) => p.alternative), [undefined, 'echt']);
  assert.deepEqual(l.station.abgelehnt.map((a) => [a.id, a.grund]), [['gleich', 'kein_unterschied']]);
  await x.r.ende();
});

test('when no place differs from A the round ends as it does when every alternative is refused', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: station('s', [{ id: 'gleich', text: 'same', werte: { k3: 0.77 } }]) });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.deepEqual([l.zustand, l.grund], ['fehler', 'station_leer']);
  assert.deepEqual(l.station.abgelehnt.map((a) => a.grund), ['kein_unterschied']);
  await x.r.ende();
});

test('no word twice in one round: a place whose difference has no free word is not offered', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: station('s', [ALT('p', { k4: 0.74 }), ALT('q', { k4: 0.75 })]) });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.deepEqual(l.plaetze.map((p) => p.alternative), [undefined, 'p']);
  assert.equal(l.plaetze[1].wort, 'brighter');
  assert.deepEqual(l.station.abgelehnt.map((a) => [a.id, a.grund]), [['q', 'wort_vergeben']]);
  await x.r.ende();
});

test('a place that differs from A below the word threshold counts as no audible difference and the station is not marked provisional', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: station('s', [ALT('echt'), { id: 'winzig', text: 'tiny', werte: { k3: 0.66 } }]) });
  await x.r.warteFertig();
  const l = x.r.lage();
  assert.deepEqual(l.station.abgelehnt.map((a) => [a.id, a.grund]), [['winzig', 'kein_unterschied']]);
  assert.equal(x.r.st.r.vorlaeufig.size, 0);
  await x.r.ende();
});

test('the word memory is dropped when the project closes and stays under a fixed size', async () => {
  const x = aufbau();
  x.r.starte({ spur_id: 's1', station: station('s', [ALT('p', { k4: 0.74 })]) });
  await x.r.warteFertig();
  assert.ok(x.r.st.worte.size > 0);
  x.schliess();
  assert.equal(x.r.st.worte.size, 0);
  await x.r.ende();
});

test('a place of the same alternative keeps its word from round to round, whatever the order of the round', async () => {
  const x = aufbau();
  const worte = async (alts) => {
    x.r.starte({ spur_id: 's1', station: station('s', alts) });
    await x.r.warteFertig();
    const l = x.r.lage();
    await x.r.ende();
    return Object.fromEntries(l.plaetze.slice(1).map((p) => [p.alternative, p.wort]));
  };
  const P = ALT('p', { k4: 0.71 }), Q = ALT('q', { k4: 0.72 });
  const eins = await worte([P, Q]);
  assert.deepEqual(eins, { p: 'brighter', q: 'more sub' });
  assert.deepEqual(await worte([Q, P]), eins, 'swapped order, same words');
  assert.deepEqual(await worte([P, Q]), eins);
});
