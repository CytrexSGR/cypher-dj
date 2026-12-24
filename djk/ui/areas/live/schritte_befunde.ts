// The findings on the step map (wave 26 V2), each with its numbers and a decision, never a refusal:
//   tief_auf_tief  steps where two low voices strike together (a bass on the kick; some styles do it on purpose, so the hint says what is the case). A stream
//                  whose fader is at or below LEISE_DB takes no part, except the one asked about or a candidate: that one is being prepared to be opened;
//   ohne_loch      a voice that strikes every step of the bar, in every bar of the map;
//   oben_dicht     the voices above the low end strike more than SCHWELLEN.oben_je_takt times per bar together, or SCHWELLEN.oben_je_schritt of them on one step.
// Pure: the input is the map of schritte.ts. A stream without an instrument (ohne_klang) cannot sound, so it takes part in no finding (wave 25 says it cannot).
import { LEISE_DB, hzVon, tonName, type Karte, type Stimme } from './schritte.ts';

/**
 * The two limits of oben_dicht. They come from ONE session (the third playing session of 2026-12-04: the human got tired of sixteen hats per bar with four more
 * layers on top; 28 hits per bar and four voices on one step were what that groove had), not from a survey. Change them here, nowhere else: the answer names
 * them under `schwellen` and the tests read them from here.
 */
export const SCHWELLEN = { oben_je_takt: 28, oben_je_schritt: 4 } as const;

export type TiefEintrag = { schritt: number; wer: string[]; gehalten?: string[]; takte?: number[] };
export type LochEintrag = { strom: number; name: string; schritte: number };
/**
 * einsaetze_je_takt, stimmen, dichte_schritte: the densest bar of the window (wave 26). Wave 31 S2 adds, only when they say something: for a window of several bars
 * `dichtester_takt` (its bar number) and, when some bar is over the limit, `takte_ueber` (the bars over it) and `andere_takte` (the least and the most hits of the
 * bars that are not over it); `zuerst_duennen` names the layer to thin first (the one written last) when the server knows it.
 */
export type ObenDicht = { einsaetze_je_takt: number; stimmen: string[]; dichte_schritte?: number[]; dichtester_takt?: number; takte_ueber?: number[]; andere_takte?: { von: number; bis: number }; zuerst_duennen?: string };
export type Befunde = { tief_auf_tief: TiefEintrag[]; ohne_loch: LochEintrag[]; oben_dicht?: ObenDicht };

// what the hints need and the public entries do not carry (kept beside them, not in them: the answer stays what the contract says)
type Intern = {
  beats: number;
  tief: { eintrag: TiefEintrag; stroeme: number[]; stimmen: Stimme[] }[];
  loch: { eintrag: LochEintrag; kit: boolean; bez: string }[];
  oben?: { schritt: number[]; erste: string[]; dichtest: string; kit: boolean; max: number; takte: number; jeTakt: number[]; takt0: number; ueber: number[]; zuerst?: { name: string; kit: boolean; trommeln: boolean } };
};
const intern = new WeakMap<Befunde, Intern>();

const strom = (s: string): string => s.replace(/^strom /, 'stream ');
const sortiert = (a: Stimme, b: Stimme): number => a.strom - b.strom || a.name.localeCompare(b.name);
// the kick first (the reading order of a clash is the kick and then what strikes with it), then by stream
const kickZuerst = (a: Stimme, b: Stimme): number => Number(b.rolle === 'kick') - Number(a.rolle === 'kick') || sortiert(a, b);

/**
 * A low voice at a step is named the way the map prints it: "strom 1 bd", "strom 2 g1 49 Hz"; a kick graph by its name (its note is no pitch to play).
 * `wer` names the voice without the step ("strom 1 bd"; a jam track: `track 2 "Bass"`, wave 29 J1) and `strom` the stream or track alone.
 */
