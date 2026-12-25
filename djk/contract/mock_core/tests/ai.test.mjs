// node --test tests/ai.test.mjs: KI-Stopp, KI-Freigabe, LEDs und übrige Sofort-Befehle
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { BEFEHLE } from '../contract.mjs';
import { fahre } from '../sequences_fast.mjs';
import { S, ID, inhalt, arbeitsbestand, sende, erwarte, wert, hand, teil, q, deckRein } from './help.mjs';

const gruen = (r) => assert.ok(r.ok, r.fehler.join('\n'));
const AB = arbeitsbestand({ materialien: [{ beats: 400 }] });
const cfg = { arbeitsbestand: AB };

test('ki_stopp (E-a): alle cypher-Teile ab (ki_stopp), kein Fader gesenkt, danach ki_gestoppt; frei nur von andreas', () => {
  const r = fahre([
    ...deckRein(3, { id0: 10, ab: 8, mid: ID, quelle: 'cypher' }),
    sende(1000, ['/k/ki/spur', 'hss', 1, 'leitstand', 'pad/1,deck/2']),
    sende(S(9), teil(2, 'cypher', 'p1', 0, 'deck/1/eq/mitte', 16, 16, -10)),
    sende(S(9), teil(3, 'cypher', 'p1', 1, 'deck/1/eq/hoch', 40, 0, -10)),
    sende(S(20), ['/k/ki/stopp', 'hs', 4, 'leitstand']),
    erwarte(S(20) + 512, q(2, 'cypher', 7, null, 'ki_stopp')),
    erwarte(S(20) + 512, q(3, 'cypher', 7, null, 'ki_stopp')),
    erwarte(S(20) + 512, ['/e/ki', 'ish', 1, 'ki_stopp', null]),
    wert(S(22) + 256, 'pad/1/fader', 0),     // Entscheidung E-a: die KI-Spur (pad/1) wird nicht gesenkt (vorher −30, dann −200)
    wert(S(24) + 512, 'pad/1/fader', 0),
    sende(S(26), teil(5, 'cypher', 'p2', 0, 'deck/1/eq/tief', 30, 0, -3)),
    erwarte(S(26) + 512, q(5, 'cypher', 6, null, 'ki_gestoppt')),
    sende(S(27), ['/k/ki/frei', 'hs', 6, 'leitstand']),
    erwarte(S(27) + 512, q(6, 'leitstand', 6, null, 'nur_hand')),
    sende(S(28), ['/k/ki/frei', 'hs', 7, 'andreas']),
    erwarte(S(28) + 512, ['/e/ki', 'ish', 0, 'frei', null]),
    sende(S(30), teil(8, 'cypher', 'p3', 0, 'deck/1/eq/tief', 34, 0, -3)),
    erwarte(S(34), q(8, 'cypher', 3, S(34))),
  ], { cfg });
  gruen(r);
});

test('Stopp-Taste am Controller wirkt wie /k/ki/stopp; Freigabe plus Stopp wie /k/ki/frei', () => {
  const r = fahre([
    sende(1000, teil(1, 'cypher', 'p1', 0, 'deck/1/eq/mitte', 16, 16, -10)),
    hand(S(20), 'taste/stopp', 1),
    erwarte(S(20), q(1, 'cypher', 7, S(20), 'ki_stopp')),
    erwarte(S(20), ['/e/taste', 'sihd', 'stopp', 127, S(20), null]),
    hand(S(22), 'taste/freigabe', 1), hand(S(22) + 100, 'taste/stopp', 1),
    erwarte(S(23), ['/e/ki', 'ish', 0, 'freigabe', null]),
  ], { cfg });
  gruen(r);
});

