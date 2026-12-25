// The eight knobs of a hand controller with displays (Maschine MK2, djk/hand_bruecke/mk2.py) on one track of a groove machine.
//   GET  /maschine/knoepfe?platz=&spur=&slot=&seite=
//        -> {platz, spur, slot, seite, seiten, titel, track_key, zelle, knoepfe: [8 x null | {param, name, kurz?, wert, text, stufen?}]}
//        `wert` is what sounds (grip in hand, live value, kit of the playing cell, else of cell `slot`, device value, start of the graph); `text` is its printed value.
//        `track_key` names the track and its graph (a replaced machine has another one), `zelle` the playing cell (0 = none). `stufen` only where the panel has
//        stages (options, switch, steps); scale labels are marks on a continuous knob.
//   POST /maschine/knopf {platz, spur, slot, param, wert, track_key} -> {ok, gespeichert: 'zelle' | 'geraet' | null}: ONE finished grip as one project write and one
//        undo step. 409 track_replaced: the track is another one than the knob was read from (POST /maschine/live takes the same optional field).
// The sound follows a turn through POST /maschine/live, as with a housing knob; this route only stores, the way the housing knob does at the end of a gesture:
// into the kit of cell `slot` (`regler.<param>`). An empty cell or a machine in perform mode takes the device value instead, so no pattern is made up. A knob that
// a lane or a cell envelope drives is not stored, nor is a grip another hand has overtaken (another live value on the pattern that sounds).
// Order and names are not listed here: page 1 is the factory preset of the eight-knob controller (Launchkey Mini MK4) where the graph has one, then the programs of
// the Launch Control 3 preset (a preset of the user wins), else the panel; the RB-338 takes its panel. Names are the panel labels.
import path from 'node:path';
import type { Maschine, Projekt, Spur } from '../../project/model.ts';
import { controllerOrdner } from '../../paths.ts';
import { graphenOrdner } from '../../graphs.ts';
import { geraetePanel } from '../../devices_parameter.ts';
import { bereichVon, wertText } from '../../public/panel.js';
import { formatiereWert, skaliere } from '../../public/panel_skala.js';
import { RB_VORGABE_NORM7 } from '../../project/rb_mapping.ts';
import { startwerteVon } from '../../graph_startwerte.ts';
import { artenVon } from '../../project/machine_kind.ts';
import { knopfText, panelVonGraph } from '../learn/value_text.ts';
import { ControllerPresets, type InstrumentEintrag } from '../controller/preset_store.ts';
import { laneTreibt } from '../controller/zurueck.ts';
import type { Route } from '../../http/router.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import { ganz, knopfIndex, nurFelder, platzVon, ungueltig, type PlatzNr } from './machine_arg.ts';
import { klingenderWert, type WerteKarte } from './machine_values.ts';
import type { NotenHost, Quelle } from './machine_notes.ts';
import { padsLesen } from './machine_pads.ts';

export const KNOEPFE_JE_SEITE = 8, SEITEN_MAX = 8;
export interface KnopfSeite { titel: string; params: (string | null)[] }
type Objekt = Record<string, unknown>;
type Steuerung = { c: Objekt; abschnitt: string };
const ZWEI_REIHEN = /^Enc ([1-9]|1[0-6])$/;
const PLAY = 'PLAY';

const istObjekt = (x: unknown): x is Objekt => typeof x === 'object' && x !== null && !Array.isArray(x);
const liste = (x: unknown): Objekt[] => (Array.isArray(x) ? x.filter(istObjekt) : []);

/** {param: control and the title of its box} of a panel, in panel order. */
function steuerungenMitBox(panel: unknown): Map<string, Steuerung> {
  const aus = new Map<string, Steuerung>();
  for (const s of liste(istObjekt(panel) ? panel.sections : [])) {
    for (const c of liste(s.controls)) {
      const param = istObjekt(c.bind) ? c.bind.param : undefined;
      if (typeof param === 'string' && !aus.has(param)) aus.set(param, { c, abschnitt: String(s.title ?? s.id ?? '') });
    }
  }
  return aus;
}

