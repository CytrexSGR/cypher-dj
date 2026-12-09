// Groove machine to deck and to studio as pure copies (plan S6.4, D3). TO DECK: the machine of a workbench module is copied onto an empty or `track`
// place of the live container. TO STUDIO: the machine of a live place is copied into a fresh workbench module. Both are copies: the source is never
// changed, and a machine on a live place is never taken away. Pure functions in the pattern of setzeModulNachSeq (module_after_seq.ts): ordinary project
// commands run one after the other on a copy of the target through fuehreListeAus; any refusal throws a BefehlFehler and nothing is returned (all or nothing;
// the caller stores one undo step for TO DECK and none for TO STUDIO).
// Carried: the group fields (raster, swing, perform, laenge_steps), the device of every machine track (deep copy, with its knob values), every non-null cell
// verbatim except its id and its note ids (the target numbers them in its own id space).
// Also carried: the strip of every unit and of the master (kanalStand of the source, written with kanalBefehle on the new machine): fader, pan, mute,
// DIST, PCF, COMP and DELAY. Only fields that differ from the fresh machine are written, so an untouched strip changes nothing. The DELAY return
// round-trips: a live machine owns `DELAY <platz>`, a module holds a plain `DELAY` without an owner; both read and write through the same strip fields.
// Not carried: ordinary workbench tracks of the module (counted in the report), the other tracks, returns and sends of the module's mixer.
// The new machine makes its own strips (machine_channel_anlegen.ts).
import { fuehreListeAus } from './commands.ts';
import { ab, BefehlFehler } from './commands_helpers.ts';
import { maschineAmPlatz } from './commands_machine.ts';
import { masterBeats } from './machine_ausrollen.ts';
import { kanalBefehle, kanalStand, type KanalAenderung, type KanalZiel } from './machine_channel.ts';
import { geraetText } from './seq_text.ts';
import { MASCHINEN_ZELLEN, MAX_GRUPPEN, MAX_RETURNS, type Gruppe, type Herkunft, type MaschinenZelle, type Projekt, type Spur } from './model.ts';

export { BefehlFehler };
export type BefehlsKontext = NonNullable<Parameters<typeof fuehreListeAus>[1]>;
export interface MaschineInsLiveBericht { gruppe_id: string; zellen: number; uebrige_spuren: number }

type Platz = 1 | 2 | 3 | 4;
const platzOk = (x: unknown): Platz => {
  if (x !== 1 && x !== 2 && x !== 3 && x !== 4) return ab('argument_ungueltig', 'platz: integer 1..4 expected');
  return x;
};
// the tracks of a machine in machine order (the order of p.spuren, as the names M<platz>.<k> follow it)
const mitglieder = (p: Projekt, g: Gruppe): Spur[] => p.spuren.filter((s) => s.ausgang?.id === g.id);

// A cell as the target gets it: no cell id, no note ids
function ohneIds(z: MaschinenZelle): Record<string, unknown> {
  const { id: _id, ...rest } = structuredClone(z) as unknown as Record<string, unknown>;
  if (Array.isArray(rest.noten)) rest.noten = (rest.noten as Record<string, unknown>[]).map(({ id: _n, ...n }) => n);
  return rest;
}

