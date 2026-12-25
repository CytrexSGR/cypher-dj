// The hand tool `ohr`: Astra (OpenRouter, audio input) listens to the studio master in the background and answers into a timeline.
//
// Source of the audio: the studio's own recorder (POST /mitschnitt/start, the REC MIX of the page). The listener never opens a second capture:
// it reuses a recording that already runs, or starts one itself (name ohr-<time>, files of 1 minute) and removes it again at stopp. Every
// cycle it reads the last `fenster_s` seconds from the tail of the open recording file(s), encodes them to MP3 and sends them with a short
// question that carries context (the last announcement = the section, the bar and tempo, what changed since the last cycle).
//
// Guarantees: at most one request in flight (a tick that finds one running is skipped), a timeout on every request, a hard cost cap for the
// whole session of this hand process (a request is not started when spent + its estimate would pass the cap), nothing real-time is touched
// (the work runs in this hand process, never in the page server or the core). The API key is read from the file that `astra-ohr` reads and
// never leaves this module: it is not in the repo, in an answer, in a log line or in an error text.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { type Json, http, lagePfade, type Werkzeug } from './hand_core.ts';

// ---------- cutting the tail of a (growing) WAV file ----------

export interface WavKopf { format: 'f32le' | 's16le' | 's24le' | 's32le'; kanaele: number; rate: number; datenStart: number; rahmenByte: number }
export interface Schnitt { pcm: Buffer; kopf: Omit<WavKopf, 'datenStart'>; sekunden: number }

/** Parses the head of a WAV file. The data size of a file the recorder still writes is a placeholder, so only the start of the data is read from it. */
export function wavKopf(kopf: Buffer): WavKopf | null {
  if (kopf.length < 12 || kopf.toString('latin1', 0, 4) !== 'RIFF' || kopf.toString('latin1', 8, 12) !== 'WAVE') return null;
  let pos = 12, fmt: { tag: number; kanaele: number; rate: number; bits: number } | null = null;
  while (pos + 8 <= kopf.length) {
    const id = kopf.toString('latin1', pos, pos + 4), groesse = kopf.readUInt32LE(pos + 4);
    if (id === 'fmt ' && pos + 8 + 16 <= kopf.length) {
      let tag = kopf.readUInt16LE(pos + 8);
      if (tag === 0xfffe && groesse >= 26 && pos + 8 + 26 <= kopf.length) tag = kopf.readUInt16LE(pos + 8 + 24);   // extensible: the real tag is the first two bytes of the sub format
      fmt = { tag, kanaele: kopf.readUInt16LE(pos + 10), rate: kopf.readUInt32LE(pos + 12), bits: kopf.readUInt16LE(pos + 22) };
    } else if (id === 'data') {
      if (fmt === null || fmt.kanaele < 1 || fmt.rate < 8000) return null;
      const format = fmt.tag === 3 && fmt.bits === 32 ? 'f32le' : fmt.tag === 1 && fmt.bits === 16 ? 's16le' : fmt.tag === 1 && fmt.bits === 24 ? 's24le' : fmt.tag === 1 && fmt.bits === 32 ? 's32le' : null;
      if (format === null) return null;
      return { format, kanaele: fmt.kanaele, rate: fmt.rate, datenStart: pos + 8, rahmenByte: fmt.kanaele * fmt.bits / 8 };
    }
    pos += 8 + groesse + (groesse & 1);
  }
  return null;
}

/** The last `fensterS` seconds of a recording, read from the end of its files (given oldest first); goes back into earlier files when the last one is shorter. */
export function schneideEnde(dateien: string[], fensterS: number): Schnitt | null {
  const stuecke: Buffer[] = [];
  let kopf0: WavKopf | null = null, rahmen = 0;
  for (let i = dateien.length - 1; i >= 0; i--) {
    let fd: number;
    try { fd = fs.openSync(dateien[i], 'r'); } catch { continue; }
    try {
      const k = Buffer.alloc(4096), n = fs.readSync(fd, k, 0, 4096, 0);
      const kopf = wavKopf(k.subarray(0, n));
      if (kopf === null) continue;
      if (kopf0 === null) kopf0 = kopf;
      else if (kopf.format !== kopf0.format || kopf.kanaele !== kopf0.kanaele || kopf.rate !== kopf0.rate) break;
      const groesse = fs.fstatSync(fd).size;
      const vorhanden = Math.max(0, Math.floor((groesse - kopf.datenStart) / kopf.rahmenByte));
      const noetig = Math.ceil(fensterS * kopf0.rate) - rahmen;
      const nimm = Math.min(noetig, vorhanden);
      if (nimm > 0) {
        const b = Buffer.alloc(nimm * kopf.rahmenByte);
        const gelesen = fs.readSync(fd, b, 0, b.length, kopf.datenStart + (vorhanden - nimm) * kopf.rahmenByte);
        stuecke.unshift(gelesen === b.length ? b : b.subarray(0, gelesen - (gelesen % kopf.rahmenByte)));
        rahmen += stuecke[0].length / kopf.rahmenByte;
      }
      if (rahmen >= Math.ceil(fensterS * kopf0.rate)) break;
    } finally { fs.closeSync(fd); }
  }
  if (kopf0 === null || rahmen === 0) return null;
  const { datenStart: _d, ...kopf } = kopf0;
  return { pcm: Buffer.concat(stuecke), kopf, sekunden: rahmen / kopf0.rate };
}

