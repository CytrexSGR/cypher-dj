// The access layer of the page server (slice 1, task 3; spec C5 and C7): the one door through which detected layers and correction overlays
// are read and written. Reads answer the merged view (`verschmelze`, quarter fields recomputed from the merged `tempo`); producers write only
// `<art>.json` with grade initial or erkannt; corrections go only into `<art>.korrektur.json` through `schreibeKorrektur` / `nimmZurueck`.
// Every write runs inside the per-source lock of the store. Errors are thrown as `InhaltZugangFehler` ({ code, text }, code = rule code of T1).
// Python twin: djk/inhalt/zugang.py. Text of the contract: djk/contract/inhalt.md.
import { InhaltAblage } from './storage.ts';
import {
  ARTEN, GEERBTE_ARTEN, KORREKTUR_FORMAT, pruefeUmschlag, pruefeStueck, pruefeKorrektur, pruefeQuelle, pruefeVerschmolzen, verschmelze, VIERTEL_ARTEN,
} from './envelope.ts';
import type { Art, Grad, Umschlag, Korrektur, Stueck, Eintrag } from './envelope.ts';
import { viertelNeuBerechnen } from './time.ts';
import type { TempoEintrag } from './time.ts';

/** the kinds that already have a producer in slice 1 (what the analysis job asks for) */
export const ERZEUGTE_ARTEN: readonly Art[] = ['tempo', 'beats', 'takte', 'tonarten', 'stimmung', 'lautheit', 'akkorde', 'onsets', 'noten', 'kurve'];

export class InhaltZugangFehler extends Error {
  code: string;
  text: string;
  constructor(code: string, text: string) { super(`${code}: ${text}`); this.name = 'InhaltZugangFehler'; this.code = code; this.text = text; }
}

/** split a check result "<code>: <text>" */
function ausPruefung(r: string): InhaltZugangFehler {
  const i = r.indexOf(': ');
  return i > 0 ? new InhaltZugangFehler(r.slice(0, i), r.slice(i + 2)) : new InhaltZugangFehler('form', r);
}

const datei = (art: Art) => `${art}.json`;
const korrekturDatei = (art: Art) => `${art}.korrektur.json`;
const sekunden = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const gleicherBereich = (a: [number, number] | null, b: [number, number] | null) => (a === null || b === null ? a === b : a[0] === b[0] && a[1] === b[1]);
const artPruefen = (art: unknown): Art => {
  if (typeof art !== 'string' || !(ARTEN as readonly string[]).includes(art)) throw new InhaltZugangFehler('art_unbekannt', `unknown kind "${String(art)}"`);
  return art as Art;
};

/** the checks of a detected layer read from disk (shared by `lies` and `liesSync`) */
function pruefeErkannt(sha: string, art: Art, x: unknown | null): Umschlag | null {
  if (x === null) return null;
  const f = pruefeUmschlag(x);
  if (f) throw new InhaltZugangFehler('inhalt_defekt', `${datei(art)} of ${sha.slice(0, 16)}: ${f}`);
  const u = x as Umschlag;
  if (u.art !== art || u.quelle_sha !== sha) throw new InhaltZugangFehler('inhalt_defekt', `${datei(art)} of ${sha.slice(0, 16)} names another kind or source`);
  return u;
}

function pruefeKorrekturDatei(sha: string, art: Art, x: unknown | null): Korrektur | null {
  if (x === null) return null;
  const f = pruefeKorrektur(x);
  if (f) throw new InhaltZugangFehler('inhalt_defekt', `${korrekturDatei(art)} of ${sha.slice(0, 16)}: ${f}`);
  const k = x as Korrektur;
  if (k.art !== art || k.quelle_sha !== sha) throw new InhaltZugangFehler('inhalt_defekt', `${korrekturDatei(art)} of ${sha.slice(0, 16)} names another kind or source`);
  return k;
}

/** the last step of a merged read: quarters of the quarter kinds follow the merged tempo, then the merged check */
function mitViertel(sha: string, art: Art, m: Umschlag | null, tempo: Umschlag | null): Umschlag | null {
  if (!m || !VIERTEL_ARTEN.has(art)) return m;
  if (tempo && tempo.eintraege.length >= 2) m.eintraege = viertelNeuBerechnen(art, m.eintraege, tempo.eintraege as unknown as TempoEintrag[]) as Eintrag[];
  const f = pruefeVerschmolzen(m);
  if (f) throw new InhaltZugangFehler('inhalt_defekt', `merged ${art} of ${sha.slice(0, 16)}: ${f}`);
  return m;
}

/** the sha of the mix a source record links to (C8), or null; the record is checked like everywhere else */
function elternAus(sha: string, x: unknown | null): string | null {
  if (x === null) return null;
  const f = pruefeQuelle(x);
  if (f) throw new InhaltZugangFehler('inhalt_defekt', `quelle.json of ${sha.slice(0, 16)}: ${f}`);
  return (x as { abgeleitet_von: { sha: string } | null }).abgeleitet_von?.sha ?? null;
}

