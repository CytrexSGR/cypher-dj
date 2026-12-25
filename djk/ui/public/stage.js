// STAGE: moving pictures for a third screen or a projector. Read only: the one event stream (stream_source.js), GET /maschine/stand and /maschine/text,
// nothing is written. Keys 1 to 6 choose a scene and hold it, 0 lets the scenes change by themselves (every 16 bars, fog while the box holds its kick
// back), F is full screen. Silence on the master: black and still.
import { oeffneStrom } from './stream_source.js';
import { leererZustand, uebernimm, maschinenAusStand } from './sende/state.js';
import { leseMusterText } from './sende/szenen/machine_grid.js';
import { pultPlaceIds } from './pult.js';

const cv = document.getElementById('stage'), g = cv.getContext('2d');
const B = 960, H = 540, TAU = Math.PI * 2;   // drawn at half of 1080p and scaled up by the browser: a quarter of the pixels to fill
cv.width = B; cv.height = H;
const BILD_MS = 1000 / 60;
const KICK = [35, 36], SNARE = [38, 39];     // the drum notes of a kit

const z = leererZustand(), builds = new Map();
let master = { db: -200, t: 0 }, uhrZeit = 0, fest = null, kick = 0, snare = 0, knall = 0, laut = 0, zug = 0, dunkel = false;
let letzterBeat = null, kickBeat = -Infinity, boxKick = false, name = 'CYPHER';
const zaehler = { kicks: 0, snares: 0 };

const merkeBuild = (slot, run) => builds.set(slot, { von: Number(run.start_beat), bis: Number(run.drop_beat) });
oeffneStrom((text) => {
  const { a, f } = JSON.parse(text);
  if (!f) return;
  uebernimm(z, a, f);
  if (a === '/uhr') uhrZeit = performance.now();
  if (a === '/pegel' && f.kanal === 'master') master = { db: Number(f.spitze_db), t: performance.now() };   // only what the room hears: no cue, no inputs
  if (a === 'stand') { builds.clear(); for (const [slot, run] of Object.entries(f.build_runs ?? {})) merkeBuild(slot, run); }
  if (a === 'build_run') {
    if (Number.isFinite(f.dropped_at)) knall = 1;
    if (f.run) merkeBuild(f.slot, f.run); else builds.delete(f.slot);
  }
  if (a === 'maschine' && !f.werte) holeMaschinen();
}, () => {});

// What a track is to the pictures: the drum notes (or all notes, null) that are its kick and its snare. `label` is the word of the step windows.
function rollen(label, face) {
  const l = String(label ?? ''), kit = face?.kind === 'drum';
  if (l === 'drums') return { kick: KICK, snare: SNARE };
  if (l === 'break') return { kick: null };   // which slice is the kick is not known: every trig of a break hits
  if (/^(kick|bd)/.test(l)) return { kick: kit ? KICK : null };
  if (/^(snare|clap|sd|cp)/.test(l)) return { snare: kit ? SNARE : null };
  return {};
}

let holt = false, nochmal = false;
async function holeMaschinen() {
  if (holt) { nochmal = true; return; }   // a change during a read: read once more, the answer on its way may be the old one
  holt = true;
  try {
    const r = await fetch('/maschine/stand', { cache: 'no-store' });
    if (r.ok) {
      const roh = await r.json(), neu = maschinenAusStand(roh);
      for (const [platz, m] of Object.entries(neu)) {
        const texte = new Map();   // one pattern row per number: the tracks of a box may run different rows
        for (const s of m.spuren) {
          const e = roh[platz].spuren?.[s.nr - 1];
          Object.assign(s, { rolle: rollen(e?.label, e?.face), stumm: !!roh[platz].kanal?.[s.nr]?.mute });
          const nr = s.laeuft?.muster;
          if (!Number.isInteger(nr)) continue;
          if (!texte.has(nr)) {
            const t = await fetch(`/maschine/text?platz=${platz}&muster=${nr}`, { cache: 'no-store' });
            texte.set(nr, t.ok ? leseMusterText((await t.json()).text) : null);
          }
          s.muster = texte.get(nr)?.spuren[s.nr] ?? null;
        }
      }
      z.maschinen = neu;
    }
  } catch { /* the old stand stays */ }
  holt = false;
  if (nochmal) { nochmal = false; holeMaschinen(); }
}
holeMaschinen(); setInterval(holeMaschinen, 2000);

