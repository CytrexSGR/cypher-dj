// Broadcast page, scene `maschine`: the groove machine of one place. RB-338 = a 16-step row per unit (note names, accent / slide / hold marks) and the
// knobs; TAKT-16 / free box = one row per track; LOWLINE = one row plus accent and slide lanes. The knob that moves is drawn large with an animated
// value ring. One canvas, redrawn per frame by the page loop (<= 30 fps); colours come from the page's CSS variables, nothing else is read or written.
// Reads: zustand.maschinen[platz] (see machine_grid.js for the fields), zustand.uhr {bpm, beat}.
import { isPlace } from '../../pult.js';
import { bewegterKnopf, kopfText, knoepfeVon, knopfName, rampeRest, rampenWert, rasterVon, TYP_WORT } from './machine_grid.js';

const W = 1920, H = 880;
const MONO = 'ui-monospace, "JetBrains Mono", "DejaVu Sans Mono", monospace';
const SANS = 'system-ui, sans-serif';
const GITTER_X = 40, ZELLE = 64, ABSTAND = 4, ETIKETT = 84;          // grid: label column, then 16 cells
const KNOPF_X = 1232, KNOPF_B = 656;                                    // the knob panel on the right
const SWEEP = 1.5 * Math.PI, ANF = 0.75 * Math.PI;                      // knob ring: 270 degrees from the lower left
const FOKUS_MS = 4500;                                                  // a knob that moved on its own keeps the big ring this long

const CSS = {
  bg: '--bg', panel: '--panel', panel2: '--panel2', line: '--line', text: '--text', dim: '--dim', a: '--a', b: '--b', c: '--c', d3: '--d3',
  kill: '--kill', gut: '--gut',
};

const zahl = (x) => typeof x === 'number' && Number.isFinite(x);
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

const platzVon = (f) => {
  const p = f?.ziel?.platz ?? f?.platz;
  return isPlace(p) ? p : null;
};
const eventF = (e) => (e && typeof e === 'object' ? (e.f && typeof e.f === 'object' ? e.f : e) : null);

let zeichner = null;   // the one mounted scene (the page mounts at most one scene at a time)

