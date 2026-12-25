// The sender of the live-streaming feature: owns the tap process, one ffmpeg encoder per distinct profile and one source client per target.
// Tap bytes (float32 stereo) go to every running encoder, encoder bytes go to every live client of that profile. The sender writes the state file
// (about once a second and at every change) and reads the control file once a second. A target that fails stops alone; the sender ends when no
// target is left, when an encoder dies or when the tap ends. Passwords come from `geheim`, live only in the clients and never reach a state, a
// reason detail or an event (every outgoing text passes `schwaerze`).
// Titles: `titel.json` (written by the page server's observer) is read at every tick, throttled, and sent to every live target that can take titles; the
// last title is sent again whenever a target (re)connects (`nachLive`). An Ogg Opus mount takes no title call: a new title replaces the profile's encoder by
// one with the new tags and its Ogg stream is appended to the same connections (chained Ogg, `tausche`).
// Reconnect: a target that was live in this run and loses its connection (or fails to get it back) goes `reconnecting` and retries with the backoff of
// `Rueckweg`; refused credentials and a first connect that fails stay `failed`. While the tap waits for the studio the sender feeds digital silence into the
// encoders, so the connections stay up (`waiting_for_studio`); after the wait limit the broadcast ends.
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { ffmpegDa, starteEncoder } from './encoder.ts';
import type { EncoderProzess } from './encoder.ts';
import type { GeheimSchluessel } from './geheimnisse.ts';
import { QuellFehler, liesHoerer, versucheTitelIcecast } from './icecast.ts';
import type { AdminZugang, Quelle, QuellOptionen, TitelErgebnis } from './icecast.ts';
import { MAX_PROFILE, pruefeProfilZahl, profilSchluessel } from './profile.ts';
import { macheQuelle } from './source.ts';
import type { Profil } from './profile.ts';
import { schwaerze } from './schwaerze.ts';
import { liesHoererShoutcast, setzeTitelShoutcast } from './shoutcast.ts';
import { istAktiv, schreibeStand } from './state.ts';
import type { SendungStand, ZielStand } from './state.ts';
import { TITEL_MAX, TitelDrossel, bereinigeTitel, kuerzeAufBytes } from './titel.ts';
import type { Ziel } from './target.ts';

export interface SenderOptionen {
  ziele: Ziel[];
  geheim: (s: GeheimSchluessel) => string | null;
  abgriff: { programm: string; args: string[] };
  ffmpeg: string;
  standDatei: string;
  steuerDatei: string;
  titelDatei: string;
  jetzt?: () => number;
  /** Interval of the state write and the control file read (default 1000 ms); tests shorten it. */
  takt?: number;
  /** Timings handed to every source client (tests shorten the status line wait). */
  quellOptionen?: QuellOptionen;
  /** Shortest time between two title updates (default 5000 ms, also the pause between the retries of a failed update); tests shorten it. */
  titelAbstandMs?: number;
  /** Backoff steps in seconds (default 1, 2, 4, 8, 16, 30); tests shorten them. */
  rueckStufen?: number[];
  /** Random source of the backoff jitter, a value in [0, 1) (default `Math.random`). */
  zufall?: () => number;
  /** How long the broadcast waits for the studio before it ends (default 10 minutes). */
  studioWarteMs?: number;
  /** How long after the loss of a live connection a taken mount (403) is retried (default 90 seconds). */
  mountBelegtMs?: number;
  /** How long a connection must hold before the backoff starts again from its first step (default 60 seconds). */
  stabilMs?: number;
  /** Interval of the status poll (listeners from the server's statistics, default 15 seconds); tests shorten it. */
  statusMs?: number;
  /** Window of the measured bitrate (default 10 seconds); tests shorten it. */
  bitrateFensterMs?: number;
  /** A connection with more than this much audio queued on our side is given up and made anew (default 10 seconds); tests shorten it. */
  stauSekunden?: number;
}

/** A refusal at start (before any process or socket exists) or a reason the sender ended with. */
export class SendungFehler extends Error {
  readonly grund: string;
  readonly detail?: string;
  constructor(grund: string, detail?: string) {
    super(detail === undefined ? grund : `${grund}: ${detail}`);
    this.name = 'SendungFehler';
    this.grund = grund;
    if (detail !== undefined) this.detail = detail;
  }
}

const TAKT_MS = 1000;
const STOPP_FRIST_MS = 2000;
/** Encoder input that is not consumed (two seconds of float32 stereo at 48 kHz) is dropped instead of queued: the stream stays live. */
const EINGANG_MAX_BYTES = 2 * 48000 * 8;
const ABBRUCH_ZEITEN_MAX = 10;
const STILLE_DB = -200;
const TITEL_ABSTAND_MS = 5000;
/** A title update that failed on the connection (timeout, reset) is tried again at the next window, this often at most per title and target. */
const TITEL_VERSUCHE_MAX = 3;
/** Icecast keeps the old source on the mount until its source timeout, so the first reconnects often meet a 403: retried this long after the loss. */
const MOUNT_BELEGT_MS = 90_000;
/** The tap waits for the studio this long (measured from its `warte` line), then the broadcast ends. */
const STUDIO_WARTE_MS = 10 * 60_000;
/** A connection that holds this long is stable: the backoff starts from its first step again. */
const STABIL_MS = 60_000;
/** Digital silence for the encoders while the studio is awaited: 20 ms blocks of float32 stereo at 48 kHz. */
const STILLE_FRAMES = 960;
const STILLE_RATE = 48000;
const STILLE_MAX_BLOECKE = 50;
/** The encoded bytes a target holds back while it has no connection: two seconds, by the profile's bitrate. */
const PUFFER_SEKUNDEN = 2;
/** A server that takes nothing for this much audio (the network gone without a reset) counts as lost: TCP alone gives up only after many minutes. */
const STAU_SEKUNDEN = 10;
/** Status poll of a live target (listeners) and the window of the measured bitrate. */
const STATUS_MS = 15_000;
const BITRATE_FENSTER_MS = 10_000;
/** A bitrate is read only after this much time of a connection, so the first chunks do not show a rate of a fraction of a second. */
const BITRATE_MIN_MS = 1000;
/** The old Opus encoder of a title change may run beside the new one this long to flush its tail; after that it is killed. */
const TAUSCH_UEBERLAPP_MS = 1000;
/** Failures of a connection that was live in this run that are retried with the backoff. */
const WIEDERHOLBAR = new Set(['quelle_nicht_erreichbar', 'quelle_zeitueberschreitung', 'quelle_server_fehler']);

