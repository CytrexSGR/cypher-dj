// What the run (run.ts) asks of the page server: the clock, the open live set, the groove machines, the stream patterns and the automation tracks its parts
// are played with (areas/spur).
import path from 'node:path';
import type http from 'node:http';
import { pultPlaceNumbers } from '../../../contract/pult.ts';
import { ALLE_STROEME, istBkStrom } from '../../../contract/streams.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import type { Oberflaeche } from '../../server.ts';
import { LIVE_SLUG } from '../proj/session_helpers.ts';
import { machineTakeBack } from '../spur/machine_moves.ts';
import type { MaschinenBereich } from './machine.ts';
import { maschineAm, passLaenge } from './machine_am.ts';
import { MASCHINEN_ZELLEN } from '../../project/model.ts';
import { RunArea, type MachineSeen } from './run.ts';

type Lauf = { muster: number | null };
type Seen = Record<string, { spuren: { lauf: Lauf }[] } | null>;

export function runBereich(this: Oberflaeche, maschine: MaschinenBereich): RunArea {
  const machines = (): Map<number, MachineSeen> => {
    const out = new Map<number, MachineSeen>();
    const projekt = this.proj.zugang.offen()?.projekt;
    if (!projekt) return out;
    const stand = maschine.stand().j as Seen;
    for (const platz of pultPlaceNumbers) {
      const e = maschineAm(projekt, platz);
      if (!e) continue;
      const filled = new Map<number, number>();
      for (let n = 1; n <= MASCHINEN_ZELLEN; n++) if (e.spuren.some((s) => s.mzellen?.[n - 1])) filled.set(n, passLaenge(e.m, e.spuren, n) ?? this.proTakt());
      // the pattern most of its units play: units may be launched one by one
      const count = new Map<number, number>();
      for (const s of stand[String(platz)]?.spuren ?? []) if (s.lauf.muster) count.set(s.lauf.muster, (count.get(s.lauf.muster) ?? 0) + 1);
      out.set(platz, { filled, playing: [...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null });
    }
    return out;
  };
  const track = async (d: Record<string, unknown>, source: string, intern: Parameters<Oberflaeche['spurStart']>[2]) => this.qs.run(source, async () => {
    const fang = this.innenAntwort();
    await this.spurStart(d, fang as unknown as http.ServerResponse, intern);
    return { code: fang.code, j: fang.j() };
  });
  return new RunArea(this.bereichKontext(), {
    beat: () => (this.kern.uhr as unknown as { beat: number } | null)?.beat ?? null,
    beatsPerBar: () => this.proTakt(),
    nextBar: () => this.abVon('takt'),
    nextPhrase: () => this.abVon('phrase'),
    liveFolder: () => { const o = this.proj.zugang.offen(); return o?.slug === LIVE_SLUG ? o.ordner : null; },
    machines,
    patterns: () => {
      const projekt = this.proj.zugang.offen()?.projekt;
      if (!projekt) return [];
      const cells = pultPlaceNumbers.flatMap((platz) => maschineAm(projekt, platz)?.spuren ?? []).map((s) => s.mzellen ?? []);
      return Array.from({ length: MASCHINEN_ZELLEN }, (_, i) => i + 1).filter((n) => cells.some((c) => c[n - 1]));
    },
    streamPatterns: () => Object.fromEntries(ALLE_STROEME.filter((st) => !istBkStrom(st) || this.erzeugerLebt(st)).flatMap((st) => {
      const text = leseMusterStand(this.musterOrdner(st)).text;
      return text.trim() === '' ? [] : [[String(st), text]];
    })),
    autoOff: (st) => !leseMusterStand(this.musterOrdner(st)).autonom,
    check: async (moves, source) => {
      const r = await track({ spur: { name: 'run-check', fahrten: moves }, probe: true }, source, { vorbereiten: true });
      return r.code === 200 ? null : r.j;
    },
    start: (name, moves, anchorBar, source) => track({ spur: { name, fahrten: moves }, anker_takt: anchorBar }, source, { ohnePruefung: true, ohneQuittung: true }),
    cancel: async (name, source) => {
      const lauf = this.spuren.get(name);
      if (!lauf) return;
      await this.qs.run(source, async () => { await this.spurAbbrechen(name, lauf, source); await machineTakeBack.call(this, name, lauf); });
    },
    stateFile: () => path.join(this.wirtBasis(), 'run_state.json'),
  });
}
