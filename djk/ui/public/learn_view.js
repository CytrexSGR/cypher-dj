// MIDI learn state and the knob bindings of the effect graphs.
import { hostLernStand, hostLernAnfrage } from './host_adapter.js';
import { lernPfadVon } from './instruments_view.js';
import { knownTitle, deviceName, deviceTip } from './device_names.js';
import { lernKnopfHtml, lernStand, bkKnobListe } from './effects.js';
import { baueKnopfGitter, drosselProKnopf } from './button_list.js';
import { SURGE_GRUPPE, baueHostBereich, baueKnobsNeu, feldModus, graphMitBereich, graphVon, hostZeile, kanalAdapter, kopfHandles, panelKopf, panelVon } from './graphs_view.js';
import { $, $$, melde, postJson, zustand } from './page_state.js';
import { platteBauen } from './effects_gemeinsam.js';
import { faerbePlatte, faerbeGehaeuseAlle } from './ctl_farben_stream.js';
import { faerbeKarten } from './dock/ctl_farben.js';
import { buildOf, watchBuild } from './build_run.js';
import { chainSlotOf } from './chain_names.js';
// S19 (MIDI learn): the learn table as the page server reports it (GET /lernen); the buttons next to the graph knobs follow it
export let lernen = { zuordnungen: [], wartet: null, midi: { port: null }, controller: [], datei: 'fehlt' };
export const lernModus = new Set();   // channels whose panel has the LEARN toggle on
// Host learn: the host parameters mapped onto slot rows (GET /lernen/host ziele: {pfad, kanal, name, gelernt}). A host panel control has the key `<kanal>/host/<name>`
// (adapter.lernPfad); the slot row `<kanal>/bk/<n>` is what the controller is learned onto.
let hostLernen = [];
export const hostLernZiele = () => hostLernen;   // the host mappings as last read (GET /lernen/host ziele)
const hostLernStandVon = (k) => hostLernStand(hostLernen, lernen.wartet?.pfad, k, lernModus.has(k));
/** LEARN options of a host panel: a click on a control arms (again: cancels) host learn, a right click forgets it; the header only has the LEARN toggle. */
export function hostLernOpt(k) {
  return {
    lernen: hostLernStandVon(k),
    beiLernen: (schluessel) => { const a = hostLernAnfrage(schluessel, hostLernen, lernen.wartet?.pfad); lernSchicken(a.pfad, a.daten); },
    beiVergessen: (schluessel) => lernSchicken('/lernen/host/loeschen', hostZiel(schluessel)),
    kopf: (kopfEl, info) => {
      if (!info?.lernen) return;
      const zeichne = () => {
        const an = lernModus.has(k);
        kopfEl.innerHTML = `<div class="fp-presetzeile"><button type="button" class="fp-knopf-klein tb tb-klein${an ? ' an' : ''}" data-fp-lernen aria-pressed="${an}" title="MIDI learn: click a control, then move a knob or press a pad on your controller (right click forgets)">LEARN</button></div>`;
      };
      kopfEl.addEventListener('click', (e) => { if (e.target?.closest?.('[data-fp-lernen]')) lernModusUmschalten(k); });
      kopfHandles.set(k, { neu: zeichne });
      zeichne();
    },
  };
}
/** What a panel needs to mark its controls: the mode of its channel, the armed path, every assigned path. */
const panelLernStand = (k) => ({ an: lernModus.has(k), wartet: lernen.wartet?.pfad ?? null, gelernt: new Set(lernen.zuordnungen.map((z) => z.pfad)) });
// An armed learn on a channel that is no longer in front is cancelled (tab switch, leaving INSTRUMENTS).
export function lernAbbrechenFuer(k) { if (k && lernPfadVon(lernen.wartet?.pfad, k)) lernSchicken('/lernen', { pfad: null }); }
export function lernModusUmschalten(k) {
  if (lernModus.has(k)) {
    lernModus.delete(k);
    if (lernen.wartet?.pfad?.startsWith(`${k}/bk/`)) lernSchicken('/lernen', { pfad: null });
  } else lernModus.add(k);
  zeigeLernen();
}
function setzeLernen(neu) {
  if (!neu || !Array.isArray(neu.zuordnungen)) return;
  lernen = neu;
  zeigeLernen();
}
function zeigeLernen() {
  for (const platz of $$('[data-lern-platz]')) {
    const pfad = platz.dataset.lernPlatz;
    platz.innerHTML = lernKnopfHtml(pfad, lernStand(lernen.zuordnungen, pfad), { midi: !!lernen.midi?.port || (lernen.controller?.length ?? 0) > 0, wartet: lernen.wartet?.pfad ?? null });
  }
  for (const liste of $$('.bkliste')) {   // front panels follow too
    if (liste._fp && liste._fpHostKanal) liste._fp.setzeLernen(hostLernStandVon(liste._fpHostKanal));
    else if (liste._fp && liste._fpKanal) { liste._fp.setzeLernen(panelLernStand(liste._fpKanal)); faerbePlatte(liste, liste._fpKanal, lernen.zuordnungen); }
  }
  faerbeGehaeuseAlle(lernen.zuordnungen);   // the full view of a RAWLINE track follows the controller too
  faerbeKarten(document, lernen.zuordnungen);   // the controls of the strip in front of the controller take its fixed colours on the cards of the dock
  for (const h of kopfHandles.values()) h.neu();   // the LEARN toggles (aria-pressed) follow lernModus, also when it changed outside the header
}
export async function holeLernen() {
  try { hostLernen = (await (await fetch('/lernen/host')).json())?.ziele ?? []; } catch { /* the host marks keep what they had */ }
  try { setzeLernen(await (await fetch('/lernen')).json()); } catch { /* the page server is gone: the buttons keep what they had */ }
}
export async function lernSchicken(pfad, daten) {
  let r;
  try { r = await postJson(pfad, daten); } catch (e) { melde(`Learn not sent: ${e.message}`, true); return; }
  window.djkGesendet.push({ lernen: { pfad, daten }, code: r.code, antwort: r.j });
  if (!r.ok) {
    if (r.code === 409 && r.j?.fehler === 'kein_midi_eingang') { lernModus.clear(); zeigeLernen(); melde('No MIDI input is connected: plug in your controller, then try LEARN again', true); return; }
    melde(`Learn refused: ${r.j?.text ?? r.j?.fehler ?? r.code}`, true); holeLernen(); return;
  }
  setzeLernen(r.j);
  if (pfad.startsWith('/lernen/host')) holeLernen();   // the host mappings changed (the answer is {pfad}, not the learn table)
}
/** Name of the controller on a place, as GET /lernen lists it ('' when unknown). */
export const controllerName = (platz) => lernen.controller?.find((c) => c.platz === platz)?.name ?? '';
const LERN_MELDUNG = {
  fertig: (f) => [`Learned: ${f.pfad} follows CC${f.nr} ch${f.kanal}${controllerName(f.platz) ? ` of ${controllerName(f.platz)}` : ''}`, false],
  geloescht: (f) => [`MIDI assignment of ${f.pfad} removed`, false],
  belegt: (f) => [`CC${f.nr} ch${f.kanal} already drives a knob of the base mapping; nothing changed`, true],
  hand_in: (f) => [f.text, true],
  abgelaufen: (f) => [`Learn timed out for ${f.pfad}`, true],
  abbrechen: () => ['', false],
  abgelehnt: (f) => f.grund === 'lernen_makro_auf_knopf' ? [f.text || 'That knob drives a controller macro; delete the macro first, then learn it', true] : [`The core refused the learn table (${f.grund}); the previous table is kept`, true],
  ohne_antwort: () => ['Learn table saved; the core did not answer yet, it loads it at its next start', true],
};
export function lernEreignis(f) {
  const m = LERN_MELDUNG[f?.stand];
  if (m) { const [text, fehler] = m(f); if (text) melde(text, fehler); }
  holeLernen();
}
// S5r: graph knobs <channel>/bk/1..64 over POST /regler (set at once, the engine smooths 20 ms); actual value from the control state
export function bindeBkKnobs(d, k) {
  const liste = d.querySelector('.bkliste');
  if (!liste) return;
  const info = panelVon(graphVon(k)?.name);
  liste._fp = null;
  liste._fpHostKanal = null;
  liste._knopfZellen = null;
  liste._graph = graphVon(k)?.name ?? null;   // whose knobs stand here now (baueSendKnobs)
  liste.classList.remove('mit-platte');
  if (!graphVon(k) && SURGE_GRUPPE[k]) { baueHostBereich(liste, k).catch((e) => { if (liste.isConnected) hostZeile(liste, `The instrument area failed: ${e.message}`, () => baueKnobsNeu()); }); return; }   // no graph here: the host on the channel decides what is shown
  const umbauen = (aus) => { if (aus) feldModus.add(k); else feldModus.delete(k); baueKnobsNeu(); };
  if (info && !feldModus.has(k)) {   // a front panel instead of the plain knob grid
    liste.classList.add('mit-platte');
    const adapter = kanalAdapter(k);
    liste._fpKanal = k;
    const run = chainSlotOf(k) ? { view: () => buildOf(k), watch: watchBuild } : undefined;   // Build Up in an effect-chain slot: the key shows it
    liste._fp = platteBauen(liste, { panel: info.panel, regler: info.regler, adapter, run, lernen: panelLernStand(k),
      beiLernen: (pfad) => lernSchicken('/lernen', { pfad: lernen.wartet?.pfad === pfad ? null : pfad }),   // a second click on the armed control cancels
      beiVergessen: (pfad) => lernSchicken('/lernen/loeschen', { pfad }),
      kopf: panelKopf(k, graphVon(k).name, knownTitle(graphVon(k).name) ?? info.panel.title ?? graphVon(k).name, adapter),
      umschalter: { text: 'Knobs', beiKlick: (e) => { e.currentTarget.blur(); umbauen(true); } } });
    faerbePlatte(liste, k, lernen.zuordnungen);   // the LED colours of the controller that drives this panel
    return;
  }
  const knobs = bkKnobListe(k, zustand.regler, { graph: graphMitBereich(k), zuordnungen: lernen.zuordnungen });
  const feld = document.createElement('div');
  feld.className = 'kl-feld';
  if (info) {   // the plate exists: the key goes back to it
    const kopf = document.createElement('div');
    kopf.className = 'kl-kopf';
    kopf.innerHTML = '<span class="kl-titel"></span><button type="button" class="fp-umschalter tb tb-klein" data-fp-panel>Panel</button>';
    const titel = kopf.querySelector('.kl-titel'), graph = graphVon(k)?.name;
    titel.textContent = deviceName(graph);
    if (graph) titel.title = deviceTip(graph);
    feld.append(kopf);
    kopf.querySelector('[data-fp-panel]').addEventListener('click', (e) => { e.currentTarget.blur(); umbauen(false); });
  }
  liste.replaceChildren(feld);
  if (!knobs.length) {
    const leer = document.createElement('p');
    leer.className = 'kl-leer';
    leer.textContent = graphVon(k) ? 'This instrument has no knobs.' : 'Nothing is loaded on this channel.';
    feld.append(leer);
    return;
  }
  const sende = drosselProKnopf(async (x, wert) => {   // POST /regler, at most one per 40 ms and knob; the last value wins
    let a;
    try { a = await postJson('/regler', { pfad: x.pfad, nach: wert, ab: 'jetzt' }); } catch (e) { melde(`Knob not sent: ${e.message}`, true); return; }
    if (!a.ok) melde(`Knob refused: ${a.j?.text ?? a.j?.fehler ?? a.code}`, true);
  });
  baueKnopfGitter(feld, knobs, { beiWert: sende, lern: true });
  liste._knopfZellen = feld._knopfZellen;
  zeigeLernen();
}
// S14: knobs of the send returns; rebuilt when the graph (and so the knob names) changes, values refreshed from /e/regler
export function baueSendKnobs() {
  // the guard sits on the knob area, not on the whole row: the graph picker in the same row keeps focus after a pick and must not hold back the new panel.
  // It keeps the control under the hand only while the channel still plays the graph it belongs to: after another graph those knobs mean other things.
  for (const z of $$('.sendzeile[data-kanal]')) {
    const liste = z.querySelector('.bkliste');
    if (!liste?.contains(document.activeElement) || liste._graph !== (graphVon(z.dataset.kanal)?.name ?? null)) bindeBkKnobs(z, z.dataset.kanal);
  }
}
export function zeigeSendKnobs() { for (const z of $$('.sendzeile[data-kanal]')) zeigeBkKnobs(z, z.dataset.kanal); }
function zeigeBkKnobs(d, k) {
  const fp = d.querySelector('.bkliste')?._fp;
  if (fp) { fp.aktualisiere(); return; }   // the panel skips controls that are dragged or were just moved
  const zellen = d.querySelector('.bkliste')?._knopfZellen;
  if (!zellen) return;
  for (const x of bkKnobListe(k, zustand.regler, { graph: graphMitBereich(k), zuordnungen: lernen.zuordnungen })) {
    const z = zellen.get(x.pfad);
    if (z && !z.belegt()) z.setze(x.wert);   // not under the hand, not just moved: the control state may still be older than the knob
  }
}
