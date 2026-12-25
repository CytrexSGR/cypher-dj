// Set to project (slice 1): the pure converter project/set_project.ts with a hand-made journal and a live container built by commands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BEAT, stromSpur } from '../project/model.ts';
import { livePlayer } from './support/project.mjs';
import { pruefeProjekt } from '../project/model_check_project.ts';
import { fuehreListeAus, pruefeGrenzen } from '../project/commands.ts';
import { passendeLaenge } from '../project/set_project_passend.ts';
import { wendeMusterAn } from '../project/pattern_clip.ts';
import { JAM_TAKTE, jamSchleife, schleifenErgebnis } from '../project/jam_loop.ts';
import { abschnittTakte, journalLeser, leseJournal, setZuProjekt, zeitachse, SetFehler } from '../project/set_project.ts';
import { musterZuEreignissen } from '../../generator/src/pattern_ereignisse.mjs';
import { kompiliere } from '../../generator/src/compile.mjs';
import { ereignisse } from '../../generator/src/window.mjs';

const KLAENGE = [['bd:0', 0], ['bd:1', 1], ['hh:0', 3], ['sd:0', 5]].map(([name, note]) => ({ name, note }));
const leer4 = () => [{ typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }, { typ: 'leer' }];

// a live container with the streams 1, 2 and 5 and a hall send on the track of stream 5
function liveProjekt() {
  const p = fuehreListeAus(livePlayer(leer4()), [
    { befehl: 'platz_setzen', platz: 3, typ: 'strudel' }, { befehl: 'strom_spur_neu', strom: 1 }, { befehl: 'strom_spur_neu', strom: 5 },
  ]).projekt;
  return fuehreListeAus(p, [{ befehl: 'strom_send', spur_id: stromSpur(p, 5).id, ziel: 'hall', db: -6 }]).projekt;
}
function evalCode(code) {
  const erg = musterZuEreignissen({ code, takte: JAM_TAKTE });
  assert.ok(erg.ok, JSON.stringify(erg));
  return erg;
}
const loopVon = (code) => { try { return jamSchleife(evalCode(code)).loop_takte; } catch (e) { return { fehler: String(e) }; } };
const strudelNoten = (code, loop, spur) => {
  const erg = evalCode(code);
  const kit = spur.geraet?.art === 'intern' && spur.geraet.name === 'kit' ? spur.geraet.kit : null;
  const l = loop === 0 ? jamSchleife(erg).loop_takte : loop;
  const r = wendeMusterAn(schleifenErgebnis(erg, l), spur, kit ? KLAENGE : null, kit, () => 0);
  assert.ok(!('grund' in r), JSON.stringify(r));
  return { noten: r.noten.map((n) => ({ beat: n.beat, laenge: n.laenge, ton: n.ton, vel: n.vel })), loop_takte: l, huellkurven: r.huellkurven, ohne_ziel: r.ohne_ziel };
};
const deps = { strudelNoten, loopVon, kitKlaenge: () => KLAENGE };

const stromRow = (strom, text, o = {}) => ({ strom, text, versatz: 0, von: 'cypher', bezeichnung: null, nr: 1, ab_beat: 0, ...o });
function kopf(o = {}) {
  return { art: 'kopf', v: 1, zeit: '2026-12-11T10:00:00Z', datei: '/m/set1.wav', uhr: { beat: 16, bpm: 128, sample: 0 }, taktart: [4, 4], live: { slug: 'live', rev: 3 },
    stroeme: [stromRow(1, 's("bd*4")'), stromRow(5, 'note("c3 e3")')], graphen: { 'erz/5': 'bass1' }, regler: {}, wirt: {}, kit: { name: 'minikit' }, maschinen: [], ...o };
}
const ende = (beat) => ({ art: 'ende', zeit: '2026-12-11T10:05:00Z', uhr: { beat, bpm: 128, sample: 0 }, maschinen_verlauf: {} });
const journal = (...zeilen) => leseJournal(zeilen.map((z) => JSON.stringify(z)).join('\n'));
// 16 bars from kern beat 16 (kern bar 4)
const DATEI = { s0: 0, rate: 48000, frames: Math.round(16 * 4 * 60 / 128 * 48000) };
const lauf = (zeilen, o = {}) => setZuProjekt({ journal: journal(kopf(o.kopf), ...zeilen, ende(80)), live: liveProjekt(), endeDatei: DATEI, ...o.eingabe }, deps);
const spurAn = (p, strom, ergebnis) => p.spuren.find((s) => s.id === ergebnis.spuren.find((x) => x.quelle === `strom ${strom}`)?.spur_id);