test('LED, Kiste, Mapping, Latenz, Stufe, Vorschlagskanal: angenommen; falsche Namen abgelehnt', () => {
  const r = fahre([
    sende(1000, ['/k/led', 'hssi', 1, 'leitstand', 'vorschlag', 2]),
    sende(1000, ['/k/led', 'hssi', 2, 'leitstand', 'gibtsnicht', 1]),
    sende(1000, ['/k/kiste', 'hs', 3, 'leitstand']),
    sende(1000, ['/k/mapping', 'hss', 4, 'leitstand', 'beispiel']),
    sende(1000, ['/k/latenz', 'hssi', 5, 'leitstand', 'erz/2', 512]),
    sende(1000, ['/k/ki/stufe', 'hsi', 6, 'leitstand', 4]),
    sende(1000, ['/k/vorschlag_kanal', 'hss', 7, 'leitstand', 'deck/2']),
    erwarte(1600, q(1, 'leitstand', 3)), erwarte(1600, q(2, 'leitstand', 6, null, 'ausserhalb_bereich')),
    erwarte(1600, q(3, 'leitstand', 3)), erwarte(1600, q(4, 'leitstand', 3)), erwarte(1600, q(5, 'leitstand', 3)),
    erwarte(1600, q(6, 'leitstand', 6, null, 'ausserhalb_bereich')), erwarte(1600, q(7, 'leitstand', 3)),
  ], { cfg });
  gruen(r);
});

test('/k/latenz (rollslip task 11): MIDI streams 1, 2, 3, 5, 6, 7, 9, 10 and fx/1..4 with 0..48000 samples are stored, else ausserhalb_bereich', () => {
  const ok = [['erz/1', 0], ['erz/2', 480], ['erz/3', 1], ['erz/5', 2], ['erz/6', 3], ['erz/7', 4], ['erz/9', 5], ['erz/10', 48000],
    ['fx/1', 100], ['fx/4', 7]];
  const nein = [['erz/4', 10], ['erz/8', 10], ['erz/11', 10], ['erz/0', 10], ['fx/0', 10], ['fx/5', 10], ['erz/2', -1], ['erz/2', 48001],
    ['erz/2x', 10], ['deck/1', 10]];
  const r = fahre([
    ...ok.map(([z, n], i) => sende(1000, ['/k/latenz', 'hssi', 100 + i, 'leitstand', z, n])),
    ...nein.map(([z, n], i) => sende(1000, ['/k/latenz', 'hssi', 200 + i, 'leitstand', z, n])),
    ...ok.map((_, i) => erwarte(1600, q(100 + i, 'leitstand', 3))),
    ...nein.map((_, i) => erwarte(1600, q(200 + i, 'leitstand', 6, null, 'ausserhalb_bereich'))),
  ], { cfg });
  gruen(r);
  assert.deepEqual(r.kern.latenz, Object.fromEntries(ok));
});

test('E3 P1: /k/ki/spur nimmt für Spuren nur spur/0; spur/1, spur/135, spur/10 gehen den Weg eines unbekannten Kanals; der Stopp senkt keine', () => {
  const r = fahre([
    sende(1000, ['/k/ki/spur', 'hss', 1, 'leitstand', 'deck/2']),
    sende(1000, ['/k/ki/spur', 'hss', 2, 'andreas', 'spur/1,spur/2']),
    sende(1000, ['/k/ki/spur', 'hss', 3, 'andreas', 'spur/0']),         // S2 erneuert, deck/2 bleibt
    sende(1000, ['/k/ki/spur', 'hss', 4, 'andreas', 'spur/1x']),
    sende(1000, ['/k/ki/spur', 'hss', 5, 'andreas', 'spur/']),
    sende(1000, ['/k/ki/spur', 'hss', 8, 'andreas', 'spur/1']),
    sende(1000, ['/k/ki/spur', 'hss', 9, 'andreas', 'spur/135']),
    sende(1000, ['/k/ki/spur', 'hss', 10, 'andreas', 'spur/10']),
    sende(1000, ['/k/ki/spur', 'hss', 11, 'andreas', 'erz/9']),          // Referenz: unbekannter Kanal
    erwarte(1600, q(2, 'andreas', 6, null, 'unbekannter_regler')),
    erwarte(1600, q(3, 'andreas', 3)),
    erwarte(1600, q(8, 'andreas', 6, null, 'unbekannter_regler')),
    erwarte(1600, q(9, 'andreas', 6, null, 'unbekannter_regler')),
    erwarte(1600, q(10, 'andreas', 6, null, 'unbekannter_regler')),
    erwarte(1600, q(11, 'andreas', 6, null, 'unbekannter_regler')),
    erwarte(1600, q(4, 'andreas', 6, null, 'unbekannter_regler')),
    erwarte(1600, q(5, 'andreas', 6, null, 'unbekannter_regler')),
    sende(S(2), teil(6, 'andreas', 'p', 0, 'deck/2/fader', 4, 0, -6)),
    sende(S(10), ['/k/ki/stopp', 'hs', 7, 'andreas']),
    wert(S(16), 'deck/2/fader', -6),   // E-a: die Listen senken nichts, jeder Fader behält seinen Wert (vorher alle −200 außer spur/2)
    wert(S(16), 'spur/1/fader', 0),
    wert(S(16), 'spur/3/fader', 0),
    wert(S(16), 'spur/2/fader', 0),
  ], { cfg });
  gruen(r);
});

