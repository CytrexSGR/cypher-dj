// Set to project, the loop player (plan L-P7): what the journal of a set says the player played becomes one audio track per player track that sounded,
// inside the group `Loop player`. Pure like set_project.ts: the audio of a cell comes from the caller (`audio`), which copies, doubles or bakes it.
//
// A stretch = from a launch to the next launch, stop or restart. The launcher plays the loop at the phase (beat - ab_beat + versatz_beats) mod beats of the
// cell, stretched to the cell length in core beats; the clip does the same with a warp over the cell's beats. A clip cannot start in the middle of its loop
// and wrap, so a phase other than 0 reads a copy of the audio that holds the loop twice (markers over 2 x beats, versatz_beats = phase). A switch and a
// stop cross-fade over 96 samples in the core; the outgoing clip runs that long past the landing beat and fades out, the incoming one fades in.
import type { AudioClip, Gruppe, Projekt, Return, Spur } from './model.ts';
import { neueId } from './model_ids.ts';
import { laneWert, type Punkt } from './lane.ts';
import { MAX_LANE_PUNKTE, WARP_QUELLEN, type Lane, type Warp } from './model_types.ts';
import { pultContainerPfad } from '../../contract/pult.ts';
import type { PlayerKopf, PlayerSpurKopf, ZellInhalt } from '../areas/mitschnitt/set_buch.ts';
import type { Journal, SpurAntwort } from './set_project.ts';

export interface AudioVariante { doppelt: boolean; backen: boolean }
export type AudioAntwort = { sha256: string; pfad_hinweis: string; frames: number } | { fehlt: string };
export type SetAudio = (inhalt: ZellInhalt, v: AudioVariante) => AudioAntwort;

export const SPIELER_GRUPPE = 'Loop player';
const NAHT = 96, RATE = 48000, AUS_DB = -200, EPS = 1e-6;
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const runde = (x: number): number => Math.round(x * 1e9) / 1e9;
const klemme = (x: number, von: number, bis: number): number => Math.min(bis, Math.max(von, x));
const rest = (x: number, m: number): number => { const r = ((x % m) + m) % m; return m - r < 1e-9 ? 0 : r; };

export const spielerKopf = (j: Journal): PlayerKopf | null => {
  const p = j.kopf.player as PlayerKopf | undefined;
  return p && Array.isArray(p.tracks) ? p : null;
};

const containerPfad = (live: Projekt, k: PlayerKopf): string | null => {
  const i = (live.plaetze ?? []).findIndex((x) => (x as { gruppe?: string }).gruppe === k.gruppe_id);
  return i < 0 ? null : pultContainerPfad[i];
};

/** The control rows the player part turns into strip values and lanes (the others stay in the "not converted yet" list). */
export function spielerRegler(j: Journal, live: Projekt): (pfad: string) => boolean {
  const k = spielerKopf(j);
  if (!k) return () => false;
  const nrn = new Set(k.tracks.map((t) => String(t.nr)));
  const c = containerPfad(live, k);
  return (pfad) => {
    const m = /^spur\/(\d+)\/(fader|pan|mute|send\/\d+)$/.exec(pfad);
    return (m !== null && nrn.has(m[1])) || (c !== null && (pfad === `${c}/fader` || pfad === `${c}/mute`));
  };
}

/** Kern beats at which several player tracks launched or stopped together (a scene of the player). */
export function spielerSzenen(j: Journal): number[] {
  if (!spielerKopf(j)) return [];
  const je = new Map<number, Set<string>>();
  for (const z of j.zeilen) {
    if (z.art !== 'zelle' || !zahl(z.beat) || typeof z.spur_id !== 'string') continue;
    const b = Math.round(z.beat * 1e6) / 1e6;
    je.set(b, (je.get(b) ?? new Set()).add(z.spur_id));
  }
  return [...je].filter(([, s]) => s.size > 1).map(([b]) => b);
}

