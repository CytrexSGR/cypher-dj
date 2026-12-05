// Standard MIDI File reader (format 0 and 1) for the MIDI import (docs/superpowers/specs/2026-11-10-midi-import.md).
// Pure: bytes in, a plain description out. No file access, no project, no dependency.
//
// What it reads: note on/off (running status, note-on with velocity 0 as note-off), program changes, the meta events track name, tempo, time signature and
// end of track. Everything else (controllers, pitch bend, aftertouch, sysex, other meta events) is skipped and only COUNTED in `ignoriert`, so the import
// can say what it did not carry over.
// What it refuses, with a reason that names the cause: not an SMF, format 2 (independent sequences), SMPTE time base, a damaged header.
// What it tolerates and reports in `hinweise`: a truncated or damaged track chunk (the events read so far are kept), notes still open at the end of the
// track (closed there), a note-off without a note-on (dropped), a zero-length note (one tick), more or fewer track chunks than the header says.
//
// The writer (`schreibeSmf`, `smfTempi`) reads the tempo map through the one conversion of the page (public/production/tempo_map.js, pure).
//
// Time stays in ticks here; `ticksProViertel` converts to beats exactly (beat = tick / ticksProViertel, a division of two integers).

import { beatZuSek, bpmBei } from '../public/production/tempo_map.js';

export class SmfFehler extends Error {
  grund: 'smf_kein_smf' | 'smf_format2' | 'smf_smpte' | 'smf_beschaedigt' | 'smf_leer';
  constructor(grund: 'smf_kein_smf' | 'smf_format2' | 'smf_smpte' | 'smf_beschaedigt' | 'smf_leer', message: string) {
    super(message);
    this.name = 'SmfFehler';
    this.grund = grund;
  }
}

export interface SmfNote { tick: number; dauer: number; ton: number; vel: number }
/** the notes of one MIDI channel on one MIDI track: the unit the import turns into one project track */
export interface SmfTeil {
  spur: number;                 // index of the MTrk chunk (0-based)
  kanal: number;                // 0..15 (channel 10 of the standard = 9 here)
  name: string | null;          // the track name meta event of the chunk (shared by all channels of the chunk)
  programm: number | null;      // GM program 0..127 in force when the first note starts (null = never set)
  programme: number[];          // every distinct program the part used, in order of appearance
  noten: SmfNote[];             // sorted by tick, then pitch
}
export interface SmfTempo { tick: number; us: number; bpm: number }
export interface SmfTaktart { tick: number; zaehler: number; nenner: number }
export interface SmfHinweis { code: string; text: string }
export interface SmfDatei {
  format: 0 | 1;
  ticksProViertel: number;
  spurenImKopf: number;         // what the header announces
  spurenGelesen: number;        // MTrk chunks actually found
  spurNamen: (string | null)[]; // per chunk
  teile: SmfTeil[];             // only parts with at least one note
  tempi: SmfTempo[];            // sorted by tick; empty when the file sets none (the SMF default is 120)
  taktarten: SmfTaktart[];
  endeTick: number;             // last event of any track
  notenZahl: number;
  ignoriert: { controller: number; pitchbend: number; aftertouch: number; sysex: number; meta: number };
  hinweise: SmfHinweis[];
}

