// The pattern history (UNDO / REDO) of the groove machines, shared by RAWLINE, TAKT-16, LOWLINE and the 303 unit (no DOM except `verlaufTasten`).
// Before a hand edit of a pattern the face keeps the cell as it was (`merke`); UNDO writes that cell back, REDO the one it replaced. At most 50 steps per
// cell, a new edit empties REDO. The history belongs to ONE cell: place + track + pattern slot (`verlaufSchluessel`), so a bank or track change never
// writes a cell into the wrong pattern. The knobs of the cell (`regler`, the kit) stay as the hand left them (`zelleNachVerlauf`).
// It is NOT the project undo: it only knows the edits of this page and never touches what other writers (places, loop deck, other machines) did.
// Recorded passes belong to UNDO PASS (/maschine/aufnahme_zurueck), not here.
export const VERLAUF_MAX = 50;
const KARTE_MAX = 64;   // cells kept at once (the oldest touched go first)

/** The key of one cell: the machine (its group id, so another machine of the same type on the place starts with an empty history), place, track (1..n)
 *  and pattern slot (1..16). */
export const verlaufSchluessel = (platz, spur, slot, gruppe = null) => `${gruppe ?? '-'}/${platz}/${spur}/${slot}`;

/** The cell UNDO / REDO writes: the pattern parts of `ziel` (null = an empty cell from `neueZelle()`), the knobs (`regler`) of the cell as it is now.
 *  `nachher` is the cell as the edit left it: what the edit did not change stays as the cell has it now (an agent may have added a lane or a length). */
export function zelleNachVerlauf(ziel, jetzt, neueZelle, nachher) {
  const z = { ...(ziel ?? neueZelle()) };
  if (jetzt && nachher) behalteFremdes(z, jetzt, nachher);
  if (jetzt?.regler) z.regler = jetzt.regler; else delete z.regler;
  return z;
}

const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function behalteFremdes(z, jetzt, nachher) {
  const bahnen = bahnenNachVerlauf(z, jetzt, nachher);
  for (const k of new Set([...Object.keys(z), ...Object.keys(jetzt), ...Object.keys(nachher)])) {
    if (k === 'noten' || k === 'regler' || !gleich(z[k], nachher[k])) continue;
    if (jetzt[k] === undefined) delete z[k]; else z[k] = jetzt[k];
  }
  if (bahnen.length) z.huellkurven = bahnen; else delete z.huellkurven;
}
// The neutral positions of the bass step lanes (project/machine_bass_punkte.ts BASS_BAHNEN, compared by a test). A lane that only holds them comes from the
// server, which gives a bass cell every missing lane with a note diff: it says nothing of its own and would only lock its knob, so UNDO leaves it out.
export const BASS_NEUTRAL = { 'geraet.k25': 0, 'geraet.k26': 0, 'geraet.k27': 0, 'geraet.k28': 0.5, 'geraet.k29': 0.5, 'geraet.k30': 0.5 };
const nurNeutral = (ziel, punkte) => ziel in BASS_NEUTRAL && punkte.every((q) => q.form === 'sprung' && Math.abs(q.wert - BASS_NEUTRAL[ziel]) < 1e-6);
// The step lanes, one by one. A lane the edit did not change stays as it is now, except for its step points (`sprung`) at the notes the edit added, took or
// accented: the server moves those along with a note diff on a bass track (project/machine_bass_punkte.ts), so they go back with the notes.
function bahnenNachVerlauf(ziel, jetzt, nachher) {
  const je = (c) => new Map((c.huellkurven ?? []).map((h) => [h.ziel, h]));
  const vorher = je(ziel), danach = je(nachher), da = je(jetzt);
  const zeit = (beat) => Math.round(beat * 1e4);
  const starts = (c) => new Set((c.noten ?? []).map((n) => `${zeit(n.beat)}/${n.vel >= 127}`));
  const a = starts(ziel), b = starts(nachher);
  const bewegt = new Set([...a, ...b].filter((w) => !a.has(w) || !b.has(w)).map((w) => Number(w.split('/')[0])));
  const mitNote = (q) => q.form === 'sprung' && bewegt.has(zeit(q.beat));
  const aus = [];
  for (const k of new Set([...da.keys(), ...vorher.keys(), ...danach.keys()])) {
    const alt = vorher.get(k), nun = da.get(k);
    if (!gleich(alt, danach.get(k))) { if (alt) aus.push(alt); continue; }   // the edit changed this lane: it goes back whole
    const punkte = (nun?.punkte ?? []).filter((q) => !mitNote(q));
    for (const q of alt?.punkte ?? []) if (mitNote(q) && !punkte.some((p) => zeit(p.beat) === zeit(q.beat))) punkte.push(q);
    if (!alt && nurNeutral(k, punkte)) continue;
    if (punkte.length) aus.push({ ...(nun ?? alt), punkte: punkte.sort((x, y) => x.beat - y.beat) });
  }
  return aus;
}

