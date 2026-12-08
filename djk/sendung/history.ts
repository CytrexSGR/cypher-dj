// History of the broadcasts: one small JSON file `verlauf.json` in the config folder, written only by the area of the page server. The sender can die
// (kill, memory cap) and the unit leaves no trace in that case, so the area opens an entry at the start and closes it when it learns that the run is over.
// An entry is open from `beginne` until `beende`; an open entry that nobody closed is an orphan, and `schliesseVerwaiste` ends it with an estimate.
// The file holds no secret: target names, times, reason codes and counters only.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface VerlaufEintrag {
  id: string;
  seit: string;
  ende: string | null;
  grund: string | null;
  ziele: string[];
  /** Dropouts per target. */
  abbrueche: Record<string, number>;
  /** The recording that ran beside the broadcast (task 19), null when there is none. */
  aufnahme: { datei: string } | null;
  offen: boolean;
  /** True when `ende` is an estimate (the end was not seen: the sender was killed or the page server was down). */
  geschaetzt?: boolean;
}

export interface VerlaufEnde { ende: string; grund: string | null; abbrueche: Record<string, number> }

const MAX_VORGABE = 200;
const istObjekt = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);

/** The counters of a file entry: only whole numbers of at least 0 under text keys. */
function zaehler(x: unknown): Record<string, number> {
  const aus: Record<string, number> = {};
  if (istObjekt(x)) for (const [k, v] of Object.entries(x)) if (typeof v === 'number' && Number.isInteger(v) && v >= 0) aus[k] = v;
  return aus;
}

/** One entry of the file with every field checked; null when it has no usable id or start time. */
function saeubere(x: unknown): VerlaufEintrag | null {
  if (!istObjekt(x) || typeof x.id !== 'string' || x.id === '' || typeof x.seit !== 'string') return null;
  const ende = typeof x.ende === 'string' ? x.ende : null;
  const aufnahme = istObjekt(x.aufnahme) && typeof x.aufnahme.datei === 'string' ? { datei: x.aufnahme.datei } : null;
  return {
    id: x.id, seit: x.seit, ende, grund: typeof x.grund === 'string' ? x.grund : null,
    ziele: Array.isArray(x.ziele) ? x.ziele.filter((n): n is string => typeof n === 'string') : [],
    abbrueche: zaehler(x.abbrueche), aufnahme, offen: ende === null,
    ...(x.geschaetzt === true ? { geschaetzt: true } : {}),
  };
}

export class Verlauf {
  private readonly datei: string;
  private readonly max: number;

  constructor(datei: string, max: number = MAX_VORGABE) {
    this.datei = datei;
    this.max = max;
  }

  /** Oldest first, as stored. A missing, empty or damaged file reads as no entries. */
  private lies(): VerlaufEintrag[] {
    let roh: unknown;
    try { roh = JSON.parse(fs.readFileSync(this.datei, 'utf8')); } catch { return []; }
    const liste = istObjekt(roh) ? roh.eintraege : null;
    if (!Array.isArray(liste)) return [];
    return liste.map(saeubere).filter((e): e is VerlaufEintrag => e !== null);
  }

  /** Tmp file and rename, so a reader never sees half a file. The cap drops the oldest closed entries, never an open one. */
  private schreibe(eintraege: VerlaufEintrag[]): void {
    let zuviel = eintraege.length - this.max;
    const bleibt = eintraege.filter((e) => {
      if (zuviel > 0 && !e.offen) { zuviel -= 1; return false; }
      return true;
    });
    fs.mkdirSync(path.dirname(this.datei), { recursive: true, mode: 0o700 });
    const tmp = `${this.datei}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify({ eintraege: bleibt })}\n`, { mode: 0o600 });
      fs.renameSync(tmp, this.datei);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to remove */ }
      throw e;
    }
  }

  /**
   * Open an entry for a run that starts now; returns its id. `aufnahme` only says that a recording was asked for: its file is linked later by
   * `aktualisiere` (the REC MIX recorder names it).
   */
  beginne(e: { seit: string; ziele: string[]; aufnahme?: boolean }): string {
    const id = `${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const alle = this.lies();
    alle.push({ id, seit: e.seit, ende: null, grund: null, ziele: [...e.ziele], abbrueche: {}, aufnahme: null, offen: true });
    this.schreibe(alle);
    return id;
  }

  /** Add the recording or newer counters to an open entry. A closed or unknown entry is left alone. */
  aktualisiere(id: string, teil: { aufnahme?: { datei: string }; abbrueche?: Record<string, number> }): void {
    const alle = this.lies();
    const e = alle.find((x) => x.id === id);
    if (e === undefined || !e.offen) return;
    if (teil.aufnahme !== undefined) e.aufnahme = { datei: teil.aufnahme.datei };
    if (teil.abbrueche !== undefined) e.abbrueche = zaehler(teil.abbrueche);
    this.schreibe(alle);
  }

  /** Close an open entry. A closed or unknown entry is left alone, so a second call (a page that asks twice) changes nothing. */
  beende(id: string, e: VerlaufEnde & { geschaetzt?: boolean }): void {
    const alle = this.lies();
    const x = alle.find((y) => y.id === id);
    if (x === undefined || !x.offen) return;
    x.ende = e.ende;
    x.grund = e.grund;
    x.abbrueche = zaehler(e.abbrueche);
    x.offen = false;
    if (e.geschaetzt === true) x.geschaetzt = true;
    this.schreibe(alle);
  }

  /**
   * Close every open entry whose end nobody saw. `schluss` gives the estimate of one entry (its end time, reason and counters); the entry is marked as
   * estimated. Returns how many entries were closed.
   */
  schliesseVerwaiste(schluss: (e: VerlaufEintrag) => VerlaufEnde): number {
    const alle = this.lies();
    let n = 0;
    for (const e of alle) {
      if (!e.offen) continue;
      const s = schluss({ ...e, ziele: [...e.ziele], abbrueche: { ...e.abbrueche } });
      e.ende = s.ende;
      e.grund = s.grund;
      e.abbrueche = zaehler(s.abbrueche);
      e.offen = false;
      e.geschaetzt = true;
      n += 1;
    }
    if (n > 0) this.schreibe(alle);
    return n;
  }

  /** Newest first. */
  liste(): VerlaufEintrag[] {
    return this.lies().reverse();
  }
}