export const GM_PROGRAMME: readonly string[] = [
  'Acoustic Grand Piano', 'Bright Acoustic Piano', 'Electric Grand Piano', 'Honky-tonk Piano',
  'Electric Piano 1', 'Electric Piano 2', 'Harpsichord', 'Clavinet',
  'Celesta', 'Glockenspiel', 'Music Box', 'Vibraphone', 'Marimba', 'Xylophone', 'Tubular Bells', 'Dulcimer',
  'Drawbar Organ', 'Percussive Organ', 'Rock Organ', 'Church Organ', 'Reed Organ', 'Accordion', 'Harmonica', 'Tango Accordion',
  'Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)', 'Electric Guitar (jazz)', 'Electric Guitar (clean)', 'Electric Guitar (muted)', 'Overdriven Guitar',
  'Distortion Guitar', 'Guitar Harmonics',
  'Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)', 'Fretless Bass', 'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2',
  'Violin', 'Viola', 'Cello', 'Contrabass', 'Tremolo Strings', 'Pizzicato Strings', 'Orchestral Harp', 'Timpani',
  'String Ensemble 1', 'String Ensemble 2', 'Synth Strings 1', 'Synth Strings 2', 'Choir Aahs', 'Voice Oohs', 'Synth Voice', 'Orchestra Hit',
  'Trumpet', 'Trombone', 'Tuba', 'Muted Trumpet', 'French Horn', 'Brass Section', 'Synth Brass 1', 'Synth Brass 2',
  'Soprano Sax', 'Alto Sax', 'Tenor Sax', 'Baritone Sax', 'Oboe', 'English Horn', 'Bassoon', 'Clarinet',
  'Piccolo', 'Flute', 'Recorder', 'Pan Flute', 'Blown Bottle', 'Shakuhachi', 'Whistle', 'Ocarina',
  'Lead 1 (square)', 'Lead 2 (sawtooth)', 'Lead 3 (calliope)', 'Lead 4 (chiff)',
  'Lead 5 (charang)', 'Lead 6 (voice)', 'Lead 7 (fifths)', 'Lead 8 (bass + lead)',
  'Pad 1 (new age)', 'Pad 2 (warm)', 'Pad 3 (polysynth)', 'Pad 4 (choir)', 'Pad 5 (bowed)', 'Pad 6 (metallic)', 'Pad 7 (halo)', 'Pad 8 (sweep)',
  'FX 1 (rain)', 'FX 2 (soundtrack)', 'FX 3 (crystal)', 'FX 4 (atmosphere)', 'FX 5 (brightness)', 'FX 6 (goblins)', 'FX 7 (echoes)', 'FX 8 (sci-fi)',
  'Sitar', 'Banjo', 'Shamisen', 'Koto', 'Kalimba', 'Bagpipe', 'Fiddle', 'Shanai',
  'Tinkle Bell', 'Agogo', 'Steel Drums', 'Woodblock', 'Taiko Drum', 'Melodic Tom', 'Synth Drum', 'Reverse Cymbal',
  'Guitar Fret Noise', 'Breath Noise', 'Seashore', 'Bird Tweet', 'Telephone Ring', 'Helicopter', 'Applause', 'Gunshot',
];
export const gmProgrammName = (p: number): string => GM_PROGRAMME[p] ?? `Program ${p}`;

const MAX_BYTES = 16 * 1024 * 1024;

// text of a meta event: UTF-8 when it is valid UTF-8, else Latin-1 (most old files); control characters out, trimmed; empty = null
function metaText(b: Uint8Array): string | null {
  let s: string;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { s = new TextDecoder('latin1').decode(b); }
  s = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return s === '' ? null : s;
}

interface Offen { tick: number; vel: number }

