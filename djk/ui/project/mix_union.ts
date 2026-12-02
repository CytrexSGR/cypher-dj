// Mix round, task T1: the union model (pure). Candidate projects B, C, D are checked against the current mix A and merged into ONE union project U
// that holds every added stage and return (all switched off); each place of the round is a model of U that differs from the others only in controls.
// No server, no core, no I/O. Spec: docs/superpowers/plans/2026-11-30-mix-round.md (PD1 to PD7, PD12).
import { isDeepStrictEqual } from 'node:util';
import { vergleiche } from './commands.ts';
import type { ReglerAenderung } from './commands_helpers.ts';
import { INSERT_ARTEN } from './insert_key.ts';
import {
  MAX_INS, MAX_INSERTS_PRO_STRANG, MAX_RETURNS, alleInserts, alleStraenge, neueId, pruefeFehler, wirtSlots, type Insert, type InsertPoolArt,
  PDC_RING, type InsertSorte, type Lane, type Projekt, type Spur,
} from './model.ts';
// @ts-ignore plain JS module of the production page (the model of arr_pdc.h)
import { pdcRechnen } from '../public/production/pdc.js';
import { PLAETZE } from './sound_runde_contract.ts';
import { istStromZeile } from '../stream_alias.ts';

import { MIX_BEFEHLE_MAX, MIX_ZEILEN_MAX } from './mix_runde_contract.ts';
import type { MixAblehnung, MixGrund } from './mix_runde_contract.ts';
export type { MixAblehnung, MixGrund };

/** PD1: the kinds a candidate may add as stages; a kind that fails the null test of M0 is removed here (one line, no other task changes) */
export const ZUSATZ_ARTEN: readonly InsertSorte[] = ['komp', 'eq', 'saett', 'lim', 'utility', 'gate', 'mb', 'trans', 'bild', 'bk'];
/** PD3: true refuses a candidate that moves a step row (0 ms ramp) of a stage that sounds at A; set by the main instance when M0 hears a click */
export const STUFEN_ABLEHNEN = false;

export type KandidatRoh = { ok: true; p: Projekt; befehle: readonly unknown[] } | { ok: false; ablehnung: MixAblehnung };
export interface UnionErgebnis {
  u: Projekt;                                        // never stored
  /** [U_A, then one entry per candidate in the given order]: the place model of the candidate, null when it is refused */
  modelle: (Projekt | null)[];
  ablehnungen: (MixAblehnung | null)[];              // one per candidate
  strukturNeu: boolean;                              // vergleiche(A, U).betrifft_wiedergabe
  /** one entry per candidate: the instrument variants it plays, as the track of A and the variant track of the union; [] when it has none */
  varianten: { von: string; nach: string }[][];
}

type Strang = ReturnType<typeof alleStraenge>[number]['strang'];
const nein = (text: string): MixAblehnung => ({ grund: 'nicht_vorhoerbar', text, befehl_index: null });
/** The offline render refuses a project whose compensation needs PDC_RING samples on one place (pdc_zu_lang; linear phase counts its 2048 samples in
 *  the render only). The union holds every
 *  candidate's stages, linear-phase ones included (a switched off stage keeps its engine and its latency in the render), so the sum over the
 *  candidates can break the ring although each fits alone. */
function pdcZuLang(u: Projekt): string | null {
  if (!alleInserts(u).some((x) => x.insert.linear)) return null;
  const r = pdcRechnen(u, null, null, true);
  if (r.maxVersatz < PDC_RING && r.gesamt < 4 * PDC_RING) return null;
  const noetig = r.maxVersatz >= PDC_RING ? r.maxVersatz : r.gesamt;
  return `the latency of the linear-phase stages needs a delay of ${noetig} samples; the compensation holds ${PDC_RING - 1}`;
}
const kette = (text: string): MixAblehnung => ({ grund: 'kette_voll', text, befehl_index: null });
const strangMap = (p: Projekt): Map<string, Strang> => new Map(alleStraenge(p).map((x) => [x.strangId, x.strang]));
const kettenIds = (s: Strang | undefined): string[] => (s?.inserts ?? []).map((i) => i.id);

