// Controller presets, the pure part: a preset (or the default bank) of a device model plus a base becomes learn entries. A control is found by its
// catalogue name (catalog.ts), its number comes from the catalogue and its channel is 0 (any channel), so the same preset works whichever port,
// program or custom mode sends it. Nothing here touches
// a file or the kern. Entries that cannot be resolved are skipped and listed with a reason:
//   regler_unbekannt  the device has no control of that name
//   ziel_ungueltig    the target is not assignable (a knob outside 1..64, a track slot above 8, an unknown path) or has no value for this kind of control
//   doppelt           the control appeared before in the same preset
//   ziel_vergeben     the target is already taken (by another entry of the preset or by a place resolved before this one)
import type { Regler } from './catalog.ts';
import { KATALOG } from './catalog.ts';
import { eintragsArt, zielArt } from '../learn/targets.ts';
import type { Neu } from '../learn/store.ts';
import type { ControllerPresets, InstrumentEintrag, InstrumentPreset, Preset } from './preset_store.ts';

export interface Uebersprungen { regler: string; grund: 'regler_unbekannt' | 'ziel_ungueltig' | 'doppelt' | 'ziel_vergeben' }
export interface Aufgeloest { eintraege: Neu[]; uebersprungen: Uebersprungen[] }

const reglerVon = (modell: string): readonly Regler[] => KATALOG.find((k) => k.id === modell)?.regler ?? [];

const knoepfeVon = (modell: string): readonly Regler[] => reglerVon(modell).filter((r) => r.art === 'knob').sort((a, b) => a.zeile - b.zeile || a.spalte - b.spalte);
const ENC = /^Enc ([1-9][0-9]?)$/;

/**
 * The preset of `quelle` (a model with factory presets, the Launch Control 3) as a preset of `modell`: `Enc n` becomes the n-th knob of `modell` (Launchkey: `Knob n`),
 * for n up to the number of its knobs; everything else (buttons, encoders beyond) is dropped. Programs and pages keep their names, order and page, so the program
 * that Page steps on the LC3 is the same one the Launchkey follows. The target and the knob number stay as the original has them.
 */
export function leihe(preset: InstrumentPreset, modell: string): InstrumentPreset {
  const knoepfe = knoepfeVon(modell);
  const um = (l: InstrumentEintrag[]): InstrumentEintrag[] => l.flatMap((z) => {
    const m = ENC.exec(z.regler), r = m ? knoepfe[Number(m[1]) - 1] : undefined;
    return r ? [{ regler: r.name, knopf: z.knopf }] : [];
  });
  return {
    ...preset, modell, eintraege: um(preset.eintraege),
    ...(preset.seiten ? { seiten: Object.fromEntries(Object.entries(preset.seiten).map(([id, l]) => [id, um(l)])) } : {}),
    ...(preset.programme ? { programme: preset.programme.map((p) => ({ ...p, eintraege: um(p.eintraege) })) } : {}),
  };
}

const TAKT_STIMME = 'takt-stimme';

/**
 * The instrument preset of (model, graph), as `ControllerPresets.findeInstrument` gives it; a model that has none of its own and names a `leiht_von` model in the
 * catalogue gets that model's preset of the graph through `leihe` (id `leih:<id of the lent preset>`). Null when neither has one: the caller takes the bank.
 */
export function findePreset(presets: ControllerPresets, modell: string, graphName: string): { id: string; herkunft: 'werk' | 'nutzer'; preset: InstrumentPreset } | null {
  const graph = /^tk-/.test(graphName) ? TAKT_STIMME : graphName;   // a TAKT track with a sample graph (tk-<cutid>) has the takt voice panel, like the housing (bar.js panelNameVon)
  const eigen = presets.findeInstrument(modell, graph);
  if (eigen) return eigen;
  const von = KATALOG.find((k) => k.id === modell)?.leiht_von;
  const fremd = von ? presets.findeInstrument(von, graph) : null;
  return fremd ? { id: `leih:${fremd.id}`, herkunft: fremd.herkunft, preset: leihe(fremd.preset, modell) } : null;
}

/** The learn entry of a control on a target, or null when the control cannot drive the target. */
function eintrag(r: Regler, pfad: string, daw: boolean, stufen?: number): Neu | null {
  const art = zielArt(pfad);
  // Channel 0: any channel (core mapping, `kanal: 0`). Which channel a device sends on depends on its state (LPD8 program 1..4 = channel 1..4, the
  // custom mode of a Launch Control, its DAW port), and a place is one device on its own port, so a preset does not pin it. `daw` is kept for callers.
  void daw;
  const kanal = 0;
  // a button or pad with `stufen` on a continuous target steps it (a selector of the panel); without `stufen` it has no way to drive one
  if (art === 'regler' && r.art !== 'knob') return stufen === undefined ? null : { pfad, kanal, nr: r.nr, ...(r.typ === 'note' ? { typ: 'note' as const } : {}), art: 'taste', stufen };
  const e = art === null ? null : eintragsArt(art, r.typ);
  if (e === null) return null;
  return { pfad, kanal, nr: r.nr, ...(r.typ === 'note' ? { typ: 'note' as const } : {}), ...(e === 'taste' ? { art: 'taste' as const } : {}) };
}

/**
 * The learn entries of a control on a target. A control of a device with banks (LPD8: four programs, each on its own MIDI channel with its own pad notes, catalog.ts
 * `baenke`) that is a note (a pad) gets one entry per bank: that bank's note of this pad on that bank's channel, all on the same target, so the pad drives its target
 * in every program. A knob sends the same CC in every program and stays one entry on any channel. A model without banks, and a bank without a note list, give the
 * single entry of `eintrag`.
 */
