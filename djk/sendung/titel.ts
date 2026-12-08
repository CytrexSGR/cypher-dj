// Title rules of the live stream: the template (`{titel}`, `{projekt}`), the byte limit, the file of the template and the update throttle.
// No secret lives here. The template has its own file because `ziele.json` holds targets only (`ZielAblage` drops everything else on a save).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** The longest title or template, in bytes of UTF-8. */
export const TITEL_MAX = 200;
export const VORLAGE_VORGABE = '{titel}';

/** A refusal with the reason code of the area (`argument_ungueltig`, `titel_zu_lang`). */
export class TitelFehler extends Error {
  readonly grund: string;
  readonly detail?: string;
  constructor(grund: string, detail?: string) {
    super(detail ?? grund);
    this.grund = grund;
    if (detail !== undefined) this.detail = detail;
  }
}

// eslint-disable-next-line no-control-regex
const STEUERZEICHEN = /[\u0000-\u001f\u007f-\u009f]/g;

/** Remove control characters and trim. */
export function bereinigeTitel(t: string): string { return t.replace(STEUERZEICHEN, '').trim(); }

/** Cut a text to at most `max` bytes of UTF-8 at a code point boundary. */
export function kuerzeAufBytes(t: string, max: number = TITEL_MAX): string {
  if (Buffer.byteLength(t) <= max) return t;
  let bytes = 0, aus = '';
  for (const z of t) {
    const n = Buffer.byteLength(z);
    if (bytes + n > max) break;
    bytes += n;
    aus += z;
  }
  return aus;
}

/**
 * Apply the template. `{titel}` and `{projekt}` are replaced in one pass (a value that looks like a placeholder stays as it is), `{projekt}` without a project
 * is empty, other braces stay literal. Control characters are removed, the result is trimmed and cut to `TITEL_MAX` bytes at a code point boundary.
 */
export function wendeVorlage(vorlage: string, werte: { titel: string; projekt?: string | null }): string {
  const roh = vorlage.replace(/\{(titel|projekt)\}/g, (_m, k: string) => (k === 'titel' ? werte.titel : werte.projekt ?? ''));
  return kuerzeAufBytes(bereinigeTitel(roh));
}

/** The template file `titel_vorlage.json` `{ "vorlage": "..." }`: a missing or damaged file reads as the default. */
export class TitelVorlage {
  private readonly datei: string;
  constructor(datei: string) { this.datei = datei; }

  lies(): string {
    try {
      const v = (JSON.parse(fs.readFileSync(this.datei, 'utf8')) as { vorlage?: unknown } | null)?.vorlage;
      return typeof v === 'string' && v !== '' && Buffer.byteLength(v) <= TITEL_MAX ? v : VORLAGE_VORGABE;
    } catch { return VORLAGE_VORGABE; }
  }

  /** Store a template through a tmp file and a rename (mode 0600). Over 200 bytes, empty or not text: `argument_ungueltig`. */
  setze(v: unknown): void {
    if (typeof v !== 'string' || v === '') throw new TitelFehler('argument_ungueltig', 'vorlage must be a non-empty text');
    if (Buffer.byteLength(v) > TITEL_MAX) throw new TitelFehler('argument_ungueltig', `vorlage is longer than ${TITEL_MAX} bytes`);
    fs.mkdirSync(path.dirname(this.datei), { recursive: true, mode: 0o700 });
    const tmp = `${this.datei}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify({ vorlage: v })}\n`, { mode: 0o600 });
      fs.renameSync(tmp, this.datei);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to remove */ }
      throw e;
    }
  }
}

/** Throttle of title updates to the servers: only on change, at most every `abstandMs`; the title pending when the window opens is the one that goes. */
export class TitelDrossel {
  private readonly abstandMs: number;
  private readonly jetzt: () => number;
  private gesendet: string | null = null;
  private letzteMs = 0;
  constructor(abstandMs = 5000, jetzt: () => number = Date.now) { this.abstandMs = abstandMs; this.jetzt = jetzt; }

  /** Ask with the current title at every tick; true means: send this title now (the throttle has noted it as sent). */
  soll(titel: string): boolean {
    if (titel === this.gesendet) return false;
    const t = this.jetzt();
    if (this.gesendet !== null && t - this.letzteMs < this.abstandMs) return false;
    this.gesendet = titel;
    this.letzteMs = t;
    return true;
  }
}