test('E3 P1 Zustand: spur/0 lässt die Kanal-Liste stehen, eine abgelehnte Liste ändert sie nicht, die leere Liste leert sie', () => {
  const kanaele = (schritte) => { const r = fahre([...schritte, wert(12000, 'spur/1/fader', 0)], { cfg });   // der letzte Schritt lässt den Kern die Befehle abarbeiten
    gruen(r); return r.kern.ki.kanaele; };
  assert.deepEqual(kanaele([sende(1000, ['/k/ki/spur', 'hss', 1, 'leitstand', 'deck/2,spur/0'])]), ['deck/2'], 'Kanal neben spur/0 übernommen');
  assert.deepEqual(kanaele([
    sende(1000, ['/k/ki/spur', 'hss', 1, 'leitstand', 'deck/2']),
    sende(4000, ['/k/ki/spur', 'hss', 2, 'andreas', 'spur/0']),         // S2 erneuert: deck/2 bleibt
  ]), ['deck/2'], 'spur/0 allein lässt die Kanäle stehen');
  assert.deepEqual(kanaele([
    sende(1000, ['/k/ki/spur', 'hss', 1, 'leitstand', 'deck/2']),
    sende(4000, ['/k/ki/spur', 'hss', 2, 'andreas', 'pad/2,spur/4']),   // abgelehnt: auch pad/2 wird nicht übernommen
    sende(8000, ['/k/ki/spur', 'hss', 3, 'andreas', 'spur/0,spur/1']),
  ]), ['deck/2'], 'abgelehnte Liste ändert nichts');
  assert.deepEqual(kanaele([
    sende(1000, ['/k/ki/spur', 'hss', 1, 'leitstand', 'deck/2']),
    sende(4000, ['/k/ki/spur', 'hss', 2, 'leitstand', '']),
  ]), [], 'die leere Liste leert die Kanäle');
});

test('E3 P1: spur/0 neben Kanälen wird angenommen, spur/4 abgelehnt, die leere Liste leert die Kanäle; keine Liste senkt etwas', () => {
  const r = fahre([
    sende(1000, ['/k/ki/spur', 'hss', 1, 'leitstand', 'deck/2,spur/0']),
    sende(1000, ['/k/ki/spur', 'hss', 2, 'andreas', 'spur/0']),
    sende(1000, ['/k/ki/spur', 'hss', 3, 'andreas', 'spur/4']),
    sende(1000, ['/k/ki/spur', 'hss', 4, 'leitstand', '']),
    erwarte(1600, q(1, 'leitstand', 3)), erwarte(1600, q(2, 'andreas', 3)), erwarte(1600, q(4, 'leitstand', 3)),
    erwarte(1600, q(3, 'andreas', 6, null, 'unbekannter_regler')),
    sende(S(2), teil(5, 'andreas', 'p', 0, 'deck/2/fader', 4, 0, -6)),
    sende(S(10), ['/k/ki/stopp', 'hs', 6, 'andreas']),
    wert(S(16), 'deck/2/fader', -6),
    wert(S(16), 'spur/2/fader', 0),
    wert(S(16), 'spur/4/fader', 0),   // E-a: auch die Spur in der Liste (spur/4) bleibt offen (vorher −200)
  ], { cfg });
  gruen(r);
});

