// Studio S6 (Spec docs/specs/2026-09-29-djk-automationsspuren-design.md): eine Automationsspur ist eine Liste von
// Fahrten auf dem Takt-Raster. Ziele: Kanalzug im Kern (/k/teil, Stellwerk), Surge-Parameter im Wirt (fahre mit
// Startzeit ab) und das Muster eines Stroms. Reine Funktionen bis auf wirtRuf (Unix-Socket, eine JSON-Zeile hin und zurück).
import net from 'node:net';
import { PFAD, OFFEN_DB, oeffnet } from './hand_operation.ts';
import { ALLE_STROEME, stromVonKanal } from '../contract/streams.ts';   // S18: the shared stream <-> channel table
import { entityAlternation } from '../contract/pult.ts';
import { MACHINE_TARGET, checkMachineMove, planMachineMove, type MachinePlan } from './track_machine.ts';

export const SPUR_NAME = /^[a-z0-9_-]{1,32}$/;
export const WIRT_ZIEL = /^wirt:(bass|melodie)\/([a-z][a-z0-9_]*)$/;
export const STROM_ZIEL = new RegExp(`^strom:(${ALLE_STROEME.join('|')})$`);   // derived from the stream table (contract/streams.ts)
export const MAX_TAKT = 256;             // ab_takt höchstens 256: bei 128 BPM rund 8 Minuten ab Anker
export const MAX_TEILE = 200;            // Stellwerk hält 256 offene Teile (signalbox/types.h MAX_TEILE), Rest für Hand und Leitstand
export const MUSTER_VORLAUF_BEATS = 2;   // Muster so weit vor ihrer Takt-Eins schreiben (Planer: Wechsel ab dem nächsten Takt ≥ 0,25 Beat)
export const MAX_SCHLEIFE_TAKTE = 64;    // 1.12 S7: a loop pass is 1..64 bars

export interface Fahrt { ziel: string; ab_takt: number; takte?: number; nach?: number; von?: number; form?: string; muster?: string; bezeichnung?: string }
export interface Spur { name: string; fahrten: Fahrt[]; schleife_takte?: number }
export interface TeilPlan { pfad: string; ab_beat: number; dauer_beats: number; nach: number; form: 0 | 1; politik: 0 | 1 }
export interface WirtPlan { gruppe: string; name: string; ab_beat: number; dauer_beats: number; bis: number; von?: number; form: 'linear' | 's' }
export interface MusterPlan { strom: number; text: string; ab_beat: number; versatz?: number; bezeichnung?: string }   // versatz: phase offset in cycles (live scene restore, 5.1)
// A set of discrete Surge parameters (not in `fahrbar`): the host reloads its state at ab_beat; sets of one host at one beat travel together
export interface SetzPlan { gruppe: string; ab_beat: number; werte: Record<string, number> }
export interface Geplant { teile: TeilPlan[]; wirt: WirtPlan[]; muster: MusterPlan[]; ende_beat: number; setzen?: SetzPlan[]; maschine?: MachinePlan[] }

export const SPUR_STROM = new RegExp(String.raw`^${entityAlternation('stream')}\/(?:komp|bk)\/`);   // the direct core rows of a stream: its live compressor and its graph knobs
// Stream whose AUTO switch holds a target: the channel strips erz/<n>/* and pad/<n>/* through the shared table (erz/1..3, 5..7 =
// streams 1..3, 5..7; pad/1, pad/2 = streams 9, 10; erz/4 and erz/8 are no stream), wirt:bass (stream 2), wirt:melodie (stream 3),
// strom:<n> (every stream of ALLE_STROEME); otherwise null. `erz/<n>/...` is the alias form the page server resolves onto the strom tracks (stream_alias.ts); this reader works on that
// form BEFORE the resolution, so AUTO keeps holding stream n whatever row the alias lands on.
export function stromVonZiel(ziel: string): number | null {
  const e = /^((?:erz|pad)\/[0-9]+)\//.exec(ziel);
  if (e) return stromVonKanal(e[1]);
  const w = WIRT_ZIEL.exec(ziel);
  if (w) return w[1] === 'bass' ? 2 : 3;
  const d = SPUR_STROM.exec(ziel);
  if (d) return Number(d[1]);
  const s = STROM_ZIEL.exec(ziel);
  return s ? Number(s[1]) : null;
}

