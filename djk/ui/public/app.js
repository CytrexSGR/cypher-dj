// djk MVP-Oberfläche (Scheibe 60m). Kein Ton: diese Seite erzeugt und spielt nie Audio.
// Öffnen sendet nichts an den Kern: gesendet wird nur auf einen Griff (Zeiger, Rad, Klick) oder LOAD.
// Lesen: /strom (Kern über den Seiten-Server), Leitstand-WS als Rolle "anzeige" (takt, ansage, ereignis).
import { bindeSpurbaender } from './track_tape_view.js';
import { bindeKanalband } from './kanalband.js';
import { bindeProduktion } from './production/production.js';
import { bindeWerkbank } from './werkbank/werkbank.js';
import { bindeTracker } from './tracker/tracker.js';
import { bindeGraph } from './graph/graph_view.js';
import { graphenInfo } from './graphs_view.js';
import { onNames, loadNames } from './device_names.js';
import { bindeModule } from './module_library.js';   // plan live-module task 10: the MODULES tab
import { ladeInPlayer, setzeGrossHaken } from './loopdeck/view.js';   // the MODULES tab loads module sources into a loop player cell
import { bindeLoopdeckGross } from './loopdeck/gross.js';   // the large view of the loop player
import { bindeHandLog } from './hand_log.js';
import { oeffneFensterRoh, FENSTER_GESPERRT } from './window_open.js';
import { bindeKopplung } from './coupling.js';   // task 10: pair a tablet (main page only)
import { bindeMitschnitt } from './capture_button.js';   // journey tours task 2: REC MIX
import { bindeSnap } from './snap/snap_view.js';   // SNAP: snapshots and session setups
import { snapLage } from './snap/snap_state.js';
import { deckSpielt } from './seq_field.js';
import { DECKS } from './curves.js';
import { leitstand, strom, zeigeCypher } from './stream.js';
import { baueDecks, ladeBestand, zeigeDeck, beiPegel } from './deck_view.js';
import { noteLevel } from './face/levels.js';
import { baueRec, ladeLoops, letzterBeat, uhrKopf } from './loop_rec_view.js';
import { setWetClock } from './face/wet_picture.js';
import { proTaktJetzt } from './bar_live.js';
import { buildRecordControls } from './record_control.js';
import { bindePlaetze, setzeLiveOeffnen } from './slots_view.js';
import { baueSeqPlaetze } from './seq_view.js';
import { baueStemsPlaetze } from './stems_view.js';
import { baueInputPlaetze } from './input_view.js';
import { baueMaschinenPlaetze, zeigeMaschinen } from './maschine/platz.js';
import { setzeMaschineGrossHaken } from './maschine/frame.js';
import { bindeMaschineGross } from './maschine/gross.js';   // the machine pop-up
import { neuerLiveSender } from './maschine/write.js';   // live knob turns of the machine pop-up
import { $, $$, jsonPost, melde, zustand } from './page_state.js';
import { pruefeLive, pruefeLiveSpaeter, arrLaeuft, exportTaste, zeigeExport, liveOeffnen, setzeSessionHaken, setzeProjektHaken, setzeMaschinenHaken, live, holeJson } from './live_view.js';
import { neuerSessionSchreiber } from './session/schreibweg.js';
import { bindeAnsicht, bindeMusterFeld, bindeReiter, bindeSchublade, bindeTablet, setzeProduktion, setzeWerkbank, setzeTracker, setzeGraph, setzeAnsicht, setzeGrossOffen, setzeLoopFenster, bindeHauptfenster } from './seitenrahmen.js';
import { bindeLibrary, bindeSets } from './library_view.js';
import { ladeBaum, markiereTyp } from './browse_detail.js';
import { bindeTempo } from './tempo_view.js';
import { bindeColor } from './color_view.js';
import { bindeEffekte, presetPanel, zeigePresets } from './effects_bindung.js';
import { controllerFenster, remixFenster } from './effects_gemeinsam.js';
import { bindeFensterFokus, fokus } from './controller_fokus.js';
import { zeigeCtlMarke } from './ctl_track_marker.js';
import { zeigeApcBank } from './apc_bank_marker.js';
import { stoebernLaden, stz } from './browse_table.js';
import { bindeRemixFenster } from './remix_window.js';
import { geraetFensterSpurId, geraetFensterAn } from './device_open.js';
import { starteZielFenster } from './target_window.js';
import { starteGeraetFenster } from './device_window.js';   // #geraet=<track id>: the device window of a project track
import { bindeFx, bindeFxZuweisung } from './beat_fx_view.js';
import { bindeXyPad } from './xy_pad.js';
import { bindSnapBack } from './snap_back.js';
import { bindeKnoepfe, zeigeWert } from './controls_view.js';
import { ausgang, bild } from './output_view.js';
import { bindeLiveDock } from './live_dock/host.js';
import { bindeEqBild } from './eq_channel_open.js';
import { bindeBeatFxBild } from './beat_fx_open.js';
import { bindReturnDoors } from './face/wet_open.js';
import { bindeBrowser } from './browser/browser.js';   // browser plan 2: the one browser component
import { holeHost } from './browser/host.js';
import { taktSichtbar } from './sichtbar_bar.js';
import { bindePhonesKnopf } from './kopf_phones.js';
import { bindeStromFelder } from './stream_field.js';
import { setzeFensterHaken } from './slots_view.js';
import { bindePlatzFenster, bindeFensterTasten, beobachteLoopFenster } from './platz_window.js';   // windows of one place (#platz=E)
import { platzFensterAn } from './platz_target.js';
import { bindeFensterMerken } from './window_remember.js';

