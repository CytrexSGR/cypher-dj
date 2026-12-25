// Live knob row of a machine place (DOM): the knobs that are turned while playing, all visible at once under the transport row of the compact frame.
// RAWLINE: Cutoff, Reso, Env mod, Decay, Accent, Volume. LOWLINE: Cutoff, Reso, Filter env amount, Filter decay, Drive mix, Volume. TAKT-16 / free box:
// the MASTER section of the machine (DIST, PCF, COMP, DELAY), the same strip as the right column of the large view. An RB-338 has its rows per unit
// (frame.js), not this one.
// The paths are those of the large view, nothing new: a RAWLINE / LOWLINE knob goes live while it is turned (`opt.live(platz, 1, 'k<n>', position)`,
// POST /maschine/live) and writes the cell kit (`regler.k<n>`, POST /maschine/zelle through baueZellenSchreiber) once when the gesture ends; the master
// strip is baueKanal (POST /maschine/kanal). A knob shows the hand value, else the value that sounds (stand `werte`), else the cell kit, else its default;
// a knob in the hand or with a write in flight is never overwritten. Knobs are the master `knopf` (session/strip.js, colour `--farbe` of the place).
// baueDeckKnoepfe(slot, { sende(pfad, daten), platz, live(platz, spur, key, wert), stand() -> MEintrag | null, projekt(), editMuster() -> 1..16,
//   seite, beiAenderung(), melde? }) -> { knoten, zeichne(ansicht), schliesse() }
import { el } from '../page_state.js';
import { knopf } from '../session/strip.js';
import { steuerungen, parameterVon, vorgabeK, wertText as panelWertText } from '../panel.js';
import { baueKanal } from './channel.js';
import { bearbeitZiel } from './model.js';
import { gesteEnde } from './write.js';
import { baueZellenSchreiber } from './lowline.js';
import { holePanel, LL_PANEL } from './lowline_gehaeuse.js';
import { zeile, vorgabePos, bogenOpt, wertText as rwWertText } from './rawline_knoepfe.js';

