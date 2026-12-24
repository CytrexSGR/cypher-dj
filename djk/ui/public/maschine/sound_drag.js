// Drag a sound onto a drum machine track. A drag carries one of:
//   djk/oneshot (library one-shot rows: {sha, name}), application/x-djk-clip (library rows: {sha, name}), application/x-djk-loopquelle
//   ({sha} | {loop} | {modul, stem}) and application/x-djk-klang: the body fields of POST /maschine/klang ({cut}, {pad: {kit, note}}, {from} ...).
export const KLANG_TYP = 'application/x-djk-klang';
const TYPEN = [KLANG_TYP, 'djk/oneshot', 'application/x-djk-clip', 'application/x-djk-loopquelle'];

/** Makes `knoten` a drag source of a sound; `nutzlast()` answers the fields at the moment of the drag (null: not now). */
export function klangZiehbar(knoten, nutzlast) {
  knoten.draggable = true;
  knoten.setAttribute?.('draggable', 'true');
  knoten.addEventListener('dragstart', (e) => {
    const n = nutzlast();
    if (!n) { e.preventDefault?.(); return; }
    e.dataTransfer?.setData(KLANG_TYP, JSON.stringify(n));
    if (e.dataTransfer && (e.dataTransfer.effectAllowed === 'uninitialized' || !e.dataTransfer.effectAllowed)) e.dataTransfer.effectAllowed = 'copy';
  });
}

export const istKlang = (e) => { const t = [...(e?.dataTransfer?.types ?? [])]; return TYPEN.some((x) => t.includes(x)); };

/** The fields of POST /maschine/klang a drop carries, or null. */
export function leseKlang(e) {
  const dt = e?.dataTransfer;
  const lies = (typ) => { try { const v = JSON.parse(dt.getData(typ) || 'null'); return v && typeof v === 'object' ? v : null; } catch { return null; } };
  const klang = lies(KLANG_TYP);
  if (klang) return klang;
  const zeile = lies('djk/oneshot') ?? lies('application/x-djk-clip');
  if (typeof zeile?.sha === 'string') return { sha: zeile.sha, ...(typeof zeile.name === 'string' && zeile.name ? { name: zeile.name.slice(0, 60) } : {}) };
  const q = lies('application/x-djk-loopquelle');
  if (typeof q?.sha === 'string') return { sha: q.sha };
  if (typeof q?.loop === 'string') return { loop: q.loop };
  if (typeof q?.modul === 'string') return { module: q.modul, ...(typeof q.stem === 'string' ? { stem: q.stem } : {}) };
  return null;
}