const stuecke = <T>(x: T[], n: number): T[][] => Array.from({ length: Math.ceil(x.length / n) }, (_, i) => x.slice(i * n, (i + 1) * n));

// one program of the Launch Control 3 on pages of eight: a row of eight encoders is a page, the buttons (selectors) fill the pages with room
function seitenDesProgramms(eintraege: InstrumentEintrag[]): number[][] {
  const reihe = (von: number): number[] => eintraege.map((e) => ({ e, n: Number(ZWEI_REIHEN.exec(e.regler)?.[1] ?? 0) })).filter((x) => x.n >= von && x.n < von + KNOEPFE_JE_SEITE)
    .sort((a, b) => a.n - b.n).map((x) => x.e.knopf);
  const seiten = [reihe(1), reihe(1 + KNOEPFE_JE_SEITE)].filter((s) => s.length > 0);
  for (const e of eintraege.filter((x) => !ZWEI_REIHEN.test(x.regler))) {
    const frei = seiten.find((s) => s.length < KNOEPFE_JE_SEITE);
    if (frei) frei.push(e.knopf); else seiten.push([e.knopf]);
  }
  return seiten;
}

// sections of a panel on pages of eight: a box stays on one page where it fits; too many pages: one run of eight after the other
function seitenDesPanels(st: Map<string, Steuerung>, gilt: (p: string) => boolean): string[][] {
  const boxen: string[][] = [];
  let box: string | null = null;
  for (const [param, x] of st) {
    if (!gilt(param)) continue;
    if (x.abschnitt !== box) { boxen.push([]); box = x.abschnitt; }
    boxen[boxen.length - 1].push(param);
  }
  const seiten: string[][] = [];
  for (const b of boxen) for (const teil of stuecke(b, KNOEPFE_JE_SEITE)) {
    const letzte = seiten[seiten.length - 1];
    if (letzte && letzte.length + teil.length <= KNOEPFE_JE_SEITE) letzte.push(...teil); else seiten.push([...teil]);
  }
  return seiten.length <= SEITEN_MAX ? seiten : stuecke(boxen.flat(), KNOEPFE_JE_SEITE);
}

/** The stages of a panel control: its options, the two of a switch, its `steps`; 0 = continuous. Scale labels alone are marks on the travel (-12 / 0 / +12 dB). */
export function stufenVon(c: Objekt): number {
  if (Array.isArray(c.options) && c.options.length) return c.options.length;
  if (c.type === 'switch') return 2;
  return Number.isInteger(c.steps) ? c.steps as number : 0;
}

const WORT = /^[^0-9]{2,}$/;   // a scale label that names a place ("off", "LP", "max"), not a number

// Where the housing readout (public/value_text.js) does not serve a display of one line: a marked continuous knob says its value with the unit (on a word mark the
// word, an LP / off / HP knob which side and how far), a stepped knob without names which stage of how many. undefined: the housing readout.
function anzeigeText(c: Objekt, param: string, wert: number, regler: Record<string, unknown>): string | undefined {
  const marken = istObjekt(c.scale) && Array.isArray(c.scale.labels) ? c.scale.labels.map(String) : [];
  const stufen = stufenVon(c), n = marken.length;
  if (c.type !== 'knob') return undefined;
  if (!n) return stufen >= 2 && !c.options && !c.readout ? `${Math.round(wert * (stufen - 1)) + 1} of ${stufen}` : undefined;
  const b = bereichVon(regler, param);
  if (stufen || c.einheitlos === true || !b) return undefined;   // named stages (keys, shapes) keep their names
  const wort = marken.find((m, i) => WORT.test(m) && Math.abs(wert - i / (n - 1)) < 0.005);
  if (wort) return wort;
  if (n === 3 && marken[1] === 'off' && WORT.test(marken[0]) && WORT.test(marken[2])) return `${marken[wert < 0.5 ? 0 : 2]} ${Math.round(Math.abs(wert - 0.5) * 200)} %`;
  return formatiereWert(skaliere(wert, b), c.format, c.unit);
}

