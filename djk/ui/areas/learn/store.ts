// S19 (MIDI learn): the learn tables in the controller folder, normal Mapping-v1 files (INTERFACES 7.2). The kern has eight raw MIDI inputs
// midi_ein_1..8 and one table per input (slot = place): place 1 is lernen.json with the reserved device name "lernen", the places 2..8 are
// lernen-<k>.json with the name "lernen-<k>". A learned CC therefore belongs to the device on that place; two controllers that send the same CC
// do not collide. A source is a CC or a note of the device: a CC drives a continuous target (art "absolut") or, as a button, a switch or deck action
// (art "taste"); a note (a pad) drives a switch or deck action. One source (place, typ, channel, number) drives one target, as the kern loader
// demands (one entry per message). This store reads and writes the files: entries the server writes carry no "kurve" (default curve of the control), one entry
// per line, atomically, with a .bak of the previous file. A file that does not parse or has the wrong shape is reported ("kaputt") and never
// overwritten; entries the server did not write survive every change unchanged.
import fs from 'node:fs';
import path from 'node:path';
import { schreibeAtomar } from '../../atomar.ts';

export class LernFehler extends Error {
  readonly grund: string;
  readonly code: number;
  readonly text: string;
  constructor(grund: string, code = 400, text = '') { super(text ? `${grund}: ${text}` : grund); this.grund = grund; this.code = code; this.text = text; }
}
export const PLAETZE = 8;
/** The sentence of the refusal when the knob that was moved carries a controller macro (also shown in the learn window). */
export const MAKRO_AUF_KNOPF = 'that knob drives a controller macro; delete the macro first, then learn it';
/** Device name of a place for /k/mapping and the file name without .json: place 1 keeps the reserved name "lernen". */
export const lernName = (platz: number): string => (platz === 1 ? 'lernen' : `lernen-${platz}`);
export type Typ = 'cc' | 'note';
export type Art = 'absolut' | 'taste';
// typ and art are left out while they are the default ('cc', 'absolut'): a knob assignment reads and prints as it always did; a button or pad carries both.
// stufen: a button or pad that steps a continuous target through N equidistant positions and wraps (art taste + stufen N, core/hand mapping.cpp); a
// selector of a synth panel with N options is driven this way. Absent on every other entry.
// hold: a button or pad that keeps a switch or a 0..1 knob on while it is down (art taste + hold true, core/hand mapping.cpp).
export interface Zuordnung { pfad: string; kanal: number; nr: number; platz: number; typ?: Typ; art?: Art; stufen?: number; hold?: true }
export type Eintrag = Record<string, unknown>;
/** What a place's encoder setting adds to an entry (INTERFACES 7.2): `endlos` (an endless encoder) and/or `faktor` (sensitivity, never 1). */
export interface EncoderFelder { endlos?: true; faktor?: number }
/** An assignment to write (the place is given apart): what zuordne takes, and what ersetzeKnoepfe replaces a table with. */
export type Neu = Omit<Zuordnung, 'platz'>;
/** A controller macro as the page and the learn window read it: one knob (place, channel, CC) and up to eight targets with their range. */
export interface MakroEintrag { ziel: string; platz: number; kanal: number; nr: number; name?: string; ziele: { ziel: string; von: number; bis: number }[] }
const BK_ZIEL = /\/bk\/\d+$/;
const RACK_ZIEL = /^rack\/[1-9][0-9]?\/m[1-4]$/;   // a rack macro row: rack/<slot>/m<n>
const INS_ZIEL = /^ins\/[a-z]+\/[1-9][0-9]*\/.+$/;   // a row of an effect stage: ins/<kind>/<slot>/<field>
const STRIP_ZIEL = /^(grp|ret)\/[1-9][0-9]*\/.+$|^pm\/fader$|^master\/(pegel|kleber)$/;
// a mixer strip row: grp/<n>/..., ret/<n>/..., pm/fader, the live master level and glue (above)
/** What ersetzeKnoepfe replaces: 'bk' graph knobs, 'alle' every learned entry, 'folgen' graph knobs, rack macros and effect stage rows (the controller follow). */
/** `auchWeg`: every entry (target and source) the follow wrote last time; in modus 'folgen' exactly an entry with that target AND that source goes, whatever kind of row
 *  it is. This is the one rule that takes the previous card's rows off the knobs; an entry the human learned by hand has another target or another source and stays. */
