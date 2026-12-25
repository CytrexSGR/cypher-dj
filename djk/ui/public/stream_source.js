// The one event stream of the studio page. Every window of the page listens to the same /strom: a SharedWorker (stream_worker.js) holds the single EventSource
// and hands the lines to every window in bundles, so windows do not use up the six connections a browser gives one server. Without SharedWorker (some phone browsers), or
// when the worker cannot start, a window opens its own EventSource as before. A leaf: no imports.
// The worker lives on after a deploy as long as one window is open: the version is part of its name and address. Raise it when stream_worker.js changes.
export const STROM_VERSION = 3;

/** Opens the stream. `beiDaten(text)` gets the JSON text of every event, `beiFehler()` hears of an interrupted connection. opt: { SharedWorker, EventSource,
 *  fenster } (tests). */
export function oeffneStrom(beiDaten, beiFehler, opt = {}) {
  const Arbeiter = 'SharedWorker' in opt ? opt.SharedWorker : globalThis.SharedWorker;
  const fenster = opt.fenster ?? globalThis.window;
  const direkt = () => {
    const Quelle = opt.EventSource ?? globalThis.EventSource;
    const q = new Quelle('/strom');
    q.onmessage = (m) => beiDaten(m.data);
    q.onerror = () => beiFehler();
  };
  if (!Arbeiter) { direkt(); return; }
  let w;
  try { w = new Arbeiter(`/strom_worker.js?v=${STROM_VERSION}`, { name: `djk-strom-${STROM_VERSION}` }); } catch { direkt(); return; }
  w.port.onmessage = (m) => {
    for (const zeile of m.data.satz) {   // a line that throws must not take the rest of its bundle along
      try { if (zeile === null) beiFehler(); else beiDaten(zeile); } catch (e) { (globalThis.reportError ?? console.error)(e); }
    }
    w.port.postMessage({ weiter: true });
  };
  w.onerror = () => { w.port.postMessage({ an: false }); direkt(); };   // the worker script did not load
  w.port.postMessage({ an: true });
  // a port has no close event: the window says when it goes and when it comes back from the back/forward cache
  fenster?.addEventListener?.('pagehide', () => w.port.postMessage({ an: false }));
  fenster?.addEventListener?.('pageshow', (e) => { if (e.persisted) w.port.postMessage({ an: true }); });
}
