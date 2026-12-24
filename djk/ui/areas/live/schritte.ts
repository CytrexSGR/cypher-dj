// The step map (wave 26 V1): the onsets of every stream that plays, on the grid of one bar, per sound or per voice, so a clash can be seen in the text before it
// reaches the master. Pure: the onsets come from the evaluation of the patterns (generator/pattern_schritte.mjs, a query of the pattern, never the text), what
// the streams are (kit or instrument, its graph, its fader) comes from the caller. The findings of V2 sit next to it in schritte_befunde.ts.
//
// Grid: 16 steps per 4/4 bar (a 16th = a quarter of a beat); a meter of n beats has 4 n steps. Steps are counted from 1.

export type Onset = { pos: number; s: string | null; ton: number | null; leise?: boolean };   // pos: beats from the bar line; leise: barely audible
export type Takt = { zyklus: number; ereignisse: Onset[] };
export type StromEingabe = {
  strom: number;
  art: 'kit' | 'instrument';
  /** instrument streams: the graph on the channel, or 'surge-bass' / 'surge-melodie' / 'strom N'; kit streams: unused (the sound names are the voices) */
  name: string;
  /** the instrument is a kick graph: every onset of the stream is a low one */
  kick?: boolean;
  /** a sampler device in slot mode: the note numbers choose a slice and are no pitches. Low only when the device is named as a kick, bass or sub */
  slots?: boolean;
  kandidat?: boolean;
  fader_db?: number;
  /** AUTO is off: the human holds the stream */
  auto_aus?: boolean;
  /** an instrument stream without an instrument (Baukasten stream without a graph, or an effect graph): its notes cannot sound */
  ohne_klang?: boolean;
  /** a jam track that rests or is muted: its notes are in the map but it takes part in no finding */
  ruht?: boolean;
  /** when the pattern of the stream was last written (ms since the epoch) and by whom ('cypher' or 'andreas'); only the findings read them (wave 31 S2) */
  geschrieben?: number;
  von?: string;
  takte: Takt[];
};
export type Json = Record<string, unknown>;

/** Below this MIDI note (c3 = 130.8 Hz) a pitched note counts as low. */
export const TIEF_UNTER_MIDI = 48;
const KICK = /^(bd|kick|kik|bassdrum)/i;
const TIEF_TOM = /^(lt|lowtom|floortom|ft|tomlow)$/i;
/**
 * A stream fader at or below this is closed or barely audible: the stream clashes with nothing and the counter of material age leaves it out. A sound 30 dB
 * under the kick is masked by it, and the faders of a played session rest on one side or the other: -14 dB and above while heard, -45 dB and below when pulled.
 */
export const LEISE_DB = -30;
// a slot device named like a low drum or a bass sample sounds low whatever its slot numbers are
const TIEF_GERAET = /(^|[-_])(bass|sub)([-_]|$)/i;

export type Rolle = 'kick' | 'tief' | 'normal';
/** One voice: a kit sound of one stream, or the whole instrument of a pitched stream. */
export type Stimme = {
  strom: number; name: string; art: 'kit' | 'instrument'; kandidat: boolean;
  /** per bar: the steps (1-based) of its onsets on the grid, the off-grid positions, and the low onsets: step -> lowest MIDI note (null: a kit sound) */
  takte: { schritte: number[]; abseits: string[]; tief: Map<number, number | null> }[];
  /** lowest pitch of the voice over the whole map (instrument voices) */
  ton: number | null;
  /** the voice has low onsets (kick, a low tom, a pitched note below c3) */
  tief: boolean;
  /** every onset of the voice is a low one (so its whole raster is the low raster) */
  nur_tief: boolean;
  /** kick: a kit bd or a kick graph; tief: any other low sound */
  rolle: Rolle;
};
export type StromInfo = { strom: number; kandidat: boolean; fader_db?: number; auto_aus?: boolean; ohne_klang?: boolean; ruht?: boolean; art: 'kit' | 'instrument'; name: string; einsaetze: number[]; geschrieben?: number; von?: string };
/** `jam`: the map of the tracks of a jam module (areas/proj/jam_schritte.ts): `strom` is the track number and StromInfo.name the track's name as the module names it */
export type Karte = { takt: number; takte: number; schritte: number; proTakt: number; stimmen: Stimme[]; stroeme: StromInfo[]; jam?: true };