const spielt = (s) => Number.isInteger(s.laeuft?.muster);
const boxen = () => Object.entries(z.maschinen).filter(([, m]) => m.spuren.some(spielt));
const spuren = () => boxen().flatMap(([, m]) => m.spuren).filter((s) => spielt(s) && s.muster);

// does a note of the track start in (a, b] of the beat clock? Counted from the launch beat, at the speed of the cell. `toene`: only these notes.
function faellt(s, a, b, toene) {
  const m = s.muster, L = m.laenge_beats, f = m.tempo_faktor || 1, ab = s.laeuft.ab_beat ?? 0;
  if (s.stumm || !(L > 0) || b < ab) return false;
  const von = Math.max(a - ab, -1e-6) * f, bis = (b - ab) * f;
  return m.noten.some((n) => n.beat < L && (!toene || toene.includes(n.ton)) && Math.floor((bis - n.beat) / L) > Math.floor((von - n.beat) / L));
}

// kick or snare between a and b: from the running boxes that have such a track (stopped or muted it stays dark); without one the beat clock stands in
function schlaegt(art, a, b) {
  const wissen = boxen().filter(([, m]) => m.spuren.some((s) => s.rolle?.[art] !== undefined));
  if (art === 'kick') boxKick = wissen.length > 0;
  if (wissen.length) return wissen.some(([, m]) => m.spuren.some((s) => s.rolle?.[art] !== undefined && spielt(s) && s.muster && faellt(s, a, b, s.rolle[art])));
  const schlag = Math.floor(b);
  return schlag > Math.floor(a) && (art === 'kick' || (((schlag % 2) + 2) % 2) === 1);
}

function takte(jetzt, dt) {
  const u = z.uhr, beat = u.beat + Math.min(0.5, (jetzt - uhrZeit) / 60000 * u.bpm);
  const db = jetzt - master.t < 400 ? master.db : -200;
  laut = Math.max(Math.max(0, Math.min(1, (db + 48) / 45)), laut * 0.93 ** dt);
  kick *= 0.86 ** dt; snare *= 0.82 ** dt; knall *= 0.8 ** dt;
  if (letzterBeat === null || Math.abs(beat - letzterBeat) > 4) { letzterBeat = beat - 0.01; kickBeat = Math.min(kickBeat, beat); }   // start or jump of the clock
  if (beat > letzterBeat) {   // a clock that steps a hair back fires nothing twice
    if (laut > 0.05) {
      if (schlaegt('kick', letzterBeat, beat)) { kick = 1; kickBeat = beat; zaehler.kicks++; }
      if (schlaegt('snare', letzterBeat, beat)) { snare = 1; zaehler.snares++; }
    }
    letzterBeat = beat;
  }
  zug = 0;
  for (const x of builds.values()) if (x.bis > beat && x.bis > x.von) zug = Math.max(zug, Math.min(1, Math.max(0, (beat - x.von) / (x.bis - x.von))));
  const box = boxen()[0];
  name = box ? `MACHINE ${pultPlaceIds[box[0] - 1] ?? box[0]}` : 'CYPHER';
  return beat;
}

const grau = (h, a = 1) => `rgba(${h},${h},${Math.min(255, h + 12)},${a})`;
function linie(x1, y1, x2, y2) { g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); }

// block letters of 5 x 7 cells, one number per row: no font of the computer is needed
const ZEICHEN = {
  A: [14, 17, 17, 31, 17, 17, 17], B: [30, 17, 17, 30, 17, 17, 30], C: [14, 17, 16, 16, 16, 17, 14], D: [30, 17, 17, 17, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31], F: [31, 16, 16, 30, 16, 16, 16], G: [14, 17, 16, 23, 17, 17, 14], H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14], J: [7, 2, 2, 2, 2, 18, 12], K: [17, 18, 20, 24, 20, 18, 17], L: [16, 16, 16, 16, 16, 16, 31],
  M: [17, 27, 21, 21, 17, 17, 17], N: [17, 25, 25, 21, 19, 19, 17], P: [30, 17, 17, 30, 16, 16, 16], R: [30, 17, 17, 30, 20, 18, 17],
  Y: [17, 17, 10, 4, 4, 4, 4],
};

