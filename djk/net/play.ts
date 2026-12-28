// The player of the data rave: a client of the page server like any agent (patterns, knobs, announcements), one group write per bar line.
//   node djk/net/play.ts --seite http://127.0.0.1:<port> [--piece dub-techno] [--feed live|file|quiet|shuffled] [--file <geojson>] [--cache <file>]
//                        [--url <feed>] [--token-file <file>] [--journeys n] [--from-bar n] [--bars n | --minutes m] [--seed n] [--log <jsonl>]
//                        [--state <file>] [--restore]
// It never writes to a stream whose AUTO is off, ends with Stop Cypher and leaves the studio as it was when it is ended: silence on its
// streams, the kits, the stream faders, the place fader and the tempo of before (restore.ts). The start command is rave.sh.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { stripOfPlace } from '../contract/pult.ts';
import { feedReader, type QuakeEvent } from './feeds/quakes.ts';
import { DAY_MS, fromFile, quiet, shuffled } from './feeds/replay.ts';
import { RestoreState, type StudioNow } from './restore.ts';
import { Journey, partHits, shortPlace, toPattern, windowPattern, VOICES, type Instrument, type Part, type Piece, type Voice } from './model.ts';

const { values: arg } = parseArgs({ options: {
  seite: { type: 'string' }, piece: { type: 'string', default: 'dub-techno' }, feed: { type: 'string', default: 'live' }, file: { type: 'string' },
  cache: { type: 'string', default: path.join(os.homedir(), '.cache', 'cypherdj', 'net', 'quakes.json') }, 'token-file': { type: 'string' },
  journeys: { type: 'string' }, url: { type: 'string' }, minutes: { type: 'string' }, state: { type: 'string' }, restore: { type: 'boolean', default: false }, 'from-bar': { type: 'string', default: '0' }, bars: { type: 'string' }, seed: { type: 'string', default: '1' }, log: { type: 'string' },
} });
const die = (text: string): never => { process.stderr.write(`djk-rave: ${text}\n`); process.exit(2); };
if (!arg.seite) die('--seite <url of the page server> is needed');
if (!['live', 'file', 'quiet', 'shuffled'].includes(arg.feed!)) die('--feed live|file|quiet|shuffled');
if ((arg.feed === 'file' || arg.feed === 'shuffled') && !arg.file) die(`--feed ${arg.feed} needs --file <geojson>`);
const { piece } = await import(`./pieces/${arg.piece}.ts`) as { piece: Piece };

// every stream the player writes to: one per voice, plus the parts of the piece
type Track = { name: string; voice: Voice; stream: number; instrument?: Instrument; fader: number; part?: Part };
const tracks: Track[] = [...VOICES.map((v) => ({ name: v, voice: v, stream: piece.streams[v], instrument: piece.instruments[v], fader: piece.faders[v] })),
  ...(piece.parts ?? []).map((p) => ({ name: p.name, voice: p.of, stream: p.stream, instrument: p.instrument, fader: p.fader, part: p }))];
const silent = () => new Map(tracks.map((t) => [t, 'silence']));

