// PRODUCTION (Wave Editor mini, docs/wave-editor-design.md §8.1): the inline wave editor of an audio clip, the drawing and listening part (the arithmetic is wave_mini.js).
// The WAVE tab of the detail area shows the buffer of the selected audio clip as min/max columns (GET /wave/spitzen), with zoom and scroll. A drag selects a range;
// every action (fade, normalise, reverse, gain, cut) is ONE POST /wave/anwenden = one undo step of the project. TRIM and the slip only move the window of the clip
// (clip_aendern). AS CLIP is POST /wave/bereich_clip. TO KIT asks for the pad name only: POST /wave/bereich_kit, then the kit track points at the new kit.
// A write waits until the writer of the page is idle and reloads the project afterwards; actions run one after the other.
import { findeClip } from './draft.js';
import {
  SR, MIN_BREITE, ansichtPassend, begrenze, zoomAnsicht, scrolleAnsicht, zentriere, ansichtUm, xZuFrame, frameZuX, bereichAus, randBei, rastenFrame, fensterFrames,
  gitterFrames, fensterBefehl, versatzBefehl, neuerStart, kitZiel, bankText, AKTIONEN, TITEL, aktionDerTaste, opsFuer, opsOhne, opText, auswahlText, VORSCHAU_SEK,
} from './wave_mini.js';

export const WAVE_TEXT = { reiter: 'WAVE', leer: 'Select an audio clip to edit its waveform', warp: 'A warped clip cannot be edited here: switch WARP off first',
  lade: 'loading the waveform...', hilfe: 'Drag: select (Shift: extend, Ctrl: grid) · wheel: zoom · Shift+wheel: scroll · bottom bar: drag the clip window (slip) · I O N R T K C Z G Space' };
const BAR_PX = 12;                                   // the height of the clip window bar at the bottom of the waveform
const GELB = '#e0a83b', WELLE = '#6fb7ff', AUSWAHL = 'rgba(224, 168, 59, 0.28)';
const KIT_MAX_PAD = 60 * SR;                         // as KLANG_MAX_FRAMES: a pad is at most 60 s

/** The markup of the tab body: the buttons come from the action table. All names are `data-w`. */
export function waveGeruest() {
  const knoepfe = AKTIONEN.map((a) => `<button data-a="${a.id}" class="tb${a.id === 'vorhoeren' ? ' tb-play' : ''}" title="${a.titel} [${a.taste}]">${a.text}</button>`).join('');
  return `<div class="p-wave-leiste" data-w="leiste">${knoepfe}</div>
<div class="p-wave-kit" data-w="kitzeile" hidden><label>PAD NAME <input data-w="kitname" maxlength="40" autocomplete="off" spellcheck="false" aria-label="Pad name"></label><output data-w="kitvorschau"></output><button data-w="kitok" class="tb" title="Cut the selection into the kit (Enter)">TO KIT</button><button data-w="kitzu" class="tb" title="Cancel (Esc)">CANCEL</button></div>
<canvas class="p-wave-canvas" data-w="canvas" tabindex="0" aria-label="Waveform editor"></canvas>
<canvas class="p-wave-uebersicht" data-w="uebersicht" aria-label="Overview"></canvas>
<div class="p-wave-info"><span data-w="info"></span><span class="p-wave-ops" data-w="ops"></span><span class="p-roll-hilfe" data-w="hilfe">${WAVE_TEXT.hilfe}</span></div>`;
}