/** `nurGemerkt`: modus 'folgen' takes away only the entries `auchWeg` names (the follow's memory), never the fallback by kind of row (a place that stopped following). */
export interface ErsetzOpt { auchWeg?: readonly Neu[]; behalte?: ReadonlyMap<number, readonly Neu[]>; nurGemerkt?: boolean }
/* `behalte` (every modus): what the follow wrote on OTHER places (place -> entries). Such an entry (same target AND same source) stays when `neu` takes its target:
 *  two following places hold the same rows. A hand-learned entry of another place on that target still goes. */
export type ErsetzModus = 'bk' | 'alle' | 'folgen';   // a graph knob row: <x>/bk/<k>, spur/<n>/bk/<k>
// eintraege: the raw entries of all places one after the other (reading only); zuordnungen: the entries the learn flow writes (knob, button, pad) with their place
export interface Stand { datei: 'fehlt' | 'ok' | 'kaputt'; eintraege: Eintrag[]; zuordnungen: Zuordnung[] }
interface PlatzStand { datei: 'fehlt' | 'ok' | 'kaputt'; eintraege: Eintrag[] }

const istObjekt = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
// channel 0 is "any channel" (an entry written by a preset): it is the same source as every channel of that number
const gleicheQuelle = (e: Eintrag, typ: Typ, kanal: number, nr: number): boolean => { const n = e.nachricht; return istObjekt(n) && n.typ === typ && n.nr === nr && (n.kanal === kanal || n.kanal === 0 || kanal === 0); };

/** The exact identity of a source (type, channel, number): channel 0 is no wildcard here. The follow's memory names the rows it wrote by this identity. */
const genauQuelle = (e: Eintrag, typ: Typ, kanal: number, nr: number): boolean => { const n = e.nachricht; return istObjekt(n) && n.typ === typ && n.nr === nr && n.kanal === kanal; };

// An entry as the learn flow writes it: a CC "absolut" on a continuous target, a CC or a note "taste" on a switch or deck action. Anything else
// (relativ, beruehrung, a note "absolut") is not ours and stays out of the list.
function alsZuordnung(e: Eintrag, platz: number): Zuordnung | null {
  const n = e.nachricht;
  if (e.ziele !== undefined) return null;   // a controller macro (steuermakro/<n>): never an assignment, so presets, FOLLOW and capture leave it alone
  if (!istObjekt(n) || (n.typ !== 'cc' && n.typ !== 'note') || (e.art !== 'absolut' && e.art !== 'taste') || typeof e.ziel !== 'string') return null;
  if (n.typ === 'note' && e.art !== 'taste') return null;
  if (!Number.isInteger(n.kanal) || !Number.isInteger(n.nr)) return null;
  const stufen = e.art === 'taste' && Number.isInteger(e.stufen) && (e.stufen as number) >= 2 && (e.stufen as number) <= 16 ? { stufen: e.stufen as number } : {};
  const hold = e.art === 'taste' && e.hold === true ? { hold: true as const } : {};
  return { pfad: e.ziel, kanal: n.kanal as number, nr: n.nr as number, platz, ...(n.typ === 'note' ? { typ: 'note' as const } : {}), ...(e.art === 'taste' ? { art: 'taste' as const } : {}), ...stufen, ...hold };
}

