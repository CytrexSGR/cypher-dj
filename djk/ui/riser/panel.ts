// The riser controls as a box schema (ADR 046 to 048): `riser/panel.json` is a panel whose one section is an instance of the base schema `vox_riser`;
// `riserPanel()` returns it with the element fields the library gives it (steps, role, prio, short, note), the same description a voice box carries.
// `riserTexte` says what a value means in words ("2.33 s", "8 x 1/16", the option labels), so an agent or a page reads the setting without knowing the scales.
import fs from 'node:fs';
import { beschreibePanel } from '../panel_schemata.ts';
import { echoWiederholungen, verbLaengeS, type Charakter, type Gefuehl, type RiserArt, type RiserEinstellung } from './model.ts';

const PANEL_DATEI = new URL('./panel.json', import.meta.url);
const GRAPH = 'vox-riser';

let beschrieben: Record<string, unknown> | undefined;
/** The described panel (read once). The caller gets a copy, so nothing can change the cached one. */
export function riserPanel(): Record<string, unknown> {
  beschrieben ??= beschreibePanel(JSON.parse(fs.readFileSync(PANEL_DATEI, 'utf8')) as Record<string, unknown>, GRAPH);
  return structuredClone(beschrieben);
}

export const ART_WORT: Record<RiserArt, string> = { verb: 'Pre-Verb', echo: 'Reverse Echo' };
export const CHARAKTER_WORT: Record<Charakter, string> = { voll: 'Full', eng: 'Narrow', breit: 'Wide' };
export const GEFUEHL_WORT: Record<Gefuehl, string> = { gerade: 'Straight', punktiert: 'Dotted', triole: 'Triplet' };
const GEFUEHL_ZUSATZ: Record<Gefuehl, string> = { gerade: '', punktiert: ' dotted', triole: ' triplet' };

/** The words of every element of a setting: the swell length of a Pre-Verb, the repeats of a Reverse Echo on its grid, the labels of the options. */
export function riserTexte(e: RiserEinstellung): Record<string, string> {
  const menge = e.art === 'verb' ? `${verbLaengeS(e.menge).toFixed(2)} s` : `${echoWiederholungen(e.menge)} \u00d7 ${e.raster}${GEFUEHL_ZUSATZ[e.gefuehl]}`;
  return {
    menge, art: ART_WORT[e.art], charakter: CHARAKTER_WORT[e.charakter], bewegung: e.bewegung ? 'On' : 'Off',
    raster: e.raster, gefuehl: GEFUEHL_WORT[e.gefuehl], mix: `${Math.round(e.mix * 100)} %`,
  };
}
