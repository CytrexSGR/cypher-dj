// Groovebox plan 1 task 5: the mixer strip of a machine unit and the master column of a machine (INTERFACES 20.42, POST /maschine/kanal).
// A strip is built from what the model has: the fader, pan and mute of the track (or of the machine group for the master), and three insert stages
// in the order DIST (`saett`), PCF (`eq` band 1), COMP (`komp`), plus a DELAY send into one return that the machine owns (graph fx-delay-sync).
//   dist 0..1   0 = stage off, else on with drive = 24 * dist dB and out = -drive (the level stays, the colour changes; `out` reaches -24 dB)
//   pcf         an = stage on; modus lp|bp|hp = band 1 type 4|6|3; freq 40..12000 Hz = b1/freq; reso 0..1 = b1/q 0.5 + 11.5 * reso
//   komp 0..1   0 = stage off, else on with schwelle = -40 * komp dB, ratio 4
//   delay       a unit: its send into the DELAY return in dB (-200..0); the master: the fader of that return; delay_fb 0..0.9 (master) = its k1
// The stages and the return exist from the creation of the machine (machine_channel_anlegen.ts), so a write here is a control change only, never a
// playback load. A project from before that (an old machine) is the exception: the first write creates what is missing, in the same command list
// (one undo step), and that write is structural. A DELAY write that needs a return when all MAX_RETURNS are in use is refused alone (`abgelehnt`),
// every other field of the same request still lands.
// The DELAY return of a live container is owned by the machine group and named `DELAY <platz>`; a workbench module has no return owners, its machine
// is unique, so the return there is the module's return named `DELAY` whose chain holds the delay stage.
import { FADER_MAX, FADER_MIN, MAX_RETURNS, type Gruppe, type Insert, type Projekt, type Return, type Spur } from './model.ts';
import { BefehlFehler, fuehreListeAus } from './commands.ts';
import { ab } from './commands_helpers.ts';
import { maschineAmPlatz } from './commands_machine.ts';
import { LOOP_DELAY } from './commands_loopdeck.ts';
import { delayReturn, stufenPos, PCF_Q_MIN, PCF_Q_SPANNE, PCF_TYP, PCF_VORGABE, type StufenArt, type Strang } from './machine_channel_anlegen.ts';
import type { BefehlsKontext } from './machine_module.ts';
import type { PlaceNumber } from './model_types.ts';

export type KanalZiel = number | 'master';   // machine track 1..n, or the machine group
export interface KanalStand {
  fader_db: number; pan: number; mute: boolean; dist: number;
  pcf: { an: boolean; modus: 'lp' | 'bp' | 'hp'; freq: number; reso: number };
  komp: number; delay: number; delay_fb?: number; delay_frei: boolean;
}
export type KanalAenderung = Partial<Omit<KanalStand, 'pcf' | 'delay_frei'>> & { pcf?: Partial<KanalStand['pcf']> };
type Befehl = Record<string, unknown>;

const DIST_DRIVE_MAX = 24, KOMP_SCHWELLE_MAX = 40, KOMP_RATIO = 4;
const PCF_FREQ_MIN = 40, PCF_FREQ_MAX = 12000;
const DELAY_FB_MAX = 0.9, DELAY_MAX_DB = 0;
const STAND_VORGABE = { pcf: PCF_VORGABE, dist: 0, komp: 0, delay: FADER_MIN };
const FELDER = ['fader_db', 'pan', 'mute', 'dist', 'pcf', 'komp', 'delay', 'delay_fb'];
const PCF_FELDER = ['an', 'modus', 'freq', 'reso'];

const rund = (x: number): number => Math.round(x * 1e4) / 1e4;
const klemme = (x: number): number => Math.min(1, Math.max(0, x));
const ungueltig = (text: string): never => ab('argument_ungueltig', text);

// --- reading ---------------------------------------------------------------------------------------------------------------------------------