const token = arg['token-file'] ? fs.readFileSync(arg['token-file'], 'utf8').trim() : null;
type Answer = { code: number; j: any };
async function request(route: string, body?: unknown, playing = false): Promise<Answer> {
  // agent writes are rate limited (a burst of 20, then 2 a second): a refused one waits as long as the server says and goes again
  for (let tries = 0; ; tries++) {
    const answer = await requestOnce(route, body);
    if (answer.code !== 429 || tries >= 20) return answer;
    await sleep(Number(answer.j?.wieder_in_ms) || 500);
    if (playing && ending) return new Promise<Answer>(() => {});   // a refused write of the playing must not arrive after the putting back
  }
}
async function requestOnce(route: string, body?: unknown): Promise<Answer> {
  const t0 = Date.now();
  try {
    const r = await fetch(arg.seite + route, { method: body === undefined ? 'GET' : 'POST', signal: AbortSignal.timeout(20_000),
      headers: { 'x-djk-quelle': 'cypher', ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const answer = { code: r.status, j: await r.json().catch(() => ({})) };
    if (Date.now() - t0 > 2000) note({ slow: route, ms: Date.now() - t0 });
    return answer;
  } catch (e) { note({ failed: route, ms: Date.now() - t0 }); return { code: 0, j: { fehler: e instanceof Error ? e.message : String(e) } }; }
}
// once the ending has begun only the putting back writes: whatever else was on its way stops here
async function http(route: string, body?: unknown): Promise<Answer> {
  if (ending && body !== undefined) return new Promise<Answer>(() => {});
  const answer = await request(route, body, body !== undefined);
  if (answer.code === 200 && (route === '/regler' || route === '/tempo')) state.moved();
  return answer;
}
const note = (x: Record<string, unknown>) => { if (arg.log) fs.appendFileSync(arg.log, `${JSON.stringify({ t: Date.now(), ...x })}\n`); };
const say = (text: string) => { process.stdout.write(`djk-rave: ${text}\n`); note({ say: text }); };
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

const reader = feedReader({ cache: arg.cache!, url: arg.url });
async function day(journey: number): Promise<{ events: QuakeEvent[]; endMs: number }> {
  if (arg.feed === 'quiet') return { events: quiet(), endMs: Date.now() };
  if (arg.feed === 'live') {
    // a cached day of the last 24 hours starts at once; the feed is asked beside and what is new comes in at a bar line
    const cached = reader.peek();
    const events = cached.some((e) => e.time > Date.now() - DAY_MS) ? cached : await reader.read();
    const newest = events.at(-1)?.time;
    // a day that is older than 24 hours (no network since) is played as the day it was
    return { events, endMs: newest !== undefined && newest <= Date.now() - DAY_MS ? newest + 1 : Date.now() };
  }
  const recorded = fromFile(arg.file!);
  const endMs = (recorded[recorded.length - 1]?.time ?? Date.now()) + 1;
  return { events: arg.feed === 'shuffled' ? shuffled(recorded, Number(arg.seed) + journey) : recorded, endMs };
}

const LEAD_BEATS = 3.75;                             // just after the line before: earlier would overwrite a group that has not landed
const LEAD_FREE_BEATS = 5.2;                         // nothing was written for the line before: earlier is safe (the server's check takes over half a beat)
// A piece with a window writes several bars at once, every half window, two bars before the line where a new generation of the data starts.
// The pattern that plays holds the same bars up to that line and beyond, so a write that a loaded computer delays by up to two bars is not
// heard. Such a piece never writes earlier than the line before: a window that lands a bar early would sound its last bar.
const span = piece.window ?? 1, every = span === 1 ? 1 : span / 2, slack = span === 1 ? 0 : 2;
const held = new Set<Track>();                       // AUTO off: the human holds these, nothing is written to them
const written = new Map<Track, string>();
const kitted = new Set<number>();                    // streams that carry the kit of the piece
const dressed = new Set<Track>();                    // tracks that have their instrument, knobs and fader
let dressing: Promise<void> | null = null;
let ending = false;
let again = false;                                   // write at the next bar, whatever the rhythm of the windows says
let pending: Promise<unknown> = Promise.resolve();   // the group write on its way
const counters = { writes: 0, missed: 0, late: 0, refused: 0 };
const stateFile = arg.state ?? path.join(path.dirname(arg.cache!), `rave-state-${new URL(arg.seite!).port || '80'}.json`);
const state = new RestoreState(stateFile);
const ok = (r: Answer, what: string) => { if (r.code !== 200) say(`${what}: ${r.code} ${JSON.stringify(r.j).slice(0, 300)}`); return r.code === 200; };

/** The kit of the piece on every kit stream whose AUTO is on: a held stream keeps its kit and gets ours once it is given back. */
async function takeKits(streams: any[]): Promise<void> {
  for (const [key, kit] of Object.entries(piece.kits ?? {})) {
    const stream = Number(key);
    if (!free(streams, stream)) { kitted.delete(stream); continue; }
    if (kitted.has(stream)) continue;
    kitted.add(stream);
    const before = (await http(`/rack/zustand?strom=${stream}`)).j.kit;
    if (typeof before === 'string') state.kit(stream, before, kit);       // noted before the change, so that a crash in between is repaired
    ok(await http('/rack/kit_waehlen', { strom: stream, kit }), `kit ${kit} on stream ${stream}`);
  }
}

/** One group write; a stream with AUTO off drops out and the others are written again. Returns false when Stop Cypher is pressed. */
async function writeGroup(texts: Map<Track, string>, takt: number | null): Promise<boolean> {
  for (let tries = 0; tries < tracks.length; tries++) {
    const list = [...texts].filter(([v]) => !held.has(v));
    if (!list.length) return true;
    for (const [v, text] of list) { written.set(v, text); state.stream(v.stream); }        // assumed to land; taken back below when not
    const r = await http('/strudel/gruppe', { muster: list.map(([v, text]) => ({ strom: v.stream, text, bezeichnung: `rave ${v.name}` })) });
    if (r.code === 409 && r.j.fehler === 'ki_gestoppt') { list.forEach(([v]) => written.delete(v)); return false; }
    if (r.code === 409 && r.j.fehler === 'auto_aus') {
      const v = tracks.find((x) => x.stream === r.j.strom);
      if (v) { held.add(v); written.delete(v); say(`AUTO is off for stream ${r.j.strom}: ${v.name} is left alone`); continue; }
    }
    if (r.code !== 200) { list.forEach(([v]) => written.delete(v)); counters.refused++; again = true; say(`write refused: ${r.code} ${JSON.stringify(r.j).slice(0, 300)}`); return true; }
    counters.writes++;
    const late = (r.j.stroeme as any[]).filter((s) => s.verpasst);
    if (late.length || (takt !== null && r.j.takt > takt + slack)) { counters.missed++; say(`missed landing: wanted bar ${takt}, got ${r.j.takt} ${JSON.stringify(late)}`); }
    else if (takt !== null && r.j.takt !== takt) counters.late++;
    for (const [v] of list) if (late.some((s) => s.strom === v.stream)) { written.delete(v); again = true; }   // the server put the old pattern back
    const hints = (r.j.stroeme as any[]).flatMap((s) => s.hinweise ?? []);
    note({ landed: r.j.takt, takt, ...(hints.length ? { hints } : {}) });
    return true;
  }
  return true;
}

type Clock = { beat: number; bpm: number; at: number; stopped: boolean; streams: any[] };
const free = (streams: any[], stream: number) => streams.some((s) => s.strom === stream && s.autonom !== false);   // listed with AUTO on
async function clock(): Promise<Clock | null> {
  const t0 = Date.now(), r = await http('/lage'), t1 = Date.now();
  const u = r.j?.uhr;
  if (r.code !== 200 || typeof u?.beat !== 'number' || !u.bpm) return null;
  return { beat: u.beat, bpm: u.bpm, at: (t0 + t1) / 2, stopped: r.j.ki?.gestoppt === true, streams: r.j.studio?.stroeme ?? [] };
}
const beatNow = (c: Clock) => c.beat + ((Date.now() - c.at) / 60_000) * c.bpm;
const studioNow: StudioNow = { http: request, free, sleep };

/** Graph, knobs and fader of tracks that are free: at the start, or once a stream the human held is given back. */
async function dress(list: Track[]): Promise<void> {
  for (const t of list) {                            // the streams need their track before a graph or a fader can reach them
    const i = t.instrument;
    if (!i) continue;
    state.stream(t.stream);
    ok(await http('/strudel', { strom: t.stream, text: 'note("~")' }), `track of ${t.name}`);
    ok(await http('/graph', { kanal: `erz/${t.stream}`, name: i.graph }), `graph ${i.graph}`);
  }
  if (list.some((t) => t.instrument)) await sleep(1500);
  const regler = (await http('/lage')).j.regler ?? {};
  for (const t of list) {
    for (const [nr, value] of Object.entries(t.instrument?.knobs ?? {})) {
      ok(await http('/regler', { pfad: `erz/${t.stream}/bk/${nr}`, nach: value, ab: 'schlag' }), `knob ${t.name} ${nr}`);
      await sleep(60);
    }
    state.streamFader(t.stream, regler[`erz/${t.stream}/fader`] ?? 0, t.fader);   // unreported: at its default, 0 dB
    ok(await http('/regler', { pfad: `erz/${t.stream}/fader`, nach: t.fader, takte: 1 }), `fader ${t.name}`);
    await sleep(60);
  }
}

async function setUp(): Promise<void> {
  const before = (await http('/lage')).j;
  if (before.ki?.gestoppt === true) die('Stop Cypher is pressed');
  state.tempo(before.uhr?.bpm, piece.bpm);
  ok(await http('/tempo', { bpm: piece.bpm }), 'tempo');
  if (before.plaetze == null) {                      // the strudel module sits in the live container; the project that was open comes back at the end
    const open = (await http('/proj/aktuell')).j.slug;
    if (typeof open === 'string') state.project(open, 'live');
    ok(await http('/live/oeffnen', {}), 'live container');
  }
  await takeKits((await clock())?.streams ?? []);
  if (!await writeGroup(silent(), null)) await end('Stop Cypher');
  const free1 = tracks.filter((t) => !held.has(t));
  free1.forEach((t) => dressed.add(t));
  await dress(free1);
  // the streams sound through the strip of the strudel place; a strip closes on every studio start
  const lage = (await http('/lage')).j, at = (lage.plaetze ?? []).findIndex((x: any) => x.typ === 'strudel');
  if (at < 0) say('no place holds the strudel module: nothing will be heard');
  else {
    const strip = stripOfPlace(at + 1), level = lage.regler?.[`${strip}/fader`];
    if (!(level > -26)) {
      state.fader(`${strip}/fader`, level, 0);
      ok(await http('/regler', { pfad: `${strip}/fader`, nach: 0, takte: 1 }), `fader ${strip}`);
    }
  }
}

let waiting = false;                                 // Stop Cypher holds the putting back
async function end(why: string): Promise<never> {
  const forever = new Promise<never>(() => {});
  if (ending) return forever;                        // one ending only: whoever else asks just waits for it
  ending = true;
  state.seal();
  await Promise.race([Promise.all([pending, dressing]).catch(() => {}), sleep(3000)]);
  say(`${why}; ${counters.writes} writes, ${counters.missed} missed landings, ${counters.late} a bar or two later but in time, ${counters.refused} refused`);
  let result = await state.putBack(studioNow);
  if (result === 'stopped') {
    waiting = true;
    state.waiting();
    say('Stop Cypher is pressed: nothing may be written now. The patterns play on; I put everything back as soon as it is released (Ctrl-C ends me and leaves it to the next start or to a rave.sh stop after the release)');
    while (result === 'stopped') { await sleep(1000); result = await state.putBack(studioNow); }
  }
  say(result === 'done' ? 'the studio is as it was' : `not all put back (${result}); the rest is kept in ${stateFile} for the next start or rave.sh stop`);
  process.exit(0);
}

process.stdout.on('error', () => {});                // a closed terminal must not end the putting back
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => {
  if (waiting) { say(`ended while Stop Cypher holds; the state stays in ${stateFile}`); process.exit(0); }
  void end(signal === 'SIGINT' ? 'interrupted' : 'terminated');
});
// `rave.sh stop`: ends the playing, but never a player that waits to put the studio back
process.on('SIGUSR2', () => { if (!waiting) void end('stopped'); });
process.on('uncaughtException', (e) => void end(`the player failed: ${e.stack ?? e}`));
process.on('unhandledRejection', (e) => void end(`the player failed: ${e instanceof Error ? e.stack : String(e)}`));

// what a player that was killed left behind goes back first
const owner = state.owner();
if (owner !== null) die(`a rave is already running (process ${owner}); end it with rave.sh stop`);
if (state.dirty()) {
  const result = await state.putBack(studioNow);
  say(result === 'done' ? 'put back what the last run left behind' : `left from the last run: ${result}`);
  if (arg.restore) process.exit(result === 'done' ? 0 : 1);
} else if (arg.restore) { say('nothing to put back'); process.exit(0); }
state.take();

await setUp();
let first = await clock() ?? await end('no clock from the studio');
let startTakt = Math.floor(first.beat / 4) + 3;      // journey bar 0
const journeys = arg.journeys ? Number(arg.journeys) : Infinity;
let from = Number(arg['from-bar']);
let left = arg.bars ? Number(arg.bars) : arg.minutes ? Math.ceil((Number(arg.minutes) * piece.bpm) / 4) : Infinity;
const minute = (bars: number) => ((bars * 4) / piece.bpm).toFixed(1);

for (let n = 0; n < journeys && left > 0; n++) {
  const today = await day(n);
  const journey = new Journey({ piece, events: today.events, endMs: today.endMs, index: n });
  const seen = new Set(today.events.map((e) => e.id));
  const top = journey.strongest, at = journey.drop === null ? null : journey.drop - from;
  say(`journey ${n + 1}: ${journey.bars} bars (${minute(journey.bars - from)} min), ${today.events.length} events, ${top === null ? 'no quake: the bare groove'
    : `strongest quake of the day M ${top.mag.toFixed(1)} (${shortPlace(top.place)}) ${at! < 0 ? 'has been passed' : at! >= left ? `at minute ${minute(at!)}, after this run ends` : `drops at minute ${minute(at!)}`}`}, key shift ${journey.keyShift}`);
  // the first journey asks the feed at once (it started from the cache), later ones once a minute
  let polled = n === 0 ? 0 : Date.now(), bar = from, wroteLast = true, news = false;
  const newest = today.events.at(-1)?.time ?? 0;
  for (; bar < journey.bars && left > 0; bar++, left--) {
    const takt = startTakt + bar - from;               // the bar (1-based) in which this plan sounds
    let c = await clock() ?? first;
    // write most of a bar before the bar line: the server checks the patterns before it picks the landing bar
    await sleep(Math.max(0, (((takt - 1) * 4 - (wroteLast || span > 1 ? LEAD_BEATS : LEAD_FREE_BEATS) - beatNow(c)) * 60_000) / c.bpm));
    c = await clock() ?? c;
    first = c;
    if (ending) await end('');
    if (c.stopped) await end('Stop Cypher');
    for (const v of [...held]) if (free(c.streams, v.stream)) { held.delete(v); written.delete(v); again = true; }
    await takeKits(c.streams);
    const back = tracks.filter((t) => !held.has(t) && !dressed.has(t));
    if (back.length && !dressing) {                  // given back after the start: instrument, knobs and fader first, then the pattern
      dressing = dress(back).then(() => { back.forEach((t) => { dressed.add(t); written.delete(t); }); dressing = null; again = true; });
    }
    if (arg.feed === 'live' && Date.now() - polled >= 60_000) {
      polled = Date.now();
      void reader.read().then((events) => {
        const fresh = events.filter((e) => !seen.has(e.id) && e.time > newest);
        fresh.forEach((e) => seen.add(e.id));
        if (fresh.length) { journey.add(fresh, bar + 1); news = true; say(`${fresh.length} new events come in`); }
        if (reader.lastError()) say(`feed: ${reader.lastError()}, playing on with the last day`);
      });
    }
    const plan = journey.bar(bar);
    const due = bar === from || news || again || bar % every === (span === 1 ? 0 : every - 2);
    news = false; if (due) again = false;
    const ahead = due ? Array.from({ length: span }, (_, i) => (i === 0 ? plan : journey.bar(bar + i))) : [];
    const texts = new Map(due ? tracks.map((t) => [t, windowPattern(ahead.map((p) => toPattern(partHits(p, t.voice, t.part))), takt)] as const)
      .filter(([t, text]) => written.get(t) !== text && !(dressing && !dressed.has(t))) : []);
    note({ bar, takt, section: plan.section, announce: plan.announce, hits: plan.hits, wrote: [...texts.keys()].map((t) => t.name) });
    // not awaited: the server answers only after the landing beat, which is too late to start on the next bar
    wroteLast = texts.size > 0;
    if (texts.size) pending = writeGroup(texts, takt).then((ok) => (ok ? undefined : end('Stop Cypher')));
    const line = plan.announce;
    if (line) setTimeout(() => void http('/ansage', { text: line }).then((r) => note({ announced: line, code: r.code })), Math.max(0, (((takt - 1) * 4 - beatNow(c)) * 60_000) / c.bpm));
  }
  startTakt += bar - from;
  from = 0;
}
// let the last bar play out
const c = await clock();
if (c) await sleep(Math.max(0, (((startTakt - 1) * 4 - 0.5 - beatNow(c)) * 60_000) / c.bpm));
await end('done');