// the title of a page: the box of its first knob, plus how many further boxes it carries
function seitenTitel(st: Map<string, Steuerung>, p: string[]): string {
  const boxen = [...new Set(p.map((x) => st.get(x)?.abschnitt ?? '').filter(Boolean))];
  return boxen.length > 1 ? `${boxen[0]} +${boxen.length - 1}` : boxen[0] ?? '';
}

// which track and graph a knob was read from: a grip holds only there (ids are unique in a project, the live container and a module share them)
const trackKey = (bereich: string, s: Spur): string => {
  const g = s.geraet as { graph?: string; name?: string } | undefined;
  return `${bereich}/${s.id}/${g?.graph ?? g?.name ?? ''}`;
};

/** Refuses a write whose `key` (from GET /maschine/knoepfe) names another track or graph than `s` now; no key = no check. */
export function pruefeTrackKey(key: unknown, bereich: string, s: Spur): void {
  if (key !== undefined && key !== trackKey(bereich, s)) throw new ProjFehler(409, 'track_replaced', { text: 'the track of this knob was replaced; read the knobs again' });
}

/** The knob pages of one track: at most SEITEN_MAX pages of KNOEPFE_JE_SEITE parameter names (null: a free knob); [] for a track without sound knobs. */
export function knopfSeiten(s: Pick<Spur, 'geraet'>, rb: boolean, presets: ControllerPresets, ordner: string = graphenOrdner()): KnopfSeite[] {
  const voll = (p: string[]): (string | null)[] => Array.from({ length: KNOEPFE_JE_SEITE }, (_, i) => p[i] ?? null);
  if (rb) {
    const params = [...steuerungenMitBox(geraetePanel({ art: 'rb338' }).panel).keys()];
    return stuecke(params, KNOEPFE_JE_SEITE).map((p) => ({ titel: 'RB-338', params: voll(p) }));
  }
  const g = s.geraet as { art?: string; name?: string; graph?: string } | undefined;
  if (g?.art !== 'intern' || g.name !== 'bk' || typeof g.graph !== 'string') return [];
  const antwort = panelVonGraph(g.graph, ordner).antwort;
  if (!antwort) return [];
  const st = steuerungenMitBox(antwort.panel);
  const gilt = (p: string): boolean => /^k[1-9][0-9]?$/.test(p) && antwort.regler[p.slice(1)] !== undefined;
  const gilts = (n: number): boolean => gilt(`k${n}`);
  const vorlage = g.graph.startsWith('tk-') && !presets.findeInstrument('lc3', g.graph) ? 'takt-stimme' : g.graph;   // a TAKT sample graph plays the takt voice panel
  const lc3 = presets.findeInstrument('lc3', vorlage)?.preset;
  const programme = (lc3 ? lc3.programme?.map((p) => p.eintraege) ?? [lc3.eintraege] : []).map((e) => e.filter((x) => gilts(x.knopf)));
  const acht = presets.findeInstrument('launchkey-mini-mk4', vorlage)?.preset.eintraege ?? [];
  const spiel = [...new Set([...acht].sort((a, b) => Number(a.regler.split(' ').pop()) - Number(b.regler.split(' ').pop())).map((e) => e.knopf).filter(gilts))].slice(0, KNOEPFE_JE_SEITE).map((n) => `k${n}`);
  let seiten = programme.length
    ? programme.flatMap(seitenDesProgramms).map((p) => p.map((n) => `k${n}`))
    : seitenDesPanels(st, gilt);
  if (spiel.length) seiten = [spiel, ...seiten.filter((p, i) => !(i === 0 && p.join() === spiel.join()))];
  if (seiten.length > SEITEN_MAX) {   // too many pages with their holes: every knob of the programs, eight after the other, the play knobs first
    const alle = programme.length
      ? programme.flatMap((e) => [...e.filter((x) => ZWEI_REIHEN.test(x.regler)).sort((a, b) => Number(a.regler.slice(4)) - Number(b.regler.slice(4))), ...e.filter((x) => !ZWEI_REIHEN.test(x.regler))])
        .map((x) => `k${x.knopf}`)
      : seiten.flat();
    seiten = stuecke([...new Set([...spiel, ...alle])], KNOEPFE_JE_SEITE);
  }
  return seiten.slice(0, SEITEN_MAX).map((p, i) => ({ titel: i === 0 && spiel.length && spiel.every((x, j) => p[j] === x) ? PLAY : seitenTitel(st, p), params: voll(p) }));
}