/** the level of the send of a strip into a return id, null = no send */
const sendDb = (s: Strang | undefined, rid: string): number | null =>
  (s as { sends?: { id: string; db: number }[] } | undefined)?.sends?.find((x) => x.id === rid)?.db ?? null;

/** does the control a lane or modulator names (target string `ziel` on strip `id`) differ between A and the candidate? */
function zielBewegt(a: Projekt, p: Projekt, id: string, ziel: string): boolean {
  type Lose = Record<string, any> | undefined;   // eslint-disable-line @typescript-eslint/no-explicit-any
  const sa = strangMap(a).get(id) as Lose, sp = strangMap(p).get(id) as Lose;
  if (!sa || !sp) return false;
  if (ziel === 'fader') return id === 'master' ? false : sa.fader_db !== sp.fader_db;   // a master fader lane only switches the level match off
  if (ziel === 'pan' || ziel === 'mute' || ziel === 'solo') return sa[ziel] !== sp[ziel];
  const send = /^send\.(.+)$/.exec(ziel);
  if (send) return sendDb(sa as Strang, send[1]) !== sendDb(sp as Strang, send[1]);
  const ins = /^insert\.([^.]+)\.(.+)$/.exec(ziel);
  if (ins) {
    const x = (sa.inserts as Insert[] | undefined)?.find((i) => i.id === ins[1]), y = (sp.inserts as Insert[] | undefined)?.find((i) => i.id === ins[1]);
    return !!x && !!y && x.werte[ins[2]] !== y.werte[ins[2]];
  }
  const rack = /^rack\.m([1-4])$/.exec(ziel);
  if (rack) return !!sa.rack && !!sp.rack && sa.rack.werte[Number(rack[1]) - 1] !== sp.rack.werte[Number(rack[1]) - 1];
  return false;
}

/** PD4: the first control of the candidate that a lane or a switched-on modulator of the project drives */
function automationTreffer(a: Projekt, p: Projekt): string | null {
  for (const { strang, strangId } of alleStraenge(a)) {
    for (const l of (strang.automation ?? []) as Lane[]) if (zielBewegt(a, p, strangId, l.ziel)) return `the lane ${l.id} of ${strangId} drives ${l.ziel}`;
  }
  for (const m of a.modulatoren ?? []) {
    if (m.an === false) continue;
    for (const z of m.ziele) if (zielBewegt(a, p, z.strang_id, z.ziel)) return `the modulator ${m.id} drives ${z.ziel} of ${z.strang_id}`;
  }
  return null;
}

/** is `name` of `art` a step row (0 ms ramp: the value jumps instead of ramping)? */
const istStufe = (art: InsertSorte, name: string): boolean =>
  INSERT_ARTEN[art as InsertPoolArt]?.parameter.some((q) => q.name === name && q.rampeMs === 0) ?? false;

/** the candidate without its added stages, added returns and the sends into them (what (4) compares with A) */
function ohneZusatz(a: Projekt, p: Projekt): Projekt {
  const q = structuredClone(p);
  const aRet = new Set((a.returns ?? []).map((r) => r.id));
  q.returns = (q.returns ?? []).filter((r) => aRet.has(r.id));
  if (q.returns.length === 0) delete q.returns;
  const sa = strangMap(a);
  for (const s of q.spuren) {   // a changed device, clips or MIDI chain are built as a variant strip of the union, so they are not compared with A
    const alt = a.spuren.find((x) => x.id === s.id);
    if (!alt || !kannVariante(alt, s) || !variantGeaendert(alt, s)) continue;
    s.geraet = structuredClone(alt.geraet);
    s.clips = structuredClone(alt.clips);
    if (alt.midi !== undefined) s.midi = structuredClone(alt.midi); else delete s.midi;
  }
  for (const { strang, strangId } of alleStraenge(q)) {
    const ids = new Set(kettenIds(sa.get(strangId)));
    if (strang.inserts) { strang.inserts = strang.inserts.filter((i) => ids.has(i.id)); if (strang.inserts.length === 0) delete strang.inserts; }
    const s = strang as { sends?: { id: string; db: number }[] };
    if (s.sends) { s.sends = s.sends.filter((x) => aRet.has(x.id)); if (s.sends.length === 0) delete s.sends; }
  }
  return q;
}

