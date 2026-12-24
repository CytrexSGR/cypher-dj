// Groove machine commands (plan S2): create a machine on a DJ place, clear it, change its group fields, and replace one cell. A machine is a top group
// `MACHINE <platz>` of the live container (marker `maschine`) with the fixed track layout of its type (model rules in model_check_project.ts).
// Playback is not touched here (the translator reads the cells). The model check runs at the end of every command list; the cell handler runs the
// cell check itself first, so a malformed cell is refused `argument_ungueltig` with the model's text instead of `projekt_ungueltig`.
import {
  LOOP_RASTER_BEATS, MASCHINEN_TYPEN, MASCHINEN_ZELLEN, MAX_BK_SPUREN, RB_EINHEITEN, TAKT_GRAPH, TAKT_KICK_PARAMETER, istObjekt, istTaktGraph, neueId,
  neueNotenId, type Geraet, type Gruppe, type MaschinenRaster, type MaschinenTyp, type MaschinenZelle, type Projekt, type Spur,
} from './model.ts';
import { Fehl, pruefeMaschinenZelle } from './model_check_parts.ts';
import { ab, BefehlFehler, erlaube, idArg, PRO_BEFEHL, spurVon, zahl, type Args, type Handler, type Kontext } from './commands_helpers.ts';
import { pruefeMaschinenZeile } from './machine_ausrollen.ts';
import { artenVon, graphenVon } from './machine_kind.ts';
import { kanalAnlegen } from './machine_channel_anlegen.ts';
import { geraetVonText } from './seq_text.ts';
import { AKZENT_VEL, bassProfilOderLowline, gleicheBassBahnenAb, setzeAkzentBahn } from './machine_bass_punkte.ts';
import { mutierteZelle, zufallsZelle, ZUFALL_D20, ZUFALL_MODI, type ZufallsKontext, type ZufallsModus } from './machine_random.ts';
import { midiNotenZuZelle, MIDI_NOTEN_MAX } from './machine_midi_zelle.ts';
import { LOWLINE_GRAPH, MASCHINE_SPUREN_MAX, RAWLINE_GRAPH, type PlaceNumber } from './model_types.ts';
import { isPlace, pultPlaces, pultPlaceIds } from '../../contract/pult.ts';
import { behaltenGrund } from './verwaist.ts';
import { istMaschinenSpurName, maschinenSpurName } from './model_check_machine.ts';

// What holds the Cypher Modular tracks of the pool: one entry per machine, one per track outside a machine (at most 8 named, then "...").
function bkBelegung(p: Projekt): string {
  const zaehl = new Map<string, number>();
  for (const s of p.spuren) {
    if (!(s.geraet?.art === 'intern' && s.geraet.name === 'bk')) continue;
    const g = s.ausgang?.id ? (p.gruppen ?? []).find((x) => x.id === s.ausgang!.id) : undefined;
    const wo = g?.maschine ? `machine ${g.name}` : `track ${s.name}`;
    zaehl.set(wo, (zaehl.get(wo) ?? 0) + 1);
  }
  const eintraege = [...zaehl].map(([wo, n]) => `${wo}: ${n}`);
  return eintraege.length > 8 ? `${eintraege.slice(0, 8).join(', ')}, ...` : eintraege.join(', ');
}

export const MASCHINE_LABEL = {
  maschine_neu: 'New machine', maschine_einheit_neu: 'Add unit', maschine_leeren: 'Clear machine', maschine_aendern: 'Change machine',
  maschine_zelle_setzen: 'Set machine cell', maschine_noten_setzen: 'Edit pattern notes', maschine_zufall: 'Random pattern', maschine_mutiere: 'Mutate pattern',
  maschine_midi_herein: 'Pattern from MIDI', maschine_klang: 'Sound on a drum track',
} as const;

const RASTER = [...Object.keys(LOOP_RASTER_BEATS), 'ende'] as MaschinenRaster[];
const ZELLE_FELDER = ['id', 'name', 'farbe', 'art', 'laenge_beats', 'tempo_faktor', 'swing', 'noten', 'huellkurven', 'zeilen', 'regler', 'richtung', 'schritt'];