function etikett(v: Stimme, schritt: number, takt: number, wer: (v: Stimme) => string, strom: (nr: number) => string): string {
  if (v.art === 'kit' || v.rolle === 'kick') return wer(v);
  const m = v.takte[takt].tief.get(schritt) ?? v.ton;
  return m === null || m === undefined ? wer(v) : `${strom(v.strom)} ${tonName(m)} ${hzVon(m)} Hz`;
}
// two low voices clash when they belong to different streams, or when a kick and a pitched low note share a stream; two low kit sounds of one stream do not
const stoesst = (a: Stimme, b: Stimme): boolean => a.strom !== b.strom || (a.rolle === 'kick' && b.ton !== null && b.art === 'instrument') || (b.rolle === 'kick' && a.ton !== null && a.art === 'instrument');

/**
 * The layer to thin first (wave 31 S2): of the streams that carry the dense bar, the one that was written last. The write that asks (`nur`) is the last write; failing it a
 * candidate (a pattern about to be written); failing that the newest write of the agent among them (a write of the human is nothing to thin, nor is a held stream).
 * null: nobody can be named (nothing is known about the writes). `trommeln`: another layer named is a kit, the drums that already play.
 */
function zuerstDuennen(karte: Karte, stimmen: Stimme[], nur: { strom: number } | undefined, wer: (v: Stimme) => string, nenne: (nr: number) => string): { label: string; dichtest: string; kit: boolean; trommeln: boolean } | null {
  const stroemeNr = [...new Set(stimmen.map((v) => v.strom))];
  const info = (nr: number) => karte.stroeme.find((x) => x.strom === nr);
  const neuester = (nrs: number[]): number | undefined => nrs.filter((nr) => info(nr)?.geschrieben !== undefined).sort((a, b) => info(b)!.geschrieben! - info(a)!.geschrieben!)[0];
  const kandidaten = stroemeNr.filter((nr) => info(nr)?.kandidat === true);
  const vomAgent = stroemeNr.filter((nr) => info(nr)?.von === 'cypher' && info(nr)?.auto_aus !== true);
  const nr = nur !== undefined && stroemeNr.includes(nur.strom) ? nur.strom : kandidaten.length > 0 ? (neuester(kandidaten) ?? kandidaten[0]) : neuester(vomAgent);
  if (nr === undefined) return null;
  const v = stimmen.find((x) => x.strom === nr)!;   // the densest voice of that stream (stimmen are sorted by hits)
  return { label: v.art === 'kit' ? nenne(nr) : wer(v), dichtest: v.name, kit: v.art === 'kit', trommeln: stimmen.some((x) => x.strom !== nr && x.art === 'kit') };
}

/**
 * The findings of a map. `nur.strom` keeps the findings that stream takes part in (the write of a pattern names only its own).
 * `openOnly`: the faders of the map are the whole story (a section of a track): a quiet stream takes part in no low clash, the asked one and candidates neither.
 */