test('phase: a pattern that landed at kern bar 6 starts its clip at cycle 6 of the loop, as the planer queries the absolute cycle', () => {
  const code = 'note("<c3 e3 g3 b3>")';
  // what the planer sends for the bar at kern beat 24 (cycle 6), with a versatz of 0 and of 1 (`.late(1)`): asked the way window.mjs asks
  const planer = (versatz) => ereignisse([{ ab: 0, nr: 1, muster: versatz ? kompiliere(code).muster.late(versatz) : kompiliere(code).muster }], { midi: true }, 24, 28, 4, null).evs[0];
  assert.equal(planer(0).note, 55, 'cycle 6 is the third item (6 mod 4 = 2)');
  assert.equal(planer(1).note, 52, 'with versatz 1 the cycle is 6 - 1 = 5, the second item');
  for (const versatz of [0, 1]) {
    // B0 = kern beat 24 = kern bar 6: the project starts where the pattern landed
    const r = lauf([{ art: 'muster', beat: 24, strom: 5, nr: 2, text: code, versatz }], { kopf: { uhr: { beat: 24, bpm: 128, sample: 0 } } });
    const clip = spurAn(r.projekt, 5, r).clips[0];
    assert.equal(clip.muster.phase_takte, (6 - versatz) % 4);
    assert.equal(clip.noten[0].ton, planer(versatz).note, `versatz ${versatz}: the first note of the clip is what the planer sends for the same bar`);
  }
});

test('time axis: the offset of the first sample moves bar 1 to the next bar line', () => {
  // 0.5 s into the clock beat 16: 17.0667 beats, bar 1 at beat 20, 2.9333 beats = 1.375 s into the WAV
  const z = zeitachse({ uhr: { beat: 16, bpm: 128, sample: 0 } }, null, { s0: 24000, rate: 48000, frames: 48000 * 30 }, 4);
  assert.equal(z.B0, 20);
  assert.equal(z.versatz_s, 1.375);
  assert.equal(z.takte, Math.floor((17.0666666667 + 30 * 128 / 60 - 20) / 4));
  // exactly on a bar line: no shift
  assert.equal(zeitachse({ uhr: { beat: 16, bpm: 120, sample: 0 } }, null, { s0: 0, rate: 48000, frames: 48000 * 8 }, 4).versatz_s, 0);
  // no end file: a hint
  assert.ok(zeitachse({ uhr: { beat: 16, bpm: 120, sample: 0 } }, { uhr: { beat: 32 } }, null, 4).hinweise.length > 0);
});

test('a recording without a head line or a bar is refused', () => {
  assert.throws(() => leseJournal('{"art":"muster"}\nnot json'), (e) => e instanceof SetFehler && e.grund === 'journal_kaputt');
  assert.throws(() => setZuProjekt({ journal: journal(kopf(), ende(17)), live: liveProjekt(), endeDatei: { s0: 0, rate: 48000, frames: 48000 } }, deps),
    (e) => e instanceof SetFehler && e.grund === 'set_zu_kurz');
});

test('reading a very long journal keeps a bounded number of control moves: the last one per control and step, every other line', () => {
  const zug = (i, pfad) => ({ art: 'regler', beat: 16 + i / 100, pfad, wert: i, halter: 'mensch' });
  const zeilen = [kopf(), ...Array.from({ length: 4000 }, (_, i) => zug(i, `spur/${1 + (i % 2)}/fader`)),
    { art: 'muster', beat: 56, strom: 5, nr: 2, text: 'note("g3")', versatz: 0 }, ende(80)].map((z) => JSON.stringify(z));
  const leser = journalLeser(500);
  for (const z of zeilen) leser.zeile(z);
  const j = leser.fertig();
  const regler = j.zeilen.filter((z) => z.art === 'regler');
  assert.ok(regler.length <= 500 && regler.length > 60, `${regler.length} moves kept`);
  assert.deepEqual(regler.slice(-2).map((z) => z.wert), [3998, 3999], 'the last value of every control stays');
  assert.equal(j.zeilen.at(-1).art, 'muster');
  assert.ok(j.thinned > 0);
  assert.ok(regler.every((z, i) => i === 0 || z.beat >= regler[i - 1].beat), 'the order stays');
  const voll = leseJournal(zeilen.join('\n'));
  assert.equal(voll.zeilen.length, 4001, 'a journal of normal size is read whole');
  assert.equal(voll.gerastert, undefined);
  const r = setZuProjekt({ journal: j, live: liveProjekt(), endeDatei: DATEI }, deps);
  assert.ok(r.hinweise.some((h) => /very long/.test(h)), r.hinweise.join('; '));
});