function platzArg(a: Args): PlaceNumber {
  const x = a.platz;
  if (typeof x !== 'number' || !isPlace(x)) return ab('argument_ungueltig', `platz: integer 1..${pultPlaces} expected`);
  return x as PlaceNumber;
}
// The machine group addressed by a place number: on the live container the machine on that place; in a workbench module (D2) place 1 names the
// module's one machine and 2..4 hold none; any other project is not a machine project.
export function maschineAmPlatz(p: Projekt, platz: PlaceNumber): Gruppe {
  if (p.werkbank && !p.live) {
    const g = platz === 1 ? (p.gruppen ?? []).find((x) => x.maschine) : undefined;
    return g ?? ab('maschine_fehlt', `place ${platz} holds no machine`);
  }
  if (!p.live || !p.plaetze) return ab('kein_liveprojekt', 'a machine sits in the live container or in a workbench module');
  const e = p.plaetze[platz - 1];
  const g = e && e.typ === 'maschine' ? (p.gruppen ?? []).find((x) => x.id === e.gruppe) : undefined;
  return g?.maschine ? g : ab('maschine_fehlt', `place ${platz} holds no machine`);
}
// the tracks of a machine in machine order: the order of p.spuren, which the track names <letter>.<k> follow (the model checks it on a placed machine)
const mitglieder = (p: Projekt, g: Gruppe): Spur[] => p.spuren.filter((s) => s.ausgang?.id === g.id);
// The latched knob indices (0..63) of a machine track's graph. The server injects `ctx.rastend`; without it (tests, or a graph the lookup does not
// know) every bk knob counts as latched here, so a write is not refused for want of information: the translator, which knows the graph, decides.
const ALLE_KNOEPFE = new Set(Array.from({ length: 64 }, (_, i) => i));
function rastendeKnoepfe(s: Spur | undefined, ctx: Kontext | undefined): Set<number> {
  const ge = s?.geraet as { art?: string; name?: string; graph?: string } | undefined;
  if (!ge || ge.name !== 'bk' || !ge.graph) return new Set();
  return ctx?.rastend?.(ge.graph) ?? ALLE_KNOEPFE;
}

// Track names `<letter>.<n>` follow the place the machine sits on (a parked machine put back on another place is renamed).
export function benenneMaschine(p: Projekt, g: Gruppe, platz: number): void {
  mitglieder(p, g).forEach((s, k) => { if (!istMaschinenSpurName(s.name, platz, k + 1)) s.name = maschinenSpurName(platz, k + 1); });
}

// The devices of a free box from its track list (`rb338` or `bk:<graph>` per track, the token form of seq_text.ts): an rb338 entry is today's unit,
// a bk entry the intern bk with that graph. Refused argument_ungueltig: not a list of 1..MASCHINE_SPUREN_MAX tokens, a kit or any other token.
const FREI_KIT = 'a free box takes RB-338 and Cypher Modular tracks (a kit track cannot play machine cells yet)';
function freieGeraete(x: unknown): Geraet[] {
  if (!Array.isArray(x) || x.length < 1 || x.length > MASCHINE_SPUREN_MAX)
    return ab('argument_ungueltig', `spuren: a list of 1..${MASCHINE_SPUREN_MAX} tracks ('rb338' or 'bk:<graph>') expected`);
  return x.map((t, i) => {
    if (typeof t !== 'string') return ab('argument_ungueltig', `spuren[${i}]: 'rb338' or 'bk:<graph>' expected`);
    let g: Geraet;
    try { g = geraetVonText(t); } catch { return ab('argument_ungueltig', `spuren[${i}]: 'rb338' or 'bk:<graph>' expected, not ${t}`); }
    const d = g as { name?: string; graph?: string };
    if (d.name === 'kit') return ab('argument_ungueltig', `spuren[${i}]: ${FREI_KIT}`);
    return (d.name === 'bk' ? { art: 'intern', name: 'bk', graph: d.graph } : { art: 'intern' }) as Geraet;
  });
}