const rund1 = (x: number): number => Math.round(x * 10) / 10;

/** The delays between reconnect tries: the steps in seconds, each with plus or minus 20 percent jitter, the last step repeating. `stabil()` starts over. */
export class Rueckweg {
  private n = 0;
  private readonly stufen: number[];
  private readonly zufall: () => number;
  constructor(stufen: number[] = [1, 2, 4, 8, 16, 30], zufall: () => number = Math.random) {
    this.stufen = stufen;
    this.zufall = zufall;
  }

  /** The next delay in milliseconds. */
  naechste(): number {
    const s = this.stufen[Math.min(this.n, this.stufen.length - 1)]!;
    this.n += 1;
    return Math.round(s * 1000 * (0.8 + 0.4 * this.zufall()));
  }

  /** The connection held long enough: the next outage starts at the first step. */
  stabil(): void { this.n = 0; }
}

/**
 * The measured bitrate of a target: encoded bytes that left its connection's queue over a sliding window, in kbit/s. The clock is passed in, so a test runs it
 * with fake time. Until the window has filled, the elapsed time counts instead of the full window; under one second there is no reading.
 */
export class Bitrate {
  private proben: { t: number; bytes: number }[] = [];
  private start: number | null = null;
  private readonly fensterMs: number;
  constructor(fensterMs: number = BITRATE_FENSTER_MS) { this.fensterMs = fensterMs; }

  /** A new connection: the window starts empty at `jetzt`. */
  beginne(jetzt: number): void {
    this.proben = [];
    this.start = jetzt;
  }

  zaehle(bytes: number, jetzt: number): void {
    if (this.start === null) this.start = jetzt;
    this.proben.push({ t: jetzt, bytes });
    const grenze = jetzt - this.fensterMs;
    let weg = 0;
    while (weg < this.proben.length && this.proben[weg]!.t <= grenze) weg += 1;
    if (weg > 0) this.proben.splice(0, weg);
  }

  /** kbit/s over the window ending at `jetzt` (one decimal); undefined before a second of data. */
  kbitS(jetzt: number): number | undefined {
    if (this.start === null) return undefined;
    const spanne = Math.min(this.fensterMs, jetzt - this.start);
    if (spanne < BITRATE_MIN_MS) return undefined;
    const grenze = jetzt - this.fensterMs;
    let bytes = 0;
    for (const p of this.proben) if (p.t > grenze && p.t <= jetzt) bytes += p.bytes;
    return rund1((bytes * 8) / spanne);       // bits per millisecond are kbit/s
  }
}

/** Encoded bytes of a target without a connection: the newest `bytesMax` bytes are kept, older ones are dropped, so a reconnect continues live. */
export class AusgangsPuffer {
  private teile: Buffer[] = [];
  private bytes = 0;
  private readonly bytesMax: number;
  constructor(bytesMax: number) { this.bytesMax = bytesMax; }

  get groesse(): number { return this.bytes; }
  /** Whether bytes were dropped since the last `nimm`: what is held is then not a whole stream any more. */
  verworfen = false;

  schiebe(daten: Buffer): void {
    this.teile.push(daten);
    this.bytes += daten.length;
    while (this.bytes > this.bytesMax) {
      this.verworfen = true;
      const erstes = this.teile[0]!;
      const zuviel = this.bytes - this.bytesMax;
      if (erstes.length <= zuviel) { this.teile.shift(); this.bytes -= erstes.length; } else { this.teile[0] = erstes.subarray(zuviel); this.bytes -= zuviel; }
    }
  }

  /** Everything held, oldest first; the queue is empty afterwards. */
  nimm(): Buffer {
    const aus = Buffer.concat(this.teile);
    this.teile = [];
    this.bytes = 0;
    this.verworfen = false;
    return aus;
  }
}

interface ZielIntern {
  ziel: Ziel;
  profil: string;
  stand: ZielStand;
  quelle: Quelle | null;
  /** Whether the server takes title updates: unknown until the first answer, `nein` after a refusal (and always for Ogg Opus). */
  titelStatus: 'unbekannt' | 'ja' | 'nein';
  /** The account that worked last (tried first next time). */
  titelKonto: 'quelle' | 'admin' | null;
  titelFlug: boolean;
  /** The title that arrived while an update was in flight (the newest one wins). */
  titelAusstehend: string | null;
  /** The title this target was last offered, so the tick does not send the same text twice. */
  titelAngeboten: string | null;
  /** A title that failed on the connection and waits for its next window. */
  titelOffen: string | null;
  titelVersuche: number;
  titelLetzterMs: number;
  /** The target was live at least once in this run (decides whether a failed connect is retried). */
  warLive: boolean;
  rueck: Rueckweg;
  /** The pending reconnect try. */
  timer: NodeJS.Timeout | null;
  /** When the live connection was lost (the window of the 403 retries counts from here), null while connected. */
  verlustMs: number | null;
  liveSeitMs: number;
  stabilGemeldet: boolean;
  puffer: AusgangsPuffer;
  /** Opus: takes no encoder bytes until the replacement encoder's stream follows, which starts with the header pages. */
  wartetAufKopf: boolean;
  bitrate: Bitrate;
  /** Audio bytes written to the current connection, and how many of them the bitrate has counted as gone. */
  geschrieben: number;
  abgeflossen: number;
  /** When the status was asked last (0: at the next tick) and whether an answer is still on its way. */
  statusLetzterMs: number;
  statusFlug: boolean;
}
interface EncoderIntern {
  profil: Profil;
  schluessel: string;
  proz: EncoderProzess;
  absichtlich: boolean;
  zustand: 'laeuft' | 'ende';
  /** The title the encoder carries in its Ogg Opus tags (Opus only). */
  titel?: string;
  /** Output of a replacement encoder that waits until the old stream has ended, so the Ogg links reach the connections in order; null otherwise. */
  halte: Buffer[] | null;
}