const SZENEN = [
  // 1 TUBES: a hall of light tubes; the kick fires the near ones, the snare the far ones
  () => {
    for (let i = 8; i >= 1; i--) {
      const s = 1 / (0.35 + i * 0.32), licht = 0.09 + (i < 4 ? kick : snare) * (0.9 - i * 0.07) * laut;
      g.strokeStyle = grau(235, licht); g.lineWidth = 9 * s;
      for (const v of [-1, 1]) {
        linie(B / 2 + v * 400 * s, H / 2 - 170 * s, B / 2 + v * 400 * s, H / 2 + 170 * s);
        linie(B / 2 + v * 80 * s, H / 2 - 220 * s, B / 2 + v * 320 * s, H / 2 - 220 * s);
      }
    }
  },
  // 2 PRESS: rotating lines; the build-up pulls them tight
  (beat) => {
    g.strokeStyle = grau(210, 0.2 + 0.6 * laut); g.lineWidth = 1.5 + 2.5 * kick;
    const n = 36 + Math.round(48 * zug);
    for (let i = 0; i < n; i++) {
      const w = i / n * Math.PI + beat * (0.05 + 0.4 * zug), r = 330 - 40 * kick, q = (1 - zug) * 120 * Math.sin(i * 0.7 + beat * Math.PI / 4) + 8;
      linie(B / 2 + Math.cos(w) * r, H / 2 + Math.sin(w) * r, B / 2 - Math.cos(w) * r + Math.sin(w) * q, H / 2 - Math.sin(w) * r - Math.cos(w) * q);
    }
  },
  // 3 TAPE: the sixteenth steps of the running box run past a fixed head
  (beat) => {
    const liste = spuren().slice(0, 10), schritt = beat * 4, w = 54, hoch = Math.min(110, 420 / Math.max(1, liste.length));
    liste.forEach((s, r) => {
      for (let k = -9; k <= 10; k++) {
        const n = Math.floor(schritt) + k, x = B / 2 + (n - schritt) * w, an = faellt(s, n / 4 - 1e-4, n / 4 + 0.25 - 1e-4);
        g.fillStyle = an ? grau(230, k === 0 ? 1 : 0.55) : grau(90, 0.5);
        g.fillRect(x + 3, H / 2 - liste.length * hoch / 2 + r * hoch + 3, w - 6, an ? hoch - 6 : 3);
      }
    });
    g.fillStyle = grau(255, 0.2 + 0.6 * kick); g.fillRect(B / 2 - 1, 40, 2, H - 80);
  },
  // 4 TUNNEL: rings come at the viewer, one per beat, the kick pushes them
  (beat) => {
    g.lineWidth = 2 + 6 * kick;
    for (let i = 0; i < 16; i++) {
      const tief = ((i - beat) % 16 + 16) % 16, s = 1 / (0.12 + tief * 0.16), r = 70 * s * (1 + 0.15 * kick);
      g.strokeStyle = grau(220, Math.max(0, 1 - tief / 16) * (0.15 + 0.7 * laut));
      g.beginPath();
      for (let e = 0; e <= 8; e++) { const w = e / 8 * TAU + tief * 0.09 + beat * 0.03; g[e ? 'lineTo' : 'moveTo'](B / 2 + Math.cos(w) * r, H / 2 + Math.sin(w) * r); }
      g.stroke();
    }
  },
  // 5 TORN: the running box (MACHINE and its place letter) in block letters, torn into strips by the snare
  (beat) => {
    const spalten = name.length * 6 - 1, w = Math.min(18, (B - 60) / spalten), x0 = B / 2 - spalten * w / 2;
    g.fillStyle = grau(225, 0.15 + 0.7 * laut);
    for (let i = 0; i < 14; i++) {
      const y = H / 2 - 91 + i * 13, ruck = snare * Math.sin(i * 12.9898 + Math.floor(beat * 2) * 4.1) * 130;
      [...name].forEach((c, n) => {
        const zeile = ZEICHEN[c]?.[i >> 1] ?? 0;
        for (let s = 0; s < 5; s++) if (zeile & (16 >> s)) g.fillRect(x0 + (n * 6 + s) * w + ruck, y, w - 1, 12);
      });
    }
  },
  // 6 FOG: slow banks for breaks
  (beat) => {
    for (let i = 0; i < 7; i++) {
      const x = B / 2 + Math.sin(beat * 0.02 * (i + 1) + i * 2.1) * 380, y = H / 2 + Math.cos(beat * 0.015 * (i + 2) + i) * 160, r = 190 + i * 22;
      const v = g.createRadialGradient(x, y, 0, x, y, r);
      v.addColorStop(0, grau(110, 0.05 + 0.13 * laut)); v.addColorStop(1, grau(110, 0));
      g.fillStyle = v; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
  },
];

let faellig = 0, vorher = 0;
function bild(jetzt) {
  requestAnimationFrame(bild);
  if (jetzt < faellig - 2) return;   // 60 pictures per second, also on a faster screen
  faellig += BILD_MS;
  if (faellig < jetzt) faellig = jetzt + BILD_MS;
  const dt = Math.min(6, (jetzt - vorher) / BILD_MS);
  vorher = jetzt;
  const beat = takte(jetzt, dt);
  if (laut < 0.02 || jetzt - uhrZeit > 1500) {   // nothing plays: one nearly black frame, then stand still
    if (!dunkel) { g.fillStyle = '#020203'; g.fillRect(0, 0, B, H); dunkel = true; knall = 0; }
    return;
  }
  dunkel = false;
  g.fillStyle = `rgba(0,0,0,${1 - 0.55 ** dt})`; g.fillRect(0, 0, B, H);   // a short trail
  const reihum = Math.floor(Math.max(0, beat) / 64) % SZENEN.length;
  SZENEN[fest ?? (boxKick && zug === 0 && beat - kickBeat > 8 ? 5 : reihum)](beat);
  if (zug > 0) {   // every scene: the build-up closes the picture from above and below, the drop tears it open
    g.fillStyle = '#000'; g.fillRect(0, 0, B, H * 0.3 * zug); g.fillRect(0, H - H * 0.3 * zug, B, H * 0.3 * zug);
  }
  if (knall > 0.03) { g.fillStyle = grau(235, 0.7 * knall); g.fillRect(0, 0, B, H); }
}
requestAnimationFrame(bild);

window.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;   // browser shortcuts stay the browser's
  if (e.key >= '1' && e.key <= '6') fest = Number(e.key) - 1;
  else if (e.key === '0') fest = null;
  else if (e.key === 'f' || e.key === 'F') { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen(); }
  dunkel = false;
});

// the mouse shows itself and the keys for two seconds, then both are gone again
let weg = 0;
window.addEventListener('mousemove', () => {
  document.body.classList.add('maus');
  clearTimeout(weg);
  weg = setTimeout(() => document.body.classList.remove('maus'), 2000);
});

// one STAGE is enough: a second window closes itself while an older one answers (each open one would draw)
if (typeof BroadcastChannel === 'function') {
  const funk = new BroadcastChannel('djk-stage'), geboren = performance.timeOrigin;
  const gefragt = performance.now();
  funk.onmessage = (e) => {
    if (e.data.hallo !== undefined) funk.postMessage({ da: geboren });
    else if (e.data.da < geboren && performance.now() - gefragt < 5000) window.close();   // only at the start, never later
  };
  funk.postMessage({ hallo: geboren });
}

window.stageProbe = () => ({ szene: fest, laut, dunkel, zug, name, beat: letzterBeat, ...zaehler });   // for tests
if (window.location.search.includes('scene=')) fest = Math.max(0, Math.min(5, Number(new URLSearchParams(window.location.search).get('scene')) - 1 || 0));
