// Kern-Anbindung (INTERFACES §4.1, §16.3): Abo per /k/hallo, Herzschlag, Kern-weg-Wächter.
// Regel §4.1: 100 ms ohne /uhr → /k/hallo sofort, dann alle 50 ms bis /k/willkommen.
// Herzschlag 1 500 ms (Festlegung dieser Scheibe; Vertrag: spätestens alle 2 s, Kern streicht nach 5 s).
import dgram from 'node:dgram';
import { baue, liesUndDekodiere, type Dekodiert, type Felder } from './addresses.ts';
import { jetztNs, type Uhrstand } from './time.ts';

export type KernZustand = 'suche' | 'verbunden';

export interface WaechterEinstellung { wegNs: number; suchNs: number; herzNs: number }
export const WAECHTER: WaechterEinstellung = { wegNs: 100e6, suchNs: 50e6, herzNs: 1500e6 };
// A watcher tick later than this means our own event loop stood still (the /uhr datagrams wait unread: timers run before the socket is polled).
const TAKT_KAPPE_NS = 25e6;

export interface Schritt { hallo: boolean; weg: boolean }

// Reine Zustandsmaschine, mit erfundenen Zeiten testbar (tests/core.test.ts).
export class HalloWaechter {
  zustand: KernZustand = 'suche';
  private letzteUhr = -Infinity;
  private letzterHallo = -Infinity;
  private readonly e: WaechterEinstellung;
  // ADR 016 addendum 2026-12-24: while the audio server calls nobody the core process lives and answers every hello, but sends no
  // /uhr. The first connection comes with the welcome; after a loss the welcome alone brings nothing back, the core is back with
  // the first /uhr after it. Until then the search goes on, it pauses for wegNs after a welcome to wait for that /uhr.
  private verloren = false;        // connected once and lost since
  private begruesst = -Infinity;   // the welcome of this search, -Infinity: none since the last hello

  constructor(e: WaechterEinstellung = WAECHTER) { this.e = e; }

  // true: the core is back with this /uhr (suche → verbunden after a loss)
  uhr(jetzt: number): boolean {
    this.letzteUhr = jetzt;
    if (this.zustand !== 'suche' || this.begruesst === -Infinity) return false;
    this.zustand = 'verbunden';
    this.begruesst = -Infinity;
    return true;
  }

  // Time in which the caller could not listen is no silence of the kern.
  taub(ns: number, jetzt: number): void { this.letzteUhr = Math.min(jetzt, this.letzteUhr + ns); }

  // true: the first connection (suche → verbunden)
  willkommen(jetzt: number): boolean {
    this.letzteUhr = Math.max(this.letzteUhr, jetzt);
    if (this.zustand !== 'suche') return false;
    if (this.verloren) { this.begruesst = jetzt; return false; }
    this.zustand = 'verbunden';
    return true;
  }

  schritt(jetzt: number): Schritt {
    let weg = false;
    let hallo = false;
    if (this.zustand === 'verbunden' && jetzt - this.letzteUhr >= this.e.wegNs) {
      this.zustand = 'suche';
      this.verloren = true;
      weg = true;
      hallo = true;
    } else if (this.zustand === 'suche' && jetzt - this.letzterHallo >= this.e.suchNs && jetzt - this.begruesst >= this.e.wegNs) {
      hallo = true;
    } else if (this.zustand === 'verbunden' && jetzt - this.letzterHallo >= this.e.herzNs) {
      hallo = true;
    }
    if (hallo) {
      // Raster halten: der nächste hallo zählt vom geplanten, nicht vom tatsächlichen Zeitpunkt (Tick 5 ms)
      const takt = this.zustand === 'suche' ? this.e.suchNs : this.e.herzNs;
      const frisch = weg || !Number.isFinite(this.letzterHallo) || jetzt - this.letzterHallo >= 2 * takt;
      this.letzterHallo = frisch ? jetzt : this.letzterHallo + takt;
      this.begruesst = -Infinity;
    }
    return { hallo, weg };
  }
}

export interface KernEreignisse {
  nachricht(d: Dekodiert, empfangenNs: number): void;
  gesendet(adresse: string, felder: Felder, jetzt: number): void;
  zustand(neu: KernZustand, jetzt: number): void;
  unlesbar(grund: string, laenge: number, jetzt: number): void;
}

export interface KernOptionen {
  kernPort: number;
  aboPort: number;
  name: string;         // Abonnenten-Name beim Kern, z. B. "leitstand"
  tickMs?: number;      // Takt des Wächters, Vorgabe 5 ms
  frischAnmelden?: boolean; // Scheibe 21: /k/tschuess vor dem ersten /k/hallo (Neuanmeldung, damit /q/stand kommen kann)
  waechter?: WaechterEinstellung;
}

export const EMPFANGSPUFFER_BYTES = 8 * 1024 * 1024;