interface Lage { g: Gruppe; spuren: Spur[]; strang: Strang }
function lageVon(p: Projekt, platz: PlaceNumber, ziel: KanalZiel): Lage {
  const g = maschineAmPlatz(p, platz);
  const spuren = p.spuren.filter((s) => s.ausgang?.id === g.id);
  if (ziel === 'master') return { g, spuren, strang: g };
  if (!Number.isInteger(ziel) || ziel < 1 || ziel > spuren.length) return ungueltig(`ziel: 'master' or a unit 1..${spuren.length} expected`);
  return { g, spuren, strang: spuren[ziel - 1] };
}
const stufe = (s: Strang, art: StufenArt): Insert | undefined => (s.inserts ?? []).find((i) => i.art === art);
const delayStufe = (r: Return | undefined): Insert | undefined => r?.inserts?.find((i) => i.art === 'bk' && i.graph === LOOP_DELAY.graph);

export function kanalStand(p: Projekt, platz: PlaceNumber, ziel: KanalZiel): KanalStand {
  const { g, strang } = lageVon(p, platz, ziel);
  const r = delayReturn(p, g);
  const sd = stufe(strang, 'saett'), eq = stufe(strang, 'eq'), kp = stufe(strang, 'komp');
  const typ = eq?.werte['b1/typ'];
  const sendDb = (strang.sends ?? []).find((x) => x.id === r?.id)?.db;
  const s: KanalStand = {
    fader_db: strang.fader_db, pan: strang.pan, mute: strang.mute,
    dist: sd?.an ? rund(klemme(sd.werte.drive / DIST_DRIVE_MAX)) : STAND_VORGABE.dist,
    pcf: eq ? { an: eq.an, modus: typ === PCF_TYP.bp ? 'bp' : typ === PCF_TYP.hp ? 'hp' : 'lp', freq: eq.werte['b1/freq'],
      reso: rund(klemme((eq.werte['b1/q'] - PCF_Q_MIN) / PCF_Q_SPANNE)) } : { ...STAND_VORGABE.pcf },
    komp: kp?.an ? rund(klemme(-kp.werte.schwelle / KOMP_SCHWELLE_MAX)) : STAND_VORGABE.komp,
    delay: ziel === 'master' ? (r ? r.fader_db : STAND_VORGABE.delay) : (sendDb ?? STAND_VORGABE.delay),
    delay_frei: r !== undefined || (p.returns ?? []).length < MAX_RETURNS,
  };
  if (ziel === 'master') s.delay_fb = delayStufe(r)?.werte.k1 ?? LOOP_DELAY.werte.k1;
  return s;
}

// --- validating ------------------------------------------------------------------------------------------------------------------------------

