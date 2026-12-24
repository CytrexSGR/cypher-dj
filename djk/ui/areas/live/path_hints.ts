// W28 B2: hints for a move of a mixer path, never a refusal.
//  B2  a hand move (regler) against a path that a running arc or track moves, and an arc or track start whose moves touch a path with a running regler ramp:
//      the hint names the other mover and when its next move comes.
// Plain functions bound to the Oberflaeche with `this`.
import type { Oberflaeche } from '../../server.ts';
import type { Fahrt } from '../../track.ts';
import { pultArrTracks, numberPattern, entityAlternation } from '../../../contract/pult.ts';
import { uncaptured } from '../../public/pult_derived.js';

const MAX_HINWEISE = 3;

export const takteText = (n: number): string => `${n} bar${n === 1 ? '' : 's'}`;
export const rund = (x: number): number => Math.round(x * 10) / 10;
export const beatJetzt = (o: Oberflaeche): number | null => { const b = Number((o.kern.uhr as unknown as { beat?: number } | null)?.beat); return Number.isFinite(b) ? b : null; };
// the two names of one row (the alias erz/<n>/... and the row it resolves to) are one path
export function gleichPfad(o: Oberflaeche, a: string, b: string): boolean {
  return a === b || (o.kernPfadVon(a) ?? a) === (o.kernPfadVon(b) ?? b);
}

const FARB_NAMEN = ['FILTER', 'SPACE', 'DUB ECHO', 'SWEEP', 'NOISE', 'CRUSH'];
export const FARB_KNOPF = new RegExp(String.raw`^((?:${entityAlternation('place')}|${entityAlternation('bus')})|spur\/${uncaptured(numberPattern(1, pultArrTracks))})\/filter$`);
/** The global colour type (color/art) is about to change: name the channels whose COLOR knob is off the centre and that have no own type (<channel>/color/art is -1 or unknown),
 *  because the change turns every one of them into the new type. Never a refusal. `regler` is the page's view of the core rows. Empty when fewer than two channels are hit. */
export function farbeGlobalHinweis(regler: Record<string, number>, nach: number): string[] {
  const jetzt = regler['color/art'] ?? 0;
  if (Math.round(nach) === Math.round(jetzt)) return [];
  const betroffen: string[] = [];
  for (const [p, w] of Object.entries(regler)) {
    const m = FARB_KNOPF.exec(p);
    if (!m || !(Math.abs(w) >= 0.05)) continue;
    const eigen = regler[`${m[1]}/color/art`];
    if (typeof eigen === 'number' && eigen >= 0) continue;
    betroffen.push(m[1]);
  }
  if (betroffen.length < 2) return [];
  const name = FARB_NAMEN[Math.round(nach)] ?? String(nach);
  return [`color/art is global: it turns the COLOR knob of ${betroffen.length} channels (${betroffen.slice(0, 6).join(', ')}${betroffen.length > 6 ? ', ...' : ''}) into ${name}. `
    + 'To change one channel only, write <channel>/color/art (deck/1, pad/2, bus/1, spur/<n> or erz/<n>; -1 follows the global type again).'];
}

/** B2, the hand move: the running arcs and tracks that move this path (a loop track is left out: its passes are sent one by one). */
export function reglerBewegtHinweise(this: Oberflaeche, pfad: string): string[] {
  const beat = beatJetzt(this);
  if (beat === null) return [];
  const pt = this.proTakt();
  const aus: string[] = [];
  for (const [name, l] of this.spuren) {
    if (l.schleife || l.ende <= beat) continue;
    const zuege = l.fahrten.filter((f) => f.muster === undefined && typeof f.nach === 'number' && gleichPfad(this, f.ziel, pfad))
      .map((f) => { const ab = l.anker + (f.ab_takt - 1) * pt; return { ab, ende: ab + (f.takte ?? 0) * pt, nach: f.nach as number }; });
    const jetzt = zuege.filter((z) => z.ab <= beat && z.ende > beat).sort((x, y) => y.ab - x.ab)[0];
    const naechster = zuege.filter((z) => z.ab > beat).sort((x, y) => x.ab - y.ab)[0];
    if (!jetzt && !naechster) continue;
    const bis = (b: number) => Math.max(1, Math.ceil((b - beat) / pt - 1e-9));
    const teile = [
      ...(jetzt ? [`it is moving it now (to ${rund(jetzt.nach)}, ends in ${takteText(bis(jetzt.ende))})`] : []),
      ...(naechster ? [`its next move in ${takteText(bis(naechster.ab))} sets it to ${rund(naechster.nach)}`] : []),
    ];
    aus.push(`this path is moved by ${l.bogen ? 'arc' : 'track'} ${name}: ${teile.join('; ')}`);
    if (aus.length >= MAX_HINWEISE) break;
  }
  return aus;
}

/** B2, the arc or track start: its mixer moves that start while a regler ramp on the same path still runs. `anker` is the anchor beat of the start. */
export function startRampenHinweise(this: Oberflaeche, fahrten: readonly Fahrt[], anker: number, wort: 'arc' | 'track'): string[] {
  const beat = beatJetzt(this);
  if (beat === null || this.fahrtEnde.size === 0) return [];
  const pt = this.proTakt();
  const rampen = [...this.fahrtEnde].flatMap(([pfad, teile]) => {
    const ende = Math.max(0, ...teile.filter((e) => e.dauer > 0 && e.ab + e.dauer >= beat).map((e) => e.ab + e.dauer));
    return ende > 0 ? [{ pfad, ende }] : [];
  });
  if (rampen.length === 0) return [];
  const aus: string[] = [];
  const genannt = new Set<string>();
  for (const f of fahrten) {
    if (f.muster !== undefined || typeof f.nach !== 'number' || genannt.has(f.ziel)) continue;
    const ab = anker + (f.ab_takt - 1) * pt;
    const r = rampen.find((x) => gleichPfad(this, x.pfad, f.ziel) && ab < x.ende);
    if (!r) continue;
    genannt.add(f.ziel);
    const bis = Math.max(1, Math.ceil((r.ende - beat) / pt - 1e-9));
    aus.push(`this ${wort} moves ${f.ziel}, which a running regler ramp is moving (it ends in ${takteText(bis)}): the move at bar ${Math.floor(ab / pt) + 1} takes over from it`);
    if (aus.length >= MAX_HINWEISE) break;
  }
  return aus;
}
