// Listening bench (Hoerbank), the pure part: keys to actions, the state of the server to the card text. No DOM here, so the node tests run it as it is.
import { esc } from '../util.js';
import { zaehlText } from '../format_text.js';

export const URTEIL_TASTEN = { 1: 'behalten', 2: 'ueberarbeiten', 3: 'verwerfen' };
export const URTEIL_TEXT = { behalten: 'KEEP', ueberarbeiten: 'REWORK', verwerfen: 'DISCARD' };
export const AUSGANG_TEXT = { kopfhoerer: 'HEADPHONES', lautsprecher: 'SPEAKERS' };
export const GRUND_TEXT = {
  master_belegt: 'The studio master carries a running set: use headphones or stop the set first.',
  kein_ausgang: 'No output available. For headphones choose them under SETTINGS, Audio, Headphones, then restart the studio; the speakers need a studio started through djk-start.',
  kein_kopfhoerer: 'No headphones are connected: choose them under SETTINGS, Audio, Headphones, then restart the studio.',
  kein_lautsprecher: 'This studio has no speaker output known to the bench.',
};

/** Why a preset was skipped (the `grund` of an entry of `uebersprungen`, the refusals of the preview service); an unknown word is shown as it is. */
export const SKIP_TEXT = {
  preset_unbekannt: 'no such preset any more',
  preset_unlesbar: 'the preset file is damaged',
  vorhoeren_nicht_moeglich: 'this device has no preview (it cannot be heard on its own)',
  graph_fehlt: 'its graph is not installed',
  vorhoeren_stumm: 'the render is silent',
  starter_fehlt: 'the starter material for previews is missing',
  render_fehlt: 'the offline renderer is not installed',
  render_fehlgeschlagen: 'the offline render failed',
  ueberholt: 'replaced by a newer preview',
};

/** The skipped presets as a list: the name from the id, the reason in words. */
export function uebersprungenHtml(liste) {
  if (!liste?.length) return '';
  const zeilen = liste.map((u) => `<li><b>${esc(u.name ?? String(u.id).replace(/^.*\//, ''))}</b>: ${esc(SKIP_TEXT[u.grund] ?? wort(u.grund))}</li>`).join('');
  return `<div class="hb-hinweis">${liste.length} skipped (could not be rendered)<ul class="hb-skip">${zeilen}</ul></div>`;
}

/** What a key does while the bench is open and the note field is not focused. null: not ours (the page keeps it). */
export function tasteAktion(ev) {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return null;
  const k = ev.key;
  if (k === ' ' || k === 'Spacebar') return { aktion: 'umschalten' };
  if (k === 'ArrowRight' || k === 'ArrowDown') return { aktion: 'weiter' };
  if (k === 'ArrowLeft' || k === 'ArrowUp') return { aktion: 'zurueck' };
  if (k === '1' || k === '2' || k === '3') return { aktion: 'urteil', urteil: URTEIL_TASTEN[k], wiederholt: !!ev.repeat };
  if (k === 'n' || k === 'N') return { aktion: 'notiz_oeffnen' };
  if (k === 'u' || k === 'U') return { aktion: 'zuruecknehmen' };
  if (k === 'd' || k === 'D') return { aktion: 'dry', wiederholt: !!ev.repeat };
  if (k === 'Escape') return { aktion: 'schliessen' };
  return null;
}

/** What happens in the comment field. Enter finishes the comment, Escape leaves the field; 1, 2, 3 rate at once while the field is still empty (Alt+1..3 always). */
export function notizTaste(ev, text) {
  if (ev.key === 'Enter') return { aktion: 'notiz_fertig' };
  if (ev.key === 'Escape') return { aktion: 'notiz_verlassen' };
  if ((ev.key === '1' || ev.key === '2' || ev.key === '3') && (ev.altKey || text === '') && !ev.ctrlKey && !ev.metaKey) return { aktion: 'urteil', urteil: URTEIL_TASTEN[ev.key] };
  return null;
}

/** What Enter does with a comment: a preset that is already rated keeps its verdict and only gets the comment, an unrated one waits for 1, 2 or 3 (a comment alone never rates). */
export function notizZiel(s) {
  const u = s?.aktuell?.urteil;
  return u && u.aktuell !== false ? 'speichern' : 'warten';
}

/** Back, play or stop, next as buttons. At the end of the queue only the way back is left. */
export function transportHtml(s, ui = {}) {
  const t = (aktion, text, titel, aus) => `<button type="button" class="tb hb-lauf hb-lauf-${aktion}" data-hb-lauf="${aktion}" title="${titel}"${aus || ui.busy ? ' disabled' : ''}>${text}</button>`;
  const ende = !s.aktuell;
  return `<div class="hb-transport" role="group" aria-label="Playback">${t('zurueck', '◀ BACK', 'Previous preset (←)', !ende && s.index <= 0)}`
    + `${t('umschalten', s.spielt ? '■ STOP' : '▶ PLAY', s.spielt ? 'Stop (Space)' : 'Play (Space)', ende || !!s.aktuell?.fehler)}${t('weiter', 'NEXT ▶', 'Next preset, without a verdict (→)', ende)}</div>`;
}

