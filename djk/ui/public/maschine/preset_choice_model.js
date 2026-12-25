// Preset chooser of a machine housing (preset_choice.js): the pure rules, no DOM and no network (tests/machine_preset_choice.test.mjs).
// A machine track is a project track whose device is a Cypher Modular voice (`bk`, one graph) or an RB-338. A preset belongs to the track when the
// device kind matches and, for a voice, the graph of the preset equals the graph of the track (the server refuses a sound of another graph on a machine track).
// Applying is the server's plan (POST /presets/anwenden {id, ziel: {art: 'spur', spur_id}}) sent as ONE POST /maschine/befehle: the device change
// (`spur_aendern`) and the cell kits (`maschine_zelle_setzen`) of the patterns that sound, so a launched pattern does not bring the old knobs back.
import { presetNutzlast } from '../production/preset_target.js';
import { setzeKit } from './bar_model.js';

const EPS = 0.005;   // knob positions closer than this count as equal (the preset files carry 5 decimals, the live write 1/127 steps)

/** The kind of a machine track as the presets know it: {geraet: 'baukasten', graph} for a voice, {geraet: 'rb338'}, or null (no instrument device). */
export function presetArt(spur) {
  const g = spur?.geraet;
  if (g?.art !== 'intern') return null;
  if (g.name === 'bk' && typeof g.graph === 'string' && g.graph) return { geraet: 'baukasten', graph: g.graph };
  if (g.name === 'rb338') return { geraet: 'rb338' };
  return null;
}

/** The rows of GET /presets that fit the track, factory first then user presets, each by name: [{id, name, herkunft}]. */
export function presetZeilen(liste, spur) {
  const art = presetArt(spur);
  if (!art || !Array.isArray(liste)) return [];
  const zeilen = [];
  for (const e of liste) {
    if (e?.fehler || e?.geraet !== art.geraet || (art.graph !== undefined && e.graph !== art.graph)) continue;
    const n = presetNutzlast(e);
    if (n) zeilen.push({ id: n.id, name: n.name, herkunft: e.herkunft });
  }
  const rang = (z) => (z.herkunft === 'werk' ? 0 : 1);
  return zeilen.sort((a, b) => rang(a) - rang(b) || a.name.localeCompare(b.name, 'en'));
}

/** The knob name a preset value has on the track: baukasten `knob7` -> `k7`; an RB-338 name stays. */
export const knopfName = (name) => { const m = /^knob([1-9][0-9]?)$/.exec(name); return m ? `k${m[1]}` : name; };

/** The preset id the track carries (set by an apply), or null. */
export const aktuelleId = (spur) => (typeof spur?.geraet?.preset === 'string' && spur.geraet.preset ? spur.geraet.preset : null);

/** The values a preset sets on the track, as the plan computed them: {knob: position} for the names the preset names (a plan answer + the preset's werte). */
export function sollWerte(plan, presetWerte) {
  const sa = (plan?.befehle ?? []).find((b) => b?.befehl === 'spur_aendern');
  const param = sa?.geraet?.parameter ?? {};
  const aus = {};
  for (const name of Object.keys(presetWerte ?? {})) {
    const k = knopfName(name);
    if (typeof param[k] === 'number') aus[k] = param[k];
  }
  return aus;
}

/** True when a knob the preset sets sounds differently now (`werte` = the stand's values of the track: live value over device value). */
export function geaendert(soll, werte) {
  for (const [k, v] of Object.entries(soll ?? {})) {
    const jetzt = werte?.[k];
    if (typeof jetzt === 'number' && Math.abs(jetzt - v) > EPS) return true;
  }
  return false;
}

/**
 * The command list of ONE write: the plan's `spur_aendern` plus, for every pattern in `slots` that holds a cell, the cell with the preset's knobs in its kit
 * (the notes and the other kit values stay). A slot without a cell gets nothing: a preset does not create patterns. null when the plan has no device change.
 * `grund` ({k<n>: default}, a face with locks): the lane of a locked knob holds a value for every step; the steps that stand at the old sound go with the preset.
 */
export function planZuBefehle(plan, spur, slots, presetWerte, grund = null) {
  const befehle = (plan?.befehle ?? []).filter((b) => b?.befehl === 'spur_aendern');
  if (befehle.length === 0) return null;
  const kit = sollWerte(plan, presetWerte);
  const aus = [...befehle];
  for (const slot of new Set(slots.filter((s) => Number.isInteger(s) && s >= 1 && s <= 16))) {
    const z = spur?.mzellen?.[slot - 1];
    if (!z) continue;
    let zelle = z;
    if (grund) {
      for (const [k, wert] of Object.entries(kit)) if (/^k\d+$/.test(k)) zelle = setzeKit(zelle, Number(k.slice(1)), wert, spur.geraet?.parameter?.[k] ?? grund[k]);
    }
    aus.push({ befehl: 'maschine_zelle_setzen', spur_id: spur.id, slot, zelle: { ...zelle, regler: { ...(zelle.regler ?? {}), ...kit } } });
  }
  return aus;
}

/** The `werte` of a new voice preset from the values that sound: k1..k64 -> knob1..knob64 (numbers only). {} when nothing is there. */
export function speicherWerte(werte) {
  const aus = {};
  for (const [k, v] of Object.entries(werte ?? {})) {
    const m = /^k([1-9][0-9]?)$/.exec(k);
    if (m && Number(m[1]) <= 64 && typeof v === 'number' && Number.isFinite(v)) aus[`knob${m[1]}`] = Math.round(v * 1e5) / 1e5;
  }
  return aus;
}

/** The body of POST /presets for a voice preset: the description comes from a preset of the same voice (the vocabulary is the server's), the text says where it was made. */
export function speicherKoerper(name, art, werte, beschreibung) {
  if (!art?.graph || !beschreibung) return null;
  const w = speicherWerte(werte);
  if (Object.keys(w).length === 0) return null;
  return { name, geraet: 'baukasten', graph: art.graph, werte: w, beschreibung: { ...beschreibung, text: 'Saved from the machine housing.' }, tags: [art.graph] };
}