export function befundeVon(karte: Karte, nur?: { strom: number }, opt: { openOnly?: boolean } = {}): Befunde {
  const stumm = new Set(karte.stroeme.filter((s) => s.ohne_klang || s.ruht).map((s) => s.strom));
  const leise = (s: { fader_db?: number } | undefined): boolean => s?.fader_db !== undefined && s.fader_db <= LEISE_DB;
  const quiet = new Set(karte.stroeme.filter((s) => leise(s) && (opt.openOnly === true || (s.strom !== nur?.strom && !s.kandidat))).map((s) => s.strom));
  const haelt = (nr: number): { fader?: number; auto: boolean } => { const s = karte.stroeme.find((x) => x.strom === nr); return { ...(leise(s) ? { fader: s!.fader_db } : {}), auto: s?.auto_aus === true }; };
  const hoerbar = karte.stimmen.filter((v) => !stumm.has(v.strom));
  // how a stream or a jam track is named in the findings: "strom 3" (hints say "stream 3"), a track as the module names it: track 2 "Bass"
  const nenne = (nr: number): string => (karte.jam ? `track ${nr} "${karte.stroeme.find((x) => x.strom === nr)?.name ?? nr}"` : `strom ${nr}`);
  // a jam voice that has the name of its track (compared without case) is said once: track 1 "Kick", not track 1 "Kick" kick; streams are unchanged
  const spurName = (nr: number): string => String(karte.stroeme.find((x) => x.strom === nr)?.name ?? nr).toLowerCase();
  const wer = (v: Stimme): string => (karte.jam && (v.art === 'instrument' || v.name.toLowerCase() === spurName(v.strom)) ? nenne(v.strom) : `${nenne(v.strom)} ${v.name}`);
  const beats = Math.round(karte.proTakt);

  // (a) low on low
  const nachSchlussel = new Map<string, { schritt: number; stimmen: Stimme[]; wer: string[]; takte: number[] }>();
  for (let k = 0; k < karte.takte; k++) {
    for (let s = 1; s <= karte.schritte; s++) {
      const tief = hoerbar.filter((v) => v.tief && !quiet.has(v.strom) && v.takte[k].tief.has(s));
      const dabei = tief.filter((v) => tief.some((w) => w !== v && stoesst(v, w))).sort(kickZuerst);
      if (dabei.length < 2) continue;
      const namen = dabei.map((v) => etikett(v, s, k, wer, nenne));
      const schl = `${s}|${namen.join('|')}`;
      const alt = nachSchlussel.get(schl);
      if (alt) alt.takte.push(karte.takt + k); else nachSchlussel.set(schl, { schritt: s, stimmen: dabei, wer: namen, takte: [karte.takt + k] });
    }
  }
  const tief = [...nachSchlussel.values()].sort((a, b) => a.schritt - b.schritt).filter((e) => nur === undefined || e.stimmen.some((v) => v.strom === nur.strom)).map((e) => {
    const gehalten = [...new Set(e.stimmen.map((v) => v.strom))].flatMap((nr) => { const h = haelt(nr); return [...(h.fader !== undefined ? [`${nenne(nr)}: fader at ${h.fader} dB`] : []), ...(h.auto ? [`${nenne(nr)}: AUTO held by the human`] : [])]; });
    const eintrag: TiefEintrag = { schritt: e.schritt, wer: e.wer, ...(gehalten.length > 0 ? { gehalten } : {}), ...(karte.takte > 1 && e.takte.length < karte.takte ? { takte: e.takte } : {}) };
    return { eintrag, stroeme: [...new Set(e.stimmen.map((v) => v.strom))], stimmen: e.stimmen };
  });

  // (b) no hole: every step of the bar, in every bar of the map
  const loch = hoerbar.filter((v) => v.takte.every((b) => b.schritte.length === karte.schritte) && (nur === undefined || v.strom === nur.strom))
    .sort(sortiert).map((v) => ({ eintrag: { strom: v.strom, name: v.name, schritte: karte.schritte }, kit: v.art === 'kit', bez: wer(v) }));

  // (c) dense above the low end: the densest bar decides the count, any bar can hold a step of four
  const oben = hoerbar.filter((v) => !v.tief);
  const jeTakt = Array.from({ length: karte.takte }, (_, k) => oben.reduce((a, v) => a + v.takte[k].schritte.length + v.takte[k].abseits.length, 0));
  const dichtest = Math.max(-1, ...jeTakt), dichtesterTakt = Math.max(0, jeTakt.indexOf(dichtest));
  const schritte4 = new Set<number>(); let max = 0; const erste: string[] = [];
  for (let k = 0; k < karte.takte; k++) {
    for (let s = 1; s <= karte.schritte; s++) {
      const hier = oben.filter((v) => v.takte[k].schritte.includes(s));
      if (hier.length >= SCHWELLEN.oben_je_schritt) { schritte4.add(s); max = Math.max(max, hier.length); if (erste.length === 0) erste.push(...hier.map((v) => wer(v))); }
    }
  }
  const zu = dichtest > SCHWELLEN.oben_je_takt;
  let obenDicht: ObenDicht | undefined, obenIntern: Intern['oben'];
  if ((zu || schritte4.size > 0) && (nur === undefined || oben.some((v) => v.strom === nur.strom))) {
    const anzahl = (v: Stimme): number => v.takte[dichtesterTakt].schritte.length + v.takte[dichtesterTakt].abseits.length;
    const stimmen = oben.filter((v) => anzahl(v) > 0).sort((a, b) => anzahl(b) - anzahl(a));   // stable: equal counts keep the order of the map
    // wave 31 S2: the bars over the limit and what the others carry (a window of one bar has nothing to compare)
    const ueber = jeTakt.flatMap((n, k) => (n > SCHWELLEN.oben_je_takt ? [k] : []));
    const andere = jeTakt.filter((n) => n <= SCHWELLEN.oben_je_takt);
    const mehrere = karte.takte > 1;
    const zuerst = zuerstDuennen(karte, stimmen, nur, wer, nenne);
    obenDicht = { einsaetze_je_takt: dichtest, stimmen: stimmen.map((v) => `${wer(v)} ${anzahl(v)}`), ...(schritte4.size > 0 ? { dichte_schritte: [...schritte4].sort((a, b) => a - b) } : {}),
      ...(mehrere ? { dichtester_takt: karte.takt + dichtesterTakt } : {}), ...(mehrere && ueber.length > 0 ? { takte_ueber: ueber.map((k) => karte.takt + k) } : {}),
      ...(mehrere && ueber.length > 0 && andere.length > 0 ? { andere_takte: { von: Math.min(...andere), bis: Math.max(...andere) } } : {}), ...(zuerst ? { zuerst_duennen: zuerst.label } : {}) };
    obenIntern = { schritt: [...schritte4].sort((a, b) => a - b), erste, dichtest: stimmen[0]?.name ?? 'x', kit: stimmen[0]?.art === 'kit', max, takte: karte.takte, jeTakt, takt0: karte.takt, ueber,
      ...(zuerst ? { zuerst: { name: zuerst.dichtest, kit: zuerst.kit, trommeln: zuerst.trommeln } } : {}) };
  }
  const b: Befunde = { tief_auf_tief: tief.map((t) => t.eintrag), ohne_loch: loch.map((l) => l.eintrag), ...(obenDicht ? { oben_dicht: obenDicht } : {}) };
  intern.set(b, { beats, tief, loch, ...(obenIntern ? { oben: obenIntern } : {}) });
  return b;
}

