// Scheibe 60m, Task 1: Ziel-Liste und Kurven (Griff → Wert → midi_roh der Attrappe und zurück)
import test from 'node:test';
import assert from 'node:assert/strict';
import { ZIELE, DECKS, art, GRIFF, griffZuMidi, midiRoh, wertAusMidi, formatiere, vorgabe } from '../public/curves.js';

test('Ziel-Liste: container strips A..D (11 rows each), player keys of decks 1..4, stream alias strips (10 rows each), plus xfader, master/pegel, cue/mix, cue/pegel', () => {
  // 1646 before the container core; minus deck/3 and deck/4 strips and the erz/1..3 and pad strips of the old model, plus 4 x 11 containers, 4 x 2 keys, 8 streams x 10 alias rows (132 strip rows), 14 x 64 graph knobs (896)
  // re-measured at the integration (X1), by prefix: deck 158 + pad 150 + erz 592 (8 streams x 74) + xfader 1 + master 67 + cue 2 + spur 768 (32 x (16 rows + 8 sends), the 16 rows with the FX 1 2 3 assign rows of the loop lane strip) + grp 208 + pm 1 + ret 88 + fx 128 (graph knobs of fx/3 and fx/4), measured with the container-core ZIELE table
  assert.equal(ZIELE.size, 6978);   // U3: + 4 module places and the loop player strip (75 rows each) + fader and PFL of the 4 busses of the band
  // 4978 before the effect chains; + 64 knobs on each of the 30 further slots and on and mix of all 40 slots (10 strips x 4)
  for (const p of ['deck/1/fader', 'deck/2/eq/tief', 'deck/1/kill/hoch', 'deck/2/play', 'deck/1/cue', 'xfader',
    'deck/1/pfl', 'deck/2/pfl', 'master/pegel', 'master/kleber', 'cue/mix', 'cue/pegel', 'erz/1/fader']) assert.ok(ZIELE.has(p), p);
});

test('Fehlerfall: falsche Ziele nicht in der Liste', () => {
  for (const p of ['deck/5/fader', 'deck/1/bogus', 'deck/5/pfl', 'deck/1/ziel', 'cue/split', 'master/fader', 'cue/pegel/x',
    'master/pegel/', 'deck/1/pfl/x', '', 'deck/1/fader/x']) {
    assert.ok(!ZIELE.has(p), p);
  }
});

test('Fader: Stellung 0 → −200 dB (midi 0), 1 → 0 dB (midi 1), 0,5 → −6,02 dB', () => {
  assert.equal(griffZuMidi('deck/1/fader', 0), 0);
  assert.equal(griffZuMidi('deck/1/fader', 1), 1);
  const w = GRIFF.fader.wert(0.5);
  assert.ok(Math.abs(w + 6.0206) < 1e-3, String(w));
  assert.ok(Math.abs(wertAusMidi('deck/1/fader', griffZuMidi('deck/1/fader', 0.5)) - w) < 1e-9);
});

test('EQ: Griff geteilt (Andreas 2026-09-28), Mitte 0 dB, Stellung 0 = Kill (−200), knapp darüber −26 dB; Kern bleibt linear', () => {
  assert.equal(GRIFF.eq.wert(0.5), 0);
  assert.ok(Math.abs(griffZuMidi('deck/1/eq/mitte', 0.5) - 26 / 32) < 1e-6, 'Mitte → Kern-Stellung von 0 dB');
  assert.equal(GRIFF.eq.wert(0), -200);
  assert.equal(midiRoh('deck/1/eq/tief', -26), 0);
  assert.ok(Math.abs(GRIFF.eq.wert(1e-4) + 26 - 0.0052) < 1e-4);
  assert.ok(Math.abs(midiRoh('deck/1/eq/mitte', 0) - 26 / 32) < 1e-6);
});

test('Gain, Filter, Crossfader: Mitte → 0; Kill und Tasten als Schalter', () => {
  assert.ok(Math.abs(wertAusMidi('deck/2/trim', griffZuMidi('deck/2/trim', 0.5))) < 1e-9);
  assert.equal(griffZuMidi('deck/2/filter', 0.5), 0.5);
  assert.equal(griffZuMidi('xfader', 0.5), 0.5);
  assert.equal(griffZuMidi('deck/1/kill/tief', 1), 1);
  assert.equal(griffZuMidi('deck/1/kill/tief', 0), 0);
  assert.equal(griffZuMidi('deck/1/play', 1), 1);
  assert.equal(art('deck/1/cue'), 'taste');
});

