// PRODUCTION (D1 V2): FREEZE im Spurkopf jeder Wirt-Spur und EXPORT in der Transportleiste (Spec 2.5, 3.4: POST /proj/freeze
// {spur_id, an} → {rev, projekt}; POST /proj/export {abgabe?, ziel?, ohne_meta?, ausklang_beats?} (the export dialog, export_dialog.js) → {datei, frames, spitze_db, …}; the dialog mode `spuren`: POST /proj/export_spuren {abgabe?} → {ordner, dateien, …}, default: loop bracket when on, else the whole song; Paket S3).
// Beides sind lange Anfragen (ein Freeze ist ein Echtzeit-Durchlauf): währenddessen ist jeder weitere Lauf gesperrt, die
// Transportleiste zeigt Phase, Takt (aus /zustand/arr status 3) und Sekunden, danach das Ergebnis oder den Grund.
// Der Schalter wird in den vorhandenen Spurkopf (track_heads.js) eingesetzt, nicht in dessen Vorlage: V1 bleibt unverändert.
import { resampleBefehl, strangName } from './resample.js';
import { brauchtSlot } from './rack_device.js';
import { bindeExportDialog } from './export_dialog.js';
import { freezeKnopf, laufText, exportErgebnisText, exportProblem, ergebnisOrdner, istExportAntwort, einsammelText, ausgabeFehler, echtzeitHinweis, echtzeitFortschritt } from './output.js';