const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

// §17 I4 wie im Kern (signalbox/src/sort_in.cpp:17-26): Rampen [ab, ab+dauer), Setzen als Punkt; Setzen und Rampe am
// selben Beat nur, wenn das Setzen die kleinere Nummer (früher in der Liste) hat. Im Wirt ersetzt eine Fahrt jede, die an
// ihrem Start oder später beginnt (host_control.py:90): dort überlappt ein Setzen am Rampen-Start immer.
function ueberlappt(x0: number, xd: number, xnr: number, a0: number, ad: number, anr: number, wirt: boolean): boolean {
  if (xd > 0 && ad > 0) return Math.max(x0, a0) < Math.min(x0 + xd, a0 + ad);
  if (xd === 0 && ad === 0) return x0 === a0;
  if (ad === 0) return a0 === x0 ? (wirt || anr > xnr) : x0 < a0 && a0 < x0 + xd;   // a: Setzen, x: Rampe
  return a0 === x0 ? (wirt || xnr > anr) : a0 < x0 && x0 < a0 + ad;                  // x: Setzen, a: Rampe
}

export function pruefeSpur(x: unknown, fahrbar: Set<string>): { spur: Spur } | { fehler: string } {
  if (!x || typeof x !== 'object') return { fehler: 'spur: object expected' };
  const s = x as Record<string, unknown>;
  if (typeof s.name !== 'string' || !SPUR_NAME.test(s.name)) return { fehler: 'name: [a-z0-9_-]{1,32}' };
  if (!Array.isArray(s.fahrten) || s.fahrten.length === 0) return { fehler: 'fahrten: non-empty list expected' };
  // 1.12 S7 (M13): a loop of n bars; every move lies inside one pass (see the loop rule below)
  const n = s.schleife_takte;
  if (n !== undefined && !(Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_SCHLEIFE_TAKTE)) {
    return { fehler: `schleife_takte: integer 1..${MAX_SCHLEIFE_TAKTE}` };
  }
  const belegt: Record<string, [number, number, number][]> = {};
  let teile = 0;
  for (const [i, roh] of s.fahrten.entries()) {
    const wo = `fahrten[${i}]`;
    if (!roh || typeof roh !== 'object' || typeof (roh as Fahrt).ziel !== 'string') return { fehler: `${wo}.ziel missing` };
    const f = roh as Fahrt;
    if (!Number.isInteger(f.ab_takt) || f.ab_takt < 1 || f.ab_takt > MAX_TAKT) return { fehler: `${wo}.ab_takt: integer 1..${MAX_TAKT}` };
    const strom = STROM_ZIEL.exec(f.ziel), wirt = WIRT_ZIEL.exec(f.ziel);
    let takte = 0;
    if (MACHINE_TARGET.test(f.ziel)) {
      const fehler = n !== undefined ? 'no machine entries in a loop' : checkMachineMove(f);
      if (fehler) return { fehler: `${wo}: ${fehler}` };
      takte = f.takte ?? 0;
    } else if (strom) {
      if (typeof f.muster !== 'string' || !f.muster.trim()) return { fehler: `${wo}.muster: pattern text expected` };
      if (f.takte !== undefined || f.nach !== undefined) return { fehler: `${wo}: a pattern entry has no takte/nach` };
      if (f.bezeichnung !== undefined && !(typeof f.bezeichnung === 'string' && f.bezeichnung.length >= 1 && f.bezeichnung.length <= 60 && !/[\u0000-\u001f\u007f]/.test(f.bezeichnung))) return { fehler: `${wo}.bezeichnung: string of 1..60 characters, no control characters` };
    } else {
      if (!wirt && !PFAD.test(f.ziel)) return { fehler: `${wo}.ziel: channel path (deck/1/filter), maschine/<place>/muster, maschine/<place>/<track>/<knob>, wirt:<bass|melodie>/<parameter> or strom:<n> (n one of ${ALLE_STROEME.join(', ')})` };
      // a discrete Surge parameter takes a set only (one reload at the beat): no ramp, no von, no form, and not inside a loop
      const diskret = !!wirt && !fahrbar.has(wirt[2]);
      if (diskret) {
        if (!(f.takte === undefined || f.takte === 0) || f.von !== undefined || f.form !== undefined || n !== undefined) {
          return { fehler: `${wo}.ziel: ${wirt[2]} is not a continuous Surge parameter` };
        }
      }
      takte = f.takte ?? 0;
      if (!zahl(takte) || takte < 0 || takte > 64) return { fehler: `${wo}.takte: 0..64` };
      if (!zahl(f.nach)) return { fehler: `${wo}.nach: number expected` };
      if (f.von !== undefined && !wirt) return { fehler: `${wo}.von: only for wirt:<bass|melodie>/<parameter> and maschine/<place>/<track>/<knob> targets; a channel path starts from where it stands` };
      if (f.von !== undefined && !zahl(f.von)) return { fehler: `${wo}.von: number expected` };
      if (f.form !== undefined && f.form !== 's' && f.form !== 'linear') return { fehler: `${wo}.form: s or linear` };
      if (f.muster !== undefined) return { fehler: `${wo}.muster: only for strom targets` };
      if (f.bezeichnung !== undefined) return { fehler: `${wo}.bezeichnung: only for strom targets` };
      if (!wirt && ++teile > MAX_TEILE) return { fehler: `fahrten: at most ${MAX_TEILE} channel moves` };
    }
    // Loop rule: a pass is bars 1..n. A set on bar n+1 would fall on the same beat as the start set of the next pass (two sets
    // at one beat overlap in the core, sort_in.cpp:19); a ramp may end exactly at n+1 (its end is exclusive).
    if (n !== undefined) {
      if (strom) return { fehler: `${wo}: no pattern entries in a loop` };
      if (f.ab_takt > (n as number) || f.ab_takt + takte > (n as number) + 1) return { fehler: `${wo}: beyond the loop of ${n} bars` };
    }
    // Überlappung je Ziel: das Stellwerk lehnt sie ab (I4), im Wirt ersetzt eine spätere Fahrt die frühere
    const a = 4 * (f.ab_takt - 1), d = 4 * takte;
    for (const [c, cd, nr] of belegt[f.ziel] ?? []) {
      if (ueberlappt(a, d, i, c, cd, nr, !!wirt)) return { fehler: `${wo}: overlaps another move on ${f.ziel}` };
    }
    (belegt[f.ziel] ??= []).push([a, d, i]);
  }
  return { spur: { name: s.name, fahrten: s.fahrten as Fahrt[], ...(n !== undefined ? { schleife_takte: n as number } : {}) } };
}

