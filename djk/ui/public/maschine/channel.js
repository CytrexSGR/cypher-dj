// One mixer strip of a machine: a unit (ziel 1..n) or the master column (ziel 'master'). It writes POST /maschine/kanal {platz, ziel, ...fields}
// (INTERFACES 20.42): MIX fader, PAN, DIST, PCF (FREQ, RES, mode key LP/BP/HP), COMP, DELAY and MUTE; the master adds DELAY FBACK.
// A control that is moved sends with one request in flight and the latest value following it (pattern of loopdeck/view.js); a control in the hand or
// with a write in flight ignores the stand until it is released, so a turned knob does not jump back. The stand (`stand.kanal[ziel]`) is the truth when
// the control is idle: a refused write shows the server sentence (the write chain does) and the control returns to the stand value.
// Every knob shows its value under its name (button_value.js: "40 %", "800 Hz", "-12.0 dB", PAN "L 30" / "C" / "R 30"), like the knobs of the LOWLINE and RAWLINE decks.
// baueKanal(slot, { sende(pfad, daten) -> Promise<{ok, j}>, platz, ziel, stand?() -> KanalStand | null, melde?(text, isError), kompakt?,
//   felder?: string[] (a subset of mix pan dist pcf komp delay mute: only these controls are built; absent = the full set, or the compact one),
//   kopf?: string | null (the head text; null = no head) }) -> { zeichne(stand: KanalStand | null), schliesse() }.
import { el } from '../page_state.js';
import { knopf, SEND_OPT } from '../session/strip.js';
import { KERN, kernAusX, kernZuX } from '../curves.js';
import { kanalWertText } from './button_value.js';
import { markDoor } from '../face/wet_door.js';

const FADER_MIN = -200, FADER_MAX = 6;   // mirrors FADER_MIN / FADER_MAX of project/model_types.ts
const PCF_MODI = ['lp', 'bp', 'hp'];
const PCF_FREQ = [40, 12000];
const DELAY_FB_MAX = 0.9;   // mirrors DELAY_FB_MAX of project/machine_channel.ts
export const DELAY_GRUND = 'DELAY is not available: all returns of the mixer are in use';
const KOMPAKT = new Set(['mix', 'mute']);   // the compact place strip (DJ place unit rows) keeps these
export const TAKT_FELDER = ['mix', 'pan', 'delay', 'mute'];   // the strip of a TAKT track: no stage of its own (DIST, PCF, COMP stay off the face)

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const rund = (x, n) => Math.round(x * n) / n;

