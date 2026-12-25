// Studio jam stage 3 (F1, plan I-F, PD-A1 to PD-A7): the ride collector of one take. It reads the kern's own row events
// (/e/regler: fader, send and bk knob rows with the kern beat), keeps the points of every target and hands them out as `fahrt` lines,
// thinned per bar. Pure: it knows no file and no clock.
import type { Projekt, Spur } from '../../project/model.ts';
import { bkSpuren } from '../../project/model_types.ts';
import { vorgabenVonGraph } from '../../project/modular.ts';
import { vereinfache } from '../../project/simplify.ts';
import type { Punkt } from '../../project/lane.ts';
import { fahrtAusZeile, fahrtZeile, type JamQuelleAutor } from './jam_log.ts';

// PD-A2: the kern reports at most every 20 ms while a control moves; a pause is a gap of more than 100 ms between two stored points
const SCHRITT_MS = 20, PAUSE_MS = 100;
const BK_KNOEPFE = 64, BK_VORGABE = 0.5;

type Ziel = { spur: Spur; ziel: string };
type Bahn = {
  spur: string; ziel: string; start: number | undefined; gesendet: boolean;
  offen: Punkt[];                                       // stored, not yet written (beats relative to the take start, unrounded)
  letzter: Punkt;                                       // the last stored point, written or not (the gap rule); starts as (0, start)
  anker: Punkt;                                         // the last written point (the left end of the next thinning); starts as (0, start)
  wert: number;                                         // the last value seen (a repeat is ignored)
  wer: JamQuelleAutor;
};

const zehntel = (x: number, stellen: number): number => Math.round(x * 10 ** stellen) / 10 ** stellen;
const istKnopf = (ziel: string): boolean => ziel.startsWith('geraet.');

export class FahrtSammler {
  private readonly start = new Map<string, number>();    // `${spur id}|${ziel}`: the value at PLAY (PD-A7)
  private readonly bahnen = new Map<string, Bahn>();
  private readonly aus = new Set<string>();
  private readonly hinweis: object[] = [];                // fahrt_aus lines waiting for the next flush
  private readonly take: number;
  private readonly bpm: () => number;
  private readonly vorgaben: (graph: string) => readonly number[] | null;

  constructor(take: number, p: Projekt, bpm: () => number, vorgaben: (graph: string) => readonly number[] | null = vorgabenVonGraph) {
    this.take = take; this.bpm = bpm; this.vorgaben = vorgaben;
    for (const s of p.spuren) {
      this.start.set(`${s.id}|fader`, s.fader_db);
      for (const r of p.returns ?? []) this.start.set(`${s.id}|send.${r.id}`, s.sends?.find((x) => x.id === r.id)?.db ?? -200);
      if (s.geraet?.art === 'intern' && s.geraet.name === 'bk') for (let k = 1; k <= BK_KNOEPFE; k++) this.start.set(`${s.id}|geraet.k${k}`, this.knopf(s, k));
      // hardware: only the knobs that were set have a start; a start value for an untouched one would turn a knob of the instrument on replay
      if (s.geraet?.art === 'external') for (const [k, v] of Object.entries(s.geraet.parameter)) this.start.set(`${s.id}|geraet.${k}`, v);
    }
  }

  // the value of knob k at PLAY: the project's parameter, else the graph's start position (the engine starts an untouched knob there), else 0.5
  private knopf(s: Spur, k: number): number {
    const g = s.geraet;
    if (!g || g.art !== 'intern' || g.name !== 'bk') return BK_VORGABE;
    const v = g.parameter[`k${k}`];
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    const w = this.vorgaben(g.graph)?.[k - 1];
    return typeof w === 'number' && Number.isFinite(w) ? w : BK_VORGABE;
  }

  // PD-A1: which track and target a row path names, or null (an unknown track, return or knob)
  private ziel(pfad: string, p: Projekt): Ziel | null {
    let m = /^spur\/(\d+)\/fader$/.exec(pfad);
    if (m) { const s = p.spuren.find((x) => x.nr === Number(m![1])); return s ? { spur: s, ziel: 'fader' } : null; }
    m = /^spur\/(\d+)\/send\/([1-8])$/.exec(pfad);
    if (m) {
      const s = p.spuren.find((x) => x.nr === Number(m![1])), r = (p.returns ?? []).find((x) => x.nr === Number(m![2]));
      return s && r ? { spur: s, ziel: `send.${r.id}` } : null;
    }
    m = /^spur\/(\d+)\/bk\/(\d+)$/.exec(pfad);
    if (m) {
      const slot = Number(m[1]), k = Number(m[2]);
      const s = bkSpuren(p)[slot - 1];
      return s && k >= 1 && k <= BK_KNOEPFE ? { spur: s, ziel: `geraet.k${k}` } : null;
    }
    return null;
  }

