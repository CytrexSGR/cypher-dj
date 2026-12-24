// Ohr (Plan 2026-09-28): liest den Hüllkurven-Ring §6.2 und rechnet daraus Messung, Überdeckung und EQ-Vorschlag.
// Reine Funktionen (M5, Review): der Server (server.ts) verdrahtet nur, feste Uhr in den Tests. OhrLeser hält den
// Zustand des inkrementellen Lesens; alles andere hier ist zustandslos.
import fs from 'node:fs';
import path from 'node:path';
import { pultEnvelopeSlotOfName, pultEnvelopeBkStreamSlots, pultEnvelopeExtensionSlots, envelopeSlotOf } from '../contract/pult.ts';

export const BAENDER = ['sub', 'tief', 'tiefmitte', 'mitte', 'praesenz', 'hoch'] as const;
export type Band = (typeof BAENDER)[number];
export const K = {
  deck1: envelopeSlotOf('deck/1'), deck2: envelopeSlotOf('deck/2'), deck3: envelopeSlotOf('deck/3'), deck4: envelopeSlotOf('deck/4'), erz1: envelopeSlotOf('erz/1'),
  pad1: envelopeSlotOf('pad/1'), pad2: envelopeSlotOf('pad/2'), master: envelopeSlotOf('master'), cue: envelopeSlotOf('cue'),
} as const;

export interface Satz {
  sample: number;
  beat: number;
  quell: number; // NaN außer Decks
  band: number[]; // 6 Werte, RMS linear
  k: number; // K-gewichtete Leistung (BS.1770)
  spitze: number; // Betragsmaximum
}

const KOPF_BYTES = 64;
const SATZ_BYTES = 64;
const KANAELE_IM_RING = 16;
// Wave 28 K4: behind the 16-channel block the ring may carry extension channels (slot 16 = stream 10): header reserve[0] = how many (0 in a ring from
// before), record r of extension channel x at KOPF + cap * 16 * 64 + ((r % cap) * n + x) * 64. This reader takes any n from 1 up to its bound (the extension
// slots of the pult.json ring) as the stride and uses none when the header says more (the stride would be a guess).
const ZUSATZ_KANAELE = pultEnvelopeExtensionSlots;
const MAGIC = 'CDJH';
const VERSION = 1;
const RATE_HZ = 1000;

interface Kopf {
  cap: number;
  w: bigint;
  zusatz: number;   // extension channels the ring carries and this reader can address (0, or n from the header: 1 to the bound)
}

function liesKopf(fd: number, zusatzBis: number): Kopf | null {
  const buf = Buffer.alloc(KOPF_BYTES);
  const n = fs.readSync(fd, buf, 0, KOPF_BYTES, 0);
  if (n < KOPF_BYTES) return null;
  if (buf.toString('ascii', 0, 4) !== MAGIC) return null;
  const version = buf.readUInt32LE(4);
  const rate = buf.readUInt32LE(8);
  const kanaele = buf.readUInt32LE(12);
  const cap = buf.readUInt32LE(16);
  if (version !== VERSION || rate !== RATE_HZ || kanaele !== KANAELE_IM_RING) return null;
  const w = buf.readBigUInt64LE(32);
  // the extension counts only when the header names 1 to the bound of this reader and the file really holds the block (a ring grown by the kern is complete before the flag is set)
  const hauptBytes = KOPF_BYTES + cap * KANAELE_IM_RING * SATZ_BYTES;
  const nz = buf.readUInt32LE(20);
  const zusatz = nz >= 1 && nz <= zusatzBis && fs.fstatSync(fd).size >= hauptBytes + cap * nz * SATZ_BYTES ? nz : 0;
  return { cap, w, zusatz };
}

function liesSatz(buf: Buffer, off: number): Satz {
  return {
    sample: Number(buf.readBigInt64LE(off)),
    beat: buf.readDoubleLE(off + 8),
    quell: buf.readDoubleLE(off + 16),
    band: [
      buf.readFloatLE(off + 24),
      buf.readFloatLE(off + 28),
      buf.readFloatLE(off + 32),
      buf.readFloatLE(off + 36),
      buf.readFloatLE(off + 40),
      buf.readFloatLE(off + 44),
    ],
    k: buf.readFloatLE(off + 48),
    spitze: buf.readFloatLE(off + 52),
  };
}

// Liest den Hüllkurven-Ring fortlaufend: je lies() nur die neuen Datensätze seit dem letzten Aufruf, hält die
// letzten `halte` je Kanal im Speicher (älteste raus). §6.2: Verwerf-Abstand cap − 1024.
// Records held per channel: 16 bars at 60 BPM at the 1 kHz ring rate (hoerAntwort wants 90 % of 4·takte·60/bpm·1000 of them; takte goes up to 16)
export const OHR_HALTE = 64000;
export class OhrLeser {
  private pfad: string;
  private kanaele: number[];
  private halte: number;
  private zusatzBis: number;
  private wAlt = 0n;
  private puffer = new Map<number, Satz[]>();

  // zusatzBis: the most extension channels this reader can address (the bound of the pult.json ring; a test passes the bound of another source)
  constructor(pfad: string, kanaele: number[], halte = OHR_HALTE, zusatzBis = ZUSATZ_KANAELE) {
    this.pfad = pfad;
    this.kanaele = kanaele;
    this.halte = halte;
    this.zusatzBis = zusatzBis;
    for (const k of kanaele) this.puffer.set(k, []);
  }

  // hoechstens: read at most this many of the newest records (a one-shot reader for the oscilloscope does not need the whole ring)
  lies(hoechstens?: number): number {
    let fd: number;
    try {
      fd = fs.openSync(this.pfad, 'r');
    } catch {
      return 0;
    }
    try {
      const kopf = liesKopf(fd, this.zusatzBis);
      if (!kopf) return 0;
      if (this.kanaele.some((k) => k >= KANAELE_IM_RING + kopf.zusatz)) return 0;   // an extension channel this ring does not carry (a ring from before): no data, never another channel's
      const wNeu = kopf.w;
      if (wNeu <= this.wAlt) {
        this.wAlt = wNeu; // ein Neustart des Schreibers (w kleiner als bekannt) fängt sauber neu an
        return 0;
      }
      let vonR = this.wAlt;
      const spanne = wNeu - vonR;
      const cap = BigInt(kopf.cap);
      if (spanne > cap - 1024n) vonR = wNeu - cap + 1024n; // §6.2: zu alt, ab hier lesen
      if (hoechstens !== undefined && wNeu - vonR > BigInt(hoechstens)) vonR = wNeu - BigInt(hoechstens);
      const anzahl = Number(wNeu - vonR);
      this.uebernimm(fd, kopf, vonR, anzahl, this.kanaele);
      this.wAlt = wNeu;
      return anzahl;
    } finally {
      fs.closeSync(fd);
    }
  }