/** marks a merged view that came from the mix (D4) */
function mitGeerbt(m: Umschlag | null, geerbt: string | null): Umschlag | null {
  if (m && geerbt) m.geerbt = geerbt;
  return m;
}

export interface ZusammenfassungArt { grad: Grad; erzeuger: { name: string; version: string }; eintraege: number; korrigiert: number; geerbt?: string }
export interface Zusammenfassung { quelle_sha: string; quelle: unknown | null; arten: Record<string, ZusammenfassungArt> }

export class InhaltZugang {
  private readonly ablage: InhaltAblage;
  private readonly jetzt: () => Date;

  constructor(o: { ablage?: InhaltAblage; jetzt?: () => Date } = {}) {
    this.ablage = o.ablage ?? new InhaltAblage();
    this.jetzt = o.jetzt ?? (() => new Date());
  }

  private async leseErkannt(sha: string, art: Art): Promise<Umschlag | null> {
    return pruefeErkannt(sha, art, await this.ablage.liesDatei(sha, datei(art)));
  }

  private async leseKorrektur(sha: string, art: Art): Promise<Korrektur | null> {
    return pruefeKorrekturDatei(sha, art, await this.ablage.liesDatei(sha, korrekturDatei(art)));
  }

  /** The sha of the mix a source is a stem of (C8), or null. The record is checked like everywhere else. */
  private async elternVon(sha: string): Promise<string | null> {
    return elternAus(sha, await this.ablage.liesDatei(sha, 'quelle.json'));
  }

  /**
   * The merged view by default (detected layer plus overlay, quarter fields recomputed from the merged tempo), or one layer as stored.
   * Null when nothing is known for the kind. A stem without an own detected layer of an inherited kind (D4) reads its mix's merged view
   * under its own sha with `geerbt: <mix sha>`; its own overlay is applied on top of the inherited entries.
   */
  async lies(sha: string, art: Art, o: { schicht?: 'erkannt' | 'korrektur' } = {}): Promise<Umschlag | Korrektur | null> {
    artPruefen(art);
    if (o.schicht === 'erkannt') return this.leseErkannt(sha, art);
    if (o.schicht === 'korrektur') return this.leseKorrektur(sha, art);
    return this.liesVerschmolzen(sha, art, true);
  }

  /** `erbe` false: no link is followed (the read of the mix itself; a chain stored by hand is not followed either). */
  private async liesVerschmolzen(sha: string, art: Art, erbe: boolean): Promise<Umschlag | null> {
    let basis = await this.leseErkannt(sha, art);
    const korrektur = await this.leseKorrektur(sha, art);
    let geerbt: string | null = null;
    if (!basis && erbe && GEERBTE_ARTEN.has(art)) {
      const eltern = await this.elternVon(sha);
      const em = eltern ? await this.liesVerschmolzen(eltern, art, false) : null;
      if (eltern && em) { basis = { ...em, quelle_sha: sha }; geerbt = eltern; }
    }
    const m = mitGeerbt(verschmelze(basis, korrektur), geerbt);
    const tempo = m && VIERTEL_ARTEN.has(art) ? await this.liesVerschmolzen(sha, 'tempo', erbe) : null;
    return mitViertel(sha, art, m, tempo);
  }

  /** Synchronous twin of `lies` (D1 of slice 2): the same merge, checks and inheritance through the same functions; reads never lock. */
  liesSync(sha: string, art: Art, o: { schicht?: 'erkannt' | 'korrektur' } = {}): Umschlag | Korrektur | null {
    artPruefen(art);
    if (o.schicht === 'erkannt') return pruefeErkannt(sha, art, this.ablage.liesDateiSync(sha, datei(art)));
    if (o.schicht === 'korrektur') return pruefeKorrekturDatei(sha, art, this.ablage.liesDateiSync(sha, korrekturDatei(art)));
    return this.liesVerschmolzenSync(sha, art, true);
  }

  private liesVerschmolzenSync(sha: string, art: Art, erbe: boolean): Umschlag | null {
    let basis = pruefeErkannt(sha, art, this.ablage.liesDateiSync(sha, datei(art)));
    const korrektur = pruefeKorrekturDatei(sha, art, this.ablage.liesDateiSync(sha, korrekturDatei(art)));
    let geerbt: string | null = null;
    if (!basis && erbe && GEERBTE_ARTEN.has(art)) {
      const eltern = elternAus(sha, this.ablage.liesDateiSync(sha, 'quelle.json'));
      const em = eltern ? this.liesVerschmolzenSync(eltern, art, false) : null;
      if (eltern && em) { basis = { ...em, quelle_sha: sha }; geerbt = eltern; }
    }
    const m = mitGeerbt(verschmelze(basis, korrektur), geerbt);
    const tempo = m && VIERTEL_ARTEN.has(art) ? this.liesVerschmolzenSync(sha, 'tempo', erbe) : null;
    return mitViertel(sha, art, m, tempo);
  }

