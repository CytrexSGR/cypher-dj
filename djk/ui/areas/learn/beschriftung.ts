// What a graph knob is called: the knob name of the graph loaded on its channel (graphs.ts regler_namen). Shared by the learn Bereich (the name
// a controller display shows) and the register (readable targets in the Controllers window).
// A knob of a Baukasten track of the open project, spur/<slot>/bk/<k>, is named by the graph of the slot's track (the n-th Baukasten track, bkSlot)
// and carries the track name.
import type { BereichKontext } from '../../http/router.ts';
import { findeGraph } from '../../graphs.ts';
import { bkSlot, type Spur } from '../../project/model.ts';
import { alleInserts, alleRacks } from '../../project/model_ids.ts';
import { reglerInfo } from '../../../conductor/src/controls_info.ts';
import { KOPF, EQ_BAND_PARAMETER, EQ_DYN_PARAMETER, MB_BAND_PARAMETER, MB_UP_PARAMETER, bandText } from '../../public/production/inserts.js';
import { rackName } from '../rack/lernziel.ts';
import { riserName } from '../lernziele/riser.ts';
import { aufnahmeName, blendName, grabName, lifeName, loopEdgeName, planName, swarmKnobName } from './targets.ts';
import { padName } from '../xy_pad/lernziel.ts';
import { deskName } from '../desk/targets.ts';
import { snapName } from '../snap_back/targets.ts';
import { EXTERN_KNOBS, externKnopfName, istExtern } from '../../project/external.ts';
import { throwName } from '../lernziele/send_throw.ts';

type Kontext = Pick<BereichKontext, 'baukasten' | 'projekt'>;
const RACK_MAKRO = /^rack\/([1-9][0-9]?)\/m([1-4])$/;
const INS_ZEILE = /^ins\/([a-z]+)\/([1-9][0-9]*)\/(.+)$/;
const GRP_ZEILE = /^grp\/([1-9][0-9]*)\/(fader|send\/([1-9][0-9]*))$/;
const SPUR_STREIFEN = /^spur\/([1-9][0-9]*)\/(fader|send\/([1-9][0-9]*))$/;   // a project track's strip row, by the track NUMBER (spur/<nr>/bk/<k> is the slot's knob, SPUR_KNOPF)
const RET_ZEILE = /^ret\/([1-9][0-9]*)\/(fader|hall\/(pre|groesse|decay|tief|highcut|fahne))$/;
const HALL_NAME: Readonly<Record<string, string>> = {
  pre: 'Pre-delay', groesse: 'Size', decay: 'Decay', tief: 'Low decay', highcut: 'High cut', fahne: 'Hall level',
};
/** Labels a strip's own rows carry (level, sends, Hall): an effect knob of the same strip with such a label would give two rows one name. */
const STREIFEN_LABEL = new Set<string>(['Level', ...Object.values(HALL_NAME)]);
const kollidiertMitStreifen = (label: string): boolean => STREIFEN_LABEL.has(label) || label.startsWith('Send ');
/** The label of an effect row as shown: on a group, return or master strip an effect knob that is called like one of the strip's own rows carries the effect's name
 *  ("Echo Level" next to the strip's "Level"), so no two rows of one focus read the same. */
const insertAnzeige = (iz: { label: string; effekt: string; streifen: boolean }): string => (iz.streifen && kollidiertMitStreifen(iz.label) ? `${iz.effekt} ${iz.label}` : iz.label);
/** The short owner of a strip, track or rack on a controller display: "Master", "G<nr>" (group), "R<nr>" (return), "T<nr>" (track). Empty if the strip has no number. */
function kurzBesitzer(projekt: { gruppen?: { id: string; nr: number }[]; returns?: { id: string; nr: number }[] }, strangId: string, strang: { nr?: number }): string {
  if (strangId === 'master') return 'Master';
  const g = (projekt.gruppen ?? []).find((x) => x.id === strangId);
  if (g) return `G${g.nr}`;
  const r = (projekt.returns ?? []).find((x) => x.id === strangId);
  if (r) return `R${r.nr}`;
  return typeof strang.nr === 'number' ? `T${strang.nr}` : '';
}
const mitBesitzer = (kurz: string, text: string): string => (kurz ? `${kurz} ${text}` : text);
const SPUR_KNOPF = /^spur\/([1-9][0-9]*)\/bk\/(\d+)$/;

/** The Baukasten track of the open project that sits on `slot` (1 = the lowest track number among the tracks with the device bk), or null. */
export function spurVonSlot(ctx: Pick<BereichKontext, 'projekt'>, slot: number): Spur | null {
  let projekt = null;
  try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
  return projekt?.spuren.find((s) => bkSlot(projekt, s.id) === slot) ?? null;
}