// the knobs of a row: [parameter, label on the place, full name for the tooltip]
export const RAWLINE_DECK = [['k9', 'CUTOFF'], ['k10', 'RESO'], ['k3', 'ENV MOD'], ['k4', 'DECAY'], ['k5', 'ACCENT'], ['k23', 'VOLUME']];
export const LOWLINE_DECK = [['k9', 'CUTOFF'], ['k10', 'RESO'], ['k8', 'ENV AMT'], ['k11', 'F.DECAY'], ['k1', 'DRIVE'], ['k23', 'VOLUME']];
// the master controls of a TAKT-16 / free box in one row; the length and cuts of the hall and the key of DUCK are in the large window only (a second row
// would push the steps out of the place)
export const MASTER_FELDER = ['dist', 'pcf', 'pcf-freq', 'pcf-reso', 'komp', 'delay', 'delay_fb', 'rev'];
const zahl = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function baueDeckKnoepfe(slot, opt) {
  const { platz } = opt;
  let zu = false, art = null, letzte = null, kanal = null, panelDa = false;
  const wurzel = el('div', 'dk-reihe'); wurzel.hidden = true;
  wurzel.setAttribute('role', 'group'); wurzel.setAttribute('aria-label', 'Live knobs');
  slot.append(wurzel);

  // ---------- cell kit knobs (RAWLINE, LOWLINE) ----------
  const spur0 = () => opt.stand?.()?.spuren?.[0] ?? null;
  const mSlot = () => {
    const pin = art === 'lowline' ? opt.seite?.einheiten?.[1]?.gewaehlt : opt.seite?.gewaehlt;   // the pin of the large view of that machine
    return bearbeitZiel(spur0()?.lauf ?? null, pin ?? null, opt.editMuster?.() ?? 1);
  };
  const redraw = () => { if (opt.beiAenderung) opt.beiAenderung(); else if (letzte) zeichne(letzte); };
  const w = baueZellenSchreiber({ platz, projekt: () => opt.projekt?.() ?? null, stand: () => opt.stand?.() ?? null, sende: opt.sende }, mSlot, redraw);
  let flug = 0;   // knob writes in flight: the hand value stays until the write is answered
  const lokalWerte = {}, schmutzig = new Set();
  let felder = [];   // { param, neutral, text(pos), box, wert, k }
  const wert = (f) => zahl(lokalWerte[f.param]) ?? zahl(spur0()?.werte?.[f.param]) ?? zahl(w.zelle()?.regler?.[f.param]);
  function schreibe(f, v) {
    const alt = w.zelle() ?? w.neueZelle();
    schmutzig.delete(f.param);
    flug++;
    return w.schreibe({ ...alt, regler: { ...(alt.regler ?? {}), [f.param]: v } }).then((r) => {
      flug--;
      if (!r?.ok) for (const k of Object.keys(lokalWerte)) delete lokalWerte[k];
      if (!zu && letzte) zeichneKnoepfe();   // the hand value is dropped here (not while dirty, held or in flight): the knob shows what sounds again
      return r;
    });
  }
  function baueKnoepfe(liste) {
    felder = [];
    wurzel.replaceChildren();
    for (const d of liste) {
      const f = { param: d.param, neutral: d.neutral, text: d.text };
      const box = el('div', 'dk-box'); box.dataset.regler = d.param; box.title = d.titel;
      f.k = knopf(d.neutral, (v) => {
        lokalWerte[f.param] = v; schmutzig.add(f.param);
        f.wert.textContent = f.text(v);
        opt.live?.(platz, 1, f.param, v);
      }, { klasse: 'knopf dk-knopf', label: d.titel, titel: d.titel, min: 0, max: 1, neutral: d.neutral, rund: 1000, schritt: 0.02, ...d.opt });
      f.k.knoten.dataset.regler = d.param;
      gesteEnde(f.k.knoten, () => { if (schmutzig.has(f.param)) schreibe(f, lokalWerte[f.param]); });
      // the knob itself already ran its callback on a double click (hand value, live); this writes the cell
      f.k.knoten.addEventListener('dblclick', () => schreibe(f, f.neutral));
      f.wert = el('span', 'dk-wert', '');
      const text = el('span', 'dk-text');
      text.append(el('span', 'dk-name', d.name), f.wert);
      box.append(f.k.knoten, text);
      f.box = box;
      felder.push(f);
      wurzel.append(box);
    }
  }
  function zeichneKnoepfe() {
    w.abgleich();
    for (const f of felder) {
      if (flug === 0 && !schmutzig.has(f.param) && !f.k.gegriffen()) delete lokalWerte[f.param];
      const v = wert(f) ?? f.neutral;
      if (!f.k.gegriffen()) f.k.setze(v);
      f.wert.textContent = f.text(v);
    }
  }
  const rawlineListe = () => RAWLINE_DECK.map(([param, name]) => {
    const z = zeile(Number(param.slice(1)));
    return { param, name, titel: z[2], neutral: vorgabePos(z), opt: bogenOpt(z), text: (pos) => rwWertText(z, pos) };
  });
  function lowlineListe(daten) {
    const nachParam = new Map();
    for (const c of steuerungen(daten.panel)) { const p = parameterVon(c)[0]; if (p && c.type === 'knob') nachParam.set(p, c); }
    return LOWLINE_DECK.filter(([p]) => nachParam.has(p)).map(([param, name]) => {
      const c = nachParam.get(param);
      return { param, name, titel: c.label ?? param, neutral: vorgabeK(c), opt: {}, text: (v) => panelWertText(c, param, v, daten.regler, null) };
    });
  }

  // ---------- master strip (TAKT-16, free box) ----------
  function baueMaster() {
    wurzel.replaceChildren();
    const kopf = el('span', 'dk-kopf', 'MASTER'), slotM = el('div', 'dk-master');
    wurzel.append(kopf, slotM);
    kanal = baueKanal(slotM, { sende: opt.sende, platz, ziel: 'master', felder: MASTER_FELDER, kopf: null, melde: opt.melde,
      stand: () => opt.stand?.()?.kanal?.master ?? null });
  }
  function raeume() { kanal?.schliesse(); kanal = null; felder = []; art = null; panelDa = false; wurzel.replaceChildren(); }

  function zeichne(a) {
    letzte = a;
    if (zu) return;
    const neu = a?.da && (a.typ === 'rawline' || a.typ === 'lowline') ? a.typ : a?.da && (a.typ === 'takt16' || a.typ === 'frei') ? 'takt' : null;
    wurzel.hidden = neu === null;
    if (neu !== art) {
      raeume(); art = neu;
      for (const k of Object.keys(lokalWerte)) delete lokalWerte[k];
      schmutzig.clear();
      if (art === 'rawline') baueKnoepfe(rawlineListe());
      else if (art === 'takt') baueMaster();
      else if (art === 'lowline') {
        const mein = art;
        holePanel(LL_PANEL).then((d) => {
          if (zu || art !== mein || panelDa || !d) return;
          panelDa = true; baueKnoepfe(lowlineListe(d)); if (letzte) zeichne(letzte);
        });
      }
    }
    if (art === 'rawline' || (art === 'lowline' && panelDa)) zeichneKnoepfe();
    else if (art === 'takt') kanal?.zeichne(a.kanal?.master ?? null);
  }
  return { knoten: wurzel, zeichne, schliesse() { zu = true; kanal?.schliesse(); wurzel.remove(); } };
}
