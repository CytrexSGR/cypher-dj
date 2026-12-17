// Factory boxes (RAWLINE task 27b): a box is a workbench module that holds one machine. The factory sets are the factory presets of a machine voice
// (presets/factory/modular/<typ>-stimme-*.preset.json) with their pattern texts (<typ>-stimme-muster.txt, one set per `;; box <preset file stem>` line).
// This file only BUILDS the module projects (no folder, no route): the sound goes in as the preset apply plan of presets/apply.ts, the patterns as
// machine text (project/machine_text.ts), so no new format exists. MaschinenBereich.werkboxen writes them.
import fs from 'node:fs';
import path from 'node:path';
import { BefehlFehler, fuehreListeAus } from '../../project/commands.ts';
import type { Projekt } from '../../project/model.ts';
import { maschineAm } from './machine_am.ts';
import { delayReturn } from '../../project/machine_channel_anlegen.ts';
import { maschinenTextBefehle } from '../../project/machine_text.ts';
import { planeAnwendung } from '../../presets/apply.ts';
import { PresetSpeicher, WERK_VORGABE, werkOrdner } from '../../presets/store.ts';
import { TYP_WORT } from '../../project/machine_arrangement.ts';
import type { BefehlsKontext } from '../../project/machine_module.ts';

export const WERKBOX_TYPEN = ['rawline'] as const;
export type WerkboxTyp = (typeof WERKBOX_TYPEN)[number];

export interface WerkBox { stem: string; name: string; preset: ReturnType<PresetSpeicher['lies']>; text: string }

/** The factory boxes of `typ`, in file name order: the name is "<TYP> <preset name>". A preset without a pattern set makes no box (the check is a test). */
export function werkBoxen(typ: WerkboxTyp, werk: string = WERK_VORGABE): WerkBox[] {
  const ordner = path.join(werk, werkOrdner('baukasten'));
  const speicher = new PresetSpeicher({ werk });
  let sets: string;
  try { sets = fs.readFileSync(path.join(ordner, `${typ}-stimme-muster.txt`), 'utf8'); } catch { return []; }
  const texte = new Map<string, string>();
  for (const teil of sets.split(/^;; box /m).slice(1)) {
    const nl = teil.indexOf('\n');
    texte.set(teil.slice(0, nl).trim(), nl < 0 ? '' : teil.slice(nl + 1));
  }
  const aus: WerkBox[] = [];
  for (const f of fs.readdirSync(ordner).sort()) {
    const m = new RegExp(`^(${typ}-stimme-.+)\\.preset\\.json$`).exec(f);
    if (!m) continue;
    const text = texte.get(m[1]);
    if (text === undefined) continue;
    const preset = speicher.lies('werk', 'baukasten', m[1]);
    aus.push({ stem: m[1], name: `${TYP_WORT[typ] ?? typ} ${preset.name}`, preset, text });
  }
  return aus;
}

/** The workbench module project of one box: `leer` (a fresh module) gets the machine at place 1, the preset values on its track, the patterns in the
 *  cells 1..n and a loop over the first pattern. Throws a BefehlFehler or a plain Error when a part is refused (the caller writes nothing then). */
export function werkBoxProjekt(leer: Projekt, typ: WerkboxTyp, box: WerkBox, kontext: BefehlsKontext): Projekt {
  let p = fuehreListeAus(leer, [{ befehl: 'maschine_neu', platz: 1, typ }], kontext).projekt;
  const e = maschineAm(p, 1);
  if (!e || e.spuren.length === 0) throw new BefehlFehler('maschine_fehlt', `${box.name}: the machine was not made`);
  const id = `werk:baukasten/${box.stem}`;
  const plan = planeAnwendung({ id, name: box.preset.name, geraet: 'baukasten', ...(box.preset.graph ? { graph: box.preset.graph } : {}),
    werte: box.preset.werte },
    { art: 'spur', spur_id: e.spuren[0].id }, p);
  if (plan.weg !== 'proj') throw new BefehlFehler('argument_ungueltig', `${box.name}: the preset gives no project plan`);
  p = fuehreListeAus(p, plan.befehle, kontext).projekt;
  const t = maschinenTextBefehle(p, 1, box.text);
  if (!Array.isArray(t)) throw new BefehlFehler(t.grund, `${box.name}: ${t.text}`);
  p = fuehreListeAus(p, t, kontext).projekt;
  const z1 = maschineAm(p, 1)?.spuren[0]?.mzellen?.[0];
  const takte = Math.max(1, Math.ceil((z1?.laenge_beats ?? 4) / 4 - 1e-9));
  p = fuehreListeAus(p, [{ befehl: 'loop_setzen', an: true, von_beat: 0, bis_beat: takte * 4 }], kontext).projekt;
  // the voice has its own echo: the DELAY return that the new machine made stays unused (no send), so the box does not carry it (the strip makes it on demand)
  const delay = delayReturn(p, maschineAm(p, 1) ? p.gruppen!.find((g) => g.maschine)! : p.gruppen![0]);
  if (delay) p = fuehreListeAus(p, [{ befehl: 'return_loeschen', return_id: delay.id }], kontext).projekt;
  return p;
}