// The notes of a cell as comparable words (the ids are the server's, the order does not count).
const notenWorte = (z) => (z?.noten ?? []).map((n) => `${Math.round(n.beat * 1e4)}/${n.ton}/${Math.round(n.laenge * 1e4)}/${n.vel}`);
const notenBild = (z) => notenWorte(z).sort().join(' ');
/** True when the notes are neither what the edit of entry `e` left nor what it started from: someone else (a recording, an agent) added or took notes since,
 *  and writing the old cell would undo that (audit G2). A server edit that is not answered yet (`server`, no `nachher`) knows only the start. */
function fremdBeschrieben(jetzt, e) {
  if (e.nachher === undefined && !e.server) return false;
  const bild = notenBild(jetzt);
  return bild !== notenBild(e.zelle) && (e.nachher === undefined || bild !== notenBild(e.nachher));
}

/**
 * `einzeln`: only the cell chosen last (`waehle`) keeps its history, every other is dropped (RAWLINE: its history ends with a pattern change).
 * Without it each cell keeps its own (TAKT-16: the overview edits other tracks than the selected one).
 */
export function neuerMusterVerlauf({ max = VERLAUF_MAX, einzeln = false } = {}) {
  const karte = new Map();   // key -> { rueck: [{ zelle }], vor: [{ zelle }] }
  const hoerer = new Set();   // `abonniere`: told after every change (the buttons of a housing follow)
  const melde = () => { for (const f of hoerer) f(); };
  function stapel(k) {
    let s = karte.get(k);
    if (s) karte.delete(k); else s = { rueck: [], vor: [] };
    karte.set(k, s);   // touched last
    if (karte.size > KARTE_MAX) karte.delete(karte.keys().next().value);
    return s;
  }
  // one step from `von` to `nach` (UNDO: rueck -> vor, REDO: vor -> rueck); a cell written by someone else since ends the history of the cell. While a server
  // edit is not answered yet, such a cell may be its own result: nothing is written and the step stays.
  function schritt(k, jetzt, neueZelle, von, nach) {
    const s = karte.get(k), e = s?.[von].at(-1);
    if (!e) return null;
    if (fremdBeschrieben(jetzt, e)) {
      if (e.nachher !== undefined) { s.rueck.length = 0; s.vor.length = 0; melde(); }
      return null;
    }
    s[von].pop();
    const z = zelleNachVerlauf(e.zelle, jetzt, neueZelle, e.nachher);
    s[nach].push({ zelle: jetzt ?? null, nachher: z });
    melde();
    return z;
  }
  function neu(k, e) {
    const s = stapel(k);
    s.rueck.push(e); s.vor.length = 0;
    if (s.rueck.length > max) s.rueck.shift();
    melde();
    return e;
  }
  /** Takes an entry back out (the write it belonged to was refused). */
  function verwirf(k, e) {
    const s = karte.get(k), i = s ? s.rueck.lastIndexOf(e) : -1;
    if (i >= 0) { s.rueck.splice(i, 1); melde(); }
  }
  return {
    /** A hand edit: the cell BEFORE it, and `nachher` as the edit writes it. Returns the entry (give it to `verwirf` when the write is refused). */
    merke(k, zelle, nachher) { return neu(k, { zelle: zelle ?? null, nachher }); },
    /** An edit the server makes (CLEAR, COPY, RANDOM, MIDI IN): the cell it leaves is not known yet. Returns what takes its answer: a refused one takes the
     *  step back out, else the cell the answer names (`zellen` holds the changed ones only) is what the edit left. */
    merkeServer(k, zelle) {
      const e = neu(k, { zelle: zelle ?? null, nachher: undefined, server: true });
      return (r) => {
        if (!r?.ok) return verwirf(k, e);
        if (!Array.isArray(r.j?.zellen)) return;
        const [spur, slot] = k.split('/').slice(-2).map(Number);   // the key ends in track and slot (`verlaufSchluessel`)
        const z = r.j.zellen.find((x) => x.spur === spur && x.slot === slot);
        e.nachher = z ? z.zelle : e.zelle;
      };
    },
    verwirf,
    /** UNDO: the cell to write (the pattern before the last edit, the knobs of `jetzt`), or null when there is nothing to take back. */
    zurueck(k, jetzt, neueZelle) { return schritt(k, jetzt, neueZelle, 'rueck', 'vor'); },
    /** REDO: the cell to write, or null. */
    vor(k, jetzt, neueZelle) { return schritt(k, jetzt, neueZelle, 'vor', 'rueck'); },
    kannZurueck: (k) => (karte.get(k)?.rueck.length ?? 0) > 0,
    kannVor: (k) => (karte.get(k)?.vor.length ?? 0) > 0,
    /** Forgets the history of one cell. */
    leere(k) { karte.delete(k); melde(); },
    /** `f()` is called after every change of any history; returns the function that stops it. */
    abonniere(f) { hoerer.add(f); return () => hoerer.delete(f); },
    /** The cell chosen now; with `einzeln` every other history is dropped. */
    waehle(k) { if (einzeln) for (const andere of [...karte.keys()]) if (andere !== k) karte.delete(andere); },
  };
}

