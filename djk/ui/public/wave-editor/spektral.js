// Wave Editor spectral: the waveform and the STFT spectrogram of one clip or file, one shared selection and zoom, and the panel for
// stretch, pitch shift, pre-verb and batch (routes /wave/*, docs/wave-editor-design.md section 6).
const SR = 48000;
const $ = (id) => document.getElementById(id);
const q = new URLSearchParams(location.search);
const quelle = q.get('clip_id') ? { clip_id: q.get('clip_id') } : q.get('pfad') ? { pfad: q.get('pfad') } : q.get('sha') ? { sha: q.get('sha') } : null;
const quellQuery = quelle ? new URLSearchParams(quelle).toString() : '';
const s = { frames: 0, peaks: null, ansicht: [0, 0], auswahl: null, spektrogramm: true, bild: null, bildBereich: null, zaehler: 0 };

const sag = (t, fehler = false) => { const m = $('meldung'); m.textContent = t; m.className = fehler ? 'fehler' : ''; };
async function holeJson(m, pfad, body) {
  const r = await fetch(pfad, m === 'GET' ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${j.fehler ?? r.status}: ${j.text ?? ''}`);
  return j;
}

// WAV (float32 or 16/24 bit PCM, any channel count) -> peak pairs per block of the mono mix
function waveSamples(buf) {
  const v = new DataView(buf);
  let pos = 12, fmt = null;
  while (pos + 8 <= buf.byteLength) {
    const id = String.fromCharCode(v.getUint8(pos), v.getUint8(pos + 1), v.getUint8(pos + 2), v.getUint8(pos + 3)), n = v.getUint32(pos + 4, true);
    if (id === 'fmt ') fmt = { tag: v.getUint16(pos + 8, true), ch: v.getUint16(pos + 10, true), bits: v.getUint16(pos + 22, true) };
    if (id === 'data' && fmt) {
      const bytes = fmt.bits / 8, frames = Math.floor(Math.min(n, buf.byteLength - pos - 8) / (bytes * fmt.ch)), out = new Float32Array(frames);
      for (let i = 0; i < frames; i++) {
        let m = 0;
        for (let c = 0; c < fmt.ch; c++) {
          const o = pos + 8 + (i * fmt.ch + c) * bytes;
          m += fmt.tag === 3 ? v.getFloat32(o, true) : fmt.bits === 16 ? v.getInt16(o, true) / 32768 : (v.getUint8(o) | v.getUint8(o + 1) << 8 | v.getInt8(o + 2) << 16) / 8388608;
        }
        out[i] = m / fmt.ch;
      }
      return out;
    }
    pos += 8 + n + (n & 1);
  }
  throw new Error('no audio in the WAV');
}

function breite(c) { const b = Math.max(1, Math.round(c.clientWidth * devicePixelRatio)); if (c.width !== b) c.width = b; return b; }
const xVonFrame = (f, b) => (f - s.ansicht[0]) / (s.ansicht[1] - s.ansicht[0]) * b;
const frameVonX = (x, b) => Math.round(s.ansicht[0] + x / b * (s.ansicht[1] - s.ansicht[0]));
const farbe = (v) => {                                        // 0..255 -> dark blue, magenta, orange, white
  const t = v / 255, r = Math.min(255, Math.max(0, 255 * (t * 2.2 - 0.3))), g = Math.min(255, Math.max(0, 255 * (t * 2.6 - 1.5))), b = Math.min(255, 70 + 255 * (t * 1.6 - 0.35));
  return [r, g, Math.max(0, Math.min(255, b)) * (t < 0.02 ? 0.3 : 1)];
};

function zeichneAuswahl(g, w, h) {
  if (!s.auswahl) return;
  const x0 = xVonFrame(s.auswahl[0], w), x1 = xVonFrame(s.auswahl[1], w);
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--auswahl');
  g.fillRect(x0, 0, Math.max(1, x1 - x0), h);
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--acc');
  g.fillRect(x0, 0, 1, h); g.fillRect(x1, 0, 1, h);
}

function zeichneWelle() {
  const c = $('welle'), w = breite(c), h = c.height = Math.round(c.clientHeight * devicePixelRatio) || 150, g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--acc');
  const [a, b] = s.ansicht, pro = (b - a) / w;
  for (let x = 0; x < w; x++) {
    const i0 = Math.floor(a + x * pro), i1 = Math.max(i0 + 1, Math.floor(a + (x + 1) * pro));
    let lo = 0, hi = 0;
    for (let i = Math.max(0, i0); i < Math.min(s.peaks.length, i1); i++) { const v = s.peaks[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
    g.fillRect(x, h / 2 - hi * h / 2, 1, Math.max(1, (hi - lo) * h / 2));
  }
  zeichneAuswahl(g, w, h);
}

async function ladeSpektrogramm() {
  const c = $('spektrogramm');
  if (!s.spektrogramm) { c.hidden = true; return; }
  c.hidden = false;
  const [von, bis] = s.ansicht, nr = ++s.zaehler, w = Math.min(4096, breite(c));
  try {
    const r = await fetch(`/wave/spektrum?${quellQuery}&von=${von}&bis=${bis}&breite=${w}&hoehe=256`);
    if (!r.ok) throw new Error(`spectrogram: ${r.status}`);
    const buf = await r.arrayBuffer(), v = new DataView(buf);
    if (nr !== s.zaehler) return;                                   // a newer request is on its way
    if (String.fromCharCode(v.getUint8(0), v.getUint8(1), v.getUint8(2), v.getUint8(3)) !== 'DJKS') throw new Error('not a DJKS file');
    const sp = v.getUint32(8, true), ze = v.getUint32(12, true), cells = new Uint8Array(buf, 40);
    const bild = new ImageData(sp, ze);
    for (let k = 0; k < sp; k++) for (let row = 0; row < ze; row++) {
      const [R, G, B] = farbe(cells[k * ze + row]), o = ((ze - 1 - row) * sp + k) * 4;     // row 0 is the lowest frequency: it goes to the bottom
      bild.data[o] = R; bild.data[o + 1] = G; bild.data[o + 2] = B; bild.data[o + 3] = 255;
    }
    s.bild = await createImageBitmap(bild); s.bildBereich = [von, bis];
    zeichneSpektrogramm();
  } catch (e) { sag(String(e.message ?? e), true); }
}
function zeichneSpektrogramm() {
  const c = $('spektrogramm'), w = breite(c), h = c.height = Math.round(c.clientHeight * devicePixelRatio) || 300, g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (s.bild && s.bildBereich) {                                    // the picture may still be of the previous view: place it by its own range
    const x0 = xVonFrame(s.bildBereich[0], w), x1 = xVonFrame(s.bildBereich[1], w);
    g.imageSmoothingEnabled = true; g.drawImage(s.bild, x0, 0, x1 - x0, h);
  }
  g.fillStyle = 'rgba(255,255,255,.55)'; g.font = `${11 * devicePixelRatio}px system-ui`;
  for (const f of [100, 1000, 10000]) { const y = h - Math.log(f / 20) / Math.log(1000) * h; g.fillRect(0, y, 6 * devicePixelRatio, 1); g.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, 9 * devicePixelRatio, y + 4 * devicePixelRatio); }
  zeichneAuswahl(g, w, h);
}
function achse() {
  const [a, b] = s.ansicht;
  $('achse').textContent = `${(a / SR).toFixed(3)} s to ${(b / SR).toFixed(3)} s of ${(s.frames / SR).toFixed(3)} s`;
  const kurz = s.auswahl && s.auswahl[1] - s.auswahl[0] < 960;
  const t = s.auswahl ? `${s.auswahl[0]}..${s.auswahl[1]} (${((s.auswahl[1] - s.auswahl[0]) / SR).toFixed(3)} s)${kurz ? ': too short for a range (under 20 ms), stretch and pitch edit the WHOLE clip' : ''}` : 'none (the op takes the whole clip)';
  $('auswahl').textContent = t;
}
let planer = 0;
function neuZeichnen(spektrumNeu) {
  achse(); zeichneWelle(); zeichneSpektrogramm();
  if (spektrumNeu) { clearTimeout(planer); planer = setTimeout(ladeSpektrogramm, 120); }
}

function zeiger(c) {
  let ziehen = null;
  const frame = (e) => { const r = c.getBoundingClientRect(); return Math.max(0, Math.min(s.frames, frameVonX(e.clientX - r.left, r.width))); };
  c.addEventListener('pointerdown', (e) => { c.setPointerCapture(e.pointerId); ziehen = frame(e); s.auswahl = null; neuZeichnen(false); });
  c.addEventListener('pointermove', (e) => {
    if (ziehen === null) return;
    const f = frame(e); s.auswahl = Math.abs(f - ziehen) < 2 ? null : [Math.min(f, ziehen), Math.max(f, ziehen)]; neuZeichnen(false);
  });
  c.addEventListener('pointerup', (e) => { if (ziehen !== null && !s.auswahl) s.auswahl = [frame(e), frame(e) + 1]; ziehen = null; neuZeichnen(false); });
  c.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = c.getBoundingClientRect(), mitte = frame(e), faktor = e.deltaY > 0 ? 1.25 : 0.8;
    const [a, b] = s.ansicht, len = Math.max(2048, Math.min(s.frames, (b - a) * faktor)), t = (mitte - a) / (b - a);
    const neuA = Math.max(0, Math.min(s.frames - len, mitte - t * len));
    s.ansicht = [Math.round(neuA), Math.round(neuA + len)]; void r; neuZeichnen(true);
  }, { passive: false });
}

async function laden() {
  if (!quelle) { sag('open this page with ?clip_id=… or ?pfad=… or ?sha=…', true); return; }
  $('quelle').textContent = Object.entries(quelle).map(([k, v]) => `${k}=${v}`).join(' ');
  const l = await holeJson('GET', `/wave/lies?${quellQuery}`);
  s.frames = l.frames; s.ansicht = [0, l.frames]; s.auswahl = null;
  // a preview holds at most 60 s: a longer clip is fetched in 60 s pieces so the waveform covers the whole length
  const stueck = 60 * SR, peaks = new Float32Array(l.frames);
  for (let von = 0; von < l.frames; von += stueck) {
    const wav = await (await fetch(`/wave/vorhoer?${quellQuery}&von=${von}&bis=${Math.min(l.frames, von + stueck)}`)).arrayBuffer();
    peaks.set(waveSamples(wav).subarray(0, l.frames - von), von);
  }
  s.peaks = peaks;
  s.bild = null; neuZeichnen(true);
}

async function rev() { const j = await holeJson('GET', '/proj/aktuell?nur=rev'); return j.rev ?? j.projekt?.rev; }
async function anwenden(op, label) {
  if (!quelle?.clip_id) { sag('ops need a clip (?clip_id=…)', true); return; }
  const knoepfe = document.querySelectorAll('button'); knoepfe.forEach((b) => { b.disabled = true; }); sag(`${label} …`);
  try {
    const a = await holeJson('POST', '/wave/anwenden', { rev: await rev(), clip_id: quelle.clip_id, ops: [op], label });
    sag(a.text ?? 'done');
    await laden();
  } catch (e) { sag(String(e.message ?? e), true); } finally { knoepfe.forEach((b) => { b.disabled = false; }); }
}
const bereichOp = () => (s.auswahl && s.auswahl[1] - s.auswahl[0] >= 960 ? { bereich: { von: s.auswahl[0], bis: s.auswahl[1] } } : {});

$('dehnen').onclick = () => anwenden({ op: 'dehnen', faktor: Number($('faktor').value), ...bereichOp() }, 'Time stretch');
$('tonhoehe').onclick = () => anwenden({ op: 'tonhoehe', halbtoene: Number($('halbtoene').value), ...($('formant').checked ? { formant: true } : {}), ...bereichOp() }, 'Pitch shift');
$('preverb').onclick = () => !s.auswahl ? sag('pre-verb: click or drag in the waveform first, the selection start is the onset', true) : anwenden({ op: 'preverb', einsatz: s.auswahl[0], vorlauf_ms: Number($('vorlauf').value),
  hall: { groesse_ms: Number($('groesse').value), decay_s: Number($('decay').value), mix: Number($('mix').value) } }, 'Pre-verb');
$('batch').onclick = async () => {
  const ops = [];
  if ($('b_norm').checked) ops.push({ op: 'normalisieren', art: 'spitze', ziel: -1 });
  if ($('b_fade').checked) ops.push({ op: 'fade', richtung: 'aus', kurve: 'equal_power', laenge_ms: 50 });
  if ($('b_dehn').checked) ops.push({ op: 'dehnen', faktor: Number($('faktor').value) });
  try {
    const b = await holeJson('POST', '/wave/batch', { quellen: { ordner: $('ordner').value }, ops, ziel_ordner: $('ziel').value });
    sag(''); $('batch_text').textContent = b.text;
    for (;;) {
      const st = await holeJson('GET', `/wave/batch/${encodeURIComponent(b.batch)}`);
      $('fortschritt').value = st.gesamt ? st.fertig / st.gesamt : 0;
      $('batch_text').textContent = `${st.status}: ${st.fertig}/${st.gesamt}${st.fehler?.length ? `, ${st.fehler.length} failed` : ''}`;
      if (st.status !== 'laeuft') break;
      await new Promise((r) => setTimeout(r, 400));
    }
  } catch (e) { sag(String(e.message ?? e), true); }
};
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  if (e.key === 's' || e.key === 'S') { s.spektrogramm = !s.spektrogramm; ladeSpektrogramm(); }
  if (e.key === 'Escape') { s.auswahl = null; neuZeichnen(false); }
});
addEventListener('resize', () => neuZeichnen(true));
zeiger($('welle')); zeiger($('spektrogramm'));
laden().catch((e) => sag(String(e.message ?? e), true));