/** The fields of a button entry beyond its art: the stepping positions or the hold */
const tasteFelder = (z: { art?: Art; stufen?: number; hold?: true }): { stufen?: number; hold?: true } =>
  (z.art !== 'taste' ? {} : z.hold ? { hold: true } : z.stufen ? { stufen: z.stufen } : {});

export class LernSpeicher {
  readonly ordner: string;
  readonly datei: string;                              // the file of place 1 (kept for callers that name it)
  // The encoders of a place (areas/learn/faktor.ts): for a place, the function that gives an entry its "endlos" and "faktor" fields (an empty object: neither). Set by the learn
  // area; without it no entry carries them. Applied to every entry of the place whenever its file is written, so the table follows the place's setting.
  private faktorVon: ((platz: number) => (e: Eintrag) => EncoderFelder) | null = null;
  setzeFaktor(f: ((platz: number) => (e: Eintrag) => EncoderFelder) | null): void { this.faktorVon = f; }
  private mitFaktor(platz: number, eintraege: Eintrag[]): Eintrag[] {
    if (!this.faktorVon) return eintraege;
    const f = this.faktorVon(platz);
    return eintraege.map((e) => {
      const w = f(e);
      if ((e.faktor ?? 1) === (w.faktor ?? 1) && (e.endlos === true) === (w.endlos === true) && !('faktor' in e && w.faktor === undefined) && !('endlos' in e && w.endlos === undefined)) return e;
      const { faktor: _f, endlos: _en, ...rest } = e;
      return { ...rest, ...(w.endlos ? { endlos: true } : {}), ...(w.faktor !== undefined ? { faktor: w.faktor } : {}) };
    });
  }
  /** Re-apply the places' factors to the tables on disk (the setting of a place changed). Answers the places whose file changed; a damaged file stops it (409). */
  faktorenAnwenden(): number[] {
    const alle = this.gesund(), geaendert: number[] = [];
    alle.forEach((p, i) => {
      if (p.datei === 'fehlt') return;
      const neu = this.mitFaktor(i + 1, p.eintraege);
      if (neu.every((e, k) => e === p.eintraege[k])) return;
      this.schreibe(i + 1, neu);
      geaendert.push(i + 1);
    });
    return geaendert;
  }
  private readonly hatteKeine = new Set<number>();     // places whose file did not exist before the last write: a restore removes it
  constructor(ordner: string) { this.ordner = ordner; this.datei = this.pfad(1); }
  pfad(platz: number): string { return path.join(this.ordner, `${lernName(platz)}.json`); }

  private liesPlatz(platz: number): PlatzStand {
    let text: string;
    try { text = fs.readFileSync(this.pfad(platz), 'utf8'); } catch (e) {
      return { datei: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'fehlt' : 'kaputt', eintraege: [] };
    }
    let j: unknown;
    try { j = JSON.parse(text); } catch { return { datei: 'kaputt', eintraege: [] }; }
    if (!istObjekt(j) || j.version !== 1 || j.geraet !== lernName(platz) || typeof j.quelle_port !== 'string' || !Array.isArray(j.eintraege) || !j.eintraege.every(istObjekt)) {
      return { datei: 'kaputt', eintraege: [] };
    }
    return { datei: 'ok', eintraege: j.eintraege as Eintrag[] };
  }

  // All places together. One damaged file makes the whole state "kaputt": learning is refused until it is repaired, nothing is overwritten.
  lies(): Stand {
    const alle = Array.from({ length: PLAETZE }, (_, i) => ({ platz: i + 1, ...this.liesPlatz(i + 1) }));
    if (alle.some((p) => p.datei === 'kaputt')) return { datei: 'kaputt', eintraege: [], zuordnungen: [] };
    if (alle.every((p) => p.datei === 'fehlt')) return { datei: 'fehlt', eintraege: [], zuordnungen: [] };
    return { datei: 'ok', eintraege: alle.flatMap((p) => p.eintraege),
      zuordnungen: alle.flatMap((p) => p.eintraege.map((e) => alsZuordnung(e, p.platz)).filter((z): z is Zuordnung => z !== null)) };
  }