test('a very long journal is thinned by value, not by time: a short kill, a mute tap and a hold survive among dense rides', () => {
  // four faders riding all the time (a move every 0.1 beat), one of them killed for one beat; a mute held for half a beat
  const zug = (beat, pfad, wert) => ({ art: 'regler', beat: Math.round(beat * 1e6) / 1e6, pfad, wert, halter: 'mensch' });
  const zeilen = [];
  for (let i = 0; i < 12000; i++) {
    const beat = 16 + i / 10;
    for (let k = 1; k <= 4; k++) {
      const gekillt = k === 1 && beat >= 600 && beat < 601;
      zeilen.push(zug(beat, `spur/${k}/fader`, gekillt ? -200 : -12 + 10 * Math.sin(i / (30 + 7 * k))));
    }
  }
  zeilen.push(zug(700, 'spur/1/mute', 0), zug(700.25, 'spur/1/mute', 1), zug(700.75, 'spur/1/mute', 0));
  zeilen.sort((a, b) => a.beat - b.beat);
  const leser = journalLeser(6000);
  for (const z of [kopf(), ...zeilen, ende(80)]) leser.zeile(JSON.stringify(z));
  const j = leser.fertig();
  const regler = j.zeilen.filter((z) => z.art === 'regler');
  assert.ok(regler.length <= 6000, `${regler.length} moves kept of ${zeilen.length}`);
  assert.ok(regler.some((z) => z.pfad === 'spur/1/fader' && z.wert === -200 && z.beat >= 600 && z.beat < 601), 'the kill is there');
  assert.deepEqual(regler.filter((z) => z.pfad === 'spur/1/mute').map((z) => z.wert), [0, 1, 0], 'the mute tap is there');
  // the promise of the hint: at every move of the night the kept value in force differs by less than the named amount
  const abweichung = 0.3 * j.thinned;
  assert.ok(j.thinned >= 1 && abweichung < 20, `thinned ${j.thinned}`);
  assert.equal(j.gerastert, undefined, 'no time raster was needed');
  const gilt = new Map(), behalten = new Set(regler.map((z) => `${z.pfad} ${z.beat}`));
  for (const z of zeilen) {
    if (behalten.has(`${z.pfad} ${z.beat}`)) gilt.set(z.pfad, z.wert);
    assert.ok(Math.abs(gilt.get(z.pfad) - z.wert) < abweichung + 1e-9, `${z.pfad} at ${z.beat}: ${gilt.get(z.pfad)} for ${z.wert}`);
  }
  const r = setZuProjekt({ journal: j, live: liveProjekt(), endeDatei: DATEI }, deps);
  assert.ok(r.hinweise.some((h) => /very long/.test(h) && /dB/.test(h)), r.hinweise.join('; '));
});

// A project ends at MAX_BEAT: 12 hours at 140 BPM are more than that. The set is converted as far as a project reaches, and says so.
test('a set longer than a project can hold is converted up to the limit, with a hint, instead of not at all', () => {
  const frames = Math.round(100800 * 60 / 128 * 48000);
  const r = lauf([
    { art: 'muster', beat: 32, strom: 5, nr: 2, text: 'note("g3 b3")', versatz: 0 },
    { art: 'regler', beat: 40, pfad: 'spur/1/fader', wert: -6, halter: 'mensch' },
    { art: 'ansage', beat: 100200, text: 'past the end' },
    { art: 'muster', beat: 100400, strom: 5, nr: 3, text: 'note("c3")', versatz: 0 },
    { art: 'regler', beat: 100500, pfad: 'spur/1/fader', wert: -40, halter: 'mensch' },
  ], { eingabe: { endeDatei: { s0: 0, rate: 48000, frames } } });
  assert.equal(r.takte, MAX_BEAT / 4);
  assert.equal(r.projekt.loop.bis_beat, MAX_BEAT);
  const g = pruefeProjekt(JSON.parse(JSON.stringify({ ...r.projekt, name: 'long' })));
  assert.ok(!('fehler' in g), g.fehler);
  assert.ok(r.abschnitte.every((a) => a.bis_takt <= MAX_BEAT / 4));
  assert.ok(r.projekt.spuren.every((s) => s.clips.every((c) => c.start_beat + c.laenge_beats <= MAX_BEAT + 1e-6)));
  assert.ok(r.hinweise.some((h) => /longer than a project/.test(h) && /25000 of 25200/.test(h)), r.hinweise.join('; '));
});

