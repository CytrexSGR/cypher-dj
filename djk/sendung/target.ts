// Broadcast targets of the live-streaming feature: the model, its validation and the targets file (ziele.json, no secrets).
// A target names a server (Icecast or Shoutcast), its address, the encoder profile and two owner switches. Passwords live in geheimnisse.ts.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pruefeProfil, type Profil } from './profile.ts';

export interface Ziel {
  name: string;
  typ: 'icecast' | 'shoutcast';
  host: string;
  port: number;
  mount?: string;
  sid?: number;
  quell_benutzer?: string;
  admin_benutzer?: string;
  tls: boolean;
  profil: Profil;
  ausgewaehlt: boolean;
  agent_darf_starten: boolean;
  stream_name?: string;
  genre?: string;
  beschreibung?: string;
  url?: string;
}

export const ZIEL_NAME = /^[a-z0-9_-]{1,40}$/;
export type ZielGrund = 'ziel_ungueltig' | 'ziel_format_nicht_moeglich';
export type ZielPruefung = { ok: true; ziel: Ziel } | { ok: false; grund: ZielGrund; detail: string };

const MOUNT_MAX = 200;
const TEXT_MAX = 200;
const BENUTZER_MAX = 100;
const SID_MAX = 9999;
const HOST_RE = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,251}[A-Za-z0-9])?$/;
const IPV6_RE = /^[0-9A-Fa-f:.]{2,45}$/;
// eslint-disable-next-line no-control-regex
const STEUER_RE = /[\u0000-\u001f\u007f]/;

const nein = (detail: string, grund: ZielGrund = 'ziel_ungueltig'): ZielPruefung => ({ ok: false, grund, detail });
const ohneKlammern = (host: string): string => (host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host);

