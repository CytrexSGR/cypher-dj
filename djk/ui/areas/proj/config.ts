// Arbeitsordner der Wiedergaben (Spec D1 2.9): derselbe Wert wie der Kern, also kern.toml `arr_ordner` (§2.1), sonst die Vorgabe
// ~/.cache/cypherdj[-<i>]/arr. Prüfinstanzen schreiben /cypherdj/ in /cypherdj-<i>/ um wie der Kern (config.cpp wende_instanz_an).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { arbeitsordnerVorgabe } from '../../project/storage.ts';

export function kernToml(instanz: string): string {
  return path.join(os.homedir(), '.config', instanz ? `cypherdj-${instanz}` : 'cypherdj', 'kern.toml');
}

// Liest nur die eine Zeile `arr_ordner = "…"` (Kommentar dahinter erlaubt). Fehlt die Datei oder die Zeile, oder ist der Wert leer: Vorgabe.
export function arrOrdner(instanz: string, datei: string = kernToml(instanz)): string {
  let text = '';
  try { text = fs.readFileSync(datei, 'utf8'); } catch { return arbeitsordnerVorgabe(instanz); }
  const m = /^[ \t]*arr_ordner[ \t]*=[ \t]*"([^"]*)"[ \t]*(#.*)?$/m.exec(text);
  if (!m || m[1] === '') return arbeitsordnerVorgabe(instanz);
  let wert = m[1];
  if (instanz) wert = wert.replace('/cypherdj/', `/cypherdj-${instanz}/`);
  return path.resolve(wert);
}

// The DJ filter Q of the channel strips (kern.toml `filter_guete`, read by the core at its start), for the EQ picture of the page. No file or no line: the
// core's default 0.707. A value the core refuses (outside 0.5..4): null, the page then calls its curve approximate.
export function filterGuete(datei: string): number | null {
  let text = '';
  try { text = fs.readFileSync(datei, 'utf8'); } catch { return 0.707; }
  const m = /^[ \t]*filter_guete[ \t]*=[ \t]*([^\s#]+)/m.exec(text);
  if (!m) return 0.707;
  const q = Number(m[1]);
  return q >= 0.5 && q <= 4 ? q : null;
}

// Spec 6.30: Zustandsdatei des Wiedergabe-Zählers der Instanz, ausserhalb des Cache-Ordners (~/.cache/cypherdj[-<i>]/arr), damit ein
// geleerter Cache keine Nummer wiederverwendet: ~/.local/state/cypherdj[-<i>]/wiedergabe-zaehler.
export function zaehlerDateiVorgabe(instanz: string): string {
  return path.join(os.homedir(), '.local', 'state', instanz ? `cypherdj-${instanz}` : 'cypherdj', 'wiedergabe-zaehler');
}