test('two streams and three pattern switches: clips at the right bars with notes; the result is a production project', () => {
  const r = lauf([
    { art: 'muster', beat: 32, strom: 5, nr: 2, text: 'note("g3 b3")', versatz: 0 },
    { art: 'muster', beat: 48, strom: 1, nr: 2, text: 's("hh*8")', versatz: 0 },
    { art: 'muster', beat: 64, strom: 5, nr: 3, text: 'silence', versatz: 0 },
  ]);
  const p = r.projekt;
  assert.equal(r.takte, 16);
  const k1 = spurAn(p, 1, r), k5 = spurAn(p, 5, r);
  assert.deepEqual(k1.clips.map((c) => c.start_beat), [0, 32]);
  assert.deepEqual(k5.clips.map((c) => c.start_beat), [0, 16]);
  assert.equal(k5.clips[1].laenge_beats, 32);   // bar 5 to bar 13, silence from bar 13
  assert.ok(k1.clips.every((c) => c.noten.length > 0) && k5.clips.every((c) => c.noten.length > 0));
  assert.equal(k1.geraet.kit, 'minikit');
  assert.equal(k5.geraet.graph, 'bass1');
  assert.equal(p.live, undefined); assert.equal(p.plaetze, undefined);
  assert.ok(!p.spuren.some((s) => s.art === 'strom'));
  assert.equal(p.gruppen.length, 1); assert.equal(p.gruppen[0].name, 'Streams'); assert.equal(p.gruppen[0].strudel, undefined);
  assert.equal(p.tempo_bpm, 128);
  const g = pruefeProjekt(JSON.parse(JSON.stringify(p)));
  assert.ok('projekt' in g, JSON.stringify(g));
  assert.equal(r.abschnitte[0].von_takt, 1);
});

test('a graph swap on stream 5 makes two tracks: the first is silent from the swap, the second plays', () => {
  const r = lauf([{ art: 'graph', beat: 48, kanal: 'strom/5', name: 'lead2' }]);
  const p = r.projekt;
  const alt = r.spuren.filter((x) => x.quelle === 'strom 5');
  assert.equal(alt.length, 2);
  const [a, b] = alt.map((x) => p.spuren.find((s) => s.id === x.spur_id));
  assert.equal(a.geraet.graph, 'bass1'); assert.equal(b.geraet.graph, 'lead2');
  assert.equal(a.clips.at(-1).start_beat + a.clips.at(-1).laenge_beats, 32);
  assert.equal(b.clips[0].start_beat, 32);
  assert.equal(b.name, `${a.name} 2`);
  assert.notEqual(a.id, b.id); assert.notEqual(a.nr, b.nr);
  assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(p))));
});

test('rides: a fader lane starts with the value of the head, a bk knob and a send give lanes; other paths go to the hints', () => {
  const nr5 = liveProjekt().spuren.find((s) => s.strom === 5).nr;
  const r = lauf([
    { art: 'regler', beat: 24, pfad: `spur/${nr5}/fader`, wert: -6, halter: 'mensch' },
    { art: 'regler', beat: 30, pfad: 'deck/1/fader', wert: -4, halter: 'mensch' },
    { art: 'regler', beat: 31, pfad: 'deck/1/fader', wert: -5, halter: 'mensch' },
    { art: 'regler', beat: 33, pfad: `spur/${nr5}/fader`, wert: -4, halter: 'huelle' },
    { art: 'regler', beat: 36, pfad: 'strom/5/bk/3', wert: 0.9, halter: 'mensch' },
    { art: 'regler', beat: 36, pfad: `spur/${nr5}/send/1`, wert: -2, halter: 'mensch' },
    { art: 'regler', beat: 40, pfad: `spur/${nr5}/fader`, wert: -3, halter: 'mensch' },
  ], { kopf: { regler: { [`spur/${nr5}/fader`]: -12 } } });
  const s = spurAn(r.projekt, 5, r);
  const ziele = (s.automation ?? []).map((l) => l.ziel).sort();
  assert.deepEqual(ziele, ['fader', 'geraet.k3', `send.${liveProjekt().returns[0].id}`].sort());
  const f = s.automation.find((l) => l.ziel === 'fader');
  assert.deepEqual(f.punkte.map((x) => [x.beat, x.wert]), [[0, -12], [8, -6], [24, -3]]);
  assert.equal(s.fader_db, -12);
  assert.ok(r.hinweise.some((h) => h.includes('not converted yet') && h.includes('deck/1/fader (2 moves)')), JSON.stringify(r.hinweise));
});