/** Peak of the cut in dBFS (float 32 and 16 bit only; null for the rest): a silent window is not sent, it would cost money for nothing. */
export function spitzeDb(s: Schnitt): number | null {
  let max = 0;
  if (s.kopf.format === 'f32le') { const v = new Float32Array(s.pcm.buffer.slice(s.pcm.byteOffset, s.pcm.byteOffset + s.pcm.length - (s.pcm.length % 4))); for (const x of v) { const a = Math.abs(x); if (a > max) max = a; } }
  else if (s.kopf.format === 's16le') { for (let i = 0; i + 1 < s.pcm.length; i += 2) { const a = Math.abs(s.pcm.readInt16LE(i)) / 32768; if (a > max) max = a; } }
  else return null;
  return max <= 0 ? -200 : 20 * Math.log10(max);
}

/** Encodes the cut to a 128 kbit MP3 (what astra-ohr sends) with ffmpeg through pipes. */
export function kodiereMp3(s: Schnitt, timeoutMs = 30000): Promise<Buffer> {
  return new Promise((ok, nein) => {
    const p = spawn('ffmpeg', ['-loglevel', 'error', '-f', s.kopf.format, '-ar', String(s.kopf.rate), '-ac', String(s.kopf.kanaele), '-i', 'pipe:0',
      '-ac', '2', '-ar', '44100', '-b:a', '128k', '-f', 'mp3', 'pipe:1'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const aus: Buffer[] = []; let fehl = '';
    const frist = setTimeout(() => { p.kill('SIGKILL'); nein(new Error('ffmpeg timed out')); }, timeoutMs);
    p.stdout.on('data', (c: Buffer) => aus.push(c));
    p.stderr.on('data', (c: Buffer) => { fehl = (fehl + c.toString()).slice(-300); });
    p.on('error', (e) => { clearTimeout(frist); nein(e); });
    p.on('close', (code) => { clearTimeout(frist); code === 0 && aus.length ? ok(Buffer.concat(aus)) : nein(new Error(`ffmpeg failed (${code}) ${fehl.trim()}`)); });
    p.stdin.on('error', () => { /* ffmpeg ended early: the close handler reports it */ });
    p.stdin.end(s.pcm);
  });
}

// ---------- Astra ----------

export interface AstraAnfrage { mp3: Buffer; frage: string; system: string }
export interface AstraAntwort { text: string; kosten?: number; modell?: string }
export type AstraRuf = (a: AstraAnfrage, frist: AbortSignal) => Promise<AstraAntwort>;

const SCHLUESSEL_DATEI = process.env.DJK_OHR_SCHLUESSEL_DATEI ?? path.join(os.homedir(), '.config', 'cypher', 'keys', 'openrouter.key');
const ASTRA_URL = process.env.DJK_OHR_URL ?? 'https://openrouter.ai/api/v1/chat/completions';
const ASTRA_MODELL = process.env.DJK_OHR_MODELL ?? 'openai/gpt-6.3-astra';
/** Estimate in USD per minute of audio when OpenRouter does not report the cost (Andreas' figure of 2026-12-11: about 0.15 USD per minute). */
export const USD_JE_MINUTE = Number(process.env.DJK_OHR_USD_JE_MINUTE ?? 0.15);

/** Text of a failure that is safe to show: never the request, never the key. */
const sicher = (t: string): string => t.replace(/Bearer\s+\S+/gi, 'Bearer ***').replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-***').slice(0, 300);

export const astraRuf: AstraRuf = async (a, frist) => {
  let key: string;
  try { key = fs.readFileSync(SCHLUESSEL_DATEI, 'utf8').trim(); } catch { throw new Error('no key: the file that astra-ohr reads is missing'); }
  if (key === '') throw new Error('no key: the key file is empty');
  const body = { model: ASTRA_MODELL, messages: [{ role: 'system', content: a.system }, { role: 'user', content: [{ type: 'text', text: a.frage }, { type: 'input_audio', input_audio: { data: a.mp3.toString('base64'), format: 'mp3' } }] }], usage: { include: true } };
  const r = await fetch(ASTRA_URL, { method: 'POST', signal: frist, body: JSON.stringify(body), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'X-Title': 'cypher' } });
  const roh = await r.text();
  return leseAstra(r.status, roh);
};

/** Reads an OpenRouter answer: the text of the first choice and the real cost when the answer carries it. */
export function leseAstra(status: number, roh: string): AstraAntwort {
  let j: Json;
  try { j = JSON.parse(roh) as Json; } catch { throw new Error(`astra answered http ${status} without JSON: ${sicher(roh)}`); }
  const choice = (j.choices as Json[] | undefined)?.[0];
  const inhalt = (choice?.message as Json | undefined)?.content;
  const text = typeof inhalt === 'string' ? inhalt : Array.isArray(inhalt) ? inhalt.map((x) => (typeof x === 'string' ? x : typeof (x as Json)?.text === 'string' ? (x as Json).text : '')).join('') : '';
  if (status >= 400 || text.trim() === '') {
    const f = j.error as Json | undefined;
    throw new Error(`astra http ${status}${typeof f?.message === 'string' ? `: ${sicher(f.message)}` : ' without an answer text'}`);
  }
  const kosten = (j.usage as Json | undefined)?.cost;
  return { text: text.trim(), ...(typeof kosten === 'number' && Number.isFinite(kosten) && kosten >= 0 ? { kosten } : {}), ...(typeof j.model === 'string' ? { modell: j.model } : {}) };
}

// ---------- the studio side ----------

export interface Studio {
  lage(): Promise<Json | null>;
  ansage(): Promise<string | null>;
  ansageSetzen(text: string): Promise<void>;
  mitschnittStand(): Promise<{ laeuft: boolean; dateien: string[] } | null>;
  mitschnittStart(name: string): Promise<{ ok: boolean; text?: string; datei?: string }>;
  /** Ends the recording started under `name`, and only that one. */
  mitschnittStopp(name: string): Promise<void>;
}

const STUDIO_FRIST_MS = 10_000;   // the studio calls of the listener never hang longer than this

export const echtesStudio: Studio = {
  async lage() { const r = await http('GET', '/lage', undefined, false, AbortSignal.timeout(STUDIO_FRIST_MS)).catch(() => null); return r !== null && r.code === 200 ? r.j : null; },
  async ansage() { const r = await http('GET', '/ansage', undefined, false, AbortSignal.timeout(STUDIO_FRIST_MS)).catch(() => null); const a = r?.j.ansage as Json | null | undefined; return r !== null && r.code === 200 && a && typeof a.text === 'string' ? a.text : null; },
  async ansageSetzen(text) { await http('POST', '/ansage', { text }, false, AbortSignal.timeout(STUDIO_FRIST_MS)).catch(() => null); },
  async mitschnittStand() {
    const r = await http('GET', '/mitschnitt/stand', undefined, false, AbortSignal.timeout(STUDIO_FRIST_MS)).catch(() => null);
    if (r === null || r.code !== 200) return null;
    const seg = Array.isArray(r.j.segmente) ? (r.j.segmente as Json[]).map((s) => s.datei).filter((d): d is string => typeof d === 'string') : [];
    return { laeuft: r.j.laeuft === true, dateien: seg.length ? seg : typeof r.j.datei === 'string' ? [r.j.datei] : [] };
  },
  async mitschnittStart(name) {
    const r = await http('POST', '/mitschnitt/start', { name, segment_min: 1 }, false, AbortSignal.timeout(STUDIO_FRIST_MS)).catch((e: Error) => ({ code: 0, j: { text: e.message } as Json }));
    return { ok: r.code === 200, ...(r.code === 200 ? (typeof r.j.datei === 'string' ? { datei: r.j.datei } : {}) : { text: String(r.j.text ?? r.j.fehler ?? `http ${r.code}`) }) };
  },
  async mitschnittStopp(name) { await http('POST', '/mitschnitt/stopp', { name }, false, AbortSignal.timeout(STUDIO_FRIST_MS)).catch(() => null); },
};

// ---------- context and question ----------

const SYSTEM = 'You are an experienced mixing engineer and DJ listening live to the master output of an electronic music studio. You really listen to the excerpt. '
  + 'Answer concretely and briefly (at most 120 words, plain lines, no filler): which elements you hear (kick, bass, hats, pads, leads, voices), levels and masking, groove and energy, and ONE concrete suggestion for the next phrase. '
  + 'Say what you hear, not what the context claims. Use mm:ss positions inside the excerpt where it helps.';

export const FRAGE_STANDARD = 'Listen to this excerpt of the live master. What do you hear, what is wrong or missing, and what is the one thing to change in the next phrase?';

const GERAUSCH = new Set(['uhr', 'ki', 'quittungen', 'decks', 'plaetze', 'studio', 'harmonie']);   // keys that move on every poll or only restate the clock

/** The names of the parts of the studio that differ between two readings of /lage (top-level key, two levels for the mixer). */
export function geaendertSeit(alt: Json | null, neu: Json): string[] {
  if (alt === null) return [];
  const f = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([k]) => !GERAUSCH.has(k)));
  const a = new Map<string, unknown>(), n = new Map<string, unknown>();
  lagePfade(f(alt), '', a); lagePfade(f(neu), '', n);
  const namen = new Set<string>();
  const merke = (k: string): void => { const t = k.split('.'); namen.add(t[0] === 'regler' && t[1] ? t[1].split('/').slice(0, 2).join('/') : t[0]); };
  for (const [k, v] of n) if (!a.has(k) || JSON.stringify(a.get(k)) !== JSON.stringify(v)) merke(k);
  for (const k of a.keys()) if (!n.has(k)) merke(k);
  return [...namen].sort();
}

