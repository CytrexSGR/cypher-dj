// SharedWorker: the one EventSource of all windows of the studio page (stream_source.js; raise STROM_VERSION there when this file changes).
// A window that joins makes the worker open the stream anew, so that it starts with the server's first line, the whole state ('stand'). The old stream
// serves the other windows until the new one speaks, so no line falls between the two; they had every line and do not load the state again. Lines the old
// one delivered meanwhile come a second time on the new one and are dropped for those windows. Were the old stream interrupted, everybody takes the new
// state.
// The lines go to a window in bundles, the next one when it is done with the last: while it is busy they wait here, and a level, clock or knob line that waits
// gives way to the newer one of the same thing (the server's throttle keeps the last one too). So a window on a loaded computer is one bundle behind, not
// minutes: a thousand meter lines a second once kept a window busy with old ones until it was loaded again (2026-12-24).
// Messages in: {an: true} (join), {an: false} (leave), {weiter: true} (done with the bundle). Messages out: {satz: [<JSON text of one event> | null, ...]};
// null = the connection was interrupted.
const NEU_MS = 20, WIEDER_MS = 2000;
const DOPPELT_MS = 1000;   // how long after the change equal lines still count as the same line
const METER_MS = 25;       // level lines alone wait this long for company; any other line takes them along at once
const STAU_MAX = 20000;    // a window that has not answered for so many lines is gone (closed without a word); should it speak again, it joins anew
const METER = new Set(['/pegel', '/e/ins_gr', '/e/stufe_pegel', '/zustand/komp', '/zustand/mix', '/zustand/spektrum']);
// what a waiting line is about: address and the field that names its thing (as the server's throttle, DROSSEL_MS in server_kopf.ts); no entry = every line counts
const DING = { '/pegel': 'kanal', '/e/ins_gr': 'kanal', '/e/stufe_pegel': 'kanal', '/zustand/komp': 'kanal', '/zustand/mix': 'kanal', '/zustand/spektrum': 'kanal',
  '/zustand/mod': 'nr', '/zustand/deck': 'deck', '/uhr': '', '/zustand/arr': '', '/zustand/ein': '', '/zustand/rec': '', '/e/regler': 'pfad' };
const post = new Map();    // window -> { zeilen: Map(thing or number -> line), liest, eilt, frist }
const aufgegeben = new WeakSet();   // windows past STAU_MAX
let nummer = 0;
const fenster = new Set(), wartende = new Set();
let quelle = null, naechste = null, frist = null;
let krank = false;      // `quelle` was interrupted and has not delivered since
let doppelt = null;     // text -> how often the old stream delivered it while `naechste` connected
let neue = null;        // the windows that joined with the newest stream: they had nothing of the old one
let doppeltFrist = null;

function gib(port, ding, eilt, zeile) {
  const p = post.get(port);
  if (!p) return;
  p.zeilen.delete(ding);
  p.zeilen.set(ding, zeile);
  if (p.zeilen.size > STAU_MAX) { verlasse(port); aufgegeben.add(port); return; }
  p.eilt ||= eilt;
  if (p.liest) return;
  if (p.eilt) schicke(port, p); else p.frist ??= setTimeout(() => schicke(port, p), METER_MS);
}
function schicke(port, p) {
  clearTimeout(p.frist); p.frist = null;
  if (p.liest || !p.zeilen.size || post.get(port) !== p) return;
  const satz = [...p.zeilen.values()];
  p.zeilen.clear();
  p.liest = true; p.eilt = false;
  port.postMessage({ satz });
}
function weiter(port) {
  const p = post.get(port);
  if (!p) { if (aufgegeben.delete(port)) komm(port); return; }   // not a window that has just left: its last answer may come after its goodbye
  p.liest = false;
  if (p.eilt) schicke(port, p); else if (p.zeilen.size) p.frist ??= setTimeout(() => schicke(port, p), METER_MS);
}
/** `zeile`: the JSON text of an event, or null for an interrupted connection. */
function sende(ports, zeile) {
  let ding = ++nummer, eilt = true;
  if (zeile !== null) {
    try {
      const { a, f } = JSON.parse(zeile), feld = DING[a];
      if (feld !== undefined) { ding = `${a}|${feld ? f[feld] : ''}`; eilt = !METER.has(a); }
    } catch { /* not ours to judge: every line counts */ }
  }
  for (const p of ports) gib(p, ding, eilt, zeile);
}
function vergiss() { clearTimeout(doppeltFrist); doppeltFrist = null; doppelt = null; neue = null; }
function plane(ms) { clearTimeout(frist); frist = setTimeout(neu, ms); }
function schliesse() {
  clearTimeout(frist); frist = null;
  quelle?.close(); naechste?.close();
  quelle = naechste = null;
  krank = false;
  vergiss();
}

function oeffne() {
  const q = new EventSource('/strom');
  q.onmessage = (m) => { if (q === naechste) uebernimm(m.data); else if (q === quelle) liefere(m.data); };
  q.onerror = () => {
    if (q === naechste) {   // the old one still serves
      if (q.readyState === 2) { q.close(); naechste = null; vergiss(); plane(WIEDER_MS); }
      return;
    }
    if (q !== quelle) return;
    krank = true;
    sende(fenster, null);
    if (q.readyState === 2) plane(WIEDER_MS);   // 2: closed for good, the browser does not retry
  };
  return q;
}

function neu() {
  frist = null;
  naechste?.close();
  naechste = null;
  vergiss();
  if (quelle?.readyState === 1 && !krank && fenster.size) {
    if (!wartende.size) return;
    doppelt = new Map();
    naechste = oeffne();
    return;
  }
  // no stream that works: one for everybody, from its first line on
  quelle?.close();
  quelle = null;
  krank = false;
  for (const p of wartende) fenster.add(p);
  wartende.clear();
  if (fenster.size) quelle = oeffne();
}

// The first line of the new stream: the change.
function uebernimm(daten) {
  quelle.close();
  quelle = naechste;
  naechste = null;
  if (krank) { vergiss(); krank = false; sende(fenster, daten); }
  else { neue = new Set(wartende); doppeltFrist = setTimeout(vergiss, DOPPELT_MS); }
  sende(wartende, daten);
  for (const p of wartende) fenster.add(p);
  wartende.clear();
}

function liefere(daten) {
  krank = false;
  if (naechste) doppelt.set(daten, (doppelt.get(daten) ?? 0) + 1);
  else if (doppelt) {
    const n = doppelt.get(daten);
    if (n) { doppelt.set(daten, n - 1); sende(neue, daten); return; }
  }
  sende(fenster, daten);
}

function verlasse(port) {
  neue?.delete(port);
  fenster.delete(port);
  wartende.delete(port);
  clearTimeout(post.get(port)?.frist);
  post.delete(port);
  if (!fenster.size && !wartende.size) schliesse();
}
function komm(port) {
  neue?.delete(port);
  fenster.delete(port);
  clearTimeout(post.get(port)?.frist);
  post.set(port, { zeilen: new Map(), liest: false, eilt: false, frist: null });
  wartende.add(port);
  plane(NEU_MS);
}

onconnect = (e) => {
  const port = e.ports[0];
  port.onmessage = (m) => {
    if (m.data?.weiter) { weiter(port); return; }
    if (m.data?.an) { komm(port); return; }
    aufgegeben.delete(port);
    verlasse(port);
  };
};
