// External instruments on a place (spec 2026-12-23 I5, I6, I12; plan slices 3 and 4). The core owns the clock of each device port (§4.14 /k/ext/*); this area tells
// it what the live places need: clock ticks while an instrument of that cable sits on a place, with the largest lead of those instruments. Opening another project
// changes nothing in the core's strips, so the places of the last open live project stay in force. RUN, the lead typed in by hand and ALIGN (the core sends Start
// or a note and measures when the input answers) are the routes of the place. The state the core reports (/e/ext) is mirrored here: an instrument with a lead whose
// cable carries the clock is clocked, running or not (its own PLAY key follows the clock), and its recordings are not shifted (I9).
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { grundText } from '../../http/reasons.ts';
import { json } from '../../http/transport.ts';
import { leseKoerper } from '../proj/area.ts';
import { ProjFehler } from '../proj/session_helpers.ts';
import { quittungOk, type Quittung } from '../proj/core_path.ts';
import { setzeLead } from '../devices/change.ts';
import { findInput, type InputOfPlace } from '../devices/place_input.ts';
import { istExtern } from '../../project/external.ts';
import { GeraeteFehler, GeraeteSpeicher, type Konfig, type Lead } from '../devices/store.ts';
import { pultDevicePorts, pultPlaces } from '../../../contract/pult.ts';
import type { Projekt } from '../../project/model_types.ts';

export interface InstrumentDeps {
  speicher: GeraeteSpeicher;
  inputsChanged: () => Promise<unknown>;   // the input places tell the core their pair, offset and delay again
  bpm?: () => number | null;               // the tempo of the studio clock, null without a core
  pauseMs?: number;       // between two answers of ALIGN, so a sound has died away
  probeWaitMs?: number;    // how long to wait for /e/ext/probe (the core gives up after 500 ms)
  now?: () => string;
}
export interface InstrumentArea extends Bereich {
  sync(): void;            // the open project or the devices file changed
  reset(): void;           // a new core knows nothing of what it was told
  decorate(i: InputOfPlace | null): InputOfPlace | null;
  clockedPair(pair: number): boolean;
}

const RATE = 48000;
const LEAD_MS_MAX = 500;
const RUNS = 5, MIN_HEARD = 3, SPREAD_MAX = 240;   // ALIGN: five answers, at least three, at most 5 ms apart
const ALIGN_MAX = 4800;    // ALIGN stores no lead of 100 ms or more: that is the gap to the first hit of the pattern, not a delay
const NOTE = 60;           // the test note for an instrument that stays quiet on Start
const STATE = ['stopped', 'waiting', 'running'] as const;
interface Port { uhr: number; lauf: number; lead: number }
type Answer = { samples: number; quantum: number };
const median = (x: number[]): number => { const s = [...x].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : Math.round((s[m - 1] + s[m]) / 2); };
const pause = (ms: number): Promise<void> => new Promise((ok) => setTimeout(ok, ms));