test('Stellung ↔ Wert rund für alle stetigen Regler', () => {
  for (const [a, xs] of [['fader', [0.1, 0.5, 0.9, 1]], ['trim', [0, 0.3, 1]], ['eq', [0, 0.5, 1]], ['filter', [0, 0.25, 1]]]) {
    for (const x of xs) assert.ok(Math.abs(GRIFF[a].stellung(GRIFF[a].wert(x)) - x) < 1e-6, `${a} ${x}`);
  }
});

test('Anzeige englisch', () => {
  assert.equal(formatiere('deck/1/fader', -200), '−∞ dB');
  assert.equal(formatiere('deck/1/eq/tief', 3), '+3.0 dB');
  assert.equal(formatiere('deck/1/filter', -0.4), 'LP 40');
  assert.equal(formatiere('xfader', 0), 'CENTER');
});

test('Nachtrag: Master- und Kopfhörer-Pegel wie Fader (0 → −200, 1 → 0 dB), Ziel fader_db (Kern)', () => {
  for (const p of ['master/pegel', 'cue/pegel']) {
    assert.equal(art(p), 'pegel');
    assert.equal(griffZuMidi(p, 0), 0);
    assert.equal(griffZuMidi(p, 1), 1);
    const w = GRIFF.pegel.wert(0.5);
    assert.ok(Math.abs(w + 6.0206) < 1e-3, String(w));
    assert.ok(Math.abs(wertAusMidi(p, griffZuMidi(p, 0.5)) - w) < 1e-9);
  }
  assert.equal(vorgabe('master/pegel'), 0);
  assert.equal(vorgabe('cue/pegel'), -12);
  assert.equal(formatiere('cue/pegel', -12), '−12.0 dB');
});

test('Nachtrag: cue/mix −1 (nur Cue) bis +1 (nur Master), Vorgabe −1; PFL als Schalter', () => {
  assert.equal(art('cue/mix'), 'mix');
  assert.equal(vorgabe('cue/mix'), -1);
  assert.equal(griffZuMidi('cue/mix', 0), 0);
  assert.equal(griffZuMidi('cue/mix', 0.5), 0.5);
  assert.ok(Math.abs(wertAusMidi('cue/mix', griffZuMidi('cue/mix', 0.75)) - 0.5) < 1e-12);
  assert.equal(formatiere('cue/mix', -1), 'CUE');
  assert.equal(formatiere('cue/mix', 1), 'MASTER');
  assert.equal(formatiere('cue/mix', 0), 'MIX');
  for (const p of ['deck/1/pfl', 'deck/2/pfl']) {
    assert.equal(art(p), 'pfl');
    assert.equal(griffZuMidi(p, 1), 1);
    assert.equal(griffZuMidi(p, 0), 0);
    assert.equal(wertAusMidi(p, 1), 1);
    assert.equal(vorgabe(p), 0);
  }
  assert.equal(formatiere('deck/1/pfl', 1), 'PFL');
  assert.equal(vorgabe('deck/1/fader'), -200);
  assert.equal(vorgabe('deck/1/eq/tief'), 0);
});

test('Crossfader-Zuweisung deck/<n>/xseite (2026-09-27): A 0, THRU 1, B 2 als midi_roh 0, 0,5, 1 (FORMAT 22 g)', () => {
  assert.ok(ZIELE.has('deck/1/xseite') && ZIELE.has('deck/2/xseite') && ZIELE.has('pad/1/xseite') && ZIELE.has('pad/2/xseite'));
  assert.ok(!ZIELE.has('deck/3/xseite') && !ZIELE.has('deck/4/xseite') && !ZIELE.has('deck/5/xseite'), 'decks 3 and 4 have no strip');
  assert.equal(art('deck/1/xseite'), 'xseite');
  assert.deepEqual([0, 1, 2].map((w) => midiRoh('deck/2/xseite', w)), [0, 0.5, 1]);
  assert.deepEqual([0, 0.5, 1].map((u) => GRIFF.xseite.wert(u)), [0, 1, 2]);
  assert.equal(vorgabe('deck/1/xseite'), 1);
});

test('Strudel stream aliases erz/<n>: strip rows reachable, no keys, no crossfader side, streams outside the list not', () => {
  for (const p of ['erz/1/fader', 'erz/1/eq/tief', 'erz/1/kill/hoch', 'erz/1/filter', 'erz/1/trim', 'erz/1/pfl', 'erz/9/fader', 'erz/10/pfl']) {
    assert.ok(ZIELE.has(p), p);
  }
  assert.equal(art('erz/1/fader'), 'spur_fader');
  assert.equal(art('erz/1/eq/mitte'), 'eq');
  for (const p of ['erz/1/play', 'erz/1/xseite', 'erz/4/fader', 'erz/8/fader', 'erz/11/fader']) assert.ok(!ZIELE.has(p), p);
});

