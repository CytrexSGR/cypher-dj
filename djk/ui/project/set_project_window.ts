// Set to project, the window (slice 1): eight minutes of a set instead of the whole evening. Pure like set_project.ts. Where the window lies (seconds into
// the recording or a mark), the tempo in it (from the clock lines `uhr`), the runs of the groove machines from their `maschine_lauf` lines, the fader of a
// place as a lane of its group, the knob rides of the machines as lanes of their tracks, and the track LIVE (the recording of the same window, muted).
import type { Gruppe, Projekt, Spur } from './model.ts';
import { neueId } from './model_ids.ts';
import { MAX_LANE_PUNKTE, FADER_MAX, FADER_MIN, GAIN_MAX, GAIN_MIN, type Lane } from './model_types.ts';
import type { Punkt } from './lane.ts';
import { SetFehler, type EndeDatei, type Zeile } from './set_project.ts';

export const FENSTER_S = 480;            // eight minutes
export const EXPORT_FENSTER_TAKTE_MAX = 512;
/** The master limiter delays what is recorded by this many samples (dsp/meters MasterLimiter::vorhalt_samples: 64 + 8 + 12). The project master delays
 *  the LIVE clip once more, so the clip is read this much later in the recording. */
export const LIMITER_VORHALT = 84;
const TEMPO_TOLERANZ = 0.05, EPS = 1e-6, RATE = 48000;
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const runde = (x: number): number => Math.round(x * 1e6) / 1e6;

export interface Wunsch { von_s?: number; takte?: number; marke?: number }
export interface Fenster {
  B0: number; takte: number; bpm: number; versatz_s: number;
  /** The first frame of the LIVE clip in the recording (limiter delay included) and its length. */
  frame_von: number; frames: number;
}
type Band = { beat: number; bpm: number; sample: number };
const bandVon = (u: unknown): Band | null => {
  const x = u as Record<string, unknown> | null | undefined;
  return x && zahl(x.beat) && zahl(x.bpm) && x.bpm > 0 && zahl(x.sample) ? { beat: x.beat, bpm: x.bpm, sample: x.sample } : null;
};

