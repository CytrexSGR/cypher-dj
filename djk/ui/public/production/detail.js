// PRODUCTION (D1 V2): Detailbereich unten (Spec A1 „Detailbereich unten“, A2, A3). Er zeigt den zuletzt gewählten Clip:
// einen Audio-Clip mit Name, Start, Länge, Gain, Fades und Offset (jedes Feld ein clip_aendern, Enter oder Verlassen schickt),
// einen MIDI-Clip mit der Piano-Roll (pianoroll_operation.js). SPLIT, DUPLICATE und DELETE wirken wie Strg+E, Strg+D und Entf
// im Arrangement (clip_operation.js ctx.clipAktion), LOOP wie Strg+L (Spec 6.17: loop_beats = Länge bzw. null). Eine eingefrorene Spur sagt,
// dass Notenänderungen den Freeze verwerfen.
import { findeClip } from './draft.js';
import { feldBefehl, zahlText, FELDER } from './clips.js';
import { positionText } from './timeline.js';
import { bindeRolle } from './pianoroll_operation.js';
import { warpAnzeige, transposeBefehl, modusBefehl, BEATS_FELDER, beatsFeldAnsicht, beatsAenderung, tonErlaubt, tempoBefehl, projektTempoBefehl, zielBefehl, EINS_HINWEIS } from './warp.js';
import { bindeWarpEditor } from './warp_editor_operation.js';
import { bindeNoten } from './notes_block.js';
import { bindeInhaltStreifen } from './inhalt_track.js';   // content model slice 1 (C13): the content lane of the selected audio clip
import { bindeHuellkurven } from './envelopes_operation.js';
import { HkWahl, HK_TEXT } from './envelopes.js';
import { bindeWaveMini, waveGeruest, WAVE_TEXT } from './wave_mini_operation.js';   // Wave Editor mini: the WAVE tab of an audio clip
import { bindeRackPanel } from './rack_device_operation.js';
import { RACK_TEXT } from './rack_device.js';
import { knopfAnRange } from '../bedien/button_field.js';
import { bindeMusterFeld } from './pattern_field.js';
import { bindeGeraetAnsicht, kannGeraetAnsicht, GERAET_TEXT } from './device_view.js';
import { geraetText } from './track_heads.js';
import { oeffneGeraetFenster, GERAET_FENSTER_TEXT } from '../device_open.js';

