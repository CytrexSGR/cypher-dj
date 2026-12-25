// Groove machine to deck and to studio as pure copies (plan S6.4, D3). TO DECK: the machine of a workbench module is copied onto an empty or `track`
// place of the live container. TO STUDIO: the machine of a live place is copied into a fresh workbench module. Both are copies: the source is never
// changed, and a machine on a live place is never taken away. Pure functions in the pattern of setzeModulNachSeq (module_after_seq.ts): ordinary project
// commands run one after the other on a copy of the target through fuehreListeAus; any refusal throws a BefehlFehler and nothing is returned (all or nothing;
// the caller stores one undo step for TO DECK and none for TO STUDIO).
// Carried: an own name of the machine (machine_name.ts), the group fields (raster, swing, perform, laenge_steps), the device of every machine track
// (deep copy, with its knob values), every non-null cell verbatim except its id and its note ids (the target numbers them in its own id space). Also
// carried: the strip of every unit and of the master (kanalStand of the source, written with kanalBefehle on the new machine): fader, pan, mute, DIST,
// PCF, COMP and DELAY. Only fields that differ from the fresh machine are written, so an untouched strip changes nothing. The DELAY return round-trips:
// a live machine owns `DELAY <platz>`, a module holds a plain `DELAY` without an owner; both read and write through the same strip fields. Every level,
// send and feedback is carried. Only a DELAY that is not used (no unit sends into it, or its level is off) and finds no free return in the target is
// left out silently, so a box with an idle DELAY loads onto a target whose returns are all in use. A used DELAY that finds no free return is refused
// alone (`abgelehnt` of the answer); the rest is written.
// Not carried: ordinary workbench tracks of the module (counted in the report), the other tracks, returns and sends of the module's mixer.
// The new machine makes its own strips (machine_channel_anlegen.ts).
import { fuehreListeAus } from './commands.ts';
import { ab, BefehlFehler } from './commands_helpers.ts';
import { maschineAmPlatz } from './commands_machine.ts';
import { masterBeats } from './machine_ausrollen.ts';
import { KANAL_NUR_LESEN, kanalPlan, kanalStand, type KanalAenderung, type KanalZiel } from './machine_channel.ts';
import { delayReturn } from './machine_channel_anlegen.ts';
import { ownMachineName } from './machine_name.ts';
import type { PlaceNumber } from './model_types.ts';
import { geraetText } from './seq_text.ts';
import { isPlace, pultPlaces } from '../../contract/pult.ts';
import { FADER_MIN, MASCHINEN_ZELLEN, MAX_GRUPPEN, MAX_RETURNS, TAKT_GRAPH } from './model.ts';
import type { Gruppe, Herkunft, MaschinenZelle, Projekt, Spur } from './model.ts';

export { BefehlFehler };
export type BefehlsKontext = NonNullable<Parameters<typeof fuehreListeAus>[2]>;
/** `abgelehnt` (only when not empty): what the target could not take because a pool is full ("master delay", "unit 2 rev", "unit 1 duck").
 *  `missing_sounds` (only when not empty): drum tracks whose sample is not on this computer, they play the placeholder ("track 1: big-kick"). */
export interface MaschineInsLiveBericht { gruppe_id: string; zellen: number; uebrige_spuren: number; abgelehnt?: string[]; missing_sounds?: string[] }

type Platz = PlaceNumber;
const platzOk = (x: unknown): Platz => {
  if (typeof x !== 'number' || !isPlace(x)) return ab('argument_ungueltig', `platz: integer 1..${pultPlaces} expected`);
  return x as Platz;
};
// the tracks of a machine in machine order (the order of p.spuren, as the names <letter>.<k> follow it)
const mitglieder = (p: Projekt, g: Gruppe): Spur[] => p.spuren.filter((s) => s.ausgang?.id === g.id);

// A cell as the target gets it: no cell id, no note ids
export function ohneIds(z: MaschinenZelle): Record<string, unknown> {
  const { id: _id, ...rest } = structuredClone(z) as unknown as Record<string, unknown>;
  if (Array.isArray(rest.noten)) rest.noten = (rest.noten as Record<string, unknown>[]).map(({ id: _n, ...n }) => n);
  return rest;
}

// the commands that copy group fields, devices and cells of `quelle` onto the (new, empty) machine `ziel` of the draft `p`
function kopierBefehle(quelle: { g: Gruppe; spuren: Spur[] }, ziel: { platz: Platz; spuren: Spur[] }): { befehle: Record<string, unknown>[]; zellen: number } {
  const m = quelle.g.maschine!;
  const befehle: Record<string, unknown>[] = [{ befehl: 'maschine_aendern', platz: ziel.platz, raster: m.raster,
    ...(m.swing !== undefined ? { swing: m.swing } : {}), ...(m.perform !== undefined ? { perform: m.perform } : {}),
    ...(m.laenge_steps !== undefined ? { laenge_steps: m.laenge_steps } : {}), ...(m.life !== undefined ? { life: m.life } : {}),
    ...(m.groove !== undefined ? { groove: structuredClone(m.groove) } : {}) }];
  let zellen = 0;
  quelle.spuren.forEach((s, k) => {
    const t = ziel.spuren[k];
    if (s.geraet) befehle.push({ befehl: 'spur_aendern', spur_id: t.id, geraet: structuredClone(s.geraet) });
    (s.mzellen ?? []).forEach((z, i) => {
      if (!z) return;
      befehle.push({ befehl: 'maschine_zelle_setzen', spur_id: t.id, slot: i + 1, zelle: ohneIds(z) });
      zellen++;
    });
  });
  return { befehle, zellen };
}

