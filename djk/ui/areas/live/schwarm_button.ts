// The swarm on two knobs (MENGE = how many, WEITE = how far): the human's hand on the pattern swarm. He turns MENGE from closed and the swarm
// starts by itself on a free stream with its own four percussion voices; it never strikes where the kick or another pattern strikes (platzMaske).
// This file holds what only the knob needs: what the surroundings are for it, how many hits may sound, the start and the knob routes. The running
// swarm itself is schwarm.ts. Methods of Oberflaeche (installed by the table in server.ts under SK).
import http from 'node:http';
import { alsAntwort } from '../proj/area.ts';
import { kanalVonStrom } from '../../../contract/streams.ts';
import { stripOfPlace } from '../../../contract/pult.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { stromSpur, strudelGruppe as strudelModul, platzVonGruppe } from '../../project/model.ts';
import { kanalOffen } from '../../hand_operation.ts';
import type { Oberflaeche } from '../../server.ts';
import { KNOPF_STIMMEN, budgetVon, freieSchritte, isSwarmText, mitWeite, neuerSchwarm, platzMaske, swarmSounds, type SchwarmZustand } from '../../schwarm_model.ts';
import { schreibeGruppe, starteLauf, type SchwarmLauf } from './schwarm.ts';
import { LEISE_DB } from './schritte.ts';
import type { Karte } from './schritte.ts';

export const KNOPF_GRAPH = 'drums-909';
export const KNOPF_SPUR = 'SCHWARM';
export const KNOPF_STROEME = [5, 6, 7, 9, 10] as const;
/** The knob counts as closed up to here, and only above it a swarm starts by itself. */
export const KNOPF_ZU = 0.05;
/** After this many beats with the amount closed the swarm ends (32 bars). */
export const RUHE_BEATS = 128;
const SPUR_FADER_DB = -6;
const WEITE_VORGABE = 0.4;

export type Knopf = {
  menge: number; weite: number; von: 'andreas' | 'cypher';
  autoFuehrer: boolean;                 // the runner picks the leader itself (a swarm the knob started)
  letzterKick: boolean[] | null;        // the last leader raster: kept while the leader is silent (a break)
  letztesFrei: number | null;           // free steps with the leader playing: a break does not thicken the swarm
  frei: number; budget: number; schlaege: number;   // of the bar rendered last
  neu: boolean;                         // turned since the last write
  nullSeit: number | null;              // beat since which the amount is closed
};

export type KnopfUmwelt = { fuehrer: boolean[] | null; fremd: number[]; pause: boolean };

export const neuerKnopf = (menge: number, weite: number, von: Knopf['von'], autoFuehrer: boolean): Knopf =>
  ({ menge, weite, von, autoFuehrer, letzterKick: null, letztesFrei: null, frei: 0, budget: 0, schlaege: 0, neu: false, nullSeit: null });

/** A stored knob from schwarm.json, or nothing (a swarm saved before the knobs: no limit on its hits). */
export function leseKnopf(x: unknown): Knopf | undefined {
  const k = x as Partial<Knopf> | null;
  if (!k || typeof k !== 'object' || !Number.isFinite(k.menge) || !Number.isFinite(k.weite)) return undefined;
  return { ...neuerKnopf(k.menge as number, k.weite as number, k.von === 'andreas' ? 'andreas' : 'cypher', k.autoFuehrer === true),
    letzterKick: Array.isArray(k.letzterKick) ? k.letzterKick : null, letztesFrei: Number.isFinite(k.letztesFrei) ? k.letztesFrei as number : null,
    frei: k.frei || 0, budget: k.budget || 0, schlaege: k.schlaege || 0 };
}

// ---------- surroundings and room ----------

const graphVon = (o: Oberflaeche, strom: number): string => o.stand.graphen_geladen[kanalVonStrom(strom) ?? ''] ?? '';

/** A stream pulled down or muted takes no room and leads nothing. */
function unhoerbar(o: Oberflaeche, strom: number): boolean {
  const p = o.proj.zugang.offen()?.projekt;
  const spur = p ? stromSpur(p, strom) : undefined;
  const fader = o.stand.regler[`erz/${strom}/fader`] ?? (spur ? o.stand.regler[`spur/${spur.nr}/fader`] ?? spur.fader_db : 0);
  const mute = (o.stand.regler[`erz/${strom}/mute`] ?? 0) >= 0.5 || spur?.mute === true;
  return mute || fader <= LEISE_DB;
}

