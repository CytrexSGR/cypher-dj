// The knobs of the selected pad, all visible at once as labelled groups, no tabs (rule 4 of bedien/README.md): SOURCE (pitch, start, end), FILTER (slope chips,
// cutoff, resonance, envelope depth and A D S R), DRIVE (shape, crush, coarse), AMP (attack, decay, sustain, release, gain, HOLD), PAN / SEND (pan, room, delay)
// and CHOKE (the group chips). The knobs are the master grid of button_list.js (name above, readout below, learn key on, the master knob), the keys are chips. The
// two send knobs are live since W2-G (SENDS_AKTIV); under them each names its effect channel and the graph that is loaded there, or kein_graph while none is (the send is silent then).
// Pages switch pads, never knobs: the groups are built once and follow the selected pad. A drag sends at most one POST /rack/pad_einstellen per 40 ms and knob
// (drosselProKnopf); the pad of a pending send is the one that was selected when the drag started, so a selection change in between loses nothing.
import { baueKnopfGitter, drosselProKnopf } from '../button_list.js';
import { chipGruppe } from '../bedien/chip.js';
import { el } from '../page_state.js';
import { rackLernziel } from '../kanaele.js';
import { holeLernen } from '../learn_view.js';
import { graphenGeladen } from '../graphs_view.js';
import { GRUPPEN, wahlTeil, knopfVonWert, wertVonKnopf, wertText, ruheWert, chokeOptionen, taubGrund, sendText, sendGrund, SEND_KEIN_GRAPH } from './rack_model.js';

const pfadVon = rackLernziel;

/** Builds the groups into `wurzel` for the store `sp` (`schalterOrt`: where a group's switch goes instead of its group). Returns { zeige() }: draws
 *  the values of the selected pad (a cell under the hand keeps its own). */