export function bindeAusgabe(ctx) {
  const { st, $ } = ctx;
  const gruppe = document.createElement('div');
  gruppe.className = 'p-gruppe p-ausgabe';
  gruppe.innerHTML = '<button data-p="export" class="tb" title="Export the loop bracket when it is on, otherwise the whole song" disabled>EXPORT</button>'
    + '<button data-p="einsammeln" class="tb" title="Copy every audio source that lies outside this project into its audio folder (the originals stay)" disabled>COLLECT</button>'
    + '<progress data-p="ausgabe-fortschritt" class="p-ausgabe-balken" max="1" value="0" hidden></progress>'
    + '<output data-p="ausgabe" class="p-ausgabe-text" aria-live="polite"></output>'
    + '<output data-p="ausgabe-pfad" class="p-ausgabe-pfad" hidden></output>'
    + '<button type="button" data-p="ausgabe-ordner" class="p-ausgabe-ordner tb" title="Open the export folder in the file manager" hidden>SHOW FOLDER</button>';
  $('meldung').before(gruppe);
  st.lauf = null;            // { art: 'freeze'|'export', spur_id?, name?, an?, seit } während einer Anfrage (seit: Start dieser Seite, performance.now())
  // V2 Fix F14 (Spec 6.34): ein Lauf, den diese Seite nicht selbst gestartet hat (Reload mitten im Lauf, eine zweite Seite, Cypher), aus
  // GET /proj/aktuell ausgabe_lauf; er sperrt FREEZE und EXPORT wie ein eigener und wird nachgefragt, bis er endet. Paket 1.18: auch art 'lautheit'
  // (Cyphers Messung, proj_lautheit): die Seite zeigt "Measuring loudness" und sperrt wie bei einem fremden Export.
  st.fremdLauf = null;
  const laufJetzt = () => st.lauf ?? st.fremdLauf;
  let frage = 0;
  ctx.ausgabeLauf = (x) => {
    clearTimeout(frage);
    // plan 1.11 T13: the real-time export (own or foreign) carries start_ms and dauer_s for the text and the bar
    if (st.lauf && x?.art === 'export' && x.echtzeit) { st.lauf.echtzeit = true; st.lauf.start_ms = x.start_ms; st.lauf.dauer_s = x.dauer_s; return; }
    if (!x || (x.art !== 'freeze' && x.art !== 'export' && x.art !== 'lautheit' && x.art !== 'analyse' && x.art !== 'merge' && x.art !== 'bounce' && x.art !== 'resample') || st.lauf) { if (st.fremdLauf) { st.fremdLauf = null; knoepfe(); } return; }
    const s = x.art === 'freeze' ? st.projekt?.spuren.find((y) => y.id === x.spur_id) : null;
    const gleich = st.fremdLauf && st.fremdLauf.art === x.art && st.fremdLauf.spur_id === x.spur_id && st.fremdLauf.strang_id === x.strang_id
      && st.fremdLauf.start_ms === x.start_ms;
    st.fremdLauf = gleich ? st.fremdLauf : { art: x.art, ...(x.art === 'freeze' ? { spur_id: x.spur_id, name: s?.name ?? x.spur_id, an: !s?.freeze } : {}),
      ...(x.art === 'resample' ? { strang_id: x.strang_id, name: strangName(st.projekt, x.strang_id) } : {}),
      ...(x.echtzeit ? { echtzeit: true, start_ms: x.start_ms, dauer_s: x.dauer_s } : {}), seit: null };   // H3: kein Start bekannt
    knoepfe();
    frage = setTimeout(() => ctx.ladeAktuell(), 500);
  };
  st.exportErgebnis = null;  // letzte Antwort von /proj/export
  st.einsammelErgebnis = null;  // last answer of /proj/einsammeln (shown in the same output; an export clears it and the other way round)
  ctx.laufJetzt = laufJetzt;

  function knoepfe() {
    $('export').disabled = !st.projekt || !!laufJetzt();
    $('einsammeln').disabled = !st.projekt || !!laufJetzt() || st.einsammelt === true;
    for (const s of st.projekt?.spuren ?? []) {
      const kopf = $('koepfe').querySelector(`.p-kopf[data-spur="${CSS.escape(s.id)}"]`);
      if (!kopf) continue;
      let k = kopf.querySelector('.p-freeze');
      if (!brauchtSlot(s)) { k?.remove(); delete kopf.dataset.wirt; continue; }
      if (!k) {
        k = document.createElement('button');
        k.className = 'p-freeze tb'; k.textContent = '❄';
        k.addEventListener('click', () => schalte(s.id));
        kopf.append(k); kopf.dataset.wirt = '1';
      }
      const z = freezeKnopf(s, laufJetzt());
      k.classList.toggle('an', z.an); k.classList.toggle('laeuft', z.laeuft);
      k.disabled = z.gesperrt; k.title = z.titel;
      k.setAttribute('aria-pressed', String(z.an)); k.setAttribute('aria-label', z.label);
    }
  }
  async function lauf(art, weg, koerper, extra) {
    const slug = st.slug;
    st.lauf = { art, seit: performance.now(), ...extra };
    if (art === 'export') { st.exportErgebnis = null; st.einsammelErgebnis = null; }
    knoepfe();
    // an export may run in real time: the server says so in ausgabe_lauf, so the page asks for it while the request is open
    const uhr = art === 'export' ? setInterval(() => ctx.ladeAktuell(), 1000) : null;
    let r;
    try { r = await ctx.holeJson(weg, koerper); } finally { clearInterval(uhr); }
    st.lauf = null; st.fremdLauf = null;
    knoepfe();
    if (r.status !== 200) {
      const satz = ausgabeFehler(r, ctx.antwortText);   // V2 Fix F3: 5xx ohne Grund wie der Schreibweg
      // the message line goes away after a moment: a failed export also stays next to the EXPORT key
      if (art === 'export' && st.slug === slug) st.exportErgebnis = { gescheitert: satz };
      ctx.melde(satz, true);
      return null;
    }
    return st.slug === slug ? r.j : null;    // anderes Projekt geöffnet: die Antwort gehört nicht mehr hierher
  }
  async function schalte(spurId) {
    const s = st.projekt?.spuren.find((x) => x.id === spurId);
    if (!s || laufJetzt()) return;
    const an = !s.freeze;
    const j = await lauf('freeze', '/proj/freeze', { spur_id: spurId, an }, { spur_id: spurId, name: s.name, an });
    if (j?.projekt) { ctx.uebernimm(st.slug, j.projekt); ctx.melde(`${s.name} ${an ? 'frozen' : 'unfrozen'}`); }
  }
  // Slice 7 (D14): Merge Tracks from the clip menu; the frame lauf() locks freeze, export and merge against each other and shows the text of a reason
  ctx.zusammenfuehren = async (koerper) => {
    const j = await lauf('merge', '/proj/zusammenfuehren', koerper, {});
    if (j?.projekt) ctx.uebernimm(st.slug, j.projekt);
    return j;
  };
  // 1.14 slice 4 (spec R12): the bounce items of the clip menu; the same frame locks it against freeze, export and merge
  ctx.bounce = async (koerper) => {
    const j = await lauf('bounce', '/proj/bounce', koerper, {});
    if (j?.projekt) ctx.uebernimm(st.slug, j.projekt);
    return j;
  };
  // 1.10 slice 7 (T7): Resample from a head menu or the matrix; the same frame locks it against every other run and shows the text of a refusal
  ctx.resample = async (strang, bereich) => {
    const koerper = resampleBefehl(strang, bereich);
    if (!koerper) return null;
    if (laufJetzt()) { ctx.melde('A run is going on', true); return null; }
    const name = strang.name ?? strangName(st.projekt, strang.id);
    const j = await lauf('resample', '/proj/resample', koerper, { strang_id: strang.id, name });
    if (j) { ctx.melde(`Resampled ${name}`); ctx.ladeAktuell(); }
    return j;
  };
  // EXPORT opens the dialog; its EXPORT button hands the request here (its EXPORT is disabled while a run is going)
  async function exportiere(anfrage) {
    if (!st.projekt || laufJetzt()) return;
    const nurLoop = st.projekt.loop?.an === true;   // the loop bracket is what the export writes while it is on
    const j = await lauf('export', anfrage.weg, anfrage.koerper, {});
    // the per-track set answers {ordner, dateien} instead of {datei}: istExportAntwort checks the shape of the route that was asked
    if (!j || !istExportAntwort(anfrage.weg, j)) return;
    st.exportErgebnis = j;
    const fehlt = exportProblem(j);
    if (fehlt) ctx.melde(`Export finished, but ${fehlt}`, true, 'stays');
    else ctx.melde(nurLoop ? 'Export finished: only the loop bracket, because LOOP is on' : 'Export finished');
  }
  const exportDialog = bindeExportDialog(ctx, exportiere);
  $('export').addEventListener('click', () => {
    if (!st.projekt || laufJetzt()) return;
    exportDialog.oeffne();
  });

  // COLLECT: not a long run of the frame (no freeze or export is locked by it); the button only waits for its own answer
  $('einsammeln').addEventListener('click', async () => {
    if (!st.projekt || laufJetzt() || st.einsammelt) return;
    const slug = st.slug;
    st.einsammelt = true; knoepfe();
    let r;
    try { r = await ctx.holeJson('/proj/einsammeln', {}); } finally { st.einsammelt = false; knoepfe(); }
    if (r.status === 409 && r.j?.fehler === 'transport_laeuft') { ctx.melde('Music is playing: collecting starts when it stops', true); return; }
    if (r.status !== 200) { ctx.melde(ausgabeFehler(r, ctx.antwortText), true); return; }
    if (st.slug !== slug) return;
    st.exportErgebnis = null; st.einsammelErgebnis = r.j;
    ctx.melde('Collect finished');
  });

  // SHOW FOLDER: the server opens it in the file manager; a refusal (no desktop session, folder in the bin) is shown, the path line stays
  $('ausgabe-ordner')?.addEventListener('click', async () => {
    const ordner = ergebnisOrdner(st.exportErgebnis);
    if (!ordner) return;
    const r = await ctx.holeJson('/proj/export_zeige', { ordner });
    if (r.status !== 200) ctx.melde(ausgabeFehler(r, ctx.antwortText), true);
  });

  let letzter = null;
  ctx.vorBild.push((t0) => {
    const l = laufJetzt();
    const e = l ? { text: laufText(l, st.arr, t0), titel: '', warnung: false } : st.exportErgebnis ? exportErgebnisText(st.exportErgebnis)
      : st.einsammelErgebnis ? einsammelText(st.einsammelErgebnis) : { text: echtzeitHinweis(st.projekt), titel: '', warnung: false };
    const balken = $('ausgabe-fortschritt'), f = echtzeitFortschritt(l);
    if (balken) { balken.hidden = f === null; if (f !== null) balken.value = f; }
    const schluessel = `${e.text}|${e.titel}|${e.warnung}|${e.pfad ?? ''}`;
    if (schluessel === letzter) return;
    letzter = schluessel;
    const o = $('ausgabe');
    o.textContent = e.text; o.title = e.titel; o.classList.toggle('warnung', e.warnung);
    o.classList.toggle('laeuft', !!l); gruppe.classList.toggle('laeuft', !!l);   // the run label floats (production.css), so it coming and going never moves the keys of the bar
    const pf = $('ausgabe-pfad');   // where the file is: visible, wraps, selectable
    if (pf) { pf.textContent = e.pfad ?? ''; pf.hidden = !e.pfad; }
    const ob = $('ausgabe-ordner');   // SHOW FOLDER: only while the path line is shown and the result knows a folder
    if (ob) ob.hidden = !(e.pfad && ergebnisOrdner(st.exportErgebnis));
  });
  ctx.beimProjekt.push((p, wechsel) => { if (wechsel) { st.exportErgebnis = null; st.einsammelErgebnis = null; } knoepfe(); });
}
