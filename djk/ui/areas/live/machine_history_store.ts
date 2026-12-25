// The launch history store of the machine area (groovebox D7, moved out of machine.ts): the side file `maschine_verlauf.json` of the live container's
// folder, loaded once per folder, written at most once per second (a stop at once), and the answer of GET /maschine/verlauf.
import fs from 'node:fs';
import path from 'node:path';
import type { ProjZugang } from '../proj/area.ts';
import type { Antwort } from '../proj/session.ts';
import { leseDatei, leereDatei, lifeEintrag, rowEintrag, stoppEintrag, type Lauf, type VerlaufDatei } from '../../project/machine_history.ts';
import type { MaschinenZelle } from '../../project/model.ts';
import type { LifeState } from '../../project/machine_life.ts';
import { maschineAm } from './machine_am.ts';
import { verlaufDatei } from '../proj/machine_arrangement.ts';
import { PLACE_EXPECTED, ungueltig, type PlatzNr } from './machine_arg.ts';
import { isPlace, pultPlaceNumbers } from '../../../contract/pult.ts';

export const VERLAUF_DATEI = 'maschine_verlauf.json';
const VERLAUF_TAKT_MS = 1000;   // the side file is written at most once per second (and at once on a stop)
const PLAETZE = pultPlaceNumbers;

interface Stand { ordner: string; datei: VerlaufDatei; zuletztMs: number; schmutzig: boolean; timer: NodeJS.Timeout | null }
export interface VerlaufHost {
  zugang: ProjZugang;
  jetzt(): number;
  beatJetzt(): number | null;
  log(o: Record<string, unknown>): void;
}

export class VerlaufSpeicher {
  private stand: Stand | null = null;
  private gewarnt = false;
  private readonly h: VerlaufHost;
  /** What AGAIN holds on a place (set by the server wiring). */
  hold: ((platz: number) => (number | null)[] | undefined) | null = null;
  /** Told after every change of the run history of a place with its newest run (set journal); it must not throw. */
  beiLauf: ((platz: number, lauf: Lauf | null) => void) | null = null;

  /** The run of `platz` that is open, or whose stop is still ahead: what plays when a recording starts. */
  offenerLauf(platz: PlatzNr): Lauf | null {
    const l = (this.von()?.datei ?? verlaufDatei(this.h.zugang)).plaetze[String(platz)]?.at(-1), jetzt = this.h.beatJetzt();
    return l && (l.stopp_beat === undefined || (jetzt !== null && l.stopp_beat > jetzt)) ? l : null;
  }
  constructor(h: VerlaufHost) {
    this.h = h;
    // LIFE turned or a cell replaced while a run is open
    h.zugang.beiStand?.(() => { for (const platz of PLAETZE) { this.noteLife(platz); this.noteRows(platz); } });
  }

  // the cells of the patterns the open run has launched, as last seen (by folder, place, run and pattern)
  private readonly seen = new Map<string, { text: string; zellen: (MaschinenZelle | null)[] }>();

  /** A change of the cells of a launched pattern keeps the old ones in a living run: the export writes what played. */
  private noteRows(platz: PlatzNr): void {
    const o = this.h.zugang.offen(), v = this.stand;
    if (!o || v?.ordner !== o.ordner) return;
    const run = v.datei.plaetze[String(platz)]?.at(-1);
    const e = run && run.stopp_beat === undefined ? maschineAm(o.projekt, platz) : null;
    if (!run || !e) return;
    for (const muster of new Set(run.eintraege.map((x) => x.muster))) {
      const key = `${v.ordner}|${platz}|${run.start_beat}|${muster}`;
      const zellen = e.spuren.map((s) => s.mzellen?.[muster - 1] ?? null), text = JSON.stringify(zellen), was = this.seen.get(key);
      if (was?.text === text) continue;
      this.seen.set(key, { text, zellen: structuredClone(zellen) });
      const bis_beat = this.h.beatJetzt();
      if (was && bis_beat !== null) this.merke(platz, (l) => rowEintrag(l, { muster, bis_beat, zellen: was.zellen }));
    }
  }

  // the LIFE setting of the machine on `platz` as it is now; null = the stored patterns play
  private lifeNow(platz: PlatzNr): LifeState | null {
    const life = maschineAm(this.h.zugang.offen()?.projekt, platz)?.m.life;
    if (!life || life.amount <= 0) return null;
    const hold = this.hold?.(platz);
    return { ...life, ...(hold ? { hold } : {}) };
  }