// --- instrument variants ------------------------------------------------------------------------------------------------------------------
/** Can the track change as a variant at all (an instrument track with a device in both)? */
const kannVariante = (alt: Spur, neu: Spur): boolean => alt.art === 'instrument' && alt.geraet !== undefined && neu.geraet !== undefined;
/** Does the candidate's track differ from A's in what a variant carries: the device, the MIDI clips (notes, lengths, loop) or the MIDI stage chain? */
const variantGeaendert = (alt: Spur, neu: Spur): boolean =>
  !isDeepStrictEqual(alt.geraet, neu.geraet) || !isDeepStrictEqual(alt.clips, neu.clips) || !isDeepStrictEqual(alt.midi, neu.midi);
/** The tracks of A whose device, clips or MIDI chain the candidate `p` changes: A's track and the candidate's. */
function wechselVon(a: Projekt, p: Projekt): { alt: Spur; neu: Spur }[] {
  const aus: { alt: Spur; neu: Spur }[] = [];
  for (const alt of a.spuren) {
    const neu = p.spuren.find((x) => x.id === alt.id);
    if (neu && variantGeaendert(alt, neu)) aus.push({ alt, neu });
  }
  return aus;
}

/** Why the device change of track `alt` to the device of `neu` cannot be heard as a variant strip; null = it can. */
function varianteGrund(a: Projekt, alt: Spur, neu: Spur): string | null {
  const id = alt.id;
  if (!kannVariante(alt, neu)) {
    return !isDeepStrictEqual(alt.clips, neu.clips) && alt.art !== 'instrument'
      ? `the clips of ${id} change and it is no instrument track (${alt.art}): only notes of an instrument track can be heard as a variant`
      : `the device of ${id} changes and it is no instrument track`;
  }
  if (wirtSlots(alt).length > 0 || wirtSlots(neu).length > 0) return `${id}: a host instrument (Surge, plugin) cannot be rendered offline as a variant`;
  if (alt.rack !== undefined) return `${id} carries a rack of stage macros: its instrument cannot be heard as a variant`;
  if (alt.freeze !== undefined && alt.freeze !== null) return `${id} is frozen`;
  const grp = alt.ausgang?.art === 'gruppe' ? (a.gruppen ?? []).find((g) => g.id === alt.ausgang?.id)?.nr : undefined;
  for (const { insert, strang } of alleInserts(a)) {
    const traeger = (strang as { id?: string }).id ?? 'the master';
    if (traeger === id) continue;
    // a stage keyed to this track (or to the group it plays into) would hear the muted original instead of the variant
    const key = insert.sc === alt.nr || (insert.key?.quelle === 'spur' && insert.key.nr === alt.nr)
      || (grp !== undefined && insert.key?.quelle === 'grp' && insert.key.nr === grp);
    if (key) return `a stage of ${traeger} is keyed to ${id} (key): a variant strip would not feed it`;
  }
  // a modulator of the track drives the copy too (baueVariante adds the targets); only with another device its knob numbers mean other knobs
  const geraetNeu = !isDeepStrictEqual(alt.geraet, neu.geraet);
  for (const m of a.modulatoren ?? []) {
    if (geraetNeu && m.ziele.some((z) => z.strang_id === id)) return `the modulator ${m.id} drives ${id} and its device changes`;
  }
  // a follower listens to the raw signal of its source track: that is the muted original, not the variant
  const folger = (a.modulatoren ?? []).find((m) => m.art === 'folger' && m.quelle === id);
  if (folger) return `the follower ${folger.id} listens to ${id}: a variant strip would not feed it`;
  return null;
}

/** Puts a variant track into `u` (in place): A's track `alt` with the device of `neu`, muted, behind every track of the union, its stages copied into
 *  free slots, its lanes and clips with new ids. Answers the id of the variant and the map from the stage ids of A's track to the copies, or the
 *  refusal when the union has no room (a pool is used up, or the project would exceed a limit of its model). */