export class Sender extends EventEmitter {
  private readonly o: SenderOptionen;
  private readonly jetzt: () => number;
  private readonly ziele = new Map<string, ZielIntern>();
  private readonly encoder = new Map<string, EncoderIntern>();
  private tap: ChildProcess | null = null;
  private tapZu: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private gestartet = false;
  private beendet: Promise<void> | null = null;
  private fehler: { grund: string; detail?: string } | null = null;
  private seit: string | undefined;
  private abgriff: SendungStand['abgriff'] = { zustand: 'liest', luecken: 0, spruenge: 0 };
  private lueckenFrames = 0;
  private spitze = 0;
  private pegelDb: number | undefined;
  private rest: Buffer = Buffer.alloc(0);
  private titel: string | null = null;
  private titelRoh = '';
  private readonly drossel: TitelDrossel;
  private stilleTimer: NodeJS.Timeout | null = null;
  private studioTimer: NodeJS.Timeout | null = null;
  /** Opus profiles whose encoder is being replaced, with the newest title that arrived meanwhile (null: none). */
  private readonly tauschLauf = new Map<string, string | null>();
  /** Replaced encoders that are still flushing their tail. */
  private readonly alteEncoder = new Set<EncoderIntern>();

  constructor(o: SenderOptionen) {
    super();
    this.o = o;
    this.jetzt = o.jetzt ?? Date.now;
    this.drossel = new TitelDrossel(o.titelAbstandMs ?? TITEL_ABSTAND_MS, this.jetzt);
  }

  private geheimeCache: { geheim: string[]; benutzer: string[] } | null = null;

  /** The secrets of every target and kind, and the user names that go with them (read once: they do not change during a run). */
  private geheimliste(): { geheim: string[]; benutzer: string[] } {
    if (this.geheimeCache === null) {
      const geheim: string[] = [];
      const benutzer: string[] = [];
      for (const z of this.o.ziele) {
        for (const art of ['quelle', 'admin'] as const) {
          const pw = this.o.geheim({ ziel: z.name, art });
          if (pw !== null && pw !== '') geheim.push(pw);
        }
        benutzer.push(z.quell_benutzer ?? 'source', z.admin_benutzer ?? 'admin');
      }
      this.geheimeCache = { geheim, benutzer };
    }
    return this.geheimeCache;
  }

  /** Every text on its way out (state, reason detail, event) passes this: no secret in any form, no `pass=` value. */
  private rein(text: string): string {
    const g = this.geheimliste();
    return schwaerze(text, g.geheim, g.benutzer);
  }

  /** Check, then start tap, encoders and clients. Resolves once everything is launched; the targets connect on their own (see the state file). */
  async start(): Promise<void> {
    if (this.gestartet) throw new Error('Sender starts once');
    this.gestartet = true;
    // Checks that need no connection come first: nothing is started when one of them fails.
    if (this.o.ziele.length === 0) throw new SendungFehler('sendung_kein_ziel');
    for (const z of this.o.ziele) {
      // Shoutcast v1 carries no Ogg (the target check at save time says the same; a hand-edited file must not get past it)
      if (z.typ === 'shoutcast' && z.profil.format === 'opus') {
        throw new SendungFehler('ziel_format_nicht_moeglich', `${z.name}: Shoutcast does not carry Opus`);
      }
    }
    const zahl = pruefeProfilZahl(this.o.ziele.map((z) => z.profil));
    if (!zahl.ok) throw new SendungFehler(zahl.grund, zahl.detail);
    for (const z of this.o.ziele) {
      const pw = this.o.geheim({ ziel: z.name, art: 'quelle' });
      if (pw === null || pw === '') throw new SendungFehler('ziel_passwort_fehlt', z.name);
      if (z.typ === 'shoutcast' && pw.includes(':')) throw new SendungFehler('ziel_passwort_doppelpunkt', z.name);
    }
    if (!(await ffmpegDa(this.o.ffmpeg))) throw new SendungFehler('sendung_encoder_fehlt');
    if (this.beendet !== null) return;                // stopp() came in while the encoder program was checked

    fs.rmSync(this.o.steuerDatei, { force: true });   // a stop request of an earlier run must not stop this one
    this.seit = new Date(this.jetzt()).toISOString();
    for (const z of this.o.ziele) {
      this.ziele.set(z.name, {
        ziel: z, profil: profilSchluessel(z.profil), quelle: null,
        stand: { zustand: 'connecting', seit: this.seit, abbrueche: 0, abbruch_zeiten: [], titel_moeglich: z.profil.format === 'opus' },
        // Ogg Opus mounts refuse URL updates: their titles travel as chained Ogg streams (`tausche`), so the call is never made (`sendeTitel`).
        titelStatus: z.profil.format === 'opus' ? 'nein' : 'unbekannt', titelKonto: null, titelFlug: false, titelAusstehend: null,
        titelAngeboten: null, titelOffen: null, titelVersuche: 0, titelLetzterMs: 0,
        warLive: false, rueck: new Rueckweg(this.o.rueckStufen, this.o.zufall), timer: null, verlustMs: null, liveSeitMs: 0, stabilGemeldet: false,
        wartetAufKopf: false,
        puffer: new AusgangsPuffer(Math.round(((z.profil.kbit * 1000) / 8) * PUFFER_SEKUNDEN)),
        bitrate: new Bitrate(this.o.bitrateFensterMs), geschrieben: 0, abgeflossen: 0, statusLetzterMs: 0, statusFlug: false,
      });
    }
    this.liesTitel();                                 // before the encoders: an Ogg Opus encoder carries the title of the start as its static title
    for (const z of this.o.ziele) {
      const k = profilSchluessel(z.profil);
      if (!this.encoder.has(k)) this.starteEncoder(k, z.profil, this.statischerTitel(z));
      if (z.profil.format === 'opus' && this.titel !== null) this.ziele.get(z.name)!.stand.titel = this.titel;
    }
    this.starteTap();
    for (const z of this.ziele.values()) this.verbinde(z);
    this.schreibe();
    this.timer = setInterval(() => this.tick(), this.o.takt ?? TAKT_MS);
  }

