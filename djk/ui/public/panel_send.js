// How the controls of a front panel reach the server. A knob sends its latest value every KNOB_MS. A held switch is a press and a release
// (panel_bauer.js marks them `edge`): each goes out by itself and in order, or a click shorter than the knob's wait would arrive as the
// release alone. No DOM, no page state (tests/build_up_hands.test.mjs).
export const KNOB_MS = 40;
/** Least time between the two edges of one switch: the core hands a graph the last value of each audio cycle, so they need their own. */
export const EDGE_GAP_MS = 60;

/** set(param, value, how?) over `send(param, value) -> Promise` (which reports its own failures). opt: the timers, for tests. */
export function panelSender(send, { warte = (f, ms) => setTimeout(f, ms), jetzt = () => performance.now() } = {}) {
  const wartet = new Set(), neu = new Map(), ketten = new Map(), zuletzt = new Map();
  const schicke = async (param, v) => { try { await send(param, v); } catch { /* send reports; the next write still goes */ } };
  return (param, v, how) => {
    if (how?.edge) {
      ketten.set(param, (ketten.get(param) ?? Promise.resolve()).then(async () => {
        const rest = (zuletzt.get(param) ?? -Infinity) + EDGE_GAP_MS - jetzt();
        if (rest > 0) await new Promise((ok) => warte(ok, rest));
        zuletzt.set(param, jetzt());
        await schicke(param, v);
      }));
      return;
    }
    neu.set(param, v);
    if (wartet.has(param)) return;
    wartet.add(param);
    warte(() => { wartet.delete(param); schicke(param, neu.get(param)); }, KNOB_MS);
  };
}