function baueVariante(u: Projekt, alt: Spur, neu: Spur, platz: string): { id: string; stufen: Map<string, string> } | MixAblehnung {
  const v = structuredClone(alt);
  v.id = neueId(u, 'spur');
  // behind every track; only when the numbers run out at the top, the lowest gap
  const nrBelegt = new Set(u.spuren.map((s) => s.nr)), nrMax = Math.max(0, ...nrBelegt);
  v.nr = nrMax < 128 ? nrMax + 1 : [...Array(128).keys()].map((i) => i + 1).find((n) => !nrBelegt.has(n)) ?? 129;
  v.name = `${alt.name} (${platz})`.slice(0, 48);
  v.geraet = structuredClone(neu.geraet);
  if (neu.midi !== undefined) v.midi = structuredClone(neu.midi); else delete v.midi;
  v.mute = true; v.solo = false;
  for (const f of ['stammbaum', 'aufnahme', 'takes', 'freeze'] as const) delete v[f];
  // the candidate's clips with new ids; a linked pattern (`verbund`) is dropped on the copy, else the copy would be a member of the original's pattern
  v.clips = structuredClone(neu.clips).map((c) => {
    const k = { ...c, id: neueId(u, 'clip') };
    if (k.art === 'midi') delete (k as { verbund?: string }).verbund;
    return k;
  });
  const stufen = new Map<string, string>();
  const eigene: Insert[] = [];
  for (const st of v.inserts ?? []) {
    const belegt = new Set([...alleInserts(u), ...eigene.map((insert) => ({ insert }))].filter((x) => x.insert.art === st.art).map((x) => x.insert.slot));
    const slot = Array.from({ length: MAX_INS[st.art] }, (_, i) => i + 1).find((n) => !belegt.has(n));
    if (slot === undefined) return kette(`all ${MAX_INS[st.art]} ${st.art} stages are used, no room for a copy of ${alt.id}`);
    const id = neueId(u, 'insert');
    stufen.set(st.id, id);
    eigene.push({ ...st, id, slot });
  }
  if (eigene.length) v.inserts = eigene;
  if (v.automation?.length) {
    v.automation = v.automation.map((l) => ({
      ...l, id: neueId(u, 'lane'),
      ziel: String(l.ziel).replace(/^insert\.([^.]+)\./, (_m, i: string) => `insert.${stufen.get(i) ?? i}.`),
    })) as Lane[];
  }
  u.spuren.push(v);
  // every modulator that drives A's track drives the copy the same way (same phase), so a note variant keeps its movement
  for (const m of u.modulatoren ?? []) {
    const dazu = m.ziele.filter((z) => z.strang_id === alt.id).map((z) => ({
      ...structuredClone(z), strang_id: v.id,
      ziel: String(z.ziel).replace(/^insert\.([^.]+)\./, (_m, i: string) => `insert.${stufen.get(i) ?? i}.`),
    }));
    if (dazu.length) m.ziele = [...m.ziele, ...dazu] as typeof m.ziele;
  }
  const f = pruefeFehler(u);
  if (f !== null) return kette(`no room for a variant of ${alt.id}: ${f}`);
  return { id: v.id, stufen };
}