/** The window of a recording. `zeilen`: at least the `uhr`, `neustart` and `marke` lines of the journal in file order. */
export function fensterAus(kopf: Zeile, zeilen: Zeile[], ende: Zeile | null, endeDatei: EndeDatei | null, taktBeats: number, wunsch: Wunsch): Fenster {
  const erstes = bandVon(kopf.uhr)!;
  const s0 = endeDatei?.s0 ?? erstes.sample, rate = endeDatei?.rate ?? RATE;
  // the ties between beats and samples; after a restart of the core both start again, so they end at the first one
  const baender = [erstes];
  let neustart = false, uhrZeilen = 0;
  for (const z of zeilen) {
    if (z.art === 'neustart') { neustart = true; break; }
    if (z.art === 'uhr') { const b = bandVon(z); if (b) { baender.push(b); uhrZeilen++; } }
  }
  const schluss = neustart ? null : bandVon(ende?.uhr);
  if (schluss) {
    if (uhrZeilen === 0 && Math.abs(schluss.bpm - erstes.bpm) >= TEMPO_TOLERANZ) {
      throw new SetFehler('fenster_tempo', 'the tempo changed during this recording and its journal does not say where');
    }
    baender.push(schluss);
  }
  const beatBei = (sample: number): number => {
    let b = erstes;
    for (const x of baender) if (x.sample <= sample) b = x;
    return b.beat + (sample - b.sample) / rate * b.bpm / 60;
  };
  const bandBeiBeat = (beat: number): Band => {
    let b = erstes;
    for (const x of baender) if (x.beat <= beat + EPS) b = x;
    return b;
  };
  const sampleBei = (beat: number): number => {
    const b = bandBeiBeat(beat);
    return b.sample + (beat - b.beat) * 60 / b.bpm * rate;
  };
  const letzter = baender[baender.length - 1];
  const sampleEnde = endeDatei ? s0 + endeDatei.frames : letzter.sample;
  const beatEnde = beatBei(sampleEnde);
  const ersterTakt = Math.ceil(beatBei(s0) / taktBeats - EPS) * taktBeats;
  const takteFuer = (bpm: number): number => wunsch.takte ?? Math.round(FENSTER_S * bpm / 60 / taktBeats / 16) * 16;

  let B0: number, takte: number;
  if (wunsch.marke !== undefined) {
    const marken = zeilen.filter((z) => z.art === 'marke' && zahl(z.beat));
    const m = marken[wunsch.marke > 0 ? wunsch.marke - 1 : marken.length + wunsch.marke];
    if (!m) throw new SetFehler('keine_marke', `the recording has ${marken.length} mark(s)`);
    takte = takteFuer(bandBeiBeat(m.beat).bpm);
    const block = 16 * taktBeats;
    B0 = Math.round((m.beat - takte * taktBeats / 2) / block) * block;
    // shifted back into the recording
    B0 = Math.min(B0, Math.floor((beatEnde - takte * taktBeats) / taktBeats + EPS) * taktBeats);
  } else {
    const vonS = wunsch.von_s ?? 0;
    if (s0 + vonS * rate >= sampleEnde) throw new SetFehler('argument_ungueltig', `von_s: the recording is ${Math.floor((sampleEnde - s0) / rate)} s long`);
    B0 = Math.floor(beatBei(s0 + vonS * rate) / taktBeats + 1e-3) * taktBeats;
    takte = takteFuer(bandBeiBeat(Math.max(B0, ersterTakt)).bpm);
  }
  B0 = Math.max(B0, ersterTakt);
  takte = Math.min(takte, Math.floor((beatEnde - B0) / taktBeats + EPS));
  if (takte < 1) throw new SetFehler('set_zu_kurz', 'the window holds no complete bar');
  const bis = B0 + takte * taktBeats;
  if (neustart && bis > letzter.beat + EPS) throw new SetFehler('fenster_neustart', 'the core restarted in or before this window');
  const bpm = bandBeiBeat(B0).bpm;
  if (baender.some((x) => x.beat > B0 + EPS && x.beat < bis - EPS && Math.abs(x.bpm - bpm) >= TEMPO_TOLERANZ)) {
    throw new SetFehler('fenster_tempo', `the tempo changes inside the window (it starts at ${bpm} BPM)`);
  }
  const frame = Math.round(sampleBei(B0) - s0);
  return { B0, takte, bpm, versatz_s: runde(frame / rate), frame_von: frame + LIMITER_VORHALT, frames: Math.round(takte * taktBeats * 60 / bpm * rate) };
}

/** The runs of the groove machines as the journal tells them (head and `maschine_lauf` lines; a line carries only new `life` and `rows`), keyed by place;
 *  null when the journal has neither (an older one). */
export function laeufeAus(kopf: Zeile, zeilen: Zeile[]): Record<string, Record<string, unknown>[]> | null {
  const aus: Record<string, Record<string, any>[]> = {};
  const nimm = (platz: unknown, lauf: Record<string, any> | null | undefined): void => {
    if (!zahl(platz) || !lauf || !zahl(lauf.start_beat) || !Array.isArray(lauf.eintraege)) return;
    const liste = (aus[String(platz)] ??= []);
    let da = liste.find((l) => Math.abs(l.start_beat - lauf.start_beat) < EPS);
    if (!da) {
      const vor = liste[liste.length - 1];
      if (vor && vor.stopp_beat === undefined) vor.stopp_beat = lauf.start_beat;
      liste.push(da = { start_beat: lauf.start_beat });
    }
    const dazu = (k: 'life' | 'rows'): void => {
      if (!Array.isArray(lauf[k])) return;
      const gesehen = new Set((da![k] ?? []).map((x: unknown) => JSON.stringify(x)));
      da![k] = [...(da![k] ?? []), ...lauf[k].filter((x: unknown) => !gesehen.has(JSON.stringify(x)))];
    };
    const { life: _l, rows: _r, ...rest } = lauf;
    Object.assign(da, rest);
    dazu('life'); dazu('rows');
  };
  for (const m of (kopf.maschinen ?? []) as Zeile[]) nimm(m?.platz, m?.lauf);
  for (const z of zeilen) if (z.art === 'maschine_lauf') nimm(z.platz, z.lauf);
  return Object.keys(aus).length > 0 ? aus : null;
}

