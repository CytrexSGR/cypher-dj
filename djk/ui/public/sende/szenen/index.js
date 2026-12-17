// Scene registry of the broadcast page. Each module default-exports one scene (id, will, mount, update, unmount).
// Only `ruhe` exists in the page core; the scene ids code, maschine, regler, mix and loop are added to SZENEN at integration.
// A module that is missing or fails to load is skipped: the page never breaks over a scene.
export const SZENEN = [
  'ruhe', 'code', 'maschine', 'regler', 'mix', 'loop',
];
export async function ladeSzenen() {
  const aus = [];
  for (const id of SZENEN) {
    try { const m = await import(`./${id}.js`); if (m?.default?.id) aus.push(m.default); } catch (e) { console.warn('scene skipped:', id, e?.message); }
  }
  return aus;
}