function zahlArg(o: Record<string, unknown>, k: string, von: number, bis: number): number | undefined {
  const v = o[k];
  if (v === undefined) return undefined;
  if (typeof v !== 'number' || !Number.isFinite(v) || v < von || v > bis) return ungueltig(`${k}: number ${von}..${bis} expected`);
  return v;
}
function flaggeArg(o: Record<string, unknown>, k: string): boolean | undefined {
  const v = o[k];
  if (v === undefined) return undefined;
  return typeof v === 'boolean' ? v : ungueltig(`${k}: true or false expected`);
}
interface Gepruft {
  fader_db?: number; pan?: number; mute?: boolean; dist?: number; komp?: number; delay?: number; delay_fb?: number;
  pcf?: { an?: boolean; modus?: 'lp' | 'bp' | 'hp'; freq?: number; reso?: number };
}
function pruefe(a: Record<string, unknown>, master: boolean): Gepruft {
  for (const k of Object.keys(a)) if (!FELDER.includes(k)) ab('argument_unbekannt', k);
  if (Object.keys(a).length === 0) ungueltig('at least one of fader_db, pan, mute, dist, pcf, komp, delay, delay_fb expected');
  if (!master && a.delay_fb !== undefined) ungueltig('delay_fb: only the master column has it');
  const g: Gepruft = {
    fader_db: zahlArg(a, 'fader_db', FADER_MIN, FADER_MAX), pan: zahlArg(a, 'pan', -1, 1), mute: flaggeArg(a, 'mute'), dist: zahlArg(a, 'dist', 0, 1),
    komp: zahlArg(a, 'komp', 0, 1), delay: zahlArg(a, 'delay', FADER_MIN, DELAY_MAX_DB), delay_fb: zahlArg(a, 'delay_fb', 0, DELAY_FB_MAX),
  };
  if (a.pcf !== undefined) {
    const o = a.pcf;
    if (o === null || typeof o !== 'object' || Array.isArray(o)) return ungueltig('pcf: object {an, modus, freq, reso} expected');
    const q = o as Record<string, unknown>;
    for (const k of Object.keys(q)) if (!PCF_FELDER.includes(k)) ab('argument_unbekannt', `pcf.${k}`);
    if (q.modus !== undefined && q.modus !== 'lp' && q.modus !== 'bp' && q.modus !== 'hp') ungueltig("pcf.modus: 'lp', 'bp' or 'hp' expected");
    g.pcf = { an: flaggeArg(q, 'an'), modus: q.modus as 'lp' | 'bp' | 'hp' | undefined, freq: zahlArg(q, 'freq', PCF_FREQ_MIN, PCF_FREQ_MAX),
      reso: zahlArg(q, 'reso', 0, 1) };
    for (const k of PCF_FELDER) if (g.pcf[k as keyof typeof g.pcf] === undefined) delete g.pcf[k as keyof typeof g.pcf];
    if (Object.keys(g.pcf).length === 0) ungueltig('pcf: at least one of an, modus, freq, reso expected');
  }
  for (const k of Object.keys(g) as (keyof Gepruft)[]) if (g[k] === undefined) delete g[k];
  return g;
}

// --- planning --------------------------------------------------------------------------------------------------------------------------------

export interface KanalPlan { befehle: Befehl[]; abgelehnt: string[] }

const anders = (a: number | undefined, b: number): boolean => a === undefined || Math.abs(a - b) > 1e-9;
const diff = (ist: Record<string, number>, soll: Record<string, number>): Record<string, number> =>
  Object.fromEntries(Object.entries(soll).filter(([k, v]) => anders(ist[k], v)));