// The group `MACHINE <platz>` with its tracks, empty cells and strips (machine_channel_anlegen.ts); no place is written here (the caller places it).
// `geraete` gives the tracks of a free box (one track per device); rb338, takt16, lowline and rawline (one track) have their fixed layout.
// `klaenge`: the sixteen sample graphs of a new takt16 (a kit); without them every track plays the placeholder voice, track 1 set up as a kick.
export function legeMaschineAn(p: Projekt, platz: PlaceNumber, typ: MaschinenTyp, ctx: Kontext, geraete?: Geraet[], klaenge?: string[]): Gruppe {
  const graphName = typ === 'lowline' ? LOWLINE_GRAPH : typ === 'rawline' ? RAWLINE_GRAPH : TAKT_GRAPH;
  const fest: Geraet = (typ === 'rb338' ? { art: 'intern' } : { art: 'intern', name: 'bk', graph: graphName }) as Geraet;
  const anzahl = typ === 'rb338' ? RB_EINHEITEN : typ === 'lowline' || typ === 'rawline' ? 1 : MASCHINEN_ZELLEN;
  const liste = typ === 'frei' ? geraete ?? [] : Array.from({ length: anzahl }, () => fest);
  const ids: string[] = [];
  for (let i = 1; i <= liste.length; i++) {
    const geraet = structuredClone(liste[i - 1]);
    if (klaenge) (geraet as { graph?: string }).graph = klaenge[i - 1];
    else if (typ === 'takt16' && i === 1) (geraet as { parameter?: Record<string, number> }).parameter = { ...TAKT_KICK_PARAMETER };   // track 1 is the kick
    PRO_BEFEHL.spur_neu(p, { befehl: 'spur_neu', art: 'instrument', name: maschinenSpurName(platz, i), geraet }, ctx);
    ids.push(p.spuren[p.spuren.length - 1].id);
  }
  PRO_BEFEHL.gruppenspur_neu(p, { befehl: 'gruppenspur_neu', name: `MACHINE ${pultPlaceIds[platz - 1]}`, mitglieder: ids }, ctx);
  const g = p.gruppen![p.gruppen!.length - 1];
  g.maschine = { typ, raster: 'takt' };
  for (const id of ids) spurVon(p, id).mzellen = Array.from({ length: MASCHINEN_ZELLEN }, () => null);
  // the strips (DIST, PCF, COMP on every unit and on the group, and the DELAY return) are part of the machine: no later strip write is structural
  kanalAnlegen(p, g, (b) => PRO_BEFEHL[b.befehl as string](p, b, ctx), platz);
  return g;
}

// Removes a machine group with its tracks (the cells go with them) and the returns it owns; the place that held it becomes a track place.
export function entferneMaschinenBaum(p: Projekt, g: Gruppe, ctx: Kontext): void {
  for (const s of mitglieder(p, g)) PRO_BEFEHL.spur_loeschen(p, { befehl: 'spur_loeschen', spur_id: s.id }, ctx);
  PRO_BEFEHL.gruppenspur_loeschen(p, { befehl: 'gruppenspur_loeschen', gruppe_id: g.id }, ctx);
}

// The machine on `platz` leaves the place (a swap or a removal): its group and tracks go in the same command, so one undo step brings them back and nothing
// is left over in the pools. Returns null when it went, else the reason it stays (a scene, a clip or a send from outside uses it): then the caller
// parks it as before. A place that holds no machine returns null as well.
export function ersetzeMaschine(p: Projekt, platz: PlaceNumber, ctx: Kontext): string | null {
  const e = p.plaetze?.[platz - 1];
  const g = e && e.typ === 'maschine' ? (p.gruppen ?? []).find((x) => x.id === e.gruppe) : undefined;
  if (!g) return null;
  const grund = behaltenGrund(p, g);
  if (grund !== null) return grund;
  entferneMaschinenBaum(p, g, ctx);
  p.plaetze![platz - 1] = { typ: 'leer' };
  return null;
}

function slotArg(x: unknown): number {
  if (typeof x !== 'number' || !Number.isInteger(x) || x < 1 || x > MASCHINEN_ZELLEN) ab('argument_ungueltig', `slot: integer 1..${MASCHINEN_ZELLEN} expected`);
  return x as number;
}

// Spec 3.5: on a bass track a note diff keeps the six step lanes (k25..k30) in line with the notes: a neutral `sprung` point per added note, so it does
// not inherit accent or slide of the note before, and a removed note takes its points with it. A whole cell (maschine_zelle_setzen) is taken as written.
function bassBahnen(p: Projekt, g: Gruppe, s: Spur, z: Record<string, unknown>, neu: number[], weg: number[], akzente: number[] = []): void {
  const spuren = mitglieder(p, g);
  const i = spuren.indexOf(s);
  if (artenVon(g.maschine!, spuren)[i] !== 'bass') return;
  const profil = bassProfilOderLowline(graphenVon(spuren)[i], g.maschine!.typ);
  gleicheBassBahnenAb(z, neu, weg, profil.bahnen);
  // profile `akzentBahnAusVel` (lowline): the voice accents from the lane only, so a note written with velocity 127 (a REC take) also sets the lane `acc`
  if (profil.akzentBahnAusVel) setzeAkzentBahn(z, akzente, profil.bahnen);
}