  private text(platz: number, eintraege: Eintrag[]): string {
    const kopf = `{"version":1,"geraet":"${lernName(platz)}","quelle_port":"midi_ein_${platz}","eintraege":[\n`;
    return kopf + eintraege.map((e) => ` ${JSON.stringify(e)}`).join(',\n') + (eintraege.length ? '\n' : '') + ']}\n';
  }

  private schreibe(platz: number, eintraege: Eintrag[]): void {
    const datei = this.pfad(platz), vorhanden = fs.existsSync(datei);
    if (vorhanden) this.hatteKeine.delete(platz); else this.hatteKeine.add(platz);
    if (vorhanden) fs.copyFileSync(datei, `${datei}.bak.${process.pid}`), fs.renameSync(`${datei}.bak.${process.pid}`, `${datei}.bak`);
    schreibeAtomar(datei, this.text(platz, this.mitFaktor(platz, eintraege)));
  }

  private gesund(): PlatzStand[] {
    const alle = Array.from({ length: PLAETZE }, (_, i) => this.liesPlatz(i + 1));
    if (alle.some((p) => p.datei === 'kaputt')) throw new LernFehler('lernen_datei_kaputt', 409);
    return alle;
  }

  // One source of one device <-> one target: a new assignment removes the entry with the same message (typ, channel, number) on its place and every
  // entry with the same target on any place. Answers the places whose file changed (the kern reloads exactly those).
  zuordne(z: Omit<Zuordnung, 'platz'> & { platz?: number }): number[] {
    const ziel = z.platz ?? 1, typ = z.typ ?? 'cc', art = z.art ?? 'absolut';
    if (typ === 'note' && art !== 'taste') throw new LernFehler('argument_ungueltig', 400, 'a note can only drive a switch or a deck action (art taste)');
    const alle = this.gesund(), geaendert: number[] = [];
    // A knob that carries a controller macro is not learned over: the macro stays and the learn step says why (delete the macro card first).
    if (alle[ziel - 1]?.eintraege.some((e) => Array.isArray(e.ziele) && gleicheQuelle(e, typ, z.kanal, z.nr))) throw new LernFehler('lernen_makro_auf_knopf', 409, MAKRO_AUF_KNOPF);
    alle.forEach((p, i) => {
      const platz = i + 1;
      const rest = p.eintraege.filter((e) => e.ziel !== z.pfad && !(platz === ziel && gleicheQuelle(e, typ, z.kanal, z.nr)));
      if (platz === ziel) rest.push({ nachricht: { typ, kanal: z.kanal, nr: z.nr }, ziel: z.pfad, art, ...tasteFelder({ ...z, art }) });
      else if (rest.length === p.eintraege.length) return;
      this.schreibe(platz, rest);
      geaendert.push(platz);
    });
    return geaendert;
  }