export function baueKontext(o: { ansage: string | null; lage: Json | null; geaendert: string[] | null }): string {
  const uhr = o.lage?.uhr as Json | undefined;
  const teile = [`section (last announcement of the player): ${o.ansage ?? 'none yet'}`];
  if (uhr) teile.push(`bar ${uhr.takt ?? '?'}, ${uhr.bpm ?? '?'} BPM`);
  teile.push(o.geaendert === null ? 'changes since the last window: unknown (first window)' : `changes since the last window: ${o.geaendert.length ? o.geaendert.slice(0, 12).join(', ') : 'nothing'}`);
  return teile.join('; ');
}

/** Milliseconds from now to the next phrase boundary, from /lage (uhr: beat, naechste_phrase_takt, bpm; taktart); null when the studio does not know it. */
export function msBisPhrase(lage: Json | null): number | null {
  const u = lage?.uhr as Json | undefined;
  if (!u || typeof u.beat !== 'number' || typeof u.naechste_phrase_takt !== 'number' || typeof u.bpm !== 'number' || u.bpm <= 0) return null;
  const proTakt = Array.isArray(lage?.taktart) && typeof (lage!.taktart as number[])[0] === 'number' ? (lage!.taktart as number[])[0] : 4;
  const beats = (u.naechste_phrase_takt - 1) * proTakt - u.beat;
  return beats >= 0 && Number.isFinite(beats) ? beats * 60000 / u.bpm : null;
}