export function leseSmf(roh: Uint8Array): SmfDatei {
  if (roh.length > MAX_BYTES) throw new SmfFehler('smf_beschaedigt', `file is ${roh.length} bytes (at most ${MAX_BYTES})`);
  let b = roh;
  const hinweise: SmfHinweis[] = [];
  const hinweis = (code: string, text: string): void => { hinweise.push({ code, text }); };
  const ascii = (o: number, n: number): string => String.fromCharCode(...b.subarray(o, o + n));
  // RIFF RMID wrapper (.rmi): the SMF is the data chunk
  if (b.length >= 20 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'RMID') {
    let o = 12, gefunden = false;
    while (o + 8 <= b.length) {
      const n = (b[o + 4] | (b[o + 5] << 8) | (b[o + 6] << 16) | (b[o + 7] << 24)) >>> 0;
      if (ascii(o, 4) === 'data') { b = b.subarray(o + 8, Math.min(b.length, o + 8 + n)); gefunden = true; break; }
      o += 8 + n + (n & 1);
    }
    if (!gefunden) throw new SmfFehler('smf_kein_smf', 'RIFF/RMID file without a data chunk');
  }
  if (b.length < 14 || ascii(0, 4) !== 'MThd') throw new SmfFehler('smf_kein_smf', 'not a Standard MIDI File (no MThd header)');
  const u16 = (o: number): number => (b[o] << 8) | b[o + 1];
  const u32 = (o: number): number => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const kopfLaenge = u32(4);
  if (kopfLaenge < 6 || 8 + kopfLaenge > b.length) throw new SmfFehler('smf_beschaedigt', `header length ${kopfLaenge} is invalid`);
  const formatRoh = u16(8), spurenImKopf = u16(10), division = u16(12);
  if (formatRoh === 2) throw new SmfFehler('smf_format2', 'format 2 (several independent sequences) is not supported; convert the file to format 0 or 1');
  if (formatRoh !== 0 && formatRoh !== 1) throw new SmfFehler('smf_beschaedigt', `unknown format ${formatRoh}`);
  if ((division & 0x8000) !== 0) throw new SmfFehler('smf_smpte',
    'SMPTE time base (frames per second) is not supported; the import needs ticks per quarter note');
  if (division === 0) throw new SmfFehler('smf_beschaedigt', 'ticks per quarter note is 0');
  const tpq = division;

  const teile: SmfTeil[] = [];
  const spurNamen: (string | null)[] = [];
  const tempi: SmfTempo[] = [];
  const taktarten: SmfTaktart[] = [];
  const ignoriert = { controller: 0, pitchbend: 0, aftertouch: 0, sysex: 0, meta: 0 };
  let endeTick = 0, spurIndex = 0, verwaist = 0, offenAmEnde = 0, nullLang = 0, notenZahl = 0;

  let pos = 8 + kopfLaenge;
  while (pos + 8 <= b.length) {
    const typ = ascii(pos, 4);
    let n = u32(pos + 4);
    const von = pos + 8;
    if (von + n > b.length) {
      if (typ === 'MTrk') hinweis('smf_abgeschnitten', `track chunk ${spurIndex} is cut off (${b.length - von} of ${n} bytes present)`);
      n = b.length - von;
    }
    pos = von + n;
    if (typ !== 'MTrk') continue;   // unknown chunks are skipped as the standard demands

    // --- one track chunk ---
    const t = b.subarray(von, von + n);
    const spur = spurIndex++;
    let p = 0, tick = 0, status = 0, name: string | null = null, defekt = false;
    const offen = new Map<number, Offen[]>();                 // key = channel * 128 + pitch
    const kanalProgramm: (number | null)[] = Array(16).fill(null);
    const teil = new Map<number, { noten: SmfNote[]; programme: number[]; erstProgramm: number | null; ersteNote: boolean }>();
    const teilVon = (k: number) => {
      let x = teil.get(k);
      if (!x) { x = { noten: [], programme: [], erstProgramm: null, ersteNote: false }; teil.set(k, x); }
      return x;
    };
    const vlq = (): number => {
      let v = 0;
      for (let i = 0; i < 4; i++) {
        if (p >= t.length) throw new RangeError('vlq');
        const c = t[p++];
        v = (v << 7) | (c & 0x7f);
        if ((c & 0x80) === 0) return v >>> 0;
      }
      throw new RangeError('vlq too long');
    };
    const schliesse = (k: number, ton: number, bis: number): boolean => {
      const l = offen.get(k * 128 + ton);
      const o = l?.shift();
      if (!o) return false;
      if (l!.length === 0) offen.delete(k * 128 + ton);
      let dauer = bis - o.tick;
      if (dauer < 1) { dauer = 1; nullLang++; }
      teilVon(k).noten.push({ tick: o.tick, dauer, ton, vel: o.vel });
      return true;
    };
    try {
      while (p < t.length) {
        tick += vlq();
        let s = t[p];
        if (s === undefined) throw new RangeError('eof');
        if (s >= 0x80) { p++; if (s < 0xf0) status = s; } else if (status === 0) throw new RangeError('data byte without running status');
        else s = status;
        if (s === 0xff) {                                      // meta
          const typM = t[p++]; const len = vlq();
          if (p + len > t.length) throw new RangeError('meta past end');
          const d = t.subarray(p, p + len); p += len;
          if (typM === 0x2f) { break; }                          // end of track
          else if (typM === 0x03) { if (name === null) name = metaText(d); }
          else if (typM === 0x51 && len === 3) {
            const us = (d[0] << 16) | (d[1] << 8) | d[2];
            if (us > 0) tempi.push({ tick, us, bpm: 60_000_000 / us });
            else hinweis('smf_tempo_null', `tempo of 0 microseconds per quarter at tick ${tick} ignored`);
          } else if (typM === 0x58 && len >= 2) taktarten.push({ tick, zaehler: d[0], nenner: 2 ** d[1] });
          else ignoriert.meta++;
          continue;
        }
        if (s === 0xf0 || s === 0xf7) {
          const len = vlq();
          if (p + len > t.length) throw new RangeError('sysex past end');
          p += len; ignoriert.sysex++; status = 0;
          continue;
        }
        if (s >= 0xf0) throw new RangeError(`system message 0x${s.toString(16)} in a track`);
        const kanal = s & 0x0f, art = s & 0xf0;
        const d1 = t[p++];
        if (d1 === undefined || d1 > 0x7f) throw new RangeError('bad data byte');
        if (art === 0xc0 || art === 0xd0) {                    // one data byte
          if (art === 0xc0) {
            kanalProgramm[kanal] = d1;
            const x = teilVon(kanal);
            if (!x.programme.includes(d1)) x.programme.push(d1);
            if (!x.ersteNote && x.erstProgramm === null) x.erstProgramm = d1;
            else if (!x.ersteNote) x.erstProgramm = d1;       // the last change before the first note wins
          } else ignoriert.aftertouch++;
          continue;
        }
        const d2 = t[p++];
        if (d2 === undefined || d2 > 0x7f) throw new RangeError('bad data byte');
        if (art === 0x90 && d2 > 0) {
          const x = teilVon(kanal);
          if (!x.ersteNote) { x.ersteNote = true; if (x.erstProgramm === null && kanalProgramm[kanal] !== null) x.erstProgramm = kanalProgramm[kanal]; }
          const k = kanal * 128 + d1;
          const l = offen.get(k);
          if (l) l.push({ tick, vel: d2 }); else offen.set(k, [{ tick, vel: d2 }]);
        } else if (art === 0x80 || art === 0x90) {
          if (!schliesse(kanal, d1, tick)) verwaist++;
        } else if (art === 0xa0) ignoriert.aftertouch++;
        else if (art === 0xb0) ignoriert.controller++;
        else if (art === 0xe0) ignoriert.pitchbend++;
      }
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      defekt = true;
      hinweis('smf_spur_beschaedigt', `track chunk ${spur} is damaged near byte ${p} (${(e as Error).message}); the events before that point are kept`);
    }
    endeTick = Math.max(endeTick, tick);
    for (const [k, l] of offen) for (const o of l) {          // notes still sounding: they end where the track ends
      const kanal = Math.floor(k / 128);
      teilVon(kanal).noten.push({ tick: o.tick, dauer: Math.max(1, tick - o.tick), ton: k % 128, vel: o.vel });
      offenAmEnde++;
    }
    void defekt;
    spurNamen.push(name);
    for (const [kanal, x] of [...teil.entries()].sort((a, c) => a[0] - c[0])) {
      if (x.noten.length === 0) continue;
      x.noten.sort((a, c) => a.tick - c.tick || a.ton - c.ton || a.vel - c.vel);
      notenZahl += x.noten.length;
      teile.push({ spur, kanal, name, programm: x.erstProgramm, programme: x.programme, noten: x.noten });
    }
  }
  if (spurIndex === 0) throw new SmfFehler('smf_leer', 'the file holds no track chunk');
  if (spurIndex !== spurenImKopf) hinweis('smf_spurzahl', `the header announces ${spurenImKopf} tracks, the file holds ${spurIndex}`);
  if (verwaist > 0) hinweis('smf_note_off_ohne_on', `${verwaist} note-off events without a note-on dropped`);
  if (offenAmEnde > 0) hinweis('smf_offene_noten', `${offenAmEnde} notes had no note-off and end with their track`);
  if (nullLang > 0) hinweis('smf_nulldauer', `${nullLang} notes of length 0 were set to one tick`);
  tempi.sort((a, c) => a.tick - c.tick);
  taktarten.sort((a, c) => a.tick - c.tick);
  return { format: formatRoh as 0 | 1, ticksProViertel: tpq, spurenImKopf, spurenGelesen: spurIndex, spurNamen, teile, tempi, taktarten, endeTick, notenZahl,
    ignoriert, hinweise };
}