  /** End the broadcast. Without a reason it is a clean stop; with one the reason is recorded in `beendet`. Safe to call at any time, more than once. */
  stopp(grund?: string): Promise<void> {
    if (!this.gestartet) return Promise.resolve();
    return this.ende(grund === undefined ? null : { grund });
  }

  /**
   * The title an Ogg Opus stream carries from its start (Opus mounts refuse URL updates): the title the observer announced, else the stream name of
   * the first target of the profile, else its name. MP3 and AAC need none, their titles travel by the admin call.
   */
  private statischerTitel(z: Ziel): string | undefined {
    if (z.profil.format !== 'opus') return undefined;
    return this.titel ?? z.stream_name ?? z.name;
  }

  private starteEncoder(schluessel: string, profil: Profil, titel?: string, halten = false): EncoderIntern {
    const proz = starteEncoder(profil, titel === undefined ? { ffmpeg: this.o.ffmpeg } : { ffmpeg: this.o.ffmpeg, titel });
    const e: EncoderIntern = {
      profil, schluessel, proz, absichtlich: false, zustand: 'laeuft', halte: halten ? [] : null, ...(titel === undefined ? {} : { titel }),
    };
    this.encoder.set(schluessel, e);
    proz.ausgang.on('data', (buf: Buffer) => {
      if (e.halte !== null) e.halte.push(buf);
      else this.anZiele(schluessel, buf);
    });
    void proz.ende.then((r) => {
      e.zustand = 'ende';
      if (e.absichtlich || this.beendet !== null) return;
      void this.ende({ grund: 'sendung_encoder_abgebrochen', detail: this.rein(r.letzteZeile).slice(0, 200) || `exit ${String(r.code)}` });
    });
    return e;
  }

  /** Encoded bytes to every target of the profile: onto its connection, or into its short buffer while it has none. */
  private anZiele(schluessel: string, buf: Buffer): void {
    for (const z of this.ziele.values()) {
      if (z.profil !== schluessel || z.wartetAufKopf) continue;
      if (z.quelle !== null && this.verbunden(z)) this.sende(z, z.quelle, buf);
      else if (istAktiv(z.stand.zustand)) z.puffer.schiebe(buf);       // no connection yet or any more: at most two seconds are held for it
    }
  }

  private sende(z: ZielIntern, q: Quelle, buf: Buffer): void {
    q.schreibe(buf);
    z.geschrieben += buf.length;
    const stau = q.ausstehend();
    const weg = z.geschrieben - stau;                                  // only what left our queue counts as sent
    z.bitrate.zaehle(Math.max(0, weg - z.abgeflossen), this.jetzt());
    z.abgeflossen = Math.max(z.abgeflossen, weg);
    if (stau <= z.ziel.profil.kbit * 125 * (this.o.stauSekunden ?? STAU_SEKUNDEN)) return;
    z.quelle = null;                                                   // first: its own close is then no second loss
    q.schliesse();
    this.verloren(z, new QuellFehler('quelle_nicht_erreichbar', 'the server takes no data'));
  }

  /** A live connection is gone: counted as a dropout, then retried or given up. */
  private verloren(z: ZielIntern, f: QuellFehler): void {
    z.quelle = null;
    z.stand.abbrueche += 1;
    z.stand.abbruch_zeiten = [...z.stand.abbruch_zeiten, new Date(this.jetzt()).toISOString()].slice(-ABBRUCH_ZEITEN_MAX);
    z.verlustMs = this.jetzt();
    this.nachFehler(z, f);
  }

  /**
   * A new title for an Ogg Opus profile: the encoder is replaced by one with the new tags. From this moment the new process gets the PCM (what arrives
   * while it starts is queued on its input, at most two seconds), the old one gets its input closed and flushes its tail, and the new one's bytes wait
   * until the old stream has ended; then they follow on the same connections, a chained Ogg stream. The overlap is at most one second.
   * `erzwungen` replaces the encoder although the title is the same: a new connection needs the header pages (`verbinde`).
   */
  private tausche(schluessel: string, titel: string, erzwungen = false): void {
    const alt = this.encoder.get(schluessel);
    if (alt === undefined || alt.absichtlich || this.beendet !== null) return;
    if (this.tauschLauf.has(schluessel)) { this.tauschLauf.set(schluessel, titel); return; }
    if (!erzwungen && alt.titel === titel) { this.meldeOpusTitel(schluessel, titel); return; }
    this.tauschLauf.set(schluessel, null);
    const neu = this.starteEncoder(schluessel, alt.profil, titel, true);
    alt.absichtlich = true;                           // its end is no failure
    this.alteEncoder.add(alt);
    void alt.proz.beende(TAUSCH_UEBERLAPP_MS).then(() => {
      this.alteEncoder.delete(alt);
      alt.zustand = 'ende';
      const gehalten = neu.halte ?? [];
      neu.halte = null;
      if (this.beendet === null && !neu.absichtlich) {
        for (const z of this.ziele.values()) if (z.profil === schluessel) z.wartetAufKopf = false;
        for (const b of gehalten) this.anZiele(schluessel, b);
        if (!erzwungen || this.titel !== null) this.meldeOpusTitel(schluessel, titel);   // without a title the tags hold the stream name
      }
      const weiter = this.tauschLauf.get(schluessel) ?? null;
      this.tauschLauf.delete(schluessel);
      if (weiter !== null && weiter !== titel) this.tausche(schluessel, weiter);
      this.schreibe();
    });
  }

