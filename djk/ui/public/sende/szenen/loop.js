// Scene `loop`: the loop deck cell grid (4 tracks x 8 cells), the recording cell fills over its length, then it plays.
// Reads zustand.loopdecks[platz] (the Deck of GET /loopdeck/stand: spuren[k].zellen[i], spuren[k].lauf.zelle), zustand.rec, zustand.uhr.
// Own styles are prefixed .sz-loop; colours only from the contract variables.
import { loopWill, recZiel, rasterAnsicht } from './mix_ausloeser.js';

const FRAME_MS = 1000 / 30;
const CSS = `
.sz-loop{position:absolute;inset:0;display:flex;flex-direction:column;gap:20px;padding:32px 48px;background:var(--bg);color:var(--text);font-family:system-ui,sans-serif}
.sz-loop .sz-kopf{font-size:32px;letter-spacing:.12em;color:var(--dim);text-transform:uppercase}
.sz-loop .sz-status{font-size:30px;color:var(--text);min-height:40px}
.sz-loop .sz-spur{flex:1;display:flex;gap:16px;align-items:stretch;min-height:0}
.sz-loop .sz-spurname{flex:0 0 150px;display:flex;align-items:center;font-size:30px;color:var(--dim)}
.sz-loop .sz-zelle{flex:1;position:relative;overflow:hidden;background:var(--panel);border:2px solid var(--line);border-radius:12px;display:flex;align-items:flex-end;padding:10px 12px;font-size:24px;color:var(--dim);transition:border-color .25s,background .25s}
.sz-loop .sz-zelle.voll{background:var(--panel2);color:var(--text)}
.sz-loop .sz-zelle.spielt{border-color:var(--gut);color:var(--text)}
.sz-loop .sz-zelle.nimmt{border-color:var(--kill);color:var(--text)}
.sz-loop .sz-fuell{position:absolute;left:0;bottom:0;width:100%;height:0;background:var(--kill);opacity:.45}
.sz-loop .sz-zelle.spielt .sz-fuell{background:var(--gut);height:100%;opacity:.22}
.sz-loop .sz-zelle.voll .sz-fuell{height:100%;background:var(--line);opacity:.25}
.sz-loop .sz-txt{position:relative;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
`;

let st = null;

export default {
  id: 'loop',
  will: loopWill,
  mount(el, zustand, ereignis) {
    const stil = document.createElement('style'); stil.textContent = CSS;
    const wurzel = document.createElement('div'); wurzel.className = 'sz-loop';
    const kopf = document.createElement('div'); kopf.className = 'sz-kopf';
    const status = document.createElement('div'); status.className = 'sz-status';
    wurzel.append(stil, kopf, status);
    const spuren = [];
    for (let k = 0; k < 4; k++) {
      const zeile = document.createElement('div'); zeile.className = 'sz-spur';
      const nm = document.createElement('div'); nm.className = 'sz-spurname';
      zeile.appendChild(nm);
      const zellen = [];
      for (let i = 0; i < 8; i++) {
        const z = document.createElement('div'); z.className = 'sz-zelle';
        const fuell = document.createElement('div'); fuell.className = 'sz-fuell';
        const txt = document.createElement('div'); txt.className = 'sz-txt';
        z.append(fuell, txt); zeile.appendChild(z);
        zellen.push({ z, fuell, txt, zustand: '' });
      }
      wurzel.appendChild(zeile);
      spuren.push({ nm, zellen });
    }
    el.appendChild(wurzel);
    const platz = Number.isInteger(ereignis?.f?.ziel?.platz) ? ereignis.f.ziel.platz : null;
    st = { wurzel, kopf, status, spuren, platz, acc: 0 };
    this.update(zustand, FRAME_MS);
  },
  update(zustand, dtMs) {
    if (!st) return;
    st.acc += dtMs;
    if (st.acc < FRAME_MS - 1) return;
    st.acc = 0;
    const rec = zustand?.rec ?? null;
    const ziel = rec?.laeuft ? recZiel(rec) : null;
    if (ziel) st.platz = ziel.deck;
    const decks = zustand?.loopdecks ?? {};
    const platz = st.platz ?? Number(Object.keys(decks)[0]) ?? null;
    const raster = rasterAnsicht(decks[platz], rec, zustand?.uhr);
    st.kopf.textContent = `Loop deck${Number.isFinite(platz) ? ` ${platz}` : ''}`;
    st.status.textContent = ziel
      ? `Recording into track ${ziel.spur}, cell ${ziel.zelle}${rec.takte ? ` · ${rec.takte} bars` : ''}`
      : 'Playing';
    raster.forEach((s, k) => {
      const zeile = st.spuren[k];
      zeile.nm.textContent = s.name || `Track ${s.nr}`;
      s.zellen.forEach((c, i) => {
        const d = zeile.zellen[i];
        if (d.zustand !== c.zustand) { d.zustand = c.zustand; d.z.className = `sz-zelle ${c.zustand}`; }
        d.fuell.style.height = c.zustand === 'nimmt' ? `${(c.fuell * 100).toFixed(1)}%` : '';
        const t = c.zustand === 'nimmt' ? 'REC' : c.zustand === 'leer' ? '' : (c.name || String(c.nr));
        if (d.txt.textContent !== t) d.txt.textContent = t;
      });
    });
  },
  unmount() {
    if (st) st.wurzel.remove();
    st = null;
  },
};
