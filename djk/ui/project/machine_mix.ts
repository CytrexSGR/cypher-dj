// Machine to arrangement: the mix of the machine goes with its tracks, so what is written sounds like what was played. A written track and a new group get
// the fader, pan, mute, the insert stages that are on (a stage that is off changes nothing and would only hold a pool slot), their rack macros, the sends
// and the track delay of the source; a return they send into is copied, or an equal one of the target is used again. Pure: every change is an ordinary
// project command handed to `run`. What does not fit (a full pool, a key that has no source here, a plugin stage) is left out and named in the answer.
import { BefehlFehler } from './commands_helpers.ts';
import { FADER_MIN, insertWertParameter, kanonisch, type InsertPoolArt } from './model_types.ts';
import type { Gruppe, Insert, Projekt, Return, Spur } from './model.ts';

type Command = Record<string, unknown>;
type Strip = Spur | Gruppe | Return;

export interface MixSource {
  project: Projekt;                              // the project the machine lives in (the live container or a workbench module)
  tracks: { from: Spur; to: string }[];          // the tracks that were made new: source track -> id in the target
  group: { from: string; to: string } | null;    // source group -> new group of the target; null: writing into a group that keeps its own mix
  trackNumbers: Map<number, number>;             // key sources: track number of the source -> track number of the target (every written track)
  // REV and DUCK of the machine are written by the caller (raumSchreiben): its hall return and the DUCK stages are left out here, and the track that keys
  // DUCK arrives audible, because a muted track starts no voice in an arrangement and would key nothing
  room?: { hall?: string; key?: string };
}

// every value of a stage by name (a stored stage may leave out a value that sits on its default)
const values = (i: Insert): Record<string, number> =>
  Object.fromEntries(insertWertParameter(i.art as InsertPoolArt).map((q) => [q.name, i.werte[q.name] ?? q.vorgabe]));
// the stages of a machine strip as the report names them (any other kind by its stored name, an effect by its graph)
const STAGE: Record<string, string> = { komp: 'compressor', saett: 'saturation', eq: 'EQ' };
// what a return sounds like: equal ones are one return (a second write of the same machine must not fill up the returns)
const returnSound = (r: Return): string => kanonisch([r.name, r.fader_db, r.pan, r.mute, r.pre === true, r.hall,
  (r.inserts ?? []).filter((i) => i.an).map((i) => [i.art, i.graph ?? null, values(i)])]);