/** The strip, macro name and stored value of a rack macro row rack/<k>/m<n> in the open project, or null (no such path, no project, no strip on slot k). */
export function rackMakroVon(
  ctx: Pick<BereichKontext, 'projekt'>, pfad: string,
): { strangId: string; strang: string; kurz: string; nr: number; name: string; wert: number } | null {
  const m = RACK_MAKRO.exec(pfad);
  if (!m) return null;
  let projekt = null;
  try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
  if (!projekt) return null;
  const x = alleRacks(projekt).find((r) => r.rack.slot === Number(m[1]));
  if (!x) return null;
  const nr = Number(m[2]);
  const strang = x.strangId === 'master' ? 'Master' : (x.strang as { name?: string }).name ?? '';
  return { strangId: x.strangId, strang, kurz: kurzBesitzer(projekt, x.strangId, x.strang as { nr?: number }), nr, name: x.rack.namen[nr - 1] || `Macro ${nr}`, wert: x.rack.werte[nr - 1] };
}

const graphKnopf = (graph: string, nr: string): string | null => (graph ? findeGraph(graph)?.regler_namen?.[nr] : undefined) || null;

/** The knob name and track name of a spur/<slot>/bk/<k> path, or null (not such a path, no project, no such slot, no graph or name). */
function spurKnopf(ctx: Kontext, pfad: string): { knopf: string; spur: string; nr: number } | null {
  const m = SPUR_KNOPF.exec(pfad);
  if (!m) return null;
  const spur = spurVonSlot(ctx, Number(m[1]));
  const g = spur?.geraet;
  const knopf = spur && g?.art === 'intern' && g.name === 'bk' ? graphKnopf(g.graph, m[2])
    : spur && istExtern(g) && Number(m[2]) <= EXTERN_KNOBS ? externKnopfName(g, Number(m[2])) : null;
  return spur && knopf ? { knopf, spur: spur.name, nr: spur.nr } : null;
}

/** The graph name and knob number a Baukasten knob path points at (<channel>/bk/<n> via the graph loaded on the channel, spur/<slot>/bk/<k> via the slot's track), or null. */
export function graphUndKnopf(ctx: Kontext, pfad: string): { graph: string; knopf: string } | null {
  const sm = SPUR_KNOPF.exec(pfad);
  if (sm) {
    const g = spurVonSlot(ctx, Number(sm[1]))?.geraet;
    return g?.art === 'intern' && g.name === 'bk' && g.graph ? { graph: g.graph, knopf: sm[2] } : null;
  }
  const m = /^(.+)\/bk\/(\d+)$/.exec(pfad);
  if (!m) return null;
  let graph = '';
  try { graph = ctx.baukasten?.geladen()[m[1]] ?? ''; } catch { /* no graph known */ }
  return graph ? { graph, knopf: m[2] } : null;
}

const INS_BK_KNOPF = /^ins\/bk\/([1-9][0-9]*)\/k([1-9][0-9]*)$/;
/** The graph and knob number a knob row of a Baukasten effect stage ins/bk/<slot>/k<n> points at (the graph of the stage on that slot of the open project), or null. Apart from
 *  graphUndKnopf on purpose: the value and the text of such a row come from the stage (insertZeileVon), only the box and its colour come from the panel of the graph. */
export function stufeGraphUndKnopf(ctx: Pick<BereichKontext, 'projekt'>, pfad: string): { graph: string; knopf: string } | null {
  const m = INS_BK_KNOPF.exec(pfad);
  if (!m) return null;
  let projekt = null;
  try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
  const x = projekt ? alleInserts(projekt).find((i) => i.insert.art === 'bk' && i.insert.slot === Number(m[1])) : undefined;
  return x?.insert.graph ? { graph: x.insert.graph, knopf: m[2] } : null;
}

/**
 * The knob name of `pfad` (<kanal>/bk/<n>) from the graph loaded on that channel; null for any other path or when no graph or name is known.
 * For spur/<slot>/bk/<k>: "<knob name> (<track name>)" from the project track on that slot.
 */
export function knopfName(ctx: Kontext, pfad: string): string | null {
  const sz = streifenZeileVon(ctx, pfad);
  if (sz) return `${sz.label} (${sz.strang})`;
  const r = rackMakroVon(ctx, pfad);
  if (r) return `${r.name} (${r.strang})`;
  const iz = insertZeileVon(ctx, pfad);
  if (iz) return `${insertAnzeige(iz)} (${iz.strang})`;
  const s = spurKnopf(ctx, pfad);
  if (s) return `${s.knopf} (${s.spur})`;
  if (SPUR_KNOPF.test(pfad)) return null;
  const m = /^(.+)\/bk\/(\d+)$/.exec(pfad);
  if (!m) return null;
  let graph = '';
  try { graph = ctx.baukasten?.geladen()[m[1]] ?? ''; } catch { /* no graph known */ }
  return graphKnopf(graph, m[2]);
}