/** The step map of bar `k` as the knob swarm sees it: the leader (stream 1 with its low hits, else a stream that plays a kick, else the clock),
 *  and the hits of every other stream that can be heard. */
export function knopfUmwelt(o: Oberflaeche, l: SchwarmLauf, karte: Karte, k: number): KnopfUmwelt {
  const knopf = l.knopf as Knopf;
  const eig = new Set(l.modell.stimmen.map((s) => s.strom));
  const hoerbar = karte.stimmen.filter((v) => !eig.has(v.strom) && !unhoerbar(o, v.strom));
  const fremd = new Array<number>(16).fill(0);
  for (const v of hoerbar) for (const s of v.takte[k].schritte) if (s >= 1 && s <= 16) fremd[s - 1] += 1;
  const rasterVon = (strom: number): boolean[] | null => {
    const stimmen = hoerbar.filter((v) => v.strom === strom);
    const mitTief = stimmen.some((v) => v.tief);
    const aus = new Array<boolean>(16).fill(false);
    for (const v of stimmen) {
      const t = v.takte[k];
      const schritte = mitTief ? (v.tief ? (v.nur_tief ? t.schritte : [...t.tief.keys()]) : []) : t.schritte;
      for (const s of schritte) if (s >= 1 && s <= 16) aus[s - 1] = true;
    }
    return aus.some(Boolean) ? aus : null;
  };
  let fuehrer: boolean[] | null = null;
  if (!knopf.autoFuehrer) fuehrer = typeof l.fuehrer === 'number' ? rasterVon(l.fuehrer) : null;
  else {
    const stroeme = [...new Set(hoerbar.map((v) => v.strom))].filter((s) => !graphVon(o, s).startsWith('drums-')).sort((a, b) => a - b);
    const tief = (s: number): boolean => hoerbar.some((v) => v.strom === s && v.tief);
    const kick = (s: number): boolean => /kick/i.test(graphVon(o, s)) || hoerbar.some((v) => v.strom === s && /kick|^bd$/i.test(v.name));
    for (const s of [...stroeme.filter((x) => x === 1 && tief(x)), ...stroeme.filter(kick)]) {
      fuehrer = rasterVon(s);
      if (fuehrer) { l.fuehrer = s; break; }
    }
  }
  // his drum kit leads no raster (its hats are low notes too), but its kick notes (35, 36, a bd) are a kick like any other
  const kit = new Array<boolean>(16).fill(false);
  for (const v of hoerbar) {
    if (!graphVon(o, v.strom).startsWith('drums-')) continue;
    for (const [s, ton] of v.takte[k].tief) {
      if (s < 1 || s > 16 || !(ton === 35 || ton === 36 || (ton === null && /^(bd|kick)/i.test(v.name)))) continue;
      kit[s - 1] = true;
      if (!fuehrer && knopf.autoFuehrer) l.fuehrer = v.strom;
    }
  }
  if (kit.some(Boolean)) fuehrer = fuehrer ? fuehrer.map((b, i) => b || kit[i]) : kit;
  if (fuehrer) { knopf.letzterKick = fuehrer; return { fuehrer, fremd, pause: false }; }
  if (knopf.letzterKick) return { fuehrer: knopf.letzterKick, fremd, pause: true };   // a break: the kick will come back where it was
  if (!knopf.autoFuehrer) return { fuehrer: null, fremd, pause: false };
  // no kick heard yet: the clock stands in (four on the floor; from 160 BPM the drum and bass kick, with the snare steps taken)
  l.fuehrer = 'uhr';
  const schnell = (o.kern.uhr?.bpm ?? 0) >= 160;
  const uhr = new Array<boolean>(16).fill(false);
  for (const i of schnell ? [0, 10] : [0, 4, 8, 12]) uhr[i] = true;
  if (schnell) { fremd[4] += 1; fremd[12] += 1; }
  return { fuehrer: uhr, fremd, pause: false };
}

