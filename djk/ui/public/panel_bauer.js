// The control builders of the front panel (panel.js baueFrontplatte): one builder per control type, called as bauer[type](control, cell).
// Lifted out of baueFrontplatte unchanged: every closure helper the builders use arrives in `ctx`; the three variables they assign
// (seite, matrixKabel, kabelSeite) go through ctx.seite(), ctx.setzeMatrixKabel(fn), ctx.setzeKabelSeite(fn) (and ctx.kabelSeite() to call the current one).
import { spektrumFlaeche } from './spectrum.js';
import { huellPunkte, lfoPunkte, filterPunkte, cutoffX, nullDbY, wtRahmen, wtGewarpt, wtLage, wtLinie, wtNull, wtTiefe } from './panel_curves.js';
import { diskretWert, diskretIndex, klemme01 } from './panel_skala.js';
import { GEO, knopfTeile, zeichneKnopf } from './bedien/button.js';   // the master knob and fader: one look for the whole page
import { neuerFader } from './bedien/fader.js';
import { spectrumBehind } from './scope/behind_curve.js';
import { bigKey } from './build_key.js';
const K_H_GEMESSEN = 96;   // the height of a filter curve with the measured spectrum behind it
// The CABLES toggle of the Cabinet view, remembered per device in localStorage ("0" = hidden); no storage, or one that throws: on, and only for this window.
function kabelGemerkt(schluessel) {
  try { return globalThis.localStorage?.getItem(schluessel) !== '0'; } catch { return true; }
}
function kabelMerken(schluessel, an) {
  try { globalThis.localStorage?.setItem(schluessel, an ? '1' : '0'); } catch { /* without storage: only this window */ }
}