// Gain-Regler: Bereich aus FELDER.gain_db (Spec 6.27, −96..+24 dB), sonst schnitte er Werte ab (V2 Fix F8: vorher −36..+12, +20 dB zeigte 12)
const GERUEST = `<div class="p-detail-kopf"><span data-d="titel">CLIP</span><span class="p-detail-info" data-d="info"></span>
  <span class="p-detail-knoepfe"><button data-d="fenster" class="tb" title="${GERAET_FENSTER_TEXT.titel}" hidden>${GERAET_FENSTER_TEXT.knopf}</button><button data-d="loop" class="tb tb-loop" aria-pressed="false" title="Loop the clip: repeat it up to its length, then drag the right edge (Ctrl+L)" disabled>LOOP CLIP</button><button data-d="teilen" class="tb" title="Split the selected clips at the start marker (Ctrl+E)" disabled>SPLIT CLIP</button><button data-d="duplizieren" class="tb" title="Duplicate the selected clips behind themselves (Ctrl+D)" disabled>DUPLICATE CLIP</button><button data-d="loeschen" class="tb tb-gefahr" title="Delete the selected clips (Del)" disabled>DELETE CLIP</button></span></div>
<div class="p-detail-reiter chip-gruppe chip-reiter" role="tablist" data-d="reiter" hidden><button role="tab" class="chip chip-tab" data-d="reiterclip" aria-selected="true">${HK_TEXT.reiter_clip}</button><button role="tab" class="chip chip-tab" data-d="reiterhk" aria-selected="false">${HK_TEXT.reiter_hk}</button><button role="tab" class="chip chip-tab" data-d="reiterwave" aria-selected="false" title="Edit the waveform of the clip (W)" hidden>${WAVE_TEXT.reiter}</button></div>
<div class="p-detail-leer" data-d="leer">No clip selected. Click a clip; double click on an instrument track makes a MIDI clip.</div>
<div class="p-clip-audio" data-d="audio" hidden>
  <label>NAME <input data-f="name" maxlength="80" autocomplete="off"></label>
  <label>START <input data-f="start_beat" inputmode="decimal" autocomplete="off"> <output data-d="startpos"></output></label>
  <label>LENGTH <input data-f="laenge_beats" inputmode="decimal" autocomplete="off"> beats</label>
  <label>GAIN <input data-d="gainregler" type="range" min="${FELDER.gain_db.min}" max="${FELDER.gain_db.max}" step="0.1" title="Clip gain (double click: 0 dB)"> <input data-f="gain_db" inputmode="decimal" autocomplete="off"> dB</label>
  <label>FADE IN <input data-f="fade_ein_beats" inputmode="decimal" autocomplete="off"> beats</label>
  <label>FADE OUT <input data-f="fade_aus_beats" inputmode="decimal" autocomplete="off"> beats</label>
  <label data-d="offsetl">OFFSET <input data-f="offset_s" inputmode="decimal" autocomplete="off"> s</label>
  <label data-d="versatzl" hidden>OFFSET <input data-f="versatz_beats" inputmode="decimal" autocomplete="off" title="Which beat of the warp plays at the clip start"> beats</label>
  <div class="p-warp" data-d="warp">
    <button data-d="warpknopf" class="tb" aria-pressed="false" title="Warp: play the clip in the project tempo. RE-PITCH: the pitch follows the tempo, like a record">WARP</button>
    <select class="p-warp-modus" data-d="warpmodus" title="Warp mode. RE-PITCH: the pitch follows the tempo, like a record. BEATS: drums, each hit starts on its beat and keeps its shape. COMPLEX: whole tracks, the pitch stays. TONES: tonal material, finer grains" disabled>
      <option value="repitch">RE-PITCH</option><option value="beats">BEATS</option><option value="complex">COMPLEX</option><option value="tones">TONES</option></select>
    <label title="Where the grid beat falls on a hit. AS IN THE MATERIAL: the markers play as stored, a beat map sits a few milliseconds behind the attack, laid back. ON THE HIT: every marker snaps to the attack next to it, the hit lands on the grid, tight. The stored markers stay untouched, so you can switch back at any time">TARGET <select class="p-warp-modus" data-d="warpziel" disabled><option value="material">As in the material</option><option value="anschlag">On the hit</option></select></label>
    <span class="p-warp-beats" data-d="beatsteil" hidden>
      <label title="Preserve: where each slice starts, at the transients of the audio or on a fixed grid">PRESERVE <select data-d="beatsraster"><option value="transienten">Transients</option><option value="1/4">1/4</option><option value="1/8">1/8</option><option value="1/16">1/16</option><option value="1/32">1/32</option></select></label>
      <label title="Transient Loop Mode: what fills the gap when the tempo is slower than the audio: nothing, the end of the slice looped forward, or back and forth">TRANSIENT LOOP <select data-d="beatsloop"><option value="aus">Off</option><option value="vor">Forward</option><option value="vor_zurueck">Back-and-Forth</option></select></label>
      <label title="Transient Envelope: 100 keeps each slice whole, lower values fade it out sooner">TRANSIENT ENVELOPE <input data-d="beatshuelle" inputmode="numeric" autocomplete="off"></label>
    </span>
    <label class="p-warp-ton">TRANSPOSE <input data-d="transpose" inputmode="numeric" autocomplete="off" title="Semitones, whole numbers from -12 to 24. Takes effect after a moment (the clip is re-rendered ahead of time)" disabled> st</label><label class="p-warp-ton">DETUNE <input data-d="detune" inputmode="decimal" autocomplete="off" title="Cents" disabled> ct</label><span class="p-warp-info" data-d="warpinfo"></span>
    <span class="p-warp-tempo"><button data-d="tempo2" class="tb" title="Double the tempo of the whole warp: the same piece of the track takes twice as many beats, so the clip gets twice as long" disabled>×2</button><button data-d="tempohalb" class="tb" title="Halve the tempo of the whole warp: the clip gets half as long" disabled>:2</button><button data-d="projekttempo" class="tb" title="Set the project tempo to the tempo of this clip, so the clip plays at its own speed" disabled>SET PROJECT TEMPO</button></span>
  </div>
  <div class="p-noten-aktion" data-d="notenaktion"><button data-d="notenknopf" class="tb" title="Detect the notes of this clip">DETECT NOTES</button><input type="number" class="p-noten-staerke" data-d="notenstaerke" min="0" max="100" step="5" value="100" aria-label="Quantise and snap strength in percent"><label class="p-noten-form" hidden>Vibrato <input data-d="notenvib" type="range" min="0" max="400" step="5" value="100" aria-label="Vibrato in percent"></label><label class="p-noten-form" hidden>Drift <input data-d="notendrift" type="range" min="0" max="400" step="5" value="100" aria-label="Drift in percent"></label><progress class="p-noten-balken" data-d="notenbalken" max="100" value="0" hidden></progress><button data-d="notenabbruch" class="tb" title="Cancel the note detection" hidden>CANCEL</button></div>
  <div class="p-warp-editor" data-d="editor" hidden>
    <div class="p-warp-editor-leiste"><span class="p-warp-info" data-d="segment"></span><span class="p-roll-hilfe">Double click: add or delete a marker · drag: move it (Shift: move its beat) · right click: menu · wheel: scroll · Ctrl+wheel: zoom</span></div>
    <canvas class="p-warp-canvas" data-d="editorcanvas" tabindex="0" aria-label="Warp editor"></canvas>
  </div>
  <div class="p-inhalt-streifen" data-d="inhaltstreifen" hidden></div>
  <div class="p-noten" data-d="noten" hidden>
    <div class="p-noten-leiste"><span>NOTES</span><span class="p-noten-stand" data-d="notenstand"></span><span class="p-noten-analyse" data-d="notenanalyse"></span><span class="p-roll-hilfe">Drag a note: pitch (Alt: free, Shift: key) · double click: reset · right click: menu · wheel: scroll · Shift+wheel: pitch · Ctrl+wheel: zoom</span></div>
    <canvas class="p-noten-canvas" data-d="notencanvas" tabindex="0" aria-label="Note editor"></canvas>
  </div>
</div>
<div class="p-clip-midi" data-d="midi" hidden></div>
<div class="p-clip-muster" data-d="muster" hidden></div>
<div class="p-clip-hk" data-d="hk" hidden></div>
<div class="p-clip-wave" data-d="wave" hidden>${waveGeruest()}</div>
<div class="p-irack" data-d="rack" hidden></div>
<div class="p-gerpanel" data-d="geraet" hidden></div>`;
const LABEL = { name: 'Rename clip', start_beat: 'Move clip', laenge_beats: 'Clip length', gain_db: 'Clip gain', fade_ein_beats: 'Fade in', fade_aus_beats: 'Fade out', offset_s: 'Clip offset', versatz_beats: 'Clip offset' };