// Every point is a step: a control is a sampled value that holds until the next one
const stufen = (liste: { beat: number; wert: number }[]): Punkt[] => {
  const aus: Punkt[] = [];
  for (const q of liste) {
    const l = aus[aus.length - 1];
    if (l && q.beat === l.beat) l.wert = q.wert;
    else if (!l || q.wert !== l.wert) aus.push({ beat: q.beat, wert: q.wert, form: 'sprung' });
  }
  if (aus.length <= MAX_LANE_PUNKTE) return aus;
  const jede = Math.ceil(aus.length / (MAX_LANE_PUNKTE - 1));
  return aus.filter((_, i) => i % jede === 0 || i === aus.length - 1);
};

/** The fader of a place (regler row `pfad`) on the group that stands for it: the value at the start of the project, the ride as a lane. */
export function gruppenFader(p: Projekt, gruppe: Gruppe & { automation?: Lane[] }, zeilen: Zeile[], pfad: string, start: number, B0: number,
  endBeat: number): void {
  const klemme = (x: number): number => Math.min(FADER_MAX, Math.max(FADER_MIN, x));
  gruppe.fader_db = klemme(start);
  const zuege = zeilen.filter((z) => z.art === 'regler' && z.pfad === pfad && z.halter !== 'huelle' && zahl(z.wert) && zahl(z.beat)
    && z.beat > B0 + EPS && z.beat < endBeat - EPS);
  const punkte = stufen([{ beat: 0, wert: gruppe.fader_db }, ...zuege.map((z) => ({ beat: runde(z.beat - B0), wert: klemme(z.wert) }))]);
  if (punkte.length > 1) gruppe.automation = [...(gruppe.automation ?? []), { id: neueId(p, 'lane'), ziel: 'fader', punkte }];
}

const RB_LANEN = ['cutoff', 'resonanz', 'env_mod', 'lautstaerke'];
const lanenZiel = (s: Spur, param: string): string | null => {
  const g = s.geraet as { art?: string; name?: string } | undefined;
  if (g?.art !== 'intern') return null;
  if (g.name === 'rb338') return RB_LANEN.includes(param) ? `geraet.${param}` : null;
  return g.name === 'bk' && /^k([1-9]|[1-5]\d|6[0-4])$/.test(param) ? `geraet.${param}` : null;
};

/** The knobs of one machine: `spuren` maps the live track id to the track of the new project. The journal is the truth about a knob (page, controller,
 *  kit launch, held value and project write all write a line), so a knob it names gets a lane that holds its value over the whole window; the constant
 *  kit envelopes of that knob in the clips would add onto it and are taken off. */