  /** LIFE or AGAIN of a place changed: the open run of the place records it. */
  noteLife(platz: PlatzNr): void {
    const now = this.lifeNow(platz);
    // without LIFE and without a history that is already loaded there is nothing to record: the file is not read for that
    if (now === null && this.stand?.ordner !== this.h.zugang.offen()?.ordner) return;
    const v = this.von();
    if (!v) return;
    const alt = v.datei.plaetze[String(platz)] ?? [];
    if (alt.length === 0 || alt.at(-1)!.stopp_beat !== undefined) return;
    const neu = lifeEintrag(alt, now, this.h.beatJetzt());
    if (JSON.stringify(neu.at(-1)!.life) !== JSON.stringify(alt.at(-1)!.life)) this.merke(platz, () => neu);
  }

  // the history state of the open live container; null in a module or without a project (they record nothing)
  private von(): Stand | null {
    const o = this.h.zugang.offen();
    if (!o?.projekt.live) return null;
    if (this.stand?.ordner !== o.ordner) {
      if (this.stand?.timer) clearTimeout(this.stand.timer);
      let datei = leereDatei();
      const pfad = path.join(o.ordner, VERLAUF_DATEI);
      try { if (fs.existsSync(pfad)) datei = leseDatei(JSON.parse(fs.readFileSync(pfad, 'utf8'))); } catch (e) {
        if (!this.gewarnt) { this.gewarnt = true; this.h.log({ ereignis: 'maschine_verlauf_lesefehler', text: String(e) }); }
      }
      this.stand = { ordner: o.ordner, datei, zuletztMs: 0, schmutzig: false, timer: null };
    }
    return this.stand;
  }
  private schreibe(v: Stand): void {
    if (v.timer) { clearTimeout(v.timer); v.timer = null; }
    v.zuletztMs = this.h.jetzt(); v.schmutzig = false;
    const pfad = path.join(v.ordner, VERLAUF_DATEI), tmp = `${pfad}.tmp`;
    try { fs.writeFileSync(tmp, JSON.stringify(v.datei)); fs.renameSync(tmp, pfad); } catch (e) {
      if (!this.gewarnt) { this.gewarnt = true; this.h.log({ ereignis: 'maschine_verlauf_schreibfehler', text: String(e) }); }
    }
  }
  // `sofort`: a stop is written at once; everything else at most once per second
  merke(platz: PlatzNr, f: (l: VerlaufDatei['plaetze'][string]) => VerlaufDatei['plaetze'][string], sofort = false): void {
    const v = this.von();
    if (!v) return;
    v.datei.plaetze[String(platz)] = lifeEintrag(f(v.datei.plaetze[String(platz)] ?? []), this.lifeNow(platz), this.h.beatJetzt());   // a new run starts with its LIFE
    this.noteRows(platz);   // and with the cells of what it launched
    this.beiLauf?.(platz, v.datei.plaetze[String(platz)].at(-1) ?? null);
    v.schmutzig = true;
    const warte = v.zuletztMs + VERLAUF_TAKT_MS - this.h.jetzt();
    if (sofort || warte <= 0) { this.schreibe(v); return; }
    if (!v.timer) { v.timer = setTimeout(() => { v.timer = null; if (v.schmutzig) this.schreibe(v); }, warte); v.timer.unref(); }
  }
  // a new core generation stopped everything: the open runs end at the last beat known
  neuerKern(): void {
    const v = this.von();
    if (!v) return;
    const jetzt = this.h.beatJetzt();
    let geaendert = false;
    for (const platz of PLAETZE) {
      const l = v.datei.plaetze[String(platz)] ?? [];
      const letzter = l.at(-1);
      if (letzter && letzter.stopp_beat === undefined) {
        v.datei.plaetze[String(platz)] = stoppEintrag(l, jetzt ?? letzter.eintraege.at(-1)!.ab_beat);
        geaendert = true;
        this.beiLauf?.(platz, v.datei.plaetze[String(platz)].at(-1) ?? null);
      }
    }
    if (geaendert) { v.schmutzig = true; this.schreibe(v); }
  }

  // GET /maschine/verlauf?platz=: no gate but the place; a module or a production project reads the side file of the live container from disk
  lesen(url: URL): Antwort {
    const platzS = url.searchParams.get('platz'), platz = Number(platzS);
    if (platzS === null || !isPlace(platz)) ungueltig(PLACE_EXPECTED);
    // the live container answers from memory (the side file lags by the debounce); any other open project reads the side file of the live container
    const datei = this.von()?.datei ?? verlaufDatei(this.h.zugang);
    const l = datei.plaetze[String(platz)] ?? [];
    const laeufe = l.map((x, i) => ({ nr: i + 1, start_beat: x.start_beat, eintraege: x.eintraege, fill: x.fill,
      ...(x.stopp_beat !== undefined ? { stopp_beat: x.stopp_beat } : {}), offen: x.stopp_beat === undefined })).reverse();
    return { code: 200, j: { laeufe } };
  }
}
