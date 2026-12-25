// Arrangement (INTERFACES §4.11, §5.13; D1 K1) in der Attrappe: Zustand, Quittungen und /zustand/arr wie der Kern,
// ohne Ton. Die Attrappe liest keine Wiedergabe-Datei: /k/arr/laden merkt sich nur nr (Quittung 1 und 3). Der Einsatz
// folgt der Start-Regel des Kerns bei Quantum 256 (jetzt + Vorhalt 512 + 256, dann Quant: 0 sofort, 1 Beat, 2 Takt mit
// (Kern-Beat − start_beat) ≡ 0 mod 4), Quittung 2 am Einsatz-Sample. Stopp gilt sofort (Quittung 1 und 3), ohne Quant.
// /zustand/arr geht bei jeder Änderung hinaus und, wie im Kern (core_arr.cpp arr_zustand), im Takt: 50 Hz (je 960 Samples), solange er
// wartet oder spielt, sonst 2 Hz (je 24 000), Stempel am Blockanfang (D1 Fix4 J1).
// Paket K3: /k/arr/freeze startet wie /k/arr/start (Quant 0) ab von_beat, meldet Status 3, Quittung 2 am Einsatz und am Ende
// des Nachlaufs (bis − von + 2 Beats) Quittung 3 und /e/freeze (spur, kennung, 0, frames); mit cfg.arr_ordner liegt dann
// <arr_ordner>/freeze-<spur>-<kennung>.f32 (Nullen, frames · 8 Bytes, eine vorhandene Datei wird nie ersetzt: Status 2,
// Spec 6.25), ohne Ordner meldet /e/freeze Status 2. Stopp, Start, Laden, die Hand-Taste, eine Tempo-Rampe und /k/set/neu
// brechen ab (Quittung 7 abbruch, /e/freeze 1; Spec 6.33, Fix L1: bei /k/set/neu am Sample 0 der neuen Achse), der KI-Stopp
// Cyphers Freeze (7 ki_stopp).
// Under a tempo map (tempo map slice 2, E1) the freeze lasts the map's duration of bis − von + 2 beats and counts as a run of the map.
// Solange eine Tempo-Rampe offen ist
// (wartet auf ihren Einsatz oder läuft), lehnt /k/arr/freeze mit tempo_rampe ab (Spec 6.33). Vereinfacht: keine
// Spur-Prüfung (die Attrappe liest keine Wiedergabe), kein Puffer, Quant immer 0.
import fs from 'node:fs';
import path from 'node:path';
// Der Vertragstest in tests/arr.test.mjs liest jede Meldung nach den Feldern aus osc_addresses.ts (K1-Fix 12).
// Wie der Kern (Review): ein wartender Start, der ohne Einsatz endet, bekommt 7 (abbruch, hand, ki_stopp); der KI-Stopp
// beendet einen laufenden Transport von Cypher nicht mehr (Entscheidung E-a, vorher Spec 2.12), wohl aber ihren wartenden Start
// (7 ki_stopp) und ihren Freeze. Während des KI-Stopps lehnt core.mjs alle cypher-Befehle
// ab außer /k/arr/stopp (Spec 6.27, gemeinsamer Fall djk/contract/cases/arr_ki_stopp.json).
import { llround } from './clock.mjs';
import { pultInsertHosts } from '../pult.ts';
import { AUTO_ZIELE } from './contract.mjs';   // field 0..3 of the lane override (§4.11 /k/arr/auto)
import { dauerSek } from '../../ui/public/production/tempo_map.js';

const N = 256;
const VORHALT = 2 * N;   // the core: erz_midi_vorhalt(n), exactly the host round trip (was 2 * N + 25 until 2026-11-10)

// Project beat at sample s while playing. With the loop on (bis > von) the beat wraps like the core's: after the loop end it continues at the loop start.
export function projektBeat(K, s) {
  const a = K.arr;
  const p = K.uhr.beat(s) - a.ursprung + a.start_beat;
  const l = a.loop;
  return l.an && l.bis > l.von && p >= l.bis ? l.von + ((p - l.von) % (l.bis - l.von)) : p;
}

function melde(K, s) {
  const a = K.arr;
  const p = a.status === 2 ? projektBeat(K, s) : a.start_beat;
  const w = [a.nr, a.status, a.loop.an ? 1 : 0, p, BigInt(a.start_s), a.start_beat, a.metro.an ? 1 : 0, 0.0];   // 1.10 Slice 2: limiter_db (die Attrappe hat keinen Limiter: immer 0)
  if (a.freeze && a.status !== 0) w[1] = 3;   // Paket K3: Status freeze, solange er wartet oder läuft (wie der Kern)
  if (K.mutation.has('arr_zustand_alt')) w.pop();   // Fehlerfall: Form ohne das letzte Feld (limiter_db), der Vertragstest muss es sehen
  K.aus('/zustand/arr', w);
}

// Paket K3: Ende eines Freeze am Sample s; ok: Quittung 3, Datei, /e/freeze 0; sonst Quittung 7 (grund), /e/freeze 1
function freezeEnde(K, s, ok, grund = 'abbruch') {
  const f = K.arr.freeze;
  if (!f) return;
  K.arr.freeze = null;
  let status = ok ? 0 : 1;
  if (ok) {
    K.q(f.b, 3, '', s);
    try {
      if (!K.cfg.arr_ordner) throw new Error('kein arr_ordner');
      fs.mkdirSync(K.cfg.arr_ordner, { recursive: true });   // wie der Kern beim Start (create_directories)
      // Spec 6.25: nie ersetzen (wx: Fehler, wenn die Datei besteht)
      fs.writeFileSync(path.join(K.cfg.arr_ordner, `freeze-${f.spur}-${f.kennung}.f32`), Buffer.alloc(f.frames * 8), { flag: 'wx' });
    } catch {
      status = 2;
    }
  } else {
    K.q(f.b, 7, grund, s);
  }
  K.aus('/e/freeze', [f.spur, f.kennung, status, BigInt(status === 0 ? f.frames : 0)]);
}