  /** Duration of the source in seconds from its `quelle.json` (frames / sr); null when there is no record or it holds no usable numbers. */
  dauerSync(sha: string): number | null {
    const q = this.ablage.liesDateiSync(sha, 'quelle.json') as { frames?: unknown; sr?: unknown } | null;
    return q && typeof q.frames === 'number' && typeof q.sr === 'number' && q.sr > 0 ? q.frames / q.sr : null;
  }

  /** The full sha of a prefix (16 to 64 hex characters), synchronously; refusals as `InhaltAblage.loeseSync`. */
  loeseSync(prefix: string): string { return this.ablage.loeseSync(prefix); }

  /** The producer path: validates, refuses the grades justiert and bestaetigt, replaces only `<art>.json`. */
  async schreibeErkannt(u: Umschlag): Promise<void> {
    const f = pruefeUmschlag(u);
    if (f) throw ausPruefung(f);
    await this.ablage.mitSperre(u.quelle_sha, () => this.ablage.schreibeDatei(u.quelle_sha, datei(u.art), u));
  }

  /** A correction piece; a piece with an equal `bereich` is replaced (justiert becomes bestaetigt), otherwise it is appended. */
  async schreibeKorrektur(sha: string, art: Art, s: { bereich: [number, number] | null; eintraege: unknown[]; grad: 'justiert' | 'bestaetigt'; von: string }): Promise<{ stuecke: number }> {
    artPruefen(art);
    this.ablage.ordnerVon(sha);   // refuses a malformed sha before anything is built
    const stueck = { bereich: s.bereich, achse: 's', grad: s.grad, von: s.von, zeit: sekunden(this.jetzt()), eintraege: s.eintraege } as Stueck;
    const f = pruefeStueck(art, stueck);
    if (f) throw ausPruefung(f);
    return this.ablage.mitSperre(sha, async () => {
      const alt = await this.leseKorrektur(sha, art);
      // the replaced piece is removed and the new one appended, so the newest piece wins in an overlap (file order is the order of precedence)
      const stuecke = (alt?.stuecke ?? []).filter((p) => !gleicherBereich(p.bereich, stueck.bereich));
      stuecke.push(stueck);
      const neu: Korrektur = { format: KORREKTUR_FORMAT, art, quelle_sha: sha, stuecke };
      await this.ablage.schreibeDatei(sha, korrekturDatei(art), neu);
      return { stuecke: stuecke.length };
    });
  }

  /** Removes the pieces with an equal range (the explicit `zuruecknehmen`); an empty overlay file stays. */
  async nimmZurueck(sha: string, art: Art, bereich: [number, number] | null): Promise<{ stuecke: number }> {
    artPruefen(art);
    this.ablage.ordnerVon(sha);
    return this.ablage.mitSperre(sha, async () => {
      const alt = await this.leseKorrektur(sha, art);
      if (!alt) return { stuecke: 0 };
      const stuecke = alt.stuecke.filter((p) => !gleicherBereich(p.bereich, bereich));
      if (stuecke.length !== alt.stuecke.length) await this.ablage.schreibeDatei(sha, korrekturDatei(art), { ...alt, stuecke });
      return { stuecke: stuecke.length };
    });
  }

  /** The kinds of the list that have neither a detected layer nor a correction piece (an inherited kind of a stem counts as present). */
  async fehlt(sha: string, mitErzeuger: readonly Art[]): Promise<Art[]> {
    const aus: Art[] = [];
    for (const art of mitErzeuger) {
      artPruefen(art);
      const k = await this.leseKorrektur(sha, art);
      if (!(await this.leseErkannt(sha, art)) && !(k && k.stuecke.length) && !(GEERBTE_ARTEN.has(art) && await this.liesVerschmolzen(sha, art, true))) aus.push(art);
    }
    return aus;
  }

  async zusammenfassung(sha: string): Promise<Zusammenfassung> {
    const q = await this.ablage.liesDatei(sha, 'quelle.json');
    if (q !== null) { const f = pruefeQuelle(q); if (f) throw new InhaltZugangFehler('inhalt_defekt', `quelle.json of ${sha.slice(0, 16)}: ${f}`); }
    const arten: Record<string, ZusammenfassungArt> = {};
    for (const art of ARTEN) {
      const m = (await this.lies(sha, art)) as Umschlag | null;
      if (m) arten[art] = { grad: m.grad, erzeuger: m.erzeuger, eintraege: m.eintraege.length, korrigiert: m.korrigiert ?? 0, ...(m.geerbt ? { geerbt: m.geerbt } : {}) };
    }
    return { quelle_sha: sha, quelle: q, arten };
  }
}