// ---------- the listener ----------

export interface Eintrag { nr: number; zeit: string; takt: number | null; fenster_s: number; kontext: string; antwort?: string; fehler?: string; kosten_usd: number; kosten_quelle: 'openrouter' | 'schaetzung' | 'keine'; dauer_s: number }
export interface OhrOptionen {
  intervallS: number; fensterS: number; budgetUsd: number; frage?: string; spiegeln?: boolean; phrase?: boolean; frageFrist?: number;
}
export interface OhrAbhaengig {
  studio: Studio; astra: AstraRuf; kodiere: (s: Schnitt) => Promise<Buffer>; jetzt: () => number;
  setzeTimer: (f: () => void, ms: number) => unknown; loescheTimer: (t: unknown) => void;
  schneide: (dateien: string[], fensterS: number) => Schnitt | null;
  loescheDatei: (d: string) => void;
}
const STANDARD: OhrAbhaengig = {
  studio: echtesStudio, astra: astraRuf, kodiere: (s) => kodiereMp3(s), jetzt: () => Date.now(),
  setzeTimer: (f, ms) => { const t = setTimeout(f, ms); t.unref?.(); return t; }, loescheTimer: (t) => clearTimeout(t as NodeJS.Timeout),
  schneide: schneideEnde, loescheDatei: (d) => fs.rmSync(d, { force: true }),
};