/** The line after a kept draft: where it went (the answer's `befoerdert` {von, nach}); '' for any other answer. */
export function befoerdertText(j) {
  const b = j?.befoerdert;
  return b?.nach ? `Kept: the draft is now the preset ${String(b.nach).replace(/^.*\//, '')} in your library.` : '';
}

/** The drafts without a verdict: sounds built or bred on request that are not in the library yet (a rated draft stays a draft until it is rated again by hand). */
export function newDrafts(j) {
  return (j?.entwuerfe ?? []).filter((e) => !e.urteil);
}

/** What LISTENING BENCH plays: the presets of the list as it is filtered; with "unheard only" the new drafts that pass the same filters come first. */
export function benchIds(list, drafts, unheardOnly) {
  return [...new Set([...(unheardOnly ? drafts.map((e) => e.id) : []), ...list])];
}

/** The body of POST /presets/hoerbank/start for the list on the page. */
export function startKoerper(ids, nurUngehoert) {
  return { ids, ...(nurUngehoert ? { nur_ungehoert: true } : {}) };
}

const wort = (w) => String(w).replace(/_/g, ' ');

/** One line about the verdict a preset already has; an old one (the sound changed since) counts as unheard. */
export function urteilText(u) {
  if (!u) return '';
  const t = URTEIL_TEXT[u.urteil] ?? u.urteil;
  return u.aktuell ? t : `${t} (before the sound changed: counts as unheard)`;
}

/** The places of the queue around the current one as chips (a click jumps there, the verdict of a place is shown). Empty without a window of the server. */
export function schlangeHtml(s, ui = {}) {
  const f = s?.warteschlange;
  if (!f?.length) return '';
  const aktuellIndex = s.fertig ? -1 : s.index;
  const chips = f.map((e) => {
    const v = e.urteil ? ` <i class="hb-v hb-v-${esc(e.urteil)}">${esc(URTEIL_TEXT[e.urteil] ?? e.urteil)}</i>` : '';
    const hier = e.index === aktuellIndex;
    const named = e.titel ? `${e.titel} · ${e.name}` : e.name;   // the device first: a chip that runs out of room still says it
    return `<button type="button" class="chip chip-klein hb-platz${hier ? ' an' : ''}" data-hb-gehe="${Number(e.index)}" aria-pressed="${hier}"${hier ? ' aria-current="true"' : ''}${ui.busy ? ' disabled' : ''} title="Jump to place ${Number(e.index) + 1}: ${esc(named)}"><b>${Number(e.index) + 1}</b> ${esc(named)}${v}</button>`;
  }).join('');
  return `<div class="hb-schlange chip-gruppe" role="group" aria-label="Queue">${chips}</div>`;
}

const signed = (x) => `${x > 0 ? '+' : ''}${x.toFixed(1)}`;

/** The dry/wet switch of an effect preset (the two buttons name their side, key D takes the other one) and what is heard on what: the material and
 *  the level the preset makes by itself, which the bench takes out so that both sides are equally loud. '' for every other preset. */
export function abHtml(a, ui = {}) {
  const f = a?.effect;
  if (!f) return '';
  const button = (dry, text, title) => `<button type="button" class="hb-side" data-hb-dry="${dry ? 1 : 0}" aria-pressed="${f.dry === dry}" title="${title}"${ui.busy ? ' disabled' : ''}>${text}</button>`;
  return `<div class="hb-ab" role="group" aria-label="Dry or through the effect">${button(false, 'WET · through the effect', 'Hear it through the effect (D)')}`
    + `${button(true, 'DRY · without it', 'Hear the material without the effect (D)')}<kbd>D</kbd></div>`
    + `<div class="hb-material">On ${esc(f.material)}, matched to the same loudness. By itself the preset is ${signed(f.vs_dry_lu)} LU, peak ${signed(f.vs_dry_peak_db)} dB against dry.</div>`;
}

/** What the status line says about playing, for an effect with the side. */
function statusText(s) {
  const a = s.aktuell, output = s.ausgang === 'lautsprecher' ? 'speakers' : 'headphones';
  const dry = a.effect?.dry;
  if (s.spielt) return a.effect ? (dry ? `▶ playing DRY, without the effect, on ${output}` : `▶ playing through the effect on ${output}`) : `▶ playing on ${output}`;
  if (!a.bereit) return 'Rendering…';
  return dry ? '■ stopped, set to DRY (Space plays)' : '■ stopped (Space plays)';
}