const NAMEN = ['c', 'db', 'd', 'eb', 'e', 'f', 'gb', 'g', 'ab', 'a', 'bb', 'b'];
/** MIDI note -> name in the scheme of Strudel (c3 = 48): 31 -> g1 */
export const tonName = (m: number): string => `${NAMEN[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
export const hzVon = (m: number): number => Math.round(440 * 2 ** ((m - 69) / 12));

const ggT = (a: number, b: number): number => (b === 0 ? a : ggT(b, a % b));
/** the part of a step after the step line as a short fraction ("1/3"), or a decimal when no small denominator fits */
function bruch(x: number): string {
  for (let n = 2; n <= 12; n++) {
    const z = Math.round(x * n);
    if (z > 0 && z < n && Math.abs(x * n - z) < 0.02) { const g = ggT(z, n); return `${z / g}/${n / g}`; }
  }
  return x.toFixed(2);
}

function tiefDiese(s: string | null, ton: number | null, art: 'kit' | 'instrument', kick: boolean): { tief: boolean; kick: boolean } {
  if (art === 'kit') { const k = s !== null && KICK.test(s); return { tief: k || (s !== null && TIEF_TOM.test(s)), kick: k }; }
  if (kick) return { tief: true, kick: true };
  return { tief: ton !== null && ton < TIEF_UNTER_MIDI, kick: false };
}

/** The raster of one voice as one string: x on a step it strikes, a dot elsewhere. */
export const rasterVon = (schritte: readonly number[], n: number): string => Array.from({ length: n }, (_, i) => (schritte.includes(i + 1) ? 'x' : '.')).join('');
/** The ruler over a raster: the number of every beat's first step ("1...5...9...13.."). */
export function lineal(n: number): string {
  const z = Array.from({ length: n }, () => '.');
  for (let i = 0; i < n; i += 4) for (const [k, c] of String(i + 1).split('').entries()) if (i + k < n) z[i + k] = c;
  return z.join('');
}

/** Build the map of the bars `takte` (the first one is bar number `takt`, counted from 1) from the onsets of the streams. */
export function baueKarte(o: { takt: number; takte: number; proTakt: number; stroeme: StromEingabe[]; jam?: true }): Karte {
  const n = Math.max(1, Math.round(o.proTakt * 4));
  const stimmen: Stimme[] = [];
  const stroeme: StromInfo[] = [];
  for (const st of o.stroeme) {
    const nachName = new Map<string, Stimme>();
    st.takte.forEach((t, k) => {
      for (const e of t.ereignisse) {
        const name = st.art === 'kit' ? (e.s ?? 'kit') : st.name;
        let v = nachName.get(name);
        if (!v) {
          v = { strom: st.strom, name, art: st.art, kandidat: st.kandidat === true, takte: st.takte.map(() => ({ schritte: [], abseits: [], tief: new Map() })), ton: null, tief: false, nur_tief: true, rolle: 'normal' };
          nachName.set(name, v);
          stimmen.push(v);
        }
        const bar = v.takte[k];
        const s = e.pos * 4;
        const idx = Math.round(s);
        const auf = Math.abs(s - idx) < 1e-3 && idx >= 0 && idx < n;
        const ton = st.slots ? null : e.ton;
        const dieser = st.slots ? { tief: st.kick === true || TIEF_GERAET.test(st.name), kick: st.kick === true } : tiefDiese(e.s, ton, st.art, st.kick === true);
        // a chord is one hit: the notes struck together are one entry, on the grid and off it (wave 31 S1)
        if (auf) { if (!bar.schritte.includes(idx + 1)) bar.schritte.push(idx + 1); } else { const stelle = `${Math.floor(s) + 1}+${bruch(s - Math.floor(s))}`; if (!bar.abseits.includes(stelle)) bar.abseits.push(stelle); }
        if (dieser.tief && !e.leise) {   // a barely audible hit is in the raster and in no low finding
          v.tief = true;
          if (dieser.kick) v.rolle = 'kick'; else if (v.rolle === 'normal') v.rolle = 'tief';
          if (auf) { const alt = bar.tief.get(idx + 1); bar.tief.set(idx + 1, ton === null ? alt ?? null : alt === undefined || alt === null ? ton : Math.min(alt, ton)); }
        } else v.nur_tief = false;
        if (ton !== null) v.ton = v.ton === null ? ton : Math.min(v.ton, ton);
      }
    });
    for (const v of nachName.values()) for (const b of v.takte) b.schritte.sort((a, c) => a - c);
    // the hits of the stream per bar are the hits the map shows: the places of every voice, not the notes of the evaluation (a chord of four notes is one hit)
    const einsaetze = st.takte.map((_, k) => [...nachName.values()].reduce((a, v) => a + v.takte[k].schritte.length + v.takte[k].abseits.length, 0));
    stroeme.push({ strom: st.strom, kandidat: st.kandidat === true, ...(st.fader_db !== undefined ? { fader_db: st.fader_db } : {}), ...(st.auto_aus ? { auto_aus: true } : {}),
      ...(st.ohne_klang ? { ohne_klang: true } : {}), ...(st.ruht ? { ruht: true } : {}), ...(st.geschrieben !== undefined ? { geschrieben: st.geschrieben } : {}), ...(st.von !== undefined ? { von: st.von } : {}),
      art: st.art, name: st.name, einsaetze });
  }
  return { takt: o.takt, takte: o.takte, schritte: n, proTakt: o.proTakt, stimmen, stroeme, ...(o.jam ? { jam: true as const } : {}) };
}

const gleich = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
const gesamtEinsaetze = (v: Stimme, k: number): number => v.takte[k].schritte.length + v.takte[k].abseits.length;

/** The picture of the whole groove: a ruler and one line per voice (stream, name, raster, lowest note). */
export function bild(karte: Karte): string {
  const zeilen = [`step      ${lineal(karte.schritte)}  (bar ${karte.takt}${karte.takte > 1 ? ` to ${karte.takt + karte.takte - 1}, first bar shown` : ''})`];
  for (const v of karte.stimmen) {
    const tonText = v.ton !== null ? `  ${tonName(v.ton)} ${hzVon(v.ton)} Hz` : '';
    zeilen.push(`${`s${v.strom} ${v.name}`.padEnd(9)} ${rasterVon(v.takte[0].schritte, karte.schritte)}${v.kandidat ? '  (candidate)' : ''}${tonText}${v.tief && v.ton === null ? '  low' : ''}`);
  }
  return zeilen.join('\n');
}

/** The answer of /schritte without the findings (schritte_befunde.ts adds them). */
export function karteAntwort(karte: Karte): Json {
  const stroemeAus: Json[] = [];
  const nachStrom = new Map<number, Stimme[]>();
  for (const v of karte.stimmen) (nachStrom.get(v.strom) ?? nachStrom.set(v.strom, []).get(v.strom)!).push(v);
  for (const si of karte.stroeme) {
    const vs = nachStrom.get(si.strom) ?? [];
    stroemeAus.push({ strom: si.strom, ...(karte.jam ? { spur: si.name } : {}), ...(si.kandidat ? { kandidat: true } : {}), ...(si.ohne_klang ? { ohne_klang: true } : {}),
      ...(si.ruht ? { ruht: true } : {}),
      ...(si.fader_db !== undefined && si.fader_db <= LEISE_DB ? { fader_db: si.fader_db } : {}), ...(si.auto_aus ? { auto_aus: true } : {}),
      stimmen: vs.map((v): Json => {
        const erste = v.takte[0];
        const j: Json = { name: v.name, schritte: erste.schritte, raster: rasterVon(erste.schritte, karte.schritte), tief: v.tief };
        if (v.ton !== null) { j.ton = tonName(v.ton); j.hz = hzVon(v.ton); }
        if (v.tief && !v.nur_tief) j.tiefe_schritte = [...erste.tief.keys()].sort((a, b) => a - b);
        if (erste.abseits.length > 0) j.abseits = erste.abseits;
        if (karte.takte > 1 && !v.takte.every((b) => gleich(b.schritte, erste.schritte) && gleich(b.abseits as unknown as number[], erste.abseits as unknown as number[]))) {
          j.je_takt = v.takte.map((b, k) => ({ takt: karte.takt + k, schritte: b.schritte }));
          const alle = new Set(v.takte.flatMap((b) => b.schritte));
          j.wechselt = [...alle].filter((s) => !v.takte.every((b) => b.schritte.includes(s))).sort((a, b) => a - b);
        }
        return j;
      }),
      einsaetze: Math.max(0, ...si.einsaetze) });
  }
  // the whole groove: the densest bar of the map decides the counts, the steps are the highest count of any bar
  const jeSchritt = Array.from({ length: karte.schritte }, () => 0);
  let dichteste = 0, belegt = 0;
  for (let k = 0; k < karte.takte; k++) {
    const zaehl = Array.from({ length: karte.schritte }, () => 0);
    let gesamt = 0;
    for (const v of karte.stimmen) { for (const s of v.takte[k].schritte) zaehl[s - 1]++; gesamt += gesamtEinsaetze(v, k); }
    dichteste = Math.max(dichteste, gesamt);
    belegt = Math.max(belegt, zaehl.filter((c) => c > 0).length);
    zaehl.forEach((c, i) => { jeSchritt[i] = Math.max(jeSchritt[i], c); });
  }
  return { takt: karte.takt, takte: karte.takte, raster: karte.schritte, stroeme: stroemeAus,
    gesamt: { einsaetze_je_takt: dichteste, belegte_16tel: belegt, je_schritt: jeSchritt }, text: bild(karte) };
}
