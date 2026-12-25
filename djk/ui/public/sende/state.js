// Broadcast page store. READ ONLY: one EventSource('/strom') plus GET polls; nothing is ever written to the server.
// Scenes only read the object `z` (shape fixed in the plan contract). `onEreignis(fn)` hands every regie/ansage event to the director.
const STROEME = [...KANAELE_STROEME];   // the stream table of the studio (GET /strudel?strom=n answers 400 for any other)
const MAX_LETZTE = 50;
const STROM_KANAL = Object.fromEntries(STROEME.map((n) => [n, stromKanal(n)]));
import { stromKanal, STROEME as KANAELE_STROEME } from '../kanaele.js';
import { leseMusterText, panelNamen } from './szenen/machine_grid.js';
import { pegelParsen } from '../spectrum.js';

// Names that look like a file, a path or a slug never reach the screen.
export function sauber(t, max = 40) {
  if (typeof t !== 'string') return null;
  const s = t.trim();
  if (!s || s.length > max || /[\\/]|\.[a-z0-9]{2,4}$|^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(s)) return null;
  return s;
}

export function leererZustand() {
  return { uhr: { bpm: 0, beat: 0, takt: 0, taktart: [4, 4] }, pegel: {}, spektrum: null, stroeme: {}, maschinen: {}, knopfNamen: {}, regler: {},
    rec: null, ansage: null, letzte: [], player: null, probe: false };
}

const spektrumAus = (z) => Number(z.regler['spektrum/kanal']?.wert ?? NaN) === 0;   // the spectrum source was reported as off

// One incoming event into the store. Pure apart from `z`; returns true when the event is one for the director.
export function uebernimm(z, a, f, jetzt = Date.now()) {
  if (!f || typeof f !== 'object') return false;
  switch (a) {
    case '/uhr': {
      const n = Array.isArray(f.taktart) ? Number(f.taktart[0]) : (z.uhr.taktart?.[0] ?? 4);
      const taktart = Array.isArray(f.taktart) ? f.taktart : z.uhr.taktart;
      const beat = Number(f.beat);
      const takt = Number.isFinite(f.takt) ? f.takt : Math.floor(beat / (n > 0 ? n : 4));
      // bar 1 of the broadcast = the first bar this page saw (the studio counts bars since its start: 52135 means nothing on screen)
      // a bar before the first one seen: the studio was restarted while the page stayed open, the broadcast counts from here again
      const takt0 = Number.isFinite(z.uhr.takt0) && takt >= z.uhr.takt0 ? z.uhr.takt0 : takt;
      z.uhr = { bpm: Number(f.bpm) || z.uhr.bpm, beat, takt, takt0, taktart };
      return false;
    }
    case 'taktart': {
      const n = Number(f.proTakt);
      if (n > 0) z.uhr = { ...z.uhr, taktart: [n, 4] };
      return false;
    }
    case '/pegel': z.pegel = f; return false;
    case '/zustand/spektrum': {   // the core sends pegel (29 integers, 0.1 dB, comma separated); the probe events carry an array `baender` in dB
      if (spektrumAus(z)) return false;   // a frame still under way after the source was switched off
      const db = pegelParsen(f.pegel);
      if (db) z.spektrum = Float32Array.from(db);
      else if (Array.isArray(f.baender) && f.baender.length) z.spektrum = Float32Array.from(f.baender.slice(0, 29), (v) => (z.probe ? Number(v) : Number(v) / 10));
      return false;
    }
    case '/zustand/rec': z.rec = f; return false;
    case '/e/regler':
      if (typeof f.pfad === 'string') z.regler[f.pfad] = { wert: f.wert, halter: f.halter ?? null, beat: f.beat ?? null };
      if (spektrumAus(z)) z.spektrum = null;   // source 0: the core sends no more frames, the last one would stand frozen
      return f.halter === 'andreas';   // a human hand on a control is news for the director (scene regler); Cypher's moves come as regie
    case 'maschine':   // a live knob event {platz, spur, werte}: merged at once; anything else asks the caller to read the stand again
      if (f.platz !== undefined && f.spur !== undefined && f.werte) {
        const sp = z.maschinen[f.platz]?.spuren?.find((x) => x.nr === Number(f.spur));
        if (sp) sp.werte = { ...sp.werte, ...f.werte };
      }
      return false;
    case 'loopdeck': {   // {track, lauf}: replaces the run state of one track
      const sp = z.player?.tracks?.[Number(f.track) - 1];
      if (sp) sp.lauf = f.lauf ?? { zelle: null };
      return false;
    }
    case 'regie': {
      const ev = { ...f, t: Number.isFinite(f.t) && f.t > 0 ? f.t : jetzt };
      z.letzte.unshift(ev); if (z.letzte.length > MAX_LETZTE) z.letzte.length = MAX_LETZTE;
      if (ev.art === 'muster' && typeof ev.text === 'string' && Number.isInteger(ev.ziel?.strom)) {
        const alt = z.stroeme[ev.ziel.strom] ?? {};
        z.stroeme[ev.ziel.strom] = { name: null, rolle: null, autonom: null, kanal: STROM_KANAL[ev.ziel.strom] ?? null, ...alt, text: ev.text,
          ...(ev.ziel.kanal ? { kanal: ev.ziel.kanal } : {}) };
      }
      return true;
    }
    case 'ansage': {
      const text = typeof f.text === 'string' ? f.text : '';
      z.ansage = { text, ziel: f.ziel, in_takten: f.in_takten, zeit: Number.isFinite(f.zeit) && f.zeit > 0 ? f.zeit : jetzt };
      return true;
    }
    default: return false;
  }
}