const MAX_EINTRAEGE = 200, MAX_FEHLER_FOLGE = 3, PHRASE_SPIELRAUM_S = 10;

export class Ohr {
  readonly eintraege: Eintrag[] = [];
  ausgegebenUsd = 0;                  // the whole session of this hand process, across start and stopp
  anfragen = 0; uebersprungen = 0;
  laeuft = false; grund: string | null = null;   // grund: why the listener ended by itself (budget_erreicht, fehler_serie, mitschnitt_fehlt)
  opt: OhrOptionen | null = null;
  private imFlug = false; private timer: unknown = null; private nr = 0; private fehlerFolge = 0;
  private lageAlt: Json | null = null; private letzteAnsage: string | null = null; private spiegel: string | null = null;
  private eigeneAufnahme: string | null = null;   // name of the recording this listener started (and removes again)
  private eigenerOrdner: string | null = null;    // where its files are: they are found there even after somebody else's recording took the recorder
  private geschlossen = new Set<string>();
  private gen = 0;                 // counts start and stopp: a timer of an older session does nothing
  readonly d: OhrAbhaengig;
  private letzteKosten = 0;           // the last real cost: a request is never estimated below what the last one cost
  constructor(d: OhrAbhaengig = STANDARD) { this.d = d; }   // no parameter property: the file runs under node's type stripping

  schaetzungUsd(): number { return Math.max(USD_JE_MINUTE * (this.opt?.fensterS ?? 60) / 60, this.letzteKosten); }

  async start(opt: OhrOptionen): Promise<{ ok: boolean; fehler?: string; text?: string; mitschnitt?: 'vorhanden' | 'eigener' }> {
    if (this.laeuft) return { ok: false, fehler: 'ohr_laeuft', text: 'the ear already runs: ohr stopp first' };
    this.opt = opt; this.grund = null; this.fehlerFolge = 0; this.lageAlt = null; this.letzteAnsage = null; this.spiegel = null;
    if (this.ausgegebenUsd + this.schaetzungUsd() > opt.budgetUsd) return this.beendeMitGrund('budget_erreicht', `the session budget of ${opt.budgetUsd} USD is used up (${this.ausgegebenUsd.toFixed(2)} USD spent); raise budget_usd to go on`);
    const stand = await this.d.studio.mitschnittStand();
    if (stand === null) return { ok: false, fehler: 'studio_nicht_erreichbar', text: 'the page server did not answer /mitschnitt/stand' };
    let mitschnitt: 'vorhanden' | 'eigener' = 'vorhanden';
    if (!stand.laeuft) {
      const name = `ohr-${new Date(this.d.jetzt()).toISOString().slice(0, 19).replace(/[-:T]/g, '')}`;
      const r = await this.d.studio.mitschnittStart(name);
      if (!r.ok) return { ok: false, fehler: 'mitschnitt_start', text: `the studio recorder did not start: ${r.text ?? 'unknown'}` };
      this.eigeneAufnahme = name; this.eigenerOrdner = r.datei ? path.dirname(r.datei) : null; mitschnitt = 'eigener';
    }
    this.laeuft = true; this.gen++;
    this.plane(mitschnitt === 'vorhanden' ? 1000 : Math.min(opt.fensterS, opt.intervallS) * 1000);   // an own recording needs a window of audio first
    return { ok: true, mitschnitt };
  }

  async stopp(): Promise<{ ok: boolean; war: boolean }> {
    const war = this.laeuft;
    this.laeuft = false; this.gen++;
    if (this.timer !== null) { this.d.loescheTimer(this.timer); this.timer = null; }
    await this.raeumeAufnahme();
    return { ok: true, war };
  }

  private async beendeMitGrund(grund: string, text: string): Promise<{ ok: false; fehler: string; text: string }> {
    this.grund = grund; this.laeuft = false; this.gen++;
    if (this.timer !== null) { this.d.loescheTimer(this.timer); this.timer = null; }
    await this.raeumeAufnahme();
    return { ok: false, fehler: grund, text };
  }

  private raeumung: Promise<void> = Promise.resolve();   // the clean-up under way: a second caller (a second end signal) waits for it too