// Spec 6.33: offen ist eine angenommene Rampe, die auf ihren Einsatz wartet oder läuft
const rampeOffen = (K) => K.teile.some((u) => u.art === 'tempo' && (u.status === 'wartet' || u.status === 'laeuft'));

// 1.12 Slice 3 (D6): the lanes change (a load, the test hook). Every overridden field that has no lane any more is cleared and reported as 0 at once.
const schluessel = (k) => k.split('/').map(Number);
function auto_aus(K, key, zustand) { const [sp, fe] = schluessel(key); K.aus('/e/auto', [sp, AUTO_ZIELE[fe], zustand]); }
function lanenTauschen(K, neu) {
  K.arr.lanen = neu;
  const weg = [...K.arr.auto].filter((k) => !neu.has(k)).sort((x, y) => { const [a, b] = schluessel(x), [c, d] = schluessel(y); return a - c || b - d; });
  for (const k of weg) { K.arr.auto.delete(k); auto_aus(K, k, 0); }
}
// the lanes of <arr_ordner>/wiedergabe-<nr>.json (spuren[].nr with spuren[].auto[].ziel); null if the file is not there or unreadable (the lanes stay as they are)
function lanenAusDatei(K, nr) {
  if (!K.cfg.arr_ordner) return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(K.cfg.arr_ordner, `wiedergabe-${nr}.json`), 'utf8'));
    const lanen = new Set();
    // 1.12 slice 5 (D9): a lane with `relativ: true` is a summand of the value stack; the core overrides only absolute lanes, so a relative lane makes no field overridable here.
    // `gain_hk` (clip gain envelopes in spuren[].clips[]) is ignored: this stand-in models no clip gain.
    for (const sp of j.spuren ?? []) for (const l of sp.auto ?? []) if (AUTO_ZIELE.includes(l.ziel) && l.relativ !== true) lanen.add(`${sp.nr}/${AUTO_ZIELE.indexOf(l.ziel)}`);
    return lanen;
  } catch {
    return null;
  }
}

// Groove machines (INTERFACES 4.11 "Machine tracks in the playback"): the machine tracks of <arr_ordner>/wiedergabe-<nr>.json, spuren[] entries with `id`, `maschine`
// and `mzellen`: id -> { maschine, laenge: mzellen.length, leer: Set of the 1-based indices of null entries }. null if the file is not there or unreadable (the map stays as it is).
// The stand-in plays no stream; it only knows which track ids are machine tracks, how many cells they have and which are empty.
function maschinenAusDatei(K, nr) {
  if (!K.cfg.arr_ordner) return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(K.cfg.arr_ordner, `wiedergabe-${nr}.json`), 'utf8'));
    const m = new Map();
    for (const sp of j.spuren ?? []) {
      if (typeof sp.id !== 'string' || !Array.isArray(sp.mzellen) || !Number.isInteger(sp.maschine)) continue;
      m.set(sp.id, { maschine: sp.maschine, laenge: sp.mzellen.length, leer: new Set(sp.mzellen.flatMap((z, i) => (z === null ? [i + 1] : []))) });
    }
    return m;
  } catch {
    return null;
  }
}

function startAbbrechen(K, s, grund) {   // wartender Start ohne Einsatz: Endquittung 7
  const a = K.arr;
  if (a.b_start && a.status === 1) K.q(a.b_start, 7, grund, s);
  a.b_start = null;
}

// Tempo map task 3 (D7, INTERFACES 4.11 /k/arr/tempo_karte, 5.13 /zustand/arr/tempo_karte): the stand-in reads `tempo_karte` from <arr_ordner>/wiedergabe-<nr>.json at a load
// (file not there or unreadable: what it knew stays). State 0 no map, 1 aktiv, 2 uebersteuert, 3 aus; a map starts aktiv, 2 and 3 survive a swap that keeps a map, no map is 0.
function tempoKarteAusDatei(K, nr) {
  if (!K.cfg.arr_ordner) return null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(K.cfg.arr_ordner, `wiedergabe-${nr}.json`), 'utf8'));
    return Array.isArray(j.tempo_karte?.punkte) && j.tempo_karte.punkte.length > 0 ? j.tempo_karte : false;
  } catch {
    return null;
  }
}
// Tempo map slice 2 (E1): frames of a run from `von` to `bis + nachlauf` beats over the map of the loaded playback (rows [beat, bpm, rampe_beats], the head's
// `basis_bpm`), or null without a map (the caller keeps its base tempo expression).
export function tempoKarteFrames(K, von, bis, nachlauf) {
  const k = K.arr.tempoKarte.karte;
  if (!k) return null;
  const punkte = k.punkte.map(([beat, bpm, rampe]) => ({ beat, bpm, rampe_beats: rampe }));
  return llround(dauerSek(punkte, k.basis_bpm, von, bis + nachlauf) * 48000);
}
function tempoKarteZustand(K, z) {
  const t = K.arr.tempoKarte;
  if (z === undefined) z = !t.da ? 0 : t.zustand === 0 ? 1 : t.zustand;
  t.zustand = z;
  if (t.gemeldet === z) return;
  t.gemeldet = z;
  K.aus('/zustand/arr/tempo_karte', [z]);
}
// The map is on the clock: a playback with a map, a start, freeze or tap that waits or plays,
// the state aktiv. Like the core a ramp of another source is refused then (6 tempo_karte),
// a ramp of andreas sets the state 2. Returns true when the ramp is refused (core.mjs /k/tempo/rampe calls it for every ramp in range).
function tempoKarteRampe(K, a, b) {
  const t = K.arr.tempoKarte;
  if (!t.da || t.zustand !== 1 || !(K.arr.status === 1 || K.arr.status === 2)) return false;
  if (a.quelle !== 'andreas') {
    K.q(b, 6, 'tempo_karte');
    return true;
  }
  tempoKarteZustand(K, 2);
  return false;
}

