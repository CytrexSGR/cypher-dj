// Event stream handling: /strom dispatch, announcements, Cypher state, control desk socket.
import { DECKS, setzeZielKurve } from './curves.js';
import { pultStreamSendTargets, pultContainerPfad, pultPlaceIds } from './pult.js';
import { mixAufnehmen, gateAufnehmen } from './effects.js';
import { kanalKennung, istKanalZustand } from './live_module.js';   // live modules task 4
import { cypherStand, handAnzeige } from './messages.js';
import { showEvent } from './event_line.js';
import { playerEreignis } from './loopdeck/view.js';
import { cueEreignis, ladeCue } from './cue.js';
import { loadRun, showRun } from './run.js';
import { maschineEreignis } from './maschine/platz.js';
import { live, liveEreignis, liveOffen, merkeArr, pruefeLiveSpaeter, zeichneLive } from './live_view.js';
import { produktion, werkbank, tracker } from './seitenrahmen.js';
import { $, BUCHSTABE, deckAnsicht, melde, zeigePruefmodus, zustand } from './page_state.js';
import { busMix, gateMix, zeigeBusMesser, zeigeGateMesser, zeigeMasterLimiter, zeigeWerkzeug } from './effects_view.js';
import { zeigeKeylock, zeigeLink, zeigeClock } from './tempo_view.js';
import { GRUND_TEXT, eintragVon, zeigeDeck, zeigeKiste, zeigePegel, zeigeSchlag } from './deck_view.js';
import { fxRoutingVomKern, fxVomKern, fxZuweisungVomKern, setzeFxLaengen } from './beat_fx_view.js';
import { bkMarkeSpaeter, graphenGeladen, holeBkSpaeter, hostFolgen, setzeGraphenGeladen } from './graphs_view.js';
import { lernEreignis, zeigeSendKnobs, holeLernen } from './learn_view.js';
import { xyPadEreignis } from './xy_pad.js';
import { snapEreignis } from './snap_back.js';
import { registerHand, registerFokus, registerProjekt } from './register_view.js';
import { fokus } from './controller_fokus.js';
import { geraetFensterEreignis } from './device_window.js';
import { zielFensterEreignis } from './target_window.js';
import { KernLeben } from './core_leben.js';
import { zeigeCtlMarke } from './ctl_track_marker.js';
import { zeigeApcBank } from './apc_bank_marker.js';
import { spurHandEcho } from './production/track_heads.js';
import { zeilenEcho } from './production/device_view.js';
import { baueRecLaengen, ladeLoops, recAktiv, recEnde, setzeLetzterBeat, uhrKopf, zeigeRec } from './loop_rec_view.js';
import { loopNotice } from './loop_notice.js';
import { griffeAufVorgabe, zeigeWert } from './controls_view.js';
import { zeigeColor } from './color_view.js';
import { remixFp } from './remix_window.js';
import { kompPegelAufnehmen } from './face/comp.js';
import { instrumenteSichtbar, kompGr, kompPegel, spektrumAnsichten, spektrumLeihe, spektrumNachsehen } from './effects_gemeinsam.js';
import { holeHotcues, holeLoop, holeRaster } from './deck_griffe.js';
import { instrumenteAnsicht } from './effects_bindung.js';
import { proTaktJetzt, setzeProTakt, takteProLive, zaehlerVon } from './bar_live.js';
import { zeichneSeq } from './seq_view.js';
import { holeLage, zeigePlaetzeSpaeter } from './slots_view.js';
import { s8Ereignis } from './s8_view.js';
import { nimmEinMaske } from './input_view.js';
import { oeffneStrom } from './stream_source.js';
import { zeigeVerhalten } from './strudel_verhalten.js';
import { historyChanged } from './history_view.js';
import { practiceChanged } from './practice_view.js';
import { chainReset, chainReport, chainOverload, chainFromStand, chainRowValue } from './live_dock/chain_state.js';
import { chipLabel } from './live_dock/chain_model.js';
import { chainSlotOf, slotName } from './chain_names.js';
import { buildsFromStand, headNews } from './build_run.js';