  /** The title of an Opus profile is in its stream: the targets of the profile show it. */
  private meldeOpusTitel(schluessel: string, titel: string): void {
    for (const z of this.ziele.values()) {
      if (z.profil !== schluessel) continue;
      z.stand.titel_moeglich = true;
      z.stand.titel = titel;
      z.titelAngeboten = titel;
      delete z.stand.titel_hinweis;
    }
  }

  private starteTap(): void {
    const kind = spawn(this.o.abgriff.programm, this.o.abgriff.args, { stdio: ['ignore', 'pipe', 'pipe'] });
    this.tap = kind;
    this.tapZu = new Promise<void>((loese) => { kind.once('close', () => loese()); kind.once('error', () => loese()); });
    kind.stdout!.on('data', (d: Buffer) => this.pcm(d));
    kind.stdout!.on('error', () => {});
    kind.stdin?.on('error', () => {});
    let zeilenRest = '';
    kind.stderr!.on('data', (d: Buffer) => {
      zeilenRest += d.toString('utf8');
      const zeilen = zeilenRest.split('\n');
      zeilenRest = zeilen.pop() ?? '';
      for (const z of zeilen) this.abgriffZeile(z);
    });
    kind.stderr!.on('error', () => {});
    kind.once('error', (e) => this.tapEnde(`tap did not start: ${(e as NodeJS.ErrnoException).code ?? 'error'}`));
    kind.once('close', (code, signal) => this.tapEnde(`tap ended (${code === null ? `signal ${String(signal)}` : `exit ${code}`})`));
  }

  private tapEnde(detail: string): void {
    if (this.beendet !== null) return;
    // The master is gone: the tap exits 3 when the ring is missing; any other end of the tap means the same for the listener.
    void this.ende({ grund: 'sendung_studio_fehlt', detail });
  }

  private abgriffZeile(zeile: string): void {
    let o: { e?: unknown; frames?: unknown; db?: unknown };
    try { o = JSON.parse(zeile) as typeof o; } catch { return; }
    if (o === null || typeof o !== 'object') return;
    switch (o.e) {
      case 'liest': this.abgriff.zustand = 'liest'; this.beendeWarten(); break;
      case 'warte': this.abgriff.zustand = 'warte'; this.beginneWarten(); break;
      case 'spruenge':
      case 'sprung': this.abgriff.spruenge += 1; break;
      case 'luecke':
        this.abgriff.luecken += 1;
        if (typeof o.frames === 'number' && o.frames > 0) this.lueckenFrames += o.frames;
        this.abgriff.hinweis = { grund: 'abgriff_luecke', detail: `${this.lueckenFrames} frames lost in ${this.abgriff.luecken} gap(s)` };
        break;
      case 'spitze': if (typeof o.db === 'number') this.abgriff.spitze_db = o.db; break;
      default: return;
    }
    this.schreibe();
  }

  /** Tap bytes: peak for the level meter, then to every running encoder (dropped for an encoder that does not keep up). */
  private pcm(chunk: Buffer): void {
    if (this.abgriff.zustand === 'warte') return;       // the tap sends nothing while it waits; the silence feed owns the encoders then
    const buf = this.rest.length > 0 ? Buffer.concat([this.rest, chunk]) : chunk;
    const n = buf.length - (buf.length % 4);
    let m = this.spitze;
    for (let i = 0; i < n; i += 4) {
      const v = Math.abs(buf.readFloatLE(i));
      if (v > m) m = v;
    }
    this.spitze = m;
    this.rest = n < buf.length ? Buffer.from(buf.subarray(n)) : Buffer.alloc(0);
    this.anEncoder(chunk);
  }

  private anEncoder(chunk: Buffer): void {
    for (const e of this.encoder.values()) {
      if (e.zustand !== 'laeuft' || e.absichtlich) continue;
      const w = e.proz.eingang;
      if (w.writableLength > EINGANG_MAX_BYTES) continue;
      w.write(chunk);
    }
  }

  // ---- Waiting for the studio ----

  /** The tap stopped reading (the core is gone or stalled): live targets wait, silence feeds the encoders, and a limit ends the broadcast. */
  private beginneWarten(): void {
    if (this.stilleTimer !== null || this.beendet !== null) return;
    for (const z of this.ziele.values()) if (z.stand.zustand === 'live') z.stand.zustand = 'waiting_for_studio';
    const block = Buffer.alloc(STILLE_FRAMES * 8);
    const t0 = process.hrtime.bigint();
    let gesendet = 0;
    this.stilleTimer = setInterval(() => {
      const frames = Number(((process.hrtime.bigint() - t0) * BigInt(STILLE_RATE)) / 1_000_000_000n);
      const soll = Math.floor(frames / STILLE_FRAMES);
      if (soll - gesendet > STILLE_MAX_BLOECKE) gesendet = soll - STILLE_MAX_BLOECKE;       // far behind (a stopped process): no burst of old silence
      while (gesendet < soll) { this.anEncoder(block); gesendet += 1; }
    }, 20);
    const grenze = this.o.studioWarteMs ?? STUDIO_WARTE_MS;
    this.studioTimer = setTimeout(() => {
      this.studioTimer = null;
      void this.ende({ grund: 'sendung_studio_fehlt', detail: 'the studio did not come back within the wait limit' });
    }, grenze);
    this.schreibe();
  }

  /** The tap reads again: the targets that waited are live again (the connections never closed, so no title is sent again). */
  private beendeWarten(): void {
    if (this.stilleTimer !== null) { clearInterval(this.stilleTimer); this.stilleTimer = null; }
    if (this.studioTimer !== null) { clearTimeout(this.studioTimer); this.studioTimer = null; }
    for (const z of this.ziele.values()) if (z.stand.zustand === 'waiting_for_studio') z.stand.zustand = 'live';
  }