  // Controller follow and presets: replace the learn entries of ONE place in a single write. modus 'bk' (default): the entries that point at a graph knob
  // row (<x>/bk/<k>, spur/<n>/bk/<k>) go and `neu` comes; modus 'alle': every entry the learn flow writes goes (a fest preset). Entries the server did not
  // write stay in both. The uniqueness rule holds as in zuordne: an entry of another place on a target of `neu` goes (modus 'folgen': not a rack macro or effect stage row, a place that does not follow keeps what it learned). A new entry whose source (typ, channel,
  // number) already drives an entry that stays is not written and comes back in `kollidiert`; the first of two new entries on one target or on one source wins.
  // A place whose entries do not change is not written (no .bak, no file created). Answers the places whose file changed (the kern reloads exactly those).
  ersetzeKnoepfe(platz: number, neu: Neu[], modus: ErsetzModus = 'bk', eigeneQuellen: readonly Neu[] = [], opt: ErsetzOpt = {}): { plaetze: number[]; gesetzt: Neu[]; kollidiert: Neu[] } {
    const alle = this.gesund();
    const eigen = alle[platz - 1].eintraege;
    // modus 'folgen': an own rack macro entry (rack/<slot>/m<n>) and an effect stage entry (ins/...) in the fallback go only when its source is one the follow drives (`eigeneQuellen`, the
    // encoders of the model, or a source of `neu`): an insert knob the user learned by hand on another control stays. A bk entry goes when `neu` has a bk entry
    // (the focus had a base), when its source is one of `neu`, or when its source is one the follow drives (a knob beyond the rows of a short stage).
    const neuHatBk = neu.some((z) => BK_ZIEL.test(z.pfad));
    const quelleNeu = (e: Eintrag): boolean => neu.some((z) => gleicheQuelle(e, z.typ ?? 'cc', z.kanal, z.nr));
    const quelleFolgen = (e: Eintrag): boolean => quelleNeu(e) || eigeneQuellen.some((z) => gleicheQuelle(e, z.typ ?? 'cc', z.kanal, z.nr));
    const geht = (e: Eintrag): boolean => {
      if (alsZuordnung(e, platz) === null) return false;
      const z = typeof e.ziel === 'string' ? e.ziel : '';
      if (modus === 'alle') return true;
      if (modus === 'folgen') {
        if (opt.auchWeg?.some((w) => w.pfad === z && genauQuelle(e, w.typ ?? 'cc', w.kanal, w.nr))) return true;   // what the follow wrote itself: always
        if (opt.auchWeg?.some((w) => w.pfad === z && gleicheQuelle(e, w.typ ?? 'cc', w.kanal, w.nr))) return false;   // the same CC number on another channel is a hand entry, it stays (C3)
        if (opt.nurGemerkt) return false;
        // fallback for entries the follow wrote before its memory was kept in a file (no memory file yet): by kind of row and by source
        return (RACK_ZIEL.test(z) && quelleFolgen(e)) || (INS_ZIEL.test(z) && quelleFolgen(e)) || (BK_ZIEL.test(z) && (neuHatBk || quelleFolgen(e)));
      }
      return BK_ZIEL.test(z);
    };
    const bleibt = eigen.filter((e) => !geht(e));
    const gesetzt: Neu[] = [], kollidiert: Neu[] = [];
    const ziele = new Set<string>();
    // One target has one source, with one exception: a pad of a device with banks (LPD8) is one entry per bank on the same target, so a note entry may join an
    // earlier NOTE entry of this call on its target (a CC never joins another entry). A target an entry that stays already holds is never joined.
    const notenZiel = new Set<string>();
    for (const z of neu) {
      const typ = z.typ ?? 'cc';
      const quelleBelegt = bleibt.some((e) => gleicheQuelle(e, typ, z.kanal, z.nr)) || gesetzt.some((g) => (g.typ ?? 'cc') === typ && g.nr === z.nr && (g.kanal === z.kanal || g.kanal === 0 || z.kanal === 0));
      const zielBelegt = ziele.has(z.pfad) && !(typ === 'note' && notenZiel.has(z.pfad));
      if (quelleBelegt || zielBelegt || bleibt.some((e) => e.ziel === z.pfad)) { kollidiert.push(z); continue; }
      ziele.add(z.pfad);
      if (typ === 'note') notenZiel.add(z.pfad);
      gesetzt.push(z);
    }
    const eintraegeNeu = this.mitFaktor(platz, [...bleibt, ...gesetzt.map((z) => ({ nachricht: { typ: z.typ ?? 'cc', kanal: z.kanal, nr: z.nr }, ziel: z.pfad, art: z.art ?? 'absolut', ...tasteFelder(z) }))]);
    const geaendert: number[] = [];
    alle.forEach((p, i) => {
      const nr = i + 1;
      const rest = nr === platz ? eintraegeNeu : p.eintraege.filter((e) => typeof e.ziel !== 'string' || !ziele.has(e.ziel) || (modus === 'folgen' && (RACK_ZIEL.test(e.ziel) || INS_ZIEL.test(e.ziel) || STRIP_ZIEL.test(e.ziel))) || (opt.behalte?.get(nr)?.some((w) => w.pfad === e.ziel && genauQuelle(e, w.typ ?? 'cc', w.kanal, w.nr)) ?? false));
      const gleich = rest.length === p.eintraege.length && rest.every((e, k) => JSON.stringify(e) === JSON.stringify(p.eintraege[k]));
      if (gleich) return;
      this.schreibe(nr, rest);
      geaendert.push(nr);
    });
    return { plaetze: geaendert, gesetzt, kollidiert };
  }