export function baueKanal(slot, opt) {
  const { sende, platz, ziel } = opt;
  const master = ziel === 'master';
  const kompakt = opt.kompakt === true;
  let zu = false, letzter = null;
  const gehalten = new Set(), inFlug = new Map(), fluege = new Map();   // control key -> in the hand / writes in flight / { laeuft, spaeter }
  const frei = (k) => !(inFlug.get(k) > 0) && !gehalten.has(k);
  const felder = Array.isArray(opt.felder) ? new Set(opt.felder) : null;
  const hat = (k) => (felder ? felder.has(k) : !kompakt || KOMPAKT.has(k));

  const wurzel = el('div', `kz${master ? ' kz-master' : ''}${kompakt ? ' kz-kompakt' : ''}`);
  wurzel.dataset.ziel = String(ziel);
  if (opt.kopf !== null) wurzel.append(el('div', 'kz-kopf', opt.kopf ?? (master ? 'MASTER' : `UNIT ${ziel}`)));

  // one control write: one request in flight per control, the latest value follows it
  function schicke(key, felder) {
    const f = fluege.get(key) ?? { laeuft: false, spaeter: null };
    fluege.set(key, f);
    if (f.laeuft) { f.spaeter = felder; return; }
    f.laeuft = true;
    inFlug.set(key, (inFlug.get(key) ?? 0) + 1);
    Promise.resolve(sende('/maschine/kanal', { platz, ziel, ...felder })).then((r) => {
      const abgelehnt = r?.j?.abgelehnt;
      if (r?.ok && Array.isArray(abgelehnt) && abgelehnt.length > 0) opt.melde?.(DELAY_GRUND, true);
    }, () => {}).finally(() => {
      f.laeuft = false;
      inFlug.set(key, inFlug.get(key) - 1);
      if (f.spaeter) { const d = f.spaeter; f.spaeter = null; schicke(key, d); return; }
      if (!zu) zeichne(opt.stand?.() ?? letzter);
    });
  }

  const regler = {};   // key -> { setze(stand), gesperrt(bool, titel) }
  const box = (key, text) => { const b = el('div', 'kz-box'); b.dataset.box = key; b.append(el('span', 'kz-name', text)); return b; };

  // MIX: the vertical fader on the fader law of the mixer (dB -200..+6)
  if (hat('mix')) {
    const b = box('mix', master ? 'LEVEL' : 'MIX');
    const f = el('input', 'kz-fader'); f.setAttribute('type', 'range'); f.setAttribute('min', '0'); f.setAttribute('max', '1'); f.setAttribute('step', '0.001');
    if (!kompakt) f.setAttribute('orient', 'vertical');
    f.setAttribute('aria-label', master ? 'Master level' : `MIX of unit ${ziel}`); f.dataset.kz = 'mix';
    const dbVon = (x) => rund(Math.max(FADER_MIN, Math.min(FADER_MAX, kernAusX(KERN.spur_fader, x))), 10);
    f.addEventListener('pointerdown', () => gehalten.add('mix'));
    for (const art of ['pointerup', 'pointercancel', 'change']) {
      f.addEventListener(art, () => { gehalten.delete('mix'); if (!zu) zeichne(opt.stand?.() ?? letzter); });
    }
    f.addEventListener('input', () => schicke('mix', { fader_db: dbVon(Number(f.value)) }));
    b.append(f);
    regler.mix = { setze: (s) => { if (frei('mix')) f.value = String(rund(kernZuX(KERN.spur_fader, s.fader_db), 10000)); } };
    wurzel.append(b);
  }

  // a knob: `feld(v)` makes the request fields, `von(stand)` the value shown
  function knopfBox(key, text, o, feld, von, titel) {
    if (!hat(key)) return null;
    const b = box(key, text), wert = el('span', 'kz-wert', kanalWertText(key, o.neutral ?? o.min));   // the readout, as under a LOWLINE knob
    let gesperrt = false;
    const k = knopf(o.neutral ?? o.min, (v) => {
      if (gesperrt) { const w = von(letzter) ?? o.neutral ?? o.min; k.setze(w); wert.textContent = kanalWertText(key, w); return; }
      wert.textContent = kanalWertText(key, v);
      schicke(key, feld(v));
    }, { klasse: 'knopf kz-knopf', label: text, titel: titel ?? text, schritt: 0.02, rund: 1000, ...o });
    k.knoten.dataset.kz = key;
    b.prepend(k.knoten);
    b.append(wert);
    regler[key] = {
      setze: (s) => { if (!k.gegriffen() && frei(key)) { const w = von(s); if (typeof w === 'number' && Number.isFinite(w)) { k.setze(w); wert.textContent = kanalWertText(key, w); } } },
      sperre: (an, grund) => {
        gesperrt = an; k.knoten.setAttribute('aria-disabled', String(an)); k.knoten.classList.toggle('gesperrt', an);
        k.knoten.title = an ? grund : (titel ?? text);
      },
    };
    return b;
  }
  const reihe1 = el('div', 'kz-reihe');
  if (!master) reihe1.append(...[knopfBox('pan', 'PAN', { min: -1, max: 1, neutral: 0 }, (v) => ({ pan: v }), (s) => s?.pan)].filter(Boolean));
  const dist = knopfBox('dist', 'DIST', { min: 0, max: 1, neutral: 0 }, (v) => ({ dist: v }), (s) => s?.dist, 'DIST: drive of the saturation stage, 0 is off');
  if (dist) reihe1.append(dist);
  wurzel.append(reihe1);

  if (hat('pcf')) {
    const g = el('div', 'kz-gruppe'); g.dataset.gruppe = 'pcf';
    g.append(el('span', 'kz-gruppen-name', 'PCF'));
    const modus = taste('kz-modus tb tb-klein', 'LP', 'PCF mode: low-pass, band-pass, high-pass'); modus.dataset.kz = 'pcf-modus';
    let modusJetzt = 'lp';
    modus.addEventListener('click', () => schicke('pcf-modus', { pcf: { modus: PCF_MODI[(PCF_MODI.indexOf(modusJetzt) + 1) % PCF_MODI.length] } }));
    const an = taste('kz-pcf-an tb tb-klein', 'ON', 'PCF filter on or off'); an.dataset.kz = 'pcf-an';
    let anJetzt = false;
    an.addEventListener('click', () => schicke('pcf-an', { pcf: { an: !anJetzt } }));
    const lf = Math.log(PCF_FREQ[0]), hf = Math.log(PCF_FREQ[1]);
    const freqOpt = { min: PCF_FREQ[0], max: PCF_FREQ[1], neutral: 800, nachX: Math.log, vonX: Math.exp, rund: 1, schritt: (hf - lf) / 50 };
    const freq = knopfBox('pcf-freq', 'FREQ', freqOpt,
      (v) => ({ pcf: { freq: Math.round(v) } }), (s) => s?.pcf?.freq, 'PCF cutoff frequency in Hz');
    const reso = knopfBox('pcf-reso', 'RES', { min: 0, max: 1, neutral: 0.2 }, (v) => ({ pcf: { reso: v } }), (s) => s?.pcf?.reso, 'PCF resonance');
    regler.pcf = { setze: (s) => {
      modusJetzt = s?.pcf?.modus ?? 'lp'; anJetzt = !!s?.pcf?.an;
      modus.textContent = modusJetzt.toUpperCase(); an.classList.toggle('an', anJetzt); an.setAttribute('aria-pressed', String(anJetzt));
    } };
    if (!kompakt) { const z = el('div', 'kz-reihe'); z.append(freq, reso); g.append(an, modus, z); }
    wurzel.append(g);
  }

  const reihe2 = el('div', 'kz-reihe');
  reihe2.append(...[
    knopfBox('komp', 'COMP', { min: 0, max: 1, neutral: 0 }, (v) => ({ komp: v }), (s) => s?.komp, 'COMP: compressor amount, 0 is off'),
    knopfBox('delay', 'DELAY', { ...SEND_OPT }, (v) => ({ delay: v }), (s) => s?.delay,
      master ? 'DELAY return level in dB (double click: off)' : 'DELAY send in dB (double click: off)'),
    master ? knopfBox('delay_fb', 'FBACK', { min: 0, max: DELAY_FB_MAX, neutral: 0.4 }, (v) => ({ delay_fb: v }), (s) => s?.delay_fb, 'DELAY feedback') : null,
  ].filter(Boolean));
  wurzel.append(reihe2);
  const delayName = reihe2.querySelector?.('[data-box="delay"] .kz-name');   // the name opens the measured repeats of the machine's DELAY return
  if (delayName) markDoor(delayName, 'delay', 'machine', platz);

  let mute = null, muteJetzt = false;
  if (hat('mute')) {
    mute = taste('kz-mute tb tb-mute tb-klein', 'MUTE', master ? 'Mute the machine' : `Mute unit ${ziel}`); mute.dataset.kz = 'mute';
    mute.addEventListener('click', () => schicke('mute', { mute: !muteJetzt }));
    wurzel.append(mute);
  }
  slot.append(wurzel);

  function zeichne(s) {
    if (zu) return;
    letzter = s ?? null;
    if (!s) return;
    for (const [key, r] of Object.entries(regler)) if (key !== 'pcf') r.setze(s);
    if (frei('pcf-modus') && frei('pcf-an')) regler.pcf?.setze(s);
    if (mute && frei('mute')) { muteJetzt = !!s.mute; mute.classList.toggle('an', muteJetzt); mute.setAttribute('aria-pressed', String(muteJetzt)); }
    const sperre = s.delay_frei === false;
    regler.delay?.sperre(sperre, DELAY_GRUND);
    regler.delay_fb?.sperre(sperre, DELAY_GRUND);
  }
  return { zeichne, schliesse() { zu = true; wurzel.remove(); } };
}