  // One-shot range read for the live scopes. `plan(w)` names the records [from, to) out of the ring's write counter w. null: no usable ring.
  // `missing`: the asked channels this ring does not carry (extension slots of an older ring); the others are read, then taken with alle().
  readRange(plan: (w: number) => { from: number; to: number }): { from: number; to: number; missing: number[] } | null {
    let fd: number;
    try {
      fd = fs.openSync(this.pfad, 'r');
    } catch {
      return null;
    }
    try {
      const kopf = liesKopf(fd, this.zusatzBis);
      if (!kopf) return null;
      const { from, to } = plan(Number(kopf.w));
      const carried = this.kanaele.filter((k) => k < KANAELE_IM_RING + kopf.zusatz);
      for (const k of this.kanaele) this.puffer.set(k, []);
      if (to > from && carried.length > 0) this.uebernimm(fd, kopf, BigInt(from), to - from, carried);
      return { from, to, missing: this.kanaele.filter((k) => !carried.includes(k)) };
    } finally {
      fs.closeSync(fd);
    }
  }

  // Appends the `anzahl` records from index vonR of the channels `kanaele` to the held records.
  private uebernimm(fd: number, kopf: Kopf, vonR: bigint, anzahl: number, kanaele: number[]): void {
      const cap = BigInt(kopf.cap);
      // Zusammenhängende Zeilen (16 Kanäle × 64 Byte) in höchstens zwei Aufrufen lesen (Ringende geteilt).
      const zeilenBytes = KANAELE_IM_RING * SATZ_BYTES;
      const zeileVon = Number(vonR % cap);
      const gesamt = Buffer.alloc(anzahl * zeilenBytes);
      const biscap = kopf.cap - zeileVon;
      if (anzahl <= biscap) {
        fs.readSync(fd, gesamt, 0, anzahl * zeilenBytes, KOPF_BYTES + zeileVon * zeilenBytes);
      } else {
        fs.readSync(fd, gesamt, 0, biscap * zeilenBytes, KOPF_BYTES + zeileVon * zeilenBytes);
        fs.readSync(fd, gesamt, biscap * zeilenBytes, (anzahl - biscap) * zeilenBytes, KOPF_BYTES);
      }
      // the extension block, only when a channel of it is asked for: the same record range, one 64-byte record per row
      let zusatzPuffer: Buffer | null = null;
      if (kanaele.some((k) => k >= KANAELE_IM_RING)) {
        const zb = kopf.zusatz * SATZ_BYTES;
        const basis = KOPF_BYTES + kopf.cap * zeilenBytes;
        zusatzPuffer = Buffer.alloc(anzahl * zb);
        if (anzahl <= biscap) {
          fs.readSync(fd, zusatzPuffer, 0, anzahl * zb, basis + zeileVon * zb);
        } else {
          fs.readSync(fd, zusatzPuffer, 0, biscap * zb, basis + zeileVon * zb);
          fs.readSync(fd, zusatzPuffer, biscap * zb, (anzahl - biscap) * zb, basis);
        }
      }
      for (let i = 0; i < anzahl; ++i) {
        for (const kanal of kanaele) {
          const arr = this.puffer.get(kanal)!;
          if (kanal < KANAELE_IM_RING) arr.push(liesSatz(gesamt, i * zeilenBytes + kanal * SATZ_BYTES));
          else arr.push(liesSatz(zusatzPuffer!, i * kopf.zusatz * SATZ_BYTES + (kanal - KANAELE_IM_RING) * SATZ_BYTES));
        }
      }
      for (const arr of this.puffer.values()) if (arr.length > this.halte) arr.splice(0, arr.length - this.halte);   // once per call, not per record
  }

  // everything held for one channel, oldest first
  alle(kanal: number): Satz[] {
    return this.puffer.get(kanal) ?? [];
  }

  saetze(kanal: number, vonBeat: number, bisBeat: number): Satz[] {
    const arr = this.puffer.get(kanal) ?? [];
    return arr.filter((s) => s.beat >= vonBeat && s.beat < bisBeat);
  }
}

export interface Messung {
  baender_db: number[];
  lufs: number;
  spitze_db: number; // über das Fenster
}

function db10(x: number): number {
  return x > 0 ? 10 * Math.log10(x) : -200;
}
function db20(x: number): number {
  return x > 0 ? 20 * Math.log10(x) : -200;
}

export function miss(s: Satz[]): Messung {
  const baender_db: number[] = [];
  for (let b = 0; b < 6; ++b) {
    let summe = 0;
    for (const x of s) summe += x.band[b] * x.band[b];
    baender_db.push(db10(s.length ? summe / s.length : 0));
  }
  let summeK = 0;
  for (const x of s) summeK += x.k;
  const lufs = s.length ? -0.691 + db10(summeK / s.length) : -200;
  let spitze = 0;
  for (const x of s) spitze = Math.max(spitze, x.spitze);
  return { baender_db, lufs, spitze_db: db20(spitze) };
}

// Dossier 08 §3.3.2 / :98: M_b = Σ_t 4ab/(a+b) / Σ_t(a+b) über Sechzehntel (Math.floor(beat·4)), a/b = mittlere
// Bandleistung je Sechzehntel; nur Sechzehntel, wo beide Kanäle Sätze haben; Summe 0 → 0.
export function ueberdeckung(a: Satz[], b: Satz[]): Record<Band, number> {
  const bucket = (s: Satz[]): Map<number, { summe: number[]; n: number }> => {
    const m = new Map<number, { summe: number[]; n: number }>();
    for (const x of s) {
      const key = Math.floor(x.beat * 4);
      let e = m.get(key);
      if (!e) {
        e = { summe: [0, 0, 0, 0, 0, 0], n: 0 };
        m.set(key, e);
      }
      for (let i = 0; i < 6; ++i) e.summe[i] += x.band[i] * x.band[i];
      e.n += 1;
    }
    return m;
  };
  const ma = bucket(a);
  const mb = bucket(b);
  const res = {} as Record<Band, number>;
  for (let bi = 0; bi < 6; ++bi) {
    let num = 0;
    let den = 0;
    for (const [key, ea] of ma) {
      const eb = mb.get(key);
      if (!eb) continue;
      const av = ea.summe[bi] / ea.n;
      const bv = eb.summe[bi] / eb.n;
      const summe = av + bv;
      if (summe <= 0) continue;
      num += (4 * av * bv) / summe;
      den += summe;
    }
    res[BAENDER[bi]] = den > 0 ? num / den : 0;
  }
  return res;
}

export interface Vergleich {
  neu: Messung;
  laufend: Messung;
  pegel_diff_db: number;
  ueberdeckung: Record<Band, number>;
  summe: { lufs_schaetzung: number; spitze_obergrenze_db: number; clip_anteil: number };
  laufend_baender_db: number[];
  eq_vorschlag: { tief: number; mitte: number; hoch: number };
  bass_tausch: boolean;
}