// D1 Spec 6.27, INTERFACES §4.7/§4.11: gemeinsamer Fall mit dem Kern (test_kern_arr_ki Fall 7). laden, start, loop und
// metronom von cypher während des KI-Stopps abgelehnt (ki_gestoppt), stopp von cypher erlaubt (Anhalten ist die sichere
// Richtung). Die OSC-Form jedes Befehls kommt aus BEFEHLE (Feldnamen wie osc.json), die Erwartung aus der Datei.
test('D1 Spec 6.27: KI-Stopp am Arrangement wie im Kern (djk/contract/cases/arr_ki_stopp.json)', () => {
  const f = JSON.parse(fs.readFileSync(new URL('../../cases/arr_ki_stopp.json', import.meta.url), 'utf8'));
  let id = 500, s = 0;
  const osc = (b) => {
    const def = BEFEHLE[b.adresse];
    assert.ok(def, `${b.adresse} fehlt in BEFEHLE`);
    const werte = def.felder.map((n) => (n === 'id' ? ++id : n === 'quelle' ? b.quelle : b.werte[n]));
    assert.ok(werte.every((w) => w !== undefined), `${b.adresse}: Felder ${def.felder.join(' ')}`);
    return [b.adresse, def.typen, ...werte];
  };
  const schritte = [], ids = [];
  for (const b of f.vorher) { schritte.push(sende((s += 4096), osc(b))); }
  for (const b of f.befehle) { schritte.push(sende((s += 4096), osc(b))); ids.push([id, b]); }
  schritte.push({ t: 'erwarte', bis_sample: s + 48000, osc: ['/zustand/arr', null] });   // lange genug für den Einsatz
  const r = fahre(schritte, { cfg });
  const fehler = [];
  for (const [i, b] of ids) {
    const qs = r.log.filter((m) => m.adresse === '/q' && Number(m.werte[0]) === i);
    const letzte = qs.at(-1);
    const ist = letzte ? `${letzte.werte[2]} '${letzte.werte[5]}'` : 'keine';
    if (ist !== `${b.ende} '${b.grund}'`) fehler.push(`${b.adresse} von ${b.quelle}: endet mit ${ist}, erwartet ${b.ende} '${b.grund}'`);
  }
  assert.deepEqual(fehler, []);
});

// Entscheidung E-a (2026-10-20), DJ-Spiel wie Produktion: der KI-Stopp senkt keinen Fader (djk/core/signalbox/src/ai.cpp). Cyphers Teile enden
// (eine laufende Rampe hält am Ist-Wert, wie /k/abbruch), fremde Teile laufen weiter. Vorher (D1 S2-Integration Fix7 U2) bildete dieser Fall
// ki_fader_ab nach: Ausblende über 4 Beats, Fader in Andreas' Hand und schon stumme Fader ausgenommen.
test('E-a KI-Stopp: kein Fader wird gesenkt, Cyphers laufende Rampe hält am Ist-Wert, fremde Teile laufen weiter, auch an Fadern der KI-Spur', () => {
  const r = fahre([
    sende(1000, ['/k/ki/spur', 'hss', 1, 'andreas', 'spur/0']),
    sende(S(1), teil(2, 'andreas', 'p', 0, 'spur/1/fader', 2, 0, -6)),          // gesetzt auf −6, in der KI-Spur
    sende(S(1), teil(3, 'cypher', 'c', 0, 'deck/1/eq/mitte', 4, 16, -16)),      // Cyphers Rampe Beat 4 bis 20: bei Beat 12 halb unterwegs
    sende(S(1), teil(4, 'andreas', 'l', 0, 'deck/1/eq/hoch', 4, 16, -16)),      // Negativ-Kontrolle: Andreas' gleiche Rampe läuft weiter
    sende(S(1), teil(6, 'andreas', 'm', 0, 'spur/2/fader', 4, 16, -16)),        // Andreas' Rampe an einem Fader der KI-Spur läuft ebenso weiter (Review S1)
    sende(S(12), ['/k/ki/stopp', 'hs', 5, 'andreas']),
    erwarte(S(12) + 512, q(3, 'cypher', 7, null, 'ki_stopp')),
    erwarte(S(12) + 512, ['/e/ki', 'ish', 1, 'ki_stopp', null]),
    wert(S(14), 'spur/1/fader', -6),                                            // in der KI-Spur, nicht gesenkt (vorher −200)
    wert(S(14), 'deck/1/eq/mitte', -8, 0.2),                                    // hält am Ist-Wert vom Stopp
    wert(S(18), 'deck/1/eq/mitte', -8, 0.2),                                    // und bleibt dort
    wert(S(18), 'deck/1/eq/hoch', -14, 0.3),                                    // Andreas' Rampe läuft weiter
    wert(S(18), 'spur/2/fader', -14, 0.3),                                      // auch in der KI-Spur
  ], { cfg });
  gruen(r);
});