// The commands of one strip write and the fields refused. Creation commands run on a copy (fuehreListeAus) to learn the new ids, then the value
// commands are planned against that copy; both go out in ONE list.
export function kanalPlan(p: Projekt, platz: PlaceNumber, ziel: KanalZiel, a: Record<string, unknown>, ctx: BefehlsKontext): KanalPlan {
  const master = ziel === 'master';
  const v = pruefe(a, master);
  const lage = lageVon(p, platz, ziel);
  const vorher = kanalStand(p, platz, ziel);
  const befehle: Befehl[] = [], abgelehnt: string[] = [];
  let q = p;
  const mach = (b: Befehl): void => { befehle.push(b); q = fuehreListeAus(q, [b], { ...ctx, quelle: ctx.quelle ?? 'andreas' }).projekt; };
  const strangQ = (): Strang => (master ? q.gruppen!.find((x) => x.id === lage.g.id)! : q.spuren.find((x) => x.id === lage.strang.id)!);

  // 1. creation: the stages the request needs, then the return
  const braucht: Record<StufenArt, boolean> = {
    saett: (v.dist ?? 0) > 0,
    eq: v.pcf !== undefined && !(Object.keys(v.pcf).length === 1 && v.pcf.an === false),
    komp: (v.komp ?? 0) > 0,
  };
  for (const art of ['saett', 'eq', 'komp'] as const) {
    if (braucht[art] && !stufe(strangQ(), art)) {
      mach({ befehl: 'insert_setzen', strang_id: lage.strang.id, pos: stufenPos(strangQ().inserts ?? [], art), art });
    }
  }
  const delayFelder = ['delay', 'delay_fb'].filter((k) => k in v);
  const brauchtDelay = master ? (v.delay !== undefined && v.delay > FADER_MIN) || v.delay_fb !== undefined : (v.delay ?? FADER_MIN) > FADER_MIN;
  let ret = delayReturn(q, lage.g);
  if (brauchtDelay && !ret) {
    if (!vorher.delay_frei) abgelehnt.push(...delayFelder);
    else {
      mach({ befehl: 'return_neu', name: p.live ? `DELAY ${platz}` : 'DELAY', ...(p.live ? { gruppe_id: lage.g.id } : {}),
        effekt: { graph: LOOP_DELAY.graph, werte: { ...LOOP_DELAY.werte } } });
      ret = delayReturn(q, lage.g);
    }
  }

  // 2. values, against the copy with the new stages (a value that is already there is not written again)
  const s = strangQ();
  const kopf: Befehl = { befehl: master ? 'gruppenspur_aendern' : 'spur_aendern', ...(master ? { gruppe_id: lage.g.id } : { spur_id: s.id }) };
  const mix = Object.fromEntries((['fader_db', 'pan', 'mute'] as const).filter((k) => v[k] !== undefined && v[k] !== s[k]).map((k) => [k, v[k]]));
  if (Object.keys(mix).length > 0) befehle.push({ ...kopf, ...mix });
  const schalte = (i: Insert, an: boolean): void => { if (i.an !== an) befehle.push({ befehl: 'insert_an', insert_id: i.id, an }); };
  const werte = (i: Insert, soll: Record<string, number>): void => {
    const d = diff(i.werte, soll);
    if (Object.keys(d).length > 0) befehle.push({ befehl: 'insert_werte_setzen', insert_id: i.id, werte: d });
  };
  const sd = stufe(s, 'saett');
  if (v.dist !== undefined && sd) {
    if (v.dist > 0) { const drive = rund(DIST_DRIVE_MAX * v.dist);
      werte(sd, { drive, out: -drive }); schalte(sd, true); } else schalte(sd, false);
  }
  const eq = stufe(s, 'eq');
  if (v.pcf !== undefined && eq) {
    const neu = vorher.pcf;   // the read state before the write: the values of the stage, or the defaults of a stage that is made above
    const m = { modus: v.pcf.modus ?? neu.modus, freq: v.pcf.freq ?? neu.freq, reso: v.pcf.reso ?? neu.reso };
    werte(eq, { 'b1/an': 1, 'b1/typ': PCF_TYP[m.modus], 'b1/freq': m.freq, 'b1/q': PCF_Q_MIN + PCF_Q_SPANNE * m.reso });
    schalte(eq, v.pcf.an ?? vorher.pcf.an);
  }
  const kp = stufe(s, 'komp');
  if (v.komp !== undefined && kp) {
    if (v.komp > 0) { werte(kp, { schwelle: -KOMP_SCHWELLE_MAX * v.komp, ratio: KOMP_RATIO }); schalte(kp, true); } else schalte(kp, false);
  }
  if (ret && !abgelehnt.includes('delay')) {
    if (master) {
      if (v.delay !== undefined && v.delay !== ret.fader_db) befehle.push({ befehl: 'return_aendern', return_id: ret.id, fader_db: v.delay });
      const ds = delayStufe(ret);
      if (v.delay_fb !== undefined && ds) werte(ds, { k1: v.delay_fb });
    } else if (v.delay !== undefined) {
      const ist = (s.sends ?? []).find((x) => x.id === ret!.id)?.db ?? FADER_MIN;
      if (ist !== v.delay) befehle.push({ befehl: 'send_setzen', strang_id: s.id, return_id: ret.id, db: v.delay });
    }
  }
  return { befehle, abgelehnt };
}

// The strict form: a refused DELAY is an error (the route uses kanalPlan and writes the rest).
export function kanalBefehle(p: Projekt, platz: PlaceNumber, ziel: KanalZiel, a: KanalAenderung, ctx: BefehlsKontext): Befehl[] {
  const r = kanalPlan(p, platz, ziel, a as Record<string, unknown>, ctx);
  if (r.abgelehnt.length > 0) throw new BefehlFehler('routing_grenze', `all ${MAX_RETURNS} returns are used`);
  return r.befehle;
}
