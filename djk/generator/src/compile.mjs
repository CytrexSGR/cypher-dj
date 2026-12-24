// Mustertext → { muster } oder { fehler: 'Line N: …' } (Plan 2026-09-27). Ein Strudel-Ausdruck, darf über mehrere
// Zeilen gehen. Syntax prüft acorn (mit Zeile), dann wird der Ausdruck mit dem Strudel-Scope ausgewertet und einmal
// abgefragt, damit auch Fehler der Mini-Notation hier und nicht erst im Takt auffallen.
import { SCOPE, SCOPE_NAMEN, acorn, setzeAnker } from './strudel.mjs';

// Where in the pattern a thrown error sits, from the stack: the text is the body of a new Function, so <anonymous>:4 is its first line (2 header lines and
// 'return ('). null when the stack names no place in it.
export function errorPlace(e, source) {
  const m = /<anonymous>:(\d+):(\d+)/.exec(String(e?.stack ?? ''));
  return m ? { line: Math.min(source.split('\n').length, Math.max(1, Number(m[1]) - 3)), column: Number(m[2]) } : null;
}

// anker: the cycle in which this pattern starts to apply (switch beat / beats per bar); time zero of .rein(n) / .raus(n), also ANKER in the scope.
export function kompiliere(text, { anker = 0 } = {}) {
  const quelle = String(text ?? '').trim();
  if (!quelle) return { fehler: 'Line 1: empty pattern' };
  try {
    acorn.parse(`(\n${quelle}\n)`, { ecmaVersion: 2022 });   // Zeile 1 des Musters ist Zeile 2 hier
  } catch (e) {
    const zeile = Math.min(quelle.split('\n').length, Math.max(1, (e.loc?.line ?? 2) - 1));  // Fehler am Ende: letzte Zeile
    return { fehler: `Line ${zeile}: ${String(e.message).replace(/ \(\d+:\d+\)$/, '')}` };
  }
  let m;
  try {
    setzeAnker(anker);
    m = new Function(...SCOPE_NAMEN, `"use strict"; return (\n${quelle}\n);`)(...SCOPE_NAMEN.map((k) => (k === 'ANKER' ? anker : SCOPE[k])));
    if (!m || typeof m.queryArc !== 'function') return { fehler: 'Line 1: not a Strudel pattern (queryArc is missing)' };
    m.queryArc(0, 1);
  } catch (e) {
    // a mini notation error keeps line 1: its sentence finds the place in the quoted text (pattern_satz.ts)
    const place = /^\[mini\]/.test(e.message) ? null : errorPlace(e, quelle);
    return { fehler: `Line ${place?.line ?? 1}: ${e.message}` };
  } finally {
    setzeAnker(0);
  }
  return { muster: m };
}