  private raeumeAufnahme(): Promise<void> {
    const name = this.eigeneAufnahme;
    if (name === null) return this.raeumung;
    this.eigeneAufnahme = null;
    return (this.raeumung = this.entferneAufnahme(name));
  }

  private async entferneAufnahme(name: string): Promise<void> {
    const stand = await this.d.studio.mitschnittStand().catch(() => null);
    const dateien = stand?.dateien ?? [];
    // stop the recorder only while it still records this listener's file: the human may have stopped it and started another one
    if (stand?.laeuft === true && dateien.some((f) => path.basename(f).startsWith(name))) await this.d.studio.mitschnittStopp(name).catch(() => null);
    // only the files of this listener's own recording: the WAV files and what the recorder writes beside them
    const weg = new Set<string>();
    for (const f of dateien) if (path.basename(f).startsWith(name)) { weg.add(f); weg.add(`${f}.json`); weg.add(`${f}.log`); weg.add(path.join(path.dirname(f), `${name}.segmente.json`)); weg.add(path.join(path.dirname(f), `${name}.wav.json`)); weg.add(path.join(path.dirname(f), `${name}.wav.log`)); weg.add(`${f}.start.json`); weg.add(path.join(path.dirname(f), `${name}.wav.start.json`)); }
    // the stand no longer names them once another recording runs: the folder does
    if (this.eigenerOrdner !== null) {
      let namen: string[] = [];
      try { namen = fs.readdirSync(this.eigenerOrdner); } catch { /* folder gone */ }
      for (const n of namen) if (n.startsWith(`${name}.`) || n.startsWith(`${name}-`)) weg.add(path.join(this.eigenerOrdner, n));
    }
    for (const f of weg) { try { this.d.loescheDatei(f); } catch { /* gone already */ } }
    this.geschlossen.clear();
  }

  private plane(ms: number): void {
    if (!this.laeuft) return;
    const gen = this.gen;
    // the next cycle is planned when this one starts, so the period is intervall_s and not intervall_s plus the duration of the request
    this.timer = this.d.setzeTimer(() => { this.timer = null; if (gen !== this.gen) return; this.plane((this.opt?.intervallS ?? 60) * 1000); void this.tick(); }, ms);
  }