// GET /strudel?strom=n answer -> store entry. Fields: text, von, bezeichnung, autonom (+ status, ziel, kit_teile unused here).
export function stromAusAntwort(strom, j, alt = {}) {
  return { text: typeof j.text === 'string' ? j.text : (alt.text ?? ''), name: sauber(j.bezeichnung), rolle: null,   // no role field in the GET answer; a scene may fill it from regie labels
    
    autonom: j.autonom !== false, kanal: alt.kanal ?? STROM_KANAL[strom] ?? null };
}
// GET /maschine/stand answer {"1": null | {typ, spuren:[{name, zellen, lauf, werte}], ...}} -> subset of the contract.
export function maschinenAusStand(j) {
  const aus = {};
  for (const [platz, m] of Object.entries(j ?? {})) {
    if (!m || typeof m !== 'object') continue;
    const spuren = (Array.isArray(m.spuren) ? m.spuren : []).map((s, i) => ({
      nr: i + 1, name: sauber(s?.name) ?? `Track ${i + 1}`, zellen: Array.isArray(s?.zellen) ? s.zellen : [], laeuft: s?.lauf ?? null,
      muster: null, werte: s?.werte && typeof s.werte === 'object' ? s.werte : {},
    }));
    aus[platz] = { typ: m.typ ?? null, raster: m.raster ?? null, klang: typeof m.spuren?.[0]?.klang === 'string' ? m.spuren[0].klang : null, laenge_steps: m.laenge_steps ?? null, lauf: m.lauf ?? null, spuren };
  }
  return aus;
}

/**
 * Knob names of a voice machine (lowline, rawline) from the front panel of its graph: `hole(graphName)` answers `{panel}` or null. The names are
 * asked again when the graph of the type changed (another type of machine on the place, or a new panel under the same type); a graph that has no
 * panel (yet) is asked again after a minute. `gefragt` is the Map typ -> { graph, t } of the caller.
 */
export async function panelNamenLaden(z, gefragt, typ, graph, hole, jetzt = Date.now()) {
  if (!['lowline', 'rawline'].includes(typ)) return;
  const name = graph ?? `${typ}-stimme`;
  const alt = gefragt.get(typ);
  if (alt && alt.graph === name && (z.knopfNamen[typ] || jetzt - alt.t < 60000)) return;
  if (alt && alt.graph !== name) delete z.knopfNamen[typ];   // the names of another graph must not stay under this type
  gefragt.set(typ, { graph: name, t: jetzt });
  try {
    const namen = panelNamen((await hole(name))?.panel);
    if (Object.keys(namen).length) z.knopfNamen[typ] = namen;
  } catch { /* KNOB n stays */ }
}