/** The mask of the bar that is rendered now, or nothing for a swarm without knobs (every hit of its voices sounds). */
export function knopfRaum(l: SchwarmLauf, u: KnopfUmwelt, still: ReadonlySet<string>): Record<string, boolean[]> | undefined {
  const k = l.knopf;
  if (!k) return undefined;
  let frei = freieSchritte(u);
  if (u.pause && k.letztesFrei !== null) frei = Math.min(frei, k.letztesFrei);
  else if (!u.pause) k.letztesFrei = frei;
  const maske = platzMaske(l.modell, u, budgetVon(k.menge, frei), still);
  k.frei = frei;
  k.budget = budgetVon(k.menge, frei);
  k.schlaege = Object.values(maske).reduce((n, m) => n + m.filter(Boolean).length, 0);
  return maske;
}

// ---------- the knobs ----------

type Stand = { menge: number; weite: number; startet: Promise<void> | null; hinweis: string | null; hush: Promise<void> | null };
const staende = new WeakMap<Oberflaeche, Stand>();
function stand(o: Oberflaeche): Stand {
  let s = staende.get(o);
  if (!s) { s = { menge: 0, weite: WEITE_VORGABE, startet: null, hinweis: null, hush: null }; staende.set(o, s); }
  return s;
}

const eigenerStrom = (l: SchwarmLauf): number => l.modell.stimmen[0].strom;

/** Streams whose last swarm hits still play although no swarm runs (Stop Cypher, a stop by the AI: nothing is pulled away from under him). */
function standing(o: Oberflaeche): number[] {
  const p = o.proj.zugang.offen()?.projekt;
  if (!p || o.schwarm) return [];
  return KNOPF_STROEME.filter((n) => stromSpur(p, n)?.name === KNOPF_SPUR && graphVon(o, n) === KNOPF_GRAPH && swarmSounds(leseMusterStand(o.musterOrdner(n)).text));
}

/** MENGE closed with no swarm running: what is left of one goes silent. */
async function hush(o: Oberflaeche, von: Knopf['von']): Promise<void> {
  const liste = standing(o).map((strom) => ({ strom, text: 'silence', gelesen: leseMusterStand(o.musterOrdner(strom)).text }));
  if (liste.length === 0) return;
  const w = await schreibeGruppe(o, liste, von);
  o.opt.log?.({ typ: 'schwarm_knopf_hush', streams: liste.map((x) => x.strom), ok: w.ok });
}

/** The plain reason why nothing sounds, if there is one. */
function hinweisVon(o: Oberflaeche): string | null {
  const l = o.schwarm, p = o.proj.zugang.offen()?.projekt;
  if (!l) return stand(o).hinweis;
  const modul = p ? strudelModul(p) : undefined;
  const platz = p && modul ? platzVonGruppe(p, modul.id) : null;
  const strip = platz === null ? null : stripOfPlace(platz);
  if (strip && !kanalOffen(o.stand.regler, strip)) return 'platz_zu';
  if (!o.erzeugerLebt(eigenerStrom(l))) return 'kein_erzeuger';
  if (l.pausiert[eigenerStrom(l)]) return 'auto_aus';
  return null;
}

export function schwarmKnopfLage(this: Oberflaeche): Record<string, unknown> {
  const l = this.schwarm, s = stand(this), k = l?.knopf;
  const p = this.proj.zugang.offen()?.projekt;
  const modul = p ? strudelModul(p) : undefined;
  const hinweis = hinweisVon(this);
  const steht = !l && s.startet === null && standing(this).length > 0;
  const ohne = s.startet ? s.menge : steht ? (s.menge > KNOPF_ZU ? s.menge : 0.5) : 0;   // no knob on a running swarm
  return { an: Boolean(l), startet: s.startet !== null, ...(steht ? { steht } : {}), menge: k ? k.menge : l ? 1 : ohne, weite: k ? k.weite : s.weite,
    strom: l ? eigenerStrom(l) : null, platz: p && modul ? platzVonGruppe(p, modul.id) : null,
    schlaege: k ? k.schlaege : null, frei: k ? k.frei : null, budget: k ? k.budget : null, ...(hinweis ? { hinweis } : {}) };
}

/** Turn the knobs of the running swarm: kept, and written at the next bar without a generation step. */
function drehe(o: Oberflaeche, l: SchwarmLauf, d: { menge?: number; weite?: number }, von: Knopf['von']): void {
  const s = stand(o);
  const uebernommen = !l.knopf;   // a swarm the AI started: the knob takes it over, its leader stays
  const k = l.knopf ?? (l.knopf = neuerKnopf(1, s.weite, von, false));
  if (d.menge !== undefined) k.menge = d.menge;
  if (d.weite !== undefined) { k.weite = d.weite; l.modell = mitWeite(l.modell, d.weite); }
  k.von = von;
  k.neu = true;   // the write saves the state file, not every step of a turning knob
  if (uebernommen) o.opt.log?.({ typ: 'schwarm_knopf_uebernommen' });
}