export function knopfBahnen(p: Projekt, spuren: { live: string; neu: string }[], kopf: Zeile, werte: Zeile[], platz: number, B0: number,
  endBeat: number): { ohne: string[]; sperren: string[] } {
  const ohne: string[] = [], sperren: string[] = [];
  const m = ((kopf.maschinen ?? []) as Zeile[]).find((x) => x?.platz === platz);
  for (const { live, neu } of spuren) {
    const spur = p.spuren.find((x) => x.id === neu) as (Spur & { automation?: Lane[] }) | undefined;
    if (!spur) continue;
    const bekannt = new Map<string, { vorher?: number; zuege: { beat: number; wert: number }[] }>();
    const eintrag = (k: string) => bekannt.get(k) ?? bekannt.set(k, { zuege: [] }).get(k)!;
    for (const z of werte) {
      if (z.platz !== platz || z.spur !== live || z.bereich !== undefined || !zahl(z.beat)) continue;
      for (const [k, w] of Object.entries((z.werte ?? {}) as Record<string, unknown>)) {
        if (!zahl(w)) continue;
        const e = eintrag(k);
        if (z.beat <= B0 + EPS) e.vorher = w;
        else if (z.beat < endBeat - EPS) e.zuege.push({ beat: runde(z.beat - B0), wert: w });
      }
    }
    const amStart = ((m?.spuren ?? []) as Zeile[]).find((x) => x?.spur === live)?.werte as Record<string, unknown> | undefined;
    for (const [param, e] of bekannt) {
      const start = e.vorher ?? (zahl(amStart?.[param]) ? amStart![param] as number : e.zuege[0]?.wert);
      if (start === undefined) continue;   // only moved after the window and not known at the start of the recording
      const ziel = lanenZiel(spur, param);
      if (ziel === null) { if (e.zuege.length > 0) ohne.push(`${spur.name} ${param}`); continue; }
      const klemme = (x: number): number => Math.min(1, Math.max(0, x));
      const punkte = stufen([{ beat: 0, wert: klemme(start) }, ...e.zuege.map((q) => ({ beat: q.beat, wert: klemme(q.wert) }))]);
      for (const c of spur.clips as { huellkurven?: { ziel: string; punkte: unknown[] }[] }[]) {
        if (!c.huellkurven) continue;
        if (c.huellkurven.some((h) => h.ziel === ziel && h.punkte.length > 1)) sperren.push(`${spur.name} ${param}`);
        c.huellkurven = c.huellkurven.filter((h) => h.ziel !== ziel || h.punkte.length > 1);
        if (c.huellkurven.length === 0) delete c.huellkurven;
      }
      spur.automation = [...(spur.automation ?? []).filter((l) => l.ziel !== ziel), { id: neueId(p, 'lane'), ziel: ziel as Lane['ziel'], punkte }];
    }
  }
  return { ohne, sperren: [...new Set(sperren)] };
}

export const LIVE_NAME = 'LIVE';
/** The comparison track: the recording of the window, outside all groups, muted. Solo takes its mute off and releasing solo puts it back
 *  (project/commands_track.ts): in the core mute wins over solo. */
export const istLiveSpur = (s: { art: string; name: string; ausgang?: unknown }): boolean => s.art === 'audio' && s.name === LIVE_NAME && !s.ausgang;

export function liveSpur(p: Projekt, ton: { sha256: string; pfad_hinweis: string }, laenge_beats: number): { spur_id: string; hinweise: string[] } {
  const master = (p as unknown as { master?: { fader_db?: number; inserts?: { an?: boolean }[]; rack?: unknown } }).master;
  const hinweise: string[] = [];
  const gain = Math.min(GAIN_MAX, Math.max(GAIN_MIN, -(master?.fader_db ?? 0))) || 0;
  if (gain !== -(master?.fader_db ?? 0) && master?.fader_db) hinweise.push('LIVE: the master fader is further down than the clip gain can lift');
  if (master?.inserts?.some((x) => x.an !== false) || master?.rack) {
    hinweise.push('LIVE passes the inserts and the rack of the project master a second time: switch them off to hear the evening as it was');
  }
  const id = neueId(p, 'spur');
  p.spuren.push({ id, nr: 1 + Math.max(0, ...p.spuren.map((x) => x.nr)), name: LIVE_NAME, farbe: '#888888', art: 'audio', fader_db: 0, pan: 0, mute: true,
    solo: false, clips: [{ id: neueId(p, 'clip'), art: 'audio', name: LIVE_NAME, start_beat: 0, laenge_beats, quelle: ton, dekodiert: 'nein', offset_s: 0,
      gain_db: gain, fade_ein_beats: 0, fade_aus_beats: 0 }] } as unknown as Spur);
  return { spur_id: id, hinweise };
}