// ---------- Aufbau: am Ende der Datei, nach allen Definitionen (dreimal am 2026-09-28 griff der Aufbau auf ein const,
// das weiter unten stand: Temporal Dead Zone; hier unten gilt jedes const der Datei schon) ----------
zeigeCypher();
baueDecks();
baueSeqPlaetze();   // the four SEQ nodes exist before the layout is applied
baueStemsPlaetze();   // and the four stems nodes
baueInputPlaetze();   // and the input nodes
baueMaschinenPlaetze();   // and the four machine nodes
setzeLiveOeffnen(liveOeffnen);
bindePlaetze();
baueRec();
buildRecordControls();   // REC, target track and PRE / POST on the strips of the places, the loop player and the master
bindeReiter();
bindeLibrary(); markiereTyp();

bindeSets();
bindeSchublade();
bindeTempo();
bindeColor();
setWetClock({ bpm: () => zustand.bpm, beat: (now) => uhrKopf.beat(now), perBar: () => proTaktJetzt() });   // the beat grid of the echo and tail pictures
bindeEqBild();   // the EQ and filter picture behind the letter of every strip
bindeEffekte();
try { bindeLiveDock(); } catch (e) { console.error('Live dock:', e); }   // the EFFECTS tab of DJ and LIVE shows the dock (live_dock/host.js)
bindeMusterFeld();
try { bindeKanalband(); } catch (e) { console.error('Channel strip row:', e); }
try { bindeSpurbaender(jsonPost, () => letzterBeat); } catch (e) { console.error('Studio S7 lanes:', e); }   // Studio S7
const nurEineSache = geraetFensterAn || platzFensterAn;   // a window of a device or of a place: the other views are not built
if (!nurEineSache) try { setzeProduktion(bindeProduktion({ presetsZeigen: () => zeigePresets(), presetsNeu: () => presetPanel?.aktualisiereZiele(), presetListe: () => presetPanel?.z.liste ?? [], post: jsonPost, bpm: () => zustand.bpm ?? 128, stoebern: () => zustand.stoebern, bibliothek: () => { if (!stz.treffer.length) { stoebernLaden(); ladeBaum(); } } })); } catch (e) { console.error('Production view:', e); }   // D1 V1
if (!nurEineSache) try { setzeWerkbank(bindeWerkbank({ post: jsonPost, zeigeProduktion: () => setzeAnsicht('produktion'), zeigeDj: () => { setzeAnsicht('dj'); pruefeLiveSpaeter(0); } })); } catch (e) { console.error('Workbench view:', e); }   // the fourth view, STUDIO; TO SEQ DECK: the DJ view then reads the changed live container
if (!nurEineSache) try { setzeTracker(bindeTracker({ post: jsonPost, zeigeDj: () => { setzeAnsicht('dj'); pruefeLiveSpaeter(0); } })); } catch (e) { console.error('Tracker view:', e); }   // the fifth view, TRACKER: the open project as rows
if (!nurEineSache) try { setzeGraph(bindeGraph({ post: jsonPost, graphenListe: () => graphenInfo.graphen, melde })); } catch (e) { console.error('Graph view:', e); }   // the sixth view, GRAPH: the studio as a graph, three zoom levels
if (!nurEineSache) try { bindeStromFelder(); } catch (e) { console.error('Strudel field of the views:', e); }   // the STRUDEL key and field in the bar of STUDIO, PRODUCTION and TRACKER (stream_field.js)
// the loop deck pop-up (opened from the loop deck places): reads the same stand and events as the places and writes through the SESSION routes
let loopGross = null, maschineGross = null;   // the two pop-ups; a window of a place opens them itself
if (!geraetFensterAn) try { const gross = loopGross = bindeLoopdeckGross({ beatVon: () => letzterBeat, oeffneLive: liveOeffnen, spurAendern: sessionSpurAendern, aendere: sessionAendere, projekt: () => live.projekt, holeJson, beiOffen: setzeGrossOffen, fest: platzFensterAn }); setzeGrossHaken((anker) => gross.oeffne(anker)); setzeSessionHaken(gross.ereignis); setzeProjektHaken(gross.projekt); } catch (e) { console.error('Loop player pop-up:', e); }
// after a project read: an open machine pop-up and the sequence windows of the machine places redraw (zeigeMaschinen reads the stand first when it is old)
if (!geraetFensterAn) try { const liveSender = neuerLiveSender({ melde: (t, f) => melde(t, f) }); const mgross = maschineGross = bindeMaschineGross({ projekt: () => live.projekt, beiOffen: setzeGrossOffen, fest: platzFensterAn, live: (p, s, k, w) => liveSender.sende(p, s, k, w) }); setzeMaschineGrossHaken((p, anker) => mgross.oeffne(p, anker)); setzeMaschinenHaken(() => { mgross.zeichne(); zeigeMaschinen(); }); } catch (e) { console.error('Machine pop-up:', e); }
// Project writes of the loop deck pop-up (and the same commands PRODUCTION writes): solo, arm and the grid of a cell are track and cell commands: one /proj/aendern, one undo step (PRODUCTION writes the same commands)
const sessionSchreiber = neuerSessionSchreiber({ holeJson, rev: () => live.projekt?.rev ?? live.rev, laden: () => pruefeLive(), aktuelleRev: async () => (await (await fetch('/proj/aktuell?nur=rev')).json()).rev, melde: (t, f) => melde(t, f) });
async function sessionAendere(label, befehle) {
  if (!live.projekt) return false;
  const ok = await sessionSchreiber.aendere(label, befehle);
  if (ok) pruefeLiveSpaeter(0);
  return ok;
}
function sessionSpurAendern(spurId, feld, wert, label) { return sessionAendere(label, [{ befehl: 'spur_aendern', spur_id: spurId, [feld]: wert }]); }
onNames(() => { live.rev = null; pruefeLiveSpaeter(0); });   // a device title arrived after a view was drawn: read the project again and draw it
if (geraetFensterAn) loadNames();   // the device window fetches no graph list of its own
try { bindeBrowser({ hole: holeHost }); } catch (e) { console.error('Browser:', e); }   // browser plan 2: watches the view class that bindeAnsicht sets next
bindeAnsicht();
bindeTablet();
bindeRemixFenster();
bindeFensterTasten(melde);   // the WINDOW ↗ keys of the place heads and the loop player
if (platzFensterAn) try { setzeFensterHaken(bindePlatzFenster({ loop: loopGross, maschine: maschineGross }).folge); } catch (e) { console.error('Window of a place:', e); }
if (geraetFensterSpurId) starteGeraetFenster(jsonPost); else if (geraetFensterAn) starteZielFenster(jsonPost);   // the device window follows the project on its own (the views above are not built: it shows no arrangement); before the focus sender below
// The synth in front goes to the page server (controller places that follow). Not from the Controllers window or the Remix window: they show no synth.
// The window sends what it shows again when it loads and when it gets the browser focus, so switching between two windows follows.
if (!controllerFenster && !remixFenster) { fokus.verbinde((f) => jsonPost('/controller/fokus', f)); bindeFensterFokus(); }
if (!nurEineSache && !controllerFenster && !remixFenster) {   // the APC20 bank frame at load; the view again on focus and every 20 s (a restarted page server forgets it)
  fetch('/controller/pult').then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) zeigeApcBank(j); }, () => {});
  bindeHauptfenster();   // seitenrahmen.js: which of several main windows says its view
  beobachteLoopFenster(setzeLoopFenster);
  bindeFensterMerken({ knopf: $('#fenster-zurueck'), melde: (t, f) => melde(t, f) });   // RESTORE WINDOWS and the set of place windows
}
if (!geraetFensterAn && !controllerFenster && !remixFenster) fetch('/controller/fokus').then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) zeigeCtlMarke(j); }, () => {});   // the CTL mark on the track the controllers drive, before the first event
{ const reiter = $('[data-reiter="module"]'), tabelle = $('#module-tabelle'); if (reiter && tabelle) bindeModule({ reiter, tabelle, melde: (t) => melde(t), laden: (q) => { ladeInPlayer(q); } }); }   // task 10
bindePhonesKnopf();   // header: the PHONES key of a narrow window
{ const knopf = $('#mitschnitt-knopf'); if (knopf) bindeMitschnitt({ knopf, projektKnopf: $('#mitschnitt-projekt-knopf') ?? undefined, oeffne: (slug) => holeHost('produktion').oeffne(slug), melde: (t, f) => melde(t, f), zeigeProduktion: () => setzeAnsicht('produktion') }); }   // journey tours task 2: REC MIX; TO PROJECT opens through the PRODUCTION host (live container question included)
{ const knopf = $('#snap-knopf'), fenster = $('#snap-fenster'); if (knopf && fenster) bindeSnap({ knopf, fenster, lage: () => snapLage({ zustand, projekt: live.projekt, laeuft: arrLaeuft(performance.now()), deckSpielt }) }); }   // SNAP popover: snapshots (POST /szene) and session setups (POST /aufbau)
{ const knopf = $('#t-agentlog'), fenster = $('#agentlog'); if (knopf && fenster) bindeHandLog({ knopf, fenster }); }   // agent log popover
{ const knopf = $('#cdj-knopf');   // the CDJ page: USB sticks
  if (knopf) knopf.addEventListener('click', () => oeffneFensterRoh({ adresse: '/cdj/index.html', name: 'cdj', breite: 1280, hoehe: 900,
    melde: (t, f) => melde(t, f), meldung: FENSTER_GESPERRT })); }