  private startWert(s: Spur, ziel: string): number {
    const v = this.start.get(`${s.id}|${ziel}`);
    if (v !== undefined) return v;
    if (ziel === 'fader') return s.fader_db;
    if (ziel.startsWith('send.')) return s.sends?.find((x) => `send.${x.id}` === ziel)?.db ?? -200;
    return this.knopf(s, Number(ziel.slice('geraet.k'.length)));
  }

  // One /e/regler event of the take: `beat` is the kern beat minus the start of the take
  ereignis(f: Record<string, unknown>, p: Projekt, beat: number): void {
    const wert = Number(f.wert), halter = String(f.halter ?? '');
    if (halter === 'huelle' || !Number.isFinite(wert) || !Number.isFinite(beat) || beat < 0) return;
    const z = this.ziel(String(f.pfad), p);
    if (!z) return;
    const schluessel = `${z.spur.id}|${z.ziel}`;
    if (this.aus.has(schluessel)) return;
    // PD-A6: the module plays a lane on this target; the row only reports a hand grip on it
    if (z.spur.automation?.some((l) => l.ziel === z.ziel)) {
      this.aus.add(schluessel);
      this.hinweis.push(fahrtAusZeile(this.take, z.spur.id, z.ziel));
      return;
    }
    let b = this.bahnen.get(schluessel);
    if (!b) {
      const st = this.startWert(z.spur, z.ziel), a0: Punkt = { beat: 0, wert: st };
      b = { spur: z.spur.id, ziel: z.ziel, start: st, gesendet: false, offen: [], letzter: a0, anker: a0, wert: st, wer: 'andreas' };
      this.bahnen.set(schluessel, b);
    }
    // frei keeps the author of the previous event of the target
    if (halter !== 'frei') b.wer = halter === 'mensch' || halter === 'andreas' ? 'andreas' : 'cypher';
    if (wert === b.wert || beat < b.anker.beat) return;
    const bpm = this.bpm(), ms = (beat - b.letzter.beat) * 60000 / bpm;
    if (ms > PAUSE_MS) {
      const halte = beat - SCHRITT_MS / 60000 * bpm;
      if (halte > b.letzter.beat && halte > b.anker.beat) b.offen.push({ beat: halte, wert: b.letzter.wert });
    }
    const q: Punkt = { beat, wert };
    b.offen.push(q);
    b.letzter = q;
    b.wert = wert;
  }

  // The lines of every point before the take beat `grenze` (an earlier bar line), thinned; the points from there on stay
  bis(grenze: number): object[] { return this.leere((q) => q.beat < grenze); }
  // Everything that is left (the end of the take)
  rest(): object[] { return this.leere(() => true); }

  private leere(nimm: (q: Punkt) => boolean): object[] {
    const zeilen: object[] = this.hinweis.splice(0);
    for (const b of this.bahnen.values()) {
      const n = b.offen.findIndex((q) => !nimm(q));
      const jetzt = n < 0 ? b.offen.splice(0) : b.offen.splice(0, n);
      if (jetzt.length === 0) continue;
      const knopf = istKnopf(b.ziel);
      // the anchor leads the thinned list (endpoints stay, the sort is stable) and is not written again
      const punkte = vereinfache([b.anker, ...jetzt], b.ziel).slice(1).map((q): [number, number] => [zehntel(q.beat, 3), zehntel(q.wert, knopf ? 4 : 2)]);
      if (punkte.length === 0) continue;
      zeilen.push(fahrtZeile(this.take, b.spur, b.ziel, punkte, b.wer, b.gesendet || b.start === undefined ? undefined : zehntel(b.start, knopf ? 4 : 2)));
      b.gesendet = true;
      const l = punkte[punkte.length - 1];
      b.anker = { beat: l[0], wert: l[1] };
    }
    return zeilen;
  }
}