const liste = (xs: number[]): string => (xs.length === 1 ? `step ${xs[0]}` : `steps ${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const loechrig = (nm: string, kit: boolean, beats: number): string => { const n = kit ? nm : 'x'; return `[${n} ${n} ${n} ~]*${beats}`; };

/** The hints of the findings, the most urgent first, at most `max`: low on low, then dense, then no hole. Each names its numbers and says what to do. */
export function befundHinweise(b: Befunde, max: number): string[] {
  const i = intern.get(b);
  if (!i || max <= 0) return [];
  const aus: string[] = [];
  // low on low: one hint per pair of voices, all its steps together
  const gruppen = new Map<string, { schritte: number[]; e: TiefEintrag }>();
  for (const t of i.tief) { const g = gruppen.get(t.eintrag.wer.join('|')); if (g) g.schritte.push(t.eintrag.schritt); else gruppen.set(t.eintrag.wer.join('|'), { schritte: [t.eintrag.schritt], e: t.eintrag }); }
  for (const g of gruppen.values()) {
    const gehalten = new Map<string, string[]>();
    for (const h of g.e.gehalten ?? []) { const m = /^(.*?): (fader at .*|AUTO held by the human)$/.exec(h); if (m) gehalten.set(m[1], [...(gehalten.get(m[1]) ?? []), m[2]]); }
    const held = [...gehalten.entries()].map(([wer, was]) => `${strom(wer)} is held (${was.join(', ')}): it clashes the moment it sounds.`).join(' ');
    aus.push(`Low hits together on ${liste(g.schritte)}: ${g.e.wer.map(strom).join(' and ')}. Move the note off ${g.schritte.length === 1 ? 'that step' : 'those steps'} or raise it to c3 or above; reach for the EQ only after the steps are clean `
      + `(a bass on the kick is deliberate in some styles, then leave it).${held ? ` ${held}` : ''}`);
  }
  if (b.oben_dicht && i.oben) {
    const o = b.oben_dicht, ob = i.oben;
    const teile: string[] = [];
    const voices = o.stimmen.map(strom).join(', ');
    const ueber = ob.ueber.length;
    if (o.einsaetze_je_takt > SCHWELLEN.oben_je_takt) {
      const nr = (k: number): number => ob.takt0 + k;
      const rest = ob.jeTakt.filter((n) => n <= SCHWELLEN.oben_je_takt);
      const spanne = (xs: number[]): string => (Math.min(...xs) === Math.max(...xs) ? `${xs[0]}` : `${Math.min(...xs)} to ${Math.max(...xs)}`);
      if (ob.takte === 1 || (ueber === ob.takte && new Set(ob.jeTakt).size === 1)) teile.push(`${o.einsaetze_je_takt} hits per bar above the low end (limit ${SCHWELLEN.oben_je_takt}): ${voices}.`);
      else if (ueber === ob.takte) teile.push(`Every bar of the ${ob.takte} is over the limit of ${SCHWELLEN.oben_je_takt} (${spanne(ob.jeTakt)} hits above the low end): ${voices}.`);
      else if (ueber === 1) {
        const k = ob.ueber[0];
        teile.push(`Bar ${nr(k)} (${k + 1} of ${ob.takte}) has ${ob.jeTakt[k]} hits above the low end against ${SCHWELLEN.oben_je_takt}, the other bars ${spanne(rest)}: ${voices}. A fill bar may be dense on purpose; leave it if it is one.`);
      } else {
        const bars = ob.ueber.map(nr).map(String);
        teile.push(`Bars ${bars.slice(0, -1).join(', ')} and ${bars[bars.length - 1]} of ${ob.takte} have ${spanne(ob.ueber.map((k) => ob.jeTakt[k]))} hits above the low end against ${SCHWELLEN.oben_je_takt}, the other bars ${spanne(rest)}: ${voices}.`);
      }
    }
    if (ob.schritt.length > 0) teile.push(`${ob.max} voices strike ${liste(ob.schritt)} together: ${ob.erste.join(', ')}.`);
    const duenn = ob.zuerst
      ? `Thin ${strom(o.zuerst_duennen ?? '')} first, the layer written last (one hole per beat, ${loechrig(ob.zuerst.name, ob.zuerst.kit, i.beats)}); ${ob.zuerst.trommeln ? 'leave the drums that already play; ' : ''}do not filter.`
      : `Thin it: one hole per beat in the densest layer (${loechrig(ob.dichtest, ob.kit, i.beats)}), then the thinnest layer down; do not filter.`;
    aus.push(`${teile.join(' ')} ${duenn}`);
  }
  for (const l of i.loch) {
    const bez = strom(l.bez);
    aus.push(`${bez[0].toUpperCase()}${bez.slice(1)} strikes all ${l.eintrag.schritte} steps of the bar, no hole. Leave one hole per beat (${loechrig(l.eintrag.name, l.kit, i.beats)}) and keep its other hits.`);
  }
  return aus.slice(0, max);
}

/** The findings as answer fields: only what says something, and the two limits. */
export function befundAntwort(b: Befunde): Record<string, unknown> {
  const hinweise = befundHinweise(b, 3);
  return { ...(b.tief_auf_tief.length > 0 ? { tief_auf_tief: b.tief_auf_tief } : {}), ...(b.ohne_loch.length > 0 ? { ohne_loch: b.ohne_loch } : {}),
    ...(b.oben_dicht ? { oben_dicht: b.oben_dicht } : {}), schwellen: { oben_dicht_je_takt: SCHWELLEN.oben_je_takt, oben_dicht_je_schritt: SCHWELLEN.oben_je_schritt },
    ...(hinweise.length > 0 ? { hinweise } : {}) };
}
