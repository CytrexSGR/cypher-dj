// Live dock: the graph slot of a channel and the returns FX3 and FX4 (plan 2026-11-19-one-dock-stage-5a, task 7). An instrument is changed by CHANGE
// and opened by OPEN; FX3, FX4 and the one effect of a stream channel change and open their effect the same way; the effect chains of the strips and the
// master are worked in their chip row (chain_row.js, chain_actions.js), which opens the window here. The window shows today's knob area of the channel (bindeBkKnobs: front panel or sliders with LEARN, preset header, host areas)
// under the picker of the channel; the page rebuilds every .sendzeile row itself when a graph changes (baueSendKnobs), this window included.
// ctx = { host, fenster, popover, tick(), stand(), karte(id) } (host.js).
import { oeffneInstrumentWahl } from '../instrument_choice.js';
import { waehleGraph, zeigeGraphWahl, graphenGeladen, graphenInfo } from '../graphs_view.js';
import { bindeBkKnobs } from '../learn_view.js';
import { fokus, istSynthKanal, neueKanalQuelle } from '../controller_fokus.js';
import { wechselQuellen, effektWahl } from './model.js';
import { channelWetPicture } from '../face/wet_stage.js';
import { chainSlotOf, orderDecode, orderRow } from '../chain_names.js';
import { zustand } from '../page_state.js';
import { deviceName } from '../device_names.js';

const unten = (anker) => { const r = anker?.getBoundingClientRect?.() ?? { left: 0, bottom: 0 }; return [r.left, r.bottom]; };
/** Whether the channel plays an instrument now: a stream of the page, or a strip with an instrument graph loaded (an effect graph on a strip is no synth). */
const istSynth = (kanal) => istSynthKanal(kanal, graphenInfo.graphen.find((g) => g.name === graphenGeladen[kanal])?.art === 'instrument' ? graphenGeladen : {});
/** The instrument window of a channel as the source 'live-fenster' of the window focus: the channel touched last, while its window is open. */
let fensterCtx = null;
const fensterQuelle = neueKanalQuelle((k) => !!fensterCtx?.fenster?.offen?.().includes(`live:inst:${k}`));
fokus.registriere('live-fenster', () => fensterQuelle.auswahl());
const meldeFenster = (ctx, kanal) => { if (!istSynth(kanal)) return; fensterCtx = ctx; fensterQuelle.merke(kanal); fokus.melde({ kanal }, 'live-fenster'); };
const nachher = async (ctx, p) => { await p; ctx.tick(); };

/** The flat effect menu of a return or a stream channel at the anchor: the loaded one greyed, Remove last. */
function effektMenue(ctx, kanal, anker) {
  const stand = ctx.stand();
  const punkte = effektWahl(kanal, stand).map((x) => ({ text: x.text, aus: x.aus, aktion: () => nachher(ctx, waehleGraph(kanal, x.wert)) }));
  if (!punkte.length) { ctx.host.melde('No effect graph to load here'); return; }
  ctx.host.oeffneMenue(punkte, ...unten(anker));
}

/** CHANGE: the shared instrument picker (search, Recent, Favourites, groups by type or role); on FX3 and FX4 the effects. */
export function wechsel(ctx, karte, anker) {
  const kanal = karte.id, stand = ctx.stand();
  if (!stand) return;
  if (karte.art === 'ret') { effektMenue(ctx, kanal, anker); return; }
  const [x, y] = unten(anker), q = wechselQuellen(kanal, stand);
  if (!q.eintraege.length && !q.zusatz.length) { ctx.host.melde('No instrument graph to load here'); return; }   // a channel without a graph slot (the host's own stream)
  oeffneInstrumentWahl({ ...q, behalte: stand.geladen?.[kanal] || undefined, x, y, beiWahl: (e) => nachher(ctx, waehleGraph(kanal, e.name)) });
}

/** The window of a slot: picker on top, the knob area below. id `live:inst:<kanal>` for an instrument, `live:fx:<kanal>` for an effect. A slot of an
 *  effect chain (deck/1.2) is named by its strip and its position in the chain. */
function slotFenster(ctx, kanal, art) {
  const slot = art === 'live-fx' ? chainSlotOf(kanal) : null;
  const karte = ctx.karte(slot?.strip ?? kanal);
  const name = () => (graphenGeladen[kanal] ? deviceName(graphenGeladen[kanal]) : slot ? 'No effect' : karte?.untertitel || kanal);
  const wo = slot ? `${karte?.name ?? slot.strip} · FX ${orderDecode(zustand.regler[orderRow(slot.strip)] ?? 0).indexOf(slot.slot) + 1}` : karte?.name ?? kanal;
  if (art === 'live-inst') meldeFenster(ctx, kanal);   // opening the instrument window puts it in front
  return ctx.fenster?.oeffne({
    id: `live:${art === 'live-inst' ? 'inst' : 'fx'}:${kanal}`, titel: name(), untertitel: wo, art,
    bauen(koerper) {
      const zeile = document.createElement('div');
      zeile.className = 'sendzeile live-graph';
      zeile.setAttribute('data-kanal', kanal);
      const platz = document.createElement('div');
      platz.className = 'graphplatz';
      platz.setAttribute('data-graphplatz', kanal);
      const liste = document.createElement('div');
      liste.className = 'bkliste';
      zeile.append(platz, liste);
      // an echo or reverb graph on a channel shows what comes out of it; CHANGE can turn it into another one while the window is open
      const wetHost = document.createElement('div');
      wetHost.className = 'w-fenster-wet';
      let wet = null, wetGraph = null;
      const zeigeWet = () => {
        const g = art === 'live-fx' ? graphenGeladen[kanal] || '' : '';
        if (g === wetGraph) return;
        wetGraph = g;
        wet?.destroy();
        wet = channelWetPicture(wetHost, { kanal, graph: g });
      };
      koerper.append(wetHost, zeile);
      zeigeWet();
      bindeBkKnobs(zeile, kanal);
      // an instrument window: a knob of its panel in your hand makes the instrument the synth in front (an effect window does not)
      if (art === 'live-inst') zeile.addEventListener('pointerdown', () => meldeFenster(ctx, kanal), true);
      zeigeGraphWahl();
      return {
        zerstoere: () => wet?.destroy(),
        aktualisiere: () => {
          zeigeWet();
          zeile.querySelector('.bkliste')?._fp?.aktualisiere?.();
          // the window title follows the loaded name (the frame holds the body and the title bar)
          const t = koerper.parentElement?.querySelector?.('[data-w="fenster-titel"]');
          if (t && t.textContent !== name()) t.textContent = name();
        },
      };
    },
  });
}

/** OPEN on a channel card (its instrument) or on FX3, FX4 (their effect). */
export function auf(ctx, karte) {
  slotFenster(ctx, karte.id, karte.art === 'ret' ? 'live-fx' : 'live-inst');
}
/** A click on the effect chip of a channel: the same window as OPEN of a return. */
export function effektFlaeche(ctx, kanal, anker) {
  slotFenster(ctx, kanal, 'live-fx');
}
/** A chip menu entry of the effect chip: change it (flat menu at the chip) or remove it. */
export function effektAktion(ctx, kanal, punkt, anker) {
  if (punkt.aktion === 'effekt-wechsel') effektMenue(ctx, kanal, anker);
  else if (punkt.aktion === 'effekt-weg') nachher(ctx, waehleGraph(kanal, ''));
}