test('sections: boundaries closer than four bars merge, an announcement names the section', () => {
  const r = lauf([
    { art: 'muster', beat: 32, strom: 5, nr: 2, text: 'note("g3 b3")', versatz: 0 },
    { art: 'ansage', beat: 32, text: 'Break' },
    { art: 'muster', beat: 36, strom: 1, nr: 2, text: 's("hh*8")', versatz: 0 },
    { art: 'tempo', beat: 40, bpm: 130, dauer_beats: 0 },
  ]);
  assert.deepEqual(r.abschnitte.map((a) => [a.name, a.von_takt, a.bis_takt]), [['Section A', 1, 4], ['Break', 5, 16]]);
  assert.deepEqual((r.projekt.marker ?? []).map((m) => [m.beat, m.name]), [[0, 'Section A'], [16, 'Break']]);
  assert.ok(r.hinweise.some((h) => h.includes('tempo changed at bar 7 (128 -> 130 BPM)')), JSON.stringify(r.hinweise));
  assert.equal(r.projekt.kommentare[0].beat, 0);
});

test('a Surge stream gives a legal project track', () => {
  const live = fuehreListeAus(liveProjekt(), [{ befehl: 'strom_spur_neu', strom: 2 }]).projekt;
  const k = kopf({ wirt: { bass: { klang: 'Rumble' } }, stroeme: [stromRow(2, 'note("c2")')] });
  const r = setZuProjekt({ journal: journal(k, ende(80)), live, endeDatei: DATEI }, deps);
  assert.ok(r.projekt.spuren.some((s) => s.geraet?.name === 'surge' && s.freeze === null), JSON.stringify(r.spuren));
  const g = pruefeProjekt(JSON.parse(JSON.stringify(r.projekt)));
  assert.equal(g.fehler, undefined);
});

// found on the owner's own sets: every one of them was refused
test('a long evening has more boundaries than a project has markers: sections join, announcements stay', () => {
  const T = 1200, zeilen = Array.from({ length: T / 8 }, (_, i) => ({ art: 'muster', beat: 16 + 32 * i, strom: 5, nr: 2 + i, text: i % 2 ? 'note("g3")' : 'note("c3")', versatz: 0 }));
  zeilen.push({ art: 'ansage', beat: 16 + 4 * 804, text: 'Peak' });
  zeilen.sort((a, b) => a.beat - b.beat);
  const e = { s0: 0, rate: 48000, frames: T * 4 * 60 / 128 * 48000 };
  const r = setZuProjekt({ journal: journal(kopf(), ...zeilen, ende(16 + T * 4)), live: liveProjekt(), endeDatei: e }, deps);
  assert.ok(r.projekt.marker.length <= 64 && r.projekt.marker.length > 32, `${r.projekt.marker.length} markers`);
  assert.ok(r.abschnitte.some((a) => a.name === 'Peak' && a.von_takt === 805), JSON.stringify(r.abschnitte.slice(0, 3)));
  assert.equal(r.abschnitte[0].von_takt, 1);
  assert.ok(r.hinweise.some((h) => /64 markers/.test(h)), r.hinweise.join('; '));
  // announcements alone can be too many as well
  const alle = Array.from({ length: 500 }, (_, i) => 1 + 4 * i);
  assert.ok(abschnittTakte(alle, new Set(alle)).behalten.length <= 64);
});

