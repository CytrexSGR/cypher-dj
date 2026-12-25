// Groovebox plan 1 task 5: the mixer strip of a machine unit and the master column of a machine (INTERFACES 20.42, POST /maschine/kanal).
// A strip is built from what the model has: the fader, pan and mute of the track (or of the machine group for the master), and three insert stages
// in the order DIST (`saett`), PCF (`eq` band 1), COMP (`komp`), plus a DELAY send into one return that the machine owns (graph fx-delay-sync).
//   dist 0..1   0 = stage off, else on with drive = 24 * dist dB and out = -drive (the level stays, the colour changes; `out` reaches -24 dB)
//   pcf         an = stage on; modus lp|bp|hp = band 1 type 4|6|3; freq 40..12000 Hz = b1/freq; reso 0..1 = b1/q 0.5 + 11.5 * reso
//   komp 0..1   0 = stage off, else on with schwelle = -40 * komp dB, ratio 4
//   delay       a unit: its send into the DELAY return in dB (-200..0); the master: the fader of that return; delay_fb 0..0.9 (master) = its k1
//   rev         a unit: its send into the machine's hall in dB; the master: the fader of the hall; rev_decay (s), rev_lowcut and rev_highcut (Hz)
//   duck 0..1   a unit: how deep the key track pushes it down; the master: duck_from (track number, 0 = the kick), duck_release (ms, 0 = the tempo)
// The hall and the duck stage are described in machine_room.ts; both are made by the first write that needs them.
// The stages and the DELAY return exist from the creation of the machine (machine_channel_anlegen.ts), so a write here is a control change only, never a
// playback load. A project from before that (an old machine) is the exception: the first write creates what is missing, in the same command list
// (one undo step), and that write is structural. A DELAY or REV write that needs a return when all MAX_RETURNS are in use is refused alone
// (`abgelehnt`, with a sentence), every other field of the same request still lands.
// The DELAY return of a live container is owned by the machine group and named `DELAY <platz>`; a workbench module has no return owners, its machine
// is unique, so the return there is the module's return named `DELAY` whose chain holds the delay stage.
import {
  alleInserts, FADER_MAX, FADER_MIN, MAX_INS, MAX_INSERTS_PRO_STRANG, MAX_RETURNS, type Gruppe, type Insert, type Projekt, type Return, type Spur,
} from './model.ts';
import { BefehlFehler, fuehreListeAus } from './commands.ts';
import { ab } from './commands_helpers.ts';
import { maschineAmPlatz } from './commands_machine.ts';
import { LOOP_DELAY } from './commands_loopdeck.ts';
import { delayReturn, stufenPos, PCF_Q_MIN, PCF_Q_SPANNE, PCF_TYP, PCF_VORGABE, type StufenArt, type Strang } from './machine_channel_anlegen.ts';
import {
  DUCK_RELEASE_MAX, DUCK_RELEASE_MIN, duckKey, duckReleaseMs, duckStage, hallDecayS, hallDecayValue, hallHighHz, hallHighValue, hallReturn,
  lowCutStage, lowCutValues, REV_DECAY_MAX, REV_DECAY_MIN, REV_DEFAULT, REV_HIGHCUT_MAX, REV_HIGHCUT_MIN, REV_LOWCUT_MAX, REV_LOWCUT_MIN, revHall,
} from './machine_room.ts';
import type { BefehlsKontext } from './machine_module.ts';
import type { PlaceNumber } from './model_types.ts';

export type KanalZiel = number | 'master';   // machine track 1..n, or the machine group
export interface KanalStand {
  fader_db: number; pan: number; mute: boolean; dist: number;
  pcf: { an: boolean; modus: 'lp' | 'bp' | 'hp'; freq: number; reso: number };
  komp: number; delay: number; delay_fb?: number; delay_frei: boolean;
  rev: number; rev_free: boolean;
  duck?: number; duck_off?: 'source' | 'single';                                   // a unit
  rev_decay?: number; rev_lowcut?: number; rev_highcut?: number;                   // the master
  duck_from?: number; duck_release?: number; duck_key?: number; duck_release_ms?: number; duck_tracks?: number;
}
/** What a strip read says beyond its settings; a copy of a strip (a box, a scene) leaves these out. */
export const KANAL_NUR_LESEN = ['delay_frei', 'rev_free', 'duck_off', 'duck_key', 'duck_release_ms', 'duck_tracks'] as const;
export type KanalAenderung = Partial<Omit<KanalStand, 'pcf' | typeof KANAL_NUR_LESEN[number]>> & { pcf?: Partial<KanalStand['pcf']> };
type Befehl = Record<string, unknown>;

