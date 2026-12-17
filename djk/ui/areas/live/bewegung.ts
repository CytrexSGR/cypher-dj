// Standstill reading (GET /bewegung, read by the hand tool analyse_live): how many bars ago did each sounding stream and the mixer last change.
// No audio analysis: the page server knows when something was written. Sources, newest wins:
//   muster    the write time of the stream's pattern file (strom1.von.json, kept on disk, so it survives a restart of the page server)
//   graph     the kern reported another instrument or effect graph for the stream (/e/graph)
//   klang     a write to the Surge sound of a group (POST /klang, a changing action)
//   regler    the kern reported a control (it reports only on change; the replay right after a hello does not count) (/e/regler); a Baukasten knob erz/<n>/bk/<k> counts for stream n, every other control for the mixer
//   szene     a live scene was loaded: counts for every stream and for the mixer
//   seit_start nothing seen since the page server started (the number is then a lower bound of the standstill)
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { kanalVonStrom } from '../../../contract/streams.ts';
import { KernLeben } from './core_leben.ts';

export const STILLSTAND_TAKTE = 8;
const REPLAY_MS = 2000;   // how long after a hello (or the start of this server) the kern's reports are the replay of its known controls
export type BewegungsQuelle = 'muster' | 'graph' | 'klang' | 'regler' | 'szene' | 'seit_start';

export class BewegungsBuch {
  private readonly eintraege = new Map<string, { ms: number; quelle: BewegungsQuelle }>();
  private szeneMs: number | null = null;
  private readonly hoerer: ((schluessel: string, quelle: BewegungsQuelle) => void)[] = [];
  readonly startMs: number;
  constructor(startMs: number) { this.startMs = startMs; }
  /** Another reader of the same events (the counter of material age, gewissen.ts): called for every noted event, in the order they come. */
  hoere(f: (schluessel: string, quelle: BewegungsQuelle) => void): void { this.hoerer.push(f); }
  vermerke(schluessel: string, quelle: BewegungsQuelle, ms: number = Date.now()): void {
    const alt = this.eintraege.get(schluessel);
    if (alt === undefined || ms >= alt.ms) this.eintraege.set(schluessel, { ms, quelle });
    for (const f of this.hoerer) f(schluessel, quelle);
  }
  vermerkeSzene(ms: number = Date.now()): void { if (this.szeneMs === null || ms > this.szeneMs) this.szeneMs = ms; }
  /** The newest known change of a key: its own entry, a scene load, or the start of the book. */
  letzte(schluessel: string, musterMs: number | null = null): { ms: number; quelle: BewegungsQuelle } {
    let best: { ms: number; quelle: BewegungsQuelle } = { ms: this.startMs, quelle: 'seit_start' };
    const kandidaten: { ms: number; quelle: BewegungsQuelle }[] = [];
    const e = this.eintraege.get(schluessel);
    if (e) kandidaten.push(e);
    if (musterMs !== null && Number.isFinite(musterMs)) kandidaten.push({ ms: musterMs, quelle: 'muster' });
    if (this.szeneMs !== null) kandidaten.push({ ms: this.szeneMs, quelle: 'szene' });
    for (const k of kandidaten) if (k.ms > best.ms) best = k;
    return best;
  }
  schluessel(): string[] { return [...this.eintraege.keys()]; }
}

export interface BewegungsEingabe {
  buch: BewegungsBuch;
  jetzt: number;                                               // ms
  bpm: number | null;
  proTakt: number;                                             // beats per bar
  stroeme: { kanal: string; musterMs: number | null }[];       // the sounding streams
}
export interface BewegungsZeile { seit_takten: number | null; quelle: BewegungsQuelle }

