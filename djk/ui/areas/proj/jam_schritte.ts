// Wave 29 J1: the step map of a jam module, the same map and the same findings as the tool `schritte` gives for the streams (areas/live/schritte*.ts), computed
// from the notes of the tracks. The loop clip of every track with notes is one row: its pitches (or, on a kit track, its sounds) are the voices, the bars are
// the bars of the module (at most MAX_TAKTE), a looping clip repeats across them. Nothing is evaluated and nothing is written: the notes are the truth of what
// plays, whatever made them (a pattern, a hand, a take). Pure; the kit lookup is handed in so the tests need no kit folder.
import type { Projekt, Spur, MidiClip } from '../../project/model.ts';
import { jamLoopClip } from '../../project/jam_state.ts';
import { TROMMEL_KARTEN } from '../../project/trommel_map.ts';
import { modulLaenge } from '../../project/werkbank.ts';
import { baueKarte, karteAntwort, type Json, type Karte, type Onset, type StromEingabe, type Takt } from '../live/schritte.ts';
import { befundAntwort, befundeVon, befundHinweise } from '../live/schritte_befunde.ts';
import { taktBeats } from './szenen_bar.ts';

/** The answer stays under this many bytes of JSON (the order says 4 KB); what does not fit is left out and named under `gekuerzt`. */
export const JAM_SCHRITTE_BYTES = 3900;
/** The map shows at most this many bars of the module. */
export const MAX_TAKTE = 8;
export type KitKlaenge = (kit: string) => { note: number; name: string }[] | null;

const loopLaenge = (c: MidiClip): number | null => (typeof c.loop_beats === 'number' && c.loop_beats > 0 ? c.loop_beats : null);

/** The onsets of the clip in each of the `takte` bars of `proTakt` beats; `name` maps a MIDI note to the sound it plays (kit) or null (pitch). */
function takteVon(c: MidiClip, takte: number, proTakt: number, klang: ((ton: number) => string) | null): Takt[] {
  const l = loopLaenge(c);
  const aus: Takt[] = Array.from({ length: takte }, (_, k) => ({ zyklus: k, ereignisse: [] as Onset[] }));
  const ende = takte * proTakt;
  for (const n of c.noten) {
    const einmal = n.beat < c.laenge_beats ? [n.beat] : [];
    const von = l !== null && n.beat < l ? Array.from({ length: Math.ceil((ende - n.beat) / l) }, (_, i) => n.beat + i * l) : einmal;
    for (const b of von) {
      if (b < 0 || b >= ende - 1e-9) continue;
      const k = Math.floor(b / proTakt + 1e-9);
      aus[k].ereignisse.push({ pos: b - k * proTakt, s: klang ? klang(n.ton) : null, ton: klang ? null : n.ton });
    }
  }
  return aus;
}

/** A drum graph (drums-909, drums-808, drum-synth) picks its drum by the note number: the sound of a note, as a kit track names it (a hat is no low pitch). */
function trommelKlang(s: Spur): ((ton: number) => string) | null {
  const karte = s.geraet?.art === 'intern' && s.geraet.name === 'bk' ? TROMMEL_KARTEN[s.geraet.graph] : undefined;
  if (!karte) return null;
  const kurz = (n: string): string => (/kick/i.test(n) ? 'kick' : n === 'Low Tom' ? 'lt' : n.toLowerCase());
  return (ton) => { const k = karte.find((x) => x.ton === ton); return k ? kurz(k.name) : ton < 36 ? 'kick' : `note ${ton}`; };
}

const kickGraph = (s: Spur): boolean => s.geraet?.art === 'intern' && s.geraet.name === 'bk' && /kick/i.test(s.geraet.graph);

/**
 * The map of a module: one row per instrument track with notes in its loop clip, the track number as `strom`, the track's name as the name. null: the project
 * has no jam track at all. A track that rests or is muted (or is held back by another one's solo) is in the map and takes part in no finding.
 */
export function jamKarte(p: Projekt, kitKlaenge: KitKlaenge): Karte | null {
  const spuren = p.spuren.filter((s) => s.art === 'instrument' && jamLoopClip(s) !== null);
  if (spuren.length === 0) return null;
  const proTakt = taktBeats(p.taktart);
  const solo = spuren.some((s) => s.solo);
  let laengst = modulLaenge(p);
  for (const s of spuren) { const c = jamLoopClip(s)!; const l = loopLaenge(c); if (c.noten.length > 0 && l !== null) laengst = Math.max(laengst, l); }
  const takte = Math.min(MAX_TAKTE, Math.max(1, Math.round(modulLaenge(p) / proTakt), Math.ceil(laengst / proTakt - 1e-9)));
  const stroeme: StromEingabe[] = [];
  for (const s of spuren) {
    const c = jamLoopClip(s)!;
    if (c.noten.length === 0) continue;
    const kit = s.geraet?.art === 'intern' && s.geraet.name === 'kit' ? kitKlaenge(s.geraet.kit) : null;
    const klang = kit ? (ton: number): string => (kit.find((k) => k.note === ton)?.name ?? `note ${ton}`).replace(/:\d+$/, '') : trommelKlang(s);
    const ruht = c.ruht === true || s.mute || (solo && !s.solo);
    stroeme.push({ strom: s.nr, art: klang ? 'kit' : 'instrument', name: s.name, ...(kickGraph(s) ? { kick: true } : {}), kandidat: false, fader_db: s.fader_db,
      ...(!s.geraet ? { ohne_klang: true } : {}), ...(ruht ? { ruht: true } : {}), takte: takteVon(c, takte, proTakt, klang) });
  }
  return baueKarte({ takt: 1, takte, proTakt, stroeme, jam: true });
}

