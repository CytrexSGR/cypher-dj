// Field table file of a stream folder (spec regler-ueberall 2.1): `felder.json` beside strom1.js tells the generator which knob (graph stream) or which MIDI CC
// (Surge stream) each Strudel field of the text reaches: role names (drive, cutoff, reso ...), `k1`..`k64`, `surge.<param>`. It is the table of fields_table.mjs
// (felderVon), the page server writes it whenever the instrument of the stream is known or changes. A missing file or {"instrument": {"art": "keins"}} means every
// field stays deaf. `filterziel.json` of spec stromfilter ({art: bk|midi, felder: {cutoff, resonance}}) is read as an alias for one build and converted to a table.
// Re-read like harmonie.json (stream_run.mjs, generator.mjs). No imports of Strudel; the contract table only (ERZ_PARAMETER.regler / .cc).
import fs from 'node:fs';
import path from 'node:path';
import { ERZ_PARAMETER } from '../../contract/osc_addresses.ts';
import { feldZiel } from './fields_bekannt.mjs';

export const FELDER_DATEI = 'felder.json';
export const FILTERZIEL_ALIAS = 'filterziel.json';
export const MAX_STEUERUNGEN = 4;   // per event the core takes at most 4 instrument controls (INTERFACES 4.8, ERZ_CTL_MAX)
const ALT_FELDER = ['cutoff', 'resonance'];

const zahl = (x) => typeof x === 'number' && Number.isFinite(x);
function umrechnungOk(u) {
  if (!u || typeof u !== 'object') return false;
  if (u.art === 'position') return true;
  if (u.art === 'log') return zahl(u.min) && zahl(u.max) && u.min > 0 && u.max > u.min;
  if (u.art === 'linear') {
    const par = (p) => Array.isArray(p) && p.length === 2 && p.every(zahl);
    return par(u.von) && par(u.nach) && u.von[0] !== u.von[1];
  }
  return false;
}
const zeileOk = (graph, f) => !!f && typeof f === 'object' && umrechnungOk(f.umrechnung)
  && (graph ? Number.isInteger(f.knopf) && f.knopf >= 1 && f.knopf <= 64 : Number.isInteger(f.cc) && f.cc >= 0 && f.cc <= 127);

// the stromfilter shape {art: 'bk'|'midi'|'keins', felder: {cutoff?, resonance?}} as a table
function ausAlt(j) {
  if (j.art === 'keins') return { v: 1, instrument: { art: 'keins' }, felder: {} };
  if (j.art !== 'bk' && j.art !== 'midi') return null;
  const graph = j.art === 'bk';
  const felder = {};
  for (const n of ALT_FELDER) {
    const f = j.felder?.[n];
    if (!f || typeof f !== 'object' || !umrechnungOk(f.umrechnung)) continue;
    if (graph ? !(Number.isInteger(f.regler) && f.regler >= 1 && f.regler <= 64) : !(Number.isInteger(f.cc) && f.cc >= 0 && f.cc <= 127)) continue;
    felder[n] = graph ? { knopf: f.regler, umrechnung: f.umrechnung, genau: false } : { cc: f.cc, umrechnung: f.umrechnung, genau: false };
  }
  return graph
    ? { v: 1, instrument: { art: 'graph', id: typeof j.graph === 'string' ? j.graph : undefined }, felder, knoepfe: {} }
    : { v: 1, instrument: { art: 'surge', klang: typeof j.klang === 'string' ? j.klang : undefined }, felder, benannt: {} };
}