// the commands that copy group fields, devices and cells of `quelle` onto the (new, empty) machine `ziel` of the draft `p`
function kopierBefehle(quelle: { g: Gruppe; spuren: Spur[] }, ziel: { platz: Platz; spuren: Spur[] }): { befehle: Record<string, unknown>[]; zellen: number } {
  const m = quelle.g.maschine!;
  const befehle: Record<string, unknown>[] = [{ befehl: 'maschine_aendern', platz: ziel.platz, raster: m.raster,
    ...(m.swing !== undefined ? { swing: m.swing } : {}), ...(m.perform !== undefined ? { perform: m.perform } : {}),
    ...(m.laenge_steps !== undefined ? { laenge_steps: m.laenge_steps } : {}) }];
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

// the strip fields of `von` that differ from the same strip on the fresh machine `p` (delay_frei is a read-only hint)
function streifenUnterschied(von: Projekt, vonPlatz: Platz, p: Projekt, platz: Platz, ziel: KanalZiel): KanalAenderung {
  const q = kanalStand(von, vonPlatz, ziel), t = kanalStand(p, platz, ziel);
  const { delay_frei: _q, ...qf } = q;
  const { delay_frei: _t, ...tf } = t;
  const aend: Record<string, unknown> = {};
  for (const k of Object.keys(qf) as (keyof typeof qf)[]) if (JSON.stringify(qf[k]) !== JSON.stringify(tf[k])) aend[k] = qf[k];
  return aend as KanalAenderung;
}

// The machine of `von` (a module: place 1; the live container: the place) copied onto the new machine at `platz` of `p0`. Returns the new project and the
// number of cells copied.
function kopiere(p0: Projekt, von: Projekt, vonPlatz: Platz, platz: Platz, o: { kontext?: BefehlsKontext; quelle?: Herkunft },
  vorher: Record<string, unknown>[] = []): { projekt: Projekt; gruppe_id: string; zellen: number } {
  const g = maschineAmPlatz(von, vonPlatz);
  const kontext: BefehlsKontext = { ...(o.kontext ?? {}), quelle: o.quelle ?? 'andreas' };
  const spurenQ = mitglieder(von, g);
  if (spurenQ.length === 0 || spurenQ.length > MASCHINEN_ZELLEN) ab('maschine_fehlt', `the machine at place ${vonPlatz} has no tracks`);
  const voll = (was: string): BefehlFehler => new BefehlFehler('routing_grenze', was);
  let p: Projekt;
  // a free box is made with the devices of its source tracks (graph names carried); rb338, takt16 and lowline have their fixed layout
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
  // one list for the rest: the row checks of the cells run once at its end, against the final state
  const { befehle, zellen } = kopierBefehle({ g, spuren: spurenQ }, { platz, spuren: spurenZ });
  p = fuehreListeAus(p, befehle, kontext).projekt;
  // the strips: every unit of the source (a one-unit box has one) and the master, one command list each against the state so far
  const ziele: KanalZiel[] = [...spurenQ.slice(0, spurenZ.length).map((_, k) => k + 1), 'master'];
  for (const ziel of ziele) {
    const aend = streifenUnterschied(von, vonPlatz, p, platz, ziel);
    if (Object.keys(aend).length === 0) continue;
    try { p = fuehreListeAus(p, kanalBefehle(p, platz, ziel, aend, kontext), kontext).projekt; } catch (x) {
      if (x instanceof BefehlFehler && x.grund === 'routing_grenze') {
        const wer = ziel === 'master' ? 'the master strip' : `unit ${ziel}`;
        throw voll(`Machine ${platz}, ${wer}: the box carries a DELAY that needs a return, but all ${MAX_RETURNS} returns of the target are in use `
          + `(${MAX_RETURNS - (p.returns ?? []).length} free). Free a return first.`);
      }
      throw x;
    }
  }
  return { projekt: p, gruppe_id: gz.id, zellen };
}

/** TO DECK (D3): the machine of the workbench module `modul` copied onto place `platz` of the live container `live`. Refuses `maschine_fehlt` (the
 *  module holds no machine), `platz_belegt`, `zu_viele_bk`, `kein_liveprojekt`. The module is not changed. */
export function maschineInsLive(live: Projekt, modul: Projekt, platz: number, o: { kontext?: BefehlsKontext; quelle?: Herkunft } = {}):
  { projekt: Projekt; bericht: MaschineInsLiveBericht } {
  const pl = platzOk(platz);
  const g = maschineAmPlatz(modul, 1);                 // maschine_fehlt for a module without a machine
  const r = kopiere(live, modul, 1, pl, o);
  const uebrige = modul.spuren.length - mitglieder(modul, g).length;
  return { projekt: r.projekt, bericht: { gruppe_id: r.gruppe_id, zellen: r.zellen, uebrige_spuren: uebrige } };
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
  return kopiere(leer, live, pl, 1, o, vorher).projekt;
}