const szene = {
  id: 'maschine',

  // 85 for machine events (launch, knob live / ramp, notes), 50 for a regie 'regler' event on a machine strip
  will(ereignis, _zustand) {
    const f = eventF(ereignis);
    if (!f) return 0;
    if (ereignis?.a === 'maschine' || f.art === 'maschine') return platzVon(f) ? 85 : 0;
    if (f.art === 'regler' && (platzVon(f) || /^maschine\//.test(String(f.ziel?.pfad ?? '')))) return 50;
    return 0;
  },

  mount(el, zustand, ereignis) {
    this.unmount();
    zeichner = baue(el, zustand, ereignis);
  },

  update(zustand, dtMs) { zeichner?.rahmen(zustand, dtMs); },

  unmount() { zeichner?.ab(); zeichner = null; },
};
export default szene;

// ---------------------------------------------------------------------------------------------------------------------------------------------------

function baue(el, zustand, ereignis) {
  const wurzel = document.createElement('div');
  wurzel.className = 'sz-maschine';
  const stil = document.createElement('style');
  stil.textContent = '.sz-maschine{position:absolute;inset:0;overflow:hidden;background:var(--bg)}.sz-maschine canvas{display:block;width:100%;height:100%}';
  const leinwand = document.createElement('canvas');
  leinwand.width = W; leinwand.height = H;
  wurzel.append(stil, leinwand);
  el.append(wurzel);
  const ctx = leinwand.getContext('2d');
  const css = getComputedStyle(wurzel);
  const f = {};
  for (const [k, v] of Object.entries(CSS)) f[k] = css.getPropertyValue(v).trim();

  const f0 = eventF(ereignis);
  const knopf0 = bewegterKnopf(f0);
  let platz = platzVon(f0) ?? Number(Object.keys(zustand?.maschinen ?? {}).find((k) => zustand.maschinen[k])) ?? 1;
  if (!Number.isInteger(platz)) platz = 1;
  const s = {
    fokus: knopf0 ? { spur: knopf0.spur, key: knopf0.key, bis: Infinity } : null,   // the knob in the big ring
    rampe: knopf0 && knopf0.von !== null && knopf0.nach !== null && knopf0.takte ? { ...knopf0 } : null,     // { von, nach, takte, abBeat }
    label: typeof f0?.label === 'string' ? f0.label : '',
    gezeigt: new Map(),         // "spur:key" -> value shown (eased)
    zuletzt: new Map(),         // "spur:key" -> value seen in the stand last frame
    geaendertMs: -Infinity,     // when a knob value of the stand last changed
    zeit: 0,
    beatAnker: null, beatZeit: 0, bpm: 120,
  };

  const beatJetzt = (z) => {
    const u = z?.uhr;
    if (!u || !zahl(u.beat)) return null;
    if (zahl(u.bpm)) s.bpm = u.bpm;
    if (s.beatAnker !== u.beat) { s.beatAnker = u.beat; s.beatZeit = s.zeit; }
    return u.beat + klemme(((s.zeit - s.beatZeit) * s.bpm) / 60000, 0, 1);
  };

  function rahmen(z, dtMs) {
    s.knopfNamen = z?.knopfNamen;   // { typ: { k9: 'CUTOFF' } } from the front panel of the voice graph (state.js)
    s.zeit += dtMs;
    const beat = beatJetzt(z);
    // the machine of the event's place: a later event of another place re-mounts the scene (the page core decides), here we only follow the stand
    const eintrag = z?.maschinen?.[platz] ?? null;
    if (s.rampe && s.rampe.abBeat === null && beat !== null) s.rampe.abBeat = beat;
    erkenneBewegung(eintrag);
    const r = rasterVon(eintrag, platz, beat ?? NaN);
    ctx.globalAlpha = 1;
    ctx.fillStyle = f.bg;
    ctx.fillRect(0, 0, W, H);
    zeichneKopf(r, eintrag);
    if (r) zeichneGitter(r, eintrag);
    else leerHinweis();
    zeichneKnopfFeld(r, eintrag, beat, dtMs);
  }

  // a knob value that changes in the stand without a ramp event (a human turning it) takes the big ring for a while
  function erkenneBewegung(eintrag) {
    for (const sp of eintrag?.spuren ?? []) {
      for (const [key, w] of Object.entries(sp.werte ?? {})) {
        if (!zahl(w)) continue;
        const id = `${sp.nr}:${key}`, alt = s.zuletzt.get(id);
        s.zuletzt.set(id, w);
        if (alt === undefined || Math.abs(w - alt) < 0.004) continue;
        s.geaendertMs = s.zeit;
        if (s.fokus?.spur === sp.nr && s.fokus.key === key) { if (s.fokus.bis !== Infinity) s.fokus.bis = s.zeit + FOKUS_MS; }
        else s.fokus = { spur: sp.nr, key, bis: s.zeit + FOKUS_MS };
      }
    }
  }

  // ---- text helpers -------------------------------------------------------------------------------------------------------------------------------
  function text(t, x, y, px, farbe, { fett = false, mono = false, ausrichtung = 'left', alpha = 1 } = {}) {
    ctx.globalAlpha = alpha;
    ctx.font = `${fett ? '700 ' : ''}${px}px ${mono ? MONO : SANS}`;
    ctx.fillStyle = farbe;
    ctx.textAlign = ausrichtung;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(t, x, y);
    ctx.globalAlpha = 1;
  }
  function rund(x, y, w, h, r, fuell, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fuell;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  function rand(x, y, w, h, r, farbe, breite, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = farbe;
    ctx.lineWidth = breite;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function zeichneKopf(r, eintrag) {
    const typ = r?.typ ?? eintrag?.typ ?? 'frei';
    text(kopfText(platz, typ), GITTER_X, 64, 48, f.text, { fett: true });
    const z0 = r?.zeilen?.find((z) => z.spielt);
    const rechts = z0 ? `PATTERN ${z0.spielt}${z0.wartet ? `  >  ${z0.wartet}` : ''}` : (r ? 'STOPPED' : '');
    text(rechts, KNOPF_X + KNOPF_B, 64, 34, z0 ? f.a : f.dim, { fett: true, ausrichtung: 'right' });
    ctx.globalAlpha = 1;
    ctx.fillStyle = f.line;
    ctx.fillRect(GITTER_X, 84, W - 2 * GITTER_X, 2);
  }
  function leerHinweis() {
    text('WAITING FOR THE MACHINE', GITTER_X + 20, 300, 40, f.dim, { fett: true });
  }

  // ---- the grid -----------------------------------------------------------------------------------------------------------------------------------
  const zellX = (k) => GITTER_X + ETIKETT + k * (ZELLE + ABSTAND);

  // one row of 16 cells; `hoch` = height; name = write the note name into note cells; spielt = the row is running
  function zeichneZeile(z, y, hoch, { namen, label, gewaehlt }) {
    const dim = z.spielt ? 1 : 0.45;
    if (label) text(label, GITTER_X, y + hoch / 2 + 8, 26, gewaehlt ? f.d3 : f.dim, { fett: true });
    for (let k = 0; k < 16; k++) {
      const x = zellX(k), st = z.schritte[k];
      if (z.ausserhalb[k]) { rund(x, y, ZELLE, hoch, 8, f.panel, 0.5); continue; }
      const taktStart = z.beatBahn?.[k] ?? k % 4 === 0;
      rund(x, y, ZELLE, hoch, 8, taktStart ? f.panel2 : f.panel, dim);
      if (st.an) {
        rund(x, y, ZELLE, hoch, 8, st.akzent ? f.b : f.a, dim);
        if (st.akzent) rand(x + 2, y + 2, ZELLE - 4, hoch - 4, 7, f.text, 3, dim);
        if (namen && st.ton !== null) {
          text(nameVon(st.ton), x + ZELLE / 2, y + hoch / 2 + 8, 24, f.bg, { fett: true, mono: true, ausrichtung: 'center', alpha: dim });
        }
        // slide: a bridge into the next cell; RAWLINE: the lock sits on the target, the bridge comes in from the previous cell
        if (st.slide) {
          rund(z.slideZiel ? x - ABSTAND - 8 : x + ZELLE - 4, y + hoch - 22, ABSTAND + 12, 14, 7, f.c, dim);
          rund(x + 6, y + hoch - 14, ZELLE - 12, 8, 4, f.c, dim);
        }
      } else if (st.halten) {
        rund(x, y + hoch / 2 - 8, ZELLE + ABSTAND, 16, 6, f.a, 0.45 * dim);
      }
      if (z.schleifeBedeckt?.[k]) {   // RAWLINE loop roll: a bar over every covered step, the value on the step that holds the note
        rund(x, y - 7, ZELLE + (z.schleifeBedeckt[k + 1] && !z.schleifeBahn[k + 1] ? ABSTAND : 0), 5, 2, f.c, dim);
        if (z.schleifeBahn[k]) text(`L${z.schleifeBahn[k]}`, x + 6, y + 22, 20, f.bg, { fett: true, mono: true, alpha: dim });
      }
      if (z.aktiv === k) {
        rand(x - 3, y - 3, ZELLE + 6, hoch + 6, 10, f.text, 5);
      }
    }
  }
  const NAMEN = ['c', 'c#', 'd', 'd#', 'e', 'f', 'f#', 'g', 'g#', 'a', 'a#', 'b'];
  const nameVon = (ton) => `${NAMEN[((ton % 12) + 12) % 12]}${Math.floor(ton / 12) - 2}`;

  function beatZiffern(y, z) {
    const sb = z.schrittBeats ?? 0.25;   // a figure on every cell that starts a beat, whatever the step rate
    for (let k = 0; k < 16; k++) {
      if (!z.ausserhalb?.[k] && (z.beatBahn?.[k] ?? k % 4 === 0)) {
        text(String((Math.round((z.seite * 16 + k) * sb) % 4) + 1), zellX(k) + 6, y, 22, f.dim, { mono: true, alpha: z.spielt ? 1 : 0.5 });
      }
    }
    const bar0 = Math.floor((z.seite * 16 * sb) / 4), bar1 = Math.min(z.takte ?? 1, Math.ceil(((z.seite + 1) * 16 * sb) / 4));
    const barText = `BAR ${bar0 + 1}${bar1 > bar0 + 1 ? `-${bar1}` : ''} OF ${z.takte ?? Math.ceil(z.anzahl / 4)}`;
    if (z.seiten > 1) text(barText, zellX(15) + ZELLE, y, 22, f.dim, { mono: true, ausrichtung: 'right' });
  }

  function lane(y, name, bahn, farbe, spielt) {
    text(name, GITTER_X, y + 28, 22, f.dim, { fett: true });
    for (let k = 0; k < 16; k++) {
      const x = zellX(k);
      rund(x, y + 6, ZELLE, 34, 8, f.panel, 0.7);
      if (bahn[k]) rund(x + ZELLE / 2 - 13, y + 13, 26, 26, 13, farbe, spielt ? 1 : 0.45);
    }
  }

  function zeichneGitter(r) {
    const fokusSpur = s.fokus?.spur ?? 1;
    if (r.typ === 'rb338') {
      const hoeheBlock = 345;
      r.zeilen.forEach((z, i) => {
        const y0 = 112 + i * hoeheBlock;
        text(`UNIT ${z.nr}`, GITTER_X, y0 + 30, 30, fokusSpur === z.nr ? f.d3 : f.dim, { fett: true });
        text(z.spielt ? `PATTERN ${z.spielt}` : 'STOPPED', zellX(15) + ZELLE, y0 + 30, 26, z.spielt ? f.a : f.dim, { fett: true, ausrichtung: 'right' });
        zeichneZeile(z, y0 + 52, 130, { namen: true });
        beatZiffern(y0 + 52 + 130 + 32, z);
        lane(y0 + 52 + 130 + 44, 'ACC', z.akzentBahn, f.b, z.spielt);
        lane(y0 + 52 + 130 + 44 + 46, 'SLIDE', z.slideBahn, f.c, z.spielt);
      });
      return;
    }
    if (r.typ === 'lowline' || r.typ === 'rawline') {   // one voice track: the grid, the accent and slide lanes (RAWLINE adds the loop bars)
      const z = r.zeilen[0];
      if (!z) return;
      text(z.spielt ? `PATTERN ${z.spielt}` : 'STOPPED', zellX(15) + ZELLE, 142, 26, z.spielt ? f.a : f.dim, { fett: true, ausrichtung: 'right' });
      zeichneZeile(z, 170, 200, { namen: true });
      beatZiffern(406, z);
      lane(430, 'ACCENT', z.akzentBahn, f.b, z.spielt);
      lane(490, 'SLIDE', z.slideBahn, f.c, z.spielt);
      return;
    }
    // TAKT-16 and the free box: one row per track
    const n = Math.max(1, r.zeilen.length);
    const pitch = Math.min(120, Math.floor(740 / n)), hoch = pitch - 8;
    const mitNamen = n <= 4;
    r.zeilen.forEach((z, i) => {
      const y = 108 + i * pitch;
      const label = r.typ === 'takt16' || n > 4 ? String(z.nr) : (z.name || String(z.nr)).slice(0, 7);
      zeichneZeile(z, y, hoch, { namen: mitNamen, label, gewaehlt: fokusSpur === z.nr });
    });
    if (r.zeilen[0]) beatZiffern(108 + n * pitch + 22, r.zeilen[0]);
  }

  // ---- knobs --------------------------------------------------------------------------------------------------------------------------------------
  function ring(cx, cy, rad, breite, wert, farbe, spur) {
    ctx.lineCap = 'round';
    ctx.globalAlpha = 1;
    ctx.strokeStyle = f.line;
    ctx.lineWidth = breite;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, ANF, ANF + SWEEP);
    ctx.stroke();
    if (wert === null) return;
    ctx.strokeStyle = farbe;
    ctx.beginPath();
    ctx.arc(cx, cy, rad, ANF, ANF + SWEEP * Math.max(0.001, wert));
    ctx.stroke();
    const w = ANF + SWEEP * wert;   // pointer dot
    ctx.fillStyle = f.text;
    ctx.beginPath();
    ctx.arc(cx + Math.cos(w) * rad, cy + Math.sin(w) * rad, breite * 0.62, 0, Math.PI * 2);
    ctx.fill();
    void spur;
  }

  // eased shown value of a knob (no jitter)
  function sanft(id, ziel, dtMs) {
    if (ziel === null) { s.gezeigt.delete(id); return null; }
    const alt = s.gezeigt.get(id);
    const neu = alt === undefined ? ziel : alt + (ziel - alt) * (1 - Math.exp(-dtMs / 140));
    s.gezeigt.set(id, neu);
    return neu;
  }

  function zeichneKnopfFeld(r, eintrag, beat, dtMs) {
    const typ = r?.typ ?? eintrag?.typ ?? 'frei';
    const mitte = KNOPF_X + KNOPF_B / 2;
    rund(KNOPF_X, 108, KNOPF_B, 520, 18, f.panel);
    const fokus = s.fokus && s.fokus.bis > s.zeit ? s.fokus : null;
    const spur = eintrag?.spuren?.find((x) => x.nr === (fokus?.spur ?? 1)) ?? eintrag?.spuren?.[0] ?? null;
    if (fokus) {
      const gemessen = spur?.werte?.[fokus.key];
      const rampenW = s.rampe && s.rampe.key === fokus.key && s.rampe.spur === fokus.spur ? rampenWert({ ...s.rampe, beat }) : null;
      // the model leads while the stand is quiet (a ramp the core runs on its own); a live stand value wins as soon as it moves
      const lebendig = s.zeit - s.geaendertMs < 1500;
      const ziel = rampenW !== null && !(lebendig && zahl(gemessen)) ? rampenW : (zahl(gemessen) ? gemessen : rampenW);
      const wert = sanft(`${fokus.spur}:${fokus.key}`, ziel === null ? null : klemme(ziel, 0, 1), dtMs);
      const cy = 380;
      text(knopfName(fokus.key, s.knopfNamen?.[typ], typ), mitte, 170, 52, f.text, { fett: true, ausrichtung: 'center' });
      if (typ === 'rb338' || (eintrag?.spuren?.length ?? 0) > 1) text(`UNIT ${fokus.spur}`, mitte, 208, 28, f.dim, { fett: true, ausrichtung: 'center' });
      ring(mitte, cy + 14, 168, 30, wert, f.a);
      if (wert !== null) {
        text(String(Math.round(wert * 100)), mitte, cy + 50, 112, f.text, { fett: true, ausrichtung: 'center' });
      }
      if (s.rampe && s.rampe.key === fokus.key) {
        text(`${s.rampe.von.toFixed(2)}  >  ${s.rampe.nach.toFixed(2)}`, mitte, 580, 32, f.dim, { fett: true, ausrichtung: 'center', mono: true });
        const rest = rampeRest({ takte: s.rampe.takte, abBeat: s.rampe.abBeat, beat });
        if (rest !== null) {
          text(rest > 0 ? `${rest.toFixed(1)} BARS LEFT` : 'DONE', mitte, 618, 28, rest > 0 ? f.a : f.gut, { fett: true, ausrichtung: 'center' });
        }
      }
    } else {
      text(s.label ? s.label.toUpperCase() : (TYP_WORT[typ] ?? ''), mitte, 330, 40, f.text, { fett: true, ausrichtung: 'center' });
      text('MACHINE', mitte, 380, 28, f.dim, { fett: true, ausrichtung: 'center' });
    }
    // the eight (or fewer) small knobs of the unit
    const liste = knoepfeVon(typ, spur?.werte, s.knopfNamen?.[typ]);
    const spalten = 4, br = KNOPF_B / spalten;
    liste.forEach((k, i) => {
      const cx = KNOPF_X + br * (i % spalten) + br / 2, cy = 690 + Math.floor(i / spalten) * 100;
      const aktiv = fokus?.key === k.key && fokus.spur === (spur?.nr ?? 1);
      const w = sanft(`k${spur?.nr ?? 1}:${k.key}`, k.wert, dtMs);
      ring(cx, cy, 28, 9, w, aktiv ? f.a : f.d3);
      text(k.label, cx, cy + 58, 22, aktiv ? f.text : f.dim, { fett: true, ausrichtung: 'center' });
    });
  }

  return { rahmen, ab() { wurzel.remove(); } };
}