/** Binds the tab body `wurzel`. opt.audio(url) makes the audio element of a preview (a test hands its own), opt.jetzt() is the clock. Returns { zeige(t), oeffne() }. */
export function bindeWaveMini(ctx, wurzel, opt = {}) {
  const { st } = ctx;
  const w = (n) => wurzel.querySelector(`[data-w="${n}"]`);
  const canvas = w('canvas'), uebersicht = w('uebersicht'), g = canvas.getContext?.('2d'), gu = uebersicht.getContext?.('2d');
  const knoepfe = new Map([...(wurzel.querySelectorAll?.('[data-a]') ?? [])].map((k) => [k.dataset.a, k]));
  const audioMachen = opt.audio ?? ((url) => new Audio(url));

  let clipId = null, sha = null, frames = 0, ansicht = { von: 0, bis: 1 }, auswahl = null, zug = null, schmutzig = true;
  let nullSnap = false, rasterSnap = false, zuletztKit = null, kette = Promise.resolve(), spalten = null, spaltenFrage = null, ueberSp = null, ueberFrage = null;
  let lage = null, spiel = null, versatz = null;      // lage: GET /wave/lies; spiel: the running preview; versatz: the slip drag (frames) while the pointer is down

  const clipJetzt = (p = st.projekt) => { const f = clipId ? findeClip(p, clipId) : null; return f?.clip.art === 'audio' ? f : null; };
  const breite = () => Math.max(1, Math.round(canvas.getBoundingClientRect?.().width || canvas.width || 1));
  const hoehe = () => Math.max(1, Math.round(canvas.getBoundingClientRect?.().height || canvas.height || 1));
  const meldeFehler = (t) => ctx.melde(t, true);
  const info = (t) => { w('info').textContent = t; };

  // ---- state from the server ------------------------------------------------------------------------------------------------------------------------

  async function ladeLage() {
    const id = clipId, s = sha;
    const r = await ctx.holeGet(`/wave/lies?clip_id=${encodeURIComponent(id)}`);
    if (id !== clipId || s !== sha) return;
    if (r.status !== 200) { lage = null; frames = 0; meldeFehler(ctx.antwortText(r)); schmutzig = true; return; }
    const alt = frames;
    lage = r.j; frames = r.j.frames;
    const f = clipJetzt();
    if (alt !== frames) { auswahl = null; ansicht = ansichtPassend(f ? fensterFrames(f.clip, st.projekt) : null, frames); }
    else { ansicht = begrenze(ansicht, frames); if (auswahl) auswahl = bereichAus(auswahl.von, auswahl.bis, frames); }
    schmutzig = true; zeigeInfo();
  }

  /** The columns of the view (and of the overview), one request at a time; a changed view asks again when the answer comes. */
  async function ladeSpalten() {
    if (!clipId || !frames) return;
    const n = Math.min(4096, breite()), a = ansicht, id = clipId, s = sha;
    if (!spalten || spalten.id !== id || spalten.sha !== s || spalten.von !== Math.floor(a.von) || spalten.bis !== Math.ceil(a.bis) || spalten.n !== n) {
      if (!spaltenFrage) {
        const von = Math.floor(a.von), bis = Math.ceil(a.bis);
        spaltenFrage = ctx.holeGet(`/wave/spitzen?clip_id=${encodeURIComponent(id)}&von=${von}&bis=${bis}&n=${n}`).then((r) => {
          spaltenFrage = null;
          if (r.status === 200 && id === clipId && s === sha) { spalten = { id, sha: s, von, bis, n, min: r.j.min, max: r.j.max }; schmutzig = true; }
          if (id === clipId) schmutzig = true;
        });
      }
    }
    const nu = Math.min(1024, Math.round(uebersicht.getBoundingClientRect?.().width || uebersicht.width || 0));
    if (nu > 0 && (!ueberSp || ueberSp.id !== id || ueberSp.sha !== s || ueberSp.n !== nu) && !ueberFrage) {
      ueberFrage = ctx.holeGet(`/wave/spitzen?clip_id=${encodeURIComponent(id)}&von=0&bis=${frames}&n=${nu}`).then((r) => {
        ueberFrage = null;
        if (r.status === 200 && id === clipId && s === sha) { ueberSp = { id, sha: s, n: nu, min: r.j.min, max: r.j.max }; schmutzig = true; }
      });
    }
  }

  // ---- showing --------------------------------------------------------------------------------------------------------------------------------------

  function zeige(t) {
    if (!t || t.clip.art !== 'audio') { stoppeVorschau(); clipId = null; sha = null; return; }
    const c = t.clip, neuerClip = c.id !== clipId, neuerStoff = c.quelle?.sha256 !== sha;
    if (neuerClip) { auswahl = null; zug = null; spalten = null; ueberSp = null; frames = 0; lage = null; versatz = null; schliesseKit(); stoppeVorschau(); }
    clipId = c.id; sha = c.quelle?.sha256 ?? null;
    if (neuerClip || neuerStoff) { spalten = null; ueberSp = null; ladeLage().then(() => ladeSpalten()); }
    schmutzig = true; zeigeKnoepfe(c); zeigeOps(c); zeigeInfo();
  }

  function zeigeKnoepfe(c) {
    const warp = c.warp?.an === true;
    for (const [id, k] of knoepfe) {
      k.disabled = warp && id !== 'vorhoeren' && !['passend', 'alles', 'auswahlzoom', 'nullsnap', 'rastersnap'].includes(id);
      if (id === 'nullsnap') { k.classList.toggle('an', nullSnap); k.setAttribute('aria-pressed', String(nullSnap)); }
      if (id === 'rastersnap') { k.classList.toggle('an', rasterSnap); k.setAttribute('aria-pressed', String(rasterSnap)); }
      if (id === 'vorhoeren') k.classList.toggle('an', !!spiel);
    }
  }

  function zeigeInfo() {
    const f = clipJetzt();
    if (!f) { info(WAVE_TEXT.leer); return; }
    if (f.clip.warp?.an === true) { info(WAVE_TEXT.warp); return; }
    if (!lage) { info(WAVE_TEXT.lade); return; }
    const pegel = lage.spitze_db !== undefined ? ` · peak ${lage.spitze_db} dBFS${lage.lufs != null ? ` · ${lage.lufs} LUFS` : ''}` : '';
    info(auswahlText(auswahl, frames) + pegel);
  }

  /** The op chips: each op of the clip's edit list; a click takes it out (replace mode, one undo step). */
  function zeigeOps(c) {
    const ops = c.bearbeitung?.ops ?? [], feld = w('ops');
    const chips = ops.map((op, i) => {
      const b = document.createElement('button');
      b.className = 'chip chip-klein p-wave-chip'; b.textContent = opText(op); b.title = 'Take this step out of the edit list'; b.dataset.i = String(i);
      b.addEventListener('click', () => nimmOpRaus(i));
      return b;
    });
    feld.replaceChildren(...chips);
  }

  // ---- writing --------------------------------------------------------------------------------------------------------------------------------------

  /** Runs `f` after the previous action; errors are shown, never thrown. */
  const seriell = (f) => { const p = kette.then(f).catch((e) => { meldeFehler(String(e?.message ?? e)); }); kette = p; return p; };

  /** One write route of the wave area; null when refused (the reason is on the status line). `rev: false` for a route that takes none. */
  async function schreibe(weg, koerper, { rev = true } = {}) {
    await ctx.schreiber.leerWarten();
    const p = st.projekt;
    if (!p) return null;
    const r = await ctx.holeJson(weg, rev ? { rev: p.rev, ...koerper } : koerper);
    if (r.status !== 200) {
      meldeFehler(ctx.antwortText(r));
      if (r.status === 409) await ctx.ladeAktuell();
      return { fehler: r.j?.fehler ?? 'fehler', r };
    }
    await ctx.ladeAktuell();
    if (r.j?.rev != null && (st.projekt?.rev ?? 0) < r.j.rev) await ctx.ladeAktuell();
    return r.j ?? {};
  }

  const clipAnwenden = (ops, label, modus) => seriell(async () => {
    const f = clipJetzt();
    if (!f) return;
    const j = await schreibe('/wave/anwenden', { clip_id: f.clip.id, ops, label, ...(modus ? { modus } : {}) });
    if (j && !j.fehler) { ctx.melde(j.text ?? label, false); schmutzig = true; }
  });

  const nimmOpRaus = (i) => { const f = clipJetzt(); if (f?.clip.bearbeitung) clipAnwenden(opsOhne(f.clip.bearbeitung.ops, i), 'Wave take out step', 'ersetzen'); };

  const clipBefehl = (label, befehl) => seriell(async () => { if (befehl) await ctx.aendere(label, [befehl]); });

  // ---- the actions ----------------------------------------------------------------------------------------------------------------------------------

  function aktion(id, e = {}) {
    const f = clipJetzt();
    if (!f) return;
    const warp = f.clip.warp?.an === true;
    if (warp && !['vorhoeren', 'passend', 'alles', 'auswahlzoom', 'nullsnap', 'rastersnap'].includes(id)) { meldeFehler(WAVE_TEXT.warp); return; }
    switch (id) {
      case 'vorhoeren': return vorschau();
      case 'undo': return void ctx.schreiber.undo();
      case 'redo': return void ctx.schreiber.redo();
      case 'nullsnap': nullSnap = !nullSnap; zeigeKnoepfe(f.clip); if (nullSnap && auswahl) snappeAuswahl(); return;
      case 'rastersnap': rasterSnap = !rasterSnap; zeigeKnoepfe(f.clip); return;
      case 'passend': ansicht = ansichtPassend(fensterFrames(f.clip, st.projekt), frames); schmutzig = true; return;
      case 'alles': ansicht = { von: 0, bis: frames }; schmutzig = true; return;
      case 'auswahlzoom': if (auswahl) { ansicht = ansichtUm(auswahl, frames); schmutzig = true; } return;
      case 'trim': {
        if (!auswahl) { meldeFehler('Select a range first: drag over the waveform'); return; }
        const sel = auswahl;
        clipBefehl('Wave trim', fensterBefehl(f.clip, st.projekt, sel)); auswahl = null; return;
      }
      case 'als_clip': return alsClip();
      case 'ins_kit': return oeffneKit();
      default: {
        const r = opsFuer(id, auswahl, e);
        if (!r) return;
        if (r.fehler) { meldeFehler(r.fehler); return; }
        clipAnwenden(r.ops, r.label);
        if (id === 'loeschen') auswahl = null;
      }
    }
  }

  function alsClip() {
    const f = clipJetzt();
    if (!f) return;
    if (!auswahl) { meldeFehler('Select a range first: drag over the waveform'); return; }
    const sel = { ...auswahl };
    seriell(async () => {
      const j = await schreibe('/wave/bereich_clip', { clip_id: f.clip.id, bereich: sel, spur_id: f.spur.id, start_beat: neuerStart(st.projekt, f.spur), name: `${f.clip.name} cut` });
      if (j && !j.fehler) ctx.melde(j.text ?? 'New clip made', false);
    });
  }

  // TO KIT: the name row opens with the clip name as the pad name; Enter sends. The kit is the one of the last kit track (a copy gets the pad, the track
  // points at the copy), else a new kit with a new kit track.
  function oeffneKit() {
    const f = clipJetzt();
    if (!f) return;
    if (!auswahl) { meldeFehler('Select a range first: drag over the waveform'); return; }
    if (auswahl.bis - auswahl.von > KIT_MAX_PAD) { meldeFehler('A kit pad is at most 60 s: select a shorter range'); return; }
    w('kitzeile').hidden = false;
    const n = w('kitname');
    n.value = f.clip.name ?? '';
    aktualisiereKitVorschau();
    n.focus?.(); n.select?.();
  }
  function schliesseKit() { w('kitzeile').hidden = true; }
  const aktualisiereKitVorschau = () => { w('kitvorschau').textContent = `pad ${bankText(w('kitname').value)}`; };

  function bestaetigeKit() {
    const f = clipJetzt();
    if (!f || !auswahl) { schliesseKit(); return; }
    const sel = { ...auswahl }, pad = bankText(w('kitname').value);
    schliesseKit();
    seriell(async () => {
      const ziel = kitZiel(st.projekt, zuletztKit);
      const scheiben = [{ von: sel.von, bis: sel.bis, name: pad }];
      let j = null, name = null;
      if (ziel) j = await schreibe('/wave/bereich_kit', { quelle: { clip_id: f.clip.id }, scheiben, kit: ziel.kit }, { rev: false });
      else {
        const basis = `wave_${bankText(f.clip.name)}`;
        for (let i = 1; i <= 9; i++) {                                // a name that exists asks for the next one
          name = i === 1 ? basis : `${basis}_${i}`.slice(0, 32);
          j = await schreibe('/wave/bereich_kit', { quelle: { clip_id: f.clip.id }, scheiben, neu: name }, { rev: false });
          if (j?.fehler !== 'kit_vorhanden') break;
        }
      }
      if (!j || j.fehler) return;
      const geraet = { ...(ziel?.geraet ?? { art: 'intern', name: 'kit' }), kit: j.kit };
      const befehl = ziel ? { befehl: 'spur_aendern', spur_id: ziel.spur_id, geraet } : { befehl: 'spur_neu', art: 'instrument', name: 'Kit', geraet };
      await ctx.aendere(ziel ? 'Wave pad into kit' : 'Wave pad into new kit', [befehl]);
      zuletztKit = ziel?.spur_id ?? st.projekt?.spuren.find((s) => s.geraet?.name === 'kit' && s.geraet?.kit === j.kit)?.id ?? null;
      ctx.melde(`${pad} is a pad of kit ${j.kit}`, false);
      canvas.focus?.();
    });
  }

  // ---- listening ------------------------------------------------------------------------------------------------------------------------------------

  const vorschauBereich = () => {
    const f = clipJetzt();
    const b = auswahl ?? (f ? fensterFrames(f.clip, st.projekt) : null) ?? { von: 0, bis: frames };
    return { von: Math.max(0, b.von), bis: Math.min(frames, b.bis, b.von + 60 * SR) };
  };
  function spieleBereich(b) {
    stoppeVorschau();
    if (!(b.bis > b.von) || !clipId) return;
    const a = audioMachen(`/wave/vorhoer?clip_id=${encodeURIComponent(clipId)}&von=${Math.round(b.von)}&bis=${Math.round(b.bis)}`);
    spiel = { a, von: b.von, bis: b.bis, t0: (opt.jetzt ?? (() => performance.now()))() };
    a.addEventListener?.('ended', () => { if (spiel?.a === a) { spiel = null; schmutzig = true; const f = clipJetzt(); if (f) zeigeKnoepfe(f.clip); } });
    Promise.resolve(a.play?.()).catch((e) => { if (spiel?.a === a) { spiel = null; meldeFehler(`The preview did not start: ${e?.message ?? e}`); } });
    const f = clipJetzt(); if (f) zeigeKnoepfe(f.clip);
  }
  function vorschau() { if (spiel) { stoppeVorschau(); schmutzig = true; return; } spieleBereich(vorschauBereich()); }
  function stoppeVorschau() {
    if (!spiel) return;
    const a = spiel.a; spiel = null;
    try { a.pause?.(); } catch { /* the element is gone */ }
    const f = clipJetzt(); if (f) zeigeKnoepfe(f.clip);
  }
  const kopfFrame = () => {
    if (!spiel) return null;
    const t = typeof spiel.a.currentTime === 'number' && spiel.a.currentTime > 0 ? spiel.a.currentTime : ((opt.jetzt ?? (() => performance.now()))() - spiel.t0) / 1000;
    return spiel.von + t * SR;
  };

  // ---- snapping -------------------------------------------------------------------------------------------------------------------------------------

  /** Both edges of the selection onto the nearest zero crossing of the buffer (one request). */
  async function snappeAuswahl() {
    const sel = auswahl, id = clipId;
    if (!sel) return;
    const r = await ctx.holeGet(`/wave/nulldurchgang?clip_id=${encodeURIComponent(id)}&frames=${sel.von},${sel.bis}`);
    if (r.status !== 200 || id !== clipId || auswahl !== sel) return;
    const [v, b] = r.j.frames, neu = bereichAus(v, b, frames);
    if (neu) { auswahl = neu; schmutzig = true; zeigeInfo(); }
  }

  // ---- the pointer ----------------------------------------------------------------------------------------------------------------------------------

  const gitter = () => { const f = clipJetzt(); return f ? gitterFrames(f.clip, st.projekt, st.raster > 0 ? st.raster : 0.25) : 0; };
  const ursprung = () => { const f = clipJetzt(); return f ? (fensterFrames(f.clip, st.projekt)?.von ?? 0) : 0; };
  const frameAn = (x, e) => {
    let fr = xZuFrame(ansicht, x, breite());
    if ((rasterSnap || e?.ctrlKey) && gitter() > 0) fr = rastenFrame(fr, gitter(), ursprung());
    return Math.max(0, Math.min(frames, fr));
  };
  const imBalken = (y) => y >= hoehe() - BAR_PX;

  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    const f = clipJetzt();
    if (!f || !frames || f.clip.warp?.an === true) return;
    canvas.focus?.();
    const x = e.offsetX, b = breite();
    canvas.setPointerCapture?.(e.pointerId);
    if (imBalken(e.offsetY ?? 0)) {
      const fw = fensterFrames(f.clip, st.projekt);
      zug = { art: 'versatz', x0: x, fw };
      versatz = 0; return;
    }
    const rand = randBei(auswahl, ansicht, x, b);
    if (rand) zug = { art: 'rand', fest: rand === 'von' ? auswahl.bis : auswahl.von, bewegt: true, x0: x };
    else if (e.shiftKey && auswahl) zug = { art: 'rand', fest: Math.abs(frameAn(x, e) - auswahl.von) > Math.abs(frameAn(x, e) - auswahl.bis) ? auswahl.von : auswahl.bis, bewegt: false, x0: x };
    else zug = { art: 'neu', fest: frameAn(x, e), bewegt: false, x0: x };
  });
  canvas.addEventListener('pointermove', (e) => {
    const x = e.offsetX;
    if (!zug) { canvas.style && (canvas.style.cursor = randBei(auswahl, ansicht, x, breite()) ? 'ew-resize' : imBalken(e.offsetY ?? 0) ? 'grab' : 'crosshair'); return; }
    if (zug.art === 'versatz') { versatz = Math.round(((x - zug.x0) / breite()) * (ansicht.bis - ansicht.von)); schmutzig = true; return; }
    if (Math.abs(x - zug.x0) >= 3) zug.bewegt = true;
    if (!zug.bewegt) return;
    auswahl = bereichAus(zug.fest, frameAn(x, e), frames); schmutzig = true; zeigeInfo();
  });
  const loslassen = (e) => {
    const z = zug; zug = null;
    if (!z) return;
    canvas.releasePointerCapture?.(e.pointerId);
    if (z.art === 'versatz') {
      const d = versatz ?? 0; versatz = null; schmutzig = true;
      const f = clipJetzt();
      if (!f || Math.abs(d) < 1) return;
      const befehl = versatzBefehl(f.clip, st.projekt, d, frames);
      if (!befehl) return;
      clipBefehl('Wave clip start', befehl).then(() => { spieleBereich({ von: befehl.offset_s * SR, bis: befehl.offset_s * SR + VORSCHAU_SEK * SR }); });
      return;
    }
    if (!z.bewegt) { if (z.art === 'neu') { auswahl = null; schmutzig = true; zeigeInfo(); } return; }
    if (nullSnap && auswahl) snappeAuswahl();
  };
  canvas.addEventListener('pointerup', loslassen);
  canvas.addEventListener('pointercancel', () => { zug = null; versatz = null; schmutzig = true; });

  canvas.addEventListener('wheel', (e) => {
    if (!frames) return;
    e.preventDefault?.();
    if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const d = (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / breite() * (ansicht.bis - ansicht.von);
      ansicht = scrolleAnsicht(ansicht, d, frames);
    } else ansicht = zoomAnsicht(ansicht, e.deltaY > 0 ? 1.25 : 0.8, xZuFrame(ansicht, e.offsetX, breite()), frames);
    schmutzig = true;
  }, { passive: false });

  // the overview: a click or a drag centres the view there
  let ueberZug = false;
  const ueberMitte = (e) => { if (frames) { const b = Math.max(1, Math.round(uebersicht.getBoundingClientRect?.().width || uebersicht.width || 1)); ansicht = zentriere(ansicht, (e.offsetX / b) * frames, frames); schmutzig = true; } };
  uebersicht.addEventListener('pointerdown', (e) => { ueberZug = true; uebersicht.setPointerCapture?.(e.pointerId); ueberMitte(e); });
  uebersicht.addEventListener('pointermove', (e) => { if (ueberZug) ueberMitte(e); });
  uebersicht.addEventListener('pointerup', () => { ueberZug = false; });
  uebersicht.addEventListener('pointercancel', () => { ueberZug = false; });

  // ---- keys and buttons -----------------------------------------------------------------------------------------------------------------------------

  wurzel.addEventListener('keydown', (e) => {
    const ziel = e.target?.dataset?.w;
    if (ziel === 'kitname') {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault?.(); bestaetigeKit(); } else if (e.key === 'Escape') { e.preventDefault?.(); schliesseKit(); canvas.focus?.(); }
      return;
    }
    if (!clipJetzt()) return;
    if (e.key === 'a' && (e.ctrlKey || e.metaKey) && frames) { e.preventDefault?.(); e.stopPropagation(); auswahl = { von: 0, bis: frames }; schmutzig = true; zeigeInfo(); return; }
    if (e.key === 'Escape') { e.preventDefault?.(); e.stopPropagation(); if (spiel) stoppeVorschau(); else if (auswahl) { auswahl = null; schmutzig = true; zeigeInfo(); } else ctx.$('ueber')?.focus?.(); return; }
    const id = aktionDerTaste(e);
    if (!id) return;
    e.preventDefault?.(); e.stopPropagation();
    aktion(id, e);
  });
  w('kitname').addEventListener('input', aktualisiereKitVorschau);
  w('kitok').addEventListener('click', bestaetigeKit);
  w('kitzu').addEventListener('click', () => { schliesseKit(); canvas.focus?.(); });
  for (const [id, k] of knoepfe) k.addEventListener('click', (e) => { aktion(id, e); if (id !== 'ins_kit') canvas.focus?.(); });

  // ---- drawing --------------------------------------------------------------------------------------------------------------------------------------

  function zeichneSpuren(gc, sp, von, bis, b, h, farbe) {
    // `sp` holds columns for [von, bis); the target is b pixels wide
    gc.fillStyle = farbe;
    const n = sp.min.length, mitte = h / 2;
    for (let i = 0; i < n; i++) {
      const x0 = Math.floor((i / n) * b), x1 = Math.max(x0 + 1, Math.floor(((i + 1) / n) * b));
      const y0 = mitte - Math.min(1, sp.max[i]) * mitte, y1 = mitte - Math.max(-1, sp.min[i]) * mitte;
      gc.fillRect(x0, y0, x1 - x0, Math.max(1, y1 - y0));
    }
  }

  function zeichne() {
    if (!g) return;
    const b = breite(), h = hoehe();
    if (canvas.width !== b || canvas.height !== h) { canvas.width = b; canvas.height = h; }
    g.fillStyle = '#0b0d11'; g.fillRect(0, 0, b, h);
    const f = clipJetzt();
    if (!f || !frames) return;
    const hw = h - BAR_PX;
    // the clip window, as a shaded band; the part outside is dimmer
    const fw = fensterFrames(f.clip, st.projekt);
    if (fw) {
      const v = fw.von + (versatz ?? 0), x0 = frameZuX(ansicht, v, b), x1 = frameZuX(ansicht, v + (fw.bis - fw.von), b);
      g.fillStyle = 'rgba(111, 183, 255, 0.07)'; g.fillRect(Math.max(0, x0), 0, Math.max(0, Math.min(b, x1) - Math.max(0, x0)), hw);
      g.fillStyle = zug?.art === 'versatz' ? GELB : 'rgba(111, 183, 255, 0.55)';
      g.fillRect(Math.max(0, x0), hw + 2, Math.max(2, Math.min(b, x1) - Math.max(0, x0)), BAR_PX - 4);
    }
    g.fillStyle = 'rgba(255,255,255,0.08)'; g.fillRect(0, hw / 2, b, 1);
    if (spalten && spalten.id === clipId && spalten.sha === sha) {
      // the columns may belong to an older view: map them to where they lie now
      const x0 = frameZuX(ansicht, spalten.von, b), x1 = frameZuX(ansicht, spalten.bis, b);
      g.save(); g.translate(x0, 0); zeichneSpuren(g, spalten, spalten.von, spalten.bis, Math.max(1, x1 - x0), hw, WELLE); g.restore();
    }
    if (auswahl) {
      const x0 = frameZuX(ansicht, auswahl.von, b), x1 = frameZuX(ansicht, auswahl.bis, b);
      g.fillStyle = AUSWAHL; g.fillRect(x0, 0, Math.max(1, x1 - x0), hw);
      g.fillStyle = GELB; g.fillRect(Math.round(x0), 0, 1, hw); g.fillRect(Math.round(x1) - 1, 0, 1, hw);
    }
    const kf = kopfFrame();
    if (kf !== null) { g.fillStyle = '#fff'; g.fillRect(Math.round(frameZuX(ansicht, kf, b)), 0, 1, hw); }
    // grid ticks (only while a grid snap is on)
    if (rasterSnap && gitter() > 0) {
      const s = gitter(), px = (s / (ansicht.bis - ansicht.von)) * b;
      if (px >= 6) { g.fillStyle = 'rgba(255,255,255,0.12)'; for (let fr = Math.ceil((ansicht.von - ursprung()) / s) * s + ursprung(); fr < ansicht.bis; fr += s) g.fillRect(Math.round(frameZuX(ansicht, fr, b)), 0, 1, hw); }
    }
    zeichneUebersicht(f);
  }

  function zeichneUebersicht(f) {
    if (!gu) return;
    const b = Math.max(1, Math.round(uebersicht.getBoundingClientRect?.().width || uebersicht.width || 1)), h = Math.max(1, Math.round(uebersicht.getBoundingClientRect?.().height || uebersicht.height || 1));
    if (uebersicht.width !== b || uebersicht.height !== h) { uebersicht.width = b; uebersicht.height = h; }
    gu.fillStyle = '#0b0d11'; gu.fillRect(0, 0, b, h);
    if (ueberSp && ueberSp.id === clipId && ueberSp.sha === sha) zeichneSpuren(gu, ueberSp, 0, frames, b, h, 'rgba(111, 183, 255, 0.6)');
    const x0 = (ansicht.von / frames) * b, x1 = (ansicht.bis / frames) * b;
    gu.fillStyle = 'rgba(224, 168, 59, 0.22)'; gu.fillRect(x0, 0, Math.max(2, x1 - x0), h);
    gu.fillStyle = GELB; gu.fillRect(Math.round(x0), 0, 1, h); gu.fillRect(Math.round(Math.max(x0 + 1, x1 - 1)), 0, 1, h);
    const fw = fensterFrames(f.clip, st.projekt);
    if (fw) { gu.fillStyle = 'rgba(255,255,255,0.5)'; gu.fillRect((fw.von / frames) * b, h - 2, Math.max(1, ((fw.bis - fw.von) / frames) * b), 2); }
  }

  ctx.beimBild.push(() => {
    if (wurzel.hidden || !clipId) return;
    if (spiel) schmutzig = true;
    if (Math.round(canvas.getBoundingClientRect?.().width || 0) !== canvas.width) schmutzig = true;
    if (!schmutzig) return;
    schmutzig = false;
    ladeSpalten();
    zeichne();
  });

  // for the browser test and the page tests
  st.waveMini = {
    ansicht: () => ({ ...ansicht }), auswahl: () => (auswahl ? { ...auswahl } : null), frames: () => frames, clipId: () => clipId,
    setzeAuswahl(a) { auswahl = a ? bereichAus(a.von, a.bis, frames) : null; schmutzig = true; zeigeInfo(); },
    setzeAnsicht(a) { ansicht = begrenze(a, frames); schmutzig = true; },
    xVonFrame: (fr) => frameZuX(ansicht, fr, breite()),
    fertig: () => kette,
  };
  void TITEL; void MIN_BREITE;

  return {
    zeige,
    /** The W key and the double click: focus the waveform. */
    oeffne() { canvas.focus?.(); },
  };
}