export interface KnopfHost extends NotenHost {
  maschineDa(p: Projekt, platz: PlatzNr): { spuren: Spur[]; m: Maschine };
  brauchLive(): { projekt: Projekt };
  werte: WerteKarte;
  bereich(): string;                    // the key of the live value map (slug of the open project)
  zelle(spurId: string): number;        // the cell the track plays (1..16), 0 = none
  presetOrdner?: string;                // the folder of the user's controller presets; absent = the one of this instance
}

const presetsVon = (h: KnopfHost): ControllerPresets => new ControllerPresets({ nutzer: h.presetOrdner ?? path.join(controllerOrdner(), 'presets') });

// The unit `spur` of the machine on `platz` as the knobs see it.
function einheit(h: KnopfHost, platz: PlatzNr, spur: number) {
  const p = h.brauchLive().projekt, e = h.maschineDa(p, platz);
  if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
  const s = e.spuren[spur - 1];
  return { e, s, rb: artenVon(e.m, [s])[0] === 'rb' };
}

/** GET /maschine/knoepfe */
export function knoepfeLesen(h: KnopfHost, url: URL): Antwort {
  const d = Object.fromEntries([...url.searchParams].map(([k, v]) => [k, Number(v)]));
  nurFelder(d, ['platz', 'spur', 'slot', 'seite']);
  const platz = platzVon(d), spur = ganz(d, 'spur', 1, 16), slot = ganz(d, 'slot', 1, 16);
  const { e, s, rb } = einheit(h, platz, spur);
  const seiten = knopfSeiten(s, rb, presetsVon(h));
  const seite = Math.min(Math.max(0, Math.trunc(Number(d.seite)) || 0), Math.max(0, seiten.length - 1));
  const kopf = { platz, spur, slot, seite, seiten: seiten.length, titel: seiten[seite]?.titel ?? '' };
  const graph = (s.geraet as { graph?: string } | undefined)?.graph ?? '';
  const panel = !seiten.length ? null : rb ? geraetePanel({ art: 'rb338' }) : panelVonGraph(graph, graphenOrdner()).antwort;
  const st = steuerungenMitBox(panel?.panel);
  const spielt = h.zelle(s.id), zelle = spielt || (s.mzellen?.[slot - 1] ? slot : 0);
  const start = rb ? null : startwerteVon(graph);
  const wertVon = (param: string): number => klingenderWert(h.werte, h.bereich(), s, param, zelle, e.m.perform)
    ?? (rb ? RB_VORGABE_NORM7[param] : start?.[Number(param.slice(1)) - 1]) ?? 0.5;
  const knoepfe = (seiten[seite]?.params ?? Array<null>(KNOEPFE_JE_SEITE).fill(null)).map((param) => {
    if (param === null) return null;
    const c = st.get(param)?.c ?? {}, wert = wertVon(param), nr = param.slice(1);
    let text: string | undefined, stufen = stufenVon(c);
    let name = typeof c.label === 'string' && c.label ? c.label : '';
    if (rb) {
      const p = (panel as ReturnType<typeof geraetePanel>).parameter.find((x) => x.name === param);
      name ||= p?.label ?? param;
      text = wertText(c, param, wert, {}, p ? { [param]: p } : null);
      if (param === 'tune' && p) stufen = p.max - p.min + 1;   // whole semitones
    } else {
      name ||= `Knob ${nr}`;
      const regler = (panel as { regler?: Record<string, unknown> } | null)?.regler ?? {};
      text = anzeigeText(c, param, wert, regler) ?? knopfText(graph, nr, wert, graphenOrdner(), (x) => wertVon(x));
    }
    return { param, name, ...(typeof c.short === 'string' && c.short ? { kurz: c.short } : {}), wert, text: text ?? `${Math.round(wert * 100)} %`, ...(stufen >= 2 ? { stufen } : {}) };
  });
  return { code: 200, j: { ...kopf, track_key: trackKey(h.bereich(), s), zelle: spielt, knoepfe } };
}