test('N2 /k/live/tasten: the hand sets 0 and the instrument streams; cypher is accepted too; streams 1, 4, 8 and 11 get 6 ausserhalb_bereich', () => {
  const r = fahre([
    sende(1000, ['/k/live/tasten', 'hsi', 1, 'andreas', 2]),
    sende(1000, ['/k/live/tasten', 'hsi', 2, 'cypher', 2]),
    sende(1000, ['/k/live/tasten', 'hsi', 3, 'andreas', 4]),
    sende(1000, ['/k/live/tasten', 'hsi', 4, 'andreas', 8]),
    sende(1000, ['/k/live/tasten', 'hsi', 5, 'andreas', 1]),
    sende(1000, ['/k/live/tasten', 'hsi', 6, 'andreas', 0]),
    erwarte(1600, q(1, 'andreas', 3)),
    erwarte(1600, q(2, 'cypher', 3)),
    erwarte(1600, q(3, 'andreas', 6, null, 'ausserhalb_bereich')),
    erwarte(1600, q(4, 'andreas', 6, null, 'ausserhalb_bereich')),
    erwarte(1600, q(5, 'andreas', 6, null, 'ausserhalb_bereich')),
    erwarte(1600, q(6, 'andreas', 3)),
  ], { cfg });
  gruen(r);
});

test('N2 /k/live/tasten: Stop Cypher refuses cypher with ki_gestoppt (before the range check), andreas still sets it', () => {
  const r = fahre([
    sende(1000, ['/k/ki/stopp', 'hs', 9, 'leitstand']),
    sende(2000, ['/k/live/tasten', 'hsi', 10, 'cypher', 2]),
    sende(2000, ['/k/live/tasten', 'hsi', 11, 'cypher', 1]),
    sende(2000, ['/k/live/tasten', 'hsi', 12, 'andreas', 2]),
    erwarte(4000, q(10, 'cypher', 6, null, 'ki_gestoppt')),
    erwarte(4000, q(11, 'cypher', 6, null, 'ki_gestoppt')),
    erwarte(4000, q(12, 'andreas', 3)),
  ], { cfg });
  gruen(r);
});

test('S19 /k/lernen: arm and disarm from the hand are accepted; quelle cypher gets 6 nur_hand; an 2 arms for a pad; outside 0..2 gets 6 ausserhalb_bereich', () => {
  const r = fahre([
    sende(1000, ['/k/lernen', 'hsi', 1, 'andreas', 1]),
    sende(1000, ['/k/lernen', 'hsi', 2, 'cypher', 1]),
    sende(1000, ['/k/lernen', 'hsi', 3, 'andreas', 3]),
    sende(1000, ['/k/lernen', 'hsi', 5, 'andreas', 2]),
    sende(1000, ['/k/lernen', 'hsi', 4, 'andreas', 0]),
    erwarte(1600, q(1, 'andreas', 3)),
    erwarte(1600, q(2, 'cypher', 6, null, 'nur_hand')),
    erwarte(1600, q(3, 'andreas', 6, null, 'ausserhalb_bereich')),
    erwarte(1600, q(5, 'andreas', 3)),
    erwarte(1600, q(4, 'andreas', 3)),
  ], { cfg });
  gruen(r);
});