function eintraegeVon(modell: string, r: Regler, pfad: string, daw: boolean, stufen?: number): Neu[] | null {
  const e = eintrag(r, pfad, daw, stufen);
  if (e === null) return null;
  const g = KATALOG.find((k) => k.id === modell);
  if (e.typ !== 'note' || !g?.baenke?.length || !g.regler) return [e];
  const stelle = g.regler.filter((x) => x.typ === 'note').findIndex((x) => x.name === r.name);
  const je: Neu[] = [];
  for (const b of g.baenke) {
    const nr = b.noten?.[stelle];
    if (stelle >= 0 && nr !== undefined) je.push({ ...e, kanal: b.kanal, nr });
  }
  return je.length > 0 ? je : [e];
}

/**
 * Resolve a preset. An `instrument` preset needs the base of the focus ("erz/5/bk/", "spur/3/bk/"); with a null base every entry is skipped as
 * ziel_ungueltig. A `fest` preset ignores the base. `ausser`: targets that are not available (given to another place before). `daw`: the place
 * reads the DAW port of the device. `seite`: the page of the synth's panel that is in front (instrument presets with `seiten`). `pfadVon`: the row of knob n
 * when the base is no prefix of it (an effect stage or a strip in front, vorn_lines.ts); null: the knob drives nothing here.
 */
export function loese(preset: Preset, basis: string | null, ausser: ReadonlySet<string> = new Set(), daw = false, seite: string | null = null,
  programm: number | null = null, pfadVon?: (knopf: number) => string | null): Aufgeloest {
  const regler = reglerVon(preset.modell);
  const eintraege: Neu[] = [], uebersprungen: Uebersprungen[] = [];
  const gesehen = new Set<string>(), vergeben = new Set<string>(ausser);
  // the page of the panel that is in front picks its own entries of an instrument preset, when the preset has some for it
  // and a preset with programs gives the entries of the program in front (`programm`, 0-based), whatever the page
  const prog = preset.art === 'instrument' && programm !== null ? preset.programme?.[programm] : undefined;
  const liste = prog ? prog.eintraege : preset.art === 'instrument' && seite !== null && preset.seiten?.[seite] ? preset.seiten[seite] : preset.eintraege;
  for (const z of liste) {
    const r = regler.find((x) => x.name === z.regler);
    if (!r) { uebersprungen.push({ regler: z.regler, grund: 'regler_unbekannt' }); continue; }
    if (gesehen.has(z.regler)) { uebersprungen.push({ regler: z.regler, grund: 'doppelt' }); continue; }
    gesehen.add(z.regler);
    const pfad = 'knopf' in z ? (pfadVon ? pfadVon(z.knopf) : basis === null ? null : `${basis}${z.knopf}`) : z.pfad;
    const es = pfad === null ? null : eintraegeVon(preset.modell, r, pfad, daw, 'knopf' in z ? z.stufen : undefined);
    if (!es) { uebersprungen.push({ regler: z.regler, grund: 'ziel_ungueltig' }); continue; }
    if (vergeben.has(es[0].pfad)) { uebersprungen.push({ regler: z.regler, grund: 'ziel_vergeben' }); continue; }
    vergeben.add(es[0].pfad);
    eintraege.push(...es);
  }
  return { eintraege, uebersprungen };
}

/** The default bank: the knobs of the device in layout order (row by row) on knob 1, 2, 3 ... of the base. Buttons and pads are not part of it. */
export function bank(modell: string, basis: string, ausser: ReadonlySet<string> = new Set(), daw = false): Aufgeloest {
  const knoepfe = reglerVon(modell).filter((r) => r.art === 'knob').sort((a, b) => a.zeile - b.zeile || a.spalte - b.spalte);
  return loese({ schema: 1, name: 'bank', modell, art: 'instrument', graph: 'bank', eintraege: knoepfe.map((r, i) => ({ regler: r.name, knopf: i + 1 })) }, basis, ausser, daw);
}

/** The macro group: the controls `makro_knoepfe` of the model, in order, on the rack macros rack/<slot>/m1..m4. A model without the list gives none. */
export function makroGruppe(modell: string, slot: number, ausser: ReadonlySet<string> = new Set(), daw = false): Aufgeloest {
  const namen = KATALOG.find((k) => k.id === modell)?.makro_knoepfe ?? [];
  const eintraege: Neu[] = [], uebersprungen: Uebersprungen[] = [];
  namen.forEach((n, i) => {
    const r = reglerVon(modell).find((x) => x.name === n);
    if (!r) { uebersprungen.push({ regler: n, grund: 'regler_unbekannt' }); return; }
    const pfad = `rack/${slot}/m${i + 1}`;
    const e = eintrag(r, pfad, daw);
    if (!e) { uebersprungen.push({ regler: n, grund: 'ziel_ungueltig' }); return; }
    if (ausser.has(pfad)) { uebersprungen.push({ regler: n, grund: 'ziel_vergeben' }); return; }
    eintraege.push(e);
  });
  return { eintraege, uebersprungen };
}

/** A stage in front: the knobs of the device in layout order (as `bank`) on the rows of `zeilen`, knob n on row n; knobs beyond the rows drive nothing. */
export function vornBank(modell: string, zeilen: readonly string[], ausser: ReadonlySet<string> = new Set(), daw = false): Aufgeloest {
  const knoepfe = reglerVon(modell).filter((r) => r.art === 'knob').sort((a, b) => a.zeile - b.zeile || a.spalte - b.spalte).slice(0, zeilen.length);
  return loese({ schema: 1, name: 'vorn', modell, art: 'fest', eintraege: knoepfe.map((r, i) => ({ regler: r.name, pfad: zeilen[i] })) }, null, ausser, daw);
}