/** True for the hosts that never leave this machine: 127.0.0.1, localhost and ::1. */
export function istLoopback(host: string): boolean {
  if (typeof host !== 'string') return false;
  const h = ohneKlammern(host.trim()).toLowerCase();
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

/** An optional text field: absent or empty is "not set" (undefined); else a string without control characters up to TEXT_MAX. */
function text(roh: Record<string, unknown>, feld: string, max = TEXT_MAX): { wert: string | undefined } | { fehler: string } {
  const v = roh[feld];
  if (v === undefined || v === null || v === '') return { wert: undefined };
  if (typeof v !== 'string') return { fehler: `${feld} must be text` };
  if (STEUER_RE.test(v)) return { fehler: `${feld} must not contain line breaks or control characters` };
  if (v.length > max) return { fehler: `${feld} must be at most ${max} characters` };
  return { wert: v };
}

function benutzer(roh: Record<string, unknown>, feld: string, vorgabe: string): { wert: string } | { fehler: string } {
  const v = roh[feld];
  if (v === undefined) return { wert: vorgabe };
  if (typeof v !== 'string' || v === '') return { fehler: `${feld} must be a non-empty text` };
  if (STEUER_RE.test(v) || v.includes(':') || v.length > BENUTZER_MAX) {
    return { fehler: `${feld} must be at most ${BENUTZER_MAX} characters without colon or control characters` };
  }
  return { wert: v };
}

function schalter(roh: Record<string, unknown>, feld: string): { wert: boolean } | { fehler: string } {
  const v = roh[feld];
  if (v === undefined) return { wert: false };
  return typeof v === 'boolean' ? { wert: v } : { fehler: `${feld} must be true or false` };
}

/** Validate a target. Unknown fields (a password among them) are dropped; defaults are filled; a refusal names the field in `detail`. */
export function pruefeZiel(roh: unknown): ZielPruefung {
  if (roh === null || typeof roh !== 'object' || Array.isArray(roh)) return nein('target must be an object');
  const r = roh as Record<string, unknown>;
  if (typeof r.name !== 'string' || !ZIEL_NAME.test(r.name)) return nein('name must be 1 to 40 characters of a-z, 0-9, underscore and dash');
  if (r.typ !== 'icecast' && r.typ !== 'shoutcast') return nein('typ must be icecast or shoutcast');
  const typ = r.typ;

  if (typeof r.host !== 'string') return nein('host must be a host name or address');
  const host = ohneKlammern(r.host.trim());
  const hostGut = host.includes(':') ? IPV6_RE.test(host) : HOST_RE.test(host);
  if (!hostGut) return nein('host must be a host name or address without scheme, path or spaces');
  if (typeof r.port !== 'number' || !Number.isInteger(r.port) || r.port < 1 || r.port > 65535) return nein('port must be an integer from 1 to 65535');

  const p = pruefeProfil(r.profil === undefined ? {} : r.profil);
  if (p.ok === false) return nein(`profil: ${p.detail}`);
  if (typ === 'shoutcast' && p.profil.format === 'opus') return nein('Shoutcast does not accept the format opus', 'ziel_format_nicht_moeglich');

  const tls = r.tls === undefined ? { wert: false } : typeof r.tls === 'boolean' ? { wert: r.tls } : { fehler: 'tls must be true or false' };
  if ('fehler' in tls) return nein(tls.fehler);
  if (typ === 'shoutcast' && tls.wert) return nein('tls is not possible on a Shoutcast target (the v1 source connection has no TLS)');

  const ausgewaehlt = schalter(r, 'ausgewaehlt');
  if ('fehler' in ausgewaehlt) return nein(ausgewaehlt.fehler);
  const agent = schalter(r, 'agent_darf_starten');
  if ('fehler' in agent) return nein(agent.fehler);
  const admin = benutzer(r, 'admin_benutzer', 'admin');
  if ('fehler' in admin) return nein(admin.fehler);

  const ziel: Ziel = { name: r.name, typ, host, port: r.port, tls: tls.wert, profil: p.profil, ausgewaehlt: ausgewaehlt.wert, agent_darf_starten: agent.wert };
  if (typ === 'icecast') {
    if (typeof r.mount !== 'string') return nein('mount must be a path such as /live.mp3');
    const mount = r.mount.startsWith('/') ? r.mount : `/${r.mount}`;
    if (mount.length < 2 || mount.length > MOUNT_MAX || STEUER_RE.test(mount) || /[\s?\\]/.test(mount)) {
      return nein(`mount must be 1 to ${MOUNT_MAX - 1} characters without spaces, question mark, backslash or control characters`);
    }
    const quelle = benutzer(r, 'quell_benutzer', 'source');
    if ('fehler' in quelle) return nein(quelle.fehler);
    ziel.mount = mount;
    ziel.quell_benutzer = quelle.wert;
  } else {
    const sid = r.sid === undefined ? 1 : r.sid;
    if (typeof sid !== 'number' || !Number.isInteger(sid) || sid < 1 || sid > SID_MAX) return nein(`sid must be an integer from 1 to ${SID_MAX}`);
    ziel.sid = sid;
  }
  ziel.admin_benutzer = admin.wert;

  for (const feld of ['stream_name', 'genre', 'beschreibung', 'url'] as const) {
    const t = text(r, feld);
    if ('fehler' in t) return nein(t.fehler);
    if (t.wert !== undefined) ziel[feld] = t.wert;
  }
  return { ok: true, ziel };
}

export class ZielFehler extends Error {
  readonly grund: string;
  readonly detail?: string;
  constructor(grund: string, detail?: string) {
    super(detail === undefined ? grund : `${grund}: ${detail}`);
    this.name = 'ZielFehler';
    this.grund = grund;
    if (detail !== undefined) this.detail = detail;
  }
}

/** The targets file `<ordner>/ziele.json` as `{ "ziele": [...] }`, written through a tmp file and a rename. It never holds a secret:
 *  every target passes pruefeZiel on the way in and out, which drops unknown fields. A damaged file reads as an empty list. */
export class ZielAblage {
  private readonly ordner: string;
  private readonly datei: string;
  constructor(ordner: string) {
    this.ordner = ordner;
    this.datei = path.join(ordner, 'ziele.json');
  }

  liste(): Ziel[] {
    let roh: unknown;
    try { roh = JSON.parse(fs.readFileSync(this.datei, 'utf8')); } catch { return []; }   // missing, empty or not JSON: no targets
    const eintraege = (roh as { ziele?: unknown } | null)?.ziele;
    if (!Array.isArray(eintraege)) return [];
    const aus: Ziel[] = [];
    for (const e of eintraege) {
      const p = pruefeZiel(e);
      if (p.ok && !aus.some((z) => z.name === p.ziel.name)) aus.push(p.ziel);
    }
    return aus;
  }

  hole(name: string): Ziel | null { return this.liste().find((z) => z.name === name) ?? null; }

  /** Store a target. `neu` true: the name must be free (ziel_name_belegt). `neu` false: the name must exist and the target is replaced in
   *  place (sendung_ziel_unbekannt). An invalid target is ziel_ungueltig (or ziel_format_nicht_moeglich) and nothing is written. */
  speichere(z: Ziel, neu: boolean): void {
    const p = pruefeZiel(z);
    if (p.ok === false) throw new ZielFehler(p.grund, p.detail);
    const alle = this.liste();
    const i = alle.findIndex((x) => x.name === p.ziel.name);
    if (neu) {
      if (i >= 0) throw new ZielFehler('ziel_name_belegt');
      alle.push(p.ziel);
    } else {
      if (i < 0) throw new ZielFehler('sendung_ziel_unbekannt');
      alle[i] = p.ziel;
    }
    this.schreibe(alle);
  }

  loesche(name: string): void {
    const alle = this.liste();
    const i = alle.findIndex((x) => x.name === name);
    if (i < 0) throw new ZielFehler('sendung_ziel_unbekannt');
    alle.splice(i, 1);
    this.schreibe(alle);
  }

  private schreibe(ziele: Ziel[]): void {
    fs.mkdirSync(this.ordner, { recursive: true });
    const tmp = `${this.datei}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify({ ziele }, null, 1)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, this.datei);
    } catch (e) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* nothing left to remove */ }
      throw e;
    }
  }
}