  /** One cycle: wait for a phrase boundary when it is near, cut, ask. Returns the new entry, or null when nothing was asked (busy, silent, budget). */
  async tick(): Promise<Eintrag | null> {
    const opt = this.opt;
    if (!this.laeuft || opt === null) return null;
    if (this.imFlug) { this.uebersprungen++; return null; }
    this.imFlug = true;
    try {
      if (this.ausgegebenUsd + this.schaetzungUsd() > opt.budgetUsd) { await this.beendeMitGrund('budget_erreicht', 'budget reached'); return null; }
      const lage = await this.d.studio.lage();
      if (opt.phrase !== false) {
        const bis = msBisPhrase(lage);
        if (bis !== null && bis > 200 && bis <= PHRASE_SPIELRAUM_S * 1000 && bis < opt.intervallS * 250) await new Promise<void>((ok) => { this.d.setzeTimer(ok, bis); });   // the window then ends on the phrase boundary
        if (!this.laeuft) return null;
      }
      const stand = await this.d.studio.mitschnittStand();
      if (stand === null || !stand.laeuft || stand.dateien.length === 0) { await this.beendeMitGrund('mitschnitt_fehlt', 'the studio recording is gone'); return null; }
      // a set recorded over this listener's own recording (the REC key, rec start): its files go, the listening goes on on the new one
      if (this.eigeneAufnahme !== null && !stand.dateien.some((f) => path.basename(f).startsWith(this.eigeneAufnahme!))) await this.raeumeAufnahme();
      this.raeumeGeschlossene(stand.dateien);
      const schnitt = this.d.schneide(stand.dateien, opt.fensterS);
      if (schnitt === null || schnitt.sekunden < Math.min(5, opt.fensterS)) { this.uebersprungen++; return null; }   // not enough recorded yet
      const spitze = spitzeDb(schnitt);
      if (spitze !== null && spitze < -70) { this.uebersprungen++; return null; }   // silence is not sent
      const lage2 = await this.d.studio.lage() ?? lage;
      const roh = await this.d.studio.ansage();
      if (roh !== null && roh !== this.spiegel) this.letzteAnsage = roh;   // the line this listener mirrored is not the player's section
      const kontext = baueKontext({ ansage: this.letzteAnsage, lage: lage2, geaendert: this.lageAlt === null || lage2 === null ? null : geaendertSeit(this.lageAlt, lage2) });
      if (lage2 !== null) this.lageAlt = lage2;
      const frage = `${opt.frage ?? FRAGE_STANDARD}\n\nThe excerpt is the last ${Math.round(schnitt.sekunden)} seconds. Context from the player: ${kontext}.`;
      const t0 = this.d.jetzt();
      const e: Eintrag = { nr: ++this.nr, zeit: new Date(t0).toISOString(), takt: typeof (lage2?.uhr as Json | undefined)?.takt === 'number' ? (lage2!.uhr as Json).takt as number : null,
        fenster_s: Math.round(schnitt.sekunden), kontext, kosten_usd: 0, kosten_quelle: 'keine', dauer_s: 0 };
      this.anfragen++;
      const schaetzung = USD_JE_MINUTE * schnitt.sekunden / 60;
      const frist = new AbortController();
      const fristTimer = this.d.setzeTimer(() => frist.abort(), (opt.frageFrist ?? 90) * 1000);
      try {
        const mp3 = await this.d.kodiere(schnitt);
        const a = await this.d.astra({ mp3, frage, system: SYSTEM }, frist.signal);
        e.antwort = a.text.slice(0, 4000);
        e.kosten_usd = a.kosten ?? schaetzung; e.kosten_quelle = a.kosten !== undefined ? 'openrouter' : 'schaetzung';
        this.fehlerFolge = 0;
      } catch (err) {
        const abgebrochen = frist.signal.aborted;
        e.fehler = abgebrochen ? 'timeout: Astra did not answer in time' : sicher((err as Error).message);
        if (abgebrochen) { e.kosten_usd = schaetzung; e.kosten_quelle = 'schaetzung'; }   // an aborted request may still be billed: count the estimate
        this.fehlerFolge++;
      } finally { this.d.loescheTimer(fristTimer); }
      e.dauer_s = Math.round((this.d.jetzt() - t0) / 100) / 10;
      this.ausgegebenUsd += e.kosten_usd; if (e.kosten_quelle === 'openrouter') this.letzteKosten = e.kosten_usd;
      this.eintraege.push(e); if (this.eintraege.length > MAX_EINTRAEGE) this.eintraege.shift();
      if (e.antwort !== undefined && opt.spiegeln === true) {
        const zeile = `Astra: ${e.antwort.split('\n').find((z) => z.trim() !== '')?.trim() ?? ''}`.slice(0, 300);
        this.spiegel = zeile; await this.d.studio.ansageSetzen(zeile);
      }
      if (this.fehlerFolge >= MAX_FEHLER_FOLGE) await this.beendeMitGrund('fehler_serie', `${MAX_FEHLER_FOLGE} requests in a row failed`);
      return e;
    } finally { this.imFlug = false; }
  }

  /** A recording of this listener's own keeps the files a window needs (fenster_s / 60 rounded up, plus the open one): the rest is older than any window. */
  private raeumeGeschlossene(dateien: string[]): void {
    if (this.eigeneAufnahme === null) return;
    const behalte = Math.ceil((this.opt?.fensterS ?? 60) / 60) + 1;   // files of 1 minute: the window plus the open one
    const alt = dateien.slice(0, -behalte).filter((f) => path.basename(f).startsWith(this.eigeneAufnahme!));
    for (const f of alt) { try { this.d.loescheDatei(f); this.geschlossen.add(f); } catch { /* gone already */ } }
  }

  lesen(seit = 0): Json {
    const neu = this.eintraege.filter((e) => e.nr > seit);
    return { laeuft: this.laeuft, ...(this.grund !== null ? { beendet_wegen: this.grund } : {}), letzte_nr: this.nr, eintraege: neu.slice(-20),
      ...(neu.length > 20 ? { aeltere_ausgelassen: neu.length - 20 } : {}),
      anfragen: this.anfragen, uebersprungen: this.uebersprungen, ausgegeben_usd: Math.round(this.ausgegebenUsd * 1000) / 1000,
      ...(this.opt ? { budget_usd: this.opt.budgetUsd, intervall_s: this.opt.intervallS, fenster_s: this.opt.fensterS } : {}) };
  }
}

// ---------- the tool ----------

export const OHR = new Ohr();