  /** Bytes queued for a target that has no connection (tests read it). */
  warteschlangeBytes(name: string): number { return this.ziele.get(name)?.puffer.groesse ?? 0; }

  /** The target holds a connection: live, or waiting for the studio with the connection kept up by silence. */
  private verbunden(z: ZielIntern): boolean {
    return z.stand.zustand === 'live' || z.stand.zustand === 'waiting_for_studio';
  }

  private verbinde(z: ZielIntern): void {
    const ziel = z.ziel;
    const pw = this.o.geheim({ ziel: ziel.name, art: 'quelle' }) ?? '';
    const q = macheQuelle(
      ziel,
      { benutzer: ziel.quell_benutzer ?? 'source', passwort: pw },
      {
        name: ziel.stream_name ?? ziel.name, beschreibung: ziel.beschreibung, genre: ziel.genre, url: ziel.url,
        oeffentlich: false,
      },
      this.o.quellOptionen,
    );
    z.quelle = q;
    q.on('ende', (f: QuellFehler | null) => {
      if (z.quelle !== q || f === null) return;       // our own close, or a target that was stopped meanwhile
      this.verloren(z, f);
    });
    q.verbinde().then(() => {
      if (z.quelle !== q || this.beendet !== null) return;
      // An Ogg Opus stream can be read only from its header pages, which the encoder writes once, at its start: after a reconnect, and when the
      // held bytes have lost their beginning, the held part is worth nothing and the encoder is replaced.
      const ohneKopf = ziel.profil.format === 'opus' && (z.warLive || z.puffer.verworfen);
      const gehalten = z.puffer.nimm();
      const rest = ohneKopf ? Buffer.alloc(0) : gehalten;   // what the encoder made meanwhile (at most two seconds) goes out first
      z.wartetAufKopf = ohneKopf;
      if (rest.length > 0) q.schreibe(rest);
      z.geschrieben = z.abgeflossen = rest.length;    // the bitrate counts the live stream, not the held part
      z.warLive = true;
      z.verlustMs = null;
      z.liveSeitMs = this.jetzt();
      z.stabilGemeldet = false;
      z.bitrate.beginne(this.jetzt());
      z.statusLetzterMs = 0;
      z.stand.zustand = this.abgriff.zustand === 'warte' ? 'waiting_for_studio' : 'live';
      z.stand.seit = new Date(this.jetzt()).toISOString();
      delete z.stand.fehler;
      this.nachLive(z.ziel.name);
      const titel = this.encoder.get(z.profil)?.titel;
      if (ohneKopf && titel !== undefined && !this.tauschLauf.has(z.profil)) this.tausche(z.profil, titel, true);   // a running swap brings them
      this.schreibe();
    }, (e: unknown) => {
      if (z.quelle !== q) return;
      z.quelle = null;
      this.nachFehler(z, e);
    });
  }

  /**
   * A connection failed or was lost. A target that was never live in this run fails at once (the owner sees it). One that was live retries with the
   * backoff after a missing server, a timeout or a server error, and after a taken mount (403) for a limited time; refused credentials always fail.
   */
  private nachFehler(z: ZielIntern, e: unknown): void {
    const grund = e instanceof QuellFehler ? e.grund : 'quelle_server_fehler';
    let wieder = z.warLive && WIEDERHOLBAR.has(grund);
    if (z.warLive && grund === 'quelle_mount_belegt') wieder = this.jetzt() - (z.verlustMs ?? this.jetzt()) < (this.o.mountBelegtMs ?? MOUNT_BELEGT_MS);
    if (wieder) this.plane(z, this.fehlerVon(e)); else this.scheitere(z, e);
  }

  private plane(z: ZielIntern, f: { grund: string; detail?: string }): void {
    if (z.stand.zustand !== 'reconnecting') z.stand.seit = new Date(this.jetzt()).toISOString();
    z.stand.zustand = 'reconnecting';
    z.stand.fehler = f;
    this.loescheMesswerte(z);
    const ms = z.rueck.naechste();
    z.timer = setTimeout(() => {
      z.timer = null;
      if (this.beendet !== null || z.stand.zustand !== 'reconnecting') return;
      this.verbinde(z);
    }, ms);
    this.schreibe();
  }

  private fehlerVon(e: unknown): { grund: string; detail?: string } {
    return e instanceof QuellFehler
      ? { grund: e.grund, ...(e.detail === undefined ? {} : { detail: this.rein(e.detail) }) }
      : { grund: 'quelle_server_fehler', detail: this.rein(e instanceof Error ? e.message : String(e)).slice(0, 80) };
  }

  private scheitere(z: ZielIntern, e: unknown): void {
    const f = this.fehlerVon(e);
    if (z.timer !== null) { clearTimeout(z.timer); z.timer = null; }
    z.puffer.nimm();
    z.stand.zustand = 'failed';
    this.loescheMesswerte(z);
    z.stand.seit = new Date(this.jetzt()).toISOString();
    z.stand.fehler = f;
    this.fehler = { grund: f.grund, detail: z.ziel.name + (f.detail === undefined ? '' : `: ${f.detail}`) };
    this.nachAenderung();
  }

  private stoppeZiel(name: string): void {
    const z = this.ziele.get(name);
    if (z === undefined || !istAktiv(z.stand.zustand)) return;
    const q = z.quelle;
    z.quelle = null;
    if (z.timer !== null) { clearTimeout(z.timer); z.timer = null; }
    z.puffer.nimm();
    z.stand.zustand = 'idle';
    this.loescheMesswerte(z);
    delete z.stand.seit;
    delete z.stand.fehler;
    if (q !== null) q.schliesse();
    this.nachAenderung();
  }