// the strip fields of `von` that differ from the same strip on the fresh machine `p` (without the read-only hints)
function streifenUnterschied(von: Projekt, vonPlatz: Platz, p: Projekt, platz: Platz, ziel: KanalZiel): KanalAenderung {
  const q = kanalStand(von, vonPlatz, ziel) as unknown as Record<string, unknown>;
  const t = kanalStand(p, platz, ziel) as unknown as Record<string, unknown>;
  const nurLesen: readonly string[] = KANAL_NUR_LESEN;
  const aend: Record<string, unknown> = {};
  for (const k of Object.keys(q)) if (!nurLesen.includes(k) && JSON.stringify(q[k]) !== JSON.stringify(t[k])) aend[k] = q[k];
  return aend as KanalAenderung;
}

// is the hall of the machine at `vonPlatz` audible: it is there, some unit sends into it and its level is up
function revBenutzt(von: Projekt, vonPlatz: Platz, einheiten: number): boolean {
  if (kanalStand(von, vonPlatz, 'master').rev <= FADER_MIN) return false;
  for (let k = 1; k <= einheiten; k++) if (kanalStand(von, vonPlatz, k).rev > FADER_MIN) return true;
  return false;
}

// is the DELAY of the machine at `vonPlatz` audible: some unit sends into it and the return level is up
function delayBenutzt(von: Projekt, vonPlatz: Platz, einheiten: number): boolean {
  if (kanalStand(von, vonPlatz, 'master').delay <= FADER_MIN) return false;
  for (let k = 1; k <= einheiten; k++) if (kanalStand(von, vonPlatz, k).delay > FADER_MIN) return true;
  return false;
}

// The graph of a drum sound (`tk-...`) lives in the graph folder of this computer, not in the box. A box from elsewhere, or one whose sound is gone,
// still loads: that track gets the placeholder voice. Without the lookups in `k` nothing is checked.
function ohneFehlendeKlaenge(spuren: Spur[], k: BefehlsKontext): { spuren: Spur[]; fehlt: string[] } {
  const fehlt: string[] = [];
  const neu = spuren.map((s, i) => {
    const graph = (s.geraet as { graph?: string } | undefined)?.graph;
    if (!graph?.startsWith('tk-') || (k.graphArt?.(graph) !== null && !k.graphDatei?.(graph).length)) return s;
    fehlt.push(`track ${i + 1}: ${graph.slice(3).replace(/-[0-9a-f]{4,8}$/, '')}`);
    return { ...s, geraet: { ...s.geraet, graph: TAKT_GRAPH } as Spur['geraet'] };
  });
  return { spuren: neu, fehlt };
}