/** The call of the tool against a listener (the instance is a parameter so a test can bring its own). */
export async function ohrLauf(ohr: Ohr, p: Json): Promise<{ code: number; j: Json }> {
  const aktion = typeof p.aktion === 'string' ? p.aktion : 'lesen';
  if (aktion === 'stopp') { const r = await ohr.stopp(); const { eintraege: _e, ...rest } = ohr.lesen(0); return { code: 200, j: { ...r, ...rest } }; }
  if (aktion === 'lesen') return { code: 200, j: ohr.lesen(typeof p.seit === 'number' ? p.seit : 0) };
  if (aktion !== 'start') return { code: 400, j: { fehler: 'aktion_unbekannt', text: 'aktion must be one of start, stopp, lesen' } };
  // the MCP layer checks no ranges: the limits promised in the tool text are enforced here
  const klemme = (v: unknown, std: number, lo: number, hi: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : std);
  const intervallS = klemme(p.intervall_s, 60, 20, 600), fensterS = klemme(p.fenster_s, 60, 10, 180);
  const budgetUsd = klemme(p.budget_usd, 3, 0.2, 10);
  const r = await ohr.start({ intervallS, fensterS, budgetUsd, ...(typeof p.frage === 'string' && p.frage.trim() !== '' ? { frage: p.frage.trim() } : {}), spiegeln: p.spiegeln === true, phrase: p.phrase !== false });
  return r.ok ? { code: 200, j: { ok: true, mitschnitt: r.mitschnitt, intervall_s: intervallS, fenster_s: fensterS, budget_usd: budgetUsd, ausgegeben_usd: Math.round(ohr.ausgegebenUsd * 1000) / 1000 } }
    : { code: r.fehler === 'ohr_laeuft' || r.fehler === 'budget_erreicht' ? 409 : 503, j: { fehler: r.fehler, text: r.text } };
}

export const WERKZEUGE_OHR: Werkzeug[] = [
  { name: 'ohr',
    description: 'Astra listens live: a background listener cuts the last fenster_s seconds of the studio master every intervall_s seconds (at the next phrase boundary when it is within 10 s), asks the audio model Astra a short question with context (the last announcement as the section, bar and tempo, what changed since the last window) and stores the answer in a timeline. Values outside the ranges are clamped. Costs money: estimated 0.15 USD per minute of audio (real requests cost about 0.02). '
      + 'aktion start {intervall_s?: 20 to 600, default 60; fenster_s?: 10 to 180, default 60; budget_usd?: 0.2 to 10, default 3, the cap for the whole session of this hand (spent money counts across start and stopp); frage?: your own question instead of the standard one; spiegeln?: true shows the first line of every answer as an announcement line "Astra: ..." on the studio page; phrase?: false turns the phrase alignment off}. '
      + 'It reuses the studio recording when one runs (REC MIX); if none runs it starts its own (ohr-<time>, removed again at stopp; the page shows it as EAR, not REC; a real recording start takes the recorder from it and the ear listens on that one). Answers {ok, mitschnitt: vorhanden | eigener}. '
      + 'aktion lesen {seit?} (the default) answers {laeuft, beendet_wegen?, letzte_nr, eintraege: [{nr, zeit, takt, fenster_s, kontext, antwort | fehler, kosten_usd, kosten_quelle: openrouter | schaetzung, dauer_s}], anfragen, uebersprungen, ausgegeben_usd, budget_usd}; seit = the letzte_nr of your last read returns only the newer entries. '
      + 'aktion stopp ends the listener (and its own recording). Never more than one request in flight; a silent window is not sent; the listener ends by itself with beendet_wegen budget_erreicht (the next request would pass the cap), fehler_serie (3 failures in a row) or mitschnitt_fehlt. '
      + 'Astra\'s answer is a heard starting value, not a verdict: measure (pegel, spektrum) before you say how it sounds, change one element at the next phrase, and the human\'s ear decides.',
    inputSchema: { type: 'object', properties: {
      aktion: { type: 'string', enum: ['start', 'stopp', 'lesen'] },
      intervall_s: { type: 'number', minimum: 20, maximum: 600 }, fenster_s: { type: 'number', minimum: 10, maximum: 180 },
      budget_usd: { type: 'number', minimum: 0.2, maximum: 10 }, frage: { type: 'string', maxLength: 500 },
      spiegeln: { type: 'boolean' }, phrase: { type: 'boolean' }, seit: { type: 'integer', minimum: 0 } } },
    aktion: (p) => (typeof p.aktion === 'string' ? p.aktion : 'lesen'),
    lauf: (p) => ohrLauf(OHR, p) },
];
