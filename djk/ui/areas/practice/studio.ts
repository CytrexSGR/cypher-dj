// Practice room, the real studio behind the run: what the page server knows (table, decks, machines, project) and the few ways it writes there.
// Every write is one the page server makes anyway (his hand rows, a tempo ramp, a factory box onto a place, taking a place out again).
import fs from 'node:fs';
import { pultPlaceIds, pultPlaceKinds, stripOfPlace } from '../../../contract/pult.ts';
import { reglerInfo } from '../../../conductor/src/controls_info.ts';
import type { Projekt } from '../../project/model.ts';
import { HandRows } from '../../hand_rows.ts';
import { tempoRampe } from '../../tempo_ramp.ts';
import { quittungOk } from '../proj/core_path.ts';
import { latenzBeats, latenzSamples, KERN_RATE } from '../../project/einspiel.ts';
import { playerPathOfPlace, type PlatzNr } from '../live/machine_arg.ts';
import type { MaschinenBereich } from '../live/machine.ts';
import type { BereichKontext } from '../../http/router.ts';
import { audibleItems, masterDb, HEARD_DB, type StudioView } from '../history/audible.ts';
import type { Studio } from './runner.ts';

export interface PracticeServer {
  view(): StudioView;                              // the look the history takes: meters, table, decks, live project, loop cells
  machines(): MaschinenBereich;
  live(): { rev: number; projekt: Projekt } | null;   // the live project, only while it is the open one
  change(d: Record<string, unknown>): Promise<{ code: number }>;
  bpm(): number; proTakt(): number;
  deckLoaded(n: number): boolean; musicRunning(): boolean; arrangementRunning(): boolean;
  channelOpen(channel: string): boolean;
  stopped(): boolean;                              // Stop Cypher
  recording(): boolean; broadcastFile: string;
  deviceOffset(): number;
}
export interface PracticeStudio extends Studio { outputDelay(samples: number): void }

const FADER_DOWN = -60, FRESH_MS = 5000, LOOK_AGAIN_MS = 2000;

export function practiceStudio(ctx: BereichKontext, o: PracticeServer): PracticeStudio {
  const hand = new HandRows();
  let vorhalt = 0, recordingAt = 0, recording = false, broadcastAt = 0, broadcast = false;
  const value = (pfad: string): number => o.view().regler[pfad] ?? reglerInfo(pfad)?.vorgabe ?? 0;
  const strip = (place: number): string => stripOfPlace(place)!;
  const entry = (place: number) => o.live()?.projekt.plaetze?.[place - 1];
  const unit = (place: number) => (o.machines().stand().j as unknown as Record<string, { lauf?: { muster: number | null; wartend: { muster: number | null } | null } } | null>)[String(place)];
  const playing = (place: number): boolean => { const l = unit(place)?.lauf; return !!l && (l.muster !== null || (l.wartend?.muster ?? null) !== null); };
  const others = (own: number[]): boolean => {
    const mine = own.map((n) => pultPlaceIds[n - 1] as string);
    return audibleItems(o.view()).some((i) => !mine.includes(i.place)) || o.musicRunning() || o.arrangementRunning()
      || [1, 2, 3, 4, 5, 6, 7, 8].some((n) => !own.includes(n) && playing(n));
  };
  const busy = (): 'recording' | 'broadcasting' | null => {
    const now = Date.now();
    if (now - recordingAt > LOOK_AGAIN_MS) { recordingAt = now; recording = o.recording(); }   // the recorder test asks systemd
    if (now - broadcastAt > LOOK_AGAIN_MS) {
      broadcastAt = now;
      try {
        const z = JSON.parse(fs.readFileSync(o.broadcastFile, 'utf8')) as { laeuft?: boolean; aktualisiert_ms?: number };
        broadcast = z.laeuft === true && now - Number(z.aktualisiert_ms) < FRESH_MS;
      } catch { broadcast = false; }
    }
    return recording ? 'recording' : broadcast ? 'broadcasting' : null;
  };
  return {
    outputDelay: (samples) => { vorhalt = samples; },
    ready: () => o.live() !== null,   // a row the core never reported stands at its start value (value() above)
    beat: () => o.machines().beatNow(), barBeats: () => o.proTakt(), bpm: () => o.bpm(),
    latencyBeats: () => latenzBeats(latenzSamples(vorhalt, o.deviceOffset()), KERN_RATE, o.bpm()),
    refusal: () => {
      if (o.stopped()) return 'Stop Cypher is on. Take it off first, then practise.';
      recordingAt = broadcastAt = 0;
      const b = busy();
      if (b) return b === 'recording' ? 'You are recording. Practice waits.' : 'You are on air. Practice waits.';
      return others([]) || o.view().loopCells().length > 0 ? 'Something is playing. Practice waits for silence.' : null;
    },
    stoppedByUser: () => o.stopped(), busy,
    freePlaces: () => [1, 2, 3, 4, 5, 6, 7, 8].filter((n) => {
      const channel = playerPathOfPlace(n as PlatzNr);
      return pultPlaceKinds[n - 1] !== 'loops' && entry(n)?.typ === 'leer' && !o.deckLoaded(n) && value(`${strip(n)}/fader`) <= FADER_DOWN
        && !(channel !== null && o.channelOpen(channel));
    }),
    heard: (place, faderDb) => masterDb(strip(place), faderDb, o.view().regler) > HEARD_DB,
    strip, channel: (place) => place, value,
    write: async (rows) => {
      const ids = hand.write((a, f) => ctx.sende(a, f), rows);
      const answers = await Promise.all(ids.map((id) => ctx.warteQuittung(id)));
      answers.forEach((q, i) => { if (!quittungOk(q)) ctx.log({ typ: 'practice_row_refused', pfad: rows[i]!.pfad, grund: q?.grund ?? 'no receipt' }); });
    },
    setTempo: (bpm) => {
      const beat = o.machines().beatNow(), ramp = beat === null ? null : tempoRampe(beat, o.bpm(), bpm, o.proTakt());
      if (ramp) ctx.sende('/k/tempo/rampe', { quelle: 'andreas', ...ramp });
    },
    load: async (place, werk) => {
      try {
        const a = await o.machines().modul({ werk, platz: place }, 'andreas');
        const j = a.j as { gruppe_id?: string; text?: string; fehler?: string };
        if (a.code !== 200 || !j.gruppe_id) return { ok: false, text: j.text ?? j.fehler ?? `code ${a.code}` };
        o.machines().borrowed(j.gruppe_id);
        return { ok: true, group: j.gruppe_id };
      } catch (e) {   // a ProjFehler carries its sentence beside the code
        const said = (e as { extra?: { text?: string } }).extra?.text;
        return { ok: false, text: said ?? (e instanceof Error ? e.message : String(e)) };
      }
    },
    start: async (place, fromBeat) => {
      const a = await o.machines().start({ platz: place, muster: 1 }, 'andreas', { ab_beat: fromBeat });
      return a.code === 200 && (a.j as { ok?: boolean }).ok === true;
    },
    stop: async (place) => { await o.machines().stopp({ platz: place }, 'andreas'); },
    unload: async (place) => {
      const l = o.live();
      if (!l) return false;
      const a = await o.change({ rev: l.rev, label: 'Practice: leave', befehle: [{ befehl: 'platz_setzen', platz: place, typ: 'leer' }] });
      return a.code === 200;
    },
    group: (place) => { const e = entry(place); return e && e.typ === 'maschine' ? e.gruppe : null; },
    playing, otherSounds: others, trackOn: (place) => o.deckLoaded(place),
  };
}