// The page server resolves erz/<n>/fader onto the strom track's fader (core curve K_SPUR_FADER: max +6 dB, default 0 dB). The strip must use that
// curve: with the deck curve an untouched stream showed closed while it sounded, and every click without a move raised the level by 6 dB.
test('the fader of a Strudel stream is a track fader: default 0 dB, and a grip without a move keeps the level', () => {
  const p = 'erz/2/fader';
  assert.equal(vorgabe(p), 0);
  assert.equal(formatiere(p, vorgabe(p)), '0.0 dB');
  for (const db of [-30, -6, 0, 3, 6]) {
    const u = griffZuMidi(p, GRIFF[art(p)].stellung(db));
    assert.ok(Math.abs(wertAusMidi(p, u) - db) < 0.01, `${db} dB stays, got ${wertAusMidi(p, u)}`);
  }
});
test('Containers C and D (pad/1, pad/2): strip and crossfader side reachable, no keys, other pads not', () => {
  for (const k of ['pad/1', 'pad/2']) {
    for (const p of ['fader', 'eq/tief', 'kill/hoch', 'filter', 'trim', 'pfl', 'xseite']) assert.ok(ZIELE.has(`${k}/${p}`), `${k}/${p}`);
  }
  assert.equal(art('pad/2/fader'), 'fader');
  assert.equal(art('pad/1/filter'), 'filter');
  for (const p of ['pad/1/play', 'pad/3/fader', 'pad/1/send/1']) assert.ok(!ZIELE.has(p), p);
});

test('K2 Kleber: linear 0..1 (u = Wert), Vorgabe 0 = aus, Anzeige OFF / Prozent', () => {
  assert.equal(art('master/kleber'), 'kleber');
  for (const u of [0, 0.25, 0.55, 1]) {
    assert.equal(griffZuMidi('master/kleber', u), u);
    assert.ok(Math.abs(GRIFF.kleber.wert(u) - u) < 1e-6);
    assert.ok(Math.abs(GRIFF.kleber.stellung(GRIFF.kleber.wert(u)) - u) < 1e-6);
    assert.ok(Math.abs(wertAusMidi('master/kleber', u) - u) < 1e-6);
    assert.ok(Math.abs(midiRoh('master/kleber', u) - u) < 1e-6);
  }
  assert.equal(vorgabe('master/kleber'), 0);
  assert.equal(formatiere('master/kleber', 0), 'OFF');
  assert.equal(formatiere('master/kleber', 0.55), '55%');
});

test('D1 K1: Spur-Regler spur/1..128 in der Ziel-Liste, Kurven wie der Kern (fader K_FADER, pan linear −1..1, Schalter)', () => {
  for (const n of [1, 8, 9, 20, 32, 33, 128]) for (const p of ['fader', 'pan', 'mute', 'solo']) assert.ok(ZIELE.has(`spur/${n}/${p}`), `spur/${n}/${p}`);   // spur/1/trim is a row of the K7 track mixer now, so the negative control uses a name no row has
  assert.ok(!ZIELE.has('spur/129/fader') && !ZIELE.has('spur/0/fader') && !ZIELE.has('spur/1/bogus'));   // n+1 und 0 fehlen
  assert.equal(art('spur/128/fader'), 'spur_fader');   // zweistellig: die Zahl ist keine Fangruppe, die Art liest das Feld
  assert.equal(art('spur/20/mute'), 'schalter');
  assert.equal(art('spur/129/fader'), null);
  assert.equal(art('spur/3/fader'), 'spur_fader');   // eigene Art: Bereich −200..+6 (Spec 6.16)
  assert.equal(art('spur/3/pan'), 'pan');
  assert.equal(art('spur/3/mute'), 'schalter');
  assert.equal(midiRoh('spur/1/pan', 0), 0.5);
  assert.equal(wertAusMidi('spur/1/pan', 1), 1);
  assert.equal(wertAusMidi('spur/2/solo', 0.7), 1);
  assert.equal(griffZuMidi('spur/2/mute', 0.2), 0);
  assert.equal(vorgabe('spur/1/fader'), 0);
  assert.equal(vorgabe('deck/1/fader'), -200);   // Negativ-Kontrolle: Kanal-Fader bleiben −200
  assert.equal(formatiere('spur/1/pan', 0), 'C');
  assert.equal(formatiere('spur/1/pan', -0.5), 'L 50');
  assert.equal(formatiere('spur/1/mute', 1), 'MUTE');
  assert.equal(formatiere('spur/1/solo', 1), 'SOLO');
});