// Politik (§16.1): Ausblenden, Kill an, Fader zu = 1 zustand (zu spät heißt: nachholen); alles andere 0 musik (verwerfen)
function politikVon(pfad: string, nach: number): 0 | 1 {
  if (/\/(fader|trim)$/.test(pfad) && nach <= OFFEN_DB) return 1;
  if (/\/kill\//.test(pfad) && nach >= 1) return 1;
  return 0;
}

// Muster, die beim Kern-Beat `beat` geschrieben werden müssen: ab ihrem Zeitpunkt minus Vorlauf (F5: Beat, nicht Wanduhr,
// ein Tempowechsel nach dem Start verschiebt sonst den Zeitpunkt um Beats)
export function faelligeMuster(muster: MusterPlan[], beat: number): MusterPlan[] {
  return muster.filter((m) => beat >= m.ab_beat - MUSTER_VORLAUF_BEATS);
}

// proTakt = beats per bar of the open project (studio-taktart); 4 = the old behaviour
// fahrbar (optional): the continuous Surge parameters; a wirt target outside it is a discrete set and goes into g.setzen
export function plane(spur: Spur, ankerBeat: number, proTakt = 4, fahrbar?: Set<string>): Geplant {
  const g: Geplant = { teile: [], wirt: [], muster: [], ende_beat: ankerBeat, ...(fahrbar ? { setzen: [] } : {}) };
  for (const [teil, f] of spur.fahrten.entries()) {
    const ab = ankerBeat + proTakt * (f.ab_takt - 1), dauer = proTakt * (f.takte ?? 0);
    g.ende_beat = Math.max(g.ende_beat, ab + dauer);
    const strom = STROM_ZIEL.exec(f.ziel), wirt = WIRT_ZIEL.exec(f.ziel);
    if (MACHINE_TARGET.test(f.ziel)) (g.maschine ??= []).push(planMachineMove(f, teil, ab, dauer));
    else if (strom) g.muster.push({ strom: Number(strom[1]), text: f.muster as string, ab_beat: ab, ...(f.bezeichnung !== undefined ? { bezeichnung: f.bezeichnung } : {}) });
    else if (wirt && fahrbar && !fahrbar.has(wirt[2])) {
      const z = g.setzen!.find((x) => x.gruppe === wirt[1] && x.ab_beat === ab);
      if (z) z.werte[wirt[2]] = f.nach as number; else g.setzen!.push({ gruppe: wirt[1], ab_beat: ab, werte: { [wirt[2]]: f.nach as number } });
    }
    else if (wirt) g.wirt.push({ gruppe: wirt[1], name: wirt[2], ab_beat: ab, dauer_beats: dauer, bis: f.nach as number, form: f.form === 's' ? 's' : 'linear', ...(f.von !== undefined ? { von: f.von } : {}) });
    else g.teile.push({ pfad: f.ziel, ab_beat: ab, dauer_beats: dauer, nach: f.nach as number, form: f.form === 'linear' ? 0 : 1, politik: politikVon(f.ziel, f.nach as number) });
  }
  const frueh = (x: { ab_beat: number }, y: { ab_beat: number }) => x.ab_beat - y.ab_beat;
  g.teile.sort(frueh); g.wirt.sort(frueh); g.setzen?.sort(frueh); g.muster.sort(frueh); g.maschine?.sort(frueh);
  return g;
}

// 1.12 S7 (M13): pass k of a loop track. Start = anker + k·4n; part numbers from teilNr (continuing over all passes, so that
// no (plan, part) pair repeats in the core); end = start of the next pass. The server always calls it with k = 0 and the
// start of the pass as anker, which also covers a change of n between passes.
export function planeDurchlauf(spur: Spur, anker: number, k: number, teilNr: number, proTakt = 4):
  Geplant & { anfang_beat: number; teile: (TeilPlan & { nr: number })[] } {
  const n = spur.schleife_takte as number, anfang = anker + k * proTakt * n;
  const g = plane(spur, anfang, proTakt);
  return { ...g, anfang_beat: anfang, ende_beat: anfang + proTakt * n, teile: g.teile.map((t, i) => ({ ...t, nr: teilNr + i })) };
}

// Plan Hand D8 über die ganze Spur: Fader und Trim in Zeitfolge durchspielen; der erste Teil, der einen geschlossenen
// Kanal öffnet, wird genannt (null: keiner). Endwerte zählen (eine Rampe öffnet, wenn ihr Ziel offen ist).
export function oeffnetKanal(regler: Record<string, number>, teile: TeilPlan[]): string | null {
  const stand = { ...regler };
  for (const t of teile) {
    if (oeffnet(stand, t.pfad, t.nach)) return t.pfad;
    stand[t.pfad] = t.nach;
  }
  return null;
}

// Beat → CLOCK_MONOTONIC in Sekunden über die Gerade der Kern-Uhr (/uhr §5.2; konstantes Tempo bis dahin angenommen)
export function beatZuMono(u: { beat: number; mono_ns: number | bigint; bpm: number }, beat: number): number {
  return Number(u.mono_ns) / 1e9 + (beat - u.beat) * 60 / u.bpm;
}

export function wirtRuf(sock: string, befehl: Record<string, unknown>, ms = 3000): Promise<{ ok: boolean; fehler?: string; [k: string]: unknown }> {
  return new Promise((fertig) => {
    const c = net.createConnection(sock);
    let d = '';
    const uhr = setTimeout(() => { c.destroy(); fertig({ ok: false, fehler: 'timeout' }); }, ms);
    c.on('connect', () => c.write(JSON.stringify(befehl) + '\n'));
    c.on('data', (b) => {
      d += b;
      if (!d.endsWith('\n')) return;
      clearTimeout(uhr); c.end();
      try { fertig(JSON.parse(d)); } catch { fertig({ ok: false, fehler: 'no JSON answer' }); }
    });
    c.on('error', (e) => { clearTimeout(uhr); fertig({ ok: false, fehler: e.message }); });
  });
}
