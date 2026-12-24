// Ablage des Strudel-Musters mit Prüfung (Plan 2026-09-27-djk-strudel-feld, Spec E5/E6). Lesen, AUTO-Schalter und Status liegen
// in pattern_state.mjs (ohne Strudel), hier kommt nur das Schreiben dazu, das kompiliere und damit Strudel braucht.
import fs from 'node:fs';
import path from 'node:path';
import { kompiliere } from './compile.mjs';
import { queryError } from './pattern_ereignisse.mjs';
import { atomar } from './pattern_state.mjs';

export { leseMusterStand, leseVersatz, schreibeStatus, setzeAutonom, autonomAn } from './pattern_state.mjs';

// A stop writes `silence`; the text that played before is kept as `gehalten` next to it, so the page shows it again in the field
// and PLAY brings it back (Andreas 2026-12-18: a stop by Cypher must leave the text like the STOP button does). A second silence
// keeps the text of the first; any other text drops it.
function gehaltenBeiStille(ordner, text) {
  if (String(text).trim() !== 'silence') return null;
  let alt = null, von = null;
  try { alt = fs.readFileSync(path.join(ordner, 'strom1.js'), 'utf8').trim(); } catch { /* no pattern yet */ }
  if (alt && alt !== 'silence') return alt;
  try { von = JSON.parse(fs.readFileSync(path.join(ordner, 'strom1.von.json'), 'utf8')); } catch { /* none */ }
  return typeof von?.gehalten === 'string' && von.gehalten !== '' ? von.gehalten : null;
}

// darf(): nach dem Kompilieren, direkt vor dem Schreiben gefragt (Review F7: AUTO kann während des Prüfens ausgehen).
export function schreibeMuster(ordner, text, von, zeit = Date.now(), darf = () => true, versatz = 0, bezeichnung = null) {
  if (!Number.isInteger(versatz)) return { fehler: 'versatz must be an integer (cycles)' };
  if (bezeichnung !== null && !(typeof bezeichnung === 'string' && bezeichnung.length >= 1 && bezeichnung.length <= 60)) return { fehler: 'bezeichnung must be a string of 1..60 characters' };
  const r = kompiliere(text);
  if (r.fehler) return { fehler: r.fehler };
  const spaet = queryError(r.muster, text);   // an error Strudel only logs when the pattern is queried: not a write with a hint
  if (spaet) return { fehler: spaet };
  if (!darf()) return { abgewiesen: true };
  fs.mkdirSync(ordner, { recursive: true });
  const gehalten = gehaltenBeiStille(ordner, text);
  atomar(path.join(ordner, 'strom1.von.json'), JSON.stringify({ von, zeit, ...(versatz ? { versatz } : {}), ...(bezeichnung !== null ? { bezeichnung } : {}), ...(gehalten !== null ? { gehalten } : {}) }));
  atomar(path.join(ordner, 'strom1.js'), `${String(text).trim()}\n`);   // zuletzt: der Erzeuger sieht nur Fertiges
  return { ok: true };
}