/** One candidate against A alone (PD5 (1) to (6), PD12); null = allowed. `befehl_index` is null here; baueUnion names the command. */
export function pruefeKandidat(a: Projekt, p: Projekt, opt: { stufen?: boolean } = {}): MixAblehnung | null {
  const stufen = opt.stufen ?? STUFEN_ABLEHNEN;
  const sa = strangMap(a), sp = strangMap(p);
  const aRet = new Set((a.returns ?? []).map((r) => r.id));
  // (1) every strip of A exists in the candidate
  for (const id of sa.keys()) if (!sp.has(id)) return nein(`the strip ${id} is missing in the candidate`);
  // (2) the stages of A stay, in order, with art, slot, graph, key, sc and plugin
  for (const [id, as] of sa) {
    const ps = sp.get(id)!, aIds = kettenIds(as);
    const rest = (ps.inserts ?? []).filter((i) => aIds.includes(i.id));
    if (!isDeepStrictEqual(rest.map((i) => i.id), aIds)) return nein(`a stage of ${id} is removed or moved`);
    for (const x of as.inserts ?? []) {
      const y = rest.find((i) => i.id === x.id)!;
      if (x.art !== y.art || x.slot !== y.slot || x.graph !== y.graph || !isDeepStrictEqual(x.key, y.key) || (x.sc ?? 0) !== (y.sc ?? 0)
        || !isDeepStrictEqual(x.plugin, y.plugin)) return nein(`the stage ${x.id} of ${id} changes its kind, graph, plugin or key`);
    }
  }
  // (3) what is new is an added stage of an allowed kind or an added return
  for (const [id, ps] of sp) {
    if (!sa.has(id) && !(p.returns ?? []).some((r) => r.id === id && !aRet.has(r.id))) return nein(`the candidate adds the strip ${id}`);
    const aIds = new Set(kettenIds(sa.get(id)));
    for (const i of ps.inserts ?? []) {
      if (!aIds.has(i.id) && !ZUSATZ_ARTEN.includes(i.art)) return nein(`a ${i.art} stage cannot be heard as an addition (${id})`);
    }
  }
  // (4) nothing but controls and added stages differs; notes of ONE instrument track are a variant strip, anything else in the clips is refused
  if (vergleiche(a, ohneZusatz(a, p)).betrifft_wiedergabe) {
    for (const s of a.spuren) {
      const x = p.spuren.find((y) => y.id === s.id);
      if (x && s.art !== 'instrument' && !isDeepStrictEqual(s.clips, x.clips)) {
        return nein(varianteGrund(a, s, x) ?? 'the clips of an audio or stream track change');
      }
    }
    return nein('the candidate changes more than controls and added stages');
  }
  // notes of more than one track change: one variant strip per candidate and track would need a copy of each, and a linked pattern spans clips
  const notenSpuren = a.spuren.filter((s) => { const x = p.spuren.find((y) => y.id === s.id); return !!x && !isDeepStrictEqual(s.clips, x.clips); });
  if (notenSpuren.length > 1) {
    const verbund = notenSpuren.some((s) => [...s.clips, ...(p.spuren.find((y) => y.id === s.id)?.clips ?? [])]
      .some((c) => c.art === 'midi' && c.verbund !== undefined));
    const ids = notenSpuren.map((s) => s.id).join(', ');
    return nein(`the notes of ${notenSpuren.length} tracks change (${ids}): only the notes of one track can be heard as a variant`
      + (verbund ? '; a linked pattern (verbund) that spans tracks lands here' : ''));
  }
  // (5) PD3 step rows of a sounding stage, PD4 controls that a lane or a modulator drives
  if (stufen) {
    for (const [id, as] of sa) {
      for (const x of as.inserts ?? []) {
        const y = sp.get(id)!.inserts!.find((i) => i.id === x.id)!;
        if (!x.an) continue;
        const name = Object.keys(x.werte).find((k) => x.werte[k] !== y.werte[k] && istStufe(x.art, k));
        if (name !== undefined) return nein(`switches the filter type or band of the sounding stage ${x.id} (${name})`);
      }
    }
  }
  const lane = automationTreffer(a, p);
  if (lane !== null) return { grund: 'automation', text: lane, befehl_index: null };
  // (6) a changed device, clips or MIDI chain of an instrument track is a variant (a copy of the track in the union); no other change of a device is heard
  for (const s of a.spuren) {
    const x = sp.get(s.id) as typeof s;
    if (!variantGeaendert(s, x)) continue;
    const grund = varianteGrund(a, s, x);
    if (grund !== null) return nein(grund);
  }
  // PD12: a row of a stream track would write the audition into the project
  const strom = vergleiche(a, p).regler_aenderungen.find((r) => istStromZeile(a, r.pfad));
  if (strom) return nein(`the row ${strom.pfad} belongs to a stream track`);
  return null;
}

// --- merge -------------------------------------------------------------------------------------------------------------------------------
/** candidate id -> union id: stages (also the copies of A's stages on a variant track), added returns, and the variant track of a changed instrument */
interface Karte { stufen: Map<string, string>; returns: Map<string, string>; spuren: Map<string, string> }