/** What a learned target is called on a controller display: "<channel> <knob name>" for a graph knob with a name ("<track name> <knob name>" for a track knob), else the path. */
export function beschriftung(ctx: Kontext, pfad: string): string {
  const b = blendName(pfad) ?? loopEdgeName(pfad) ?? grabName(pfad) ?? aufnahmeName(pfad) ?? rackName(pfad) ?? riserName(pfad) ?? padName(pfad) ?? deskName(pfad) ?? snapName(pfad) ?? lifeName(pfad) ?? throwName(pfad) ?? planName(pfad) ?? swarmKnobName(pfad);
  if (b) return b;
  const sz = streifenZeileVon(ctx, pfad);
  if (sz) return `${sz.strang} ${sz.label}`;
  const r = rackMakroVon(ctx, pfad);
  if (r) return `${r.strang} ${r.name}`;
  const iz = insertZeileVon(ctx, pfad);
  if (iz) return `${iz.strang} ${insertAnzeige(iz)}`;
  const s = spurKnopf(ctx, pfad);
  if (s) return `${s.spur} ${s.knopf}`;
  const n = knopfName(ctx, pfad);
  const m = /^(.+)\/bk\/\d+$/.exec(pfad);
  return n && m ? `${m[1]} ${n}` : pfad;
}

/** What a controller display shows for a learned target (it holds 18 characters): a knob of a graph by its parameter name alone ("Cutoff", the graph name
 *  would eat most of the 18); every other row keeps a short owner first ("G1 Level", "R2 Level", "Master Level", "T5 Cutoff"), so rows of different
 *  strips, tracks or racks do not read the same. A knob row of a Baukasten track gets the owner "T<nr>" too, unless its track is the card in front of the place
 *  (`vorn`: the base of that card, "spur/<slot>/bk/"; any other base, such as the track strip "spur/<nr>/" which counts tracks by number, is no card of a slot; null or absent: no card in front, so every track row carries its owner). null where the target has no
 *  such name (the path stays the text). */
export function anzeigeName(ctx: Kontext, pfad: string, vorn: string | null = null): string | null {
  if (swarmKnobName(pfad)) return swarmKnobName(pfad)!.split(' (')[0];
  if (blendName(pfad) || loopEdgeName(pfad) || grabName(pfad) || aufnahmeName(pfad) || rackName(pfad) || riserName(pfad) || padName(pfad) || deskName(pfad) || snapName(pfad) || lifeName(pfad) || throwName(pfad) || planName(pfad)) return null;
  const sz = streifenZeileVon(ctx, pfad);
  if (sz) return mitBesitzer(sz.kurz, sz.label);
  const r = rackMakroVon(ctx, pfad);
  if (r) return mitBesitzer(r.kurz, r.name);
  const iz = insertZeileVon(ctx, pfad);
  if (iz) return mitBesitzer(iz.kurz, insertAnzeige(iz));
  const s = spurKnopf(ctx, pfad);
  if (s) return vorn !== null && vorn.endsWith('/bk/') && pfad.startsWith(vorn) ? s.knopf : mitBesitzer(`T${s.nr}`, s.knopf);
  return /^(.+)\/bk\/\d+$/.test(pfad) && !SPUR_KNOPF.test(pfad) ? knopfName(ctx, pfad) : null;
}

type ParamTabelle = { name: string; label: string; vorgabe: number }[];
/** Rows of a stage that no knob table names: its switches and the ones that belong to the whole stage. */
const FELD_WORT: Readonly<Record<string, string>> = {
  an: 'On', umgehen: 'Bypass', sc: 'Sidechain', dyn_attack: 'Dynamics attack', dyn_release: 'Dynamics release',
};
/** The bands of a stage, `<letter><n>/<name>`: b1..b8 and their dynamic part d1..d8 on the EQ, b1..b3 and the upward part u1..u3 on the multiband. */
function bandWort(art: string, feld: string): string | null {
  const m = /^([bdu])([1-8])\/(.+)$/.exec(feld);
  if (!m) return null;
  const [, b, n, name] = m;
  const tabelle = (b === 'u' ? MB_UP_PARAMETER : b === 'd' ? EQ_DYN_PARAMETER : art === 'mb' ? MB_BAND_PARAMETER : EQ_BAND_PARAMETER) as ParamTabelle;
  return `${bandText(art, Number(n))} ${name === 'gain' ? 'gain' : tabelle.find((e) => e.name === name)?.label ?? FELD_WORT[name] ?? name}`;
}

/**
 * The stage, parameter label, stored value and core range of an insert row ins/<art>/<slot>/<field> of the open project, or null (no such path, no
 * project, no stage of that kind on that slot, no core row). A value the stage does not store yet is the parameter's default.
 */