const SEND_KNOB_ECHO = new RegExp(String.raw`^(?:${pultStreamSendTargets.join('|')})\/bk\/`);

// Demo overlay: the line "what Cypher is doing now" (POST /ansage). It stays while the text is new and fades after a
// reading time (4 s plus 60 ms per character); an empty line (f null) hides it at once.
let ansageFrist = null;
function zeigeAnsage(f) {
  let el = document.getElementById('demo-ansage');
  if (!el) {
    el = document.createElement('div');
    el.id = 'demo-ansage';   // not 'ansage': that id is the control centre's event line in the header
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.innerHTML = '<span class="ansage-wer">CYPHER</span><span class="ansage-text"></span>';
    document.body.appendChild(el);
  }
  clearTimeout(ansageFrist);
  if (!f || !f.text) { el.classList.remove('an'); return; }
  el.querySelector('.ansage-text').textContent = f.text;
  el.dataset.art = f.art || 'tat';
  el.classList.add('an');
  const alter = Date.now() - (f.zeit || Date.now());
  ansageFrist = setTimeout(() => el.classList.remove('an'), Math.max(0, 4000 + 60 * f.text.length - alter));
}

// studio-taktart: the page counts bars of the open project's meter n/4 (bar_live.js); it learns it from /lage and from the SSE event `taktart`.
function uebernimmTaktart(n) {
  const alt = proTaktJetzt();
  if (setzeProTakt(n) !== alt) { zeichneSeq(); zeigeCypher(); baueRecLaengen(proTaktJetzt()); setzeFxLaengen(proTaktJetzt()); }
}
async function holeTaktart() {
  try { uebernimmTaktart(takteProLive((await (await fetch('/lage')).json()).taktart)); } catch { /* the counter stays as it was */ }
}

// A core that came up without continuation reports only what changes from its defaults: what the page still holds of the old core is not true any more.
function vergissRegler() {
  const alt = Object.keys(zustand.regler);
  for (const p of alt) delete zustand.regler[p];
  for (const p of alt) zeigeWert(p);
  griffeAufVorgabe();   // zeigeWert moves a handle only for a reported value
  zeigeWerkzeug(); zeigeKeylock(); zeigeClock(); zeigeColor();
  for (const a of spektrumAnsichten) a.setzeQuelle(0);
  chainReset();   // effect chains: the old core's reports, reasons and tails are gone with it
}