  // Controller macros of all places (reading only): the entries with a `ziele` list that have the shape setzeMakro writes.
  makros(): MakroEintrag[] {
    const alle = Array.from({ length: PLAETZE }, (_, i) => ({ platz: i + 1, ...this.liesPlatz(i + 1) }));
    const aus: MakroEintrag[] = [];
    for (const p of alle) for (const e of p.eintraege) {
      const n = e.nachricht;
      if (!Array.isArray(e.ziele) || typeof e.ziel !== 'string' || !istObjekt(n) || n.typ !== 'cc') continue;
      if (!Number.isInteger(n.kanal) || !Number.isInteger(n.nr)) continue;
      const ziele = e.ziele.filter(istObjekt).map((z) => ({ ziel: String(z.ziel), von: Number(z.von), bis: Number(z.bis) }));
      aus.push({ ziel: e.ziel, platz: p.platz, kanal: n.kanal as number, nr: n.nr as number, ...(typeof e.name === 'string' ? { name: e.name } : {}), ziele });
    }
    return aus;
  }

  // One controller macro: on its place the entry with the same source (any kind) and the entry with the same target go, on the other places the entry with the
  // same target; then the new entry is written. Answers the places whose file changed (the kern reloads exactly those).
  setzeMakro(m: MakroEintrag): number[] {
    const alle = this.gesund(), geaendert: number[] = [];
    alle.forEach((p, i) => {
      const platz = i + 1;
      const rest = p.eintraege.filter((e) => e.ziel !== m.ziel && !(platz === m.platz && gleicheQuelle(e, 'cc', m.kanal, m.nr)));
      if (platz === m.platz) {
        rest.push({ nachricht: { typ: 'cc', kanal: m.kanal, nr: m.nr }, ziel: m.ziel, art: 'absolut', ...(m.name ? { name: m.name } : {}), ziele: m.ziele });
      }
      else if (rest.length === p.eintraege.length) return;
      this.schreibe(platz, rest);
      geaendert.push(platz);
    });
    return geaendert;
  }

  loesche(pfad: string): number[] {
    const alle = this.gesund(), geaendert: number[] = [];
    alle.forEach((p, i) => {
      const rest = p.eintraege.filter((e) => e.ziel !== pfad);
      if (rest.length === p.eintraege.length) return;
      this.schreibe(i + 1, rest);
      geaendert.push(i + 1);
    });
    if (geaendert.length === 0) throw new LernFehler('keine_zuordnung', 404);
    return geaendert;
  }

  // The kern refused a new file: put the previous ones back (or remove the ones we just created). Without places: place 1.
  stelleWiederHer(plaetze: number[] = [1]): void {
    for (const platz of plaetze) {
      const datei = this.pfad(platz), bak = `${datei}.bak`;
      if (this.hatteKeine.has(platz)) { fs.rmSync(datei, { force: true }); continue; }
      if (fs.existsSync(bak)) schreibeAtomar(datei, fs.readFileSync(bak, 'utf8'));
    }
  }
}