/** Merges the additions of candidate `p` into `u` (in place; the caller passes a clone and drops it on a refusal). */
function fuegeEin(u: Projekt, a: Projekt, p: Projekt, platz: string): Karte | MixAblehnung {
  const k: Karte = { stufen: new Map(), returns: new Map(), spuren: new Map() };
  const aRet = new Set((a.returns ?? []).map((r) => r.id));
  for (const w of wechselVon(a, p)) {
    const x = baueVariante(u, w.alt, w.neu, platz);
    if ('grund' in x) return x;
    k.spuren.set(w.alt.id, x.id);
    for (const [von, nach] of x.stufen) k.stufen.set(von, nach);
  }
  for (const r of p.returns ?? []) {
    if (aRet.has(r.id)) continue;
    const rl = u.returns ?? [];
    if (rl.length >= MAX_RETURNS) return kette(`all ${MAX_RETURNS} returns are used`);
    const id = rl.some((x) => x.id === r.id) ? neueId(u, 'return') : r.id;
    const nr = rl.some((x) => x.nr === r.nr) ? Array.from({ length: MAX_RETURNS }, (_, i) => i + 1).find((n) => !rl.some((x) => x.nr === n))! : r.nr;
    const neu = structuredClone(r);
    neu.id = id; neu.nr = nr; delete neu.inserts;       // its stages arrive below as added stages
    u.returns = [...rl, neu].sort((x, y) => x.nr - y.nr);
    k.returns.set(r.id, id);
  }
  const sa = strangMap(a);
  for (const { strang: ps, strangId } of alleStraenge(p)) {
    const uid = k.returns.get(strangId) ?? k.spuren.get(strangId) ?? strangId;
    const us = strangMap(u).get(uid)!;
    const aIds = new Set(kettenIds(sa.get(strangId)));
    // A's stages as the strip of the union holds them (a variant strip holds copies)
    const eigene = new Set([...aIds].map((i) => (k.spuren.has(strangId) ? k.stufen.get(i) : undefined) ?? i));
    let anker: string | null = null;
    for (const st of ps.inserts ?? []) {
      if (aIds.has(st.id)) { anker = k.spuren.has(strangId) ? k.stufen.get(st.id) ?? st.id : st.id; continue; }
      const belegt = new Set(alleInserts(u).filter((x) => x.insert.art === st.art).map((x) => x.insert.slot));
      const slot = Array.from({ length: MAX_INS[st.art] }, (_, i) => i + 1).find((n) => !belegt.has(n));
      if (slot === undefined) return kette(`all ${MAX_INS[st.art]} ${st.art} stages are used`);
      const kette_ = [...(us.inserts ?? [])];
      if (kette_.length >= MAX_INSERTS_PRO_STRANG) return kette(`${uid} would hold more than ${MAX_INSERTS_PRO_STRANG} stages`);
      const id = alleInserts(u).some((x) => x.insert.id === st.id) ? neueId(u, 'insert') : st.id;
      const neu: Insert = { ...structuredClone(st), id, slot, an: false };
      k.stufen.set(st.id, id);
      // after its anchor and after the stages other candidates already put there (they are the ones not in A's chain)
      let pos = anker === null ? 0 : kette_.findIndex((i) => i.id === anker) + 1;
      while (pos < kette_.length && !eigene.has(kette_[pos].id)) pos++;
      kette_.splice(pos, 0, neu);
      us.inserts = kette_;
    }
  }
  return k;
}

/** The place model of a candidate: the union with every control of the candidate copied over through the id maps (PD7). */
function bauePlatz(u: Projekt, p: Projekt, k: Karte): Projekt {
  const x = structuredClone(u);
  const xs = strangMap(x);
  const nr = (rid: string): number => (x.returns ?? []).find((r) => r.id === rid)?.nr ?? 0;
  for (const { strang, strangId } of alleStraenge(p)) {
    const ps = strang as Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const t = xs.get(k.returns.get(strangId) ?? k.spuren.get(strangId) ?? strangId) as Record<string, any> | undefined;
    if (!t) continue;
    for (const f of ['fader_db', 'pan', 'mute', 'solo']) if (f in ps) t[f] = ps[f];
    for (const f of ['filter', 'eq', 'kill', 'fx']) { if (f in ps) t[f] = structuredClone(ps[f]); else if (strangId !== 'master') delete t[f]; }
    if (ps.hall) t.hall = structuredClone(ps.hall);
    if ('sends' in ps || 'sends' in t) {
      const sends = (ps.sends ?? []).map((s: { id: string; db: number }) => ({ id: k.returns.get(s.id) ?? s.id, db: s.db }))
        .sort((m: { id: string }, n: { id: string }) => nr(m.id) - nr(n.id));
      if (sends.length) t.sends = sends; else delete t.sends;
    }
    if (ps.rack && t.rack) t.rack.werte = [...ps.rack.werte];
    for (const st of (ps.inserts ?? []) as Insert[]) {
      const ziel = (t.inserts as Insert[] | undefined)?.find((i) => i.id === (k.stufen.get(st.id) ?? st.id));
      if (!ziel) continue;
      ziel.an = st.an; ziel.werte = structuredClone(st.werte);
      if (st.sc !== undefined) ziel.sc = st.sc; else delete ziel.sc;
    }
  }
  // the variant plays instead of its original: the original is silent in this place
  for (const alt of k.spuren.keys()) {
    const o = xs.get(alt) as Record<string, any>;   // eslint-disable-line @typescript-eslint/no-explicit-any
    o.mute = true; o.solo = false;
  }
  return x;
}