export async function schwarmKnopf(this: Oberflaeche, d: { menge?: number; weite?: number }, von: Knopf['von']): Promise<void> {
  const s = stand(this);
  if (d.menge !== undefined) s.menge = d.menge;
  if (d.weite !== undefined) s.weite = d.weite;
  if (s.startet) return;   // the values are kept; the start takes the latest ones
  if (this.schwarm) return drehe(this, this.schwarm, d, von);
  if (d.menge === undefined) return;
  if (d.menge <= KNOPF_ZU) {
    s.hinweis = null;
    s.hush ??= hush(this, von).finally(() => { s.hush = null; });
    return s.hush;
  }
  await s.hush;
  if (s.startet || this.schwarm || s.menge <= KNOPF_ZU) return;
  s.startet = this.qs.run(von, () => starte(this, von)).then((h) => { s.hinweis = h; }, (e: Error) => {
    this.opt.log?.({ typ: 'schwarm_knopf_fehler', fehler: e.message });
    s.hinweis = 'start_fehlgeschlagen';
  }).finally(() => { s.startet = null; });
  await s.startet;
}

/** A stream the knob swarm may take: its own from before, else one that nothing uses. Never one of his. */
function freierStrom(o: Oberflaeche): number | 'kein_freier_strom' | 'kein_erzeuger' {
  const p = o.proj.zugang.offen()!.projekt;
  const darf = (n: number): boolean => leseMusterStand(o.musterOrdner(n)).autonom !== false && o.verhaltenRolle(n) === 'aus';
  const eigen = KNOPF_STROEME.filter((n) => {
    const t = leseMusterStand(o.musterOrdner(n)).text.trim();
    return stromSpur(p, n)?.name === KNOPF_SPUR && darf(n) && ['', KNOPF_GRAPH].includes(graphVon(o, n)) && (t === '' || t === 'silence' || isSwarmText(t));
  });
  const leer = KNOPF_STROEME.filter((n) => {
    const t = leseMusterStand(o.musterOrdner(n)).text.trim();
    return !stromSpur(p, n) && darf(n) && graphVon(o, n) === '' && !o.bkInsertVonStrom(n) && (t === '' || t === 'silence');
  });
  const alle = [...eigen, ...leer];
  return alle.find((n) => o.erzeugerLebt(n)) ?? (alle.length ? 'kein_erzeuger' : 'kein_freier_strom');
}

/** The strudel module needs a place to sound: the one it holds, else the first empty one. His faders are not touched. */
async function sorgeFuerModul(o: Oberflaeche): Promise<boolean> {
  const p = o.proj.zugang.offen()!.projekt;
  const modul = strudelModul(p);
  if (modul && platzVonGruppe(p, modul.id) !== null) return true;
  for (const [i, e] of (p.plaetze ?? []).entries()) {
    if (e.typ !== 'leer') continue;
    const fang = o.innenAntwort();
    await o.plaetzeSetzen({ platz: i + 1, typ: 'strudel' }, fang as unknown as http.ServerResponse);
    if (fang.code === 200) return true;
  }
  return false;
}

/** The track named SCHWARM, made once with its fader a little down; a later start leaves it as he set it. */
async function sorgeFuerSpur(o: Oberflaeche, strom: number, von: Knopf['von']): Promise<void> {
  const offen = () => o.proj.zugang.offen()!.projekt;
  if (stromSpur(offen(), strom)) return;
  const aendere = async (label: string, befehl: Record<string, unknown>): Promise<void> => {
    const r = await o.proj.sitzung.aendern({ rev: offen().rev, label, befehle: [befehl] } as never, von) as { code: number; j: Record<string, unknown> };
    if (r.code !== 200) throw new Error(`${label}: ${r.j.fehler}`);
  };
  await aendere(`Strom track ${strom}`, { befehl: 'strom_spur_neu', strom, name: KNOPF_SPUR });
  await aendere(`Fader ${KNOPF_SPUR}`, { befehl: 'spur_aendern', spur_id: stromSpur(offen(), strom)!.id, fader_db: SPUR_FADER_DB });
}