// --- Writer (the file export of the workbench) ----------------------------------------------------------------------------
// Format 1, 480 ticks per quarter note: a conductor track (name, tempo, time signature) and one track per part (name, notes on the channel of the part,
// default 1). At the same tick a note-off comes before a note-on, so a note that ends where the next one of the same pitch starts stays two notes.
export const SMF_TICKS = 480;
export interface SmfSchreibNote { beat: number; laenge: number; ton: number; vel: number }
// bend: pitch bend in semitones (D21: range 12, RPN 0 once at tick 0 of a part with bend); pegel: factor 0..1 as controller 11 = round(factor * 127).
// Both are written at their beat as given (the caller expands glides); a value equal to the one before it is left out.
// kanal: the MIDI channel 0..15 of the part (default 0; channel 10 of the standard = 9 is the drum channel). Bend and controller 11 act on the whole
// channel, so parts that bend must not share one. The bend range is 12 semitones (D21) and grows to the part's largest bend, at most SMF_BEND_MAX;
// beyond that a bend is cut at the limit (`bendGeklemmt` counts them, the export reports them).
export interface SmfSchreibTeil {
  name: string; noten: SmfSchreibNote[]; bend?: { beat: number; st: number }[]; pegel?: { beat: number; faktor: number }[]; kanal?: number
}
export const SMF_BEND_BEREICH = 12;
export const SMF_BEND_MAX = 24;
/** The RPN 0 range written for a part: 12 semitones, or the next whole semitone above its largest bend, at most SMF_BEND_MAX. */
export const bendBereich = (bend: readonly { st: number }[] | undefined): number =>
  Math.min(SMF_BEND_MAX, Math.max(SMF_BEND_BEREICH, Math.ceil(Math.max(0, ...(bend ?? []).map((x) => Math.abs(x.st))) - 1e-9)));