export class KernAnbindung {
  uhr: Uhrstand | null = null;
  generation: number | null = null;
  readonly waechter: HalloWaechter;
  // t_7f487235 (2026-11-19): a new subscriber gets the kern's whole controller stand at once (measured 1659 /e/regler datagrams in one burst).
  // With the default buffer the page server dropped about 600 of them after its restart (RcvbufErrors), so /lage lacked spektrum/kanal and the
  // pad faders. 8 MiB holds the burst; the kernel caps it at net.core.rmem_max.
  private readonly sock = dgram.createSocket({ type: 'udp4', recvBufferSize: EMPFANGSPUFFER_BYTES });
  private tick: NodeJS.Timeout | null = null;
  private ersterHallo = true;
  private gestoppt = false;
  private letzterTakt = Infinity;
  // a send before starte() bound the socket would bind it implicitly to a random port, and the later bind then fails with
  // ERR_SOCKET_ALREADY_BOUND (2026-12-16: the controller focus sent its live keys during the page start). Such sends wait here and go out right after the bind.
  private gebunden = false;
  private vorBind: [string, Felder, Buffer][] = [];
  private readonly opt: KernOptionen;
  private readonly ev: KernEreignisse;

  constructor(opt: KernOptionen, ev: KernEreignisse) {
    this.opt = opt;
    this.ev = ev;
    this.waechter = new HalloWaechter(opt.waechter ?? WAECHTER);
  }

  get zustand(): KernZustand { return this.waechter.zustand; }

  /** The receive buffer the kernel granted (Linux reports twice the requested size), only after starte(). */
  empfangspuffer(): number { return this.sock.getRecvBufferSize(); }

  starte(): Promise<void> {
    this.sock.on('message', (buf) => this.empfange(buf));
    return new Promise((ok, fehler) => {
      this.sock.once('error', fehler);
      this.sock.bind(this.opt.aboPort, '127.0.0.1', () => {
        this.sock.off('error', fehler);
        this.gebunden = true;
        for (const [a, f, b] of this.vorBind.splice(0)) { this.sock.send(b, this.opt.kernPort, '127.0.0.1'); this.ev.gesendet(a, f, jetztNs()); }
        // ein UDP-Fehler nach dem Binden (etwa ENOBUFS) darf den Leitstand nicht beenden: Journal, weiter
        this.sock.on('error', (e) => this.ev.unlesbar(`UDP-Fehler: ${e.message}`, 0, jetztNs()));
        this.tick = setInterval(() => this.takt(), this.opt.tickMs ?? 5);
        this.takt();
        ok();
      });
    });
  }

  // öffentlich seit Scheibe 21: Befehle der Annahme (§4) gehen über denselben Socket
  sende(adresse: string, felder: Felder): void {
    // after stoppe() the socket is closed: a late send (timer, route) can never reach the core
    if (this.gestoppt) {
      this.ev.unlesbar(`sende nach stoppe: ${adresse}`, 0, jetztNs());
      return;
    }
    const paket = baue(adresse, felder);   // built here, so a malformed message still throws at its caller and never in the bind callback
    if (!this.gebunden) { this.vorBind.push([adresse, felder, paket]); return; }
    this.sock.send(paket, this.opt.kernPort, '127.0.0.1');
    this.ev.gesendet(adresse, felder, jetztNs());
  }

  private takt(): void {
    const jetzt = jetztNs();
    const taub = jetzt - this.letzterTakt - Math.max(TAKT_KAPPE_NS, 2e6 * (this.opt.tickMs ?? 5));
    if (taub > 0) this.waechter.taub(taub, jetzt);
    this.letzterTakt = jetzt;
    const s = this.waechter.schritt(jetzt);
    if (s.weg) this.ev.zustand('suche', jetzt);
    if (s.hallo) {
      if (this.ersterHallo && this.opt.frischAnmelden) this.sende('/k/tschuess', { name: this.opt.name });
      this.ersterHallo = false;
      this.sende('/k/hallo', { name: this.opt.name, port: this.opt.aboPort, protokoll: 1 });
    }
  }

  private empfange(buf: Buffer): void {
    const jetzt = jetztNs();
    let d: Dekodiert;
    try {
      d = liesUndDekodiere(buf);
    } catch (e) {
      this.ev.unlesbar((e as Error).message, buf.length, jetzt);
      return;
    }
    if (d.adresse === '/uhr') {
      this.uhr = d.felder as unknown as Uhrstand;
      if (this.waechter.uhr(jetzt)) this.ev.zustand('verbunden', jetzt);
    } else if (d.adresse === '/k/willkommen') {
      this.generation = d.felder.generation as number;
      // The welcome carries the sample of the core's last /uhr. One behind ours comes from a new core process: it restarted while this one could not listen.
      if (this.waechter.zustand === 'verbunden' && this.uhr && (d.felder.sample as number) < this.uhr.sample) {
        this.waechter.zustand = 'suche';
        this.ev.zustand('suche', jetzt);
      }
      if (this.waechter.willkommen(jetzt)) this.ev.zustand('verbunden', jetzt);
    } else if (d.adresse === '/e/neustart') {
      this.generation = d.felder.generation as number;
    }
    this.ev.nachricht(d, jetzt);
  }

  stoppe(): Promise<void> {
    this.gestoppt = true;
    if (this.tick) clearInterval(this.tick);
    this.tick = null;
    return new Promise((ok) => {
      this.sock.send(baue('/k/tschuess', { name: this.opt.name }), this.opt.kernPort, '127.0.0.1', () => {
        this.ev.gesendet('/k/tschuess', { name: this.opt.name }, jetztNs());
        this.sock.close(() => ok());
      });
    });
  }
}