export function bewegungStand(e: BewegungsEingabe): {
  bpm: number | null; stroeme: ({ kanal: string } & BewegungsZeile)[]; mischer: BewegungsZeile; still: boolean; still_seit_takten: number | null; zeile: string | null; grenzen: string;
} {
  const takteSeit = (ms: number): number | null => (e.bpm !== null && e.bpm > 0 && e.proTakt > 0 ? Math.max(0, Math.floor(((e.jetzt - ms) / 1000) * e.bpm / 60 / e.proTakt + 1e-9)) : null);
  const zeile = (schluessel: string, musterMs: number | null): BewegungsZeile => { const l = e.buch.letzte(schluessel, musterMs); return { seit_takten: takteSeit(l.ms), quelle: l.quelle }; };
  const stroeme = e.stroeme.map((s) => ({ kanal: s.kanal, ...zeile(s.kanal, s.musterMs) }));
  const mischer = zeile('mischer', null);
  const alle = [...stroeme.map((s) => s.seit_takten), mischer.seit_takten];
  const bekannt = alle.every((x): x is number => x !== null);
  const kleinste = bekannt ? Math.min(...(alle as number[])) : null;
  const still = stroeme.length > 0 && kleinste !== null && kleinste >= STILLSTAND_TAKTE;
  const text = still
    ? `Nothing changed for ${kleinste} bars: no pattern, sound or mixer move. ${stroeme.map((s) => `${s.kanal} ${s.seit_takten}`).join(', ')}, mixer ${mischer.seit_takten}. Change something.`
    : null;
  return {
    bpm: e.bpm, stroeme, mischer, still, still_seit_takten: still ? kleinste : null, zeile: text,
    grenzen: 'Bars at the current tempo from the time of the last write the page server saw; a move on a hardware controller counts only as the kern echoes it; quelle seit_start means no write seen since the page server started.',
  };
}

export interface BewegungsOptionen {
  buch: BewegungsBuch;
  bpm(): number | null;
  proTakt(): number;
  stroeme(): { kanal: string; musterMs: number | null }[];
  jetzt?(): number;
}

// The Bereich: the route and the kern echoes that feed the book.
export function bewegungBereich(ctx: BereichKontext, o: BewegungsOptionen): Bereich {
  const regler = new Map<string, number>();
  const jetzt = (): number => (o.jetzt ?? Date.now)();
  // A kern says hello and replays the controls it reported before (regler_stand_): those are no moves. Otherwise the kern reports a control
  // only when it changes, so the first report of a control is a real move (also after a restart of this server, once the replay is over).
  let wiederholungBis = jetzt() + REPLAY_MS;
  let generation: number | null = null;
  const leben = new KernLeben();
  const graphen = new Map<string, string>();
  const routen = (): Route[] => [{ methode: 'GET', pfad: '/bewegung', schutz: 'offen', nurAgent: 'Diagnose: motion of the live controls for the agents analyse_live; the page shows no motion readout', handler: (_q, a) => {
    json(a, 200, bewegungStand({ buch: o.buch, jetzt: (o.jetzt ?? Date.now)(), bpm: o.bpm(), proTakt: o.proTakt(), stroeme: o.stroeme() }));
  } }];
  void ctx;
  return {
    name: 'bewegung',
    routen,
    ereignis(adresse, f) {
      if (adresse === '/k/willkommen' || adresse === '/e/neustart') {
        // the kern answers every keep-alive hello; only the first one and another generation (a new kern life) are followed by a replay
        const g = Number(f.generation);
        const lebenNeu = adresse === '/k/willkommen' && leben.willkommen(f);   // generation 0 again (no continuation): the same number, another core life
        if (!Number.isFinite(g) || g !== generation || lebenNeu) wiederholungBis = jetzt() + REPLAY_MS;
        generation = Number.isFinite(g) ? g : null;
      } else if (adresse === '/e/regler' && typeof f.pfad === 'string' && typeof f.wert === 'number') {
        const vorher = regler.get(f.pfad);
        regler.set(f.pfad, f.wert);
        if (vorher === f.wert || jetzt() < wiederholungBis) return;   // an unchanged value and the replay after a hello are no move
        const m = /^(?:erz|strom)\/(\d+)\/bk\//.exec(f.pfad);   // the kern says strom/<n>/bk/<k>, the page mirror keeps erz/<n>/... as an alias
        o.buch.vermerke(m ? `erz/${m[1]}` : 'mischer', 'regler');
      } else if (adresse === '/e/graph' && typeof f.kanal === 'string' && typeof f.name === 'string') {
        const s = /^strom\/([1-9][0-9]?)$/.exec(f.kanal);
        const kanal = s ? kanalVonStrom(Number(s[1])) : f.kanal;
        if (kanal === null) return;
        const vorher = graphen.get(kanal);
        graphen.set(kanal, f.name);
        if (vorher !== undefined && vorher !== f.name) o.buch.vermerke(kanal, 'graph');
      }
    },
  };
}