/** POST /maschine/knopf */
export async function knopfSpeichern(h: KnopfHost, d: Objekt, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'spur', 'slot', 'param', 'wert', 'track_key']);
  if (typeof d.track_key !== 'string') ungueltig('track_key: the one GET /maschine/knoepfe answered expected');
  const platz = platzVon(d), spur = ganz(d, 'spur', 1, 16), slot = ganz(d, 'slot', 1, 16);
  if (typeof d.wert !== 'number' || !Number.isFinite(d.wert) || d.wert < 0 || d.wert > 1) ungueltig('wert: number 0..1 expected');
  const wert = d.wert as number, param = String(d.param);
  h.ki(quelle);
  h.brauchLive();
  let gespeichert: 'zelle' | 'geraet' | null = null;
  const a = await h.schreibe(platz, quelle, 'Controller', (p) => {
    gespeichert = null;
    const e = h.maschineDa(p, platz);
    if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
    const s = e.spuren[spur - 1];
    pruefeTrackKey(d.track_key, h.bereich(), s);
    knopfIndex(e.m, s, d.param);   // the name fits the kind of the track
    const zelle = s.mzellen?.[slot - 1] ?? null;
    if (laneTreibt(s, param, zelle ? slot : 0)) return [];
    // another live value on the pattern that sounds: somebody set the knob after this grip (on another pattern the map holds that one's values)
    const spielt = h.zelle(s.id), jetzt = h.werte.live(h.bereich(), s, param);
    if ((spielt === 0 || spielt === slot) && jetzt !== undefined && jetzt !== wert) return [];
    if (zelle && !e.m.perform) {
      if (zelle.regler?.[param] === wert) return [];
      gespeichert = 'zelle';
      return [{ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot, zelle: { ...zelle, regler: { ...(zelle.regler ?? {}), [param]: wert } } }];
    }
    const g = s.geraet as { parameter?: Record<string, number> };
    if (g.parameter?.[param] === wert) return [];
    gespeichert = 'geraet';
    return artenVon(e.m, [s])[0] === 'rb'
      ? [{ befehl: 'spur_aendern', spur_id: s.id, geraet: { ...g, parameter: { ...g.parameter, [param]: wert } } }]
      : [{ befehl: 'geraet_param_setzen', spur_id: s.id, param, wert }];
  }, true);
  return a.code === 200 ? { code: 200, j: { ok: true, rev: (a.j as { rev: number }).rev, gespeichert } } : a;
}

type Post = (pfad: string, f: (d: Objekt, q: Quelle) => Antwort | Promise<Antwort>) => Route;
type Antworte = (r: Parameters<Route['handler']>[1], f: () => Antwort | Promise<Antwort>) => Promise<void>;

/** The routes of the hand controller with displays, with the POST and answer helpers of the machine area. */
export function knopfRouten(h: KnopfHost, post: Post, antworte: Antworte): Route[] {
  return [
    { methode: 'GET', pfad: '/maschine/knoepfe', schutz: 'offen', nurAgent: 'Brücke: the Maschine MK2 bridge reads the knob page of the selected track with names and printed values',
      handler: async (_q, r, url) => antworte(r, () => knoepfeLesen(h, url)) },
    { ...post('/maschine/knopf', (d, q) => knopfSpeichern(h, d, q)), nurAgent: 'Brücke: the Maschine MK2 bridge stores a finished knob grip; the page writes cells through /maschine/zelle' },
    { methode: 'GET', pfad: '/maschine/pads', schutz: 'offen', nurAgent: 'Brücke: the Maschine MK2 bridge reads how the pads of each track are laid out (drum map, slices, keys)',
      handler: async (_q, r, url) => antworte(r, () => padsLesen(h, url)) },
  ];
}