const DIST_DRIVE_MAX = 24, KOMP_SCHWELLE_MAX = 40, KOMP_RATIO = 4;
const PCF_FREQ_MIN = 40, PCF_FREQ_MAX = 12000;
const DELAY_FB_MAX = 0.9, DELAY_MAX_DB = 0, REV_MAX_DB = 0;
const STAND_VORGABE = { pcf: PCF_VORGABE, dist: 0, komp: 0, delay: FADER_MIN };
export const KANAL_WERTE = ['fader_db', 'pan', 'mute', 'dist', 'pcf', 'komp', 'delay', 'delay_fb', 'rev', 'rev_decay', 'rev_lowcut', 'rev_highcut',
  'duck', 'duck_from', 'duck_release'];
const MASTER_ONLY = ['delay_fb', 'rev_decay', 'rev_lowcut', 'rev_highcut', 'duck_from', 'duck_release'];
const PCF_FELDER = ['an', 'modus', 'freq', 'reso'];

export const REV_REFUSED = `REV is not available: all ${MAX_RETURNS} returns of the mixer are in use (the hall of a machine needs one of them)`;
export const DELAY_REFUSED = `DELAY is not available: all ${MAX_RETURNS} returns of the mixer are in use`;
export const DUCK_SINGLE = 'DUCK needs a second track in this machine as its key; this machine has one (put both voices into a FREE BOX)';
export const DUCK_FULL = 'DUCK is not available: no compressor stage is left for this track';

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
// one of the three strip stages; a DUCK stage is a compressor too and is not one of them
const stufe = (s: Strang, art: StufenArt): Insert | undefined => (s.inserts ?? []).find((i) => i.art === art && i.duck === undefined);
const delayStufe = (r: Return | undefined): Insert | undefined => r?.inserts?.find((i) => i.art === 'bk' && i.graph === LOOP_DELAY.graph);
const sendOf = (s: Strang, r: Return | undefined): number => (s.sends ?? []).find((x) => x.id === r?.id)?.db ?? FADER_MIN;