// hart: ended by a kern restart, without the fade
interface Strecke { a: number; b: number; versatz: number; inhalt: ZellInhalt | null; hart?: true }

/** The stretches one track played, in order; b = Infinity while nothing ended it. */
function strecken(j: Journal, t: PlayerSpurKopf): Strecke[] {
  const aus: Strecke[] = [];
  let jetzt: Strecke | null = t.spielt ? { a: t.spielt.ab_beat, b: Infinity, versatz: t.spielt.versatz_beats, inhalt: t.spielt.inhalt } : null;
  const beende = (beat: number, hart = false): void => {
    if (jetzt && beat > jetzt.a + EPS) aus.push({ ...jetzt, b: beat, ...(hart ? { hart: true as const } : {}) });   // replaced before it sounded: nothing of it
    jetzt = null;
  };
  for (const z of j.zeilen) {
    if (!zahl(z.beat)) continue;
    if (z.art === 'neustart') { beende(z.beat, true); continue; }
    if (z.art !== 'zelle' || z.spur_id !== t.spur_id) continue;
    beende(z.beat);
    if (zahl(z.zelle)) {
      const versatz = zahl(z.versatz_beats) ? z.versatz_beats : 0;
      jetzt = { a: z.beat, b: Infinity, versatz, inhalt: (z.inhalt as ZellInhalt | undefined) ?? null };
    }
  }
  if (jetzt) aus.push(jetzt);
  return aus;
}

// The gain envelope of a cell as the clip plays it: the clip starts at cell beat `ab`; a loop wraps at `beats`
function huellePunkte(punkte: Punkt[], ab: number, beats: number, loop: boolean): Punkt[] {
  if (ab < 1e-9) return punkte.map((q) => ({ ...q }));
  const bei = (x: number): number => laneWert(punkte, x, 'gain');
  const aus: Punkt[] = [{ beat: 0, wert: bei(ab) }, ...punkte.filter((q) => q.beat > ab + 1e-9).map((q) => ({ ...q, beat: runde(q.beat - ab) }))];
  if (!loop) return aus;
  const wende = runde(beats - ab);
  const letzter = aus[aus.length - 1];
  if (letzter.beat < wende) aus.push({ beat: wende, wert: bei(beats - 1e-9) });
  const erster: Punkt = { beat: wende, wert: bei(0), form: 'sprung' };
  if (aus.filter((q) => q.beat === wende).length < 2) aus.push(erster); else aus[aus.length - 1] = erster;
  for (const q of punkte) if (q.beat > 1e-9 && q.beat < ab - 1e-9) aus.push({ ...q, beat: runde(q.beat + wende) });
  aus.push({ beat: runde(beats - 1e-6), wert: bei(ab) });
  return aus;
}

export interface SpielerEingabe {
  journal: Journal; live: Projekt; projekt: Projekt; audio?: SetAudio;
  B0: number; takte: number; taktBeats: number; bpm: number;
  wert(pfad: string | null, beat: number, vorgabe: number): number;
}