/** How many bend points of a part lie beyond what a receiver can take (more than SMF_BEND_MAX semitones from the centre). */
export const bendGeklemmt = (bend: readonly { st: number }[] | undefined): number => (bend ?? []).filter((x) => Math.abs(x.st) > SMF_BEND_MAX + 1e-9).length;
// tempi: the tempo events of the file when a tempo map is on (beats from the start of the file, see `smfTempi`); absent = one event of tempo_bpm.
export interface SmfSchreibOpt {
  titel: string; tempo_bpm: number; taktart: [number, number]; teile: SmfSchreibTeil[]; tempi?: { beat: number; bpm: number }[]
}

const vlq = (n: number): number[] => {
  const aus = [n & 0x7f];
  for (let r = Math.floor(n / 128); r > 0; r = Math.floor(r / 128)) aus.unshift((r & 0x7f) | 0x80);
  return aus;
};
const u32b = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const nameBytes = (s: string): number[] => {
  const b = [...new TextEncoder().encode(s)].slice(0, 127);   // a name longer than 127 bytes is cut (a cut inside a UTF-8 character is rare enough here)
  return [0, 0xff, 0x03, ...vlq(b.length), ...b];
};
const chunk = (ev: number[]): number[] => [0x4d, 0x54, 0x72, 0x6b, ...u32b(ev.length), ...ev];

const tempoEreignis = (bpm: number): number[] => {
  const us = Math.round(60_000_000 / bpm);
  return [0xff, 0x51, 0x03, (us >>> 16) & 255, (us >>> 8) & 255, us & 255];
};

/**
 * The tempo events of an export from project beat `von` to `bis` under a tempo map, beats counted from `von`: the tempo at `von` first, a step as one
 * event, a ramp as one event per beat whose value keeps that beat's real duration (60 / seconds of the beat), then the target tempo where the ramp ends.
 */
export function smfTempi(karte: readonly { beat: number; bpm: number; rampe_beats?: number }[], basisBpm: number, von: number, bis: number):
  { beat: number; bpm: number }[] {
  const aus: { beat: number; bpm: number }[] = [{ beat: 0, bpm: bpmBei(karte, basisBpm, von) }];
  const setze = (beat: number, bpm: number): void => {
    if (beat >= bis - von - 1e-9 && beat > 0) return;
    const l = aus[aus.length - 1];
    if (Math.abs(l.beat - beat) < 1e-9) l.bpm = bpm; else if (Math.abs(l.bpm - bpm) > 1e-9) aus.push({ beat, bpm });
  };
  for (const e of [...karte].sort((a, b) => a.beat - b.beat)) {
    const n = e.rampe_beats ?? 1, ende = e.beat + n;
    if (ende <= von || e.beat >= bis) continue;
    if (n <= 1) { if (e.beat >= von) setze(e.beat - von, e.bpm); continue; }
    for (let b = e.beat; b < ende - 1e-9; b += 1) {
      if (b < von - 1e-9) continue;
      const z = Math.min(b + 1, ende);
      setze(b - von, 60 * (z - b) / (beatZuSek(karte, basisBpm, z) - beatZuSek(karte, basisBpm, b)));
    }
    if (ende > von) setze(ende - von, e.bpm);
  }
  return aus;
}