export function kanalStand(p: Projekt, platz: PlaceNumber, ziel: KanalZiel): KanalStand {
  const { g, spuren, strang } = lageVon(p, platz, ziel);
  const r = delayReturn(p, g), hall = hallReturn(p, g);
  const sd = stufe(strang, 'saett'), eq = stufe(strang, 'eq'), kp = stufe(strang, 'komp');
  const typ = eq?.werte['b1/typ'];
  const frei = (p.returns ?? []).length < MAX_RETURNS;
  const s: KanalStand = {
    fader_db: strang.fader_db, pan: strang.pan, mute: strang.mute,
    dist: sd?.an ? rund(klemme(sd.werte.drive / DIST_DRIVE_MAX)) : STAND_VORGABE.dist,
    pcf: eq ? { an: eq.an, modus: typ === PCF_TYP.bp ? 'bp' : typ === PCF_TYP.hp ? 'hp' : 'lp', freq: eq.werte['b1/freq'],
      reso: rund(klemme((eq.werte['b1/q'] - PCF_Q_MIN) / PCF_Q_SPANNE)) } : { ...STAND_VORGABE.pcf },
    komp: kp?.an ? rund(klemme(-kp.werte.schwelle / KOMP_SCHWELLE_MAX)) : STAND_VORGABE.komp,
    delay: ziel === 'master' ? (r ? r.fader_db : STAND_VORGABE.delay) : sendOf(strang, r),
    delay_frei: r !== undefined || frei,
    rev: ziel === 'master' ? (hall ? hall.fader_db : FADER_MIN) : sendOf(strang, hall),
    rev_free: hall !== undefined || frei,
  };
  const m = g.maschine!;
  if (ziel !== 'master') {
    s.duck = duckStage(strang)?.werte.mix ?? 0;
    if (spuren.length < 2) s.duck_off = 'single';
    else if (duckKey(m, spuren) === strang) s.duck_off = 'source';
    return s;
  }
  s.delay_fb = delayStufe(r)?.werte.k1 ?? LOOP_DELAY.werte.k1;
  s.rev_decay = hall ? hallDecayS(hall.hall.decay) : REV_DEFAULT.decay;
  s.rev_lowcut = lowCutStage(hall)?.werte['b1/freq'] ?? REV_DEFAULT.lowcut;
  s.rev_highcut = hall ? hallHighHz(hall.hall.highcut) : REV_DEFAULT.highcut;
  const key = duckKey(m, spuren);
  s.duck_from = spuren.findIndex((x) => x.id === m.duck?.from) + 1;
  s.duck_release = m.duck?.release ?? 0;
  s.duck_key = key ? spuren.indexOf(key) + 1 : 0;
  s.duck_release_ms = m.duck?.release ?? duckReleaseMs(p.tempo_bpm);
  s.duck_tracks = spuren.length;
  if (spuren.length < 2) s.duck_off = 'single';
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
  rev?: number; rev_decay?: number; rev_lowcut?: number; rev_highcut?: number; duck?: number; duck_from?: number; duck_release?: number;
  pcf?: { an?: boolean; modus?: 'lp' | 'bp' | 'hp'; freq?: number; reso?: number };
}
function pruefe(a: Record<string, unknown>, master: boolean): Gepruft {
  for (const k of Object.keys(a)) if (!KANAL_WERTE.includes(k)) ab('argument_unbekannt', k);
  if (Object.keys(a).length === 0) ungueltig(`at least one of ${KANAL_WERTE.join(', ')} expected`);
  if (!master) for (const k of MASTER_ONLY) if (a[k] !== undefined) ungueltig(`${k}: only the master column has it`);
  if (master && a.duck !== undefined) ungueltig('duck: only a unit has it (the master has duck_from and duck_release)');
  const g: Gepruft = {
    fader_db: zahlArg(a, 'fader_db', FADER_MIN, FADER_MAX), pan: zahlArg(a, 'pan', -1, 1), mute: flaggeArg(a, 'mute'), dist: zahlArg(a, 'dist', 0, 1),
    komp: zahlArg(a, 'komp', 0, 1), delay: zahlArg(a, 'delay', FADER_MIN, DELAY_MAX_DB), delay_fb: zahlArg(a, 'delay_fb', 0, DELAY_FB_MAX),
    rev: zahlArg(a, 'rev', FADER_MIN, REV_MAX_DB), rev_decay: zahlArg(a, 'rev_decay', REV_DECAY_MIN, REV_DECAY_MAX),
    rev_lowcut: zahlArg(a, 'rev_lowcut', REV_LOWCUT_MIN, REV_LOWCUT_MAX), rev_highcut: zahlArg(a, 'rev_highcut', REV_HIGHCUT_MIN, REV_HIGHCUT_MAX),
    duck: zahlArg(a, 'duck', 0, 1), duck_from: zahlArg(a, 'duck_from', 0, 16), duck_release: zahlArg(a, 'duck_release', 0, DUCK_RELEASE_MAX),
  };
  if (g.duck_from !== undefined && !Number.isInteger(g.duck_from)) ungueltig('duck_from: a track number, 0 = the kick track');
  if (g.duck_release !== undefined && g.duck_release !== 0 && g.duck_release < DUCK_RELEASE_MIN) {
    ungueltig(`duck_release: 0 (the tempo) or ${DUCK_RELEASE_MIN}..${DUCK_RELEASE_MAX} ms expected`);
  }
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

export interface KanalPlan { befehle: Befehl[]; abgelehnt: string[]; text?: string }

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
  if (v.duck_from !== undefined && v.duck_from > lage.spuren.length) ungueltig(`duck_from: 0 (the kick) or a track 1..${lage.spuren.length} expected`);
  const befehle: Befehl[] = [], abgelehnt: string[] = [], saetze: string[] = [];
  const refuse = (satz: string, ...felder: (keyof Gepruft)[]): void => { abgelehnt.push(...felder.filter((k) => k in v)); saetze.push(satz); };
  let q = p;
  const mach = (b: Befehl): void => { befehle.push(b); q = fuehreListeAus(q, [b], { ...ctx, quelle: ctx.quelle ?? 'andreas' }).projekt; };
  const strangQ = (): Strang => (master ? q.gruppen!.find((x) => x.id === lage.g.id)! : q.spuren.find((x) => x.id === lage.strang.id)!);
  const poolFull = (art: 'komp' | 'eq'): boolean => alleInserts(q).filter((x) => x.insert.art === art).length >= MAX_INS[art];

  // 1. creation: the stages the request needs, then the returns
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
  const brauchtDelay = master ? (v.delay !== undefined && v.delay > FADER_MIN) || v.delay_fb !== undefined : (v.delay ?? FADER_MIN) > FADER_MIN;
  let ret = delayReturn(q, lage.g);
  if (brauchtDelay && !ret) {
    if (!vorher.delay_frei) refuse(DELAY_REFUSED, 'delay', 'delay_fb');
    else {
      mach({ befehl: 'return_neu', name: p.live ? `DELAY ${platz}` : 'DELAY', ...(p.live ? { gruppe_id: lage.g.id } : {}),
        effekt: { graph: LOOP_DELAY.graph, werte: { ...LOOP_DELAY.werte } } });
      ret = delayReturn(q, lage.g);
    }
  }
  const brauchtRev = (v.rev ?? FADER_MIN) > FADER_MIN || v.rev_decay !== undefined || v.rev_lowcut !== undefined || v.rev_highcut !== undefined;
  let hall = hallReturn(q, lage.g);
  if (brauchtRev && !hall) {
    if ((q.returns ?? []).length >= MAX_RETURNS) refuse(REV_REFUSED, 'rev', 'rev_decay', 'rev_lowcut', 'rev_highcut');
    else {
      mach({ befehl: 'return_neu', name: p.live ? `REV ${platz}` : 'REV', ...(p.live ? { gruppe_id: lage.g.id } : {}), hall: revHall() });
      hall = hallReturn(q, lage.g)!;
      if (!poolFull('eq')) mach({ befehl: 'insert_setzen', strang_id: hall.id, pos: 0, art: 'eq', werte: lowCutValues(REV_DEFAULT.lowcut) });
      hall = hallReturn(q, lage.g);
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
  const send = (r: Return, db: number): void => {
    if (sendOf(s, r) !== db) befehle.push({ befehl: 'send_setzen', strang_id: s.id, return_id: r.id, db });
  };
  const level = (r: Return, db: number | undefined): void => {
    if (db !== undefined && db !== r.fader_db) befehle.push({ befehl: 'return_aendern', return_id: r.id, fader_db: db });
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
      level(ret, v.delay);
      const ds = delayStufe(ret);
      if (v.delay_fb !== undefined && ds) werte(ds, { k1: v.delay_fb });
    } else if (v.delay !== undefined) send(ret, v.delay);
  }
  if (hall && !master && v.rev !== undefined) send(hall, v.rev);
  if (hall && master) {
    level(hall, v.rev);
    const felder: Record<string, number> = {};
    if (v.rev_decay !== undefined && v.rev_decay !== vorher.rev_decay) felder.decay = hallDecayValue(v.rev_decay);
    if (v.rev_highcut !== undefined && v.rev_highcut !== vorher.rev_highcut) felder.highcut = hallHighValue(v.rev_highcut);
    if (Object.keys(felder).length > 0) befehle.push({ befehl: 'return_aendern', return_id: hall.id, hall: felder });
    const cut = lowCutStage(hall);
    if (v.rev_lowcut !== undefined) {
      if (cut) werte(cut, lowCutValues(v.rev_lowcut));
      else if (poolFull('eq')) refuse('LOW CUT is not available: no EQ stage is left', 'rev_lowcut');
      else befehle.push({ befehl: 'insert_setzen', strang_id: hall.id, pos: 0, art: 'eq', werte: lowCutValues(v.rev_lowcut) });
    }
  }

  // 3. the duck: one command each, it keeps every duck stage of the machine in line (commands_machine.ts maschine_duck)
  if (v.duck !== undefined && v.duck !== vorher.duck) {
    const hat = duckStage(s) !== undefined;
    if (lage.spuren.length < 2) refuse(DUCK_SINGLE, 'duck');
    else if (!hat && v.duck > 0 && ((s.inserts ?? []).length >= MAX_INSERTS_PRO_STRANG || poolFull('komp'))) refuse(DUCK_FULL, 'duck');
    else befehle.push({ befehl: 'maschine_duck', platz, spur_id: s.id, amount: v.duck });
  }
  if (v.duck_from !== undefined && v.duck_from !== vorher.duck_from) {
    befehle.push({ befehl: 'maschine_duck', platz, from: v.duck_from === 0 ? null : lage.spuren[v.duck_from - 1].id });
  }
  if (v.duck_release !== undefined && v.duck_release !== vorher.duck_release) {
    befehle.push({ befehl: 'maschine_duck', platz, release: v.duck_release === 0 ? null : v.duck_release });
  }
  return { befehle, abgelehnt, ...(saetze.length > 0 ? { text: saetze.join('. ') } : {}) };
}

// The strict form: a refused field is an error (the route uses kanalPlan and writes the rest).
export function kanalBefehle(p: Projekt, platz: PlaceNumber, ziel: KanalZiel, a: KanalAenderung, ctx: BefehlsKontext): Befehl[] {
  const r = kanalPlan(p, platz, ziel, a as Record<string, unknown>, ctx);
  if (r.abgelehnt.length > 0) throw new BefehlFehler('routing_grenze', r.text ?? `all ${MAX_RETURNS} returns are used`);
  return r.befehle;
}
