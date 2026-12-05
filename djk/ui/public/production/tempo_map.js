// The one beat-to-seconds conversion of the production project under a tempo map (project field `tempo_karte`). Pure, no imports: the page
// serves this file as it is and the page server imports it. The map is a list of entries { beat, bpm, rampe_beats? } in project beats: the
// tempo starts to move at `beat` and reaches `bpm` at `beat + rampe_beats` (absent = 1, a step), linear in time. `basisBpm` is the tempo at
// beat 0. The segments are built the way the core builds them (clock.cpp Karte::rampe: sample-rounded segment starts, two segments per ramp)
// and evaluated with the closed forms of INTERFACES 1.3. Without a map (absent or empty) every function is the old one-tempo
// expression, literally, so results, stamps and stored offsets stay bit for bit.

export const TEMPO_KARTE_MAX = 31;   // entries: two core segments each, plus the first, fit the core card of 64
const RATE = 48000;

const leer = (karte) => !Array.isArray(karte) || karte.length === 0;

/** The beat at which the entry's ramp ends. */
export const rampeEnde = (e) => e.beat + (e.rampe_beats ?? 1);

/** The core's segments of the map: [{ s0, b0, bpm0, k, dauer_s }], the first at the base tempo from sample 0. */
export function tempoSegmente(karte, basisBpm) {
  const seg = [{ s0: 0, b0: 0, bpm0: basisBpm, k: 0, dauer_s: Infinity }];
  const imSample = (s) => { let i = 0; while (i + 1 < seg.length && seg[i + 1].s0 <= s) i++; return i; };
  const imBeat = (b) => { let i = 0; while (i + 1 < seg.length && seg[i + 1].b0 <= b) i++; return i; };
  const beatAt = (s) => { const g = seg[imSample(s)], dt = (s - g.s0) / RATE; return g.b0 + (g.bpm0 * dt + 0.5 * g.k * dt * dt) / 60; };
  const sampleAt = (b) => {
    const g = seg[imBeat(b)], db = b - g.b0;
    return g.s0 + RATE * 120 * db / (g.bpm0 + Math.sqrt(g.bpm0 * g.bpm0 + 120 * g.k * db));
  };
  const bpmAt = (s) => { const g = seg[imSample(s)]; return g.bpm0 + g.k * (s - g.s0) / RATE; };
  if (leer(karte)) return seg;
  for (const e of [...karte].sort((a, b) => a.beat - b.beat)) {
    const s0 = Math.round(sampleAt(e.beat)), b0 = beatAt(s0), bpm0 = bpmAt(s0), bEnde = rampeEnde(e);
    const T = (bEnde - b0) * 60 / ((bpm0 + e.bpm) / 2);
    const m = imSample(s0), behalten = seg[m].s0 === s0 ? m : m + 1;
    if (behalten === m + 1) seg[m].dauer_s = (s0 - seg[m].s0) / RATE;
    seg.length = behalten;
    seg.push({ s0, b0, bpm0, k: (e.bpm - bpm0) / T, dauer_s: T });
    const sEnde = s0 + T * RATE, s1 = Math.round(sEnde);
    seg.push({ s0: s1, b0: bEnde + (s1 - sEnde) * e.bpm / (60 * RATE), bpm0: e.bpm, k: 0, dauer_s: Infinity });
  }
  return seg;
}

const segBeat = (seg, b) => { let i = 0; while (i + 1 < seg.length && seg[i + 1].b0 <= b) i++; return seg[i]; };

/** Seconds from project beat 0 to `beat`. */
export function beatZuSek(karte, basisBpm, beat) {
  if (leer(karte)) return beat * 60 / basisBpm;
  const g = segBeat(tempoSegmente(karte, basisBpm), beat), db = beat - g.b0;
  return (g.s0 + RATE * 120 * db / (g.bpm0 + Math.sqrt(g.bpm0 * g.bpm0 + 120 * g.k * db))) / RATE;
}

/** The project beat at `sek` seconds from beat 0 (inverse of beatZuSek). */
export function sekZuBeat(karte, basisBpm, sek) {
  if (leer(karte)) return sek * basisBpm / 60;
  const seg = tempoSegmente(karte, basisBpm), s = sek * RATE;
  let i = 0;
  while (i + 1 < seg.length && seg[i + 1].s0 <= s) i++;
  const g = seg[i], dt = (s - g.s0) / RATE;
  return g.b0 + (g.bpm0 * dt + 0.5 * g.k * dt * dt) / 60;
}

/** The tempo at project beat `beat` (inside a ramp: the momentary tempo). */
export function bpmBei(karte, basisBpm, beat) {
  if (leer(karte)) return basisBpm;
  const g = segBeat(tempoSegmente(karte, basisBpm), beat), db = beat - g.b0;
  const dt = 120 * db / (g.bpm0 + Math.sqrt(g.bpm0 * g.bpm0 + 120 * g.k * db));
  return g.bpm0 + g.k * dt;
}

/** Seconds from beat `von` to beat `bis`. */
export function dauerSek(karte, basisBpm, von, bis) {
  if (leer(karte)) return (bis - von) * 60 / basisBpm;
  return beatZuSek(karte, basisBpm, bis) - beatZuSek(karte, basisBpm, von);
}

/** The first entry whose ramp [beat, beat + rampe_beats) meets the open stretch (von, bis), or null. Touching is not inside. */
export function tempoWechselIn(karte, von, bis) {
  if (leer(karte)) return null;
  return [...karte].sort((a, b) => a.beat - b.beat).find((e) => e.beat < bis && rampeEnde(e) > von) ?? null;
}

/** Seconds from the start of a stamped clip to clip beat `rel` (the stamp is a map relative to the clip start). */
export const stempelSek = (st, rel) => dauerSek(st.punkte, st.bpm, 0, rel);

/** The clip beat at `sek` seconds from the start of a stamped clip. */
export const stempelBeat = (st, sek) => sekZuBeat(st.punkte, st.bpm, sek);
