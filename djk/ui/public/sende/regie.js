// Broadcast page director: pure cut logic, no DOM, no timers. The caller feeds events (eingang) and asks per frame (tick).
// Rules (plan 2026-12-13-sendeansicht.md, task S2):
//  - the highest `will` wins; a mounted scene is held >= 6 s (a drop or an ansage may cut after 3 s);
//  - a cut lands on the next bar line (uhr.takt changes), except the first frame and the pre-cut of an ansage;
//  - an ansage with in_takten pre-selects the scene for its ziel and cuts one beat before the announced bar;
//  - nothing new for 16 bars -> fall back to 'ruhe';
//  - the same scene with another target re-mounts only when held >= 6 s, else it updates in place.
export const HALTEN_MS = 6000;
export const HALTEN_KURZ_MS = 3000;
export const RUHE_TAKTE = 16;
export const RUHE_ID = 'ruhe';

const WORT_DROP = /\b(drop|break)\b/i;

export function takteProTakt(zustand) {
  const t = zustand?.uhr?.taktart;
  const n = Array.isArray(t) ? Number(t[0]) : Number(t);
  return Number.isFinite(n) && n > 0 ? n : 4;
}
// A drop/break word or an ansage with a ziel may cut after the short hold.
export function istKurz(e) {
  if (!e) return false;
  if (e.a === 'ansage') return !!(e.f?.ziel) || WORT_DROP.test(String(e.f?.text ?? ''));
  return WORT_DROP.test(String(e.f?.label ?? ''));
}
// Identity of the target of an event: the same scene with another key is "another target".
export function zielSchluessel(e) {
  const z = e?.f?.ziel;
  if (!z || typeof z !== 'object') return '';
  return ['strom', 'platz', 'spur', 'kanal', 'pfad', 'einheit'].map((k) => (z[k] === undefined ? '' : String(z[k]))).join('|');
}

export function erstelleRegie(szenen, opt = {}) {
  const halten = opt.haltenMs ?? HALTEN_MS, kurz = opt.haltenKurzMs ?? HALTEN_KURZ_MS, ruheTakte = opt.ruheTakte ?? RUHE_TAKTE;
  const liste = szenen.filter((s) => s && s.id !== RUHE_ID);
  const ruhe = szenen.find((s) => s && s.id === RUHE_ID) ?? null;
  const r = {
    aktuell: null,          // { szene, ereignis, schluessel, seit, kurz }
    kandidaten: [],         // waiting cuts: { szene, will, ereignis, kurz, schluessel, abBeat }
    letzteTakt: null,       // last bar seen (uhr.takt)
    letzteAktivitaet: null, // { beat, ms }
  };
  const beatJetzt = (z) => (Number.isFinite(z?.uhr?.beat) ? z.uhr.beat : null);
  const taktJetzt = (z) => {
    if (Number.isFinite(z?.uhr?.takt)) return z.uhr.takt;
    const b = beatJetzt(z); return b === null ? null : Math.floor(b / takteProTakt(z));
  };
  const haltezeit = (kand) => (kand.kurz ? kurz : halten);
  const gehalten = (jetzt, kand) => r.aktuell === null || r.aktuell.szene.id === RUHE_ID || jetzt - r.aktuell.seit >= haltezeit(kand);
  const bester = (liste2) => liste2.reduce((b, k) => (b === null || k.will >= b.will ? k : b), null);   // ties: the newer one

  function schneide(kand, jetzt) {
    r.aktuell = { szene: kand.szene, ereignis: kand.ereignis, schluessel: kand.schluessel, seit: jetzt, kurz: kand.kurz };
    r.kandidaten = [];
    return { aktion: 'schnitt', szene: kand.szene, ereignis: kand.ereignis, neu: true };
  }

  // An event arrives. Returns 'bleibt' (nothing to do or updated in place), 'vorgemerkt' (a cut waits) or 'ignoriert'.
  r.eingang = (e, z, jetzt) => {
    let b = null;
    for (const s of liste) {
      let w = 0;
      try { w = Number(s.will(e, z)) || 0; } catch { w = 0; }   // a broken scene never stops the director
      if (w > 0 && (b === null || w > b.will)) b = { szene: s, will: w };
    }
    if (b === null) return 'ignoriert';
    r.letzteAktivitaet = { beat: beatJetzt(z), ms: jetzt };
    const kand = { szene: b.szene, will: b.will, ereignis: e, kurz: istKurz(e), schluessel: zielSchluessel(e), abBeat: null };
    if (e.a === 'ansage' && Number(e.f?.in_takten) > 0) {
      const t = taktJetzt(z);
      if (t !== null) kand.abBeat = (t + Math.floor(Number(e.f.in_takten))) * takteProTakt(z) - 1;   // one beat before the announced bar
    }
    const a = r.aktuell;
    if (a && a.szene.id === kand.szene.id) {
      if (kand.schluessel === a.schluessel) return 'bleibt';    // same scene, same target: updates in place (the scene reads the store)
      if (jetzt - a.seit < halten) { a.schluessel = kand.schluessel; a.ereignis = e; return 'bleibt'; }   // held < 6 s: in place
    }
    r.kandidaten.push(kand);
    return 'vorgemerkt';
  };

  // Per frame. Returns null or { aktion: 'schnitt', szene, ereignis, neu }.
  r.tick = (z, jetzt) => {
    const takt = taktJetzt(z), beat = beatJetzt(z);
    const taktWechsel = takt !== null && r.letzteTakt !== null && takt !== r.letzteTakt;
    if (takt !== null) r.letzteTakt = takt;
    if (r.aktuell === null) {   // first frame: no waiting for a bar line
      const k = bester(r.kandidaten);
      if (k) return schneide(k, jetzt);
      return ruhe ? schneide({ szene: ruhe, ereignis: null, kurz: false, schluessel: '' }, jetzt) : null;
    }
    // pre-cut of an announced bar: not tied to the bar line
    const vor = bester(r.kandidaten.filter((k) => k.abBeat !== null && beat !== null && beat >= k.abBeat && gehalten(jetzt, k)));
    if (vor) return schneide(vor, jetzt);
    const keineUhr = takt === null;
    if (taktWechsel || keineUhr) {
      const frei = r.kandidaten.filter((k) => (k.abBeat === null || (beat !== null && beat >= k.abBeat)) && gehalten(jetzt, k));
      const k = bester(frei);
      if (k) return schneide(k, jetzt);
      // idle: nothing new for N bars
      if (ruhe && r.aktuell.szene.id !== RUHE_ID && r.kandidaten.length === 0 && leerlauf(z, jetzt)) {
        return schneide({ szene: ruhe, ereignis: null, kurz: false, schluessel: '' }, jetzt);
      }
    }
    return null;
  };
  function leerlauf(z, jetzt) {
    const l = r.letzteAktivitaet;
    if (!l) return jetzt - r.aktuell.seit >= ruheTakte * takteProTakt(z) * 60000 / 120;   // no event at all and no clock: judge by time at 120 bpm
    const beat = beatJetzt(z);
    if (beat !== null && l.beat !== null) return beat - l.beat >= ruheTakte * takteProTakt(z);
    return jetzt - l.ms >= ruheTakte * takteProTakt(z) * 60000 / Math.max(40, Number(z?.uhr?.bpm) || 120);
  }
  return r;
}