export function strom() {
  const kernLeben = new KernLeben();
  oeffneStrom((text) => {   // one stream for all windows of the page (stream_source.js)
    const { a, f } = JSON.parse(text);
    if (typeof window.dispatchEvent === 'function') window.dispatchEvent(new CustomEvent('djk:ereignis', { detail: { a, f } }));   // the browser component listens here (no second EventSource)
    try { produktion?.ereignis(a, f); } catch (e) { console.error('Production view:', e); }   // D1 V1: proj, /zustand/arr; ein Fehler dort hält die DJ-Anzeige nicht an
    try { werkbank?.ereignis(a, f); } catch (e) { console.error('Workbench view:', e); }   // like the line above: an error there does not stop the DJ display
    try { tracker?.ereignis(a, f); } catch (e) { console.error('Tracker view:', e); }   // like the lines above
    try { geraetFensterEreignis(a, f); } catch (e) { console.error('Device window:', e); }   // the #geraet window mode (no-op elsewhere)
    try { zielFensterEreignis(a, f); } catch (e) { console.error('Stage window:', e); }   // the #geraet=ins:/ret:/grp:/master window mode (no-op elsewhere)
    try { maschineEreignis(a, f); } catch (e) { console.error('Machine view:', e); }   // machine places: maschine, proj, stand, /uhr
    try { playerEreignis(a, f); } catch (e) { console.error('Loop player view:', e); }   // loop deck P2: proj, loopdeck, /uhr
    try { xyPadEreignis(a, f); } catch (e) { console.error('XY pad:', e); }   // the effect centre's pad: xypad, lernen, graphen, /e/fx
    try { snapEreignis(a, f); } catch (e) { console.error('Snap back:', e); }   // which places are held
    if (a === '/zustand/arr') { merkeArr(f); zeigeMasterLimiter(f); }   // the transport clock of the live container; the MASTER tab's LIMITER meter reads limiter_db
    switch (a) {
      case 'run': showRun(f); break;   // the run over all places (run.js)
      case 'stand':
        loadRun();   // the run: state after load, reconnect or a restart of the page server
        ladeCue();   // the running CUE, if any
        liveEreignis(a, f);   // loop deck pop-up: the stream (re)connected, read the stand again (D13)
        Object.assign(zustand.regler, f.regler);
        for (const [n, z] of Object.entries(f.decks)) zustand.decks[n] = z;
        for (const [n, g] of Object.entries(f.geladen)) zustand.geladen[n] = g.material_id;
        for (const p of Object.keys(f.regler)) zeigeWert(p);
        zeigeWerkzeug();   // A8: a state (load, reconnect) fills the Gate/Utility strips; they have no polling like the compressor
        if ('spektrum/kanal' in f.regler) { for (const a of spektrumAnsichten) a.setzeQuelle(f.regler['spektrum/kanal']); spektrumLeihe.beiStand(f.regler['spektrum/kanal']); }   // A7b; a key left by a reload while the device page was open
        zeigeKeylock();   // Keylock 3
        zeigeClock();   // CLOCK
        zeigeLink(f.link);   // LINK: the start frame carries the bridge's state
        DECKS.forEach(zeigeDeck); pruefeLiveSpaeter(0);   // live modules: the stream (re)connects, read the live container again
        if (Array.isArray(f.fx)) f.fx.forEach((x, u) => { if (x) fxVomKern(u, x); });
        if (f.fxZuweisung) f.fxZuweisung.forEach((m, u) => { for (const [kanal, an] of Object.entries(m)) fxZuweisungVomKern(u, kanal, an ? 1 : 0); });
        if (f.fxRouting) fxRoutingVomKern(f.fxRouting === 'insert' ? 1 : 0);
        if (f.graphen_geladen) setzeGraphenGeladen(f.graphen_geladen);   // S12
        chainFromStand(f);   // after the graphs: a reconnect is no removal, it starts without tails
        buildsFromStand(f.build_runs);   // a window that joins mid-build counts down too
        $('#v-kern').classList.toggle('an', f.kern === 'verbunden');
        zeigePruefmodus(f.pruefmodus);
        holeTaktart();   // the page may load after a meter change: /lage carries `taktart` only when it is not 4/4
        break;
      case 'verhalten': zeigeVerhalten(f); break;   // behaviour layer state (areas/live/verhalten.ts): strip and stream blocks of the Strudel view
      case 'taktart': uebernimmTaktart(f.proTakt); break;   // studio-taktart: the open project's meter changed (only sent when it is not 4/4 or leaves it)
      case 'hand': handLage = handAnzeige(f); zeigeCypher(); break;   // agent stop switch of the page server
      case 'ansage': zeigeAnsage(f); break;   // demo overlay (POST /ansage)
      case 'cue': cueEreignis(f); break;   // the running CUE on the headphones (areas/cue/area.ts)
      case 'notice': melde(f.text); break;   // a line of the page server for the message line (the GAIN hint of a place)
      case 'graphen': setzeGraphenGeladen(f.geladen); break;   // S12
      case 'lernen': lernEreignis(f); break;   // S19
      case 'controller_fokus': fokus.vomServer(f); registerFokus(f); zeigeCtlMarke(f); holeLernen(); break;   // the follow assignments moved with the focus: the LED colours of the Strudel knobs follow (ctl_farben_stream.js)
      case 'pult': zeigeApcBank(f); break;   // the APC20 bank in PRODUCTION (areas/controller/pult_production.ts)   // the synth in front or what a controller place applied changed (page server, body of GET /controller/fokus)
      case '/e/hand': registerHand(String(f.pfad ?? '')); hostFolgen(f.pfad, f.wert); break;   // a controller moved a control: the Controllers window marks its row
      case 'proj': registerProjekt(f); holeBkSpaeter(); liveEreignis(a, f); holeLage(); if (f.sound_notice) melde(f.sound_notice, true, true); break;   // S17: the project changed or was opened; live modules task 4: the panel follows
      case 'inputs': holeLage(); break;   // audio inputs: a device was assigned elsewhere, the pair of a place may have moved
      case 's8': s8Ereignis(f); zeigePlaetzeSpaeter(); break;   // what the S8 screens show (s8_view.js): follow a press, mark the chips
      case '/zustand/ein': nimmEinMaske(f.verbunden); break;   // audio inputs: which pairs the core has linked ("not connected")
      case 'modul': liveEreignis(a, f); break;   // live modules task 4: slot state of the module export (separation)
      case 'session': liveEreignis(a, f); break;   // loop deck pop-up: the state of one column changed ({spur_id, lauf})
      case 'maschine': liveEreignis(a, f); break;   // machine write ({platz, rev}): read the project when its revision differs
      case 'seq': liveEreignis(a, f); break;   // SEQ deck: a step or the deck itself was written ({platz, rev})
      case 'link': zeigeLink(f); break;   // LINK: the bridge's state changed (running, on, participants)
      case 'pruefmodus': zeigePruefmodus(f.stand); break;
      case 'kern': $('#v-kern').classList.toggle('an', f.zustand === 'verbunden'); break;
      case '/uhr':
        $('#v-kern').classList.add('an');
        zeigeSchlag(f.beat);
        uhrKopf.melde(f.beat, f.bpm, performance.now(), true);
        setzeLetzterBeat(f.beat); zeigeRec(f.beat);
        if (!taktVomLeitstand) { const z = zaehlerVon(f.beat, proTaktJetzt()); $('#takt').textContent = z.takt; $('#phrase').textContent = z.phrase; }
        if (document.activeElement !== $('#bpm')) $('#bpm').value = f.bpm.toFixed(2);
        if (zustand.bpm !== f.bpm) { zustand.bpm = f.bpm; DECKS.forEach(zeigeDeck); }
        break;
      case '/e/regler':
        zustand.regler[f.pfad] = f.wert; zeigeWert(f.pfad);
        chainRowValue(String(f.pfad), Number(f.wert));
        if (istKanalZustand(f.pfad) && liveOffen()) {   // the channel state of a module place follows its container strip: redraw only when it flips
          const k = kanalKennung(zustand.regler);
          if (k !== live.kanal) { live.kanal = k; zeichneLive(); }
        }
        if (/\/bk\/([1-9]|[1-5][0-9]|6[0-4])$/.test(f.pfad)) bkMarkeSpaeter();   // S17: the saved/differs marker follows the graph knobs
        if (f.pfad === 'keylock') { zeigeKeylock(); DECKS.forEach(zeigeDeck); }   // Keylock 3: Taste und VARI
        if (f.pfad === 'clock') zeigeClock();   // CLOCK: the core's report moves the button
        if (f.pfad === 'color/param' || f.pfad.endsWith('color/art')) zeigeColor();
        if (f.pfad === 'spektrum/kanal') { spektrumLeihe.beiEcho(f.wert); for (const a of spektrumAnsichten) a.setzeQuelle(f.wert); }   // A7b
        { const m = /^(.+?\/\d)\/(?:gate|util|mb|lim)\/[\w/]+$/.exec(f.pfad); if (m) zeigeWerkzeug(m[1]); }   // A8, A8b (bus multiband and limiter)
        if (SEND_KNOB_ECHO.test(f.pfad)) zeigeSendKnobs();   // S14: the send-return knobs follow the echo (also a move by Cypher)
        if (/^master\/bk\//.test(f.pfad)) zeigeSendKnobs();   // the knobs of the master insert (MASTER tab, same row type) follow it too
        { const m = /^(.+)\/bk\/([1-9]|[1-5][0-9]|6[0-4])$/.exec(f.pfad); if (m && instrumenteSichtbar() && m[1] === instrumenteAnsicht.gewaehlt()) instrumenteAnsicht.aktualisiere(); }   // ... and the panel in INSTRUMENTS
        if (f.halter === 'mensch') spurHandEcho(f.pfad, f.wert);   // a hand moved a track fader or pan: the PRODUCTION heads show it at once
        if (/^spur\/\d+\/bk\/\d+$/.test(f.pfad)) zeilenEcho(f.pfad);   // P2: the device panel of a track follows its row (a controller moved it)
        if (remixFp && /\/bk\/\d+$/.test(f.pfad)) remixFp.aktualisiere();   // the REMIX panel follows the knob echo of its target
        break;
      case '/zustand/spektrum':   // A7b: 25 Hz while a source is selected
        { let neu = false; for (const a of spektrumAnsichten) if (a.aufnehmen(f)) neu = true; if (neu) spektrumNachsehen(); }
        break;
      case '/zustand/komp':
        kompGr[f.kanal] = { db: Number(f.gr_db), t: performance.now() };
        break;
      case '/zustand/chain': chainReport(f); break;   // effect chains: asleep, ringing out, cost per slot, about twice a second
      case 'build_run': {   // Build Up waits, runs or ended (areas/live/build_run.ts): keys and chips follow, the head announces it and takes that back
        const line = headNews(f, $('#ansage').textContent, (beat) => zaehlerVon(beat, proTaktJetzt()).takt);
        if (line !== null) showEvent($('#ansage'), line);
        break;
      }
      case '/e/chain_overload': {   // the protection switched a slot off: the chip says why, and one line says it where the dock is not open
        chainOverload(f);
        const id = slotName(String(f.strip), Number(f.slot));
        const wo = pultContainerPfad.includes(f.strip) ? pultPlaceIds[pultContainerPfad.indexOf(f.strip)] : f.strip;   // a strip is its letter for the person
        if (chainSlotOf(id)) melde(`Effect ${chipLabel(graphenGeladen[id] ?? 'in slot ' + f.slot)} on ${wo} switched off: it was too heavy for the audio thread`, true);
        break;
      }
      case '/e/stufe_pegel':   // device faces T9: the channel compressor's input and output peak (the insert stages' reports are taken in production/inserts.js)
        kompPegelAufnehmen(kompPegel, f, performance.now());
        break;
      case '/zustand/mix':   // A8b (D10): gain reduction of the bus tools; A6: the server passes the address on, the kern sends it, gate_db feeds the source strips
        if (mixAufnehmen(busMix, f, performance.now())) zeigeBusMesser();
        if (gateAufnehmen(gateMix, f, performance.now())) zeigeGateMesser();   // A6: gate_db of a source channel
        break;
      case '/zustand/deck':
        zustand.decks[f.deck] = f;
        deckAnsicht[f.deck]?.kopf.melde(f.quell_beat, zustand.bpm ?? 128, performance.now(), f.status >= 2);
        if (deckAnsicht[f.deck]) zeigeDeck(f.deck);
        break;
      case '/e/hotcue': if (deckAnsicht[f.deck]) holeHotcues(f.deck); break;   // Plan E9
      case '/e/kiste_wahl': zeigeKiste(f); break;   // rollslip task 20: the page server turns /e/taste kiste_wahl into this
      case '/e/raster': if (deckAnsicht[f.deck]) holeRaster(f.deck); break;     // Plan Grid
      case 'deck_loop': if (deckAnsicht[f.deck]) holeLoop(f.deck); break;       // IN / OUT pressed (page, controller)
      case 'history': historyChanged(); break;                                  // a new line of the play history
      case 'practice': practiceChanged(f); break;                               // the practice room: count, sentence, lamp
      case '/e/fx': fxVomKern(Number(f.einheit) - 1, f); break;
      case '/e/fx/zuweisung': fxZuweisungVomKern(Number(f.einheit) - 1, String(f.kanal), Number(f.an)); break;
      case '/e/fx/routing': fxRoutingVomKern(Number(f.routing)); break;
      case '/e/geladen': {
        zustand.geladen[f.deck] = f.material_id;
        (zustand.geladenFelder ??= {})[f.deck] = f;
        delete zustand.decks[f.deck];
        const e = eintragVon(f.material_id);
        melde(`Deck ${BUCHSTABE[f.deck] ?? f.deck}: “${e?.titel ?? f.material_id}” loaded`);
        const d = $(`.deck[data-deck="${f.deck}"]`);
        if (deckAnsicht[f.deck]) deckAnsicht[f.deck].id = null;
        if (deckAnsicht[f.deck]) zeigeDeck(f.deck);
        break;
      }
      case 'stems_fallback':   // the core refused the stems for memory: the server loads the original, the refusal of the first try says nothing
        zustand.eigeneLaden.delete(f.id);
        melde(`Deck ${BUCHSTABE[f.deck]}: not enough memory for the stems, loading the original`);
        break;
      case '/q': {
        const eig = zustand.eigeneLaden.get(f.id);
        if (eig && f.status === 6) melde(`Load to deck ${BUCHSTABE[eig.deck]} refused: ${GRUND_TEXT[f.grund] ?? f.grund}`, true);
        break;
      }
      case '/pegel': zeigePegel(f.kanal, f.spitze_db); break;
      case '/e/mitschnitt':
        if (f.name === recAktiv) recEnde(f.status === 0);  // ein fremder REC (Cypher) beendet den eigenen nicht
        { const n = loopNotice(f, proTaktJetzt()); if (n) melde(n.text, n.error); }
        if (!$('[data-tabelle="loops"]').hidden) ladeLoops();
        break;
      case '/e/neustart': recEnde(); spektrumLeihe.beiNeuemKern(); chainReset(); break;  // REC: Puffer starb mit dem Kern
      case '/k/willkommen':   // generation 0 again sends no /e/neustart: the sample counter falls, the REC buffer died as well
        if (kernLeben.willkommen(f)) {
          recEnde();
          if (Number(f.generation) === 0) vergissRegler();   // no continuation: the new core stands at its defaults
          spektrumLeihe.beiNeuemKern();
        }
        break;
      case '/e/protokollfehler': melde(`Core rejected ${f.adresse}: ${f.grund}`, true); break;
      default: break;
    }
  }, () => $('#v-kern').classList.remove('an'));
}

// ---------- Leitstand (nur lesend, Rolle anzeige, §9.2) ----------
const NB = ['core is back', 'EMERGENCY LOOP playing', 'emergency loop faded out', 'handing back to the core'];
function englisch(e) {
  switch (e.art) {
    case 'geladen': return [`deck ${BUCHSTABE[e.deck] ?? e.deck} loaded “${eintragVon(e.material_id)?.titel ?? e.material_id}”`, 'info'];
    case 'neustart': return [`core restarted (generation ${e.generation})`, 'warnung'];
    case 'luecke': return [`core dropout, ${e.frames} frames`, 'warnung'];
    case 'rueckfall': return [`fallback loop deck ${BUCHSTABE[e.deck] ?? e.deck} ${e.an === 1 ? 'on' : 'off'}`, 'warnung'];
    case 'notbahn': return [NB[e.zustand] ?? `emergency path ${e.zustand}`, e.zustand === 0 ? 'info' : 'warnung'];
    case 'plan_vorgeschlagen': return [`Cypher proposes: ${e.vorschlag.text}`, 'info'];
    case 'vorschlag_angenommen': return ['proposal accepted', 'info'];
    case 'vorschlag_verworfen': return ['proposal rejected', 'info'];
    case 'vorschlag_verfallen': return ['proposal expired', 'warnung'];
    case 'ki_stopp': return [e.gestoppt === 1 ? 'Cypher stopped' : 'Cypher released', 'warnung'];
    case 'invariante': return [`safety rule ${e.invariante} held a plan`, 'warnung'];
    default: return null;
  }
}
let leitstandDa = false;
// Cyphers Vorschlag und Stopp-Taste (Plan M-1 Annahme-Weg): die Seite zeigt den offenen Vorschlag und schickt Andreas' Taste an den Kern
let cypherLage = { vorschlag: null, gestoppt: false };
let handLage = { gestoppt: false, text: '' };   // the page server's own stop switch (/hand/bremse)
export function zeigeCypher() {
  const v = cypherLage.vorschlag;
  $('#vorschlag').hidden = !v;
  if (v) $('#vorschlag').textContent = `Cypher proposes (bar ${Math.floor(v.start_beat / proTaktJetzt()) + 1}): ${v.text}`;
  $('#t-annehmen').hidden = !v; $('#t-verwerfen').hidden = !v;
  const aus = cypherLage.gestoppt || handLage.gestoppt;
  $('#t-stopp').hidden = aus; $('#t-freigabe').hidden = !aus;
  $('#cypher').classList.toggle('gebremst', aus);
  $('#hand-gestoppt').textContent = handLage.text; $('#hand-gestoppt').hidden = !handLage.text;
}
async function sendeTaste(name, still) {
  const r = await fetch('/taste', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name }) });
  if (r.ok) return;
  const j = await r.json().catch(() => ({}));
  if (!(still && j.fehler === 'pruefmodus_aus')) melde(`Key “${name}” not sent: ${j.text ?? j.fehler ?? r.status}`, true);
}
// Stop and Release first switch the page server's brake (every agent write), then the old core path; its 409 pruefmodus_aus is expected without test mode
async function setzeBremse(an) {
  const r = await fetch('/hand/bremse', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ an }) });
  if (!r.ok) { const j = await r.json().catch(() => ({})); melde(`Agent brake not switched: ${j.text ?? j.fehler ?? r.status}`, true); }
}
for (const n of ['annehmen', 'verwerfen']) $(`#t-${n}`).addEventListener('click', () => sendeTaste(n));
for (const [n, an] of [['stopp', true], ['freigabe', false]]) {
  $(`#t-${n}`).addEventListener('click', async () => { await setzeBremse(an); await sendeTaste(n, true); });
}
function cypherEreignis(e) {
  const neu = cypherStand(cypherLage, e);
  if (neu) { cypherLage = neu; zeigeCypher(); }
}
let taktVomLeitstand = false; // BAR/PHRASE aus dem Takt-Strom (§9.3), bis dahin aus /uhr
export async function leitstand() {
  const k = await (await fetch('/konfig')).json();
  if (k.ziel_kurve) setzeZielKurve(k.ziel_kurve);   // Kern oder Attrappe: was der Server meldet, rechnet die Seite
  let seq = 0;
  const verbinde = () => {
    const ws = new WebSocket(k.leitstand_ws);
    ws.onopen = () => ws.send(JSON.stringify({ v: 1, seq: ++seq, von: 'anzeige', typ: 'hallo',
      zeit: { sample: 0, beat: 0, takt: 1, phrase: 1 }, daten: { rolle: 'anzeige', name: 'oberflaeche', protokoll: 1 } }));
    ws.onmessage = (m) => {
      const n = JSON.parse(m.data);
      if (n.typ === 'willkommen') { leitstandDa = true; $('#v-leitstand').classList.add('an'); }
      if (n.typ === 'takt') { taktVomLeitstand = true; $('#takt').textContent = n.daten.takt; $('#phrase').textContent = n.daten.phrase; }   // the conductor counts the meter of the core (phase 2)
      // Die Ansage-Sätze des Leitstands sind deutsch (ADR 019); die Seite ist englisch und sagt Ereignisse selbst an
      if (n.typ === 'ereignis') cypherEreignis(n.daten);
      if (n.typ === 'ereignis') { const t = englisch(n.daten); if (t) showEvent($('#ansage'), `Bar ${n.daten.takt}: ${t[0]}`, t[1]); }
    };
    ws.onclose = () => { cypherLage = { ...cypherLage, vorschlag: null }; zeigeCypher(); leitstandDa = false; taktVomLeitstand = false; seq = 0; $('#v-leitstand').classList.remove('an'); setTimeout(verbinde, 2000); };
  };
  if (k.leitstand_ws) verbinde();   // without an address (no control centre behind this page) there is nothing to connect to
}