/** Adds the player's group, tracks, returns and lanes to the built project. */
export function spielerTeil(e: SpielerEingabe): { projekt: Projekt; spuren: SpurAntwort[]; hinweise: string[] } {
  const { journal: j, live, B0, takte, taktBeats, bpm } = e;
  const k = spielerKopf(j);
  const p = e.projekt;
  if (!k) return { projekt: p, spuren: [], hinweise: [] };
  const hinweise = new Set<string>();
  const verlust = (t: string): void => { hinweise.add(`loop player: ${t}`); };
  const ende = B0 + takte * taktBeats;
  const naht = NAHT / RATE * bpm / 60;
  const fehlend = new Set<string>();

  const clipsVon = (t: PlayerSpurKopf): Omit<AudioClip, 'id'>[] => {
    const aus: Omit<AudioClip, 'id'>[] = [];
    let vorEnde = -Infinity;   // where the clip before went silent because this one took over
    for (const s of strecken(j, t)) {
      const z = s.inhalt;
      const von = Math.max(s.a, B0);
      if (Math.min(s.b, ende) - von < EPS) continue;
      if (!z) { verlust('the journal does not name the content of a cell that played; its clip is missing'); continue; }
      const loop = z.art === 'loop';
      if (loop && !(zahl(z.beats) && z.beats > 0)) { verlust(`a loop without a length (${z.name}) has no clip`); continue; }
      const phase = loop ? rest(s.versatz + (von - s.a), z.beats!) : 0;
      const backen = !!(z.scheiben || z.rueckwaerts || z.blende);
      const au = e.audio ? e.audio(z, { doppelt: phase > 1e-9, backen }) : { fehlt: 'no audio source' };
      if ('fehlt' in au) { fehlend.add(z.sha256); continue; }
      const natur = loop ? Infinity : s.a + au.frames / RATE * bpm / 60;
      const bis = Math.min(s.b, natur, ende);
      if (bis - von < EPS) continue;
      const ueber = !s.hart && s.b < Math.min(natur, ende) - EPS ? Math.min(naht, ende - s.b) : 0;   // ended by a switch or a stop: the core's fade out
      const laenge = runde(bis - von + ueber);
      const ein = Math.abs(vorEnde - s.a) < EPS && s.a >= B0 - EPS ? Math.min(naht, laenge - ueber) : 0;
      vorEnde = ueber > 0 ? s.b : -Infinity;
      const clip: Omit<AudioClip, 'id'> = {
        art: 'audio', name: z.name.slice(0, 80) || 'loop', start_beat: runde(von - B0), laenge_beats: laenge,
        quelle: { sha256: au.sha256, pfad_hinweis: au.pfad_hinweis }, dekodiert: 'nein', offset_s: loop ? 0 : runde((von - s.a) * 60 / bpm), gain_db: z.gain_db,
        fade_ein_beats: ein, fade_aus_beats: Math.min(ueber, laenge - ein),
      };
      if (loop) {
        const beats = z.beats!, mal = phase > 1e-9 ? 2 : 1;
        const keylock = z.keylock !== false;
        if (laenge > beats + 1e-9) clip.loop_beats = beats;
        clip.warp = { an: true, modus: keylock ? 'complex' : 'repitch', marker: [[0, 0], [au.frames / RATE, beats * mal]], versatz_beats: runde(phase),
          quelle: WARP_QUELLEN[WARP_QUELLEN.length - 1], transpose_st: keylock ? z.transponieren ?? 0 : 0, detune_ct: 0 } as Warp;
        if (keylock) verlust('key lock loops are stretched by the warp engine of the arrangement (COMPLEX), not sample-identical to the player');
        if (z.transponieren !== undefined && (!keylock || z.transponieren < -12)) verlust('a transpose below -12 semitones or without key lock is not carried');
        if (clip.warp.transpose_st < -12) clip.warp.transpose_st = -12;
      }
      if (backen) verlust('slices, slice order, reverse and fades of a cell are rendered into the copied audio; the clip does not edit them any more');
      for (const h of z.huellen ?? []) {
        if (h.ziel !== 'gain') { verlust('filter and send envelopes of a cell are not carried (an audio clip holds a gain envelope only)'); continue; }
        const beatsZelle = z.beats ?? au.frames / RATE * (z.bpm ?? bpm) / 60;
        const mass = loop ? 1 : au.frames / RATE * bpm / 60 / beatsZelle;   // a one-shot runs at its own rate: its envelope follows the audio
        const roh = h.punkte.map((q) => ({ ...q, beat: runde(q.beat * mass), wert: klemme(q.wert, AUS_DB, 0) }));
        const ab = loop ? phase : von - s.a;
        clip.huellkurven = [{ ziel: 'gain', punkte: huellePunkte(roh, ab, beatsZelle, loop) }];
      }
      aus.push(clip);
    }
    return aus;
  };

  const spuren: SpurAntwort[] = [];
  const mitClips = k.tracks.map((t) => ({ t, clips: clipsVon(t) })).filter((x) => x.clips.length > 0);
  if (fehlend.size > 0) verlust(`the audio of ${fehlend.size} cell(s) was not found in the live container; their clips are missing`);
  if (j.zeilen.some((z) => z.art === 'zelle' && z.geschaetzt === true)) verlust('a stop was not announced by the core; its beat is estimated');
  if (j.zeilen.some((z) => z.art === 'zelle' && z.verwaist === true) || k.tracks.some((t) => t.spielt?.verwaist === true)) {
    verlust('a cell had been replaced under a playing voice when the journal first saw it; the new audio is used');
  }
  if (mitClips.length === 0) return { projekt: p, spuren, hinweise: [...hinweise] };

  // the group: the player group of the set, its fader = the channel fader of the player's place
  const vorlage = (live.gruppen ?? []).find((g) => g.id === k.gruppe_id);
  const c = containerPfad(live, k);
  const belegt = new Set((p.gruppen ?? []).map((g) => g.nr));
  let grpNr = vorlage?.nr ?? 1;
  while (belegt.has(grpNr)) grpNr++;
  const grpId = vorlage && !(p.gruppen ?? []).some((g) => g.id === vorlage.id) ? vorlage.id : neueId(p, 'gruppe');
  const gruppe: Gruppe = { id: grpId, nr: grpNr, name: SPIELER_GRUPPE, farbe: vorlage?.farbe ?? '#888888',
    fader_db: 0, pan: vorlage?.pan ?? 0, mute: false, solo: false,
    gefaltet: false };
  p.gruppen = [...(p.gruppen ?? []), gruppe];

  const bahn = (punkte: { pfad: string; vorgabe: number }[], wertVon: (w: number[]) => number): { start: number; punkte: Punkt[] } => {
    const jetzt = punkte.map((x) => e.wert(x.pfad, B0, x.vorgabe));
    const start = wertVon(jetzt);
    const aus: Punkt[] = [{ beat: 0, wert: start }];
    for (const z of j.zeilen) {
      if (z.art !== 'regler' || !zahl(z.wert) || !zahl(z.beat) || z.halter === 'huelle' || z.beat <= B0 + EPS || z.beat >= ende - EPS) continue;
      const i = punkte.findIndex((x) => x.pfad === z.pfad);
      if (i < 0) continue;
      jetzt[i] = z.wert;
      const w = wertVon(jetzt), beat = runde(z.beat - B0), letzter = aus[aus.length - 1];
      if (beat === letzter.beat) letzter.wert = w;
      else if (w !== letzter.wert) aus.push({ beat, wert: w, form: 'sprung' });
    }
    if (aus.length > MAX_LANE_PUNKTE) {
      const jede = Math.ceil(aus.length / (MAX_LANE_PUNKTE - 1));
      verlust(`a ride was thinned to every ${jede}. point`);
      return { start, punkte: aus.filter((_, i) => i % jede === 0 || i === aus.length - 1) };
    }
    return { start, punkte: aus };
  };
  const lege = (strang: { automation?: Lane[] }, ziel: Lane['ziel'], b: { start: number; punkte: Punkt[] }): void => {
    if (b.punkte.every((q) => q.wert === b.start)) return;
    strang.automation = [...(strang.automation ?? []), { id: neueId(p, 'lane'), ziel, punkte: b.punkte }];
  };
  if (c !== null) {
    const fader = (w: number[]): number => (w[1] >= 0.5 ? AUS_DB : klemme((vorlage?.fader_db ?? 0) + w[0], AUS_DB, 6));
    const b = bahn([{ pfad: `${c}/fader`, vorgabe: 0 }, { pfad: `${c}/mute`, vorgabe: 0 }], fader);
    gruppe.fader_db = b.start;
    lege(gruppe, 'fader', b);
    const gesetzt = Object.entries((j.kopf.regler ?? {}) as Record<string, number>)
      .some(([pfad, w]) => pfad.startsWith(`${c}/`) && /\/(filter|trim|eq\/|kill\/)/.test(pfad) && w !== 0);
    if (gesetzt) verlust('the channel strip of the player place (trim, EQ, filter) is not carried');
  }

  const rueckwege = new Map<string, Return>();
  const rueckweg = (id: string): Return | null => {
    if (rueckwege.has(id)) return rueckwege.get(id)!;
    const r = (live.returns ?? []).find((x) => x.id === id);
    if (!r) return null;
    const { loopdeck: _l, gruppe: _g, strudel: _s, ...ohne } = structuredClone(r);
    const neu = ohne as Return;
    const nrn = new Set((p.returns ?? []).map((x) => x.nr));
    while (nrn.has(neu.nr)) neu.nr++;
    p.returns = [...(p.returns ?? []), neu].sort((a, b) => a.nr - b.nr);
    rueckwege.set(id, neu);
    return neu;
  };

  for (const { t, clips } of mitClips) {
    const alt = live.spuren.find((s) => s.id === t.spur_id);
    const s: Spur & Record<string, unknown> = alt ? structuredClone(alt) as Spur & Record<string, unknown>
      : { id: t.spur_id, nr: t.nr, name: t.name, farbe: '#888888', art: 'audio', fader_db: 0, pan: 0, mute: false, solo: false, clips: [] };
    for (const f of ['zellen', 'filter', 'eq', 'kill', 'fx', 'automation', 'takes', 'sends', 'mzellen'] as const) delete s[f];
    if (p.spuren.some((x) => x.id === s.id)) s.id = neueId(p, 'spur');
    const nrn = new Set(p.spuren.map((x) => x.nr));
    while (nrn.has(s.nr)) s.nr++;
    s.name = t.name; s.solo = false; s.clips = []; s.ausgang = { art: 'gruppe', id: gruppe.id };
    p.spuren.push(s);
    const fader = bahn([{ pfad: `spur/${t.nr}/fader`, vorgabe: t.fader_db }], (w) => klemme(w[0], AUS_DB, 6));
    const pan = bahn([{ pfad: `spur/${t.nr}/pan`, vorgabe: t.pan }], (w) => klemme(w[0], -1, 1));
    const mute = bahn([{ pfad: `spur/${t.nr}/mute`, vorgabe: t.mute ? 1 : 0 }], (w) => (w[0] >= 0.5 ? 1 : 0));
    s.fader_db = fader.start; s.pan = pan.start; s.mute = mute.start === 1;
    lege(s, 'fader', fader); lege(s, 'pan', pan); lege(s, 'mute', mute);
    // the sends into the player's returns: those of the start and those first used during the set
    for (const r of (live.returns ?? []).filter((x) => x.loopdeck !== undefined)) {
      const b = bahn([{ pfad: `spur/${t.nr}/send/${r.nr}`, vorgabe: t.sends.find((x) => x.id === r.id)?.db ?? AUS_DB }], (w) => klemme(w[0], AUS_DB, 6));
      if (b.punkte.every((q) => q.wert <= AUS_DB)) continue;
      const ziel = rueckweg(r.id)!;
      s.sends = [...(s.sends ?? []), { id: ziel.id, db: Math.max(b.start, AUS_DB + 1) }];
      lege(s, `send.${ziel.id}`, b);
    }
    if (t.filter !== 0 || Object.values(t.eq).some((x) => x !== 0) || Object.values(t.kill).some(Boolean) || Object.values(t.fx).some(Boolean)) {
      verlust('the filter, EQ, kill and FX switches of a track are not carried (an arrangement track has none)');
    }
    if (s.inserts?.length) verlust('the effect stage of a track is carried as it stood at the end of the recording');
    for (const clip of clips) s.clips.push({ id: neueId(p, 'clip'), ...clip });
    spuren.push({ spur_id: s.id, name: s.name, quelle: `player/${t.track}`, clips: clips.length });
  }
  return { projekt: p, spuren, hinweise: [...hinweise] };
}