/** The inner HTML of the bench card for a state of the server. `ui` = {fehler, hinweis, warnung, busy}. */
export function karteHtml(s, ui = {}) {
  if (ui.fehler) return `<div class="hb-fehler" role="alert">${esc(ui.fehler)}</div>`;
  if (!s) return '<div class="hb-leer">Starting…</div>';
  if (!s.aktiv) return '<div class="hb-leer">The bench is not running.</div>';
  const z = s.zaehlung ?? {};
  const kopf = `<div class="hb-fortschritt" aria-live="polite"><b>${Math.min(s.index + 1, s.anzahl)}/${s.anzahl}</b> <span>${s.bewertet} rated: ${z.behalten ?? 0} keep, ${z.ueberarbeiten ?? 0} rework, ${z.verwerfen ?? 0} discard</span></div>`;
  const skip = uebersprungenHtml(s.uebersprungen);
  if (!s.aktuell) {
    return `${kopf}<div class="hb-ende"><b>End of the queue.</b> ${zaehlText(s.anzahl, 'preset')} listened to; go back, pick a place below or close the bench.</div>${transportHtml(s, ui)}${schlangeHtml(s, ui)}${skip}`;
  }
  const a = s.aktuell;
  if (a.fehler) return `${kopf}<div class="hb-name">${esc(a.name ?? a.id)}</div><div class="hb-fehler">${esc(SKIP_TEXT[a.fehler] ?? a.fehler)}</div>${transportHtml(s, ui)}${skip}`;
  const device = a.titel ? `<span${a.graph ? ` title="${esc(a.graph)}"` : ''}>${esc(a.titel)}</span>` : esc(a.geraet ?? '');
  const meta = [device, ...[[a.art, a.unterart].filter(Boolean).map(wort).join(' / '), (a.genre ?? []).map(wort).join(', ')].map(esc)].filter((x) => x).join(' · ');
  const phrase = [a.bpm ? `${Math.round(a.bpm)} bpm` : '', a.takte ? zaehlText(a.takte, 'bar') : '', a.phrase_genre ? esc(wort(a.phrase_genre)) : '',
    typeof a.lufs_i === 'number' ? `${a.lufs_i.toFixed(1)} LUFS` : ''].filter((x) => x).join(' · ');
  const status = statusText(s);
  const hinweis = (ui.hinweis ? `<div class="hb-hinweis hb-gut" role="status">${esc(ui.hinweis)}</div>` : '')
    + (ui.warnung ? `<div class="hb-hinweis hb-warn" role="alert">${esc(ui.warnung)}</div>` : '');
  const grund = s.grund && GRUND_TEXT[s.grund] ? `<div class="hb-hinweis hb-warn" role="alert">${esc(GRUND_TEXT[s.grund])}</div>` : '';
  const u = urteilText(a.urteil);
  const entwurf = a.herkunft === 'entwurf' ? '<span class="hb-entwurf" title="Built on request, not in the library yet: KEEP saves it as a preset, REWORK and DISCARD leave it a draft">DRAFT</span> ' : '';
  const tasten = ['behalten', 'ueberarbeiten', 'verwerfen'].map((v, i) => `<button type="button" class="hb-urteil hb-${v}${a.urteil?.aktuell && a.urteil.urteil === v ? ' hat' : ''}" data-hb-urteil="${v}"${ui.busy ? ' disabled' : ''}><kbd>${i + 1}</kbd> ${URTEIL_TEXT[v]}</button>`).join('');
  return `${kopf}${skip}${grund}${hinweis}<div class="hb-name">${entwurf}${esc(a.name)}</div><div class="hb-meta">${meta}</div>`
    + `${(a.charakter ?? []).length ? `<div class="hb-meta">${esc(a.charakter.map(wort).join(', '))}</div>` : ''}`
    + `${a.text ? `<p class="hb-text">${esc(a.text)}</p>` : ''}<div class="hb-status">${esc(status)}${phrase ? ` <span class="hb-phrase">${phrase}</span>` : ''}</div>`
    + `${abHtml(a, ui)}${transportHtml(s, ui)}<div class="hb-urteile">${tasten}</div>`
    + `${u ? `<div class="hb-vorher">Rated: <b>${esc(u)}</b>${a.urteil.notiz ? ` · “${esc(a.urteil.notiz)}”` : ''} <button type="button" class="tb tb-klein hb-zuruecknehmen" data-hb-zuruecknehmen${ui.busy ? ' disabled' : ''} title="Take this verdict back (U)"><kbd>U</kbd> TAKE BACK</button></div>` : ''}`
    + schlangeHtml(s, ui);
}

/** The two output keys as HTML: the one in use is pressed, one that cannot be used is disabled with the reason as its title. */
export function ausgangHtml(s) {
  if (!s?.aktiv) return '';
  const aus = (name, da, grund) => `<button type="button" class="hb-ausgang" data-hb-ausgang="${name}" aria-pressed="${s.ausgang === name}"${da ? '' : ' disabled'}${grund ? ` title="${esc(grund)}"` : ''}>${AUSGANG_TEXT[name]}</button>`;
  return aus('kopfhoerer', s.kopfhoerer_da, s.kopfhoerer_da ? '' : GRUND_TEXT.kein_kopfhoerer)
    + aus('lautsprecher', s.lautsprecher_da && !s.master_belegt, !s.lautsprecher_da ? GRUND_TEXT.kein_lautsprecher : s.master_belegt ? GRUND_TEXT.master_belegt : '');
}