/** The valid shape of a parsed file as a table {v: 1, instrument: {art: 'graph'|'surge'|'keins', ...}, felder, knoepfe? | benannt?}, or null (rows that are invalid are left out). */
export function felderForm(j) {
  if (!j || typeof j !== 'object') return null;
  if (j.v === undefined && typeof j.art === 'string') return ausAlt(j);
  if (j.v !== 1 || !j.instrument || typeof j.instrument !== 'object') return null;
  const art = j.instrument.art;
  if (art === 'keins') return { v: 1, instrument: { art: 'keins' }, felder: {} };
  if (art !== 'graph' && art !== 'surge') return null;
  const graph = art === 'graph';
  const felder = {};
  if (j.felder && typeof j.felder === 'object') for (const [rolle, z] of Object.entries(j.felder)) if (zeileOk(graph, z)) felder[rolle] = { ...z };
  const t = { v: 1, instrument: { ...j.instrument }, felder };
  if (graph) t.knoepfe = j.knoepfe && typeof j.knoepfe === 'object' ? j.knoepfe : {};
  else {
    t.benannt = {};
    if (j.benannt && typeof j.benannt === 'object') for (const [p, b] of Object.entries(j.benannt)) if (Number.isInteger(b?.cc) && b.cc >= 0 && b.cc <= 127) t.benannt[p] = { ...b };
  }
  return t;
}

/** A table of either shape (a table, or the stromfilter mapping) as a table; null stays null. */
export const alsTabelle = (x) => (x && x.v === 1 ? x : felderForm(x));

function liesDatei(datei) {
  try { return { text: fs.readFileSync(datei, 'utf8') }; } catch (e) { return { enoent: e.code === 'ENOENT' }; }
}

/**
 * The table of a stream folder: felder.json, else the alias filterziel.json. Neither file -> null (no table, the file is gone on purpose).
 * Any other read error, broken JSON or an invalid shape -> `letztes` (keep the last good table).
 */
export function leseFelder(ordner, letztes = null) {
  let r = liesDatei(path.join(ordner, FELDER_DATEI));
  if (r.enoent) r = liesDatei(path.join(ordner, FILTERZIEL_ALIAS));
  if (r.enoent) return null;
  if (r.text === undefined) return letztes;
  try { return felderForm(JSON.parse(r.text)) ?? letztes; } catch { return letztes; }
}


/** position 0..1 of the table: log between min and max in Hz, linear von -> nach, or the position itself; clamped. */
export function umrechne(u, x) {
  const v = u.art === 'log'
    ? Math.log(x / u.min) / Math.log(u.max / u.min)
    : u.art === 'position' ? x
      : ((x - u.von[0]) / (u.von[1] - u.von[0])) * (u.nach[1] - u.nach[0]) + u.nach[0];
  return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : null;
}

/**
 * The tail pairs [code, value] of one event value for a stream with this table, in the order the fields first appear in the value (the order of the text),
 * and the names of the fields that came after the fourth pair (`ueber`: the core takes 4 controls, these are counted, not sent). Knob n = code 16 + n - 1,
 * CC c = code 128 + c with the value rounded to 7 bits. One pair per target: two names for the same knob give the first. Strudel names lpf and lpq cutoff and
 * resonance already.
 */
export function feldParameter(tabelle, wert) {
  const paare = [];
  const ueber = [];
  if (!tabelle || tabelle.instrument?.art === 'keins' || !wert || typeof wert !== 'object') return { paare, ueber };
  const gesehen = new Set();
  for (const name of Object.keys(wert)) {
    const z = feldZiel(tabelle, name);
    if (!z || wert[name] == null) continue;
    const code = z.knopf !== undefined ? ERZ_PARAMETER.regler + z.knopf - 1 : ERZ_PARAMETER.cc + z.cc;
    if (gesehen.has(code)) continue;
    const x = Number(wert[name]);
    if (!Number.isFinite(x)) continue;
    if (z.umrechnung.art === 'log' && !(x > 0)) continue;   // a log scale has no value for 0 or below: the field stays as the human's knob
    let v = umrechne(z.umrechnung, x);
    if (v === null) continue;
    if (z.cc !== undefined) v = Math.round(v * 127) / 127;
    gesehen.add(code);
    if (paare.length >= MAX_STEUERUNGEN) { ueber.push(name); continue; }
    paare.push([code, v]);
  }
  return { paare, ueber };
}