test('a send that stood closed at the start is a legal project send', () => {
  const live = liveProjekt(), id = live.returns[0].id;
  for (const s of live.spuren) if (s.art === 'strom') s.sends = [{ id, db: -200 }];
  const r = setZuProjekt({ journal: journal(kopf(), ende(80)), live, endeDatei: DATEI }, deps);
  const sends = r.projekt.spuren.flatMap((s) => s.sends ?? []);
  assert.ok(sends.length > 0 && sends.every((x) => x.db > -200), JSON.stringify(sends));
  assert.ok('projekt' in pruefeProjekt(JSON.parse(JSON.stringify(r.projekt))));
});

test('the fader of the container strip that holds the streams goes onto the streams group', () => {
  // the live project puts the strudel module on place C = strip pad/1
  const r = lauf([], { kopf: { regler: { 'pad/1/fader': -6, 'pad/2/fader': -12 } } });
  assert.equal(r.projekt.gruppen[0].fader_db, -6);
  assert.equal(lauf([]).projekt.gruppen[0].fader_db, 0, 'without a head value the group keeps its fader');
});

// The set ends where the recording ends. The end line ties beats to samples; the head tempo alone is wrong once the tempo changed.
test('the end of a set comes from the end line, taken back to the last recorded sample', () => {
  const kopfZeile = { uhr: { beat: 16, bpm: 120, sample: 0 } };
  const datei = { s0: 0, rate: 48000, frames: 48000 * 60 };
  // one minute, most of it at 150 BPM: the end line is written two seconds after the last sample
  const schluss = { uhr: { beat: 16 + 145 + 5, bpm: 150, sample: 48000 * 62 } };
  assert.equal(zeitachse(kopfZeile, schluss, datei, 4).endBeat, 161);
  // a kern restart breaks the tie between beats and samples: the length from the samples, never short of the last event
  assert.equal(zeitachse(kopfZeile, schluss, datei, 4, 40, true).endBeat, 16 + 120);
  assert.equal(zeitachse(kopfZeile, schluss, datei, 4, 150, true).endBeat, 150);
  // an end line with no usable sample count
  assert.equal(zeitachse(kopfZeile, { uhr: { beat: 80, bpm: 120, sample: 0 } }, datei, 4, 40).endBeat, 16 + 120);
});

test('a set with more notes than a project holds is converted as far as it fits, and a hint names the bar', async () => {
  const takte = 2000;
  const mit = (text, o = {}) => (hoechstens) => setZuProjekt({ journal: journal(kopf({ stroeme: [stromRow(5, text)] }), ende(16 + takte * 4)), live: liveProjekt(),
    endeDatei: { s0: 0, rate: 48000, frames: Math.round(takte * 4 * 60 / 128 * 48000) }, ...(hoechstens ? { hoechstens } : {}) }, { ...deps, ...o });
  const dicht = mit('note("c3*64")');
  assert.throws(() => pruefeGrenzen(dicht().projekt), { grund: 'zu_gross' }, 'the whole set would be a project that takes no edit');
  const r = await passendeLaenge(dicht);
  assert.doesNotThrow(() => pruefeGrenzen(r.projekt));
  assert.ok(r.takte > 700 && r.takte < 1024, `${r.takte} bars`);
  assert.equal(r.abschnitte.at(-1).bis_takt, r.takte);
  assert.equal(r.hinweise.filter((h) => h.includes(`up to bar ${r.takte} of ${takte}`)).length, 1);
  // a set that fits is built once and says nothing
  let mal = 0;
  const klein = await passendeLaenge((h) => { mal++; return mit('note("c3")')(h); });
  assert.deepEqual([mal, klein.takte, klein.hinweise.some((h) => h.includes('up to bar'))], [1, takte, false]);
  // a machine run that was left out for the limit shortens the set too
  const maschinen = (projekt, z) => ({ projekt, hinweise: [], spuren: [], ...(z.takte > 1200 ? { zu_gross: true } : {}) });
  assert.equal((await passendeLaenge(mit('note("c3")', { maschinen }))).takte, 1125);
});

test('many tempo lines give one hint', () => {
  const r = lauf([{ art: 'tempo', beat: 40, bpm: 130, dauer_beats: 0 }, { art: 'tempo', beat: 41, bpm: 131, dauer_beats: 0 }]);
  assert.equal(r.hinweise.filter((h) => h.includes('tempo changed')).length, 1);
});
