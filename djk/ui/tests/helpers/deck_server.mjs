// The write side of a machine place for tests of the compact deck: applies POST /maschine/noten and /maschine/zelle to its own copy of the cells and answers with
// the slim write answer `{ok, zellen: [{spur, slot, zelle}]}` the faces read. `k = { projekt, serverZellen: Map }`; the project object is never changed.
export function neuerDeckServer(k) {
  let nr = 100;
  return (pfad, d) => {
    if (pfad !== '/maschine/zelle' && pfad !== '/maschine/noten') return { ok: true, j: {} };
    const alt = k.projekt.spuren[d.spur - 1].mzellen[d.slot - 1];
    if (pfad === '/maschine/zelle') { k.serverZellen.set(`${d.spur}:${d.slot}`, d.zelle); return { ok: true, j: { zellen: [{ spur: d.spur, slot: d.slot, zelle: d.zelle }] } }; }
    const jetzt = k.serverZellen.get(`${d.spur}:${d.slot}`) ?? alt;
    const zelle = { ...jetzt, noten: [...jetzt.noten.filter((n) => !d.weg.includes(n.id)), ...d.dazu.map((n) => ({ ...n, id: `x${nr++}` }))] };
    k.serverZellen.set(`${d.spur}:${d.slot}`, zelle);
    return { ok: true, j: { zellen: [{ spur: d.spur, slot: d.slot, zelle }] } };
  };
}
