// Secret store of the live-streaming feature: source and admin passwords per target, one OBS password.
// File <ordner>/geheimnisse/geheimnisse.json, folder 0700, file 0600, written through a tmp file and a rename (model: hand_key.ts).
// A secret value leaves this module only through hole(); stand() reports whether a secret is set and since when, never the value.
// A missing, empty or damaged file means "nothing set": reading never throws, the next write replaces a damaged file.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export type GeheimSchluessel = { ziel: string; art: 'quelle' | 'admin' } | { art: 'obs' };
export type GeheimStand = Record<string, { gesetzt: boolean; seit?: string }>;

interface Eintrag { wert: string; seit: string }
interface Inhalt { ziele: Record<string, Partial<Record<'quelle' | 'admin', Eintrag>>>; obs?: Eintrag }

const ZIEL_RE = /^[a-z0-9_-]{1,40}$/;
const ARTEN = ['quelle', 'admin'] as const;

const eintrag = (e: unknown): Eintrag | null => {
  const o = e as { wert?: unknown; seit?: unknown } | null;
  return o && typeof o === 'object' && typeof o.wert === 'string' && o.wert !== '' ? { wert: o.wert, seit: typeof o.seit === 'string' ? o.seit : '' } : null;
};

export class Geheimnisse {
  private readonly ordner: string;
  private readonly datei: string;
  constructor(ordner: string) {
    this.ordner = path.join(ordner, 'geheimnisse');
    this.datei = path.join(this.ordner, 'geheimnisse.json');
  }

  setze(s: GeheimSchluessel, wert: string): void {
    this.pruefeSchluessel(s);
    if (typeof wert !== 'string' || wert === '') throw new Error('an empty secret is not stored');
    const inhalt = this.lies();
    const e: Eintrag = { wert, seit: new Date().toISOString() };
    if (s.art === 'obs') inhalt.obs = e;
    else (inhalt.ziele[s.ziel] ??= {})[s.art] = e;
    this.schreibe(inhalt);
  }

  loesche(s: GeheimSchluessel): void {
    this.pruefeSchluessel(s);
    const inhalt = this.lies();
    if (s.art === 'obs') {
      if (inhalt.obs === undefined) return;
      delete inhalt.obs;
    } else {
      const z = inhalt.ziele[s.ziel];
      if (z === undefined || z[s.art] === undefined) return;
      delete z[s.art];
      if (z.quelle === undefined && z.admin === undefined) delete inhalt.ziele[s.ziel];
    }
    this.schreibe(inhalt);
  }

  /** Removes the source and admin secret of one target (called when the target is deleted). */
  loescheZiel(ziel: string): void {
    const inhalt = this.lies();
    if (!Object.hasOwn(inhalt.ziele, ziel)) return;
    delete inhalt.ziele[ziel];
    this.schreibe(inhalt);
  }

  hole(s: GeheimSchluessel): string | null {
    const inhalt = this.lies();
    if (s.art === 'obs') return inhalt.obs?.wert ?? null;
    if (!Object.hasOwn(inhalt.ziele, s.ziel)) return null;
    const z = inhalt.ziele[s.ziel];
    return Object.hasOwn(z ?? {}, s.art) ? (z?.[s.art]?.wert ?? null) : null;
  }

  /** Keys `<ziel>:quelle`, `<ziel>:admin` and `obs`. With a target: that target (both kinds, set or not) and the OBS entry is left out.
   *  Without: every target that has a secret, plus `obs`. Never a value. */
  stand(ziel?: string): GeheimStand {
    const inhalt = this.lies();
    const aus: GeheimStand = {};
    const zeige = (name: string, e: Eintrag | undefined): void => {
      aus[name] = e ? { gesetzt: true, seit: e.seit } : { gesetzt: false };
    };
    if (ziel !== undefined) {
      const z = Object.hasOwn(inhalt.ziele, ziel) ? inhalt.ziele[ziel] : undefined;
      for (const art of ARTEN) zeige(`${ziel}:${art}`, z?.[art]);
      return aus;
    }
    for (const name of Object.keys(inhalt.ziele).sort()) {
      const z = inhalt.ziele[name];
      for (const art of ARTEN) if (z?.[art]) zeige(`${name}:${art}`, z[art]);
    }
    zeige('obs', inhalt.obs);
    return aus;
  }

  private pruefeSchluessel(s: GeheimSchluessel): void {
    if (s.art === 'obs') return;
    if (!ARTEN.includes(s.art)) throw new Error(`unknown secret kind: ${String(s.art)}`);
    if (typeof s.ziel !== 'string' || !ZIEL_RE.test(s.ziel)) throw new Error('invalid target name for a secret');
  }

  private lies(): Inhalt {
    const leer: Inhalt = { ziele: {} };
    let roh: unknown;
    try { roh = JSON.parse(fs.readFileSync(this.datei, 'utf8')); } catch { return leer; }   // missing, empty or not JSON: nothing set
    const j = roh as { ziele?: unknown; obs?: unknown } | null;
    if (!j || typeof j !== 'object' || Array.isArray(j)) return leer;
    const aus: Inhalt = { ziele: {} };
    const ziele = j.ziele as Record<string, unknown> | null | undefined;
    if (ziele && typeof ziele === 'object' && !Array.isArray(ziele)) {
      for (const name of Object.keys(ziele)) {
        if (!ZIEL_RE.test(name)) continue;
        const z = ziele[name] as Record<string, unknown> | null;
        if (!z || typeof z !== 'object') continue;
        const q = eintrag(z.quelle), a = eintrag(z.admin);
        if (q || a) aus.ziele[name] = { ...(q ? { quelle: q } : {}), ...(a ? { admin: a } : {}) };
      }
    }
    const o = eintrag(j.obs);
    if (o) aus.obs = o;
    return aus;
  }

  private schreibe(inhalt: Inhalt): void {
    fs.mkdirSync(this.ordner, { recursive: true, mode: 0o700 });
    fs.chmodSync(this.ordner, 0o700);
    const tmp = `${this.datei}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(inhalt, null, 1)}\n`, { mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, this.datei);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to remove */ }
      throw e;
    }
  }
}