// The machine of `von` (a module: place 1; the live container: the place) copied onto the new machine at `platz` of `p0`. Returns the new project, the
// number of cells copied, the DELAY fields the target refused and the drum sounds that are not there. `alles` (SAVE BOX) carries every strip value,
// used or not. `name`: what the machine is called when it has no own name (the module it comes from).
function kopiere(p0: Projekt, von: Projekt, vonPlatz: Platz, platz: Platz, o: { kontext?: BefehlsKontext; quelle?: Herkunft; alles?: boolean; name?: string },
  vorher: Record<string, unknown>[] = []): { projekt: Projekt; gruppe_id: string; zellen: number; abgelehnt: string[]; fehlt: string[] } {
  const g = maschineAmPlatz(von, vonPlatz);
  const kontext: BefehlsKontext = { ...(o.kontext ?? {}), quelle: o.quelle ?? 'andreas' };
  const { spuren: spurenQ, fehlt } = ohneFehlendeKlaenge(mitglieder(von, g), kontext);
  if ((spurenQ.length === 0 && g.maschine!.typ !== 'frei') || spurenQ.length > MASCHINEN_ZELLEN)   // only a free box may be empty
    ab('maschine_fehlt', `the machine at place ${vonPlatz} has no tracks`);
  const voll = (was: string): BefehlFehler => new BefehlFehler('routing_grenze', was);
  let p: Projekt;
  // a free box is made with the devices of its source tracks (graph names carried); rb338, takt16, lowline and rawline have their fixed layout
  const typ = g.maschine!.typ;
  const neu = { befehl: 'maschine_neu', platz, typ, ...(typ === 'frei' ? { spuren: spurenQ.map((s) => geraetText(s.geraet)) } : {}) };
  try { p = fuehreListeAus(p0, [...vorher, neu], kontext).projekt; } catch (x) {
    if (x instanceof BefehlFehler && x.grund === 'routing_grenze') {
      const frei = MAX_GRUPPEN - (p0.gruppen ?? []).length;
      throw voll(`Machine ${platz} needs one group, but all ${MAX_GRUPPEN} groups of the target are in use (${frei} free). Free a group first.`);
    }
    throw x;
  }
  const gz = maschineAmPlatz(p, platz);
  const spurenZ = mitglieder(p, gz);
  // an unused DELAY that the target cannot make a return for (all its returns are in use) is left out without a word; every other value is carried
  const ohneDelay = !o.alles && !delayReturn(p, gz) && (p.returns ?? []).length >= MAX_RETURNS && !delayBenutzt(von, vonPlatz, spurenQ.length);
  const ohneRev = !o.alles && (p.returns ?? []).length >= MAX_RETURNS && !revBenutzt(von, vonPlatz, spurenQ.length);   // the same for an idle hall
  // one list for the rest: the row checks of the cells run once at its end, against the final state
  const { befehle, zellen } = kopierBefehle({ g, spuren: spurenQ }, { platz, spuren: spurenZ });
  const name = ownMachineName(g.name, typ) ?? ownMachineName(o.name, typ);
  if (name !== null) befehle.push({ befehl: 'gruppenspur_aendern', gruppe_id: gz.id, name });
  p = fuehreListeAus(p, befehle, kontext).projekt;
  // the strips: every unit of the source (a one-unit box has one) and the master, one command list each against the state so far
  const ziele: KanalZiel[] = [...spurenQ.slice(0, spurenZ.length).map((_, k) => k + 1), 'master'];
  const abgelehnt: string[] = [];
  for (const ziel of ziele) {
    const aend = streifenUnterschied(von, vonPlatz, p, platz, ziel) as Record<string, unknown>;
    if (ohneDelay) { delete aend.delay; delete aend.delay_fb; }
    if (ohneRev) { delete aend.rev; delete aend.rev_decay; delete aend.rev_lowcut; delete aend.rev_highcut; }
    if (Object.keys(aend).length === 0) continue;
    // a field that finds no free return or stage is refused alone; every other field of the strip is written
    const plan = kanalPlan(p, platz, ziel, aend, kontext);
    if (plan.befehle.length > 0) p = fuehreListeAus(p, plan.befehle, kontext).projekt;
    for (const was of new Set(plan.abgelehnt.map((f) => f.split('_')[0]))) abgelehnt.push(`${ziel === 'master' ? 'master' : `unit ${ziel}`} ${was}`);
  }
  return { projekt: p, gruppe_id: gz.id, zellen, abgelehnt, fehlt };
}

/** TO DECK (D3): the machine of the workbench module `modul` copied onto place `platz` of the live container `live`. Refuses `maschine_fehlt` (the
 *  module holds no machine), `platz_belegt`, `zu_viele_bk`, `kein_liveprojekt`. The module is not changed. */
export function maschineInsLive(live: Projekt, modul: Projekt, platz: number,
  o: { kontext?: BefehlsKontext; quelle?: Herkunft; vorher?: Record<string, unknown>[] } = {}):
  { projekt: Projekt; bericht: MaschineInsLiveBericht } {
  const pl = platzOk(platz);
  if (live.plaetze && pl > live.plaetze.length) ab('argument_ungueltig', `platz: this project has the places 1..${live.plaetze.length}`);
  const g = maschineAmPlatz(modul, 1);                 // maschine_fehlt for a module without a machine
  // `vorher`: commands in the same list before the new machine (the swap empties the place first)
  const r = kopiere(live, modul, 1, pl, { ...o, name: modul.name }, o.vorher);
  const uebrige = modul.spuren.length - mitglieder(modul, g).length;
  const abgelehnt = r.abgelehnt.length > 0 ? { abgelehnt: r.abgelehnt } : {};
  const fehlt = r.fehlt.length > 0 ? { missing_sounds: r.fehlt } : {};
  return { projekt: r.projekt, bericht: { gruppe_id: r.gruppe_id, zellen: r.zellen, uebrige_spuren: uebrige, ...abgelehnt, ...fehlt } };
}

/** TO STUDIO (D3): a copy of the machine on place `platz` of `live` inside the fresh module `leer`: the live tempo, the loop over the master length of
 *  slot 1 rounded up to a bar (at least one bar), the machine at place 1 with the same copies. Throws `maschine_fehlt` when the place holds no machine.
 *  The live container is not changed. */
export function maschineAlsModul(leer: Projekt, live: Projekt, platz: number, o: { kontext?: BefehlsKontext; quelle?: Herkunft } = {}): Projekt {
  const pl = platzOk(platz);
  const g = maschineAmPlatz(live, pl);
  const slot1 = mitglieder(live, g).map((s) => s.mzellen?.[0] ?? null);
  const takte = Math.max(1, Math.ceil(masterBeats(g.maschine!, slot1) / 4 - 1e-9));
  const vorher = [{ befehl: 'tempo_setzen', bpm: live.tempo_bpm }, { befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: takte * 4 }];
  return kopiere(leer, live, pl, 1, { ...o, alles: true }, vorher).projekt;
}