export function schreibeSmf(o: SmfSchreibOpt): Uint8Array {
  const nenner = Math.max(0, Math.round(Math.log2(o.taktart[1])));
  const tempi = o.tempi?.length ? [...o.tempi].sort((a, b) => a.beat - b.beat) : null;
  if (tempi && tempi[0].beat > 0) tempi.unshift({ beat: 0, bpm: o.tempo_bpm });
  const rest: number[] = [];
  let tickVor = 0;
  for (const t of (tempi ?? []).slice(1)) {
    const tick = Math.round(t.beat * SMF_TICKS);
    rest.push(...vlq(tick - tickVor), ...tempoEreignis(t.bpm));
    tickVor = tick;
  }
  const kopf = [...nameBytes(o.titel),
    0, ...tempoEreignis(tempi ? tempi[0].bpm : o.tempo_bpm),
    0, 0xff, 0x58, 0x04, o.taktart[0] & 255, nenner, 24, 8,
    ...rest,
    0, 0xff, 0x2f, 0x00];
  const spuren: number[][] = [chunk(kopf)];
  for (const t of o.teile) {
    const kn = Math.min(15, Math.max(0, Math.trunc(t.kanal ?? 0)));
    // kl: 0 controller or pitch bend, 1 note-off, 2 note-on (at one tick a controller comes first, then a note-off before a note-on); the sort is stable
    const e: { tick: number; kl: number; an: boolean; ton: number; vel: number; roh?: number[] }[] = [];
    for (const n of t.noten) {
      const a = Math.round(n.beat * SMF_TICKS), z = Math.max(a + 1, Math.round((n.beat + n.laenge) * SMF_TICKS));
      e.push({ tick: a, kl: 2, an: true, ton: n.ton, vel: n.vel }, { tick: z, kl: 1, an: false, ton: n.ton, vel: 0 });
    }
    if (t.bend?.length) {
      const bereich = bendBereich(t.bend);
      for (const r of [[101, 0], [100, 0], [6, bereich], [38, 0]]) e.push({ tick: 0, kl: 0, an: false, ton: 0, vel: 0, roh: [0xb0 | kn, r[0], r[1]] });
      let vor = 8192;
      for (const x of [...t.bend].sort((p, q) => p.beat - q.beat)) {
        const w = Math.min(16383, Math.max(0, Math.round(8192 + x.st / bereich * 8192)));
        if (w === vor) continue;
        vor = w;
        e.push({ tick: Math.round(x.beat * SMF_TICKS), kl: 0, an: false, ton: 0, vel: 0, roh: [0xe0 | kn, w & 127, w >> 7] });
      }
    }
    if (t.pegel?.length) {
      let vor = 127;
      for (const x of [...t.pegel].sort((p, q) => p.beat - q.beat)) {
        const w = Math.min(127, Math.max(0, Math.round(x.faktor * 127)));
        if (w === vor) continue;
        vor = w;
        e.push({ tick: Math.round(x.beat * SMF_TICKS), kl: 0, an: false, ton: 0, vel: 0, roh: [0xb0 | kn, 11, w] });
      }
    }
    e.sort((x, y) => x.tick - y.tick || x.kl - y.kl || (x.kl === 0 ? 0 : x.ton - y.ton));
    const b = [...nameBytes(t.name)];
    let letzt = 0;
    for (const x of e) {
      b.push(...vlq(x.tick - letzt), ...(x.roh ?? [(x.an ? 0x90 : 0x80) | kn, x.ton & 127, x.vel & 127]));
      letzt = x.tick;
    }
    b.push(0, 0xff, 0x2f, 0x00);
    spuren.push(chunk(b));
  }
  const roh = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, (spuren.length >> 8) & 255, spuren.length & 255, SMF_TICKS >> 8, SMF_TICKS & 255,
    ...spuren.flat()];
  return Uint8Array.from(roh);
}
