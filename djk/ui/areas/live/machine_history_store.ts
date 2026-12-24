// The launch history store of the machine area (groovebox D7, moved out of machine.ts): the side file `maschine_verlauf.json` of the live container's
// folder, loaded once per folder, written at most once per second (a stop at once), and the answer of GET /maschine/verlauf.
import fs from 'node:fs';
import path from 'node:path';
import type { ProjZugang } from '../proj/area.ts';
import type { Antwort } from '../proj/session.ts';
import { leseDatei, leereDatei, stoppEintrag, type VerlaufDatei } from '../../project/machine_history.ts';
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
  constructor(h: VerlaufHost) { this.h = h; }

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
    v.datei.plaetze[String(platz)] = f(v.datei.plaetze[String(platz)] ?? []);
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