export function baueKnopfGruppen(wurzel, sp, { schalterOrt = null } = {}) {
  const strom = sp.strom;
  const zellenVon = new Map();    // schluessel -> { zelle, setze, belegt, def }
  const sende = drosselProKnopf(async (x, k) => { await sp.stelleKnopf(x.note, x.def, k); });
  const beiWert = (x, k) => {
    const z = zellenVon.get(x.def.schluessel);
    if (z) z.zelle.querySelector('.kl-wert').textContent = wertText(x.def, wertVonKnopf(x.def, k));
    if (!x.warte) x.note = sp.auswahl;     // the pad of this drag: kept until the send, whatever is selected by then
    sende(x, k);
  };
  let chokeKnoten = null, chokeMax = 8, halten = null;
  const typen = [];               // { typ, gruppe }: the chip groups of a choice (the filter slope)
  const sendZeilen = [];          // { def, knoten }: the line under the send knobs that names the graph of the channel
  for (const g of GRUPPEN) {
    const kasten = el('div', `rack-gruppe rack-gruppe-${g.id}`);
    kasten.dataset.gruppe = g.id;
    kasten.append(el('span', 'rack-gruppentitel', g.titel));
    const inhalt = el('div', 'rack-gruppeninhalt');
    kasten.append(inhalt);
    if (g.typ) {
      const gr = chipGruppe(g.typ.optionen.map((o) => ({ ...o })), { art: 'auswahl', klein: true, wert: g.typ.standard, datenName: `rack_${g.typ.schluessel}`, beschriftung: g.typ.titel,
        beiWahl: (wert) => { sp.stelleEin(sp.auswahl, wahlTeil(g.typ, wert)); } });
      gr.knoten.classList.add('rack-typ');
      inhalt.append(gr.knoten);
      typen.push({ typ: g.typ, gr });
    }
    // the knobs that can sound and the deaf ones (only while SENDS_AKTIV is false) are two grids of the same group: only the first learns
    for (const [defs, hoerbar] of [[g.knoepfe.filter((d) => !taubGrund(d)), true], [g.knoepfe.filter((d) => taubGrund(d)), false]]) {
      if (!defs.length) continue;
      const knobs = defs.map((def, i) => ({ nr: i + 1, pfad: pfadVon(strom, def.schluessel), name: def.name, wert: knopfVonWert(def, def.standard ?? undefined), def,
        gesperrt: hoerbar ? undefined : () => true, bereich: { ...def.bereich, vorgabe: knopfVonWert(def, undefined) } }));
      const zellen = baueKnopfGitter(inhalt, knobs, { beiWert, lern: hoerbar });
      for (const x of knobs) {
        const z = zellen.get(x.pfad);
        z.zelle.querySelector('.kl-name').title = x.def.titel;
        if (!hoerbar) {
          const grund = taubGrund(x.def);
          z.zelle.classList.add('rack-taub');
          z.zelle.querySelector('.kl-knopf').classList.add('gesperrt');
          z.zelle.querySelector('.kl-knopf').setAttribute('aria-disabled', 'true');
          z.zelle.title = `${x.def.titel}. ${grund}`;
        }
        zellenVon.set(x.def.schluessel, { ...z, def: x.def });
        z.zelle.querySelector('.kl-wert').textContent = wertText(x.def, x.def.standard);
      }
      const sends = defs.filter((d) => d.kanal);
      if (sends.length) {
        const info = el('div', 'rack-sendinfo');
        if (!hoerbar) info.title = taubGrund(sends[0]);
        for (const def of sends) { const zeile = el('span', 'rack-sendzeile'); info.append(zeile); sendZeilen.push({ def, knoten: zeile }); sendZeileSetzen(def, zeile); }
        inhalt.append(info);
      }
    }
    if (g.schalter) {
      const s = chipGruppe([{ wert: g.schalter.schluessel, text: g.schalter.text, titel: g.schalter.titel, ausbau: (b) => b.classList.add('rack-halten') }],
        { art: 'schalter', klein: true, wert: [], beschriftung: g.schalter.titel,
          beiWahl: () => { const an = !!s.wert().includes?.(g.schalter.schluessel); sp.stelleEin(sp.auswahl, { [g.schalter.schluessel]: an ? true : null }); } });
      halten = s;
      (schalterOrt ?? inhalt).append(s.knoten);
    }
    if (g.wahl) {
      const baue = (max) => {
        const alt = chokeKnoten;
        chokeMax = max;
        const optionen = chokeOptionen(max > 8 ? max : 0).map((o) => ({ ...o }));
        const gr = chipGruppe(optionen, { art: 'auswahl', klein: true, wert: 0, datenName: 'rackChoke', beschriftung: g.wahl.titel,
          beiWahl: (wert) => sp.stelleEin(sp.auswahl, { [g.wahl.schluessel]: wert === 0 ? null : wert }) });
        gr.knoten.classList.add('rack-choke');
        if (alt) alt.knoten.replaceWith(gr.knoten); else inhalt.append(gr.knoten);
        chokeKnoten = gr;
      };
      baue(8);
      wurzel._chokeNeu = baue;
    }
    wurzel.append(kasten);
  }
  holeLernen();

  let gezeigt = null;     // the note whose values the cells show: another pad overwrites every cell, even one that was just moved
  function zeige() {
    const pad = sp.gewaehlt();
    const neuesPad = (pad?.note ?? null) !== gezeigt;
    gezeigt = pad?.note ?? null;
    for (const [schluessel, z] of zellenVon) {
      if (z.belegt() && !neuesPad) continue;
      const wert = pad?.params?.[schluessel];
      z.setze(knopfVonWert(z.def, wert, pad?.params));
      z.zelle.querySelector('.kl-wert').textContent = lesbar(z.def, wert, pad?.params);
    }
    const ch = pad?.params?.choke;
    const gewaehlt = Number.isInteger(ch) ? ch : 0;
    if (gewaehlt > 8 && gewaehlt !== chokeMax) wurzel._chokeNeu(gewaehlt);
    else if (gewaehlt <= 8 && chokeMax > 8) wurzel._chokeNeu(8);
    chokeKnoten.setze(gewaehlt);
    halten.setze(pad?.params?.halten === true ? ['halten'] : []);
    for (const { typ, gr } of typen) { const w = pad?.params?.[typ.schluessel]; gr.setze(typ.optionen.some((o) => o.wert === w) ? w : typ.standard); }
    for (const { def, knoten } of sendZeilen) sendZeileSetzen(def, knoten);
    for (const k of wurzel.querySelectorAll('.rack-gruppe')) k.classList.toggle('ohne-pad', !pad);
  }
  return { zeige };
}
// the line of a send: its channel and graph; without a graph it carries the reason kein_graph (data-grund and the tooltip)
function sendZeileSetzen(def, knoten) {
  const grund = sendGrund(def, graphenGeladen);
  knoten.textContent = sendText(def, graphenGeladen);
  if (grund) { knoten.dataset.grund = grund; knoten.title = SEND_KEIN_GRAPH; } else { delete knoten.dataset.grund; knoten.removeAttribute('title'); }
}
// the readout of a value: its unit, or END for an end knob at the top; an absent key reads what the core plays without it
function lesbar(def, wert, params) { return wertText(def, typeof wert === 'number' ? wert : (def.ende ? null : ruheWert(def, params))); }