export function instrumentBereich(ctx: BereichKontext, zugang: { offen(): { projekt: Projekt } | null }, deps: InstrumentDeps): InstrumentArea {
  const ports = new Map<number, Port>();
  const waiting = new Map<number, (a: Answer) => void>();   // probes by command id
  let generation: number | null = null, quantum: number | null = null, aligning = false;
  let places: NonNullable<Projekt['plaetze']> | null = null;   // of the last open live project
  let mask: number | null = null;                              // /zustand/ein verbunden: the input pairs the core has linked
  const now = deps.now ?? ((): string => new Date().toISOString());
  const config = (): Konfig | null => {
    try { return deps.speicher.lies(); } catch (e) { ctx.log({ typ: 'instrument_devices_file', fehler: (e as Error).message }); return null; }
  };
  // the sends of the clock are the studio's own, not the agent's: Stop Cypher stops what the agent started (the run), not the clock of a placed instrument
  const tell = (adresse: string, felder: Record<string, unknown>): number => ctx.sende(adresse, { quelle: 'andreas', ...felder });

  // the places the core plays: those of the open live project, or of the last one while another project is open
  function livePlaces(): NonNullable<Projekt['plaetze']> | null {
    const p = zugang.offen()?.projekt;
    if (p?.live) places = p.plaetze ?? [];
    return places;
  }
  const instrumentsOn = (k: Konfig, port: number): InputOfPlace[] => (livePlaces() ?? []).flatMap((e) => {
    const i = e.typ === 'input' ? findInput(k, e.device, e.pair) : null;
    return i?.midi?.port === port ? [i] : [];
  });

  // the instruments on the cable that a track of the open project plays (the device as the sound of a track, project/external.ts)
  const playedOn = (k: Konfig, port: number): InputOfPlace[] => (zugang.offen()?.projekt.spuren ?? []).flatMap((s) => {
    const i = istExtern(s.geraet) ? findInput(k, s.geraet.device) : null;
    return i?.midi?.port === port ? [i] : [];
  });

  // `again`: everything is told once more, also what the core is believed to know (a restart that went unnoticed leaves the mirror wrong)
  function sync(again = false): void {
    const k = config();
    if (!k) return;
    for (const port of pultDevicePorts) {
      const placed = instrumentsOn(k, port);
      const is = ports.get(port);
      // a track that plays an instrument needs its lead too, also without the device on a place (the clock runs only for a placed one)
      const used = [...placed, ...playedOn(k, port)];
      if (used.length) {
        const lead = Math.max(0, ...used.map((i) => i.lead?.samples ?? 0));
        if (again || !is || is.lead !== lead) tell('/k/ext/lead', { port, samples: lead });
      }
      if (placed.length) {
        if (again || !is?.uhr) tell('/k/ext/clock', { port, an: 1 });
      } else if (is?.uhr) tell('/k/ext/clock', { port, an: 0 });
    }
  }

  const running = (port: number): boolean => (ports.get(port)?.lauf ?? 0) > 0;
  const hasClock = (port: number): boolean => (ports.get(port)?.uhr ?? 0) > 0;
  const connected = (pair: number): boolean => mask === null || (mask & (1 << (pair - 1))) !== 0;   // null: the core has not said yet
  function decorate(i: InputOfPlace | null): InputOfPlace | null {
    if (!i?.midi) return i;
    const lauf = ports.get(i.midi.port)?.lauf ?? 0;
    return { ...i, run: STATE[lauf] ?? 'stopped', clocked: hasClock(i.midi.port) && i.lead !== undefined, outdated: !!i.lead && quantum !== null && i.lead.quantum !== quantum };
  }
  function clockedPair(pair: number): boolean {
    const e = config()?.eingaenge[pair - 1];
    return !!e?.midi_out && !!e.lead && hasClock(e.midi_out.port);
  }

  // --- routes of a place --------------------------------------------------------------------------------------------------
  const refuse = (code: number, fehler: string): never => { throw new ProjFehler(code, fehler); };
  interface Instrument { pair: number; input: InputOfPlace; port: number; channel: number }
  function instrumentOn(platz: unknown): Instrument {
    const live = zugang.offen() ? livePlaces() : null;
    if (!live) refuse(409, 'kein_liveprojekt');
    if (typeof platz !== 'number' || !Number.isInteger(platz) || platz < 1 || platz > pultPlaces) refuse(400, 'platz_ungueltig');
    const e = live![(platz as number) - 1];
    const k = config();
    const input = e?.typ === 'input' && k ? findInput(k, e.device, e.pair) : null;
    if (!input?.midi) refuse(409, 'midi_cable_missing');
    return { pair: input!.pair, input: input!, port: input!.midi!.port, channel: input!.midi!.channel };
  }
  const owner = (): void => { if (ctx.quelle() !== 'andreas') refuse(403, 'nur_andreas'); };
  async function receipt(id: number): Promise<Quittung> {
    const q = await ctx.warteQuittung(id);
    if (q === null) refuse(409, 'kern_still');
    return q;
  }
  const store = async (i: Instrument, lead: Lead): Promise<void> => {
    deps.speicher.schreibe(setzeLead(deps.speicher.lies(), 'andreas', i.pair, lead));   // read and written in one go: no other write gets between
    sync();
    await deps.inputsChanged();
    ctx.verteile({ a: 'inputs', f: {} });
  };

  async function run(d: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (typeof d.an !== 'boolean') refuse(400, 'argument_ungueltig');
    const i = instrumentOn(d.platz), quelle = ctx.quelle();
    if (quelle === 'cypher' && !i.input.released) refuse(409, 'eingang_nicht_frei');
    if (d.an) {
      // Start goes to the whole cable: the agent needs the release of every instrument on it
      const k = config();
      if (quelle === 'cypher' && k && instrumentsOn(k, i.port).some((x) => !x.released)) refuse(409, 'eingang_nicht_frei');
      if (!connected(i.pair)) refuse(409, 'geraet_nicht_da');
    }
    sync(d.an as boolean);   // Start needs the clock of the port
    const q = await receipt(ctx.sende('/k/ext/run', { quelle, port: i.port, an: d.an ? 1 : 0 }));
    if (!quittungOk(q)) refuse(409, coreReason(q!.grund));
    return { ok: true };
  }
  // the one thing the core finds out of range here is a port whose clock it does not have: it has just started again
  const coreReason = (grund: string): string => (grund === 'ausserhalb_bereich' ? 'instrument_not_ready' : grund || 'kern_still');

  async function lead(d: Record<string, unknown>): Promise<Record<string, unknown>> {
    owner();
    const i = instrumentOn(d.platz), ms = d.ms;
    if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0 || ms > LEAD_MS_MAX) refuse(400, 'argument_ungueltig');
    if (quantum === null) refuse(409, 'kern_still');
    const samples = Math.round((ms as number) * RATE / 1000);
    await store(i, { samples, quantum: quantum!, by: 'hand', measured_at: now() });
    return { ok: true, samples };
  }

  // one probe: the answer is awaited from the moment the command is sent
  async function probe(i: Instrument, art: 0 | 1): Promise<Answer> {
    const id = ctx.sende('/k/ext/probe', { quelle: 'andreas', port: i.port, paar: i.pair, art, kanal: i.channel, ton: NOTE });
    let timer: NodeJS.Timeout | undefined;
    const answer = new Promise<Answer | null>((ok) => {
      waiting.set(id, ok);
      timer = setTimeout(() => ok(null), deps.probeWaitMs ?? 3000);
    });
    try {
      const q = await receipt(id);
      // the core refuses a probe while its port runs or another probe listens
      if (!quittungOk(q)) refuse(409, q!.grund === 'ueberlappung' ? 'device_running' : coreReason(q!.grund));
      const a = await answer;
      if (a === null) refuse(409, 'kern_still');
      return a!;
    } finally { clearTimeout(timer); waiting.delete(id); }
  }

  async function align(d: Record<string, unknown>): Promise<Record<string, unknown>> {
    owner();
    const i = instrumentOn(d.platz);
    if (aligning) refuse(409, 'align_running');
    if (running(i.port)) refuse(409, 'device_running');
    if (!connected(i.pair)) refuse(409, 'geraet_nicht_da');
    aligning = true;
    try {
      sync(true);
      let art: 0 | 1 = 0, tries = 0, block = 0;
      const heard: number[] = [];
      while (tries < RUNS) {
        const a = await probe(i, art);
        tries++;
        if (a.samples >= 0) { heard.push(a.samples); block = a.quantum; }
        await pause(deps.pauseMs ?? 900);   // a real drum machine rings on after Stop, and what rings raises the threshold
        if (!heard.length && tries === 2) {   // quiet twice: an instrument without a sequence on Start is asked with a note, then not at all
          if (art === 1) break;
          art = 1; tries = 0;
        }
      }
      if (!heard.length) refuse(409, 'input_silent');
      if (heard.length < MIN_HEARD || Math.max(...heard) - Math.min(...heard) > SPREAD_MAX) {
        ctx.log({ typ: 'instrument_align_unstable', heard });
        refuse(409, 'align_unstable');
      }
      const samples = median(heard);
      // a hit that is not on step 1 answers a sixteenth or more late: no instrument's own delay is that long
      const bpm = deps.bpm?.() ?? null;
      if (samples >= Math.min(ALIGN_MAX, bpm ? Math.floor(RATE * 15 / bpm) : ALIGN_MAX)) {
        ctx.log({ typ: 'instrument_align_too_late', heard, bpm });
        refuse(409, 'align_too_late');
      }
      await store(i, { samples, quantum: block, by: 'align', measured_at: now() });
      return { ok: true, samples, lead_ms: Math.round(samples * 10000 / RATE) / 10, how: art === 0 ? 'start' : 'note', heard: heard.length };
    } finally { aligning = false; }
  }

  const route = (pfad: string, f: (d: Record<string, unknown>) => Promise<Record<string, unknown>>): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost',
    handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
      const quelle = ctx.quelle();
      try { json(a, 200, await f(await leseKoerper(q))); } catch (e) {
        if (e instanceof ProjFehler) return json(a, e.code, { fehler: e.fehler, text: grundText(e.fehler), ...e.extra });
        if (e instanceof GeraeteFehler) return json(a, e.code, { fehler: e.grund, text: e.text || grundText(e.grund) });
        ctx.log({ typ: 'instrument_error', quelle, fehler: (e as Error).message });
        json(a, 500, { fehler: 'intern', text: grundText('intern') });
      }
    },
  });

  function reset(): void { ports.clear(); mask = null; }
  // A run whose instruments all lost their link ends: one that comes back gets no Start by itself, so RUN must not stay lit.
  function linksChanged(verbunden: number): void {
    if (verbunden === mask) return;
    mask = verbunden;
    const k = [...ports.values()].some((p) => p.lauf > 0) ? config() : null;
    if (!k) return;
    for (const port of pultDevicePorts) {
      const placed = running(port) ? instrumentsOn(k, port) : [];
      if (placed.length && !placed.some((i) => connected(i.pair))) tell('/k/ext/run', { port, an: 0 });
    }
  }
  return {
    name: 'instrument',
    routen: () => [route('/instrument/run', run), route('/instrument/lead', lead), route('/instrument/align', align)],
    sync, reset, decorate, clockedPair,
    ereignis(adresse: string, f: Record<string, unknown>): void {
      if (adresse === '/e/ext') {
        const port = Number(f.port), before = hasClock(port);
        ports.set(port, { uhr: Number(f.uhr), lauf: Number(f.lauf), lead: Number(f.lead) });
        if (before !== hasClock(port)) {   // the recording offset of its place changes with it
          deps.inputsChanged().catch((e: unknown) => ctx.log({ typ: 'instrument_inputs_error', fehler: (e as Error).message }));
        }
        ctx.verteile({ a: 'inputs', f: {} });   // the page reads the places again: RUN, the lead
      } else if (adresse === '/zustand/ein') {
        linksChanged(Number(f.verbunden));
      } else if (adresse === '/e/ext/probe') {
        waiting.get(Number(f.id))?.({ samples: Number(f.samples), quantum: Number(f.quantum) });
      } else if (adresse === '/zustand/kern' || adresse === '/e/quantum') {
        const n = Number(adresse === '/e/quantum' ? f.neu : f.quantum);
        if (n > 0 && n !== quantum) { quantum = n; if (ports.size) ctx.verteile({ a: 'inputs', f: {} }); }
        if (adresse === '/zustand/kern' && f.generation !== undefined) generation ??= Number(f.generation);
      } else if (adresse === '/e/neustart' || adresse === '/k/willkommen') {
        const g = Number(f.generation);
        if (generation !== null && g !== generation) reset();
        generation = g;
      }
    },
  };
}
