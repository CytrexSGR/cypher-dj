// Stub data for four machine places (one of each type) as a fetch override script for the DJ page: the real-Chrome check of the compact deck sequence (height budget, gestures).
import { voll } from '../tests/helpers/places.mjs';
const nt = (beat, ton, vel = 100, laenge = 0.125) => ({ id: `n${Math.round(beat * 100)}-${ton}`, beat, ton, vel, laenge });
const taktNoten = (schritte, ton, vel = 100) => schritte.map((i) => nt(i * 0.25, ton, vel, 0.25));
const zelle1 = (noten, extra = {}) => ({ name: 'P1', farbe: 0, art: 'midi', laenge_beats: 4, noten, ...extra });
export const SPUREN_TAKT = ['KICK', 'SNARE', 'CHAT', 'OHAT', 'CLAP', 'TOM', 'RIDE', 'PERC'];
const TAKT = [[0, 4, 8, 12], [4, 12], [0, 2, 4, 6, 8, 10, 12, 14], [2, 6, 10, 14], [4, 12], [7, 15], [0, 8], [3, 11]];
export function bauStub() {
  const gruppen = [
    { id: 'gA', name: 'Acid', maschine: { typ: 'rb338', raster: 'takt' } }, { id: 'gB', name: 'Drums', maschine: { typ: 'takt16', raster: 'takt' } },
    { id: 'gC', name: 'Sub', maschine: { typ: 'lowline', raster: 'takt' } }, { id: 'gD', name: 'Raw', maschine: { typ: 'rawline', raster: 'takt' } }];
  const spuren = [];
  const rb = [[0, 3, 6, 10, 12], [2, 5, 8, 11, 14]];
  rb.forEach((st, i) => spuren.push({ id: `a${i}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'gA' }, mzellen: [zelle1(st.map((s, k) => nt(s * 0.25, 36 + [0, 3, 7, 5, 10][k % 5], k % 3 === 0 ? 127 : 100, 0.125)))] }));
  TAKT.forEach((st, i) => spuren.push({ id: `b${i}`, nr: i + 1, ausgang: { art: 'gruppe', id: 'gB' }, mzellen: [zelle1(taktNoten(st, 36 + i, 60 + 8 * (i % 5)))] }));
  const ll = [0, 2, 3, 6, 8, 10, 11, 14].map((s, k) => nt(s * 0.25, 36 + [0, 12, 7, 5, 0, 3, 10, 7][k], 100, 0.125));
  spuren.push({ id: 'c0', nr: 1, ausgang: { art: 'gruppe', id: 'gC' }, mzellen: [zelle1(ll)] });
  spuren.push({ id: 'd0', nr: 1, ausgang: { art: 'gruppe', id: 'gD' }, mzellen: [zelle1(ll.map((n) => ({ ...n, ton: n.ton + 2 })))] });
  const lauf = { muster: 1, ab_beat: 0, wartend: null, durchlauf: 0 };
  const ein = (gid, typ, spurenEintrag) => ({ gruppe_id: gid, typ, raster: 'takt', swing: 0, perform: false, laenge_steps: 16, fill: 0, lauf, kanal: {}, spuren: spurenEintrag });
  const sp = (id, name) => ({ spur_id: id, name, werte: {}, zellen: [{ id: `z${id}`, name: 'P1', farbe: 0, laenge_beats: 4 }, ...Array(15).fill(null)] });
  const stand = {
    1: ein('gA', 'rb338', [sp('a0', 'RB 1'), sp('a1', 'RB 2')]),
    2: ein('gB', 'takt16', SPUREN_TAKT.map((n, i) => sp(`b${i}`, n))),
    3: ein('gC', 'lowline', [sp('c0', 'LOW')]),
    4: ein('gD', 'rawline', [sp('d0', 'RAW')]),
  };
  const lage = { plaetze: voll([{ typ: 'maschine', gruppe: 'gA' }, { typ: 'maschine', gruppe: 'gB' }, { typ: 'maschine', gruppe: 'gC' }, { typ: 'maschine', gruppe: 'gD' }]),
    container: [{ art: 'modul' }, { art: 'modul' }, { art: 'modul' }, { art: 'modul' }], decks: [], studio: { stroeme: [] } };
  const projekt = { gruppen, spuren, live: true, rev: 1, name: 'stub' };
  return { stand, lage, projekt };
}
export const vorherSkript = (daten) => `(() => {
  const f = window.fetch.bind(window);
  const d = ${JSON.stringify(daten)};
  window.__posts = [];
  const json = (j) => Promise.resolve(new Response(JSON.stringify(j), { status: 200, headers: { 'content-type': 'application/json' } }));
  window.fetch = (u, o = {}) => {
    const w = String(u).replace(location.origin, '');
    const m = (o.method || 'GET').toUpperCase();
    if (m === 'GET' && w === '/lage') return json(d.lage);
    if (m === 'GET' && w === '/maschine/stand') return json(d.stand);
    if (m === 'GET' && w.startsWith('/proj/aktuell')) return json({ slug: 'live', projekt: d.projekt });
    if (m === 'POST' && (w === '/maschine/noten' || w === '/maschine/zelle')) {
      // like the real server: apply the write to the own copy of the cell and answer with the slim answer { ok, zellen: [{ spur, slot, zelle }] }
      const b = JSON.parse(o.body || '{}'); window.__posts.push([w, b]);
      const gid = d.stand[b.platz]?.gruppe_id, sp = d.projekt.spuren.filter((x) => x.ausgang.id === gid).sort((x, y) => x.nr - y.nr)[b.spur - 1];
      if (!sp) return json({ ok: false });
      const alt = sp.mzellen[b.slot - 1] ?? { name: 'P' + b.slot, farbe: b.slot - 1, art: 'midi', laenge_beats: 4, noten: [] };
      const zelle = w === '/maschine/zelle' ? b.zelle
        : { ...alt, noten: [...alt.noten.filter((n) => !b.weg.includes(n.id)), ...b.dazu.map((n) => ({ ...n, id: 'x' + (window.__nr = (window.__nr || 100) + 1) }))] };
      sp.mzellen[b.slot - 1] = zelle;
      return json({ ok: true, zellen: [{ spur: b.spur, slot: b.slot, zelle }] });
    }
    if (m === 'POST' && w.startsWith('/maschine/')) { window.__posts.push([w, JSON.parse(o.body || '{}')]); return json({ ok: true }); }
    return f(u, o);
  };
})();`;