function leistung(db: number): number {
  return Math.pow(10, db / 10);
}
function runde05(x: number): number {
  return Math.round(x * 2) / 2;
}
function klemme(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

export interface DeckLage {
  deck: number;
  geladen: boolean;
  laeuft: boolean;
  offen: boolean;
}
// What the page server knows about the place N of a /hoeren request. A place that carries a SEQ deck (a top group of the live container that
// the project's `plaetze` table puts in place N, ADR 038) has no track on the deck player, yet the group plays into the channel strip deck/N: the ear reads that channel as well.
export interface HoerQuelle {
  geladen: boolean;     // a track sits on deck N
  laeuft: boolean;      // deck N plays
  seqDeck: boolean;     // the open project is the live container and holds a SEQ deck in place N
  seqLaeuft: boolean;   // the project transport runs
  offen: boolean;       // the channel deck/N is open
}
export function hoerLage(deck: number, q: HoerQuelle): DeckLage {
  return { deck, geladen: q.geladen || q.seqDeck, laeuft: q.laeuft || (q.seqDeck && q.seqLaeuft), offen: q.offen };
}
export type HoerAntwort =
  | {
      code: 200;
      j: {
        deck: number;
        takte: number;
        gemessen_von_beat: number;
        gemessen_bis_beat: number;
        laeuft: boolean;
        offen: boolean;
        vergleich: Vergleich;
        // Ohr T8 (Plan Rev. 4): vom Server nachträglich angehängt (M5, reine Funktion `sync` hier, Server verdrahtet
        // nur). `validiert: false` fest, bis Slice 2b ein stabiles Verfahren liefert (Befund Slice 2: instabil an
        // Mischungen, ~/messungen/2026-09-28-ohr-slice2/anschlag_echt.json) — geht nicht ins Urteil (Task 9).
        sync?: { sync_ms: number; deck_gegen_deck_ms: number; n: number; validiert: false };
        // Ohr T10: vom Server angehängt (M5: Logik hier, Server verdrahtet nur), letzter Hörschein dieses Decks.
        hoerschein?: Hoerschein | null;
      };
    }
  | { code: 409; j: { fehler: 'kein_kernstand' | 'zu_wenig_gehoert'; saetze?: number; erwartet?: number } };

// GET /hoeren (Task 5): Fenster [uhrBeat − 4·takte, uhrBeat); erwartete Sätze = 4·takte·60/bpm·1000 (Rate 1 kHz);
// weniger als 90 % davon im Fenster → 409 zu_wenig_gehoert. Reine Funktion (M5): fester uhrBeat/bpm als Parameter.
export function hoerAntwort(l: OhrLeser, d: DeckLage, uhrBeat: number, bpm: number, takte: number): HoerAntwort {
  if (!d.geladen) return { code: 409, j: { fehler: 'kein_kernstand' } };
  const kanalDeck = d.deck - 1;
  const von = uhrBeat - 4 * takte;
  const bis = uhrBeat;
  const erwartet = (4 * takte * 60) / bpm * 1000;
  const saetzeDeck = l.saetze(kanalDeck, von, bis);
  const saetzeMaster = l.saetze(K.master, von, bis);
  const gemessen = Math.min(saetzeDeck.length, saetzeMaster.length);
  if (gemessen < 0.9 * erwartet) {
    return { code: 409, j: { fehler: 'zu_wenig_gehoert', saetze: gemessen, erwartet } };
  }
  return {
    code: 200,
    j: {
      deck: d.deck,
      takte,
      gemessen_von_beat: von,
      gemessen_bis_beat: bis,
      laeuft: d.laeuft,
      offen: d.offen,
      vergleich: vergleiche(saetzeDeck, saetzeMaster),
    },
  };
}

export function vergleiche(neu: Satz[], laufend: Satz[]): Vergleich {
  const mNeu = miss(neu);
  const mLaufend = miss(laufend);
  const pegel_diff_db = mNeu.lufs - mLaufend.lufs;
  const ue = ueberdeckung(neu, laufend);

  // Summenspitze je Fenster (Review M2): Sätze über `sample` paaren, je 1-ms-Fenster statt Maximum plus Maximum.
  const laufendSpitzeBySample = new Map<number, number>();
  for (const s of laufend) laufendSpitzeBySample.set(s.sample, s.spitze);
  let maxPt = 0;
  let clip = 0;
  let paare = 0;
  for (const s of neu) {
    const sl = laufendSpitzeBySample.get(s.sample);
    if (sl === undefined) continue;
    const pt = s.spitze + sl;
    maxPt = Math.max(maxPt, pt);
    if (pt > 1.0) clip += 1;
    paare += 1;
  }
  const summe = {
    lufs_schaetzung: db10(leistung(mNeu.lufs) + leistung(mLaufend.lufs)),
    spitze_obergrenze_db: db20(maxPt),
    clip_anteil: paare > 0 ? clip / paare : 0,
  };

  // EQ-Gruppen: tief = sub+tief, mitte = tiefmitte+mitte, hoch = praesenz+hoch (Leistungen addiert, dann dB).
  const gruppe = (db: Messung, i0: number, i1: number) => db10(leistung(db.baender_db[i0]) + leistung(db.baender_db[i1]));
  const neu_tief = gruppe(mNeu, 0, 1), neu_mitte = gruppe(mNeu, 2, 3), neu_hoch = gruppe(mNeu, 4, 5);
  const l_tief = gruppe(mLaufend, 0, 1), l_mitte = gruppe(mLaufend, 2, 3), l_hoch = gruppe(mLaufend, 4, 5);
  const d_tief = neu_tief - l_tief, d_mitte = neu_mitte - l_mitte, d_hoch = neu_hoch - l_hoch;
  const sorted = [d_tief, d_mitte, d_hoch].slice().sort((a, b) => a - b);
  const median = sorted[1];
  const vorschlag = (d: number) => {
    const abw = d - median;
    return Math.abs(abw) < 2 ? 0 : runde05(klemme(-abw, -12, 6));
  };
  const eq_vorschlag = { tief: vorschlag(d_tief), mitte: vorschlag(d_mitte), hoch: vorschlag(d_hoch) };

  return {
    neu: mNeu,
    laufend: mLaufend,
    pegel_diff_db,
    ueberdeckung: ue,
    summe,
    laufend_baender_db: mLaufend.baender_db,
    eq_vorschlag,
    bass_tausch: ue.sub > 0.3,
  };
}

// Ohr T7 (Plan Rev. 2, Review B1): Anschlag-Phase über den log-Fluss aller sechs Bänder, ohne Glättung. Das
// Tief-Band-Maß mit Glättung trifft an echten Kicks 9,6 bis 56,4 ms statt 0 (Review-Beleg); dieses Verfahren
// traf in der Gegenprobe 0,6 bis 0,85 ms. Gesetzte Schwellen (gesetzt 2026-09-28, ungemessen): Viertelfenster
// 0,125 Beat, Mindestanschlag 20 % des größten im Fenster und ≥ 6 (dB-Summe).
const VIERTELFENSTER_BEAT = 0.125; // gesetzt 2026-09-28, ungemessen
const ANSCHLAG_MIN_ANTEIL = 0.2; // gesetzt 2026-09-28, ungemessen
const ANSCHLAG_MIN_DB = 6; // gesetzt 2026-09-28, ungemessen

export interface Anschlag { anschlag_ms: number; n: number }

function median(xs: number[]): number {
  const sorted = xs.slice().sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function anschlagPhase(s: Satz[], bpm: number): Anschlag {
  if (s.length < 2) return { anschlag_ms: NaN, n: 0 };
  // Schritt 1+2: Anschlagstärke o_t = Σ_b max(0, L_{t,b} − L_{t−1,b}) über den log-Fluss je Band, ohne Glättung.
  const o = new Array<number>(s.length).fill(0);
  for (let t = 1; t < s.length; ++t) {
    let ot = 0;
    for (let b = 0; b < 6; ++b) {
      const lt = 10 * Math.log10(s[t].band[b] * s[t].band[b] + 1e-12);
      const lt1 = 10 * Math.log10(s[t - 1].band[b] * s[t - 1].band[b] + 1e-12);
      ot += Math.max(0, lt - lt1);
    }
    o[t] = ot;
  }
  // Schritt 3: Phase in Beats, nur Sätze im Viertelfenster um den Schlag zählen.
  type Kandidat = { o: number; phiMs: number; schlag: number };
  const kandidaten: Kandidat[] = [];
  for (let t = 1; t < s.length; ++t) {
    const phi = s[t].beat - Math.round(s[t].beat);
    if (Math.abs(phi) >= VIERTELFENSTER_BEAT) continue;
    kandidaten.push({ o: o[t], phiMs: (phi * 60000) / bpm, schlag: Math.round(s[t].beat) });
  }
  if (kandidaten.length === 0) return { anschlag_ms: NaN, n: 0 };
  const maxO = Math.max(...kandidaten.map((k) => k.o));
  // Schritt 4: je Schlag der Satz mit größtem o_t, wenn er die Schwelle erreicht.
  const jeSchlag = new Map<number, Kandidat>();
  for (const k of kandidaten) {
    if (k.o < ANSCHLAG_MIN_ANTEIL * maxO || k.o < ANSCHLAG_MIN_DB) continue;
    const bisher = jeSchlag.get(k.schlag);
    if (!bisher || k.o > bisher.o) jeSchlag.set(k.schlag, k);
  }
  const treffer = [...jeSchlag.values()];
  if (treffer.length === 0) return { anschlag_ms: NaN, n: 0 };
  // Schritt 5: Median über die gefundenen Schläge.
  return { anschlag_ms: median(treffer.map((k) => k.phiMs)), n: treffer.length };
}

// Sync gegen das Raster (sync_ms, aus dem Beat-Feld von `neu` selbst) und gegen ein laufendes Deck
// (deck_gegen_deck_ms = neu − partner), NaN ohne Partner. n = Anschläge von `neu`.
export function sync(neu: Satz[], partner: Satz[] | null, bpm: number): { sync_ms: number; deck_gegen_deck_ms: number; n: number } {
  const aNeu = anschlagPhase(neu, bpm);
  if (!partner) return { sync_ms: aNeu.anschlag_ms, deck_gegen_deck_ms: NaN, n: aNeu.n };
  const aPartner = anschlagPhase(partner, bpm);
  const deck_gegen_deck_ms = Number.isNaN(aNeu.anschlag_ms) || Number.isNaN(aPartner.anschlag_ms)
    ? NaN : aNeu.anschlag_ms - aPartner.anschlag_ms;
  return { sync_ms: aNeu.anschlag_ms, deck_gegen_deck_ms, n: aNeu.n };
}

// Ohr T9 (Plan Rev. 4): Urteil aus dem Vergleich (reine Funktion). Sync geht NICHT ins Urteil: Slice 2b hat noch
// kein stabiles Verfahren geliefert (Befund Slice 2, anschlagPhase instabil an Mischungen). Die „Später"-Regeln aus
// dem Plan (s.n < 8 -> unsicher/keine_anschlaege, |deck_gegen_deck_ms| > 8 -> nicht_sync/gegen_deck, |sync_ms| > 8 ->
// Grund raster_versatz mit Grid-Vorschlag) sind bewusst NICHT gebaut; stattdessen nur der Grund
// `sync_unvalidiert:<sync_ms gerundet>`, ohne Urteilswirkung (Auftrag: „s.n < 8 ist kein unsicher“).
export type Urteil = 'ok' | 'zu_laut' | 'zu_leise' | 'nicht_sync' | 'unsicher';

export interface Hoerschein {
  hs_id: string; kanal: string; inhalt: string; deck: number; bpm: number;
  gemessen_von_beat: number; gemessen_bis_beat: number; gueltig_bis_beat: number;
  quell_von: number; quell_bis: number; erneuerung: number;
  sync_ms: number; deck_gegen_deck_ms: number; lufs_kurz: number; pegel_diff_db: number;
  baender_db: number[]; urteil: Urteil; gruende: string[];
  laufend_baender_db: number[]; ueberdeckung: Record<Band, number>;
  summe_spitze_db: number; clip_anteil: number; eq_vorschlag: { tief: number; mitte: number; hoch: number };
}

// takte_am_stueck: ununterbrochen gemessene Takte (Sprung im Quell-Beat bricht ab). Reihenfolge der Regeln (erste
// trifft): takte_am_stueck < 4 -> unsicher (zu_kurz); v.summe.clip_anteil > 0,01 -> zu_laut (summe_clippt);
// pegel_diff_db > 3 -> zu_laut; < −3 -> zu_leise; sonst ok. Reasons für die Pegel-Regeln haben im Plan-Text keinen
// eigenen Namen in Klammern; hier gewählt: der Urteilsname selbst (`zu_laut`/`zu_leise`), analog zu `summe_clippt`
// als eigenständigem Fall. Zusätzliche gruende ohne Urteilswirkung: sync_unvalidiert:<ms> (wenn sync_ms endlich),
// bass_tausch (wenn v.bass_tausch).
export function urteile(
  v: Vergleich,
  s: { sync_ms: number; deck_gegen_deck_ms: number; n: number },
  takte_am_stueck: number,
): { urteil: Urteil; gruende: string[] } {
  let urteil: Urteil;
  const gruende: string[] = [];
  if (takte_am_stueck < 4) {
    urteil = 'unsicher';
    gruende.push('zu_kurz');
  } else if (v.summe.clip_anteil > 0.01) {
    urteil = 'zu_laut';
    gruende.push('summe_clippt');
  } else if (v.pegel_diff_db > 3) {
    urteil = 'zu_laut';
    gruende.push('zu_laut');
  } else if (v.pegel_diff_db < -3) {
    urteil = 'zu_leise';
    gruende.push('zu_leise');
  } else {
    urteil = 'ok';
  }
  if (Number.isFinite(s.sync_ms)) gruende.push(`sync_unvalidiert:${Math.round(s.sync_ms)}`);
  if (v.bass_tausch) gruende.push('bass_tausch');
  return { urteil, gruende };
}

// Ohr T10: Hörschein je Takt, Befehle an den Kern (§4.5), Öffnen-Prüfung für den Server.
export interface Aktion {
  adresse: '/k/hoerschein' | '/k/hoerschein/weg';
  felder: Record<string, unknown>;
}
export interface DeckStand {
  deck: number;
  laeuft: boolean;
  inhalt: string; // §4.5: <material_id>/<basis_bpm·1000>_r<fassung>, '' wenn nichts geladen
  bpm: number; // Basis-Tempo der Fassung (Quell-Bpm); Vergleichs-Bpm der Uhr kommt separat in takt()
}

const MINDESTFENSTER_TAKTE = 4; // gesetzt 2026-09-28, ungemessen (Plan-Kopf)
const QUELL_SPRUNG_TOLERANZ_BEAT = 0.1;
// gesetzt 2026-09-28, ungemessen (Befund Durchstich Instanz i, Task 11): deckt die 1-ms-Quantisierung an beiden
// Fenstergrenzen ab (rund 0,001 Takt bei 128 BPM); 0,05 Takt = 200 ms Luft, weit unter dem, was ein echter Sprung kostet.
const TAKTE_TOLERANZ = 0.05;

function materialIdVon(inhalt: string): string {
  const i = inhalt.indexOf('/');
  return i < 0 ? inhalt : inhalt.slice(0, i);
}

// Läuft die Quellposition im Fenster ohne Sprung durch (§9 Kommentar Task 10)? Liefert den Beat, ab dem der
// längste ununterbrochene Lauf bis zum Fensterende beginnt, sowie die Quellwerte an Anfang/Ende dieses Laufs.
function laengsterLauf(saetze: Satz[], quellBpm: number, masterBpm: number): { vonBeat: number; quellVon: number; quellBis: number } | null {
  if (saetze.length === 0) return null;
  let startIdx = 0;
  for (let i = 1; i < saetze.length; ++i) {
    const dBeat = saetze[i].beat - saetze[i - 1].beat;
    const dQuell = saetze[i].quell - saetze[i - 1].quell;
    const erwartet = dBeat * (quellBpm / masterBpm);
    if (Math.abs(dQuell - erwartet) > QUELL_SPRUNG_TOLERANZ_BEAT) startIdx = i; // Sprung: der Lauf beginnt hier neu
  }
  return { vonBeat: saetze[startIdx].beat, quellVon: saetze[startIdx].quell, quellBis: saetze[saetze.length - 1].quell };
}

// The partner of a deck for the sync check (decision 3, slice 1): the lowest other deck number of `laufende`, which the caller
// has already reduced to the decks that run with an open channel. null when there is none. Decks 1 and 2 keep each other.
export function partnerVon(deck: number, laufende: readonly number[]): number | null {
  const andere = laufende.filter((n) => n !== deck);
  return andere.length > 0 ? Math.min(...andere) : null;
}

// Je neuer Takt der Master-Uhr aufrufen (Beat überschreitet ein Vielfaches von 4). Reine Berechnung aus dem Ring
// (kein cross-Takt-Gedächtnis für die Kontinuität nötig: das 4-Takt-Fenster selbst trägt den Beleg für
// takte_am_stueck). Zustand hält nur, welcher Schein je Kanal zuletzt ausgestellt wurde (für gueltig()/letzter()
// und um /k/hoerschein/weg zu erkennen).
export class Hoerscheinstelle {
  // Öffentlich (Review-Entscheidung des Umsetzers, nicht im Plan-Text benannt): Oberflaeche.hoerscheine ist eine
  // Referenz auf genau dieses Objekt, damit ein Test direkt hineinschreiben kann (server.test.mjs Fall g) und
  // Hoerscheinstelle.gueltig() denselben Stand sieht.
  readonly scheine: Record<string, Hoerschein> = {};
  private erneuerung = new Map<string, number>();

  takt(l: OhrLeser, uhrBeat: number, bpm: number, decks: DeckStand[], partnerOffen: (deck: number) => boolean): Aktion[] {
    const aktionen: Aktion[] = [];
    for (const d of decks) {
      if (!d.laeuft) continue;
      const kanal = `deck/${d.deck}`;
      const von = uhrBeat - 4 * MINDESTFENSTER_TAKTE;
      const bis = uhrBeat;
      const kanalIdx = envelopeSlotOf(kanal); // the envelope slot of the player strip or tap (pult.json ring)
      const saetzeDeck = l.saetze(kanalIdx, von, bis);
      const saetzeMaster = l.saetze(K.master, von, bis);
      const lauf = laengsterLauf(saetzeDeck, d.bpm, bpm);
      // Gegen die tatsächlich vorhandenen Sätze rechnen (nicht gegen das nominale `bis`): saetze() liefert
      // beat < bis, der letzte Satz liegt also immer ein Quäntchen VOR bis, und der erste Satz mit beat ≥ von
      // liegt ein Quäntchen NACH von (1-kHz-Raster, 1 ms Quantisierung an beiden Fenstergrenzen). Ohne
      // Toleranz fällt takte_am_stueck dadurch selbst bei einem lückenlosen Fenster knapp unter 4 (Befund
      // Durchstich Instanz i: 'zu_kurz' in jedem Takt, obwohl quell_von/quell_bis den vollen Fenster-Beleg
      // zeigen; ~/messungen/2026-09-28-ohr-slice3/durchstich.txt). TAKTE_TOLERANZ deckt das ab, ohne einen
      // echten Sprung (der Beträge in Beats, nicht in Millisekunden kostet) zu verdecken.
      const roh = lauf && saetzeDeck.length > 0 ? (saetzeDeck[saetzeDeck.length - 1].beat - lauf.vonBeat) / 4 : 0;
      const takteAmStueck = roh + TAKTE_TOLERANZ;
      const v = vergleiche(saetzeDeck, saetzeMaster);
      const partnerNr = partnerVon(d.deck, decks.filter((x) => x.laeuft && partnerOffen(x.deck)).map((x) => x.deck));
      const saetzePartner = partnerNr !== null ? l.saetze(partnerNr - 1, von, bis) : null;
      const s = sync(saetzeDeck, saetzePartner, bpm);
      const { urteil, gruende } = urteile(v, s, takteAmStueck);

      const materialId = d.inhalt ? materialIdVon(d.inhalt) : 'ohne';
      const hsId = `ohr-${d.deck}-${materialId}`;
      const alt = this.scheine[kanal];
      const neuInhalt = alt?.inhalt !== d.inhalt;
      const erneuerungNr = neuInhalt ? 0 : (this.erneuerung.get(kanal) ?? 0) + 1;
      this.erneuerung.set(kanal, erneuerungNr);

      const schein: Hoerschein = {
        hs_id: hsId, kanal, inhalt: d.inhalt, deck: d.deck, bpm: d.bpm,
        gemessen_von_beat: von, gemessen_bis_beat: bis, gueltig_bis_beat: bis + 64,
        quell_von: lauf?.quellVon ?? NaN, quell_bis: lauf?.quellBis ?? NaN, erneuerung: erneuerungNr,
        sync_ms: s.sync_ms, deck_gegen_deck_ms: s.deck_gegen_deck_ms, lufs_kurz: v.neu.lufs, pegel_diff_db: v.pegel_diff_db,
        baender_db: v.neu.baender_db, urteil, gruende,
        laufend_baender_db: v.laufend_baender_db, ueberdeckung: v.ueberdeckung,
        summe_spitze_db: v.summe.spitze_obergrenze_db, clip_anteil: v.summe.clip_anteil, eq_vorschlag: v.eq_vorschlag,
      };
      const warOk = alt?.urteil === 'ok';
      this.scheine[kanal] = schein;

      if (urteil === 'ok') {
        // §4.5 Feldreihenfolge: id, quelle, hs_id, kanal, inhalt, urteil, bpm_messung, gueltig_bis_beat, quell_von,
        // quell_bis, sync_ms, pegel_diff_db, lufs_kurz. id/quelle setzt der Server (Aktion trägt sie ohne).
        aktionen.push({
          adresse: '/k/hoerschein',
          felder: {
            hs_id: schein.hs_id, kanal: schein.kanal, inhalt: schein.inhalt, urteil: schein.urteil,
            bpm_messung: bpm, gueltig_bis_beat: schein.gueltig_bis_beat, quell_von: schein.quell_von,
            quell_bis: schein.quell_bis, sync_ms: schein.sync_ms, pegel_diff_db: schein.pegel_diff_db,
            lufs_kurz: schein.lufs_kurz,
          },
        });
      } else if (warOk) {
        aktionen.push({ adresse: '/k/hoerschein/weg', felder: { hs_id: schein.hs_id } });
      }
    }
    return aktionen;
  }

  letzter(deck: number): Hoerschein | null {
    return this.scheine[`deck/${deck}`] ?? null;
  }

  gueltig(kanal: string, inhalt: string, uhrBeat: number): Hoerschein | null {
    const s = this.scheine[kanal];
    if (!s || s.urteil !== 'ok' || s.inhalt !== inhalt || uhrBeat > s.gueltig_bis_beat) return null;
    return s;
  }
}

// ---- Oscilloscope: condenses the 1 ms envelope records of one channel (Hand tool `oszilloskop`, GET /oszi) ----
// This is the envelope ring (peak, band RMS per 48-sample window), not samples: a true sample jump is invisible here.
// Channels the kern writes into the ring (core_signalbox.cpp huellen_block: ring index = mixer order). 8..11 are the Baukasten streams
// erz/5..7 and erz/9; erz/10 sits in the extension channel 16 behind the 16-channel block (wave 28 K4; a kern from before has no slot for it). A kern from
// before the slot fix wrote the slots 8 and 9 for erz/6 and erz/7 and nothing for erz/5 and erz/9, so ringKanal() asks the capability file before it
// names a slot.
export const OSZI_KANAELE: Record<string, number> = { ...pultEnvelopeSlotOfName };
const STROM_KANAELE = Object.keys(pultEnvelopeBkStreamSlots);
const KERN_ALT_SLOTS: Record<string, number> = { 'erz/6': 8, 'erz/7': 9 };   // measured on the kern before the slot fix
export type RingKanal = { slot: number } | { fehler: 'kanal' | 'kein_ring_kanal' };

// Which ring slot carries the channel on the RUNNING kern: the capability file next to the ring lists `huellen_slots` (kern-faehigkeiten.json,
// written by the kern at start). Without that key the kern is an old one: its stream slots are shifted, so only what was measured there is named.
export function ringKanal(kanal: string, huellenPfad: string): RingKanal {
  if (!Object.hasOwn(OSZI_KANAELE, kanal)) return { fehler: 'kanal' };
  if (!STROM_KANAELE.includes(kanal)) return { slot: OSZI_KANAELE[kanal] };
  let slots: Record<string, unknown> | null = null;
  try {
    const j = JSON.parse(fs.readFileSync(path.join(path.dirname(huellenPfad), 'kern-faehigkeiten.json'), 'utf8')) as { huellen_slots?: unknown };
    if (j.huellen_slots !== null && typeof j.huellen_slots === 'object') slots = j.huellen_slots as Record<string, unknown>;
  } catch { /* missing or unreadable: an old kern */ }
  const s = slots === null ? KERN_ALT_SLOTS[kanal] : slots[kanal];
  return typeof s === 'number' && Number.isInteger(s) && s >= 0 && s < KANAELE_IM_RING + ZUSATZ_KANAELE ? { slot: s } : { fehler: 'kein_ring_kanal' };
}
export const OSZI_PUNKTE_MAX = 600;
export const OSZI_BODEN_DB = -200;                // silence, finite on purpose (no -Infinity in JSON)
export const OSZI_EINSATZ_SCHWELLE_DB = 6;        // onset: block level rises this far over the quietest of the blocks before
export const OSZI_KLICK_SCHWELLE_DB = 20;         // click suspect: one ms peak exceeds both neighbours by more than this
const OSZI_BLOCK_MS = 10;                         // onset detection works on the median peak of 10 ms blocks
const OSZI_VORLAUF_BLOECKE = 5;
export const OSZI_TOTZEIT_MS = 50;                // dead time after an onset (W27 A1: it replaces the fixed 100 ms pause); a hit this close after an onset is one onset with it (a 30 ms flam; the 10 ms blocks need the room)
const OSZI_HOERBAR_DB = -70;                      // blocks below this never start an onset; click needs the peak above it
const OSZI_PUMP_HOERBAR_DB = -60;                 // beats whose low band stays below this do not count for the pump depth

export interface OsziOpt {
  sek: number;                    // window length in seconds
  bpm: number | null;             // tempo for the pump depth, null or <= 0: no pump depth
  einsatzSchwelleDb?: number;
  klickSchwelleDb?: number;
}

export interface OsziAntwort {
  n: number;
  angefragt_ms: number;
  verfuegbar_ms: number;
  vollstaendig: boolean;
  ms_je_punkt: number;
  huellkurve_min_db: number[];    // per point: lowest peak in dB inside the point's span
  huellkurve_max_db: number[];    // highest peak, so short peaks survive the condensing
  spitze_db: number;
  spitze_t_ms: number;            // <= 0, relative to the window end
  rms_db: number;                 // power sum of the 6 band RMS values, averaged over the window
  einsaetze: { t_ms: number; db: number }[];
  pumptiefe_db: number | null;
  pump_je_schlag: { schlag: number; tiefe_db: number; min_pos: number }[];   // oldest beat first; min_pos 0..1 inside the beat
  klick_verdacht: number[];       // ms relative to the window end
}

const rund1 = (x: number): number => Math.round(x * 10) / 10;
const dbAmp = (x: number): number => (x > 0 ? Math.max(OSZI_BODEN_DB, 20 * Math.log10(x)) : OSZI_BODEN_DB);

export function oszi(saetze: Satz[], opt: OsziOpt): OsziAntwort {
  const angefragt = Math.round(opt.sek * 1000);
  const s = saetze.length > angefragt ? saetze.slice(saetze.length - angefragt) : saetze;
  const n = s.length;
  const ende = n - 1;
  const rel = (i: number): number => i - ende;   // one record per ms
  const einsatzSchwelle = opt.einsatzSchwelleDb ?? OSZI_EINSATZ_SCHWELLE_DB;
  const klickFaktor = 10 ** ((opt.klickSchwelleDb ?? OSZI_KLICK_SCHWELLE_DB) / 20);
  const sp = s.map((x) => (Number.isFinite(x.spitze) && x.spitze > 0 ? x.spitze : 0));

  // envelope: at most OSZI_PUNKTE_MAX points, min and max of the peak per point
  const punkte = Math.min(OSZI_PUNKTE_MAX, n);
  const min_db: number[] = [];
  const max_db: number[] = [];
  for (let p = 0; p < punkte; ++p) {
    const von = Math.floor((p * n) / punkte);
    const bis = Math.floor(((p + 1) * n) / punkte);
    let lo = Infinity;
    let hi = 0;
    for (let i = von; i < bis; ++i) {
      lo = Math.min(lo, sp[i]);
      hi = Math.max(hi, sp[i]);
    }
    min_db.push(rund1(dbAmp(lo === Infinity ? 0 : lo)));
    max_db.push(rund1(dbAmp(hi)));
  }

  // peak and RMS
  let iMax = -1;
  let spMax = 0;
  let leistung = 0;
  for (let i = 0; i < n; ++i) {
    if (sp[i] > spMax) { spMax = sp[i]; iMax = i; }
    let l = 0;
    for (const b of s[i].band) if (Number.isFinite(b)) l += b * b;
    leistung += l;
  }
  const rms = n ? Math.sqrt(leistung / n) : 0;

  // onsets: median peak of 10 ms blocks against the quietest of the blocks before
  const einsaetze: { t_ms: number; db: number }[] = [];
  const bloecke: number[] = [];
  for (let b = 0; (b + 1) * OSZI_BLOCK_MS <= n; ++b) {
    const w = sp.slice(b * OSZI_BLOCK_MS, (b + 1) * OSZI_BLOCK_MS).sort((x, y) => x - y);
    bloecke.push(dbAmp((w[OSZI_BLOCK_MS / 2 - 1] + w[OSZI_BLOCK_MS / 2]) / 2));
  }
  // The detector has no fixed pause. After an onset it follows the level: the peak block since the onset is remembered, and the next onset must rise over the
  // quietest block AFTER that peak (within the lead-in), so a long attack ramp is one onset and a hit on the tail of the last one is a new one as soon as the
  // tail has fallen below it. Only a short dead time (OSZI_TOTZEIT_MS) is fixed. The date is refined from the 10 ms block to the first ms that crosses the threshold.
  const lin = (db: number): number => 10 ** (db / 20);
  let einsatzBlock = -Infinity, spitzeBlock = -1, spitzePegel = -Infinity;
  for (let b = OSZI_VORLAUF_BLOECKE; b < bloecke.length; ++b) {
    const t = b * OSZI_BLOCK_MS;
    const ab = Math.max(b - OSZI_VORLAUF_BLOECKE, spitzeBlock + 1);
    if (t - einsatzBlock * OSZI_BLOCK_MS >= OSZI_TOTZEIT_MS && ab < b && bloecke[b] >= OSZI_HOERBAR_DB) {
      const vorher = Math.max(Math.min(...bloecke.slice(ab, b)), -90);
      if (bloecke[b] - vorher >= einsatzSchwelle) {
        // refine: from the quietest record around the block boundary (the foot of the hit; the tail of the hit before decays into it) the first record
        // that stands einsatzSchwelle over the quiet reference
        const grenze = lin(vorher) * lin(einsatzSchwelle);
        const bis = Math.min(sp.length, t + OSZI_BLOCK_MS / 2);
        let i = (b - 1) * OSZI_BLOCK_MS;
        for (let k = i; k < bis; ++k) if (sp[k] <= sp[i]) i = k;
        while (i < bis && sp[i] < grenze) ++i;
        einsaetze.push({ t_ms: rel(i), db: rund1(bloecke[b] - vorher) });
        einsatzBlock = b;
        spitzeBlock = b;
        spitzePegel = bloecke[b];
        continue;
      }
    }
    // inside the dead time a second hit (a flam) is part of the same onset: its rise moves the peak, so the next onset needs a fall first
    const hit = ab < b && bloecke[b] - Math.max(Math.min(...bloecke.slice(ab, b)), -90) >= einsatzSchwelle;
    if (spitzeBlock >= 0 && (bloecke[b] >= spitzePegel || hit)) { spitzeBlock = b; spitzePegel = Math.max(spitzePegel, bloecke[b]); }
  }

  // pump depth: per whole beat of the master-clock grid (Satz.beat) max/min of the smoothed low-band envelope, averaged
  let pumptiefe: number | null = null;
  const jeSchlag: { schlag: number; tiefe_db: number; min_pos: number }[] = [];
  if (opt.bpm && opt.bpm > 0 && Number.isFinite(opt.bpm)) {
    const takt = 60000 / opt.bpm;
    const schlaege = Math.floor(n / takt);
    if (schlaege >= 1) {
      const glatt = 5;
      const tief = s.map((x) => Math.hypot(x.band[0] || 0, x.band[1] || 0));
      const tiefDb: number[] = [];
      for (let i = 0; i + glatt <= n; ++i) {
        let m = 0;
        for (let k = 0; k < glatt; ++k) m += tief[i + k];
        tiefDb.push(dbAmp(m / glatt));
      }
      let summe = 0;
      let zaehl = 0;
      // Beat windows: the master-clock beat of each record (Satz.beat) cuts the series at whole beats of the grid, so min_pos is a phase inside the
      // beat and does not depend on the moment of the call. Records without a finite beat fall back to windows counted back from the window end.
      const beatOk = s.length > 0 && s.every((x) => Number.isFinite(x.beat));
      const fenster: { von: number; bis: number; beat0: number }[] = [];
      if (beatOk) {
        const halb = Math.floor(glatt / 2);   // the smoothed value i belongs to the records i..i+glatt-1, its centre is i+halb
        let von = 0;
        for (let i = 1; i <= tiefDb.length; ++i) {
          const fort = i < tiefDb.length && Math.floor(s[i + halb].beat) === Math.floor(s[von + halb].beat);
          if (fort) continue;
          if (i - von >= 0.95 * takt) fenster.push({ von, bis: i, beat0: Math.floor(s[von + halb].beat) });   // a beat cut by the window edge is shorter and drops out
          von = i;
        }
      } else {
        for (let j = 0; j < schlaege; ++j) fenster.unshift({ von: Math.round(n - (j + 1) * takt), bis: Math.round(n - j * takt), beat0: NaN });
      }
      for (const w of fenster) {
        const { von, bis } = w;
        let hi = OSZI_BODEN_DB;
        let lo = Infinity;
        let iLo = von;
        for (let i = von; i < Math.min(bis, tiefDb.length); ++i) {
          hi = Math.max(hi, tiefDb[i]);
          if (tiefDb[i] < lo) { lo = tiefDb[i]; iLo = i; }
        }
        if (lo === Infinity || hi < OSZI_PUMP_HOERBAR_DB) continue;
        const tiefe = hi - Math.max(lo, -90);
        summe += tiefe;
        zaehl += 1;
        const pos = beatOk ? s[iLo + Math.floor(glatt / 2)].beat - w.beat0 : (iLo - von) / (bis - von);
        jeSchlag.push({ schlag: 0, tiefe_db: rund1(tiefe), min_pos: Math.round(Math.min(1, Math.max(0, pos)) * 100) / 100 });
      }
      jeSchlag.forEach((b, k) => { b.schlag = k + 1; });
      pumptiefe = zaehl ? rund1(summe / zaehl) : 0;
    }
  }

  // click suspects: one ms whose peak exceeds both neighbours by more than the threshold
  const klick: number[] = [];
  const hoerbar = 10 ** (OSZI_HOERBAR_DB / 20);
  for (let i = 1; i < n - 1; ++i) {
    if (sp[i] > hoerbar && sp[i] > klickFaktor * sp[i - 1] && sp[i] > klickFaktor * sp[i + 1]) klick.push(rel(i));
  }

  return {
    n,
    angefragt_ms: angefragt,
    verfuegbar_ms: n,
    vollstaendig: n >= angefragt,
    ms_je_punkt: punkte ? Math.round((n / punkte) * 10) / 10 : 0,
    huellkurve_min_db: min_db,
    huellkurve_max_db: max_db,
    spitze_db: rund1(dbAmp(spMax)),
    spitze_t_ms: iMax >= 0 ? rel(iMax) : 0,
    rms_db: rund1(dbAmp(rms)),
    einsaetze,
    pumptiefe_db: pumptiefe,
    pump_je_schlag: jeSchlag,
    klick_verdacht: klick,
  };
}

// ---- Per bar: the ring condensed to whole bars of the master clock (GET /ohr/takte, the hand tool `mischung` with strom) ----
export interface TaktMessung {
  takt: number;                 // bar number of the master clock (1-based, like lage uhr.takt)
  n: number;                    // records (ms) in the bar
  spitze_db: number;
  rms_db: number;               // power sum of the six band RMS values, averaged over the bar
  baender_db: number[];         // six bands: RMS over the bar in dB (sub, tief, tiefmitte, mitte, praesenz, hoch)
  einsaetze: number;            // onsets inside the bar (transient density)
  einsatz_ms?: number[];        // W25 F5: where those onsets lie, ms after the first record of the bar (records are 1 ms); only when the bar has onsets
  praesenz_rel_db: number;      // 2-6 kHz against the body (90 Hz-2 kHz), bar mean power, dB
  praesenz_rel_spitze_db: number; // the same ratio in the loudest 100 ms block of the bar
}
const TAKT_TOLERANZ_BEAT = 0.02;       // a bar is whole when its first and last record lie within this of the bar lines
const PRAESENZ_BLOCK_MS = 100;
const PRAESENZ_HOERBAR_DB = -60;       // presence below this (band RMS, dBFS) is not judged: the ratio stays at the floor
const PRAESENZ_GRENZE_DB = 60;         // ratio clamp: a stream without body must not read as Infinity

const leistungDb = (p: number): number => (p > 0 ? Math.max(OSZI_BODEN_DB, 10 * Math.log10(p)) : OSZI_BODEN_DB);

// saetze: the ring records of ONE channel, oldest first. Only bars that lie completely inside the records count (counted by the `beat` of
// the records, so a tempo ramp does not shift them); the newest `takte` of them, oldest first. A backward jump of the clock starts over.
// The bar before the newest `takte` (when there is one) only gives the onset detection its lead-in: a hit on the first bar line of the
// first reported bar would otherwise be missed, because an onset needs 50 ms of quiet-or-lower signal before it.
export function takteMessen(saetze: Satz[], opt: { proTakt: number; takte: number }): TaktMessung[] {
  const pt = opt.proTakt > 0 ? opt.proTakt : 4;
  const gruppen: { takt: number; von: number; bis: number }[] = [];   // index ranges [von, bis) into `serie`
  const serie: Satz[] = [];
  let vorher = -Infinity;
  for (const x of saetze) {
    if (!Number.isFinite(x.beat)) continue;
    if (x.beat < vorher - 0.5) { gruppen.length = 0; serie.length = 0; }
    vorher = x.beat;
    const takt = Math.floor(x.beat / pt);
    const g = gruppen[gruppen.length - 1];
    if (g && g.takt === takt) g.bis = serie.length + 1;
    else gruppen.push({ takt, von: serie.length, bis: serie.length + 1 });
    serie.push(x);
  }
  const ganz = gruppen.filter((g) => serie[g.von].beat - g.takt * pt <= TAKT_TOLERANZ_BEAT && (g.takt + 1) * pt - serie[g.bis - 1].beat <= TAKT_TOLERANZ_BEAT);
  const letzte: typeof ganz = [];   // the newest run of consecutive whole bars, at most `takte` plus one bar of lead-in for the onsets
  for (let i = ganz.length - 1; i >= 0 && letzte.length < Math.max(1, opt.takte) + 1; --i) {
    if (letzte.length > 0 && ganz[i].takt + 1 !== letzte[0].takt) break;
    letzte.unshift(ganz[i]);
  }
  if (letzte.length === 0) return [];
  // the onsets are found over the contiguous bars so that a hit on the bar line still has its lead-in; whole bars only, in order
  const reihe: Satz[] = [];
  const grenzen: number[] = [];
  for (const g of letzte) { grenzen.push(reihe.length); for (let i = g.von; i < g.bis; ++i) reihe.push(serie[i]); }
  grenzen.push(reihe.length);
  const einsaetze = oszi(reihe, { sek: reihe.length / 1000, bpm: null }).einsaetze;
  const ausgabe = letzte.length > opt.takte ? 1 : 0;   // the lead-in bar (if there is one beyond `takte`) is measured against, not reported
  return letzte.map((g, k) => ({ g, k })).slice(ausgabe).map(({ g, k }) => {
    const von = grenzen[k], bis = grenzen[k + 1], n = bis - von;
    let sp = 0, leist = 0;
    const bandL = new Array<number>(6).fill(0);
    for (let i = von; i < bis; ++i) {
      const x = reihe[i];
      if (Number.isFinite(x.spitze)) sp = Math.max(sp, x.spitze);
      for (let b = 0; b < 6; ++b) { const v = Number.isFinite(x.band[b]) ? x.band[b] : 0; bandL[b] += v * v; leist += v * v; }
    }
    const verhaeltnis = (pBody: number, pPraes: number): number => (pPraes <= 10 ** (PRAESENZ_HOERBAR_DB / 10) ? -PRAESENZ_GRENZE_DB
      : pBody <= 0 ? PRAESENZ_GRENZE_DB : Math.max(-PRAESENZ_GRENZE_DB, Math.min(PRAESENZ_GRENZE_DB, 10 * Math.log10(pPraes / pBody))));
    let spitzeV = -PRAESENZ_GRENZE_DB;
    for (let b0 = von; b0 + PRAESENZ_BLOCK_MS <= bis; b0 += PRAESENZ_BLOCK_MS) {
      let body = 0, pr = 0;
      for (let i = b0; i < b0 + PRAESENZ_BLOCK_MS; ++i) {
        const x = reihe[i];
        for (let b = 1; b <= 3; ++b) body += (x.band[b] || 0) ** 2;
        pr += (x.band[4] || 0) ** 2;
      }
      spitzeV = Math.max(spitzeV, verhaeltnis(body / PRAESENZ_BLOCK_MS, pr / PRAESENZ_BLOCK_MS));
    }
    const mittel = verhaeltnis((bandL[1] + bandL[2] + bandL[3]) / n, bandL[4] / n);
    const imTakt = einsaetze.map((e) => reihe.length - 1 + e.t_ms).filter((idx) => idx >= von && idx < bis).map((idx) => idx - von);
    return {
      takt: g.takt + 1, n, spitze_db: rund1(dbAmp(sp)), rms_db: rund1(leistungDb(leist / n)),
      baender_db: bandL.map((l) => rund1(leistungDb(l / n))),
      einsaetze: imTakt.length, ...(imTakt.length > 0 ? { einsatz_ms: imTakt } : {}),
      praesenz_rel_db: rund1(mittel), praesenz_rel_spitze_db: rund1(Math.max(spitzeV, mittel)),
    };
  });
}