export function bindeDetail(ctx) {
  const { st, $ } = ctx;
  const sek = $('detail');
  sek.innerHTML = GERUEST;
  const d = (n) => sek.querySelector(`[data-d="${n}"]`);
  const felder = [...sek.querySelectorAll('[data-f]')];
  const rolle = bindeRolle(ctx, d('midi'));
  const rackTeil = bindeRackPanel(ctx, d('rack'));
  const musterTeil = bindeMusterFeld(ctx, d('muster'));   // strudel-clip: PATTERN field of a MIDI clip
  // 1.9 U7: mode `rack`: a click on the device label of a rack track (ctx.rackOeffnen, track_heads.js) replaces the clip detail with the rack panel;
  // selecting a clip goes back (st.rackSpur is the track id while the panel is open)
  st.rackSpur = null;
  ctx.rackOeffnen = (id) => { st.rackSpur = id; st.geraetSpur = null; zeige(); };
  // front panels task 8: mode `geraet`: a click on the device label of a bk or RB-338 track (ctx.geraetOeffnen, track_heads.js) shows the front panel of the device
  // (device_view.js); selecting a clip goes back, and so does a device that no longer has a view (the track was switched to Surge)
  const geraetTeil = bindeGeraetAnsicht(ctx, d('geraet'));
  st.geraetSpur = null;
  // OPEN ↗ in the header of the rack panel and of the device panel: the track in its own window (device_window.js)
  d('fenster').addEventListener('click', () => { const id = st.rackSpur ?? st.geraetSpur; if (id) oeffneGeraetFenster(id, ctx.melde); });
  ctx.geraetOeffnen = (id) => { st.geraetSpur = id; st.rackSpur = null; geraetTeil.wiederhole(); zeige(); };
  const editor = bindeWarpEditor(ctx, d('editorcanvas'), d('segment'));
  const inhaltTeil = bindeInhaltStreifen(ctx, d('inhaltstreifen'));   // content lane strip (C13)
  const notenTeil = bindeNoten(ctx, d('noten'), d('notenaktion'));   // note editor (slice 1, B7): DETECT NOTES, render state and the note surface of an audio clip
  // 1.12 slice 5 (U10): the tab row CLIP (NOTES on a MIDI clip) / ENVELOPES; the open tab and the target per clip are page state (HkWahl)
  const hkWahl = new HkWahl(), hkTeil = bindeHuellkurven(ctx, d('hk'), hkWahl);
  const waveTeil = bindeWaveMini(ctx, d('wave'));   // Wave Editor mini (docs/wave-editor-design.md §8.1)
  for (const [knopf, reiter] of [['reiterclip', 'clip'], ['reiterhk', 'huellkurven'], ['reiterwave', 'wave']]) d(knopf).addEventListener('click', () => { hkWahl.setzeReiter(reiter); zeige(); });
  // the double click on an audio clip and the W key (clip_operation.js): select the clip, open the WAVE tab and focus the waveform
  ctx.waveOeffnen = (clipId) => {
    const id = clipId ?? st.auswahl.at(-1);
    const f = id ? findeClip(st.projekt, id) : null;
    if (f?.clip.art !== 'audio') return false;
    if (st.auswahl.at(-1) !== id) ctx.setzeAuswahl([id]);
    st.rackSpur = null; st.geraetSpur = null; hkWahl.setzeReiter('wave'); zeige(true); waveTeil.oeffne();
    return true;
  };
  const gezeigt = () => (st.auswahl.length ? findeClip(st.projekt, st.auswahl.at(-1)) : null);

  for (const [knopf, aktion] of [['loop', 'loop'], ['teilen', 'teilen'], ['duplizieren', 'duplizieren'], ['loeschen', 'loeschen']]) d(knopf).addEventListener('click', () => ctx.clipAktion(aktion));
  for (const f of felder) {
    f.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') f.blur(); if (e.key === 'Escape') { zeige(true); f.blur(); } });
    f.addEventListener('change', () => {
      const t = gezeigt();
      if (!t) return;
      const feld = f.dataset.f;
      if (feld === 'name') {
        const v = f.value.trim();
        if (v && v !== t.clip.name) ctx.aendere(LABEL.name, [{ befehl: 'clip_aendern', clip_id: t.clip.id, name: v }]); else zeige(true);
        return;
      }
      const r = feldBefehl(t.clip, feld, f.value);
      if (r.fehler) { ctx.melde(r.fehler, true); zeige(true); return; }
      if (r.befehl) ctx.aendere(LABEL[feld], [r.befehl]);
    });
  }
  // Paket 1.13: WARP schaltet den Warp des gewählten Audio-Clips; ohne Warp-Daten holt warp_auto sie aus der Library (der Server meldet kein_tempo, wenn dort nichts steht)
  d('warpknopf').addEventListener('click', () => {
    const t = gezeigt();
    if (!t || t.clip.art !== 'audio') return;
    const w = t.clip.warp;
    if (!w) ctx.aendere('Warp clip', [{ befehl: 'warp_auto', clip_id: t.clip.id }]);
    else ctx.aendere(w.an ? 'Warp off' : 'Warp on', [{ befehl: 'warp_setzen', clip_id: t.clip.id, an: !w.an }]);
  });
  // Slice 2: der Modus des Warps (RE-PITCH, COMPLEX, TONES); COMPLEX und TONES rechnet das Warp-Werk des Kerns voraus
  d('warpmodus').addEventListener('change', () => {
    const t = gezeigt();
    if (!t || t.clip.art !== 'audio' || !t.clip.warp) return;
    const modus = d('warpmodus').value;
    ctx.aendere('Warp mode', [modusBefehl(t.clip, modus)]);
  });
  // Warp target: as in the material (default) or on the hit; a warp_setzen with ziel only
  d('warpziel').addEventListener('change', () => {
    const t = gezeigt();
    if (!t || t.clip.art !== 'audio') return;
    const r = zielBefehl(t.clip, d('warpziel').value);
    if (r.fehler) { ctx.melde(r.fehler, true); zeige(true); return; }
    if (r.befehl) ctx.aendere(r.label, [r.befehl]); else zeige(true);
  });
  // Slice 4: die drei Felder von BEATS; jede Änderung ist ein warp_setzen mit dem ganzen beats-Objekt
  for (const [name, feld] of BEATS_FELDER) {
    const f = d(name);
    if (feld === 'huelle') f.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') f.blur(); if (e.key === 'Escape') { zeige(true); f.blur(); } });
    f.addEventListener('change', () => {
      const t = gezeigt();
      if (!t || t.clip.art !== 'audio') return;
      const r = beatsAenderung(t.clip, name, f.value);
      if (r.fehler) { ctx.melde(r.fehler, true); zeige(true); return; }
      if (r.befehl) ctx.aendere(r.label, [r.befehl]); else zeige(true);
    });
  }
  // Slice 5: TRANSPOSE und DETUNE: Zahlenfelder, gesendet bei change/Enter (kein Schieberegler: jede Änderung ist eine neue Stimme im Warp-Werk und eine neue Wiedergabe)
  for (const [name, feld, label] of [['transpose', 'transpose_st', 'Transpose'], ['detune', 'detune_ct', 'Detune']]) {
    const f = d(name);
    f.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') f.blur(); if (e.key === 'Escape') { zeige(true); f.blur(); } });
    f.addEventListener('change', () => {
      const t = gezeigt();
      if (!t || t.clip.art !== 'audio') return;
      const r = transposeBefehl(t.clip, feld, f.value);
      if (r.fehler) { ctx.melde(r.fehler, true); zeige(true); return; }
      if (r.befehl) ctx.aendere(label, [r.befehl]); else zeige(true);
    });
  }
  // Slice 3b: ×2 und :2 wirken auf den ganzen Warp des gewählten Clips (ein Befehl, ein Undo-Schritt)
  for (const [name, bauen] of [['tempo2', (c) => tempoBefehl(c, 2)], ['tempohalb', (c) => tempoBefehl(c, 0.5)], ['projekttempo', projektTempoBefehl]]) {
    d(name).addEventListener('click', () => {
      const t = gezeigt();
      if (!t || t.clip.art !== 'audio') return;
      const r = bauen(t.clip);
      if (r.fehler) ctx.melde(r.fehler, true); else ctx.aendere(r.label, [r.befehl]);
    });
  }
  const regler = d('gainregler');
  knopfAnRange(regler, { klasse: 'knopf-klein' });   // the clip gain is a small master knob over the range input (its double click resets to 0 dB below)
  // V2 Fix-Runde 2 H6: ein neuer Serverstand überschreibt den Regler nur nicht, solange er bedient wird (Zeiger gedrückt oder Eingabe läuft);
  // bloßer Fokus schützt nicht mehr (vorher zeigte ein Regler mit Fokus weiter den alten Wert, −6-dB-Clip mit 12). Danach zeigt er den Serverwert.
  let bedient = false, wertBeimDruck = null;
  const zeigeGain = () => { const t = gezeigt(); if (t?.clip.art === 'audio') regler.value = String(t.clip.gain_db); };
  regler.addEventListener('pointerdown', () => { bedient = true; wertBeimDruck = regler.value; });
  regler.addEventListener('input', () => { bedient = true; sek.querySelector('[data-f="gain_db"]').value = regler.value; });
  // Loslassen (auch außerhalb des Reglers): ohne Bewegung kommt kein change, also gleich den Serverwert; mit Bewegung schickt change den Wert
  const los = () => { if (!bedient) return; bedient = false; if (regler.value === wertBeimDruck) zeigeGain(); };
  window.addEventListener('pointerup', los, true);
  window.addEventListener('pointercancel', los, true);
  const sendeGain = () => {
    bedient = false;
    const t = gezeigt();
    if (!t) return;
    const r = feldBefehl(t.clip, 'gain_db', regler.value);
    if (r.befehl) ctx.aendere(LABEL.gain_db, [r.befehl]); else zeigeGain();
  };
  regler.addEventListener('change', sendeGain);
  regler.addEventListener('dblclick', () => { regler.value = '0'; sendeGain(); });

  // erzwungen: auch ein Feld mit Fokus wird überschrieben (Esc, abgelehnte Eingabe)
  function zeige(erzwungen = false) {
    const rs = st.rackSpur ? st.projekt?.spuren.find((x) => x.id === st.rackSpur) : null;
    if (rs?.geraet?.art === 'rack') {   // rack mode
      for (const k of ['loop', 'teilen', 'duplizieren', 'loeschen']) d(k).disabled = true;
      for (const k of ['leer', 'audio', 'midi', 'reiter', 'hk', 'muster', 'geraet']) d(k).hidden = true;
      d('fenster').hidden = false;
      geraetTeil.zeige(null); d('rack').hidden = false; d('titel').textContent = RACK_TEXT.titel; d('info').textContent = `${rs.name} · ${RACK_TEXT.info}`;
      rolle.zeige(null); editor.zeige(null); notenTeil.zeige(null); inhaltTeil.zeige(null); hkTeil.zeige(null); musterTeil.zeige(null); waveTeil.zeige(null); d('wave').hidden = true; rackTeil.zeige(rs);
      return;
    }
    st.rackSpur = null; d('rack').hidden = true; rackTeil.zeige(null); d('fenster').hidden = true;
    const gs = st.geraetSpur ? st.projekt?.spuren.find((x) => x.id === st.geraetSpur) : null;
    if (gs && kannGeraetAnsicht(gs)) {   // device mode
      for (const k of ['loop', 'teilen', 'duplizieren', 'loeschen']) d(k).disabled = true;
      for (const k of ['leer', 'audio', 'midi', 'reiter', 'hk', 'muster']) d(k).hidden = true;
      d('fenster').hidden = false;
      d('geraet').hidden = false; d('titel').textContent = GERAET_TEXT.titel; d('info').textContent = `${gs.name} · ${geraetText(gs)}`;
      rolle.zeige(null); editor.zeige(null); notenTeil.zeige(null); inhaltTeil.zeige(null); hkTeil.zeige(null); musterTeil.zeige(null); waveTeil.zeige(null); d('wave').hidden = true; geraetTeil.zeige(gs);
      return;
    }
    st.geraetSpur = null; d('geraet').hidden = true; geraetTeil.zeige(null);
    const t = gezeigt();
    for (const k of ['loop', 'teilen', 'duplizieren', 'loeschen']) d(k).disabled = !t;
    const loop = t?.clip.loop_beats != null;
    d('loop').classList.toggle('an', loop); d('loop').setAttribute('aria-pressed', String(loop));
    d('leer').hidden = !!t;
    d('audio').hidden = t?.clip.art !== 'audio';
    d('midi').hidden = t?.clip.art !== 'midi';
    d('reiter').hidden = !t; d('hk').hidden = true; d('wave').hidden = true;
    if (!t) { d('titel').textContent = 'CLIP'; d('info').textContent = ''; waveTeil.zeige(null); rolle.zeige(null); editor.zeige(null); notenTeil.zeige(null); inhaltTeil.zeige(null); hkTeil.zeige(null); musterTeil.zeige(null); return; }
    const c = t.clip, frozen = t.spur.freeze ? ' · FROZEN: changing notes unfreezes the track' : '';
    d('titel').textContent = c.art === 'audio' ? 'AUDIO CLIP' : 'MIDI CLIP';
    d('info').textContent = `${c.name} · ${t.spur.name} · bar ${positionText(c.start_beat)} · ${zahlText(c.laenge_beats)} beats${c.loop_beats != null ? ` · loop ${zahlText(c.loop_beats)} beats` : ''}${st.auswahl.length > 1 ? ` · ${st.auswahl.length} selected` : ''}${frozen}`;
    const hkAn = hkWahl.reiter === 'huellkurven', waveAn = hkWahl.reiter === 'wave' && c.art === 'audio';
    d('reiterwave').hidden = c.art !== 'audio';
    d('reiterwave').setAttribute('aria-selected', String(waveAn)); d('reiterwave').classList.toggle('an', waveAn);
    d('reiterclip').textContent = c.art === 'midi' ? HK_TEXT.reiter_noten : HK_TEXT.reiter_clip;
    d('reiterclip').setAttribute('aria-selected', String(!hkAn && !waveAn)); d('reiterhk').setAttribute('aria-selected', String(hkAn));
    d('reiterclip').classList.toggle('an', !hkAn && !waveAn); d('reiterhk').classList.toggle('an', hkAn);
    if (waveAn) { d('audio').hidden = true; d('midi').hidden = true; d('wave').hidden = false; rolle.zeige(null); editor.zeige(null); notenTeil.zeige(null); inhaltTeil.zeige(null); hkTeil.zeige(null); musterTeil.zeige(null); waveTeil.zeige(t); return; }
    waveTeil.zeige(null);
    if (hkAn) { d('audio').hidden = true; d('midi').hidden = true; d('hk').hidden = false; rolle.zeige(null); editor.zeige(null); notenTeil.zeige(null); inhaltTeil.zeige(null); hkTeil.zeige(t); musterTeil.zeige(null); return; }
    hkTeil.zeige(null);
    if (c.art === 'midi') { rolle.zeige(c.id); editor.zeige(null); notenTeil.zeige(null); inhaltTeil.zeige(null); musterTeil.zeige(t, erzwungen); return; }
    rolle.zeige(null); musterTeil.zeige(null);
    for (const f of felder) {
      if (!erzwungen && document.activeElement === f) continue;
      f.value = f.dataset.f === 'name' ? c.name : zahlText(f.dataset.f === 'versatz_beats' ? (c.warp?.versatz_beats ?? 0) : c[f.dataset.f]);
    }
    const wa = warpAnzeige(c, (st.analyse ?? []).find((x) => x.clip_id === c.id)?.status ?? null);
    d('warpknopf').classList.toggle('an', wa.an); d('warpknopf').setAttribute('aria-pressed', String(wa.an));
    const ms = d('warpmodus');
    ms.disabled = !wa.vorhanden;
    if (erzwungen || document.activeElement !== ms) ms.value = wa.vorhanden ? c.warp.modus : 'repitch';
    const zs = d('warpziel');
    zs.disabled = !wa.vorhanden;
    if (erzwungen || document.activeElement !== zs) zs.value = wa.ziel;
    const kannTon = wa.vorhanden && tonErlaubt(c.warp);                  // D6b: nicht in RE-PITCH und BEATS
    const ba = beatsFeldAnsicht(c);
    d('beatsteil').hidden = ba.teilVersteckt;
    for (const [name] of BEATS_FELDER) {
      const f = d(name);
      f.disabled = ba.gesperrt;
      if (erzwungen || document.activeElement !== f) f.value = ba.werte[name];
    }
    for (const [name, feld] of [['transpose', 'transpose_st'], ['detune', 'detune_ct']]) {
      const f = d(name);
      f.disabled = !kannTon;
      if (erzwungen || document.activeElement !== f) f.value = kannTon ? zahlText(c.warp[feld]) : '0';
    }
    d('warpinfo').textContent = !wa.vorhanden
      ? (wa.analysiert ? 'no warp yet · analysing…' : 'no tempo set: WARP asks the library')
      : [wa.herkunft, wa.bpm ? `${wa.bpm} BPM${wa.spanne ? ` (${wa.spanne})` : ''}` : '', wa.markerZahl > 2 ? `${wa.markerZahl} markers` : '',
        wa.downbeatFrage ? 'downbeat?' : '', wa.analysiert ? 'analysing…' : ''].filter(Boolean).join(' · ');
    d('warpinfo').title = wa.downbeatFrage ? EINS_HINWEIS : '';
    for (const k of ['tempo2', 'tempohalb', 'projekttempo']) d(k).disabled = !wa.vorhanden;
    d('editor').hidden = !wa.vorhanden; editor.zeige(c);
    try { inhaltTeil.zeige(c); } catch (e) { console.error('content lane strip threw', e); }   // content lane strip (C13)
    try { notenTeil.zeige(c); } catch (e) { console.error('note editor block threw', e); }   // never in the way of the fields below
    d('offsetl').hidden = wa.an; d('versatzl').hidden = !wa.an;                 // gewarpt zählt der Versatz in Beats, nicht offset_s
    if (!bedient) regler.value = String(c.gain_db);                 // H6: nur während der Bedienung nicht
    d('startpos').textContent = `bar ${positionText(c.start_beat)}`;
  }
  ctx.beimAuswahl.push(() => { if (st.auswahl.length) { st.rackSpur = null; st.geraetSpur = null; } zeige(); });
  ctx.beimProjekt.push(() => zeige());
  zeige();
}