// The model's cell check, with its text as an `argument_ungueltig` refusal (the model throws plain text without a reason code)
function pruefeZelle(z: unknown, s: Spur): void {
  try { pruefeMaschinenZelle(z, 'zelle', s); } catch (e) {
    if (!(e instanceof Fehl)) throw e;
    ab(e.grund ?? 'argument_ungueltig', e.message.replace('argument_ungueltig: ', ''));
  }
}

// The row of one slot across the machine's tracks must be unrollable (plan S3): refusal with the unroller's reason
function pruefeZeile(p: Projekt, g: Gruppe, slot: number, ctx: Kontext | undefined): void {
  const spuren = mitglieder(p, g);
  const f = pruefeMaschinenZeile(g.maschine!, spuren.map((t) => t.mzellen?.[slot - 1] ?? null),
    { rastend: (i) => rastendeKnoepfe(spuren[i], ctx), slot, spurNamen: spuren.map((t) => t.name), maschineId: g.id,
      arten: artenVon(g.maschine!, spuren), graphen: graphenVon(spuren) });
  if (f) ab(f.grund, f.text);
}

/** The deferred row checks of a command list, against the final draft state; the list runner calls this once after the last command. A refusal carries the
 *  index of the last command that wrote a cell of that row. */
export function pruefeMaschinenZeilen(p: Projekt, ctx: Kontext): void {
  for (const { gruppe, slot, index } of ctx.maschinenZeilen?.values() ?? []) {
    const g = (p.gruppen ?? []).find((x) => x.id === gruppe && x.maschine);
    if (!g) continue;                                     // the machine is gone at the end of the list: nothing to check
    try { pruefeZeile(p, g, slot, ctx); } catch (e) {
      if (e instanceof BefehlFehler) e.index = index;
      throw e;
    }
  }
}

// The cell a random or mutate command works on (task 17): the cell of a bass track and what its profile and the studio key give the generator. An empty
// slot is a new cell for `maschine_zufall` (16 steps of a quarter beat, like the step writer's) and `muster_leer` for `maschine_mutiere`.
function zufallsZiel(p: Projekt, a: Args, leerOk: boolean): { s: Spur; g: Gruppe; slot: number; zelle: MaschinenZelle; k: ZufallsKontext } {
  const s = spurVon(p, idArg(a, 'spur_id'));
  const g = s.ausgang && s.mzellen ? (p.gruppen ?? []).find((x) => x.id === s.ausgang!.id && x.maschine) : undefined;
  if (!g || !s.mzellen) return ab('maschine_fehlt', `${s.id} is not a track of a machine`);
  const spuren = mitglieder(p, g), i = spuren.indexOf(s);
  if (artenVon(g.maschine!, spuren)[i] !== 'bass') ab('argument_ungueltig', 'random and mutate work on a bass track (lowline or rawline), not on this one');
  const slot = slotArg(a.slot);
  const alt = s.mzellen[slot - 1];
  if (!alt && !leerOk) return ab('muster_leer', 'that pattern slot is empty; write a pattern there first');
  const zelle = alt ?? { id: neueId(p, 'zelle'), name: `P${slot}`, farbe: slot - 1, art: 'midi', laenge_beats: 4, noten: [] } as MaschinenZelle;
  const belegt = new Set(zelle.noten.map((n) => n.id));
  const neueId_ = (): string => { let id = neueNotenId(p); while (belegt.has(id)) id = neueNotenId(p); belegt.add(id); return id; };
  return { s, g, slot, zelle, k: { profil: bassProfilOderLowline(graphenVon(spuren)[i], g.maschine!.typ), tonart: p.tonart, neueId: neueId_ } };
}
function seedArg(a: Args): number {
  const x = a.seed;
  if (typeof x !== 'number' || !Number.isInteger(x) || x < 0 || x > 0xffffffff) return ab('argument_ungueltig', 'seed: integer 0..4294967295 expected');
  return x;
}
// the tail of a cell write: model check, store, row check (as maschine_noten_setzen)
function schreibeZelle(p: Projekt, g: Gruppe, s: Spur, slot: number, neu: MaschinenZelle, ctx: Kontext | undefined): void {
  pruefeZelle(neu, s);
  s.mzellen![slot - 1] = neu;
  if (ctx?.maschinenZeilen) ctx.maschinenZeilen.set(`${g.id}/${slot}`, { gruppe: g.id, slot, index: ctx.befehlIndex ?? 0 });
  else pruefeZeile(p, g, slot, ctx);
}

