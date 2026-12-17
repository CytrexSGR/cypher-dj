// RAWLINE housing, the step face (DOM): the pattern fields (direction, length, rate, swing), the grid (UP, the 13 keys of one octave, DOWN, ACCENT,
// SLIDE, LOOP,
// GATE; 16 steps a page, up to four pages), the editor of the selected step, the tools (RANDOM, MUTATE, MIDI, CLEAR, COPY, PASTE, UNDO, REDO) and the hints
// (the 256-beat pass limit, notes the grid cannot show). The model is rawline.js; every edit is ONE whole-cell write through the cell writer (lowline.js).
// baueRawlineFlaeche(slot, ctx, w) -> { knoten, felder, zeichne(), recAus(), schliesse() }. `w` is baueZellenSchreiber(...). While REC is lit the 13 keys of
// the editor and the computer keys play the track (rb_eingabe.js) and the grid is read only.
import { el } from '../page_state.js';
import { starteTakt } from '../session/waves.js';
import { neuerNotenSender } from './write.js';
import { baueRbEingabe } from './rb_eingabe.js';
import { RICHTUNGEN, swingSchreib, swingAnzeige, bauePlatzVerlauf } from './lowline.js';
import * as M from './rawline.js';
import { baueBereichWahl, bereichVon } from './area_choice.js';
import { fensterVon, seitenImFenster } from './gross_sequenz.js';
import { LL_SEITE, LL_SEITEN, LL_MAX, RASTER, BEREIT, schrittBeats, zellenLaenge, seitenZahl, schritteAusZelle, zelleAusSchritten,
  setzeSchritt, verborgenes,
  kuerze, laeuferSchritt, passZuLang, passBeats, schleifeAbdeckung, lageVon, hochRunter, tasteSetzen, MZ_PASS_BEATS_MAX, SCHLEIFE_WERTE,
  laengenFuer } from './rawline.js';
import { geisterNoten, baueEinzaehler } from './recording_leiste.js';
import { baueLaengenWahl, zeigeLaenge, gewaehlteLaenge } from './length_choice.js';
const LEN_TITEL = 'Length of the pattern in steps: 4, 8, 16 or 32 (at 1/16T 6, 12, 24 or 48: the same time, the server takes multiples of three there)';
const DICHT_AB = 2 * 16;   // more than two bars of steps: the grid draws dense cells (step count, not a knob limit)

const RICHTUNG_TEXT = { fwd: 'FWD', bwd: 'BWD', rnd: 'RND', pp: 'PP', pp2: 'PP2' };
const TASTEN = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B', 'C'];
const SCHWARZ = new Set([1, 3, 6, 8, 10]);
const GRUND_SPAETER = 'Arrives with a later task (not wired yet)';
const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
// a labelled key of the step face is a master key (bedien/key.css); the cells and piano keys are not
const tbTaste = (klasse, text, titel) => taste(`tb ${klasse}`, text, titel);
const tippFeld = (t) => { const tag = String(t?.tagName ?? '').toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  || t?.isContentEditable === true; };
const feld = (text, ...kinder) => { const l = el('label', 'rw-feld'); l.append(el('span', 'rw-feld-name', text), ...kinder); return l; };
const zahlFeld = (klasse, min, max, titel) => {
  const i = el('input', klasse);
  i.setAttribute('type', 'number'); i.setAttribute('min', String(min)); i.setAttribute('max', String(max)); i.setAttribute('step', '1');
  if (titel) i.title = titel;
  return i;
};
const waehler = (klasse, optionen, titel) => {
  const s = el('select', klasse); if (titel) s.title = titel;
  for (const [wert, text] of optionen) { const o = el('option', '', text); o.setAttribute('value', String(wert)); s.append(o); }
  return s;
};
const klemme = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

// the rows of the grid, top to bottom: field, name
const TASTEN_REIHEN = Array.from({ length: 13 }, (_, i) => 12 - i);
const REIHEN = [['up', 'UP'], ...TASTEN_REIHEN.map((t) => [`t${t}`, TASTEN[t]]), ['down', 'DOWN'], ['acc', 'ACCENT'], ['slide', 'SLIDE'], ['schleife',
  'LOOP'], ['gate', 'GATE']];
