// Reader of a protocol file that a stand-in process appends to, one line per call (render_attrappe, noten_attrappe, ...).
// A test that polls such a file can meet it missing, existing but still empty (the stand-in has opened it and not written yet), or with a last line
// that is only half written. Only complete lines (ending in a newline) count; nothing here throws for a file that is merely not there yet.
// A complete line that is not JSON is a real fault and still throws.
import fs from 'node:fs';

export const protokollRoh = (datei) => {
  let text;
  try { text = fs.readFileSync(datei, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw e; }
  const stuecke = text.split('\n');
  stuecke.pop();   // what follows the last newline is '' or a line still being written
  return stuecke.filter((z) => z.trim() !== '');
};

export const protokollZeilen = (datei) => protokollRoh(datei).map((z) => JSON.parse(z));

// One JSON document that a poll waits for (a playback file, a state file): undefined while the file is missing, empty or only partly written,
// so a condition like `jsonDatei(f)?.spuren[0]?.clips.length === 1` is simply false until the file is whole.
export const jsonDatei = (datei) => {
  try { return JSON.parse(fs.readFileSync(datei, 'utf8')); } catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) return undefined; throw e; }
};