export const MASCHINE = {
  maschine_neu(p, a, ctx) {
    erlaube(a, 'platz', 'typ', 'spuren', 'klaenge');
    const imModul = !!p.werkbank && !p.live;
    if (!imModul && (!p.live || !p.plaetze)) ab('kein_liveprojekt', 'a machine sits in the live container or in a workbench module');
    const platz = platzArg(a);
    if (!(MASCHINEN_TYPEN as readonly unknown[]).includes(a.typ)) ab('argument_ungueltig', "typ: 'rb338', 'takt16', 'lowline', 'rawline' or 'frei' expected");
    const typ = a.typ as MaschinenTyp;
    if (typ !== 'frei' && a.spuren !== undefined) ab('argument_ungueltig', 'spuren: only a free box takes a track list');
    const geraete = typ === 'frei' ? freieGeraete(a.spuren) : undefined;
    const klaenge = a.klaenge as unknown;
    if (klaenge !== undefined && (typ !== 'takt16' || !Array.isArray(klaenge) || klaenge.length !== MASCHINEN_ZELLEN || !klaenge.every(istTaktGraph)))
      ab('argument_ungueltig', `klaenge: ${MASCHINEN_ZELLEN} sample graphs tk-<cut id> of a takt16 expected`);
    if (imModul) {
      if (platz !== 1) ab('maschine_fehlt', `a module holds its machine at place 1, not ${platz}`);
      if ((p.gruppen ?? []).some((x) => x.maschine)) ab('platz_belegt', 'a module holds at most one machine');
    } else {
      const aktuell = p.plaetze![platz - 1];
      // an occupied place is refused, a machine place too: it is switched to empty first (platz_setzen leer removes the machine with its tracks)
      if (aktuell.typ !== 'leer' && aktuell.typ !== 'track') {
        ab('platz_belegt', `place ${platz} already holds a ${aktuell.typ}${aktuell.typ === 'maschine' ? '; switch the place to empty first' : ''}`);
      }
    }
    // the bk tracks the new machine adds count against MAX_BK_SPUREN (takt16: all 16, lowline and rawline: their one, frei: its bk entries)
    const dazu = typ === 'takt16' ? MASCHINEN_ZELLEN : typ === 'lowline' || typ === 'rawline' ? 1
      : (geraete ?? []).filter((d) => (d as { name?: string }).name === 'bk').length;
    if (dazu > 0) {
      const bk = p.spuren.filter((s) => s.geraet?.art === 'intern' && s.geraet.name === 'bk').length;
      const wer = typ === 'takt16' ? 'a takt16 machine' : typ === 'lowline' ? 'a lowline machine' : typ === 'rawline' ? 'a rawline machine' : 'this free box';
      if (bk + dazu > MAX_BK_SPUREN)
        ab('zu_viele_bk', `${wer} takes ${dazu} Cypher Modular track${dazu === 1 ? '' : 's'}; ${bk} of ${MAX_BK_SPUREN} are used (${bkBelegung(p)})`);
    }
    const g = legeMaschineAn(p, platz, typ, ctx, geraete, klaenge as string[] | undefined);
    if (!imModul) p.plaetze![platz - 1] = { typ: 'maschine', gruppe: g.id };
  },

  // The sound of one TAKT track (project route POST /maschine/klang and /maschine/kit): only the graph changes; notes, knobs, pins, modulation and
  // strip stay. Leaving the placeholder, the knob values that made a kick out of its noise go (those still at TAKT_KICK_PARAMETER): on a real
  // sample they would turn a kick into a thud.
  maschine_klang(p, a, ctx) {
    erlaube(a, 'spur_id', 'graph');
    const s = spurVon(p, idArg(a, 'spur_id'));
    if (!s.mzellen || !(p.gruppen ?? []).some((x) => x.id === s.ausgang?.id && x.maschine)) ab('maschine_fehlt', `${s.id} is not a track of a machine`);
    const ge = s.geraet as { art?: string; name?: string; graph?: string; parameter?: Record<string, number> } | undefined;
    if (ge?.name !== 'bk' || !istTaktGraph(ge.graph)) ab('argument_ungueltig', `${s.id} plays no TAKT voice; a sample goes on a TAKT track`);
    const graph = a.graph as string;
    if (!istTaktGraph(graph)) ab('argument_ungueltig', `graph: ${TAKT_GRAPH} or a sample graph tk-<cut id> expected`);
    if (ctx?.graphArt && ctx.graphArt(graph) !== 'instrument') ab('argument_ungueltig', `graph: unknown graph ${graph}`);
    const parameter = { ...(ge!.parameter ?? {}) };
    if (ge!.graph === TAKT_GRAPH && graph !== TAKT_GRAPH) {
      for (const [k, v] of Object.entries(TAKT_KICK_PARAMETER)) if (parameter[k] === v) delete parameter[k];
    }
    s.geraet = { ...ge, graph, parameter } as Geraet;
  },

  // An old one-unit rb338 machine gets its next unit: a track `<letter>.<n+1>` with 16 empty cells in the machine group (no strip: the strips of a
  // machine are made by kanalAnlegen, the migration appends those commands). At RB_EINHEITEN units: maschine_voll.
  maschine_einheit_neu(p, a, ctx) {
    erlaube(a, 'platz');
    const platz = platzArg(a);
    const g = maschineAmPlatz(p, platz);
    if (g.maschine!.typ !== 'rb338') ab('argument_ungueltig', 'only an rb338 machine has units');
    const n = mitglieder(p, g).length;
    if (n >= RB_EINHEITEN) ab('maschine_voll', `an rb338 machine has at most ${RB_EINHEITEN} units`);
    PRO_BEFEHL.spur_neu(p, { befehl: 'spur_neu', art: 'instrument', name: maschinenSpurName(platz, n + 1), geraet: { art: 'intern' } }, ctx);
    const s = p.spuren[p.spuren.length - 1];
    PRO_BEFEHL.ziel_setzen(p, { befehl: 'ziel_setzen', strang_id: s.id, ausgang: { art: 'gruppe', id: g.id } }, ctx);
    s.mzellen = Array.from({ length: MASCHINEN_ZELLEN }, () => null);
  },

  // removes the group and its tracks (the cells go with them); the place becomes `leer`
  maschine_leeren(p, a, ctx) {
    erlaube(a, 'platz');
    const platz = platzArg(a);
    const g = maschineAmPlatz(p, platz);
    entferneMaschinenBaum(p, g, ctx);
    if (p.plaetze) p.plaetze[platz - 1] = { typ: 'leer' };   // a module has no places
  },

  // null removes an optional field (swing 50 is the absent field and is never written); raster cannot be removed
  maschine_aendern(p, a) {
    erlaube(a, 'platz', 'raster', 'swing', 'perform', 'laenge_steps');
    const m = maschineAmPlatz(p, platzArg(a)).maschine!;
    if (['raster', 'swing', 'perform', 'laenge_steps'].every((k) => a[k] === undefined)) ab('argument_ungueltig', 'no change given');
    const neu = { ...m };
    if (a.raster !== undefined) {
      if (typeof a.raster !== 'string' || !RASTER.includes(a.raster as MaschinenRaster))
        ab('argument_ungueltig', `raster: one of ${RASTER.join(' ')} expected`);
      neu.raster = a.raster as MaschinenRaster;
    }
    if (a.swing !== undefined) {
      if (a.swing === null) delete neu.swing;
      else { const s = zahl(a, 'swing', 50, 80)!; if (s === 50) delete neu.swing; else neu.swing = s; }
    }
    if (a.perform !== undefined) {
      if (a.perform === true) neu.perform = true;
      else if (a.perform === null || a.perform === false) delete neu.perform;
      else ab('argument_ungueltig', 'perform: true, false or null expected');
    }
    if (a.laenge_steps !== undefined) {
      if (a.laenge_steps === null) delete neu.laenge_steps;
      else neu.laenge_steps = zahl(a, 'laenge_steps', 2, 128, { ganz: true })!;
    }
    Object.assign(m, neu);
    for (const k of ['swing', 'perform', 'laenge_steps'] as const) if (!(k in neu)) delete m[k];
  },

  // One cell, whole replace; `zelle: null` empties the slot. A cell and its notes without `id` get ids here.
  maschine_zelle_setzen(p, a, ctx) {
    erlaube(a, 'spur_id', 'slot', 'zelle');
    const s = spurVon(p, idArg(a, 'spur_id'));
    const g = s.ausgang && s.mzellen ? (p.gruppen ?? []).find((x) => x.id === s.ausgang!.id && x.maschine) : undefined;
    if (!g || !s.mzellen) return ab('maschine_fehlt', `${s.id} is not a track of a machine`);
    const slot = slotArg(a.slot);
    const z = a.zelle;
    if (z === null) { s.mzellen[slot - 1] = null; return; }
    if (!istObjekt(z)) return ab('argument_ungueltig', 'zelle: object or null expected');
    for (const k of Object.keys(z)) if (!ZELLE_FELDER.includes(k)) ab('argument_unbekannt', `zelle.${k}`);
    const neu = structuredClone(z) as Record<string, unknown>;
    if (neu.richtung === 'fwd') delete neu.richtung;   // forward is the default and is never stored
    s.mzellen[slot - 1] = null;   // a replaced cell gives its id back before the new one is numbered
    if (neu.id === undefined) neu.id = neueId(p, 'zelle');
    else {
      const belegt = p.spuren.some((x) => [...(x.zellen ?? []), ...(x.mzellen ?? [])].some((y) => y && y.id === neu.id));
      if (belegt) ab('argument_ungueltig', `zelle.id: ${String(neu.id)} is used by another cell`);
    }
    if (Array.isArray(neu.noten)) {
      const belegt = new Set((neu.noten as unknown[]).flatMap((n) => (istObjekt(n) && typeof n.id === 'string' ? [n.id] : [])));
      for (const n of neu.noten as unknown[]) {
        if (!istObjekt(n) || n.id !== undefined) continue;
        let id = neueNotenId(p);
        while (belegt.has(id)) id = neueNotenId(p);
        belegt.add(id);
        (n as Record<string, unknown>).id = id;
      }
    }
    pruefeZelle(neu, s);
    s.mzellen[slot - 1] = neu as unknown as MaschinenZelle;
    // the row of this slot across the machine's tracks must be unrollable (plan S3): checked once at the end of the command list against the final state
    if (ctx?.maschinenZeilen) ctx.maschinenZeilen.set(`${g.id}/${slot}`, { gruppe: g.id, slot, index: ctx.befehlIndex ?? 0 });
    else pruefeZeile(p, g, slot, ctx);
  },

  // A note diff in one cell (plan housing-2 task 1): `weg` ids leave (an id that is already gone is ignored: another writer removed it), `dazu` notes get
  // fresh ids. It commutes with other writers of the same cell, which a whole-cell replace does not. An empty slot is `muster_leer`.
  maschine_noten_setzen(p, a, ctx) {
    erlaube(a, 'spur_id', 'slot', 'weg', 'dazu');
    const s = spurVon(p, idArg(a, 'spur_id'));
    const g = s.ausgang && s.mzellen ? (p.gruppen ?? []).find((x) => x.id === s.ausgang!.id && x.maschine) : undefined;
    if (!g || !s.mzellen) return ab('maschine_fehlt', `${s.id} is not a track of a machine`);
    const slot = slotArg(a.slot);
    const alt = s.mzellen[slot - 1];
    if (!alt) return ab('muster_leer', 'that pattern slot is empty; write a pattern there first');
    const weg = a.weg === undefined ? [] : a.weg, dazu = a.dazu === undefined ? [] : a.dazu;
    if (!Array.isArray(weg) || weg.some((x) => typeof x !== 'string')) return ab('argument_ungueltig', 'weg: a list of note ids expected');
    if (!Array.isArray(dazu) || dazu.some((n) => !istObjekt(n) || n.id !== undefined)) {
      return ab('argument_ungueltig', 'dazu: a list of notes without id expected');
    }
    if (weg.length === 0 && dazu.length === 0) return ab('argument_ungueltig', 'no change given');
    const raus = new Set(weg as string[]);
    const neu = structuredClone(alt) as Record<string, unknown> & { noten?: Record<string, unknown>[] };
    const nimmWeg = (n: Record<string, unknown>) => typeof n.id === 'string' && raus.has(n.id);
    const wegBeats = (neu.noten ?? []).filter(nimmWeg).flatMap((n) => (typeof n.beat === 'number' ? [n.beat] : []));
    const noten = (neu.noten ?? []).filter((n) => !nimmWeg(n));
    const belegt = new Set(noten.flatMap((n) => (typeof n.id === 'string' ? [n.id] : [])));
    for (const n of dazu as Record<string, unknown>[]) {
      let id = neueNotenId(p);
      while (belegt.has(id)) id = neueNotenId(p);
      belegt.add(id);
      noten.push({ ...structuredClone(n), id });
    }
    neu.noten = noten;
    const dazuNoten = dazu as Record<string, unknown>[];
    bassBahnen(p, g, s, neu, dazuNoten.flatMap((n) => (typeof n.beat === 'number' ? [n.beat] : [])), wegBeats,
      dazuNoten.flatMap((n) => (typeof n.beat === 'number' && typeof n.vel === 'number' && n.vel >= AKZENT_VEL ? [n.beat] : [])));
    pruefeZelle(neu, s);
    s.mzellen[slot - 1] = neu as unknown as MaschinenZelle;
    if (ctx?.maschinenZeilen) ctx.maschinenZeilen.set(`${g.id}/${slot}`, { gruppe: g.id, slot, index: ctx.befehlIndex ?? 0 });
    else pruefeZeile(p, g, slot, ctx);
  },
  // Random pattern (spec 3.2, [D20]): mode `noten` draws the notes, `akzente` the accents and slides of the notes that are there, `alles` both. The same
  // seed gives the same cell. Pitches: the studio key, else the minor pentatonic on the first note of the cell (C for an empty cell).
  maschine_zufall(p, a, ctx) {
    erlaube(a, 'spur_id', 'slot', 'seed', 'modus');
    const seed = seedArg(a);
    if (!(ZUFALL_MODI as readonly unknown[]).includes(a.modus)) ab('argument_ungueltig', `modus: one of ${ZUFALL_MODI.join(' ')} expected`);
    const { s, g, slot, zelle, k } = zufallsZiel(p, a, true);
    schreibeZelle(p, g, s, slot, zufallsZelle(zelle, seed, a.modus as ZufallsModus, k), ctx);
  },

  // Mutate (spec 3.2, [D20]): about `staerke` (default 0.2) of the steps change by one small step; the same seed gives the same cell.
  maschine_mutiere(p, a, ctx) {
    erlaube(a, 'spur_id', 'slot', 'seed', 'staerke');
    const seed = seedArg(a);
    const staerke = a.staerke === undefined ? ZUFALL_D20.mutieren : a.staerke;
    if (typeof staerke !== 'number' || !(staerke > 0) || staerke > 1) ab('argument_ungueltig', 'staerke: a number above 0 and up to 1 expected');
    const { s, g, slot, zelle, k } = zufallsZiel(p, a, false);
    schreibeZelle(p, g, s, slot, mutierteZelle(zelle, seed, staerke, k), ctx);
  },
  // Pattern from MIDI (spec 3.2): the notes of a file (beats, as the reader gives them) become the cell of the slot: accent from velocity 120, slide from an
  // overlap, starts on the step rate of the cell (machine_midi_zelle.ts). The route reads the file; this command is the pure write, one undo step.
  maschine_midi_herein(p, a, ctx) {
    erlaube(a, 'spur_id', 'slot', 'noten');
    const n = a.noten;
    if (!Array.isArray(n) || n.length < 1 || n.length > MIDI_NOTEN_MAX) ab('argument_ungueltig', `noten: a list of 1..${MIDI_NOTEN_MAX} notes expected`);
    const noten = (n as unknown[]).map((x, i) => {
      if (!istObjekt(x) || Object.keys(x).some((f) => !['beat', 'laenge', 'ton', 'vel'].includes(f))) {
        return ab('argument_ungueltig', `noten[${i}]: {beat, laenge, ton, vel} expected`);
      }
      const [beat, laenge, ton, vel] = [x.beat, x.laenge, x.ton, x.vel];
      const zahlOk = typeof beat === 'number' && Number.isFinite(beat) && beat >= 0 && typeof laenge === 'number' && Number.isFinite(laenge) && laenge > 0;
      const ganzIn = (v: unknown, von: number, bis: number): boolean => typeof v === 'number' && Number.isInteger(v) && v >= von && v <= bis;
      const midiOk = ganzIn(ton, 0, 127) && ganzIn(vel, 1, 127);
      if (!zahlOk || !midiOk) {
        return ab('argument_ungueltig', `noten[${i}]: beat >= 0, laenge > 0, ton 0..127 and vel 1..127 expected`);
      }
      return { beat, laenge, ton: ton as number, vel: vel as number };   // checked by ganzIn above
    });
    const { s, g, slot, zelle, k } = zufallsZiel(p, a, true);
    const leer = !s.mzellen![slot - 1];
    const zelleBasis = { id: zelle.id, name: zelle.name, farbe: zelle.farbe };
    const neu = midiNotenZuZelle(leer ? null : zelle, noten, { profil: k.profil, neueId: k.neueId, zelleBasis });
    if (neu.noten.length === 0) ab('argument_ungueltig', 'noten: no note lands inside the cell');
    schreibeZelle(p, g, s, slot, neu, ctx);
  },
} satisfies Record<string, Handler>;