const ZELLEN_TEXT = {
  acc: (s) => (s.an && s.acc ? '●' : ''), slide: (s) => (s.an && s.slide ? '●' : ''),
  schleife: (s) => (s.an && s.schleife ? String(s.schleife) : ''), gate: (s) => (s.an ? 'NOTE' : 'REST'),
};
let zwischenablage = null;   // the copied cell, shared by all housings of the page (COPY, PASTE)

export function baueRawlineFlaeche(slot, ctx, w) {
  let zu = false, sel = 0, fest = null, fen = { ab: 0, n: LL_SEITE }, abo = null, spielOkt = 1, recZuletzt = false;
  const notenSender = ctx.noten ?? neuerNotenSender({ melde: ctx.melde });
  const wurzel = el('div', 'rw-flaeche'); wurzel.tabIndex = 0; wurzel.setAttribute('tabindex', '0');
  const spur0 = () => ctx.stand()?.spuren?.[0] ?? null;
  const rec = () => !!spur0()?.aufnahme;
  const lauf = () => spur0()?.lauf ?? ctx.stand()?.lauf;
  const zelleJetzt = () => w.zelle();
  // UNDO / REDO: the cells of the edited pattern before and after the edits of this page; a pattern change ends it (pattern_history.js)
  const hist = bauePlatzVerlauf(ctx, w, { einzeln: true });
  const schritteJetzt = () => { const z = zelleJetzt(); return schritteAusZelle(z, zellenLaenge(z)); };

  // every edit of the pattern goes through here: the cell before it is kept for UNDO
  const schreibe = (neu) => hist.schreibe(neu);

  // ---------- pattern fields ----------
  const felder = el('div', 'rw-felder');
  const richtungWahl = waehler('rw-richtung', RICHTUNGEN.map((r) => [r, RICHTUNG_TEXT[r]]), 'Play direction of the pattern');
  const lenFeld = baueLaengenWahl('rw-len', LEN_TITEL);
  const rateWahl = waehler('rw-rate', RASTER.map(([n, b]) => [b, n]), 'Step rate of the pattern: the steps stay, the beats follow');
  const swingFeld = zahlFeld('rw-swing', 0, 50, 'Swing 0 to 50 (the machine swing is 50 + 0.6 x this)');
  felder.append(feld('DIRECTION', richtungWahl), feld('LENGTH', lenFeld), feld('RATE', rateWahl), feld('SWING', swingFeld));

  // ---------- page keys and grid ----------
  const seitenReihe = el('div', 'rw-seiten'), seitenTasten = [];
  for (let p = 0; p < LL_SEITEN; p++) {
    const b = tbTaste('rw-seite-taste tb-klein', String(p + 1), `Steps ${p * LL_SEITE + 1} to ${(p + 1) * LL_SEITE}`); b.dataset.seite = String(p);
    b.addEventListener('click', () => { if (b.disabled) return; fest = p * LL_SEITE; if (Math.floor(sel / LL_SEITE) !== p) sel = p * LL_SEITE; zeichne(); });
    seitenTasten.push(b); seitenReihe.append(b);
  }
  const gitter = el('div', 'rw-gitter sz-vars'), zellen = {}, reihen = {};   // zellen[feld][c]: c counts from the first step of the window
  let spalten = 0;
  for (const [fk, name] of REIHEN) {
    const reihe = el('div', 'rw-reihe'); reihe.dataset.feld = fk;
    reihe.append(el('span', 'rw-reihe-name', name));
    reihen[fk] = { reihe, name }; zellen[fk] = [];
    gitter.append(reihe);
  }
  // the grid holds as many columns as the window shows (at least one page); only rebuilt when that number changes
  function baueSpalten(n) {
    if (n === spalten) return;
    spalten = n; gitter.classList.toggle('dicht', n > DICHT_AB); gitter.style.setProperty('--rw-spalten', String(n)); gitter.style.setProperty('--rw-zmin', n > DICHT_AB ? '17px' : n > 16 ? '24px' : '28px');
    for (const [fk] of REIHEN) {
      const { reihe, name } = reihen[fk];
      for (const b of zellen[fk]) b.remove();
      zellen[fk] = Array.from({ length: n }, (_, c) => {
        const b = taste(`sz rw-zelle${/^t\d+$/.test(fk) && SCHWARZ.has(Number(fk.slice(1))) ? ' viertel' : ''}`, '', `${name}, step ${c + 1} of the window`);
        b.dataset.feld = fk; b.dataset.schritt = String(c);
        b.addEventListener('click', () => klickZelle(fk, fen.ab + c, b));
        reihe.append(b);
        return b;
      });
    }
  }
  baueSpalten(LL_SEITE);
  const bereichReihe = el('div', 'rw-bereich-reihe');
  const bereichWahl = baueBereichWahl(null, { seite: ctx.seite ?? (ctx.seite = {}), beiAenderung: () => { fest = null; zeichne(); ctx.beiAenderung?.(); } });
  const einzaehler = baueEinzaehler();
  bereichReihe.append(bereichWahl.knoten, seitenReihe, einzaehler.knoten);
  function klickZelle(fk, i, b) {
    if (b.disabled) return;
    sel = i;
    if (rec()) { zeichne(); return; }
    const s = schritteJetzt(), cur = s[i];
    if (!cur) { zeichne(); return; }
    if (fk === 'gate') { aendere({ an: !cur.an }); return; }
    if (fk === 'up' || fk === 'down') { if (cur.an) schreibeSchritte(s.map((x, j) => (j === i ? hochRunter(x,
      fk === 'up' ? 1 : -1) : x))); else zeichne(); return; }
    if (fk === 'acc' || fk === 'slide') { if (cur.an) aendere({ [fk]: cur[fk] ? 0 : 1 }); else zeichne(); return; }
    if (fk === 'schleife') { schleifeWeiter(s, i); return; }
    const t = Number(fk.slice(1));   // a key row
    if (cur.an && lageVon(cur.ton).taste === t) { zeichne(); return; }
    const basis = cur.an ? cur : { ...cur, ton: vorherTon(s, i) };
    aendere({ an: true, ton: tasteSetzen(basis, t).ton });
  }
  // the pitch of the nearest note before step i (a new note starts there), else c
  function vorherTon(s, i) { for (let j = i - 1; j >= 0; j--) if (s[j].an) return s[j].ton; return M.RW_BASIS; }
  function schleifeWeiter(s, i) {
    const wert = s[i].schleife, k = SCHLEIFE_WERTE.indexOf(wert);
    const naechster = k < 0 ? SCHLEIFE_WERTE[0] : k + 1 < SCHLEIFE_WERTE.length ? SCHLEIFE_WERTE[k + 1] : 0;
    const neu = M.schleifeSetzen(s, i, naechster);
    if (neu) schreibeSchritte(neu); else zeichne();
  }

  // ---------- editor of the selected step ----------
  const bearbeiten = el('div', 'rw-bearbeiten');
  const bearbKopf = el('span', 'rw-bearb-kopf', 'STEP 1');
  const klavier = el('div', 'rw-klavier'), klaviertasten = [];
  for (let t = 0; t <= 12; t++) {
    const b = taste(`rw-taste${SCHWARZ.has(t) ? ' schwarz' : ''}`, TASTEN[t], `Key ${TASTEN[t]}`); b.dataset.taste = String(t);
    b.addEventListener('click', () => {
      if (rec()) return;
      const s = schritteJetzt(), cur = s[sel];
      if (!cur) return;
      const basis = cur.an ? cur : { ...cur, ton: vorherTon(s, sel) };
      aendere({ an: true, ton: tasteSetzen(basis, t).ton });
    });
    klaviertasten.push(b); klavier.append(b);
  }
  const anTaste = tbTaste('rw-an', 'NOTE', 'Switch the step on or off (space)');
  anTaste.addEventListener('click', () => { if (!rec()) aendere({ an: !schritteJetzt()[sel]?.an }); });
  const gateFeld = zahlFeld('rw-gate', 10, 100, 'Gate in percent of a step; 100 reaches over the next start (glide only with SLIDE there)');
  gateFeld.setAttribute('step', '10');
  gateFeld.addEventListener('change', () => {
    const v = Number(gateFeld.value);
    if (!Number.isFinite(v) || gateFeld.value === '' || !schritteJetzt()[sel]?.an || rec()) { zeichne(); return; }
    aendere({ gate: v });
  });
  const legato = tbTaste('rw-legato', 'LEGATO', 'Gate 100 percent: reaches into the next note (glide only with SLIDE on it, else a new attack)');
  legato.addEventListener('click', () => { if (!rec() && schritteJetzt()[sel]?.an) aendere({ gate: 100 }); });
  const accTaste = tbTaste('rw-acc-taste', 'ACCENT', 'Accent (a)'), slideTaste = tbTaste('rw-slide-taste', 'SLIDE', 'Slide into this note (s)');
  accTaste.addEventListener('click', () => { if (!rec() && schritteJetzt()[sel]?.an) aendere({ acc: schritteJetzt()[sel].acc ? 0 : 1 }); });
  slideTaste.addEventListener('click', () => { if (!rec() && schritteJetzt()[sel]?.an) aendere({ slide: schritteJetzt()[sel].slide ? 0 : 1 }); });
  const zeile = (...k) => { const d = el('div', 'rw-bearb-zeile'); d.append(...k); return d; };
  bearbeiten.append(zeile(bearbKopf, anTaste, feld('GATE %', gateFeld), legato, accTaste, slideTaste), klavier);

  // ---------- tools ----------
  const werkzeuge = el('div', 'rw-werkzeuge');
  const zufallTaste = tbTaste('rw-zufall', 'RANDOM', 'Draw a new pattern'), mutiereTaste = tbTaste('rw-mutiere', 'MUTATE', 'Change a few steps of the pattern');
  const midiAus = tbTaste('rw-midi-aus', 'MIDI OUT', 'Send the pattern as MIDI'), midiEin = tbTaste('rw-midi-ein', 'MIDI IN', 'Read a pattern from MIDI');
  const leeren = tbTaste('rw-leeren tb-gefahr', 'CLEAR', 'Clear this pattern (the project undo brings it back)');
  const kopieren = tbTaste('rw-kopieren', 'COPY', 'Copy this pattern'), einfuegen = tbTaste('rw-einfuegen', 'PASTE', 'Paste the copied pattern here');
  const undo = tbTaste('rw-undo', 'UNDO', 'Take back the last edit of the pattern'), redo = tbTaste('rw-redo', 'REDO', 'Do the edit again');
  werkzeuge.append(zufallTaste, mutiereTaste, midiAus, midiEin, leeren, kopieren, einfuegen, undo, redo);
  const modusWahl = waehler('rw-zufall-modus', M.ZUFALL_MODI.map(([m, t]) => [m, t]), 'What RANDOM draws: notes, accents and slides, or both');
  modusWahl.value = 'alles';
  werkzeuge.insertBefore(modusWahl, mutiereTaste);
  // the server draws the cell (one undo step of the project); the cell before it is kept for the UNDO of the page
  function zufall(art) {
    const q = M.zufallAnfrage(art, { modus: modusWahl.value, seed: Math.floor(Math.random() * 0x100000000) }, ctx.platz, w.mSlot());
    if (!q) return null;
    const zuruecknehmen = hist.merke();
    return Promise.resolve(ctx.sende(q.pfad, q.daten)).then((r) => { if (!r?.ok) zuruecknehmen(); zeichne(); return r; });
  }
  // MIDI OUT writes the pattern as a .mid into the project folder (the page shows where); MIDI IN takes a picked or dropped file
  const midiStatus = el('span', 'rw-midi-status'); midiStatus.hidden = true; midiStatus.setAttribute('role', 'status');
  const midiDatei = el('input', 'rw-midi-datei'); midiDatei.setAttribute('type', 'file'); midiDatei.setAttribute('accept', '.mid,.midi,audio/midi');
  midiDatei.hidden = true;
  const zeigeMidi = (text, fehler = false) => { midiStatus.textContent = text; midiStatus.hidden = false; midiStatus.classList.toggle('fehler', fehler); };
  midiAus.addEventListener('click', () => {
    const q = M.midiHaken.aus(ctx.platz, w.mSlot());
    if (!q || midiAus.disabled || rec()) return;
    Promise.resolve(ctx.sende(q.pfad, q.daten)).then((r) => {
      if (zu) return;
      const j = r?.j ?? {};
      if (r?.ok) {
        const n = j.noten ?? 0;
        zeigeMidi(`MIDI written: ${j.ordner}/${j.datei} (${n} note${n === 1 ? '' : 's'}) in the project folder`);
        ctx.melde?.(`MIDI written: ${j.datei}`);
      }
      else zeigeMidi(`MIDI out refused: ${j.text ?? j.fehler ?? 'unknown'}`, true);
    });
  });
  /** Reads a MIDI file (a File or anything with `name` and `arrayBuffer()`) into the edited pattern: one request, one undo step of the project. */
  async function midiHerein(datei) {
    if (zu || rec() || !datei) return null;
    let bytes;
    try { bytes = new Uint8Array(await datei.arrayBuffer()); } catch (e) { zeigeMidi(`MIDI in: the file cannot be read (${e.message})`, true); return null; }
    const q = M.midiHaken.ein(ctx.platz, w.mSlot(), bytes, datei.name);
    if (!q) { zeigeMidi('MIDI in: the file is empty', true); return null; }
    const zuruecknehmen = hist.merke();
    const r = await Promise.resolve(ctx.sende(q.pfad, q.daten));
    if (!r?.ok) { zuruecknehmen(); zeigeMidi(`MIDI in refused: ${r?.j?.text ?? r?.j?.fehler ?? 'unknown'}`, true); }
    else zeigeMidi(`MIDI read: ${datei.name ?? 'file'}`);
    zeichne();
    return r;
  }
  midiEin.addEventListener('click', () => { if (!midiEin.disabled && !rec()) { midiDatei.value = ''; midiDatei.click(); } });
  midiDatei.addEventListener('change', () => { const f = midiDatei.files?.[0]; if (f) midiHerein(f); });
  wurzel.addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes?.('Files')) e.preventDefault?.(); });
  wurzel.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (!f) return; e.preventDefault?.(); midiHerein(f); });
  zufallTaste.addEventListener('click', () => { if (!zufallTaste.disabled && !rec()) zufall('random'); });
  mutiereTaste.addEventListener('click', () => { if (!mutiereTaste.disabled && !rec()) zufall('mutate'); });
  leeren.addEventListener('click', () => {
    if (rec()) return;
    hist.leere();
    ctx.sende('/maschine/muster', { platz: ctx.platz, aktion: 'leeren', muster: w.mSlot(), spur: 1, nach_spur: 1 });
  });
  kopieren.addEventListener('click', () => {
    const z = zelleJetzt();
    if (!z) return;
    zwischenablage = JSON.parse(JSON.stringify(z));
    zeichne();
  });
  einfuegen.addEventListener('click', () => {
    if (!zwischenablage || rec()) return;
    const z = JSON.parse(JSON.stringify(zwischenablage));
    // ids belong to the cell it came from: the server gives new ones
    delete z.id;
    z.noten = (z.noten ?? []).map(({ id, ...n }) => n);
    if (z.huellkurven) z.huellkurven = z.huellkurven.map(({ id, ...h }) => h);
    z.name = `P${w.mSlot()}`; z.farbe = w.mSlot() - 1;
    schreibe(z);
  });
  undo.addEventListener('click', () => { if (!undo.disabled) hist.zurueck(); });
  redo.addEventListener('click', () => { if (!redo.disabled) hist.vor(); });

  const passGrenze = el('p', 'rw-passgrenze'); passGrenze.hidden = true;
  const hinweis = el('p', 'rw-hinweis', 'This pattern has notes or steps the grid does not show (kept as they are)'); hinweis.hidden = true;
  const knoten = el('div', 'rw-schritte');
  // the head line of the grid: step pages on the left, the pattern fields (DIRECTION, LENGTH, RATE, SWING) on the right
  const gitterKopf = el('div', 'rw-gitter-kopf'); gitterKopf.append(bereichReihe, felder);
  knoten.append(gitterKopf, gitter, bearbeiten, werkzeuge, midiStatus, midiDatei, passGrenze, hinweis);
  wurzel.append(knoten);
  slot.append(wurzel);
  const eingabe = baueRbEingabe({ tasten: klaviertasten, wurzel, oktave: () => spielOkt - 1, akzent: () => false, sender: notenSender,
    platz: ctx.platz, nr: 1 });

  // ---------- writing ----------
  function schreibeSchritte(neueSchritte) { schreibe(zelleAusSchritten(neueSchritte, zelleJetzt(), { name: `P${w.mSlot()}`, farbe: w.mSlot() - 1 })); }
  function aendere(patch) {
    const s = schritteJetzt();
    if (sel >= s.length) return;
    schreibeSchritte(setzeSchritt(s, sel, patch));
  }
  richtungWahl.addEventListener('change', () => {
    const r = richtungWahl.value;
    if (!RICHTUNGEN.includes(r)) { zeichne(); return; }
    const z = { ...(zelleJetzt() ?? w.neueZelle()) };
    if (r === 'fwd') delete z.richtung; else z.richtung = r;
    schreibe(z);
  });
  lenFeld.addEventListener('change', () => {
    const alt = zelleJetzt(), n = gewaehlteLaenge(lenFeld, laengenFuer(schrittBeats(alt)));
    if (n === null) { zeichne(); return; }
    if (alt && n === zellenLaenge(alt)) { zeichne(); return; }
    if (sel >= n) sel = n - 1;
    schreibe(kuerze(alt ? zelleAusSchritten(schritteAusZelle(alt, n), alt) : w.neueZelle(), n));
  });
  rateWahl.addEventListener('change', () => {
    const neu = M.rateSetzen(zelleJetzt() ?? w.neueZelle(), Number(rateWahl.value));
    if (!neu) { zeichne(); return; }
    sel = Math.min(sel, zellenLaenge(neu) - 1);
    schreibe(neu);
  });
  swingFeld.addEventListener('change', () => {
    const v = Number(swingFeld.value);
    if (!Number.isFinite(v) || swingFeld.value === '') { zeichne(); return; }
    ctx.sende('/maschine/befehle', { platz: ctx.platz, label: 'Swing', befehle: [{ befehl: 'maschine_aendern', platz: ctx.platz, swing: swingSchreib(v) }] });
  });

  // ---------- keyboard ----------
  wurzel.addEventListener('keydown', (e) => {
    if (tippFeld(e.target) || rec()) return;
    const s = schritteJetzt(), cur = s[sel];
    const tu = (f) => { e.preventDefault?.(); f(); };
    const gehe = (n) => { sel = klemme(n, 0, Math.min(s.length, LL_MAX) - 1); fest = sel; zeichne(); };
    switch (e.key) {
      case 'ArrowLeft': return tu(() => gehe(sel - 1));
      case 'ArrowRight': return tu(() => gehe(sel + 1));
      case 'ArrowUp': return tu(() => { if (cur?.an) aendere({ ton: cur.ton + 1 }); });
      case 'ArrowDown': return tu(() => { if (cur?.an) aendere({ ton: cur.ton - 1 }); });
      case 'a': return tu(() => { if (cur?.an) aendere({ acc: cur.acc ? 0 : 1 }); });
      case 's': return tu(() => { if (cur?.an) aendere({ slide: cur.slide ? 0 : 1 }); });
      case ' ': return tu(() => aendere({ an: !cur?.an }));
      default:
    }
  });

  // ---------- drawing ----------
  function licht() {
    if (zu) return;
    const l = lauf();
    const spielt = l && l.muster != null && l.muster === w.mSlot();
    const i = spielt ? laeuferSchritt(l, zelleJetzt(), ctx.beat?.()) : null;
    if (i !== null && fest === null) {   // the window follows the playhead: a new page is a redraw, nothing else is rebuilt
      const nf = fensterVon({ bereich: bereichVon(ctx.seite), laenge: Math.min(zellenLaenge(zelleJetzt()), LL_MAX), lauf: i, fest });
      if (nf.ab !== fen.ab || nf.n !== fen.n) { zeichne(); return; }
    }
    for (const fk of Object.keys(zellen)) zellen[fk].forEach((b, c) => b.classList.toggle('lauf', i !== null && fen.ab + c === i));
  }
  function takt() {
    const l = lauf();
    const soll = !!l && l.muster != null && l.muster === w.mSlot();
    if (soll && !abo) abo = starteTakt(licht);
    else if (!soll && abo) { abo(); abo = null; }
  }
  const setzeWert = (k, v) => { if (k.value !== String(v)) k.value = String(v); };
  function zeichne() {
    if (zu) return;
    w.abgleich();
    hist.waehle();   // a pattern change ends the history
    const z = zelleJetzt(), s = schritteAusZelle(z, zellenLaenge(z)), gespielt = rec();
    const seiten = seitenZahl(s.length);
    if (sel >= s.length) sel = s.length - 1;
    const l = lauf(), spielt = l && l.muster != null && l.muster === w.mSlot();
    fen = fensterVon({ bereich: bereichVon(ctx.seite), laenge: Math.min(s.length, LL_MAX), lauf: spielt ? laeuferSchritt(l, z, ctx.beat?.()) : null, fest });
    baueSpalten(Math.max(LL_SEITE, fen.n));
    bereichWahl.zeichne();
    const imFenster = seitenImFenster(fen);
    seitenTasten.forEach((b, p) => { const an = imFenster.includes(p); b.disabled = p >= seiten; b.classList.toggle('an', an); b.setAttribute('aria-pressed', String(an)); });
    const deckung = schleifeAbdeckung(s);
    einzaehler.zeige(ctx.stand?.(), 1);
    const geister = geisterNoten(ctx.stand(), 1);   // the open notes of the take: a dashed step on the key row of the pitch
    for (const [fk] of REIHEN) {
      zellen[fk].forEach((b, c) => {
        const i = fen.ab + c, st = s[i], aus = c >= fen.n || i >= s.length || i >= LL_MAX, an = !aus && !!st?.an;
        b.dataset.schritt = String(i);   // the step number of the whole pattern, not of the page
        b.disabled = aus;
        b.classList.toggle('aus', aus);
        b.classList.toggle('takt', !aus && i % 16 === 0);
        b.classList.toggle('gewaehlt', i === sel && !aus);
        b.setAttribute('aria-pressed', String(i === sel && !aus));
        let lit = false;
        if (fk === 'up') lit = an && M.tonOkt(st.ton) >= 1;
        else if (fk === 'down') lit = an && M.tonOkt(st.ton) < 0;
        else if (fk === 'acc' || fk === 'slide') lit = an && !!st[fk];
        else if (fk === 'gate') lit = an;
        else if (fk === 'schleife') lit = an && st.schleife > 0;
        else lit = an && lageVon(st.ton).taste === Number(fk.slice(1));
        b.classList.toggle('an', lit);
        b.classList.toggle('geist', !aus && /^t\d+$/.test(fk) && geister.some((g) => g.schritt === i && Number.isFinite(g.ton) && lageVon(g.ton).taste === Number(fk.slice(1))));
        b.textContent = aus ? '' : ZELLEN_TEXT[fk] ? ZELLEN_TEXT[fk](st) : '';
        if (fk === 'schleife') {
          const d = deckung.find((r) => i >= r.von && i <= r.bis);
          b.classList.toggle('deckt', !aus && !!d);
          b.classList.toggle('rand-links', !aus && !!d && i === d.von); b.classList.toggle('rand-rechts', !aus && !!d && i === d.bis);
          b.disabled = aus || !an || !BEREIT.schleife;
          b.title = !BEREIT.schleife ? `LOOP: ${GRUND_SPAETER}` : !an && !aus ? 'LOOP: a rest has no loop' : 'LOOP: click to cycle 2, 3, 4, 8, 16, off';
        }
      });
    }
    const cur = s[sel], an = !!cur?.an;
    bearbKopf.textContent = `STEP ${sel + 1}`;
    klaviertasten.forEach((b, t) => b.classList.toggle('an', an && lageVon(cur.ton).taste === t));
    anTaste.classList.toggle('an', an); anTaste.setAttribute('aria-pressed', String(an));
    anTaste.textContent = an ? 'NOTE' : 'REST';
    for (const k of [legato, accTaste, slideTaste, gateFeld]) k.disabled = !an || gespielt;
    accTaste.classList.toggle('an', an && !!cur.acc); slideTaste.classList.toggle('an', an && !!cur.slide);
    accTaste.setAttribute('aria-pressed', String(an && !!cur.acc)); slideTaste.setAttribute('aria-pressed', String(an && !!cur.slide));
    legato.classList.toggle('an', an && cur.gate === 100);
    setzeWert(gateFeld, an ? cur.gate : '');
    setzeWert(richtungWahl, z?.richtung ?? 'fwd');
    zeigeLaenge(lenFeld, s.length > LL_MAX ? LL_MAX : s.length, laengenFuer(schrittBeats(z)));
    lenFeld.disabled = gespielt; lenFeld.title = gespielt ? 'Stop REC to change the length' : LEN_TITEL;
    setzeWert(rateWahl, schrittBeats(z));
    rateWahl.disabled = !BEREIT.rate || gespielt;
    setzeWert(swingFeld, swingAnzeige(ctx.stand()?.swing));
    for (const [b, bereit] of [[zufallTaste, BEREIT.zufall], [mutiereTaste, BEREIT.zufall && !!z?.noten?.length], [midiAus, BEREIT.midi && !!z?.noten?.length],
      [midiEin, BEREIT.midi]]) b.disabled = !bereit || gespielt;
    midiAus.title = z?.noten?.length ? 'Write the pattern as a MIDI file into the project folder' : 'MIDI OUT: this pattern has no notes yet';
    midiEin.title = 'Read a MIDI file into this pattern (pick one, or drop it on the pattern)';
    modusWahl.disabled = gespielt;
    kopieren.disabled = !z; einfuegen.disabled = !zwischenablage || gespielt;
    undo.disabled = !hist.kannZurueck() || gespielt; redo.disabled = !hist.kannVor() || gespielt;
    leeren.disabled = gespielt;
    const lang = !!z && passZuLang(z);
    passGrenze.hidden = !lang;
    if (lang) passGrenze.textContent =
      `One pass is ${Math.round(passBeats(z))} beats, the server takes at most ${MZ_PASS_BEATS_MAX}: shorten the pattern, speed it up or change the direction`;
    hinweis.hidden = !verborgenes(z, s);
    if (gespielt !== recZuletzt) { recZuletzt = gespielt; if (gespielt) eingabe.an(); else eingabe.aus(); }
    takt();
    licht();
  }
  return {
    knoten: wurzel, felder, zeichne, midiHerein,
    /** The history for the housing key (Ctrl+Z): `kann(aktion)` is true when there is a step and REC is off. */
    kann: (aktion) => !rec() && (aktion === 'zurueck' ? hist.kannZurueck() : hist.kannVor()),
    zurueck: () => hist.zurueck(), vor: () => hist.vor(),
    recAus: () => eingabe.aus(),
    schliesse() { zu = true; bereichWahl.schliesse(); eingabe.schliesse(); if (abo) { abo(); abo = null; } wurzel.remove(); },
  };
}