export function insertZeileVon(ctx: Pick<BereichKontext, 'projekt'>, pfad: string):
  { strang: string; kurz: string; art: string; feld: string; label: string; effekt: string; streifen: boolean; wert: number; min: number; max: number } | null {
  const m = INS_ZEILE.exec(pfad);
  if (!m) return null;
  const info = reglerInfo(pfad);
  let projekt = null;
  try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
  if (!info || !projekt) return null;
  const x = alleInserts(projekt).find((i) => i.insert.art === m[1] && i.insert.slot === Number(m[2]));
  if (!x) return null;
  const feld = m[3];
  const bk = /^k([1-9][0-9]*)$/.exec(feld);
  let label = bandWort(m[1], feld) ?? FELD_WORT[feld] ?? feld, vorgabe = info.vorgabe;
  if (m[1] === 'bk' && bk) {
    label = (x.insert.graph ? graphKnopf(x.insert.graph, bk[1]) : null) ?? `K${bk[1]}`;
  } else {
    const q = ((KOPF as Record<string, ParamTabelle>)[m[1]] ?? []).find((e) => e.name === feld);
    if (q) { label = q.label; vorgabe = q.vorgabe; }
  }
  const roh = (x.insert.werte as Record<string, unknown> | undefined)?.[feld];
  const wert = typeof roh === 'number' && Number.isFinite(roh) ? roh : vorgabe;
  const strang = x.strangId === 'master' ? 'Master' : (x.strang as { name?: string }).name ?? '';
  const streifen = x.strangId === 'master' || (projekt.gruppen ?? []).some((g) => g.id === x.strangId) || (projekt.returns ?? []).some((q) => q.id === x.strangId);
  return { strang, kurz: kurzBesitzer(projekt, x.strangId, x.strang as { nr?: number }), art: m[1], feld, label, effekt: String(x.insert.graph ?? x.insert.art), streifen, wert, min: info.min, max: info.max };
}

/**
 * The strip, label and stored value of a mixer strip row of the open project, or null (no such path, no project, no such strip): grp/<n>/fader and
 * grp/<n>/send/<r> (dB), ret/<n>/fader (dB), ret/<n>/hall/<field> (0..1), pm/fader (dB). `db` rows are the core's fader curve (`dbZuX` in value.ts).
 */
export function streifenZeileVon(ctx: Pick<BereichKontext, 'projekt'>, pfad: string): { strang: string; kurz: string; label: string; wert: number; db: boolean } | null {
  const g = GRP_ZEILE.exec(pfad) ?? SPUR_STREIFEN.exec(pfad), r = RET_ZEILE.exec(pfad), master = pfad === 'pm/fader';
  if (!g && !r && !master) return null;
  let projekt = null;
  try { projekt = ctx.projekt?.() ?? null; } catch { /* no project known */ }
  if (!projekt) return null;
  const zahl = (x: unknown, vorgabe: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : vorgabe);
  const sendDb = (sends: { id: string; db: number }[] | undefined, retNr: number): number | null => {
    const ret = (projekt.returns ?? []).find((x) => x.nr === retNr);
    return ret ? zahl((sends ?? []).find((x) => x.id === ret.id)?.db, -200) : null;
  };
  if (master) return { strang: 'Master', kurz: 'Master', label: 'Level', wert: zahl(projekt.master?.fader_db, 0), db: true };
  if (g) {
    const spur = pfad.startsWith('spur/');   // a track and a group have the same rows (fader, a send per return): one rule, the owner is "T<nr>" or "G<nr>"
    const grp = spur ? projekt.spuren.find((x) => x.nr === Number(g[1])) : (projekt.gruppen ?? []).find((x) => x.nr === Number(g[1]));
    if (!grp) return null;
    const kurz = `${spur ? 'T' : 'G'}${grp.nr}`;
    if (g[2] === 'fader') return { strang: grp.name, kurz, label: 'Level', wert: zahl(grp.fader_db, 0), db: true };
    const db = sendDb(grp.sends, Number(g[3]));
    const ret = (projekt.returns ?? []).find((x) => x.nr === Number(g[3]));
    return db === null || !ret ? null : { strang: grp.name, kurz, label: `Send ${ret.name}`, wert: db, db: true };
  }
  const ret = (projekt.returns ?? []).find((x) => x.nr === Number(r![1]));
  if (!ret) return null;
  if (r![2] === 'fader') return { strang: ret.name, kurz: `R${ret.nr}`, label: 'Level', wert: zahl(ret.fader_db, 0), db: true };
  const f = r![3] as keyof typeof ret.hall;
  return { strang: ret.name, kurz: `R${ret.nr}`, label: HALL_NAME[f], wert: zahl(ret.hall?.[f], reglerInfo(pfad)?.vorgabe ?? 0), db: false };
}
