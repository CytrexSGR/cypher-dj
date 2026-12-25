// A collection.nml file dropped on the browser or chosen with IMPORT: one sentence about what is in it, one button that takes it over.
// The box sits under the upload line; reading writes nothing (POST /import/nml), the button applies (POST /nml/apply).
import { ROH } from './einwurf.js';

export const istNml = (name) => /\.nml$/i.test(String(name));

// a: { file, place(box), host: { holeJson }, done?(), fetchFn? }. Resolves when the sentence is shown.
export async function zeigeNml(a) {
  const doc = a.doc ?? document;
  const box = doc.createElement('div');
  box.className = 'b-einwurf-status b-nml';
  box.setAttribute('role', 'status');
  const text = doc.createElement('span');
  const knopf = (label, f) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', f);
    return b;
  };
  const zu = knopf('CLOSE', () => box.remove());
  const sage = (t, fehler) => { text.textContent = t; box.classList.toggle('fehler', !!fehler); };
  box.append(text, zu);
  sage(`Reading ${a.file.name}`);
  a.place(box);
  let j = null;
  try {
    const r = await (a.fetchFn ?? globalThis.fetch)('/import/nml', { method: 'POST', headers: { ...ROH }, body: a.file });
    j = await r.json();
  } catch { /* no answer */ }
  if (!j?.ok) { sage(j?.text || 'The file could not be read.', true); return box; }
  sage(j.sentence);
  if (!j.tracks) return box;
  const nehmen = knopf('TAKE IN', async () => {
    nehmen.disabled = true;
    sage('Taking it in');
    const r = await a.host.holeJson('/nml/apply', { id: j.id });
    if (r.status === 200 && r.j?.ok) { sage(r.j.sentence); nehmen.remove(); a.done?.(); }
    else { sage(r.j?.text || 'The file could not be taken over.', true); nehmen.disabled = false; }
  });
  box.append(nehmen, zu);
  return box;
}