export function bauer(ctx) {
  const { d, opt, host, regler, adapter, parameter, k, alle, zeiger, el, jetzt, lernAn, modKnoepfe, modMarken, modKurve, modSchleife, zeige, gesperrtP, setze, fertig, halte, besetzt, fein, fremder, tippErkennung, ziehbar, beschrifte, glyphe, aria, lernHaken, skala, K_B, K_H, K_RAND, pfadVon, echterWert, kurve, aufraeumen, alleSeiteId, zellenVonId, titelVon, namenVon, parameterVon, SKALA_STRICHE, bogenPfad, KNOB_START, KNOB_BOGEN, knobWinkel, punkt, wertText, vorgabeK, schalterAn, STEHEN_MS, REGLER_FEIN, TIPP_PX, vorgabeXY, tastenSchritt, HEBEL_GRENZEN, hebelWeg, hebelBereich, WIE_BEI_REGLERN, feldZone, STIFT_N, stiftWert, stiftSatz, stiftGroesse, STIFT_ZIEH_PX, stiftRunde, STIFT_KLICK, STIFT_RAD, RAD_MS, KABEL_FARBEN } = ctx;
  return {
    knob(c, zelle) {
      const nr = parameterVon(c)[0];
      beschrifte(zelle, c);
      const dreh = el('div', 'fp-knopf');
      dreh.tabIndex = 0;
      dreh.setAttribute('role', 'slider');
      const sc = c.scale ?? (opt.breit ? { ticks: SKALA_STRICHE } : null);   // the device page scales every knob; the small area only where asked
      const teile = knopfTeile(GEO.panel, { spur: 'fp-spur', bogen: 'fp-bogen', ring: 'fp-kappe', zeiger: 'fp-strich' }, (t, kl) => el(t, kl || null, undefined, true), sc ? skala(c, nr, sc) : null), svg = teile.svg;   // legacy class names stay for the lookups
      svg.setAttribute('viewBox', sc ? '-14 -14 92 92' : '0 0 64 64');   // a scale needs room outside the arc
      svg.setAttribute('aria-hidden', 'true');
      if (sc) dreh.classList.add('fp-skaliert');
      if (sc?.labels?.some((t) => String(t).length > 3)) zelle.classList.add('fp-lange-namen');   // hidden in a cell too narrow for them (panel.css)
      if (sc?.labels?.length > 2) dreh.classList.add('fp-beschriftet');   // step names stand above the knob (a middle step is at the top): no negative top margin into the title; two steps only hang at the lower ends, the knob keeps the row height of the others
      if (modSchleife) { const mp = el('path', 'fp-mod', undefined, true); svg.append(mp); modKnoepfe.push({ nr, pfad: mp }); }
      dreh.append(svg);
      const anzeige = el('output', 'fp-wert');
      zelle.append(dreh, anzeige);
      const rb = regler?.[nr];   // a range across zero (pan, transpose, filter) draws the arc from the middle
      const mitte = rb && rb.min < 0 && rb.max > 0 ? (rb.mitte === 0 ? 0.5 : rb.mitte === undefined ? -rb.min / (rb.max - rb.min) : null) : null;
      zeiger.push(() => {
        zeichneKnopf(teile, klemme01(k[nr]), mitte, GEO.panel);
        anzeige.textContent = wertText(c, nr, k[nr], regler, parameter);
      });
      aria(dreh, c, nr);
      lernHaken(zelle, c);
      ziehbar(dreh, { nr, achse: 'y', px: () => 160, vorgabe: () => vorgabeK(c) });
    },
    fader(c, zelle) {
      const nr = parameterVon(c)[0], waagrecht = c.orientation === 'horizontal';
      zelle.classList.add(waagrecht ? 'waagrecht' : 'senkrecht');
      beschrifte(zelle, c);
      const fd = neuerFader({ waagrecht, extra: { wurzel: 'fp-bahn', rille: 'fp-rille', kappe: 'fp-griff' }, erzeuge: (t, kl) => el(t, kl) }), bahn = fd.knoten, griff = fd.kappe;   // the master fader; legacy class names stay
      bahn.tabIndex = 0;
      bahn.setAttribute('role', 'slider');
      bahn.setAttribute('aria-orientation', waagrecht ? 'horizontal' : 'vertical');
      const anzeige = el('output', 'fp-wert');
      zelle.append(bahn, anzeige);
      if (modSchleife) { const marke = el('i', 'fp-mod-marke'); marke.hidden = true; bahn.append(marke); modMarken.push({ nr, marke, m: '' }); }
      const laenge = () => (waagrecht ? bahn.getBoundingClientRect().width : bahn.getBoundingClientRect().height) || 100;
      zeiger.push(() => {
        bahn.style.setProperty('--k', String(k[nr]));
        anzeige.textContent = wertText(c, nr, k[nr], regler, parameter);
      });
      aria(bahn, c, nr);
      lernHaken(zelle, c);
      const stroke = c.draw && !waagrecht ? ctx.strokes.join(c.draw, nr, bahn) : null;   // a drawn row (panel_draw.js): the drag paints it
      ziehbar(bahn, {
        nr, achse: waagrecht ? 'x' : 'y', px: laenge, vorgabe: () => vorgabeK(c), zeichne: stroke?.move,
        beiStart: (e) => {   // a press on the groove jumps there; a press with shift grabs where it is
          if (e.shiftKey) return;
          if (stroke) { stroke.start(e); return; }
          if (e.target === griff) return;
          const r = bahn.getBoundingClientRect();
          setze(nr, waagrecht ? (e.clientX - r.left) / (r.width || 1) : 1 - (e.clientY - r.top) / (r.height || 1));
        },
      });
    },
    switch(c, zelle) {
      const nr = parameterVon(c)[0];
      const b = el('button', 'fp-schalter');
      b.type = 'button';
      b.setAttribute('role', 'switch');
      b.setAttribute('aria-label', c.label ?? c.id);
      const name = el('span', 'fp-name', c.label ?? c.id);
      b.append(el('i', 'fp-led'), name);
      let gl = null;   // glyphs: [off, on]; the glyph of the current state sits in the button
      if (c.glyphs) { gl = el('span', 'fp-glyphenplatz'); b.append(gl); }
      zelle.append(b);
      if (c.big) {   // a key over the whole width of its section; with `run` it shows the run of the device (build_key.js)
        const of = c.run?.length ? alle.find((x) => x.id === c.run.length) : null;
        const length = () => (of ? of.options[diskretIndex(k[parameterVon(of)[0]], of.options.length)] : undefined);
        zelle.classList.add('fp-zelle-bigkey');
        zeiger.push(bigKey({ d, b, name, label: c.label ?? c.id, length, opt: c.run ? opt : {}, el, aufraeumen }));
      }
      zeiger.push(() => {
        const an = schalterAn(c, k[nr]);
        b.setAttribute('aria-checked', String(an)); b.classList.toggle('an', an);
        const id = c.glyphs?.[an ? 1 : 0];
        if (gl) gl.replaceChildren(...(id ? [glyphe(id, an ? 'ON' : 'OFF')] : []));
      });
      lernHaken(zelle, c);
      if (!c.hold) { b.addEventListener('click', () => { setze(nr, schalterAn(c, k[nr]) ? 0 : 1); fertig(); }); return; }
      // held: on while the finger, the mouse button or the space bar is down, off on release; while learning a press only arms the learn.
      // Both are edges the adapter sends at once (panel_send.js), and while it is down no echo moves it
      let down = false;
      const press = () => { if (down || lernAn()) return; down = true; setze(nr, 1, { edge: true }); halte(nr, true); };
      const lift = () => { if (!down) return; down = false; setze(nr, 0, { edge: true }); halte(nr, false); fertig(); };
      b.style.touchAction = 'none';
      b.addEventListener('pointerdown', (e) => { if (e.button === undefined || e.button === 0) { b.setPointerCapture?.(e.pointerId); press(); } });
      for (const ende of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) b.addEventListener(ende, lift);
      b.addEventListener('keydown', (e) => { if (e.key !== ' ' && e.key !== 'Enter') return; e.preventDefault(); if (!e.repeat) press(); });
      b.addEventListener('keyup', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); lift(); } });
    },
    selector(c, zelle) {
      const nr = parameterVon(c)[0], n = c.options.length;
      beschrifte(zelle, c);
      const lang = c.options.some((t) => String(t).length > 12);
      const umbruch = lang && n >= 5 && n <= 12 && c.options.every((t) => String(t).length <= 16);   // a scale list: rows, whole texts
      const gruppe = el('div', umbruch ? 'fp-wahl fp-wahl-umbruch' : lang ? 'fp-wahl fp-wahl-lang' : 'fp-wahl');   // longer texts (a Phoenix sound named after its source) are cut, not wrapped
      gruppe.setAttribute('role', 'radiogroup');
      gruppe.setAttribute('aria-label', c.label ?? c.id);
      const tasten = c.options.map((text, i) => {
        const gid = c.glyphs?.[i];
        const b = el('button', gid ? 'fp-option fp-option-glyphe' : 'fp-option', gid ? undefined : text);
        if (gid) { b.append(glyphe(gid, text)); b.setAttribute('aria-label', text); b.setAttribute('title', text); }   // the option text stays the name
        b.type = 'button';
        b.setAttribute('role', 'radio');
        if (!gid) b.setAttribute('title', text);   // the full text, also when the cell cut it
        b.addEventListener('click', () => { setze(nr, diskretWert(i, n)); fertig(); });
        gruppe.append(b);
        return b;
      });
      zelle.append(gruppe);
      const lesung = c.glyphs ? el('output', 'fp-wert') : null;   // a glyph has no text: the readout names the chosen option
      if (lesung) zelle.append(lesung);
      lernHaken(zelle, c);
      zeiger.push(() => { const a = diskretIndex(k[nr], n); if (lesung) lesung.textContent = wertText(c, nr, k[nr], regler, parameter); tasten.forEach((b, i) => { b.setAttribute('aria-checked', String(i === a)); b.classList.toggle('an', i === a); }); });
    },
    xy(c, zelle) {
      const [nx, ny] = parameterVon(c);
      beschrifte(zelle, c);
      const feld = el('div', 'fp-xy');
      feld.tabIndex = 0;
      feld.setAttribute('role', 'group');
      feld.setAttribute('aria-label', c.label ?? c.id);
      feld.style.touchAction = 'none';
      const punktEl = el('i', 'fp-puck');
      feld.append(punktEl);
      const anzeige = el('output', 'fp-wert');
      zelle.append(feld, anzeige);
      zeiger.push(() => {
        feld.style.setProperty('--x', String(k[nx]));
        feld.style.setProperty('--y', String(k[ny]));
        anzeige.textContent = `${wertText({ ...c, format: c.xformat }, nx, k[nx], regler, parameter)} / ${wertText({ ...c, format: c.yformat }, ny, k[ny], regler, parameter)}`;
        feld.setAttribute('aria-valuetext', anzeige.textContent);
      });
      lernHaken(zelle, c);   // learns the x parameter (parameterVon(c)[0])
      let st = null;
      const doppelterTipp = tippErkennung();
      const absolut = (e) => {
        const r = feld.getBoundingClientRect();
        setze(nx, (e.clientX - r.left) / (r.width || 1));
        setze(ny, 1 - (e.clientY - r.top) / (r.height || 1));
      };
      feld.addEventListener('pointerdown', (e) => {
        if (lernAn() || gesperrtP(nx) || gesperrtP(ny)) return;
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        feld.focus();
        if (st && jetzt() - st.t < STEHEN_MS) return;   // a second finger on the field in use
        try { feld.setPointerCapture(e.pointerId); } catch { /* see ziehbar */ }
        besetzt.add(e.pointerId);
        st = { x: e.clientX, y: e.clientY, id: e.pointerId, t0: jetzt(), t: jetzt(), sx: e.clientX, sy: e.clientY };
        halte(nx, true); halte(ny, true);
        if (!e.shiftKey && !fein()) absolut(e);
      });
      feld.addEventListener('pointermove', (e) => {
        if (!st || fremder(st, e)) return;
        if (e.shiftKey || fein()) {   // fine: relative, five times slower
          const r = feld.getBoundingClientRect();
          setze(nx, k[nx] + (e.clientX - st.x) / ((r.width || 1) * REGLER_FEIN));
          setze(ny, k[ny] - (e.clientY - st.y) / ((r.height || 1) * REGLER_FEIN));
        } else absolut(e);
        st = { ...st, x: e.clientX, y: e.clientY, t: jetzt() };
      });
      const ende = (e, hoch) => {
        if (!st || fremder(st, e)) return;
        const hin = st;
        st = null; besetzt.delete(hin.id); halte(nx, false); halte(ny, false);
        if (hoch && doppelterTipp(hin, e)) { const v = vorgabeXY(c); setze(nx, v.x); setze(ny, v.y); }
        fertig();
      };
      feld.addEventListener('pointerup', (e) => ende(e, true));
      feld.addEventListener('pointercancel', (e) => ende(e, false));
      feld.addEventListener('lostpointercapture', (e) => ende(e, false));
      feld.addEventListener('dblclick', () => { const v = vorgabeXY(c); setze(nx, v.x); setze(ny, v.y); fertig(); });
      feld.addEventListener('keyup', (e) => { if (tastenSchritt(e.key, false)) fertig(); });
      feld.addEventListener('keydown', (e) => {
        const t = tastenSchritt(e.key, e.shiftKey);
        if (!t) return;
        e.preventDefault();
        const waagrecht = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
        const nr = waagrecht ? nx : ny;
        setze(nr, t.auf ?? k[nr] + t.schritt);
      });
    },
    lever(c, zelle) {
      const nr = parameterVon(c)[0], zonen = c.zones ?? [];
      zelle.classList.add('fp-hebelzelle');
      beschrifte(zelle, c);
      const bahn = el('div', 'fp-hebel');
      bahn.tabIndex = 0;
      bahn.setAttribute('role', 'slider');
      bahn.setAttribute('aria-orientation', 'vertical');
      bahn.setAttribute('aria-keyshortcuts', 'Space');
      bahn.style.touchAction = 'none';
      const weg = el('div', 'fp-hebelweg');
      const marken = HEBEL_GRENZEN.slice(1).map((g) => { const m = el('i', 'fp-hebelmarke'); m.style.top = `${g * 100}%`; return m; });
      const griff = el('i', 'fp-hebelgriff');
      const texte = zonen.map((t, i) => {
        const x = el('span', 'fp-hebelzone', t);
        const b = Math.min(i, 2);
        x.style.top = `${(b === 0 ? HEBEL_GRENZEN[0] : HEBEL_GRENZEN[b]) * 100 + (i > 2 ? (i - 2) * 11 : 0)}%`;
        return { x, b };
      });
      weg.append(el('i', 'fp-hebelrille'), ...marken, ...texte.map((t) => t.x), griff);
      bahn.append(weg);
      const anzeige = el('output', 'fp-wert');
      zelle.append(bahn, anzeige);
      zeiger.push(() => {
        const w = hebelWeg(k[nr]), b = hebelBereich(w);
        bahn.style.setProperty('--w', String(w));
        bahn.classList.toggle('gezogen', b >= 0);
        for (const t of texte) t.x.classList.toggle('an', t.b === b);
        marken.forEach((m, i) => m.classList.toggle('an', b > i));
        anzeige.textContent = b < 0 ? 'rest' : zonen.length ? (zonen[Math.min(b, zonen.length - 1)] ?? '') : `${Math.round(w * 100)}%`;
        bahn.setAttribute('aria-valuenow', k[nr].toFixed(3));
        bahn.setAttribute('aria-valuetext', anzeige.textContent);
      });
      bahn.setAttribute('aria-label', c.label ?? c.id);
      bahn.setAttribute('aria-valuemin', '0.5');
      bahn.setAttribute('aria-valuemax', '1');
      lernHaken(zelle, c);
      let st = null;
      const laenge = () => weg.getBoundingClientRect().height || 100;
      bahn.addEventListener('pointerdown', (e) => {
        if (lernAn() || gesperrtP(nr)) return;
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        bahn.focus?.();
        if (st && jetzt() - st.t < STEHEN_MS) return;   // a second finger on a lever in use
        try { bahn.setPointerCapture(e.pointerId); } catch { /* see ziehbar */ }
        besetzt.add(e.pointerId);
        st = { id: e.pointerId, y: e.clientY, t: jetzt() };
        halte(nr, true);
      });
      bahn.addEventListener('pointermove', (e) => {
        if (!st || fremder(st, e)) return;
        st.t = jetzt();
        setze(nr, WIE_BEI_REGLERN + WIE_BEI_REGLERN * Math.max(0, (e.clientY - st.y) / laenge()));   // pulling down: proportional to the travel
      });
      const los = (e) => {   // pointerup, pointercancel, lostpointercapture: the spring
        if (!st || fremder(st, e)) return;
        const hin = st;
        st = null; besetzt.delete(hin.id); halte(nr, false);
        setze(nr, WIE_BEI_REGLERN);
        fertig();
      };
      bahn.addEventListener('pointerup', los);
      bahn.addEventListener('pointercancel', los);
      bahn.addEventListener('lostpointercapture', los);
      let taste = false;
      bahn.addEventListener('keydown', (e) => {
        if (e.key !== ' ') return;
        e.preventDefault();
        if (taste || st) return;
        taste = true;
        setze(nr, 1);
      });
      const losTaste = () => { if (!taste) return; taste = false; setze(nr, WIE_BEI_REGLERN); fertig(); };
      bahn.addEventListener('keyup', (e) => { if (e.key === ' ') losTaste(); });
      bahn.addEventListener('blur', losTaste);
    },
    touchpad(c, zelle) {
      const [nx, nt] = parameterVon(c), zonen = c.zones ?? [], n = zonen.length;
      zelle.classList.add('fp-feldzelle');
      beschrifte(zelle, c);
      const feld = el('div', 'fp-feld');
      feld.tabIndex = 0;
      feld.setAttribute('role', 'group');
      feld.setAttribute('aria-label', c.label ?? c.id);
      feld.setAttribute('aria-keyshortcuts', 'ArrowLeft ArrowRight Space');
      feld.style.touchAction = 'none';
      const teile = zonen.map((t) => { const z = el('span', 'fp-feldzone'); z.append(el('b', null, t)); return z; });
      feld.append(...teile);
      const marke = el('i', 'fp-feldmarke');
      feld.append(marke);
      const anzeige = el('output', 'fp-wert');
      zelle.append(feld, anzeige);
      zeiger.push(() => {
        const an = k[nt] > 0.5, z = n ? feldZone(k[nx], n) : -1;   // the 0.5 fill of a fresh stage is not a touch
        feld.style.setProperty('--x', String(k[nx]));
        feld.classList.toggle('beruehrt', an);
        teile.forEach((t, i) => t.classList.toggle('an', an && i === z));
        anzeige.textContent = n ? zonen[z] : wertText(c, nx, k[nx], regler, parameter);
        feld.setAttribute('aria-valuetext', `${anzeige.textContent}${an ? ' (touched)' : ''}`);
      });
      lernHaken(zelle, c);   // learns the x parameter
      let st = null, taste = false;
      const lage = (e) => { const r = feld.getBoundingClientRect(); return (e.clientX - r.left) / (r.width || 1); };
      feld.addEventListener('pointerdown', (e) => {
        if (lernAn() || gesperrtP(nx) || gesperrtP(nt)) return;
        if (e.button !== undefined && e.button !== 0) return;
        e.preventDefault();
        feld.focus?.();
        if (st && jetzt() - st.t < STEHEN_MS) return;   // a second finger on the field in use
        try { feld.setPointerCapture(e.pointerId); } catch { /* see ziehbar */ }
        besetzt.add(e.pointerId);
        st = { id: e.pointerId, t: jetzt() };
        halte(nx, true); halte(nt, true);
        setze(nx, lage(e));   // position first, then the touch
        setze(nt, 1);
      });
      feld.addEventListener('pointermove', (e) => {
        if (!st || fremder(st, e)) return;
        st.t = jetzt();
        setze(nx, lage(e));
      });
      const los = (e) => {
        if (!st || fremder(st, e)) return;
        const hin = st;
        st = null; besetzt.delete(hin.id); halte(nx, false); halte(nt, false);
        setze(nt, 0);   // x stays where it was
        fertig();
      };
      feld.addEventListener('pointerup', los);
      feld.addEventListener('pointercancel', los);
      feld.addEventListener('lostpointercapture', los);
      const losTaste = () => { if (!taste) return; taste = false; setze(nt, 0); fertig(); };
      feld.addEventListener('keydown', (e) => {
        if (e.key === ' ') { e.preventDefault(); if (!taste && !st) { taste = true; setze(nt, 1); } return; }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const r = e.key === 'ArrowRight' ? 1 : -1;
        if (n) setze(nx, (Math.min(n - 1, Math.max(0, feldZone(k[nx], n) + r)) + 0.5) / n);   // zone by zone, to the middle of the zone
        else setze(nx, k[nx] + r * 0.1);
      });
      feld.addEventListener('keyup', (e) => { if (e.key === ' ') losTaste(); else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') fertig(); });
      feld.addEventListener('blur', losTaste);
    },
    value(c, zelle) {
      const [basis, achse] = c.of.split('.');
      const quelle = alle.find((x) => x.id === basis);
      beschrifte(zelle, c);
      const anzeige = el('output', 'fp-wert');
      zelle.append(anzeige);
      const ns = quelle ? parameterVon(quelle) : [];
      const nr = quelle?.type === 'xy' ? (achse === 'y' ? ns[1] : ns[0]) : ns[0];
      zeiger.push(() => { anzeige.textContent = nr === undefined ? '-' : wertText({ ...quelle, format: c.format ?? quelle.format, unit: c.unit ?? quelle.unit }, nr, k[nr], regler, parameter); });
    },
    huelle(c, zelle) {
      const { svg, linie, flaeche } = kurve(zelle, 'Envelope', c.label);
      const punkte = (w) => {
        const t = (ref, rolle) => echterWert(ref, rolle, w);
        return huellPunkte({ a: t(c.of.a, 'zeit'), d: t(c.of.d, 'zeit'), s: t(c.of.s, 'anteil'), r: t(c.of.r, 'zeit') }, K_B - 2 * K_RAND, K_H - 2 * K_RAND);
      };
      zeiger.push(() => {
        const p = punkte(k);
        linie.setAttribute('d', pfadVon(p));
        flaeche.setAttribute('d', `${pfadVon(p)}Z`);
      });
      modKurve(svg, [c.of.a, c.of.d, c.of.s, c.of.r], (w) => pfadVon(punkte(w)));
    },
    lfoform(c, zelle) {
      const { svg, linie } = kurve(zelle, 'LFO shape', c.label);
      const wahl = alle.find((x) => x.id === c.of?.form);
      const pfad = (w) => {
        const i = wahl ? diskretIndex(w[parameterVon(wahl)[0]], wahl.options.length) : 0;
        return pfadVon(lfoPunkte(c.formen[i] ?? c.formen[0], K_B - 2 * K_RAND, K_H - 2 * K_RAND));
      };
      zeiger.push(() => linie.setAttribute('d', pfad(k)));
      modKurve(svg, [c.of?.form], pfad);
    },
    filterkurve(c, zelle) {
      const listen = opt.spektrum?.tap;   // the point whose measured spectrum lies behind the model (scope/behind_curve.js): a taller picture then
      const H = listen ? K_H_GEMESSEN : K_H;
      const { svg, linie, flaeche } = kurve(zelle, 'Filter response (model)', undefined, H);
      const nullLinie = el('line', 'fp-kurve-null', undefined, true), marke = el('line', 'fp-kurve-marke', undefined, true);
      svg.append(nullLinie);
      svg.append(marke);
      if (listen) aufraeumen.push(spectrumBehind(svg, { tap: listen, width: K_B, height: H, pad: K_RAND, title: zelle.querySelector?.('.fp-kurventitel'), doc: d,
        ...(opt.spektrum.feed === undefined ? {} : { feed: opt.spektrum.feed }) }));
      const wahl = alle.find((x) => x.id === c.of.typ);
      const b = K_B - 2 * K_RAND, h = H - 2 * K_RAND;
      const modell = (w) => {
        const i = wahl ? diskretIndex(w[parameterVon(wahl)[0]], wahl.options.length) : 0;
        const art = c.typen[i] ?? c.typen[0], cutoff = echterWert(c.of.cutoff, 'hz', w), reso = klemme01(echterWert(c.of.reso, 'anteil', w));
        return { cutoff, p: filterPunkte({ cutoff, reso, art: art.art, pole: art.pole }, b, h) };
      };
      zeiger.push(() => {
        const { cutoff, p } = modell(k);
        linie.setAttribute('d', pfadVon(p));
        flaeche.setAttribute('d', `${pfadVon(p)}L${(K_RAND + b).toFixed(1)} ${(K_RAND + h).toFixed(1)}L${K_RAND} ${(K_RAND + h).toFixed(1)}Z`);
        const y0 = (K_RAND + nullDbY(h)).toFixed(1), x = (K_RAND + cutoffX(cutoff, b)).toFixed(1);
        nullLinie.setAttribute('x1', K_RAND); nullLinie.setAttribute('x2', K_RAND + b); nullLinie.setAttribute('y1', y0); nullLinie.setAttribute('y2', y0);
        marke.setAttribute('x1', x); marke.setAttribute('x2', x); marke.setAttribute('y1', K_RAND); marke.setAttribute('y2', K_RAND + h);
      });
      modKurve(svg, [c.of.typ, c.of.cutoff, c.of.reso], (w) => pfadVon(modell(w).p));
    },
    wavetable(c, zelle) {   // stacked frames, the frame at pos highlighted and read through the warp map
      const WT_H = 90, b = K_B - 2 * K_RAND, h = WT_H - 2 * K_RAND;
      const frames = (c.frames ?? []).filter((f) => Array.isArray(f) && f.length >= 2);
      const { svg, linie, flaeche } = kurve(zelle, 'Wavetable', c.label, WT_H);
      const lage = wtLage(frames.length, b, h);
      const pfad = (p) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${(x + K_RAND).toFixed(1)} ${(y + K_RAND).toFixed(1)}`).join('');
      const alt = el('g', 'fp-wt-stapel', undefined, true);
      for (let i = frames.length - 1; i >= 0; i--) {   // back to front: the last frame is the top right one
        const p = el('path', 'fp-wt-rahmen', undefined, true);
        p.setAttribute('d', pfad(wtLinie(frames[i], i, lage, h)));
        alt.append(p);
      }
      const nullLinie = el('line', 'fp-kurve-null', undefined, true);
      svg.replaceChildren(); svg.append(alt, flaeche, nullLinie, linie);   // dim stack at the back, the bold line on top of the zero line
      const posKnob = c.of?.pos, wahl = alle.find((x) => x.id === c.of?.warp);
      const welle = (w) => {
        const pos = posKnob === undefined ? 0 : klemme01(echterWert(posKnob, 'anteil', w));
        const modus = wahl ? Math.min(3, diskretIndex(w[parameterVon(wahl)[0]], wahl.options.length)) : 0;
        const tiefe = modus && c.of?.tiefe !== undefined ? wtTiefe(modus, echterWert(c.of.tiefe, 'anteil', w)) : 0;
        const tiefeIdx = frames.length > 1 ? pos * (frames.length - 1) : 0;
        return { tiefeIdx, p: wtLinie(wtGewarpt(wtRahmen(frames, pos), modus, tiefe), tiefeIdx, lage, h) };
      };
      zeiger.push(() => {
        const { tiefeIdx, p } = welle(k);
        const nl = wtNull(tiefeIdx, lage, h);
        linie.setAttribute('d', pfad(p));
        flaeche.setAttribute('d', `${pfad(p)}L${(p[p.length - 1][0] + K_RAND).toFixed(1)} ${(nl.y + K_RAND).toFixed(1)}L${(p[0][0] + K_RAND).toFixed(1)} ${(nl.y + K_RAND).toFixed(1)}Z`);
        nullLinie.setAttribute('x1', nl.x1 + K_RAND); nullLinie.setAttribute('x2', nl.x2 + K_RAND);
        nullLinie.setAttribute('y1', nl.y + K_RAND); nullLinie.setAttribute('y2', nl.y + K_RAND);
      });
      modKurve(svg, [posKnob, c.of?.warp, c.of?.tiefe], (w) => pfad(welle(w).p));
    },
    spektrum(c, zelle) {   // the channel spectrum while the device page is open (opt.beiSpektrum registers the view); in the small area only a note
      const rahmen = el('div', 'fp-anzeige');
      if (typeof opt.beiSpektrum === 'function') { const { wurzel, ansicht } = spektrumFlaeche(d); rahmen.append(wurzel); opt.beiSpektrum(ansicht); }
      else rahmen.append(el('span', 'fp-text', 'Spectrum: device page'));
      zelle.append(rahmen);
    },
    matrix(c, zelle) {   // the patch field of a Kraken-like graph: 16 x 16 pins in two sets A/B (opt.steckfeld = labels and graph defaults; styles .fp-m-* in panel.css)
      const sf = opt.steckfeld;
      if (!(Array.isArray(sf?.zeilen) && sf.zeilen.length === STIFT_N && Array.isArray(sf?.spalten) && sf.spalten.length === STIFT_N)) {
        // a host that cannot set pins (a Strudel stream, the INSTRUMENTS tab) has no labels for it: say where the patch field lives
        zelle.append(el('span', 'fp-text', typeof adapter.stiftSetzen === 'function' ? 'This device has no patch field'
          : 'Patch field and cables: open this device on an instrument track in PRODUCTION'));
        return;
      }
      // the adapter of a track device holds the pins and sends them (stifte, stiftSetzen, stiftEnde, stifteSetzen); any other host shows the graph defaults, greyed
      const kannSetzen = typeof adapter.stiftSetzen === 'function', kannSaetze = typeof adapter.stifteSetzen === 'function';
      const morphZelle = alle.find((x) => x.id === c.of?.morph), morphNr = morphZelle ? parameterVon(morphZelle)[0] : undefined;
      zelle.classList.add('fp-m');
      if (!kannSetzen) { zelle.classList.add('fp-m-ruht'); zelle.setAttribute('title', 'The default pins of the graph. Pins are set on an instrument track.'); }
      let kabelInfo = null, bewaffnet = null, kabelAn = kabelGemerkt(ctx.kabelSchluessel);   // kabelInfo: text of a hovered cable or jack; bewaffnet: the armed source row; kabelAn: the CABLES toggle, remembered per device
      const bereichAn = (s) => c.of?.bereiche?.[s] ?? null;
      let ansicht = 0, ueber = null, st = null, rad = null, radT = null;   // ansicht: the set shown and edited (0 = A); ueber: the cell {z, s} under the pointer or the key cursor; st: a press; rad: the cell of a running wheel gesture
      const feldStifte = () => (typeof adapter.stifte === 'function' ? adapter.stifte() : sf.stifte) ?? [];
      const wertAn = (z, s) => stiftWert(feldStifte(), ansicht, z, s);
      const knopf = (text, titel, bei) => { const b = el('button', 'fp-knopf-klein tb tb-klein', text); b.type = 'button'; b.setAttribute('title', titel); b.addEventListener('click', bei); return b; };
      const leiste = el('div', 'fp-m-leiste'), wahl = el('div', 'fp-wahl');
      const satzKnoepfe = ['A', 'B'].map((t, i) => {
        const b = el('button', 'fp-option', t);
        b.type = 'button';
        b.setAttribute('title', `Show and edit set ${t}`);
        b.addEventListener('click', () => { ansicht = i; zeige(); });
        wahl.append(b);
        return b;
      });
      const stiftFertig = () => { try { adapter.stiftEnde?.(); } catch (e) { globalThis.console?.error?.('panel adapter stiftEnde:', e); } };
      const satzSchreiben = (satz, liste) => { try { Promise.resolve(adapter.stifteSetzen(satz, liste)).catch(() => {}); } catch (e) { globalThis.console?.error?.('panel adapter stifteSetzen:', e); } zeige(); };
      const kopieren = knopf('', 'Copy this set over the other one', () => {
        if (!kannSaetze || lernAn()) return;
        const an = 1 - ansicht;
        satzSchreiben(an, feldStifte().filter((e) => e[0] === ansicht).map((e) => [an, e[1], e[2], e[3]]));
      });
      const leeren = knopf('', 'Remove every pin of this set', () => { if (kannSaetze && !lernAn()) satzSchreiben(ansicht, []); });
      leiste.append(wahl, kopieren, leeren);
      const mitKabeln = alleSeiteId !== null && Array.isArray(c.of?.quellen) && Array.isArray(c.of?.ziele);   // the cabinet page exists and the field knows its jacks
      let kabelKnopf = null;
      if (mitKabeln) {
        kabelKnopf = knopf('CABLES', 'Show or hide the cables of the Cabinet view', () => { kabelAn = !kabelAn; kabelMerken(ctx.kabelSchluessel, kabelAn); ctx.kabelSeite(); });
        kabelKnopf.setAttribute('aria-pressed', String(kabelAn));
        leiste.append(kabelKnopf);
      }
      let morphMarke = null, morphWert = null;
      if (morphNr !== undefined) {   // where the sound sits between A and B: the Morph knob, shown here beside the sets
        const m = el('div', 'fp-m-morph');
        m.setAttribute('title', 'Morph: the blend between set A and set B (the Morph knob)');
        const bahn = el('div', 'fp-m-morphbahn');
        morphMarke = el('i', 'fp-m-morphmarke');
        bahn.append(morphMarke);
        morphWert = el('output', 'fp-m-morphwert');
        m.append(el('span', 'fp-m-morphname', 'A'), bahn, el('span', 'fp-m-morphname', 'B'), morphWert);
        leiste.append(m);
      }
      const info = el('output', 'fp-m-info');
      const rolle = el('div', 'fp-m-rolle'), gitter = el('div', 'fp-m-gitter');   // rolle: scrolls sideways in a narrow host
      gitter.tabIndex = 0;
      gitter.setAttribute('role', 'grid');
      gitter.append(el('div', 'fp-m-ecke'));
      const spaltenL = sf.spalten.map((t) => { const l = el('div', 'fp-m-spalte'); l.append(el('span', null, t)); l.setAttribute('title', t); return l; });
      gitter.append(...spaltenL);
      const zeilenL = [], zellen = [];
      for (let z = 0; z < STIFT_N; z++) {
        const l = el('div', 'fp-m-zeile', sf.zeilen[z]);
        l.setAttribute('title', sf.zeilen[z]);
        zeilenL.push(l);
        gitter.append(l);
        for (let s = 0; s < STIFT_N; s++) {
          const x = el('div', 'fp-m-z');
          x.dataset.z = String(z); x.dataset.s = String(s);
          zellen.push(x);
          gitter.append(x);
        }
      }
      rolle.append(gitter);
      zelle.append(leiste, rolle, info);
      let hell = [];
      const zeigeInfo = (n) => {
        info.textContent = kabelInfo ?? (ueber ? stiftSatz(sf.zeilen[ueber.z], sf.spalten[ueber.s], wertAn(ueber.z, ueber.s), bereichAn(ueber.s))
          : bewaffnet !== null ? `${sf.zeilen[bewaffnet]}: now click a destination` : `Set ${ansicht ? 'B' : 'A'}: ${n ?? feldStifte().filter((e) => e[0] === ansicht).length} pins`);
      };
      const markiere = () => {   // the row and the column of the cell under the pointer light up, with their labels
        for (const e of hell) e.classList.toggle('fp-hell', false);
        hell = [];
        if (ueber) {
          hell = [zeilenL[ueber.z], spaltenL[ueber.s], ...zellen.slice(ueber.z * STIFT_N, (ueber.z + 1) * STIFT_N), ...zellen.filter((_, i) => i % STIFT_N === ueber.s)];
          for (const e of hell) e.classList.toggle('fp-hell', true);
        }
        zeigeInfo();
      };
      const zeigt = new Array(STIFT_N * STIFT_N).fill(null);   // per cell what is drawn: only a changed cell is touched
      zeiger.push(() => {
        const hier = new Float64Array(256), dort = new Float64Array(256);
        let n = 0;
        for (const e of feldStifte()) { if (e[0] === ansicht) { hier[e[1] * STIFT_N + e[2]] = e[3]; n++; } else dort[e[1] * STIFT_N + e[2]] = e[3]; }
        for (let i = 0; i < hier.length; i++) {
          const w = hier[i], g = dort[i], key = `${w}|${g}`;
          if (zeigt[i] === key) continue;
          zeigt[i] = key;
          const x = zellen[i];
          x.classList.toggle('fp-plus', w > 0);
          x.classList.toggle('fp-minus', w < 0);
          x.classList.toggle('fp-geist', g !== 0);   // the pin of the other set at this place: a thin ring
          x.style.setProperty('--g', stiftGroesse(w).toFixed(3));
          x.style.setProperty('--h', stiftGroesse(g).toFixed(3));
        }
        const m = morphNr === undefined ? 0 : k[morphNr];
        satzKnoepfe.forEach((b, i) => {
          b.classList.toggle('an', ansicht === i);
          b.setAttribute('aria-pressed', String(ansicht === i));
          if (morphNr !== undefined) b.style.setProperty('--anteil', (i ? m : 1 - m).toFixed(3));   // the share of the set in the sound, a bar under the letter
        });
        if (morphMarke) { morphMarke.style.setProperty('--k', m.toFixed(3)); morphWert.textContent = `${Math.round(m * 100)}%`; }
        kopieren.textContent = ansicht ? 'COPY B>A' : 'COPY A>B';
        leeren.textContent = ansicht ? 'CLEAR B' : 'CLEAR A';
        kopieren.disabled = !kannSaetze;
        leeren.disabled = !kannSaetze || n === 0;
        gitter.setAttribute('aria-label', `Patch field, set ${ansicht ? 'B' : 'A'}`);
        zeigeInfo(n);
      });
      const zelleVon = (e) => {
        for (let t = e.target; t; t = t.parentElement ?? t.eltern ?? null) if (t.dataset?.z !== undefined) return { z: Number(t.dataset.z), s: Number(t.dataset.s) };
        return null;
      };
      const pin = (z, s, w) => { adapter.stiftSetzen(ansicht, z, s, w); zeige(); };
      const bedienbar = () => kannSetzen && !lernAn();
      gitter.addEventListener('pointerover', (e) => { const x = zelleVon(e); if (x && !st) { ueber = x; markiere(); } });
      gitter.addEventListener('pointerleave', () => { if (!st) { ueber = null; markiere(); } });
      // a press that hardly moves is a click (empty cell: +0.5, pin: removed), a vertical drag changes the amount (up = more, below the middle = negative)
      gitter.addEventListener('pointerdown', (e) => {
        if (!bedienbar()) return;
        if (e.button !== undefined && e.button !== 0) return;
        const x = zelleVon(e);
        if (!x) return;
        if (st && jetzt() - st.t < STEHEN_MS) { e.preventDefault(); return; }
        e.preventDefault();
        gitter.focus?.();
        try { gitter.setPointerCapture(e.pointerId); } catch { /* synthetic or lost pointer: the drag still works inside the element */ }
        besetzt.add(e.pointerId);
        const w0 = wertAn(x.z, x.s);
        st = { ...x, id: e.pointerId, y0: e.clientY, y: e.clientY, w0, roh: w0, zuletzt: w0, bewegt: false, t: jetzt() };
        ueber = x;
        markiere();
      });
      gitter.addEventListener('pointermove', (e) => {
        if (!st || fremder(st, e)) return;
        if (!st.bewegt) {
          if (Math.abs(e.clientY - st.y0) < TIPP_PX / 2) return;
          st.bewegt = true;
        }
        st.roh = Math.max(-1, Math.min(1, st.roh + (st.y - e.clientY) / (STIFT_ZIEH_PX * (e.shiftKey || fein() ? REGLER_FEIN : 1))));
        st.y = e.clientY;
        st.t = jetzt();
        const w = stiftRunde(st.roh);
        if (w !== st.zuletzt) { st.zuletzt = w; pin(st.z, st.s, w); }
      });
      const losgelassen = (e, hoch) => {
        if (!st || fremder(st, e)) return;
        const hin = st;
        st = null; besetzt.delete(hin.id);
        if (hoch && !hin.bewegt) pin(hin.z, hin.s, hin.w0 !== 0 ? 0 : e.shiftKey ? -STIFT_KLICK : STIFT_KLICK);
        stiftFertig();
      };
      gitter.addEventListener('pointerup', (e) => losgelassen(e, true));
      gitter.addEventListener('pointercancel', (e) => losgelassen(e, false));
      gitter.addEventListener('lostpointercapture', (e) => losgelassen(e, false));
      gitter.addEventListener('contextmenu', (e) => {   // right click: a negative pin (or removes the pin there)
        if (!bedienbar()) return;
        const x = zelleVon(e);
        if (!x) return;
        e.preventDefault();
        pin(x.z, x.s, wertAn(x.z, x.s) !== 0 ? 0 : -STIFT_KLICK);
        stiftFertig();
      });
      // the wheel changes a pin it is over (an empty cell lets the page scroll); it ends after the idle time like the knob wheel
      gitter.addEventListener('wheel', (e) => {
        if (!bedienbar()) return;
        const x = zelleVon(e);
        if (!x) return;
        const w0 = wertAn(x.z, x.s);
        if (w0 === 0 && !(rad && rad.z === x.z && rad.s === x.s)) return;
        e.preventDefault();
        const r = -Math.sign(e.deltaY || e.deltaX);
        if (!r) return;
        rad = x;
        const w = stiftRunde(w0 + r * (e.shiftKey ? 0.01 : STIFT_RAD));
        if (w !== w0) pin(x.z, x.s, w);
        if (radT !== null) clearTimeout(radT);
        radT = setTimeout(() => { radT = null; rad = null; stiftFertig(); }, opt.radMs ?? RAD_MS);
      }, { passive: false });
      // keyboard: arrows move the cursor, Enter or Space sets or removes, + and - change the amount, Delete removes
      gitter.addEventListener('keydown', (e) => {
        const dz = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0, ds = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (dz || ds) {
          e.preventDefault();
          const a = ueber ?? { z: 0, s: 0 };
          ueber = { z: Math.min(STIFT_N - 1, Math.max(0, a.z + dz)), s: Math.min(STIFT_N - 1, Math.max(0, a.s + ds)) };
          markiere();
          return;
        }
        if (!ueber || !bedienbar()) return;
        const w0 = wertAn(ueber.z, ueber.s);
        let w = null;
        if (e.key === 'Enter' || e.key === ' ') w = w0 !== 0 ? 0 : STIFT_KLICK;
        else if (e.key === 'Delete' || e.key === 'Backspace') w = 0;
        else if (e.key === '+' || e.key === '=') w = stiftRunde(w0 + (e.shiftKey ? 0.01 : STIFT_RAD));
        else if (e.key === '-') w = stiftRunde(w0 - (e.shiftKey ? 0.01 : STIFT_RAD));
        if (w === null) return;
        e.preventDefault();
        if (w !== w0) pin(ueber.z, ueber.s, w);
      });
      gitter.addEventListener('keyup', (e) => { if (['Enter', ' ', 'Delete', 'Backspace', '+', '=', '-'].includes(e.key)) stiftFertig(); });
      gitter.addEventListener('blur', () => { if (!st) { ueber = null; markiere(); } });
      aufraeumen.push(() => { if (radT !== null) { clearTimeout(radT); radT = null; rad = null; stiftFertig(); } });
      // ---- Cabinet view: jacks on the sections and a cable per pin (only with a page `all`, see the header comment) ----
      if (mitKabeln) ctx.setzeMatrixKabel(({ platte, sektionen }) => {
        const fenster2 = d.defaultView ?? null;
        const hostStil = host.style ? host.style.position : undefined;
        if (host.style) host.style.position = 'relative';   // the overlay is positioned against the host; the plate (zoomed by the device window) stays untouched
        const svg = el('svg', 'fp-kabelsvg', undefined, true);
        svg.setAttribute('pointer-events', 'none');
        host.append(svg);
        const quelle = (z) => c.of.quellen[z] ?? null, ziel = (s) => c.of.ziele[s] ?? null;
        const buchsen = { q: [], z: [] };   // per row / column: [{ el }] (one jack each)
        const stelle = (art, nr, ort, titel, sektionId) => {
          const b = el('span', art === 'q' ? 'fp-buchse fp-buchse-aus' : 'fp-buchse fp-buchse-ein');
          b.dataset.buchse = `${art}${nr}`;
          b.setAttribute('role', 'button');
          b.setAttribute('title', titel);
          if (art === 'q') b.style.setProperty('--bc', KABEL_FARBEN[nr % KABEL_FARBEN.length]);
          const zielZelle = sektionId ? null : zellenVonId.get(ort);
          const sek = sektionen.get(ort);
          const platz = sek ? (titelVon.get(ort) ?? sek) : zielZelle ? (namenVon.get(zielZelle) ?? zielZelle) : null;
          if (!platz) return null;
          if (!sek && !namenVon.get(zielZelle)) b.classList.add('fp-buchse-lose');
          platz.append(b);
          return b;
        };
        for (let z = 0; z < STIFT_N; z++) if (typeof quelle(z) === 'string') { const b = stelle('q', z, quelle(z), `Source: ${sf.zeilen[z]}`, true); if (b) buchsen.q[z] = b; }
        for (let sp = 0; sp < STIFT_N; sp++) if (typeof ziel(sp) === 'string') { const b = stelle('z', sp, ziel(sp), `Destination: ${sf.spalten[sp]}`, sektionen.has(ziel(sp))); if (b) buchsen.z[sp] = b; }
        let kabel = [];   // [{ z, s, pfad, griff, w }]: what is drawn
        let hoverArt = null;   // { art: 'q'|'z'|'k', z?, s? }: the cable or jack under the pointer
        const sichtbar = () => alleSeiteId !== null && ctx.seite() === alleSeiteId && kabelAn;
        const mitte = (e, h0) => {
          const r = e?.getBoundingClientRect?.();
          if (!r || !(r.width > 0 || r.height > 0)) return null;
          return { x: r.left + r.width / 2 - h0.left, y: r.top + r.height / 2 - h0.top };
        };
        const kabelBeteiligt = (k) => hoverArt && (hoverArt.art === 'k' ? hoverArt.z === k.z && hoverArt.s === k.s : hoverArt.art === 'q' ? hoverArt.z === k.z : hoverArt.s === k.s);
        const faerbe = () => {   // the hovered cable (or every cable of the hovered jack) lights up, the others dim
          svg.classList.toggle('fp-kabel-dimm', hoverArt !== null);
          for (const k of kabel) { k.pfad.classList.toggle('fp-kabel-hell', !!kabelBeteiligt(k)); }
        };
        const aktive = () => feldStifte().filter((e) => e[0] === ansicht && e[3] !== 0 && buchsen.q[e[1]] && buchsen.z[e[2]]);
        const satzVon = (z, sp) => stiftSatz(sf.zeilen[z], sf.spalten[sp], wertAn(z, sp), bereichAn(sp));
        const hoverText = (h) => {
          if (h.art === 'k') return satzVon(h.z, h.s);
          const liste = aktive().filter((e) => (h.art === 'q' ? e[1] === h.z : e[2] === h.s));
          const teil = (e) => `${h.art === 'q' ? sf.spalten[e[2]] : sf.zeilen[e[1]]} (${e[3] > 0 ? '+' : '-'}${Math.abs(e[3]).toFixed(2)})`;
          if (h.art === 'q') return liste.length ? `${sf.zeilen[h.z]} is patched to ${liste.map(teil).join(', ')}` : `${sf.zeilen[h.z]}: no cable yet, click to patch it`;
          return liste.length ? `${sf.spalten[h.s]} receives ${liste.map(teil).join(', ')}` : `${sf.spalten[h.s]}: nothing patched, click a source jack first`;
        };
        const weise = (h) => { hoverArt = h; kabelInfo = h ? hoverText(h) : null; faerbe(); zeigeInfo(); };
        let zuletztKey = null;
        const zeichne = (erzwingen = false) => {
          const an = sichtbar();
          svg.classList.toggle('fp-kabel-aus', !an);
          platte.classList.toggle('fp-kabelan', an);
          if (kabelKnopf) { kabelKnopf.classList.toggle('an', kabelAn); kabelKnopf.setAttribute('aria-pressed', String(kabelAn)); }
          for (const art of ['q', 'z']) buchsen[art].forEach((b, i) => { if (b) b.classList.toggle('fp-an', art === 'q' && bewaffnet === i); });
          if (!an) { zuletztKey = null; svg.replaceChildren(); kabel = []; return; }
          const key = JSON.stringify([ansicht, feldStifte(), bewaffnet]);
          if (!erzwingen && key === zuletztKey) return;
          const h0 = host.getBoundingClientRect?.();
          if (!h0 || !(h0.width > 0)) { svg.replaceChildren(); kabel = []; return; }   // no layout (a test DOM, a hidden host): nothing to draw
          zuletztKey = key;
          svg.replaceChildren();
          kabel = [];
          const benutzt = new Set();
          const zeichneEins = (e, geist) => {
            const a = mitte(buchsen.q[e[1]], h0), b = mitte(buchsen.z[e[2]], h0);
            if (!a || !b) return;
            const hang = Math.min(140, 30 + Math.hypot(b.x - a.x, b.y - a.y) * 0.25);
            const dpfad = `M${a.x.toFixed(1)} ${a.y.toFixed(1)}C${a.x.toFixed(1)} ${(a.y + hang).toFixed(1)} ${b.x.toFixed(1)} ${(b.y + hang).toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
            const farbe = KABEL_FARBEN[e[1] % KABEL_FARBEN.length];
            const pfad = el('path', geist ? 'fp-kabel fp-kabel-geist' : 'fp-kabel', undefined, true);
            pfad.setAttribute('d', dpfad); pfad.setAttribute('stroke', farbe); pfad.setAttribute('fill', 'none'); pfad.setAttribute('stroke-linecap', 'round');
            pfad.setAttribute('stroke-width', geist ? '1' : (2 + 4 * Math.min(1, Math.abs(e[3]))).toFixed(2));
            if (geist) pfad.setAttribute('stroke-opacity', '0.3');
            if (!geist && e[3] < 0) pfad.setAttribute('stroke-dasharray', '7 5');
            pfad.setAttribute('pointer-events', 'none');
            svg.append(pfad);
            if (geist) return;
            benutzt.add(`q${e[1]}`); benutzt.add(`z${e[2]}`);
            const griff = el('path', 'fp-kabel-griff', undefined, true);   // a wide invisible stroke: the thin cable is hard to hit
            griff.setAttribute('d', dpfad); griff.setAttribute('fill', 'none'); griff.setAttribute('stroke', 'transparent'); griff.setAttribute('stroke-width', '14');
            griff.setAttribute('pointer-events', 'stroke');
            griff.dataset.z = String(e[1]); griff.dataset.s = String(e[2]);
            griff.addEventListener('pointerover', () => weise({ art: 'k', z: e[1], s: e[2] }));
            griff.addEventListener('pointerleave', () => weise(null));
            griff.addEventListener('click', (ev) => {   // a click on a cable pulls it out
              ev.stopPropagation?.();
              if (!bedienbar()) return;
              pin(e[1], e[2], 0); stiftFertig();
              weise(null);
            });
            griff.addEventListener('wheel', (ev) => {   // the wheel changes the amount, the gesture ends after the idle time of the grid
              if (!bedienbar()) return;
              const r = -Math.sign(ev.deltaY || ev.deltaX);
              ev.preventDefault?.();
              if (!r) return;
              const w0 = wertAn(e[1], e[2]);
              rad = { z: e[1], s: e[2] };
              const w = stiftRunde(w0 + r * (ev.shiftKey ? 0.01 : STIFT_RAD));
              if (w !== w0) pin(e[1], e[2], w);
              if (radT !== null) clearTimeout(radT);
              radT = setTimeout(() => { radT = null; rad = null; stiftFertig(); }, opt.radMs ?? RAD_MS);
            }, { passive: false });
            svg.append(griff);
            kabel.push({ z: e[1], s: e[2], pfad, griff, w: e[3] });
          };
          for (const e of feldStifte()) if (e[0] !== ansicht && e[3] !== 0 && buchsen.q[e[1]] && buchsen.z[e[2]]) zeichneEins(e, true);   // the other set: thin ghosts at the back
          for (const e of aktive()) zeichneEins(e, false);
          for (const art of ['q', 'z']) buchsen[art].forEach((b, i) => { if (b) b.classList.toggle('fp-benutzt', benutzt.has(`${art}${i}`)); });
          faerbe();
        };
        zeiger.push(() => zeichne(false));
        const entwaffne = () => { if (bewaffnet === null) return; bewaffnet = null; kabelInfo = null; zeige(); };
        buchsen.q.forEach((b, z) => {
          if (!b) return;
          b.addEventListener('click', (ev) => {
            ev.stopPropagation?.();
            if (!bedienbar()) return;
            if (bewaffnet === z) { entwaffne(); return; }
            bewaffnet = z; kabelInfo = null;
            zeige();
          });
          b.addEventListener('pointerdown', (ev) => ev.stopPropagation?.());
          b.addEventListener('pointerover', () => weise({ art: 'q', z }));
          b.addEventListener('pointerleave', () => weise(null));
        });
        buchsen.z.forEach((b, sp) => {
          if (!b) return;
          b.addEventListener('click', (ev) => {
            ev.stopPropagation?.();
            if (!bedienbar() || bewaffnet === null) return;
            const z = bewaffnet;
            bewaffnet = null;
            const w0 = wertAn(z, sp);
            pin(z, sp, w0 !== 0 ? 0 : ev.shiftKey ? -STIFT_KLICK : STIFT_KLICK);   // like a click in the grid
            stiftFertig();
            kabelInfo = satzVon(z, sp);
            zeige();
          });
          b.addEventListener('pointerdown', (ev) => ev.stopPropagation?.());
          b.addEventListener('pointerover', () => weise({ art: 'z', s: sp }));
          b.addEventListener('pointerleave', () => weise(null));
        });
        const taste = (ev) => { if (ev.key === 'Escape') entwaffne(); };
        d.addEventListener?.('keydown', taste);
        let geplant = false;
        const plane = () => {
          if (geplant) return;
          if (typeof fenster2?.requestAnimationFrame !== 'function') { zeichne(true); return; }
          geplant = true;
          fenster2.requestAnimationFrame(() => { geplant = false; zeichne(true); });
        };
        fenster2?.addEventListener?.('resize', plane);
        fenster2?.addEventListener?.('scroll', plane, { passive: true, capture: true });
        let beobachter = null;
        try { if (typeof fenster2?.ResizeObserver === 'function') { beobachter = new fenster2.ResizeObserver(plane); beobachter.observe(platte); } } catch { beobachter = null; }
        ctx.setzeKabelSeite(() => { zeichne(true); });
        aufraeumen.push(() => {
          d.removeEventListener?.('keydown', taste);
          fenster2?.removeEventListener?.('resize', plane);
          fenster2?.removeEventListener?.('scroll', plane, { capture: true });
          beobachter?.disconnect?.();
          if (host.style) host.style.position = hostStil ?? '';
          ctx.setzeKabelSeite(() => {});
        });
      });
    },
    label(c, zelle) { zelle.append(el('span', 'fp-text', c.text)); },
    spacer() { /* an empty cell */ },
  };
}
