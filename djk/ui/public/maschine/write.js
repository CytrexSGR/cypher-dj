// Write chain of one machine place: requests leave one after the other in call order, never two in flight for one place.
// A refusal (status >= 400 or ok: false) is shown with the server text and never repeated.

/** `melde(text, isError)` shows a line; `nachher(ok)` runs after every request (reads the stand, and the project after a refusal). */
export function neuerSchreiber({ melde, nachher }) {
  let kette = Promise.resolve();
  async function eine(pfad, daten) {
    let r;
    try {
      const a = await fetch(pfad, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten) });
      const j = await a.json().catch(() => ({}));
      r = { ok: a.ok && j?.ok !== false, j: j ?? {} };
    } catch (e) { r = { ok: false, j: { text: `page server unreachable: ${e.message}` } }; }
    if (!r.ok) melde(String(r.j.text ?? r.j.fehler ?? 'refused'), true);
    else if (r.j.tempo_note) melde(r.j.tempo_note);   // a box or starting set made for another tempo
    try { await nachher?.(r.ok); } catch { /* the next event reads again */ }
    return r;
  }
  return {
    sende(pfad, daten) {
      const p = kette.then(() => eine(pfad, daten));
      kette = p.catch(() => undefined);
      return p;
    },
  };
}

/** Calls `beiEnde()` once when a gesture on `element` ends: pointerup, pointercancel, lostpointercapture, or 400 ms after the last keydown. */
export function gesteEnde(element, beiEnde) {
  let frist = null, offen = false;
  const ende = () => { if (frist !== null) { clearTimeout(frist); frist = null; } if (!offen) return; offen = false; beiEnde(); };
  for (const art of ['pointerup', 'pointercancel', 'lostpointercapture']) element.addEventListener(art, ende);
  element.addEventListener('pointerdown', () => { offen = true; });
  element.addEventListener('keydown', () => { offen = true; if (frist !== null) clearTimeout(frist); frist = setTimeout(ende, 400); });
}

/**
 * Live knob turns: `POST /maschine/live {platz, spur, param, wert}`. Separate from the write chain of a place (a turn is no project write: no stand read, no
 * undo step). Throttled per knob (platz, spur, param): at most one request per `frist` ms and one in flight; the LAST value of a drag is always sent.
 * `melde(text, true)` shows a refusal, at most once per second.
 */
export function neuerLiveSender({ melde, frist = 30 } = {}) {
  const knoepfe = new Map();
  let letzteMeldung = 0;
  function feuer(k) {
    k.timer = null;
    if (k.wert === undefined) return;
    const { daten } = k, wert = k.wert;
    k.wert = undefined; k.letzte = Date.now(); k.laeuft = true;
    (async () => {
      try {
        const a = await fetch('/maschine/live', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...daten, wert }) });
        const j = await a.json().catch(() => ({}));
        if (!(a.ok && j?.ok !== false)) zeige(String(j?.text ?? j?.fehler ?? 'refused'));
      } catch (e) { zeige(`page server unreachable: ${e.message}`); }
      k.laeuft = false;
      if (k.wert !== undefined) plane(k);
    })();
  }
  function zeige(text) {
    const jetzt = Date.now();
    if (jetzt - letzteMeldung < 1000) return;
    letzteMeldung = jetzt;
    try { melde?.(text, true); } catch { /* ignore */ }
  }
  function plane(k) {
    if (k.laeuft || k.timer) return;
    const warte = k.letzte + frist - Date.now();
    if (warte <= 0) feuer(k); else k.timer = setTimeout(() => feuer(k), warte);
  }
  return {
    sende(platz, spur, param, wert) {
      const id = `${platz}/${spur}/${param}`;
      let k = knoepfe.get(id);
      if (!k) { k = { daten: { platz, spur, param }, wert: undefined, letzte: -Infinity, laeuft: false, timer: null }; knoepfe.set(id, k); }
      k.wert = wert;
      plane(k);
    },
  };
}

/**
 * Played notes: `POST /maschine/note {platz, spur, ton, vel}` (vel 0 = off). Outside the write chain of a place (a note is no project write).
 * Every on and off is
 * sent, never throttled or merged, one after the other in call order per (platz, spur), so an off can never overtake its on. A refusal is shown at most once
 * per second (`melde(text, true)`) and never stops the chain: the off of a refused note is still sent. `an` and `aus` return a promise of the post.
 */
export function neuerNotenSender({ melde } = {}) {
  const ketten = new Map();
  let letzteMeldung = 0;
  function zeige(text) {
    const jetzt = Date.now();
    if (jetzt - letzteMeldung < 1000) return;
    letzteMeldung = jetzt;
    try { melde?.(text, true); } catch { /* ignore */ }
  }
  async function eine(daten) {
    try {
      const a = await fetch('/maschine/note', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(daten) });
      const j = await a.json().catch(() => ({}));
      if (!(a.ok && j?.ok !== false)) zeige(String(j?.text ?? j?.fehler ?? 'refused'));
    } catch (e) { zeige(`page server unreachable: ${e.message}`); }
  }
  function sende(platz, spur, ton, vel) {
    const id = `${platz}/${spur}`;
    const p = (ketten.get(id) ?? Promise.resolve()).then(() => eine({ platz, spur, ton, vel }));
    ketten.set(id, p);
    return p;
  }
  return { an: (platz, spur, ton, vel) => sende(platz, spur, ton, vel), aus: (platz, spur, ton) => sende(platz, spur, ton, 0) };
}