/**
 * The history of ONE face: binds a history to the cell the face edits. `o`: { schluessel() -> key of the edited cell, zelle() -> the cell now (or null),
 * schreibe(zelle) -> the write path of the face, neueZelle() -> an empty cell of the edited pattern, neuZeichnen?() -> redraw after a refused write }.
 */
export function bindeVerlauf(verlauf, o) {
  return {
    /** A hand edit: keeps the cell as it is, then writes `neu` (a refused write takes the step back out). */
    schreibe(neu) {
      const k = o.schluessel(), e = verlauf.merke(k, o.zelle() ?? null, neu), r = o.schreibe(neu);
      const zurueck = () => { verlauf.verwirf(k, e); o.neuZeichnen?.(); };   // refused: no step, the buttons follow
      if (typeof r?.then === 'function') r.then((a) => { if (a && !a.ok) zurueck(); }, zurueck);
      return r;
    },
    /** An edit the server makes (RANDOM, MIDI IN, COPY, CLEAR ...): keeps the cell now (or the given cell of another key); give the returned function the
     *  answer of the request (`merkeServer`). */
    merke(k = o.schluessel(), zelle = o.zelle()) { return verlauf.merkeServer(k, zelle); },
    zurueck() { const z = verlauf.zurueck(o.schluessel(), o.zelle(), o.neueZelle); return z ? o.schreibe(z) : undefined; },
    vor() { const z = verlauf.vor(o.schluessel(), o.zelle(), o.neueZelle); return z ? o.schreibe(z) : undefined; },
    kannZurueck: () => verlauf.kannZurueck(o.schluessel()),
    kannVor: () => verlauf.kannVor(o.schluessel()),
    leere: () => verlauf.leere(o.schluessel()),
    waehle: () => verlauf.waehle(o.schluessel()),
  };
}

const tippFeld = (t) => { const tag = String(t?.tagName ?? '').toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  || t?.isContentEditable === true; };

/** The history key press: 'zurueck' (Ctrl+Z, Cmd+Z), 'vor' (Ctrl+Shift+Z, Ctrl+Y) or null. */
export function verlaufTaste(e) {
  if (!(e?.ctrlKey || e?.metaKey) || e.altKey) return null;
  const k = /^[a-z]$/i.test(String(e.key)) ? String(e.key).toLowerCase() : e.code === 'KeyZ' ? 'z' : e.code === 'KeyY' ? 'y' : '';
  if (k === 'z') return e.shiftKey ? 'vor' : 'zurueck';
  if (k === 'y' && !e.shiftKey) return 'vor';
  return null;
}

/**
 * Binds Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y on the face `wurzel`. Never inside a text field, and only while `opt.bereit(aktion)` says there is something to do
 * (REC lit or an empty history lets the key through untouched). A handled key goes no further, so a page shortcut of the project undo does not fire twice.
 * `opt`: { bereit(aktion) -> boolean, zurueck(), vor(), aus?() -> boolean (the shortcut stands down, e.g. the project undo owns it) }.
 */
export function verlaufTasten(wurzel, opt) {
  wurzel.addEventListener('keydown', (e) => {
    const aktion = verlaufTaste(e);
    if (!aktion || tippFeld(e.target) || opt.aus?.() || !opt.bereit(aktion)) return;
    e.preventDefault?.(); e.stopPropagation?.();
    if (aktion === 'zurueck') opt.zurueck(); else opt.vor();
  });
}