export function erzeugeZustand(opt = {}) {
  const z = leererZustand();
  const hoerer = [];
  let es = null, pollT = null, probeT = null, laeuft = false;
  const probe = !!opt.probe;
  z.probe = probe;
  const melde = (e) => { for (const h of hoerer) { try { h(e); } catch (x) { console.error('sende listener:', x); } } };
  const ein = (a, f) => { if (uebernimm(z, a, f)) melde({ a, f: a === 'regie' ? z.letzte[0] : f }); if (probe) return;
    if (a === 'maschine' && !f?.werte) holeMaschinen();
    if (a === 'proj' || (a === 'regie' && f?.art === 'loop')) holePlayer();
    if (a === 'regie' && f?.art === 'maschine') holeMaschinen(); };

  let maschLaeuft = false;
  async function holeMaschinen() {
    if (maschLaeuft) return; maschLaeuft = true;
    try {
      const r = await fetch('/maschine/stand', { cache: 'no-store' });
      if (r.ok) {
        const neu = maschinenAusStand(await r.json());
        // notes of the running row per place: GET /maschine/text?platz=&muster= (the stand carries no notes)
        await Promise.all(Object.entries(neu).map(async ([platz, m]) => {
          const nr = m.spuren.map((s) => s.laeuft?.muster).find((x) => Number.isInteger(x));
          if (!nr) return;
          try {
            const t = await fetch(`/maschine/text?platz=${platz}&muster=${nr}`, { cache: 'no-store' });
            if (!t.ok) return;
            const g = leseMusterText((await t.json()).text);
            for (const s of m.spuren) s.muster = g.spuren[s.nr] ?? null;
          } catch { /* grid without notes */ }
        }));
        z.maschinen = neu;
        for (const m of Object.values(neu)) holePanelNamen(m.typ, m.klang);
      }
    } catch { /* the old stand stays */ }
    maschLaeuft = false;
  }
  // knob names of a voice machine: the front panel of its graph (GET /graphen/panel); without it the scene says KNOB n
  const panelGefragt = new Map();
  const holePanelNamen = (typ, graph) => panelNamenLaden(z, panelGefragt, typ, graph, async (name) => {
    const r = await fetch(`/graphen/panel?name=${encodeURIComponent(name)}`, { cache: 'no-store' });
    return r.ok ? r.json() : null;
  });
  async function holePlayer() {
    try { const r = await fetch('/loopdeck/stand', { cache: 'no-store' }); if (r.ok) { const j = await r.json(); z.player = j?.player ?? null; } } catch { /* keep */ }
  }
  async function holeStroeme() {
    await Promise.all(STROEME.map(async (n) => {
      try {
        const r = await fetch(`/strudel?strom=${n}`, { cache: 'no-store' });
        if (r.ok) z.stroeme[n] = stromAusAntwort(n, await r.json(), z.stroeme[n]);
      } catch { /* the old entry stays */ }
    }));
  }
  function startLive() {
    es = new EventSource('/strom');
    const beginn = Date.now();
    es.onmessage = (m) => {
      let d; try { d = JSON.parse(m.data); } catch { return; }
      // the stream replays the last ansage on connect: an old one is not news
      if (d.a === 'ansage' && Date.now() - beginn < 2000 && Date.now() - Number(d.f?.zeit ?? 0) > 15000) return;
      ein(d.a, d.f);
    };
    holeMaschinen(); holeStroeme(); holePlayer();
    pollT = setInterval(() => { if (!document.hidden) { holeStroeme(); holeMaschinen(); } }, 2000);
  }
  async function startProbe() {
    const j = await (await fetch('sende/probe_ereignisse.json', { cache: 'no-store' })).json();
    const liste = (j.ereignisse ?? []).slice().sort((x, y) => x.nach_ms - y.nach_ms);
    const ende = (liste.length ? liste[liste.length - 1].nach_ms : 0) + 1500;
    // the fixture replays; the stream/machine entries are synthetic as well
    z.stroeme[3] = { text: '', name: 'Grand piano', rolle: null, autonom: true, kanal: stromKanal(3) };
    z.maschinen[2] = { typ: 'rb338', raster: null, laenge_steps: 16, lauf: null,
      spuren: [{ nr: 1, name: 'Unit 1', zellen: [], laeuft: true, muster: 1, werte: { cutoff: 0.2 } }] };
    let t0 = performance.now(), i = 0;
    const takt = () => {
      if (!laeuft) return;
      const dt = performance.now() - t0;
      while (i < liste.length && liste[i].nach_ms <= dt) {
        const e = liste[i++], f = e.a === 'ansage' ? { ...e.f, zeit: Date.now() } : e.f;
        ein(e.a, e.a === 'regie' ? { ...f, t: Date.now() } : f);
      }
      if (dt >= ende) { t0 = performance.now(); i = 0; }
      probeT = setTimeout(takt, 20);
    };
    takt();
  }
  return {
    z,
    onEreignis(fn) { hoerer.push(fn); },
    start() { if (laeuft) return; laeuft = true; probe ? startProbe() : startLive(); },
    stop() { laeuft = false; es?.close(); clearInterval(pollT); clearTimeout(probeT); },
  };
}
