// Stand der Muster-Ablage, ohne Strudel (Plan 2026-09-27-djk-strudel-feld, Spec E5/E6; Plan-Review M3: der Seiten-Server
// liest den Stand und setzt die Hand, lädt Strudel aber nicht). Ein Text, zwei Schreiber: strom1.js ist die Wahrheit (der
// Erzeuger beobachtet sie), strom1.von.json sagt, wer zuletzt schrieb, status.json schreibt der Erzeuger (ab welchem Beat
// es gilt), autonom.json ist der AUTO-Schalter (an: Cypher darf spielen; aus: Andreas hat übernommen). Geschrieben mit Prüfung wird nur über pattern_storage.mjs bzw. djk-muster.
import fs from 'node:fs';
import path from 'node:path';

export function atomar(ziel, inhalt) {
  const tmp = `${ziel}.${process.pid}.neu`;
  fs.writeFileSync(tmp, inhalt);
  fs.renameSync(tmp, ziel);
}
const lies = (datei) => { try { return fs.readFileSync(datei, 'utf8'); } catch { return null; } };
const liesJson = (datei) => { const t = lies(datei); try { return t === null ? null : JSON.parse(t); } catch { return null; } };

export function leseMusterStand(ordner) {
  const text = lies(path.join(ordner, 'strom1.js'));
  const von = liesJson(path.join(ordner, 'strom1.von.json'));
  return { text: text === null ? '' : text.replace(/\n$/, ''), von: von?.von ?? null, zeit: von?.zeit ?? null,
    bezeichnung: typeof von?.bezeichnung === 'string' ? von.bezeichnung : null,
    schreiber: typeof von?.schreiber === 'string' ? von.schreiber : null,   // own-write marker of the behaviour layer; any other write drops it
    status: liesJson(path.join(ordner, 'status.json')), autonom: autonomAn(ordner),
    ...(typeof von?.gehalten === 'string' && von.gehalten !== '' ? { gehalten: von.gehalten } : {}) };   // the text before a stop (silence), shown again in the field
}

// Phase offset of the pattern (task 5.1): top-level `versatz` (integer cycles, default 0) of strom1.von.json, which is written
// together with the text. A pattern written without the field resets it to 0.
export function leseVersatz(ordner) {
  const v = liesJson(path.join(ordner, 'strom1.von.json'))?.versatz;
  return Number.isInteger(v) ? v : 0;
}

export function schreibeStatus(ordner, stand, zeit = Date.now()) {
  atomar(path.join(ordner, 'status.json'), JSON.stringify({ ...stand, zeit }));
}

// AUTO-Schalter (Andreas 2026-09-28: „ein button der cypher autonom spielen lässt. wenn man ihn ausschaltet wird die
// letzte loop des setups weitergespielt einfach. dann muss ich dann rein“). Ohne Datei an: djk-muster funktioniert wie
// vorher. Aus: djk-muster weist ab, das laufende Muster spielt weiter, bis Andreas eins schickt.
export function setzeAutonom(ordner, an, zeit = Date.now()) {
  fs.mkdirSync(ordner, { recursive: true });
  atomar(path.join(ordner, 'autonom.json'), JSON.stringify({ an: !!an, zeit }));
}

export function autonomAn(ordner) {
  return liesJson(path.join(ordner, 'autonom.json'))?.an !== false;
}

// S18: heartbeat of an erzeuger process for one stream, written once per bar next to the pattern (lebt.json). The page
// server reads it to tell "no erzeuger process serves this stream" from "serving, no pattern yet" (a graph on a stream nobody
// plays would be silent without any sign). zeit is milliseconds since the epoch (Date.now()).
export function schreibeLebt(ordner, { strom, ziel }, zeit = Date.now()) {
  atomar(path.join(ordner, 'lebt.json'), JSON.stringify({ zeit, strom, ziel }));
}

/** The heartbeat {zeit, strom, ziel}, or null when the file is missing or not a valid heartbeat. */
export function leseLebt(ordner) {
  const j = liesJson(path.join(ordner, 'lebt.json'));
  return j && Number.isFinite(j.zeit) && Number.isInteger(j.strom) ? j : null;
}