export function carryMix(src: MixSource, now: () => Projekt, run: (c: Command) => void): string[] {
  const notes: string[] = [];
  const from = src.project;
  const attempt = (c: Command, what: string): boolean => {
    try { run(c); return true; } catch (e) {
      if (!(e instanceof BefehlFehler)) throw e;
      notes.push(`Not carried: ${what} (${e.detail || e.grund})`);
      return false;
    }
  };
  const strip = (id: string): Strip => {
    const p = now();
    return (p.spuren.find((s) => s.id === id) ?? (p.gruppen ?? []).find((g) => g.id === id) ?? (p.returns ?? []).find((r) => r.id === id))!;
  };
  const returnIds = new Map<string, string>();   // source return -> target return
  const groupNr = new Map<number, number>();
  const sourceGroup = src.group ? (from.gruppen ?? []).find((g) => g.id === src.group!.from) : undefined;
  if (src.group && sourceGroup) groupNr.set(sourceGroup.nr, (strip(src.group.to) as Gruppe).nr);

  // the key of a sidechain: the same source in the target, or none (then the stage stays off: it would duck on its own signal)
  const key = (i: Insert, id: string, what: string): void => {
    let ok = true;
    if (i.sc) {
      const nr = src.trackNumbers.get(i.sc);
      ok = nr !== undefined && attempt({ befehl: 'insert_param_setzen', insert_id: id, param: 'sc', wert: nr }, `the key of ${what}`);
    } else if (i.key) {
      const { quelle, nr, punkt } = i.key;
      const map = quelle === 'spur' ? src.trackNumbers.get(nr) : quelle === 'grp' ? groupNr.get(nr)
        : quelle === 'ret' ? (now().returns ?? []).find((r) => r.id === returnIds.get((from.returns ?? []).find((x) => x.nr === nr)?.id ?? ''))?.nr : nr;
      ok = map !== undefined && attempt({ befehl: 'insert_param_setzen', insert_id: id, param: 'key', wert: { quelle, nr: map, punkt } }, `the key of ${what}`);
    }
    if (ok) return;
    notes.push(`${what}: its key source is not in this project, the stage is off`);
    run({ befehl: 'insert_an', insert_id: id, an: false });
  };

  const chain = (a: Strip, to: string, label: string): void => {
    const ids = new Map<string, string>();
    for (const i of a.inserts ?? []) {
      if (!i.an || (src.room && i.duck !== undefined)) continue;
      if (i.art === 'host') { notes.push(`Not carried: the plugin effect ${i.plugin?.name ?? ''} of ${label}`); continue; }
      const pos = strip(to).inserts?.length ?? 0;
      const what = `the ${i.graph ?? STAGE[i.art] ?? i.art} stage of ${label}`;
      if (!attempt({ befehl: 'insert_setzen', strang_id: to, pos, art: i.art, werte: values(i), ...(i.graph ? { graph: i.graph } : {}),
        ...(i.preset ? { preset: i.preset } : {}), ...(i.linear ? { linear: true } : {}) }, what)) continue;
      const id = strip(to).inserts![pos].id;
      ids.set(i.id, id);
      key(i, id, what);
    }
    const rack = a.rack;
    if (!rack) return;
    const makros = rack.makros.map((m, k) => ({ name: rack.namen[k] ?? '',
      ziel: m.ziel.flatMap((z) => ('insert' in z && ids.has(z.insert) ? [{ ...z, insert: ids.get(z.insert)! }] : [])) }));
    if (makros.every((m) => m.ziel.length === 0) || !attempt({ befehl: 'rack_setzen', strang_id: to, makros }, `the macros of ${label}`)) return;
    rack.werte.forEach((wert, k) => { if (wert !== 0) run({ befehl: 'rack_makro', strang_id: to, nr: k + 1, wert }); });
  };

  const mixOf = (a: Strip, b: Strip): Command => Object.fromEntries((['fader_db', 'pan', 'mute'] as const)
    .filter((k) => a[k] !== b[k]).map((k) => [k, a[k]]));

  const writtenReturn = (r: Return): string | null => {
    const equal = (now().returns ?? []).find((x) => returnSound(x) === returnSound(r));
    if (equal) return equal.id;
    const before = new Set((now().returns ?? []).map((x) => x.id));
    if (!attempt({ befehl: 'return_neu', name: r.name, farbe: r.farbe, hall: { ...r.hall } }, `the return ${r.name}`)) return null;
    const id = now().returns!.find((x) => !before.has(x.id))!.id;
    const mix = { ...mixOf(r, strip(id)), ...(r.pre ? { pre: true } : {}) };
    if (Object.keys(mix).length > 0) run({ befehl: 'return_aendern', return_id: id, ...mix });
    chain(r, id, r.name);
    return id;
  };

  const strips: { a: Spur | Gruppe; to: string; track: boolean }[] = [...src.tracks.map((t) => ({ a: t.from, to: t.to, track: true })),
    ...(src.group && sourceGroup ? [{ a: sourceGroup, to: src.group.to, track: false }] : [])];
  // the returns first: a send needs its target
  for (const r of from.returns ?? []) {
    if (r.id === src.room?.hall) continue;
    if (!strips.some((s) => (s.a.sends ?? []).some((x) => x.id === r.id && x.db > FADER_MIN))) continue;
    const id = writtenReturn(r);
    if (id) returnIds.set(r.id, id);
  }
  for (const { a, to, track } of strips) {
    const b = strip(to);
    const delay = track ? (a as Spur).versatz_ms : undefined;
    const mix = { ...mixOf(a, b), ...(delay ? { versatz_ms: delay } : {}) };
    if (a.id === src.room?.key) delete (mix as Command).mute;
    if (Object.keys(mix).length > 0) run(track ? { befehl: 'spur_aendern', spur_id: to, ...mix } : { befehl: 'gruppenspur_aendern', gruppe_id: to, ...mix });
    chain(a, to, b.name);
    for (const send of a.sends ?? []) {
      const id = returnIds.get(send.id);
      if (id) run({ befehl: 'send_setzen', strang_id: to, return_id: id, db: send.db });
    }
  }
  return notes;
}