function beidesQ(K, b, tu) {   // Quittung 1 jetzt, 3 am nächsten Blockanfang (wie der Kern: angenommen und fertig)
  K.q(b, 1);
  K.sofortQ.push(() => {
    tu(K.stempel);
    K.q(b, 3);
    melde(K, K.stempel);
  });
}

// Loop deck V0 (INTERFACES 4.11 /k/arr/zelle_start, /k/arr/zelle_stopp, 5.13 /zustand/zelle).
// The stand-in does not know cells, tracks or their audio: it accepts every track id of 1 to 32 characters and a cell 1..8 and it answers
// zelle_leer, spur_bereich for an unknown track or nicht_geladen (the core does, from the loaded snapshot). A launch is pending until the mock clock
// passes ab_beat, then it takes effect (receipt 3, 5 first when ab_beat lay in the past); a newer command for the same track replaces a pending one
// (the old id gets 7 abbruch); /k/set/neu and the KI stop (cypher's launches) drop pending launches the same way.
const ZELLE_ABSTAND = 24000;   // 2 Hz of mock time
function zelleMelde(K, spur) {
  const e = K.arr.zellen.get(spur);
  K.aus('/zustand/zelle', [spur, e.zelle, 0, e.ab_beat, e.versatz_beats, e.wartend, e.wartend_ab]);
}
function zelleStand(K, spur) {
  if (!K.arr.zellen.has(spur)) K.arr.zellen.set(spur, { zelle: 0, ab_beat: 0, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
  return K.arr.zellen.get(spur);
}
function zelleAbbrechen(K, s, wahl = () => true) {   // pending launches that match: receipt 7 abbruch, the track reports nothing pending
  for (const [spur, w] of [...K.arr.zellenWarten]) {
    if (!wahl(w)) continue;
    K.arr.zellenWarten.delete(spur);
    K.q(w.b, 7, 'abbruch', s);
    const e = zelleStand(K, spur);
    Object.assign(e, { wartend: -1, wartend_ab: 0 });
    zelleMelde(K, spur);
  }
}
function zelleBefehl(K, b, spur, art, zelle, versatz_beats, ab_beat) {
  const prev = K.arr.zellenWarten.get(spur);
  if (prev) K.q(prev.b, 7, 'abbruch');   // E5: the newer command wins
  K.q(b, 1);
  const sample = llround(K.uhr.sample(ab_beat));
  const spaet = sample < K.jetzt;   // ab_beat lay before this block: it takes effect at once (receipt 5, then 3)
  K.arr.zellenWarten.set(spur, { art, zelle, versatz_beats, ab_beat, sample: Math.max(sample, K.jetzt), spaet, b });
  Object.assign(zelleStand(K, spur), { wartend: art === 'start' ? zelle : 0, wartend_ab: ab_beat });
  zelleMelde(K, spur);
}
function zellenPunkte(K, s0, s1) {
  const aus = [];
  for (const [spur, w] of K.arr.zellenWarten) {
    if (w.sample >= s1) continue;
    const s = Math.max(w.sample, s0);
    aus.push({ s, prio: 2, seq: 0, tu: () => {
      if (K.arr.zellenWarten.get(spur) !== w) return;   // replaced or dropped in the meantime
      K.arr.zellenWarten.delete(spur);
      for (const [param, wert] of w.werte ?? []) K.arr.geraetWerte.set(`${spur}/${param}`, wert);
      Object.assign(zelleStand(K, spur), w.art === 'start'
        ? { zelle: w.zelle, ab_beat: w.ab_beat, versatz_beats: w.versatz_beats, wartend: -1, wartend_ab: 0 }
        : { zelle: 0, ab_beat: w.ab_beat, versatz_beats: 0, wartend: -1, wartend_ab: 0 });
      if (w.spaet) K.q(w.b, 5, '', s);
      K.q(w.b, 3, '', s);
      zelleMelde(K, spur);
    } });
  }
  return aus;
}
const zelleSpurOk = (spur) => typeof spur === 'string' && spur.length >= 1 && spur.length <= 32;

const PUNKT_ABSTAND = 960;   // 50 Hz per regulator (REGLER_MELDUNG_ABSTAND)
function punktStand(K, spur, ziel) {
  const key = `${spur}/${ziel}`;
  if (!K.arr.punkte.has(key)) K.arr.punkte.set(key, { spur, ziel, gemeldet: -Infinity, halt: null });
  return K.arr.punkte.get(key);
}

// A load takes effect at sample s (receipt 3, /zustand/arr, the lanes of the file): the body of /k/arr/laden and of the swap of a pending /k/arr/laden_ab.
function ladenTausch(K, s, nr, b) {
  K.arr.nr = nr;
  if (K.arr.freeze) { K.arr.status = 0; freezeEnde(K, s, false); }
  K.q(b, 3, '', s);
  melde(K, s);
  const lanen = lanenAusDatei(K, nr);
  if (lanen) lanenTauschen(K, lanen);
  const maschinen = maschinenAusDatei(K, nr);
  if (maschinen) K.arr.maschinen = maschinen;
  const karte = tempoKarteAusDatei(K, nr);
  if (karte !== null) {
    K.arr.tempoKarte.da = karte !== false;
    K.arr.tempoKarte.karte = karte || null;
  }
  tempoKarteZustand(K);
}
// Studio jam (/k/arr/laden_ab): the pending load waits for its master beat on the mock clock. A newer one replaces it, /k/arr/stopp and /k/set/neu drop it (7 abbruch).
function abVerwerfen(K, s) {
  const w = K.arr.ab;
  if (!w) return;
  K.arr.ab = null;
  K.q(w.b, 7, 'abbruch', s);
}
function abPunkte(K, s0, s1) {
  const w = K.arr.ab;
  if (!w || w.sample >= s1) return [];
  const s = Math.max(w.sample, s0);
  return [{ s, prio: 2, seq: 0, tu: () => {
    if (K.arr.ab !== w) return;   // replaced or dropped in the meantime
    K.arr.ab = null;
    if (w.b.quelle === 'cypher' && K.ki?.gestoppt) return K.q(w.b, 6, 'ki_gestoppt', s);
    if (w.spaet) K.q(w.b, 5, '', s);
    ladenTausch(K, s, w.nr, w.b);
  } }];
}

const modul = {
  name: 'arr',
  init(K) {
    K.arr = { nr: -1, status: 0, start_beat: 0, ursprung: 0, start_s: -1, b_start: null, cypher: false,
      loop: { an: false, von: 0, bis: 0 }, metro: { an: false, pegel_db: -12, ziel: 0 },
      auto: new Set(),     // 1.12 Slice 3: overridden fields "spur/feld" (spur 1..128, feld 0..3)
      export: { ungesund: 0, luecken: 0 },   // plan 1.11 T12: the numbers the stand-in reports for /k/arr/export_lauf
      host: { gesund: new Array(pultInsertHosts).fill(0) },   // plan 1.11 T5: the server's health flag per effect host (the stand-in has no edge check: health = the flag)
      noten: [],           // sampler plan A1 task 7: the notes /k/arr/note was asked to play, [{ spur, ton, vel }] in order (the stand-in has no sink, nothing sounds)
      rollen: [],          // note repeat: every accepted /k/arr/roll, [{ spur, ton, vel, laenge_beats, ab_beat, swing }] in order (the stand-in plays no hits)
      stifte: [],          // Kraken patch field task 1: the pins /k/arr/stift was asked to set, [{ spur, satz, zeile, spalte, wert }] in order (the stand-in has no sink, nothing sounds)
      geraetWerte: new Map(),   // groove machines: live knob values by `<track id>/<param index>` (/k/arr/geraet_wert)
      maschinen: new Map(),   // groove machines: the machine tracks of the loaded playback file (see maschinenAusDatei); empty without a file
      zellen: new Map(),   // loop deck V0: spur (project track id, string) -> { zelle, ab_beat, versatz_beats, wartend, wartend_ab }, the state /zustand/zelle reports; a track enters on its first launch or stop
      zellenWarten: new Map(),   // loop deck V0: spur -> the one pending launch { art: 'start' | 'stopp', zelle, versatz_beats, ab_beat, sample, spaet, b } (a newer command for the same track replaces it)
      tempoKarte: { da: false, zustand: 0, gemeldet: null },   // tempo map task 3: the loaded playback has a map, the state of D7, the last state reported
      arm: new Map(),      // 1.12 Slice 3 (D11): armed tracks, spur 1..128 -> mode (0 touch, 1 latch, 2 write); a new core generation (a new stand-in) starts empty
      punkte: new Map(),   // 1.12 Slice 3 (D12): "spur/ziel" -> { gemeldet: sample of the block end that sent the last point, halt: the held point or null }
      lanen: new Set(),    // the fields that have a lane in the loaded playback, same keys
      ab: null };          // studio jam: the one pending /k/arr/laden_ab { b, nr, ab_beat, sample, spaet } or null
    // 1.12 Slice 3 test hook: declares the lanes (pairs [spur, ziel]) as a load would; overridden fields without a lane go (D6) with /e/auto 0
    K.arrLanen = (paare) => { lanenTauschen(K, new Set(paare.map(([sp, z]) => `${sp}/${AUTO_ZIELE.indexOf(z)}`))); };
    // 1.12 Slice 3 test hook (D12, INTERFACES 5.13 /e/auto_punkt): a grip of the hand with its project beat and value, as the core sees it inside the current block.
    // Modelled like the core: only an armed track, only while the transport plays (status 2, else false), only the fields of the contract. The point is not sent here but at
    // the end of the block (nachBlock): at once when the 50 Hz window of that regulator (960 samples from the last sent point) is free, else it is HELD and a newer grip replaces
    // it (trailing value, the last value of a gesture arrives). When the transport does not play any more a held point is sent in that block, after the stopped /zustand/arr.
    // A disarm drops the held points of the track but keeps the windows. Returns true if the grip was accepted.
    K.arrProjektBeat = (s) => projektBeat(K, s);
    K.arrPunkt = (spur, ziel, beat, wert) => {
      if (!K.arr.arm.has(spur) || K.arr.status !== 2 || !AUTO_ZIELE.includes(ziel)) return false;
      const p = punktStand(K, spur, ziel);
      p.halt = { beat, wert };
      return true;
    };
    K.arrStartStopp = (s) => {   // Hand-Zielart arr/start_stopp (§7.2): Stopp, oder Start sofort (die Attrappe spielt nie)
      const a = K.arr;
      if (a.status !== 0) {
        startAbbrechen(K, s, 'hand');
        a.status = 0;
        freezeEnde(K, s, false);   // Paket K3: wie der Kern (Grund abbruch)
      } else if (a.nr >= 0) {
        const kb = K.uhr.beat(s + VORHALT + N);
        Object.assign(a, { status: 1, ursprung: kb, start_s: llround(K.uhr.sample(kb)), b_start: null, cypher: false });
      }
      melde(K, s);
    };
    K.arrKiStopp = (s) => {
      zelleAbbrechen(K, s, (w) => w.b.quelle === 'cypher');   // loop deck V0: cypher's pending launches end with the KI stop (reason abbruch)   // Entscheidung E-a (2026-10-20), wie Arrangement::ki_stopp: Cyphers wartender Start und ihr Freeze enden, ein laufender Transport nicht
      const a = K.arr;
      if (a.status === 0 || !a.cypher || (a.status !== 1 && !a.freeze)) return;
      startAbbrechen(K, s, 'ki_stopp');
      a.status = 0;
      freezeEnde(K, s, false, 'ki_stopp');   // Paket K3: Cyphers Freeze endet mit dem KI-Stopp (ihr Auftrag, kein Klang für Andreas)
      melde(K, s);
    };
    // Spec 6.33 (core.mjs /k/tempo/rampe ruft es für jede Rampe im Bereich, gleich von welcher Quelle): bricht den Freeze ab
    K.arrTempoKarteRampe = (a, b) => tempoKarteRampe(K, a, b);
    K.arrTempoRampe = (s) => {
      const a = K.arr;
      if (!a.freeze || K.mutation.has('arr_freeze_rampe_ohne_abbruch')) return;
      a.status = 0;
      freezeEnde(K, s, false);
      melde(K, s);
    };
  },
  // Fix L1 wie der Kern: /k/set/neu (core.mjs ruft es am Anfang der neuen Achse) bricht einen wartenden oder laufenden
  // Freeze ab; mit der Mutation arr_freeze_set_neu_bleibt liefe er auf der neuen Achse weiter
  setNeu(K) {
    const a = K.arr;
    a.punkte.clear();   // the rate windows count in samples of the old axis
    a.tempoKarte.zustand = 0;   // tempo map task 3: a new axis starts the map aktiv again
    tempoKarteZustand(K);
    zelleAbbrechen(K, 0);   // loop deck V0: pending launches count in samples of the old axis
    abVerwerfen(K, 0);   // studio jam: a pending laden_ab counts in beats of the old axis
    if (!a.freeze || K.mutation.has('arr_freeze_set_neu_bleibt')) return;
    a.status = 0;
    freezeEnde(K, 0, false);
    melde(K, 0);
  },
  befehle: {
    '/k/arr/laden': (K, a, b) => {
      if (!(a.nr >= 0)) return K.q(b, 6, 'ausserhalb_bereich');
      K.q(b, 1);   // like beidesQ, but the lane events of a load follow the receipt 3 (as in the core: events leave at the end of the cycle)
      K.sofortQ.push(() => ladenTausch(K, K.stempel, a.nr, b));
    },
    // Studio jam (§4.11): like /k/arr/laden, but the swap waits for the master beat ab_beat. 1 at once; 3 at the swap (5 first when ab_beat had passed); 7 abbruch when replaced or dropped
    // (the pending load is separate from a plain load, which swaps at once and leaves it); 6 ki_gestoppt at the beat for cypher during Stop Cypher. The stand-in reads no file.
    '/k/arr/laden_ab': (K, a, b) => {
      if (!(a.nr >= 0) || !(Number.isFinite(a.ab_beat) && a.ab_beat >= 0)) return K.q(b, 6, 'ausserhalb_bereich');
      abVerwerfen(K, K.jetzt);
      K.q(b, 1);
      const sample = llround(K.uhr.sample(a.ab_beat));
      K.arr.ab = { b, nr: a.nr, ab_beat: a.ab_beat, sample: Math.max(sample, K.jetzt), spaet: sample < K.jetzt };
    },
    '/k/arr/start': (K, a, b) => {
      if (!(a.start_beat >= 0) || !(a.quant >= 0 && a.quant <= 2)) return K.q(b, 6, 'ausserhalb_bereich');
      if (K.arr.nr < 0) return K.q(b, 6, 'nicht_geladen');
      freezeEnde(K, K.jetzt, false);   // Paket K3: ein neuer Start bricht den Freeze ab
      K.q(b, 1);
      const bmin = K.uhr.beat(K.jetzt + VORHALT + N);
      let kb = bmin;
      if (a.quant === 1) kb = Math.ceil(bmin - 1e-9);
      if (a.quant === 2) kb = a.start_beat + K.taktBeats * Math.ceil((bmin - a.start_beat) / K.taktBeats - 1e-9);
      startAbbrechen(K, K.jetzt, 'abbruch');   // ein noch wartender Start endet hier
      // 1.8 S4b (D7): a recording that waits for its entry brings its count-in; the entry moves n * bars core beats behind (n beats per bar, /k/taktart) the first quant point (like Arrangement::start).
      // Test hook ATTRAPPE_EINSATZ_VERZUG_MS (tests only): the entry moves by that many milliseconds more, so a test can make the receipt 2 arrive late.
      if (K.rec?.status === 2 && K.arr.status === 0) kb += K.taktBeats * (K.rec.vorzaehler ?? 0);
      const verzug = Number(process.env.ATTRAPPE_EINSATZ_VERZUG_MS ?? 0);
      if (verzug > 0) kb += (verzug / 1000) * K.uhr.bpm(K.jetzt) / 60;
      Object.assign(K.arr, { status: 1, start_beat: a.start_beat, ursprung: kb, start_s: llround(K.uhr.sample(kb)), b_start: b,
        cypher: a.quelle === 'cypher' });
      melde(K, K.jetzt);
    },
    '/k/arr/stopp': (K, a, b) => {
      if (!(a.quant >= 0 && a.quant <= 2)) return K.q(b, 6, 'ausserhalb_bereich');
      beidesQ(K, b, (s) => { startAbbrechen(K, s, 'abbruch'); K.arr.status = 0; freezeEnde(K, s, false); abVerwerfen(K, s); });
    },
    '/k/arr/loop': (K, a, b) => {
      if ((a.an !== 0 && a.an !== 1) || !(a.von_beat >= 0) || !(a.bis_beat - a.von_beat >= 1)) return K.q(b, 6, 'ausserhalb_bereich');
      beidesQ(K, b, () => { K.arr.loop = { an: a.an === 1, von: a.von_beat, bis: a.bis_beat }; });
    },
    '/k/arr/metronom': (K, a, b) => {
      if ((a.an !== 0 && a.an !== 1) || !(a.pegel_db >= -60 && a.pegel_db <= 0) || (a.ziel !== 0 && a.ziel !== 1))
        return K.q(b, 6, 'ausserhalb_bereich');
      beidesQ(K, b, () => { K.arr.metro = { an: a.an === 1, pegel_db: a.pegel_db, ziel: a.ziel }; });
    },
    // 1.12 Slice 3 (§4.11): the lane override. Like the core: the filter is the transport (D5: an 0 while stopped is acknowledged, nothing changes, no /e/auto);
    // an 1 clears also while stopped (D6); cypher may not override (D9); the state survives stop and start; without a lane for the field nothing happens (acknowledged).
    '/k/arr/auto': (K, a, b) => {
      const feld = AUTO_ZIELE.indexOf(a.ziel);
      if (!(a.spur >= 0 && a.spur <= 128) || (a.an !== 0 && a.an !== 1)) return K.q(b, 6, 'format');
      if (feld < 0) return K.q(b, 6, 'auto_ziel_unbekannt');
      if (a.spur === 0 && a.an === 0) return K.q(b, 6, 'format');
      if (a.an === 0 && a.quelle === 'cypher' && !K.mutation.has('arr_auto_cypher_uebersteuert')) return K.q(b, 6, 'nur_andreas');
      K.q(b, 1);
      K.sofortQ.push(() => {
        const set = K.arr.auto;
        const aus = (key, zustand) => auto_aus(K, key, zustand);
        const wechsel = [];
        if (a.an === 0) {
          const key = `${a.spur}/${feld}`;
          if (K.arr.status === 2 && K.arr.lanen.has(key) && !set.has(key)) { set.add(key); wechsel.push([key, 1]); }
        } else {
          const keys = a.spur === 0 ? [...set] : [`${a.spur}/${feld}`].filter((k) => set.has(k));
          keys.sort((x, y) => { const [s1, f1] = schluessel(x), [s2, f2] = schluessel(y); return s1 - s2 || f1 - f2; });
          for (const key of keys) { set.delete(key); wechsel.push([key, 0]); }
        }
        K.q(b, 3);
        for (const [key, z] of wechsel) aus(key, z);
      });
    },
    // 1.12 Slice 3 (§4.11, D11): arm a track for automation recording. Only andreas; spur 0 only disarms; the state lives in the stand-in like in the core.
    // Tempo map task 3 (D7): an 1 plays the map again, an 0 switches it off; 1 and 2 at once, nothing changes without a map. Any source may switch.
    '/k/arr/tempo_karte': (K, a, b) => {
      if (a.an !== 0 && a.an !== 1) return K.q(b, 6, 'ausserhalb_bereich');
      K.q(b, 1);
      K.sofortQ.push(() => {
        if (K.arr.tempoKarte.da) tempoKarteZustand(K, a.an ? 1 : 3);
        K.q(b, 2, '', K.stempel);
      });
    },
    '/k/arr/arm': (K, a, b) => {
      if (!(a.spur >= 0 && a.spur <= 128) || (a.an !== 0 && a.an !== 1) || !(a.modus >= 0 && a.modus <= 2) || (a.spur === 0 && a.an === 1)) return K.q(b, 6, 'format');
      if (a.quelle !== 'andreas' && !K.mutation.has('arr_arm_cypher')) return K.q(b, 6, 'nur_andreas');
      K.q(b, 1);
      K.sofortQ.push(() => {
        const spuren = a.spur === 0 ? [...K.arr.arm.keys()] : [a.spur];
        for (const sp of spuren) {
          if (a.an === 1) K.arr.arm.set(sp, a.modus);
          else {
            K.arr.arm.delete(sp);
            for (const p of K.arr.punkte.values()) if (p.spur === sp) p.halt = null;   // the held point goes, the rate window stays
          }
        }
        K.q(b, 3);
      });
    },
    // sampler plan A1 task 7 (§4.11): one note on a project track. Like the core: the range of the track, then of ton and vel; acknowledged 1 then 3; no arm and no transport needed.
    // (cypher in the AI stop is refused by core.mjs before any handler, like the net thread.) The stand-in has no sink: it only records the note in K.arr.noten.
    '/k/arr/note': (K, a, b) => {
      if (!(a.spur >= 1 && a.spur <= 128)) return K.q(b, 6, 'spur_bereich');
      if (!(a.ton >= 0 && a.ton <= 127) || !(a.vel >= 0 && a.vel <= 127)) return K.q(b, 6, 'ausserhalb_bereich');
      K.q(b, 1);
      K.sofortQ.push(() => { K.arr.noten.push({ spur: a.spur, ton: a.ton, vel: a.vel }); K.q(b, 3); });
    },
    // Note repeat (§4.11 /k/arr/roll): refusals as the core; the stand-in records the command in K.arr.rollen and plays nothing.
    '/k/arr/roll': (K, a, b) => {
      if (!(a.spur >= 1 && a.spur <= 128)) return K.q(b, 6, 'spur_bereich');
      const aus = a.vel === 0 || a.laenge_beats === 0;
      if (!(a.ton >= 0 && a.ton <= 127) || !(a.vel >= 0 && a.vel <= 127)) return K.q(b, 6, 'ausserhalb_bereich');
      if (!aus && !(a.laenge_beats >= 1 / 16 - 1e-9 && a.laenge_beats <= 1 + 1e-9 && Number.isFinite(a.ab_beat) && a.swing >= 0.5 && a.swing <= 0.8001)) return K.q(b, 6, 'ausserhalb_bereich');
      K.q(b, 1);
      K.sofortQ.push(() => { K.arr.rollen.push({ spur: a.spur, ton: a.ton, vel: a.vel, laenge_beats: a.laenge_beats, ab_beat: a.ab_beat, swing: a.swing }); K.q(b, 3); });
    },
    // Kraken patch field task 1 (§4.11): one pin of the matrix block of a project track. Like the core: spur, then satz/zeile/spalte/wert (a NaN or inf wert is out of range); acknowledged 1 then 3.
    // (cypher in the AI stop is refused by core.mjs before any handler.) The stand-in has no sink: it only records the pin in K.arr.stifte.
    '/k/arr/stift': (K, a, b) => {
      if (!(a.spur >= 1 && a.spur <= 128)) return K.q(b, 6, 'spur_bereich');
      if (!(a.satz >= 0 && a.satz <= 1) || !(a.zeile >= 0 && a.zeile <= 15) || !(a.spalte >= 0 && a.spalte <= 15) || !(Number.isFinite(a.wert) && a.wert >= -1 && a.wert <= 1)) return K.q(b, 6, 'ausserhalb_bereich');
      K.q(b, 1);
      K.sofortQ.push(() => { K.arr.stifte.push({ spur: a.spur, satz: a.satz, zeile: a.zeile, spalte: a.spalte, wert: a.wert }); K.q(b, 3); });
    },
    // Loop deck V0 (§4.11): launch cell `zelle` of a loop deck track at ab_beat. Refusals as the core, in this order (cypher in the AI stop is refused by core.mjs before any handler):
    // spur_bereich (empty id or over 32 characters), ausserhalb_bereich (zelle not 1..8, versatz_beats < 0 or not finite, ab_beat not finite). zelle_leer only for a null entry of a machine track (see below).
    // Groove machines: a track id of a machine track of the loaded file takes zelle 1..16 (at most the length of mzellen), versatz_beats 0 only (else ausserhalb_bereich) and answers
    // zelle_leer for a null entry; everything else (loop deck tracks, unknown ids) stays as above.
    '/k/arr/zelle_start': (K, a, b) => {
      if (!zelleSpurOk(a.spur)) return K.q(b, 6, 'spur_bereich');
      const mt = K.arr.maschinen.get(a.spur);
      if (mt) {
        if (!Number.isInteger(a.zelle) || !(a.zelle >= 1 && a.zelle <= mt.laenge) || !Number.isFinite(a.ab_beat) || a.versatz_beats !== 0) return K.q(b, 6, 'ausserhalb_bereich');
        if (mt.leer.has(a.zelle)) return K.q(b, 6, 'zelle_leer');
        return zelleBefehl(K, b, a.spur, 'start', a.zelle, 0, a.ab_beat);
      }
      if (!(a.zelle >= 1 && a.zelle <= 8) || !Number.isFinite(a.ab_beat) || !(Number.isFinite(a.versatz_beats) && a.versatz_beats >= 0)) return K.q(b, 6, 'ausserhalb_bereich');
      zelleBefehl(K, b, a.spur, 'start', a.zelle, a.versatz_beats, a.ab_beat);
    },
    '/k/arr/zelle_stopp': (K, a, b) => {
      if (!zelleSpurOk(a.spur)) return K.q(b, 6, 'spur_bereich');
      if (!Number.isFinite(a.ab_beat)) return K.q(b, 6, 'ausserhalb_bereich');
      zelleBefehl(K, b, a.spur, 'stopp', 0, 0, a.ab_beat);
    },
    // Groove machines, live knob (§4.11): set a device parameter of a machine track at once. Receipt 1 only; the value is kept in K.arr.geraetWerte (`<spur>/<param>`).
    // Refusals in the core's order (ki_gestoppt is refused by core.mjs before any handler): spur_bereich (empty id, over 32 characters, or no machine track of the loaded file),
    // ausserhalb_bereich (param not an integer 0..63, wert not finite or outside 0..1).
    '/k/arr/geraet_wert': (K, a, b) => {
      if (!zelleSpurOk(a.spur) || !K.arr.maschinen.has(a.spur)) return K.q(b, 6, 'spur_bereich');
      if (!Number.isInteger(a.param) || a.param < 0 || a.param > 63 || !Number.isFinite(a.wert) || a.wert < 0 || a.wert > 1) return K.q(b, 6, 'ausserhalb_bereich');
      K.arr.geraetWerte.set(`${a.spur}/${a.param}`, a.wert);
      K.q(b, 1);
    },
    '/k/arr/zelle_verwerfen': (K, a, b) => {
      if (!zelleSpurOk(a.spur) || !K.arr.maschinen.has(a.spur)) return K.q(b, 6, 'spur_bereich');
      const w = K.arr.zellenWarten.get(a.spur);
      if (w && Math.abs(w.ab_beat - a.ab_beat) <= 1e-6) zelleAbbrechen(K, K.jetzt, (x) => x === w);
      else if (!(a.ab_beat > K.uhr.beat(K.jetzt))) return K.q(b, 6, 'zu_spaet');
      K.q(b, 1);
    },
    '/k/arr/geraet_wert_start': (K, a, b) => {   // held on the waiting start, set when it takes effect
      if (!zelleSpurOk(a.spur) || !K.arr.maschinen.has(a.spur)) return K.q(b, 6, 'spur_bereich');
      if (!Number.isInteger(a.param) || a.param < 0 || a.param > 63 || !Number.isFinite(a.wert) || a.wert < 0 || a.wert > 1) return K.q(b, 6, 'ausserhalb_bereich');
      const w = K.arr.zellenWarten.get(a.spur);
      if (!w || w.art !== 'start' || Math.abs(w.ab_beat - a.ab_beat) > 1e-6) return K.q(b, 6, 'zu_spaet');
      (w.werte ??= new Map()).set(a.param, a.wert);
      K.q(b, 1);
    },
    // plan 1.11 T5 (§4.11): the server's health flag of an effect host. Answered by /e/ins_host (h, health). The stand-in has no JACK edges, so health is the flag alone.
    '/k/arr/ins_host': (K, a, b) => {
      if (!(a.h >= 1 && a.h <= pultInsertHosts) || (a.gesund !== 0 && a.gesund !== 1)) return K.q(b, 6, 'ausserhalb_bereich');
      K.arr.host.gesund[a.h - 1] = a.gesund;
      K.aus('/e/ins_host', [a.h, a.gesund]);
    },
    // plan 1.11 T5 (§4.11): the round trip of an effect host with an empty rack: refused `laeuft` while the transport is not stopped, `host_fehlt` while the host is not healthy,
    // else 2 x quantum (512, measured in T1). Answered by /e/ins_mess (h, rundweg, grund).
    '/k/arr/ins_mess': (K, a, b) => {
      if (!(a.h >= 1 && a.h <= pultInsertHosts)) return K.q(b, 6, 'ausserhalb_bereich');
      if (K.arr.status !== 0) return K.aus('/e/ins_mess', [a.h, -1, 'laeuft']);
      if (!K.arr.host.gesund[a.h - 1]) return K.aus('/e/ins_mess', [a.h, -1, 'host_fehlt']);
      K.aus('/e/ins_mess', [a.h, 2 * N, '']);
    },
    // plan 1.11 T12 (§4.11): the real-time export of the production master. The stand-in plays no audio: the run is answered at once (receipts 1 and 3) with a file of zeros of the exact range
    // length (never replacing: datei_fehlt) and /e/export_lauf; K.arr.export.{ungesund, luecken} are the numbers a test wants the core to report (default 0).
    '/k/arr/export_lauf': (K, a, b) => {
      if (typeof a.pfad !== 'string' || !a.pfad.endsWith('.f32') || !(a.von_beat >= 0) || !(a.bis_beat - a.von_beat >= 1)) return K.q(b, 6, 'ausserhalb_bereich');
      if (!(a.bis_beat - a.von_beat <= 3600)) return K.q(b, 6, 'zu_gross');
      const A = K.arr;
      if (A.nr < 0) return K.q(b, 6, 'nicht_geladen');
      if (A.status !== 0) return K.q(b, 6, 'belegt');
      if (rampeOffen(K)) return K.q(b, 6, 'tempo_rampe');
      K.q(b, 1);
      const kb = K.uhr.beat(K.jetzt + VORHALT + N);
      const frames = llround(K.uhr.sample(kb + (a.bis_beat - a.von_beat))) - llround(K.uhr.sample(kb));
      const z = A.export ?? { ungesund: 0, luecken: 0 };
      let ok = true;
      try { fs.writeFileSync(a.pfad, Buffer.alloc(frames * 8), { flag: 'wx' }); } catch { ok = false; }
      if (ok) K.q(b, 3);
      else K.q(b, 7, 'datei_fehlt');
      K.aus('/e/export_lauf', [BigInt(ok ? frames : 0), 0.0, z.luecken, z.ungesund, ok ? '' : 'datei_fehlt']);
    },
    '/k/arr/freeze': (K, a, b) => {   // Paket K3 (KI-Stopp für cypher prüft core.mjs vor allem anderen)
      if (!(a.spur >= 1 && a.spur <= 128) || !(a.von_beat >= 0) || !(a.bis_beat - a.von_beat >= 1) ||
          !(a.bis_beat - a.von_beat <= 256) || !(a.kennung >= 0))
        return K.q(b, 6, 'ausserhalb_bereich');
      const A = K.arr;
      if (A.nr < 0) return K.q(b, 6, 'nicht_geladen');
      if (A.status !== 0) return K.q(b, 6, 'ueberlappung');
      if (rampeOffen(K) && !K.mutation.has('arr_freeze_ohne_rampenpruefung')) return K.q(b, 6, 'tempo_rampe');
      K.q(b, 1);
      const kb = K.uhr.beat(K.jetzt + VORHALT + N);   // Quant 0: die Attrappe kennt keinen laufenden DJ-Teil
      const start_s = llround(K.uhr.sample(kb));
      const karteFrames = tempoKarteFrames(K, a.von_beat, a.bis_beat, 2);   // E1: over the map, not over the base tempo
      const ende = karteFrames === null ? llround(K.uhr.sample(kb + (a.bis_beat - a.von_beat) + 2)) : start_s + karteFrames;
      Object.assign(A, { status: 1, start_beat: a.von_beat, ursprung: kb, start_s, b_start: null, cypher: a.quelle === 'cypher',
        freeze: { b, spur: a.spur, kennung: a.kennung, ende, frames: ende - start_s } });
      melde(K, K.jetzt);
    },
  },
  // 1.12 Slice 3: the points of the block, in the order of the core (spur, then field)
  nachBlock(K, s0, s1) {
    const spielt = K.arr.status === 2;
    const offen = [...K.arr.punkte.values()].filter((p) => p.halt && K.arr.arm.has(p.spur));
    offen.sort((x, y) => x.spur - y.spur || AUTO_ZIELE.indexOf(x.ziel) - AUTO_ZIELE.indexOf(y.ziel));
    for (const p of offen) {
      if (spielt && !K.mutation.has('arr_punkt_ohne_drossel') && s1 - p.gemeldet < PUNKT_ABSTAND) continue;   // held until the window ends
      K.aus('/e/auto_punkt', [`spur/${p.spur}/${p.ziel}`, p.halt.beat, p.halt.wert]);
      p.halt = null;
      p.gemeldet = s1;
    }
  },
  ausgaben(K, s0, s1) {
    const abstand = K.arr.status === 1 || K.arr.status === 2 ? 960 : 24000;
    if (Math.ceil(s0 / abstand) * abstand < s1) melde(K, s0);
    if (Math.ceil(s0 / ZELLE_ABSTAND) * ZELLE_ABSTAND < s1) for (const spur of K.arr.zellen.keys()) zelleMelde(K, spur);   // loop deck V0: 2 Hz per track in the map
  },
  punkte(K, s0, s1) {
    return [...modul._transport(K, s0, s1), ...zellenPunkte(K, s0, s1), ...abPunkte(K, s0, s1)];
  },
  // the transport's own points (start onset, end of a freeze)
  _transport(K, s0, s1) {
    const a = K.arr;
    if (a.freeze && a.status === 2 && a.freeze.ende < s1) {   // Paket K3: Ende des Nachlaufs
      const s = Math.max(a.freeze.ende, s0);
      return [{ s, prio: 2, seq: 0, tu: () => { if (!a.freeze) return; a.status = 0; freezeEnde(K, s, true); melde(K, s); } }];
    }
    if (a.status !== 1 || a.start_s >= s1) return [];
    const s = Math.max(a.start_s, s0);
    return [{ s, prio: 2, seq: 0, tu: () => {
      if (a.status !== 1) return;
      a.status = 2;
      if (a.b_start) K.q(a.b_start, 2, '', s);
      if (a.freeze) K.q(a.freeze.b, 2, '', s);   // Paket K3: Einsatz des Freeze
      a.b_start = null;
      melde(K, s);
    } }];
  },
};
export default modul;
