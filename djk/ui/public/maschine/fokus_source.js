// Controller focus of the live machines: which machine track the controllers drive. Pure: no DOM, no timers.
// A touch on a machine (compact frame of a place, pop-up, workbench region) names ONE track, `{spur_id}`; this module remembers the last one touched and,
// as the source 'maschine' of controller_fokus.js, gives it back when the window gets the browser focus (fokus.erneut()), as long as the place still shows
// and the track is still in the stand. A machine without a track sends nothing.
// `ort` is where the machine lives: a place number 1..4 of the DJ view, or 'werkbank' for the machine region of a module.

/** The track id the machine of `platz` wants as focus: the track `einheit` (1-based, an RB-338 unit row) when given, else the selected track `seite.spur`
 *  (a number that is not in the machine falls back to the first track). null: no machine on the place or a machine without tracks. Pure. */
export function spurDesPlatzes(stand, platz, seite = null, einheit = null) {
  const spuren = stand?.[String(platz)]?.spuren;
  if (!Array.isArray(spuren) || spuren.length === 0) return null;
  const nr = Number.isInteger(einheit) ? einheit : Number.isInteger(seite?.spur) ? seite.spur : 1;
  const id = (spuren[nr - 1] ?? spuren[0])?.spur_id;
  return typeof id === 'string' && id !== '' ? id : null;
}

/** A touch named the 1-based track `nr` of the machine at `platz`: it becomes the selected track `seite.spur`, so the next touch elsewhere on the machine reports
 *  it again and the focus does not jump back to track 1. Only a track the stand has; returns whether `seite.spur` is now `nr`. */
export function merkeSpurNr(seite, stand, platz, nr) {
  const spuren = stand?.[String(platz)]?.spuren;
  if (!seite || !Number.isInteger(nr) || !Array.isArray(spuren) || nr < 1 || nr > spuren.length) return false;
  seite.spur = nr;
  return true;
}

/** Same by track id (a unit or a housing reports the id): finds the track in the stand and selects it in `seite.spur`. */
export function merkeSpurId(seite, stand, platz, spurId) {
  const spuren = stand?.[String(platz)]?.spuren;
  const i = Array.isArray(spuren) ? spuren.findIndex((s) => s?.spur_id === spurId) : -1;
  return i >= 0 && merkeSpurNr(seite, stand, platz, i + 1);
}

/** The state "touched last" `{ort, spur_id}` and the places it may be read from. */
export function neueMaschinenQuelle() {
  const orte = new Map();   // ort -> { stand() -> machine entry | null, sichtbar() -> boolean }
  let zuletzt = null;
  return {
    /** Tells where a machine lives: `stand()` is its entry of the stand (`{spuren: [{spur_id}]}`) or null, `sichtbar()` whether its node shows. */
    anmelden(ort, { stand, sichtbar }) { orte.set(ort, { stand, sichtbar }); },
    /** A touch on the machine at `ort` chose the track `spurId`. Returns the id to send, or null (no track: nothing is remembered, nothing is sent). */
    beruehre(ort, spurId) {
      if (typeof spurId !== 'string' || spurId === '') return null;
      zuletzt = { ort, spur_id: spurId };
      return spurId;
    },
    /** The selection for the window focus: `{spur_id}` of the track touched last, or null when its place is hidden or the track left the stand. */
    quelle() {
      if (!zuletzt) return null;
      const o = orte.get(zuletzt.ort);
      if (!o) return null;
      try {
        if (!o.sichtbar()) return null;
        const spuren = o.stand()?.spuren;
        if (!Array.isArray(spuren) || !spuren.some((s) => s?.spur_id === zuletzt.spur_id)) return null;
      } catch { return null; }
      return { spur_id: zuletzt.spur_id };
    },
    zuletzt: () => (zuletzt ? { ...zuletzt } : null),
  };
}

/** The one state of the page. */
export const maschinenFokus = neueMaschinenQuelle();

/** A machine track was touched: remember it and tell the controller focus (source 'maschine'). Returns whether something went out. */
export function meldeMaschine(sender, ort, spurId, quelle = maschinenFokus) {
  const id = quelle.beruehre(ort, spurId);
  return id ? sender.melde({ spur_id: id }, 'maschine') : false;
}

const registriert = new WeakSet();
/** Registers the source 'maschine' at the sender, once per sender. */
export function registriereMaschinenQuelle(sender, quelle = maschinenFokus) {
  if (registriert.has(sender)) return false;
  registriert.add(sender);
  sender.registriere('maschine', () => quelle.quelle());
  return true;
}