test('D1 Spec 6.16: Spur-Fader −200..+6 dB wie der Kern (K_SPUR_FADER), Kanal-Fader bleiben bei 0 dB oben', () => {
  assert.ok(Math.abs(wertAusMidi('spur/1/fader', 1) - 6) < 1e-6);
  assert.equal(wertAusMidi('spur/1/fader', 0), -200);
  assert.ok(Math.abs(wertAusMidi('spur/1/fader', 0.501187) - 0) < 1e-3);
  assert.ok(Math.abs(midiRoh('spur/1/fader', 6) - 1) < 1e-6);
  assert.equal(formatiere('spur/1/fader', 6), '+6.0 dB');
  assert.ok(Math.abs(wertAusMidi('deck/1/fader', 1) - 0) < 1e-6);   // Negativ-Kontrolle
});

// S14: graph knobs of the send returns fx/3, fx/4 (global controls fx/<n>/bk/1..32)
test('S14 ZIELE: fx/3/bk/1..64 and fx/4/bk/1..64 are targets, other fx numbers and knob numbers are not; art is bk', () => {
  for (const p of ['fx/3/bk/1', 'fx/3/bk/8', 'fx/3/bk/9', 'fx/4/bk/1', 'fx/4/bk/8', 'fx/4/bk/32', 'fx/4/bk/33', 'fx/3/bk/64', 'fx/4/bk/64']) { assert.ok(ZIELE.has(p), p); assert.equal(art(p), 'bk', p); }
  for (const p of ['fx/1/bk/1', 'fx/2/bk/1', 'fx/5/bk/1', 'fx/3/bk/0', 'fx/3/bk/65', 'fx/3/bk/00', 'fx/3/bk/01', 'fx/3/bk/100', 'fx/3/bk']) { assert.ok(!ZIELE.has(p), p); assert.notEqual(art(p), 'bk', p); }
  assert.equal(art('fx/3/bk/4'), 'bk');
});

// 64 knobs: two-digit knob numbers are anchored: bk/1 is not bk/10..19, bk/3 is not bk/33
test('64 knobs ZIELE: <kanal>/bk/1..64 on every graph channel, nothing outside, bk/1 and bk/1x are separate paths', () => {
  for (const k of ['deck/1', 'deck/2', 'erz/1', 'erz/2', 'erz/3', 'erz/5', 'erz/7', 'erz/9', 'erz/10', 'pad/1', 'pad/2', 'fx/3', 'fx/4']) {
    for (const n of [1, 9, 10, 19, 20, 31, 32, 33, 48, 63, 64]) { assert.ok(ZIELE.has(`${k}/bk/${n}`), `${k}/bk/${n}`); assert.equal(art(`${k}/bk/${n}`), 'bk', `${k}/bk/${n}`); }
    for (const n of ['0', '65', '70', '100', '010', '1x', 'x1', '1.5', '-1', '']) { assert.ok(!ZIELE.has(`${k}/bk/${n}`), `${k}/bk/${n}`); assert.notEqual(art(`${k}/bk/${n}`), 'bk', `${k}/bk/${n}`); }
  }
  for (const p of ['erz/1/bk/65', 'erz/4/bk/9', 'erz/8/bk/9', 'deck/3/bk/9', 'deck/4/bk/9', 'deck/5/bk/9', 'bus/1/bk/9', 'erz/4/bk/32', 'erz/4/bk/64']) assert.ok(!ZIELE.has(p), p);
});

test('DECKS is 1..4 (players); deck 3 and 4 have keys but no strip; art classifies by pattern; deck 5 is nothing', () => {
  assert.deepEqual(DECKS, [1, 2, 3, 4]);
  for (const n of [3, 4]) {
    for (const p of ['play', 'cue']) assert.ok(ZIELE.has(`deck/${n}/${p}`), `deck/${n}/${p}`);
    for (const p of ['fader', 'trim', 'eq/hoch', 'filter', 'pfl', 'xseite']) { assert.ok(!ZIELE.has(`deck/${n}/${p}`), `deck/${n}/${p}`); assert.equal(art(`deck/${n}/${p}`), art(`deck/1/${p}`), `art deck/${n}/${p}`); }
  }
  assert.equal(art('deck/4/fader'), 'fader');
  assert.equal(art('deck/4/play'), 'taste');
  assert.ok(!ZIELE.has('deck/5/fader'));
  assert.equal(art('deck/5/fader'), null);
});