  /** After a target changed state: an encoder nobody listens to ends, and the sender ends when no target is active. */
  private nachAenderung(): void {
    const aktiv = [...this.ziele.values()].filter((z) => istAktiv(z.stand.zustand));
    for (const e of this.encoder.values()) {
      if (e.absichtlich || aktiv.some((z) => z.profil === e.schluessel)) continue;
      e.absichtlich = true;
      e.proz.stopp();
    }
    if (aktiv.length === 0) {
      const scheiterte = [...this.ziele.values()].some((z) => z.stand.zustand === 'failed');
      void this.ende(scheiterte && this.fehler !== null ? this.fehler : null);
      return;
    }
    this.schreibe();
  }

  /** A target that holds no connection has no measured values: bitrate and listeners are dropped from its state. */
  private loescheMesswerte(z: ZielIntern): void {
    delete z.stand.kbit_s;
    delete z.stand.hoerer;
  }

  private tick(): void {
    this.pegelDb = this.spitze > 0 ? rund1(20 * Math.log10(this.spitze)) : STILLE_DB;
    this.spitze = 0;
    this.liesSteuerung();
    this.titelTakt();
    this.statusTakt();
    const stabil = this.o.stabilMs ?? STABIL_MS;
    for (const z of this.ziele.values()) {
      if (this.verbunden(z) && !z.stabilGemeldet && this.jetzt() - z.liveSeitMs >= stabil) { z.stabilGemeldet = true; z.rueck.stabil(); }
    }
    this.schreibe();
  }

  // ---- Status: bitrate and listeners ----

  /** At every tick: the measured bitrate of each connected target, and the status call of each one that is due (every 15 s, the first one at the connect). */
  private statusTakt(): void {
    const abstand = this.o.statusMs ?? STATUS_MS;
    for (const z of this.ziele.values()) {
      if (!this.verbunden(z)) continue;
      const k = z.bitrate.kbitS(this.jetzt());
      if (k !== undefined) z.stand.kbit_s = k;
      if (z.statusFlug || this.jetzt() - z.statusLetzterMs < abstand) continue;
      this.frageStatus(z);
    }
  }

  /**
   * Listeners of the target's mount from the server's statistics. Only the admin account can read them: without an admin password the value is null
   * ("not available"); a failing call is null as well and never changes the state of the target.
   */
  private frageStatus(z: ZielIntern): void {
    z.statusLetzterMs = this.jetzt();
    const admin = this.o.geheim({ ziel: z.ziel.name, art: 'admin' });
    if (admin === null || admin === '') { z.stand.hoerer = null; return; }
    z.statusFlug = true;
    // Icecast: stats.xml with the admin account. Shoutcast: /7.html (no password in the call; the admin password only decides that the field is offered).
    const frage = z.ziel.typ === 'shoutcast'
      ? liesHoererShoutcast(z.ziel)
      : liesHoerer(z.ziel, { benutzer: z.ziel.admin_benutzer ?? 'admin', passwort: admin });
    void frage.then((h) => {
      z.statusFlug = false;
      if (this.beendet === null && this.verbunden(z)) z.stand.hoerer = h;
    });
  }

  // ---- Titles ----

  /** Read `titel.json`; a damaged, empty or unchanged file leaves the last title as it was. */
  private liesTitel(): void {
    let roh: string;
    try { roh = fs.readFileSync(this.o.titelDatei, 'utf8'); } catch { return; }
    if (roh === this.titelRoh) return;
    this.titelRoh = roh;
    let t: unknown;
    try { t = (JSON.parse(roh) as { titel?: unknown } | null)?.titel; } catch { return; }
    if (typeof t !== 'string') return;
    const sauber = kuerzeAufBytes(bereinigeTitel(t), TITEL_MAX);
    if (sauber !== '') this.titel = sauber;
  }

  /** At every tick: a changed title passes the throttle and goes to every live target; titles that failed on the connection get their next try. */
  private titelTakt(): void {
    this.liesTitel();
    if (this.titel !== null && this.drossel.soll(this.titel)) {
      const opus = new Set<string>();
      for (const z of this.ziele.values()) {
        if (z.ziel.profil.format === 'opus') opus.add(z.profil);
        else if (z.titelAngeboten !== this.titel) this.sendeTitel(z, this.titel, false);
      }
      for (const k of opus) this.tausche(k, this.titel);
    }
    const abstand = this.o.titelAbstandMs ?? TITEL_ABSTAND_MS;
    for (const z of this.ziele.values()) {
      if (z.titelOffen !== null && z.titelVersuche < TITEL_VERSUCHE_MAX && this.jetzt() - z.titelLetzterMs >= abstand) this.sendeTitel(z, z.titelOffen, true);
    }
  }

  /**
   * A target went live (the first connect here; a reconnect in task 15): the server starts with its default title, so the last title goes out again once,
   * past the throttle. One update per target at a time: a call that meets one in flight only notes the title for after it.
   */
  nachLive(name: string): void {
    const z = this.ziele.get(name);
    if (z === undefined || this.beendet !== null) return;
    if (z.titelStatus === 'nein') z.titelStatus = 'unbekannt';   // a new connection may take titles
    if (this.titel !== null) this.sendeTitel(z, this.titel, false);
  }

  private titelKonten(z: ZielIntern): { liste: AdminZugang[]; art: ('quelle' | 'admin')[] } {
    const liste: AdminZugang[] = [];
    const art: ('quelle' | 'admin')[] = [];
    const quelle = this.o.geheim({ ziel: z.ziel.name, art: 'quelle' });
    if (quelle !== null && quelle !== '') { liste.push({ benutzer: z.ziel.quell_benutzer ?? 'source', passwort: quelle }); art.push('quelle'); }
    const admin = this.o.geheim({ ziel: z.ziel.name, art: 'admin' });
    if (admin !== null && admin !== '') { liste.push({ benutzer: z.ziel.admin_benutzer ?? 'admin', passwort: admin }); art.push('admin'); }
    if (z.titelKonto === 'admin' && liste.length === 2) { liste.reverse(); art.reverse(); }
    return { liste, art };
  }