/** Start from nothing. Answers the reason when it cannot, else null. */
async function starte(o: Oberflaeche, von: Knopf['von']): Promise<string | null> {
  const offen = o.proj.zugang.offen();
  if (!offen || offen.projekt.live !== true) return 'kein_liveprojekt';
  if (o.proTakt() !== 4) return 'taktart_nicht_4_4';
  if (!o.kern.uhr) return 'keine_uhr';
  const strom = freierStrom(o);
  if (typeof strom !== 'number') return strom;
  try {
    if (!await sorgeFuerModul(o)) return 'kein_strudel_platz';
    await sorgeFuerSpur(o, strom, von);
  } catch (e) {
    const r = alsAntwort(e, o.bereichKontext());
    o.opt.log?.({ typ: 'schwarm_knopf_fehler', fehler: (e as Error).message, antwort: r.j });
    return 'start_fehlgeschlagen';
  }
  if (graphVon(o, strom) !== KNOPF_GRAPH) {
    const r = await o.graphSetzen({ kanal: kanalVonStrom(strom), name: KNOPF_GRAPH }, von);
    if (r.code !== 200) { o.opt.log?.({ typ: 'schwarm_knopf_fehler', antwort: r.j }); return 'klang_fehlt'; }
  }
  const s = stand(o);
  if (s.menge <= KNOPF_ZU || o.schwarm) return null;   // he closed the knob again, or another swarm came first
  const modell = neuerSchwarm(Math.floor(Math.random() * 2 ** 31), KNOPF_STIMMEN(strom)) as SchwarmZustand;
  const menge = s.menge, weite = s.weite;
  const fehler = await starteLauf(o, { modell: mitWeite(modell, weite), takte: 2, fuehrer: 'uhr', knopf: neuerKnopf(menge, weite, von, true) });
  if (fehler) { o.opt.log?.({ typ: 'schwarm_knopf_fehler', antwort: fehler.j }); return 'start_fehlgeschlagen'; }
  const l = o.schwarm as SchwarmLauf | null;
  if (l && (s.menge !== menge || s.weite !== weite)) drehe(o, l, { menge: s.menge, weite: s.weite }, von);   // turned while it started
  return null;
}

// ---------- a learned knob on a controller (modul/schwarm/menge, modul/schwarm/weite) ----------

const zuletztCc = new WeakMap<Oberflaeche, Record<string, number>>();

/** A CC value 0..127 of his hand. A flicker of one step is ignored; the ends always count. */
export function schwarmKnopfGreife(this: Oberflaeche, ziel: string, cc: number): boolean {
  const feld = ziel === 'modul/schwarm/menge' ? 'menge' : ziel === 'modul/schwarm/weite' ? 'weite' : null;
  if (!feld || !Number.isFinite(cc)) return false;
  const werte = zuletztCc.get(this) ?? {};
  zuletztCc.set(this, werte);
  if (werte[feld] !== undefined && Math.abs(cc - werte[feld]) < 2 && cc !== 0 && cc !== 127) return true;
  werte[feld] = cc;
  void Promise.resolve(this.schwarmKnopf({ [feld]: Math.min(1, Math.max(0, cc / 127)) }, 'andreas'))
    .catch((e: Error) => this.opt.log?.({ typ: 'schwarm_knopf_fehler', fehler: e.message }));
  return true;
}

// ---------- POST /schwarm/knopf ----------

const anteil = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x) && x >= 0 && x <= 1;

export async function schwarmKnopfAntwort(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  if ((d.menge === undefined && d.weite === undefined) || [d.menge, d.weite].some((x) => x !== undefined && !anteil(x))) {
    return this.json(a, 400, { fehler: 'aktion', text: 'menge and weite: numbers from 0 to 1, at least one of them' });
  }
  const von = this.quelle() === 'cypher' ? 'cypher' : 'andreas';
  if (von === 'cypher' && this.kiGestoppt) return this.json(a, 409, { fehler: 'ki_gestoppt' });
  await this.schwarmKnopf({ ...(d.menge !== undefined ? { menge: d.menge as number } : {}), ...(d.weite !== undefined ? { weite: d.weite as number } : {}) }, von);
  this.json(a, 200, { ok: true, ...this.schwarmKnopfLage() });
}