// STAGE: a window of its own for a third screen, with its own main thread (its drawing never holds up this page)
$('#stage-knopf')?.addEventListener('click', () => oeffneFensterRoh({ adresse: '/stage.html', name: 'djk-stage', breite: 1280, hoehe: 720, ohneGriff: true }));
{ const knopf = $('#kopplung-knopf'),dialog = $('#kopplung'); if (knopf && dialog) bindeKopplung({ knopf, dialog }); }   // task 10: the QR code of a one-time pairing link
bindeFx();
bindeXyPad();
bindSnapBack();   // the ↺ HOLD key of every channel strip
bindeFxZuweisung();
bindeBeatFxBild();   // the picture behind the name of a Beat FX unit
bindReturnDoors(document, () => live.projekt);   // the measured HALL and DELAY returns behind the names at their sends
beiPegel(noteLevel);   // the measured peak of a return on its Hall display
bindeKnoepfe();
for (const o of $$('[data-wert]')) zeigeWert(o.dataset.wert);
for (const k of $$('.schalter[data-pfad]')) zeigeWert(k.dataset.pfad);
for (const g of $$('.xzuweisung[data-pfad]')) zeigeWert(g.dataset.pfad);  // Vorgabe THRU blass, bis der Kern meldet
DECKS.forEach(zeigeDeck);
pruefeLive();
ladeBestand().then(() => { DECKS.forEach(zeigeDeck); });
ladeLoops();
requestAnimationFrame(bild);
strom();
leitstand();
ausgang(); taktSichtbar(ausgang, 1000);   // the OUT dot stays 1 s while visible; a hidden tab asks nothing