  private sendeTitel(z: ZielIntern, titel: string, wiederholung: boolean): void {
    if (z.ziel.profil.format === 'opus') return;       // Opus titles travel in the stream (`tausche`), the admin call is refused there
    if (z.titelStatus === 'nein' || z.quelle === null || !this.verbunden(z) || this.beendet !== null) return;
    if (z.titelFlug) { z.titelAusstehend = titel; return; }
    if (!wiederholung) z.titelVersuche = 0;
    z.titelFlug = true;
    const verbindung = z.quelle;                       // the connection this call is made for
    z.titelOffen = null;
    z.titelAngeboten = titel;
    z.titelLetzterMs = this.jetzt();
    const konten = this.titelKonten(z);
    const shout = z.ziel.typ === 'shoutcast';
    // Shoutcast: the admin password only, in the query of the call; no password means no request at all.
    const adminPw = shout ? this.o.geheim({ ziel: z.ziel.name, art: 'admin' }) : null;
    const lauf: Promise<{ ergebnis: TitelErgebnis; konto?: number }> = shout
      ? setzeTitelShoutcast(z.ziel, titel, adminPw).then((ergebnis) => ({ ergebnis, konto: 0 }))
      : versucheTitelIcecast(z.ziel, titel, konten.liste);
    void lauf.then((r) => {
      z.titelFlug = false;
      if (this.beendet !== null) return;
      if (r.ergebnis === 'ok') {
        z.titelStatus = 'ja';
        z.titelKonto = shout ? 'admin' : (konten.art[r.konto ?? 0] ?? null);
        z.stand.titel_moeglich = true;
        z.stand.titel = titel;
        delete z.stand.titel_hinweis;
      } else if (r.ergebnis === 'nicht_moeglich') {
        z.titelStatus = 'nein';
        z.stand.titel_moeglich = false;
        const detail = this.rein(shout
          ? (adminPw === null || adminPw === '' ? 'Shoutcast titles need the admin password' : 'the admin password was not accepted for title updates')
          : `no account was accepted for title updates (${konten.liste.length} tried)`);
        z.stand.titel_hinweis = { grund: 'quelle_titel_nicht_moeglich', detail };
      } else {
        z.titelVersuche += 1;
        if (z.titelVersuche < TITEL_VERSUCHE_MAX) z.titelOffen = titel;
      }
      const naechster = z.titelAusstehend;
      z.titelAusstehend = null;
      // the same title again only if the target reconnected meanwhile: the new connection has not had it
      if (naechster !== null && (naechster !== titel || z.quelle !== verbindung)) this.sendeTitel(z, naechster, false);
      this.schreibe();
    });
  }

  private liesSteuerung(): void {
    let roh: unknown;
    try { roh = JSON.parse(fs.readFileSync(this.o.steuerDatei, 'utf8')); } catch { return; }
    const s = roh as { stopp?: unknown; stopp_ziele?: unknown } | null;
    if (s === null || typeof s !== 'object') return;
    if (s.stopp === true) { void this.stopp(); return; }
    if (Array.isArray(s.stopp_ziele)) for (const n of s.stopp_ziele) if (typeof n === 'string') this.stoppeZiel(n);
  }

  private baueStand(laeuft: boolean, beendet?: SendungStand['beendet']): SendungStand {
    const ziele: Record<string, ZielStand> = {};
    for (const [name, z] of this.ziele) ziele[name] = { ...z.stand, abbruch_zeiten: [...z.stand.abbruch_zeiten] };
    return {
      version: 1, laeuft, ...(this.seit === undefined ? {} : { seit: this.seit }), aktualisiert_ms: this.jetzt(),
      abgriff: { ...this.abgriff },
      ...(this.pegelDb === undefined ? {} : { pegel_db: this.pegelDb }),
      encoder: [...this.encoder.values()].map((e) => ({ profil: e.schluessel, zustand: e.zustand })),
      ziele,
      ...(beendet === undefined ? {} : { beendet }),
    };
  }

  private schreibe(beendet?: SendungStand['beendet']): void {
    const st = this.baueStand(this.beendet === null, beendet);
    try { schreibeStand(this.o.standDatei, st); } catch { /* the state is a courtesy; the broadcast goes on */ }
    this.emit('stand', st);                      // every state that was written, in order (the tests follow the path of a target through it)
  }

  /** End everything exactly once: clients, tap, encoders, then the final state and the `ende` event. Later calls wait for the same end. */
  private ende(grund: { grund: string; detail?: string } | null): Promise<void> {
    if (this.beendet !== null) return this.beendet;
    this.beendet = (async () => {
      if (this.timer !== null) clearInterval(this.timer);
      if (this.stilleTimer !== null) { clearInterval(this.stilleTimer); this.stilleTimer = null; }
      if (this.studioTimer !== null) { clearTimeout(this.studioTimer); this.studioTimer = null; }
      for (const z of this.ziele.values()) {
        const q = z.quelle;
        z.quelle = null;
        if (z.timer !== null) { clearTimeout(z.timer); z.timer = null; }
        if (q !== null) q.schliesse();
        if (istAktiv(z.stand.zustand)) { z.stand.zustand = 'idle'; this.loescheMesswerte(z); delete z.stand.seit; delete z.stand.fehler; }
      }
      if (this.tap !== null) {
        const t = this.tap;
        t.kill('SIGTERM');
        const hart = setTimeout(() => t.kill('SIGKILL'), STOPP_FRIST_MS);
        await this.tapZu;
        clearTimeout(hart);
      }
      const alle = [...this.encoder.values(), ...this.alteEncoder];
      for (const e of alle) { e.absichtlich = true; e.proz.stopp(); }
      await Promise.all(alle.map((e) => e.proz.ende));
      for (const e of alle) e.zustand = 'ende';
      const beendet = grund === null ? undefined : {
        grund: grund.grund, ...(grund.detail === undefined ? {} : { detail: this.rein(grund.detail) }), um: new Date(this.jetzt()).toISOString(),
      };
      this.schreibe(beendet);
      this.emit('ende', grund === null ? null : grund.grund);
    })();
    return this.beendet;
  }
}

