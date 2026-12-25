// The set journal wired to the page server (set to project, step 2): what the book reads from the server for the head and the end line, and the two hooks
// of the recording area. The server gives plain functions, so this file can be tested without a server.
import fs from 'node:fs';
import path from 'node:path';
import type { Projekt } from '../../project/model.ts';
import { leseDatei } from '../../project/machine_history.ts';
import { istHalten, loopRueckgang } from '../../project/model.ts';
import { playerOf } from '../live/loop_view.ts';
import { mitschnittLaeuft } from './area.ts';
import { journalPfad, SetBuch, type KopfStand, type PlayerKopf, type SetUhr, type ZellInhalt } from './set_buch.ts';
import { liesZiel } from '../rack/target.ts';

export interface SetBuchServerDeps {
  uhr(): SetUhr | null;
  stroeme(): number[];
  musterOrdner(strom: number): string;
  regler(): Record<string, number>;
  graphen(): Record<string, string>;
  /** What the Surge hosts report (wirt-<gruppe>.json), keyed by group (bass, melodie). */
  wirt(): Record<string, unknown>;
  taktart(): [number, number];
  /** The live container as the page server knows it now, or null. */
  liveProjekt(): Projekt | null;
  /** The folder of the live container (its maschine_verlauf.json lies there), or null. */
  liveOrdner(): string | null;
  zustandsDatei: string;
  instanz: string;
  /** The head state of the machine on a place of the live container (areas/live/machine_journal.ts). */
  maschine?(p: Projekt, platz: number): Record<string, unknown>;
  jetztMs?(): number;
  log?(z: Record<string, unknown>): void;
}

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** The loop player of the live container as the journal head shows it: the strip of every track and its sends into the player's returns. */
function playerKopf(p: Projekt | null): PlayerKopf | null {
  const x = p ? playerOf(p) : null;
  if (!p || !x) return null;
  return { gruppe_id: x.group.id, tracks: x.tracks.map((s, i) => ({
    track: i + 1, spur_id: s.id, nr: s.nr, name: s.name, fader_db: s.fader_db, pan: s.pan, mute: s.mute, filter: s.filter ?? 0,
    eq: { ...s.eq }, kill: { ...s.kill }, fx: { ...s.fx },
    sends: (['hall', 'delay'] as const).flatMap((art) => {
      const r = loopRueckgang(p, x.group, s, art);
      const db = r ? s.sends?.find((y) => y.id === r.id)?.db : undefined;
      return r && db !== undefined ? [{ id: r.id, nr: r.nr, art, db }] : [];
    }),
  })) };
}
function zellInhalt(p: Projekt | null, spurId: string, n: number): ZellInhalt | null {
  const z = (p ? playerOf(p) : null)?.tracks.find((s) => s.id === spurId)?.zellen?.[n - 1];
  if (!z || istHalten(z)) return null;
  const { id: _id, farbe: _farbe, raster: _raster, ...rest } = z as typeof z & { raster?: unknown };
  return structuredClone(rest) as ZellInhalt;
}

export function baueSetBuch(d: SetBuchServerDeps): {
  buch: SetBuch; beiStart(datei: string): void; beiStopp(datei: string): void; beiMarke(text: string, datei: string): boolean; aufnahme(): { datei: string } | null } {
  let kopfBeat = 0;
  const kopfStand = (): KopfStand => {
    const live = d.liveProjekt();
    const wirt: Record<string, unknown> = {};
    for (const [g, w] of Object.entries(d.wirt())) {
      const klang = (w as { klang?: unknown } | null)?.klang;
      if (typeof klang === 'string' && (g === 'bass' || g === 'melodie')) wirt[g] = { klang };
    }
    const ziel = liesZiel(d.musterOrdner(1));
    const kit = ziel === null ? null : { name: ziel };
    const player = playerKopf(live);
    return {
      ...(player ? { player } : {}),
      taktart: d.taktart(), live: live?.live === true ? { slug: 'live', rev: live.rev } : null,
      graphen: { ...d.graphen() }, regler: { ...d.regler() }, wirt, kit,
      maschinen: (live?.plaetze ?? []).flatMap((p, i) => (p.typ === 'maschine' ? [{ platz: i + 1, ...maschinenKopf(live!, i + 1) }] : [])),
    };
  };
  // a failure in the machine part must not cost the journal its head
  const maschinenKopf = (p: Projekt, platz: number): Record<string, unknown> => {
    try { return d.maschine?.(p, platz) ?? {}; } catch (e) { d.log?.({ typ: 'set_buch_fehler', fehler: `machine head: ${(e as Error).message}` }); return {}; }
  };
  const buch = new SetBuch({
    uhr: d.uhr, jetztMs: d.jetztMs ?? Date.now, stroeme: d.stroeme, musterOrdner: d.musterOrdner, kopfStand, kit: () => liesZiel(d.musterOrdner(1)), ...(d.log ? { log: d.log } : {}),
    zelle: (spurId, n) => zellInhalt(d.liveProjekt(), spurId, n),
  });
  /** The launch history of the groove machines, as far as it can belong to the recording (a run still open or ended after the head). */
  const verlauf = (): Record<string, unknown> => {
    const ordner = d.liveOrdner();
    if (!ordner) return {};
    try {
      const v = leseDatei(JSON.parse(fs.readFileSync(path.join(ordner, 'maschine_verlauf.json'), 'utf8')));
      return Object.fromEntries(Object.entries(v.plaetze).map(([platz, laeufe]) => [platz,
        laeufe.filter((l) => l.stopp_beat === undefined || (zahl(l.stopp_beat) && l.stopp_beat >= kopfBeat))]));
    } catch { return {}; }
  };
  return {
    buch,
    beiMarke(text, datei) {
      if (!buch.laeuft()) buch.fortsetze(datei);   // the page server restarted and no kern event has reopened the journal yet
      if (!buch.marke(text)) return false;
      if (!buch.flush()) throw new Error('the set journal could not be written');   // the route answers 500 with this
      return true;
    },
    beiStart(datei) { kopfBeat = d.uhr()?.beat ?? 0; buch.beginne(datei); },
    beiStopp(datei) {
      if (!buch.laeuft()) return;
      const stamm = journalPfad(datei).replace(/\.set\.jsonl$/, '');
      try {
        const live = d.liveProjekt();
        if (live) fs.writeFileSync(`${stamm}.set.live.json`, JSON.stringify(live));
      } catch (e) { d.log?.({ typ: 'set_buch_fehler', fehler: `live copy: ${(e as Error).message}` }); }
      buch.beende({ maschinen_verlauf: verlauf() });
    },
    aufnahme() {
      // the state file is absent while nothing is recorded: the cheap case comes first, the unit is asked only when a file names a recording
      try {
        const z = JSON.parse(fs.readFileSync(d.zustandsDatei, 'utf8')) as { datei?: unknown };
        if (typeof z.datei !== 'string') return null;
        return mitschnittLaeuft(d.zustandsDatei, d.instanz) ? { datei: z.datei } : null;
      } catch { return null; }
    },
  };
}