/**
 * What a pattern write on track `nr` of the candidate map says (wave 29 J2, J3): the findings the track takes part in as hints (at most three, the wording
 * of the stream write), the track's own row of the map and the findings as fields. A track without notes (silence, an empty pattern) or a resting one
 * takes part in nothing.
 */
export function jamPruefung(karte: Karte | null, nr: number, name: string): { hinweise: string[]; zeile: Json; befunde: Json } {
  const leer: Json = { strom: nr, spur: name, stimmen: [], einsaetze: 0 };
  if (!karte) return { hinweise: [], zeile: leer, befunde: {} };
  const b = befundeVon(karte, { strom: nr });
  const { hinweise: _h, ...fund } = befundAntwort(b);
  const zeile = (karteAntwort(karte).stroeme as Json[]).find((x) => x.strom === nr);
  return { hinweise: befundHinweise(b, 3), zeile: zeile ?? leer, befunde: fund };
}

const groesse = (j: Json): number => Buffer.byteLength(JSON.stringify(j));
type Stufe = [string, (j: Json) => void];
const kuerzeStimmen = (j: Json, n: number): void => {
  for (const s of (j.stroeme as Json[]) ?? []) if (Array.isArray(s.stimmen) && s.stimmen.length > n) s.stimmen = (s.stimmen as Json[]).slice(0, n);
};
const stimmenVon = (j: Json): Json[] => ((j.stroeme as Json[]) ?? []).flatMap((s) => (s.stimmen as Json[]) ?? []);
// from the least to the most valuable: what the other fields repeat goes first. A stage is named under `gekuerzt` only when it removed something.
const kuerzeListe = (j: Json, feld: string, n: number): void => { const l = j[feld]; if (Array.isArray(l) && l.length > n) j[feld] = l.slice(0, n); };
const STUFEN: Stufe[] = [
  ['je_takt', (j) => { for (const v of stimmenVon(j)) { delete v.je_takt; delete v.wechselt; } }],
  ['abseits', (j) => { for (const v of stimmenVon(j)) delete v.abseits; }],
  ['befunde', (j) => {
    kuerzeListe(j, 'tief_auf_tief', 6);
    const o = j.oben_dicht as { stimmen?: string[] } | undefined;
    if (o?.stimmen && o.stimmen.length > 6) o.stimmen = o.stimmen.slice(0, 6);
  }],
  ['ohne_loch', (j) => kuerzeListe(j, 'ohne_loch', 6)],
  ['schritte', (j) => { for (const v of stimmenVon(j)) { delete v.schritte; delete v.tiefe_schritte; } }],
  ['text', (j) => { delete j.text; }],
  ['tief_auf_tief', (j) => kuerzeListe(j, 'tief_auf_tief', 3)],
  ['ohne_loch', (j) => kuerzeListe(j, 'ohne_loch', 3)],
  ['stimmen', (j) => kuerzeStimmen(j, 3)],
  ['hinweise', (j) => kuerzeListe(j, 'hinweise', 2)],
  ['stimmen', (j) => kuerzeStimmen(j, 1)],
  ['hinweise', (j) => kuerzeListe(j, 'hinweise', 1)],
  ['ohne_loch', (j) => kuerzeListe(j, 'ohne_loch', 1)],
  ['stroeme', (j) => { j.stroeme = []; }],
];

/**
 * The answer of GET /proj/jam/schritte: the shape of the tool `schritte` (a track's entry also names `spur`), under JAM_SCHRITTE_BYTES as a whole. `kopf` (the
 * fields in front, `modul`) and `fuss` (the fields behind, `ausstehend`) belong to the answer and count against the limit, as does `gekuerzt` itself;
 * `gekuerzt` names the stages that removed something and no other.
 */
export function jamSchritteAntwort(karte: Karte | null, kopf: Json = {}, fuss: Json = {}): Json {
  if (!karte) {
    return { ...kopf, takt: 1, takte: 0, raster: 16, stroeme: [], gesamt: { einsaetze_je_takt: 0, belegte_16tel: 0, je_schritt: [] },
      text: 'no track of the module has notes yet',
      ...befundAntwort({ tief_auf_tief: [], ohne_loch: [] }), ...fuss };
  }
  const j: Json = { ...karteAntwort(karte), ...befundAntwort(befundeVon(karte)) };
  const weg: string[] = [];
  const ganz = (): Json => ({ ...kopf, ...j, ...(weg.length > 0 ? { gekuerzt: weg } : {}), ...fuss });
  for (const [name, kuerze] of STUFEN) {
    if (groesse(ganz()) < JAM_SCHRITTE_BYTES) break;
    const vor = groesse(j);
    kuerze(j);
    if (groesse(j) < vor && !weg.includes(name)) weg.push(name);
  }
  return ganz();
}