/** The rows a switch from model `von` to model `nach` writes (order kept: an off first, an on last). */
export function platzZeilen(von: Projekt, nach: Projekt): ReglerAenderung[] {
  return vergleiche(von, nach).regler_aenderungen;
}

/** The first command of a refused candidate: the smallest prefix whose result the check refuses. A prefix that does not run is no failure. */
function ersterFehler(a: Projekt, befehle: readonly unknown[], probe: (b: readonly unknown[]) => Projekt, voll: MixAblehnung): MixAblehnung {
  for (let n = 1; n <= Math.min(befehle.length, MIX_BEFEHLE_MAX); n++) {
    let pp: Projekt;
    try { pp = probe(befehle.slice(0, n)); } catch { continue; }
    const r = pruefeKandidat(a, pp);
    if (r) return { ...r, befehl_index: n - 1 };
  }
  return voll;
}

/** probe(prefix) runs the reducer on A (it throws BefehlFehler); used only to name the first offending command. */
export function baueUnion(a: Projekt, kandidaten: readonly KandidatRoh[], probe: (befehle: readonly unknown[]) => Projekt): UnionErgebnis {
  let u = structuredClone(a);
  const ablehnungen: (MixAblehnung | null)[] = [];
  const erlaubt: { i: number; p: Projekt; k: Karte }[] = [];
  const varianten: { von: string; nach: string }[][] = [];
  kandidaten.forEach((c, i) => {
    varianten.push([]);
    if (!c.ok) { ablehnungen.push(c.ablehnung); return; }
    const falsch = pruefeKandidat(a, c.p);
    if (falsch) { ablehnungen.push(ersterFehler(a, c.befehle, probe, falsch)); return; }
    const versuch = structuredClone(u);
    const k = fuegeEin(versuch, a, c.p, PLAETZE[i + 1] ?? String(i + 2));
    if ('grund' in k) { ablehnungen.push(k); return; }
    const pdc = pdcZuLang(versuch);
    if (pdc !== null) { ablehnungen.push(kette(`no room for the candidate in the union: ${pdc}`)); return; }
    if (k.spuren.size) {
      const f = pruefeFehler(versuch);
      if (f !== null) { ablehnungen.push(kette(`no room for the instrument variant: ${f}`)); return; }
    }
    const x = bauePlatz(versuch, c.p, k);
    if (vergleiche(versuch, x).betrifft_wiedergabe) { ablehnungen.push(nein('the place model differs from the union in more than controls')); return; }
    const n = platzZeilen(versuch, x).length;
    if (n > MIX_ZEILEN_MAX) { ablehnungen.push(nein(`switching to this candidate writes ${n} rows, at most ${MIX_ZEILEN_MAX}`)); return; }
    u = versuch;
    varianten[i] = [...k.spuren].map(([von, nach]) => ({ von, nach }));
    ablehnungen.push(null);
    erlaubt.push({ i, p: c.p, k });
  });
  const modelle: (Projekt | null)[] = [structuredClone(u), ...kandidaten.map(() => null)];
  for (const e of erlaubt) modelle[e.i + 1] = bauePlatz(u, e.p, e.k);
  return { u, modelle, ablehnungen, strukturNeu: vergleiche(a, u).betrifft_wiedergabe, varianten };
}
