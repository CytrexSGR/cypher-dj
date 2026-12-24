// The tool `weiter` (voice journey plan 1, spec 3): one call = one move of the set journey. It picks the next unplayed set track that fits
// the running open deck, loads it on a free CLOSED deck, starts it on the next bar, hears 4 bars and sets the trim. It composes existing
// routes only. Its write set is closed: /mediathek/vorbereiten, /laden, /deck/start and /regler on the trim of the chosen place (`deck/1`, `deck/2`, `pad/1`, `pad/2`).
import { type Json, http, proTaktVon, type Werkzeug, PLACE_STRIPS, PLACE_NUMBERS, DECK_PLACE_PLAYERS, PLACE_NUMBERS_TO, isPlace, kindOfPlace, playerOfPlace } from './hand_core.ts';
import { pultPlayerNumbers } from '../contract/pult.ts';
import { vorbereitenWarten } from './hand_library.ts';
import { bewerte, type EnergieWunsch, type Merkmale } from '../ui/connection.ts';

interface Posten { id?: string; art?: string; material_id?: string; titel?: string; kuenstler?: string; bpm?: number | null; camelot?: string | null;
  energie?: number | null; genre?: string | null; status?: string; laden_mid?: string }
interface DeckZeile { deck: number; status?: number; material_id?: string; titel?: string; camelot?: string | null;
  takt_im_track?: number | null; offen?: boolean }
interface Lage { uhr?: { beat?: number; bpm?: number | null }; ki?: { gestoppt?: boolean }; decks?: DeckZeile[]; plaetze?: { typ?: string }[] | null }
export interface Bezug { deck: number; titel: string; merkmale: Merkmale; aus: 'set' | 'lage' }

const NICHT_SPIELBAR = new Set(['missing', 'kein_track', 'fehler']);
const BEREIT = 'ready';

// Process state (one Claude Code session = one hand process): ids played so far, the set of the last call, a call in flight.
const GESPIELT = new Set<string>();
let letztesSet: string | null = null;
let laeuft = false;

const schlaf = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const merkmaleVon = (p: Posten): Merkmale => ({ bpm: typeof p.bpm === 'number' ? p.bpm : null, camelot: p.camelot ?? null,
  energie: typeof p.energie === 'number' ? p.energie : null, genre: p.genre ?? null });
const laeuftDeck = (d: DeckZeile) => Number(d.status ?? 0) >= 2;

// Spec 3.2 without the route fallback: the running decks with an open channel, the newest (smallest takt_im_track) wins. Its features come from
// the set item whose laden_mid is the deck's material_id (aus 'set'); else only the camelot of the deck is known (aus 'lage').
export function bezugVon(lage: Lage, posten: Posten[]): Bezug | null {
  const offen = (lage.decks ?? []).filter((d) => laeuftDeck(d) && d.offen === true);
  if (!offen.length) return null;
  const d = offen.reduce((a, b) => (Number(b.takt_im_track ?? Infinity) < Number(a.takt_im_track ?? Infinity) ? b : a));
  const p = posten.find((x) => x.laden_mid !== undefined && x.laden_mid === d.material_id);
  if (p) return { deck: d.deck, titel: p.titel ?? d.titel ?? '', merkmale: merkmaleVon(p), aus: 'set' };
  return { deck: d.deck, titel: d.titel ?? '', merkmale: { bpm: null, camelot: d.camelot ?? null, energie: null, genre: null }, aus: 'lage' };
}

// Spec 3.3: track places only (no places info: decks 1 and 2); free = channel KNOWN closed (`offen === false`; a missing `offen` is unknown, not
// closed) and not running. Lowest number wins.
// W28 S8: the strip of a place comes from the table: places 3 and 4 are pad/1 and pad/2 (deck/3 and deck/4 do not exist as strips)
export const streifenVonPlatz = (n: number): string => PLACE_STRIPS[n - 1];
export type DeckFehler = { fehler: 'kein_freies_deck' | 'deck_nicht_frei' | 'deck_kein_track' | 'argument_ungueltig'; text: string; decks: Json[] };
export function freiesDeck(lage: Lage, wunsch?: number): { deck: number } | DeckFehler {
  const plaetze = lage.plaetze ?? null;
  const typ = (n: number) => (plaetze ? plaetze[n - 1]?.typ ?? 'leer' : kindOfPlace(n) === 'deck' ? 'track' : 'leer');
  const zeile = (n: number) => (lage.decks ?? []).find((d) => d.deck === n) ?? { deck: n };
  const hatPlayer = (n: number) => playerOfPlace(n) !== null;
  const frei = (n: number) => hatPlayer(n) && typ(n) === 'track' && zeile(n).offen === false && !laeuftDeck(zeile(n));
  const decks = pultPlayerNumbers.map((n) => ({ deck: n, typ: typ(n), offen: typeof zeile(n).offen === 'boolean' ? zeile(n).offen as boolean : null, laeuft: laeuftDeck(zeile(n)), titel: zeile(n).titel ?? '' }));
  if (wunsch !== undefined) {
    if (!isPlace(wunsch)) {
      return { fehler: 'argument_ungueltig', text: `deck ${wunsch}: there are only the places ${PLACE_NUMBERS_TO}`, decks };
    }
    if (frei(wunsch)) return { deck: wunsch };
    // one sentence per case: no track deck there (empty or another kind of place), or a track deck that is not free
    if (!hatPlayer(wunsch)) {
      return { fehler: 'deck_kein_track', decks, text: `place ${wunsch} has no player and so no track deck; weiter only loads a track deck` };
    }
    if (typ(wunsch) !== 'track') {
      const art = typ(wunsch);
      return { fehler: 'deck_kein_track', decks,
        text: art === 'leer' ? `place ${wunsch} is empty and has no track deck; weiter only loads a track deck`
          : `place ${wunsch} is a ${art} place, not a track deck; weiter only loads a track deck` };
    }
    const z = zeile(wunsch);
    const grund = [z.offen === true ? 'its channel is open' : '', laeuftDeck(z) ? 'it is running' : ''].filter(Boolean).join(' and ')
      || 'whether its channel is closed is not known';
    return { fehler: 'deck_nicht_frei', decks, text: `deck ${wunsch} is not free: ${grund}; weiter only loads a free closed deck` };
  }
  const n = PLACE_NUMBERS.find(frei);
  return n === undefined ? { fehler: 'kein_freies_deck', text: 'no free closed track deck', decks } : { deck: n };
}

// Spec 3.4: unplayed track items scored with `bewerte`; highest points win, ties by set order; no reference = first in set order.
export function waehlePosten(posten: Posten[], bezug: { merkmale: Merkmale } | null, gespielt: Set<string>, opt: { energie: EnergieWunsch; fenster: number; wahl?: string }):
  { posten: Posten; wahl: Json; rest: number; uebergangen: number }
  | { fehler: 'set_durch' | 'kein_anschluss' | 'wahl_unbekannt' | 'wahl_mehrdeutig'; rest: Json[]; uebergangen: number; treffer?: Json[] } {
  const uebergangen = posten.filter((p) => p.art !== 'track').length;
  const kandidaten = posten.filter((p) => p.art === 'track' && !NICHT_SPIELBAR.has(String(p.status))
    && !(p.laden_mid && gespielt.has(p.laden_mid)) && !(p.material_id && gespielt.has(p.material_id)));
  if (!kandidaten.length) return { fehler: 'set_durch', rest: [], uebergangen };
  if (opt.wahl) {
    // A named item (spec 3.1): case-insensitive substring of titel or kuenstler; one match is taken even outside the window.
    const nadel = opt.wahl.toLowerCase();
    const treffer = kandidaten.filter((p) => `${p.titel ?? ''}\n${p.kuenstler ?? ''}`.toLowerCase().includes(nadel));
    if (!treffer.length) return { fehler: 'wahl_unbekannt', rest: kandidaten.map((p) => ({ titel: p.titel, kuenstler: p.kuenstler })), uebergangen };
    if (treffer.length > 1) {
      return { fehler: 'wahl_mehrdeutig', rest: [], treffer: treffer.map((p) => ({ titel: p.titel, kuenstler: p.kuenstler })), uebergangen };
    }
    const b = bezug ? bewerte(bezug.merkmale, merkmaleVon(treffer[0]), opt) : null;
    return { posten: treffer[0], wahl: { grund: 'wahl', energie: opt.energie, punkte: b?.punkte ?? null, zug: b?.zug ?? null, gruende: b?.gruende ?? null },
      rest: kandidaten.length - 1, uebergangen };
  }
  if (!bezug) return { posten: kandidaten[0], wahl: { grund: 'eroeffnung', energie: opt.energie }, rest: kandidaten.length - 1, uebergangen };
  let beste: { p: Posten; b: NonNullable<ReturnType<typeof bewerte>> } | null = null;
  for (const p of kandidaten) {
    const b = bewerte(bezug.merkmale, merkmaleVon(p), opt);
    if (b && (!beste || b.punkte > beste.b.punkte)) beste = { p, b };
  }
  if (!beste) {
    const rest = kandidaten.map((p) => ({ titel: p.titel, bpm: p.bpm ?? null, camelot: p.camelot ?? null }));
    return { fehler: 'kein_anschluss', rest, uebergangen };
  }
  return { posten: beste.p, wahl: { grund: 'anschluss', energie: opt.energie, punkte: beste.b.punkte, zug: beste.b.zug, gruende: beste.b.gruende },
    rest: kandidaten.length - 1, uebergangen };
}

// A refusal in house form; `roh` carries every field through antwort() (it would drop decks, rest, geladen otherwise).
const abgelehnt = (fehler: string, text: string, extra: Json = {}, code = 409) => {
  const j: Json = { fehler, text, ...extra };
  return { code, j, roh: JSON.stringify(j) };
};

async function lauf(p: Json): Promise<{ code: number; j: Json; roh?: string }> {
  if (laeuft) return abgelehnt('beschaeftigt', 'another weiter call is still running in this hand process');
  laeuft = true;
  try { return await bewegung(p); } finally { laeuft = false; }
}

async function bewegung(p: Json): Promise<{ code: number; j: Json; roh?: string }> {
  const energie = (p.energie ?? 'halten') as EnergieWunsch;
  const fenster = typeof p.fenster === 'number' ? p.fenster : 6;
  // 1. state of the studio; Stop Cypher before anything else
  const l0 = await http('GET', '/lage');
  if (l0.code >= 400) return l0;
  const lage = l0.j as Lage;
  if (lage.ki?.gestoppt === true) return abgelehnt('ki_gestoppt', 'Stop Cypher is set; nothing was done');
  // played so far: every id on a deck now (also what Andreas loaded by hand)
  for (const d of lage.decks ?? []) if (d.material_id) GESPIELT.add(d.material_id);
  // 2. set, reference, deck, choice
  let slug = typeof p.set === 'string' ? p.set : letztesSet;
  if (!slug) {
    const sl = await http('GET', '/sammlungen?art=set');
    const liste = (Array.isArray(sl.j) ? sl.j : []) as { slug: string }[];
    if (sl.code >= 400) return sl;
    if (liste.length !== 1) return abgelehnt('set_fehlt', 'name the set (argument set)', { sets: liste.map((x) => x.slug) });
    slug = liste[0].slug;
  }
  const lies = async () => http('GET', `/sammlungen/${encodeURIComponent(slug!)}`);
  const sr = await lies();
  if (sr.code === 404) return abgelehnt('set_unbekannt', `there is no set named ${slug}; name an existing set (tool sets lists them)`, { set: slug }, 404);
  if (sr.code >= 400) return sr;
  letztesSet = slug;
  const posten = (sr.j.posten ?? []) as Posten[];
  let bezug = bezugVon(lage, posten);
  if (bezug && bezug.aus === 'lage' && DECK_PLACE_PLAYERS.includes(bezug.deck)) {
    // the running track is not in the set: its features from the anschluss route
    const a = await http('GET', `/mediathek/anschluss?deck=${bezug.deck}&limit=1`);
    const lf = a.code < 400 ? a.j.lauf as Json | undefined : undefined;
    if (lf) bezug = { ...bezug, merkmale: { bpm: typeof lf.bpm === 'number' ? lf.bpm : null, camelot: (lf.camelot as string | null) ?? bezug.merkmale.camelot,
      energie: typeof lf.energie === 'number' ? lf.energie : null, genre: (lf.genre as string | null) ?? null } };
  }
  const f = freiesDeck(lage, typeof p.deck === 'number' ? p.deck : undefined);
  if ('fehler' in f) return abgelehnt(f.fehler, f.text, { decks: f.decks }, f.fehler === 'argument_ungueltig' ? 400 : 409);
  const wahlText = typeof p.wahl === 'string' && p.wahl.trim() ? p.wahl.trim() : undefined;
  const w = waehlePosten(posten, bezug, GESPIELT, { energie, fenster, wahl: wahlText });
  if ('fehler' in w) {
    const text = { set_durch: 'every track of the set was played or cannot be played',
      kein_anschluss: 'no unplayed track fits the running one; retry with a wider fenster or name one with wahl',
      wahl_unbekannt: 'no unplayed track of the set matches wahl; rest lists the unplayed titles',
      wahl_mehrdeutig: 'wahl matches several unplayed tracks; name one more precisely' }[w.fehler];
    return abgelehnt(w.fehler, text, { rest: w.rest, uebergangen: w.uebergangen, ...(w.treffer ? { treffer: w.treffer } : {}) });
  }
  const deckNr = f.deck;
  let wahl = w.posten;
  // 3. not ready: the workshop first (same wait as the tool vorbereiten), then the set again for laden_mid
  let vorbereitet = false;
  if (wahl.status !== BEREIT || !wahl.laden_mid) {
    const v = await vorbereitenWarten(String(wahl.material_id));
    if (v.code >= 400) return abgelehnt('vorbereitung_fehler', String(v.j.text ?? v.j.fehler ?? `http ${v.code}`), { geladen: false }, v.code);
    if (v.j.status === 'laeuft') return abgelehnt('vorbereitung_laeuft', 'the workshop is still preparing the track; nothing was loaded', { geladen: false });
    if (v.j.status === 'fehler') return abgelehnt('vorbereitung_fehler', 'the workshop failed on the track; nothing was loaded', { geladen: false });
    vorbereitet = true;
    const s2 = await lies();
    const neu = s2.code < 400 ? ((s2.j.posten ?? []) as Posten[]).find((x) => x.id === wahl.id) : undefined;
    if (!neu?.laden_mid) return abgelehnt('vorbereitung_fehler', 'the track has no load id after the workshop; nothing was loaded', { geladen: false });
    wahl = neu;
  }
  const mid = String(wahl.laden_mid);
  // 4. the deck may have changed during the wait (workshop: up to 150 s): read it again right before the load
  const l1 = await http('GET', '/lage');
  if (l1.code >= 400) return l1;
  if ((l1.j as Lage).ki?.gestoppt === true) return abgelehnt('ki_gestoppt', 'Stop Cypher is set; nothing was loaded', { geladen: false });
  const f1 = freiesDeck(l1.j as Lage, deckNr);
  if ('fehler' in f1) return abgelehnt('deck_nicht_frei', `deck ${deckNr} is no longer free and closed; nothing was loaded`, { decks: f1.decks, geladen: false });
  // load, then wait until the deck holds it; the track counts as played only once the deck holds it
  const ld = await http('POST', '/laden', { deck: deckNr, material_id: mid });
  if (ld.code >= 400) return ld;
  const t1 = Date.now();
  for (;;) {
    const r = await http('GET', '/lage');
    if (((r.j as Lage).decks ?? []).find((d) => d.deck === deckNr)?.material_id === mid) { GESPIELT.add(mid); break; }
    if (Date.now() - t1 > 10_000) {
      return abgelehnt('laden_haengt', 'the load was sent but the deck does not hold the track yet; nothing was started', { geladen: true, deck: deckNr });
    }
    await schlaf(250);
  }
  // 5. start on the next bar (the server refuses an open deck for source cypher)
  const st = await http('POST', '/deck/start', { deck: deckNr, ab: 'takt' });
  const q = st.j.quittung as { status: number; grund?: string } | null | undefined;
  if (st.code >= 400 || (q && [4, 6, 7, 8].includes(q.status))) {
    return abgelehnt(String(st.j.fehler ?? q?.grund ?? 'start_abgelehnt'),
      String(st.j.text ?? 'the start was refused; the track stays loaded on the closed deck'),
      { geladen: true, deck: deckNr, quittung: q ?? undefined }, st.code >= 400 ? st.code : 409);
  }
  const abBeat = Number((st.j.felder as Json | undefined)?.ab_beat);
  // 6. wait 4 bars (16 beats at 4/4), bound by the clock; then hear
  let beat = NaN, bpm = NaN, ersteLesung: { beat: number; bpm: number; t: number } | null = null, proTakt = 4;
  const t2 = Date.now();
  for (;;) {
    const r = await http('GET', '/lage');
    const u = (r.j as Lage).uhr;
    beat = Number(u?.beat); bpm = Number(u?.bpm); proTakt = proTaktVon(r.j);
    if (!ersteLesung && Number.isFinite(beat) && Number.isFinite(bpm)) ersteLesung = { beat, bpm, t: Date.now() };
    if (Number.isFinite(beat) && beat >= abBeat + 4 * proTakt) break;
    const grenze = Number.isFinite(bpm) && bpm > 0 ? ((abBeat + 4 * proTakt - (ersteLesung?.beat ?? abBeat)) * 60_000) / bpm + 5000 : 30_000;
    if (Date.now() - t2 > grenze) {
      return abgelehnt('uhr_steht', 'the clock does not advance; the deck runs closed, nothing was stopped', { geladen: true, gestartet: true, deck: deckNr });
    }
    await schlaf(500);
  }
  const zeitMs = ersteLesung ? Math.round(ersteLesung.t + ((abBeat - ersteLesung.beat) * 60_000) / ersteLesung.bpm) : null;
  const h = await http('GET', `/hoeren?deck=${deckNr}&takte=4`);
  const v = (h.j.vergleich ?? {}) as Json;
  // 7. trim behind the closed fader: the only /regler this tool ever writes
  // The proposal was measured against a master without this deck; it holds only while the channel is still known closed. Read it again.
  let trim: number | null = null, trimAus: string | null = null;
  const trimHinweis = typeof v.trim_hinweis === 'string' ? v.trim_hinweis : undefined;   // W26 E6: the page cut the suggestion at +-9 dB and says so
  if (h.code < 400 && typeof v.trim_vorschlag_db === 'number' && v.trim_unbekannt !== true) {
    const l2 = await http('GET', '/lage');
    const z2 = l2.code < 400 ? ((l2.j as Lage).decks ?? []).find((d) => d.deck === deckNr) : undefined;
    if (z2?.offen !== false) trimAus = 'deck_nicht_geschlossen';
    else {
      const rg = await http('POST', '/regler', { pfad: streifenVonPlatz(deckNr) + '/trim', nach: v.trim_vorschlag_db });
      if (rg.code < 400) trim = v.trim_vorschlag_db;
    }
  }
  const urteil = h.code < 400 ? (h.j.urteil as string | undefined) ?? null : null;
  const takt = Math.floor(abBeat / proTakt) + 1;
  const gehoert = urteil ? `heard ${urteil}` : 'not heard';
  const andreas = `Deck ${deckNr} runs closed from bar ${takt}, ${gehoert}${trim !== null ? `, trim ${trim} dB` : trimAus ? ', trim left alone (channel not known closed)' : ''}. `
    + 'Yours: bring it in with fader or crossfader when you want it.';
  return { code: 200, j: { ok: true, set: slug, deck: deckNr,
    posten: { id: wahl.id, material_id: wahl.material_id, laden_mid: mid, titel: wahl.titel, kuenstler: wahl.kuenstler, bpm: wahl.bpm,
      camelot: wahl.camelot, energie: wahl.energie },
    wahl: w.wahl, bezug: bezug ? { deck: bezug.deck, titel: bezug.titel } : null, vorbereitet,
    start: { ab_beat: abBeat, takt, zeit_ms: zeitMs }, hoeren: { urteil, trim_db: trim, ...(trimAus ? { trim_aus: trimAus } : {}), ...(trimHinweis !== undefined && trim !== null ? { trim_hinweis: trimHinweis } : {}) }, rest: w.rest, uebergangen: w.uebergangen, andreas } };
}

export const WERKZEUGE_WEITER: Werkzeug[] = [
  { name: 'weiter', description: 'One move of the set journey by voice: picks the next unplayed track of the prepared set that fits the running open deck '
      + '(tempo, key, energy; energie halten, heben or senken), prepares it if needed, loads it on a free CLOSED deck, '
      + 'starts it on the next bar, waits 4 bars, '
      + 'hears it and sets the trim (only while the deck is still known closed). One call = one move. It never opens a channel, never stops a deck and never touches a deck that is open or running; '
      + 'the human brings the track in with his own hand. The answer says what was done (set, deck, track, start bar, hearing, trim) '
      + 'and `andreas` holds one sentence to say. `wahl` names one unplayed item (part of title or artist) instead of the ranking. '
      + 'Refusals: set_fehlt, set_unbekannt, ki_gestoppt, kein_freies_deck, deck_nicht_frei, deck_kein_track, argument_ungueltig (deck outside 1..4), set_durch, kein_anschluss, beschaeftigt, vorbereitung_laeuft, '
      + 'vorbereitung_fehler, laden_haengt, uhr_steht, wahl_unbekannt, wahl_mehrdeutig.',
    inputSchema: { type: 'object', properties: { set: { type: 'string', description: 'slug of the set; omitted: the set of the last call, or the only set' },
      energie: { type: 'string', enum: ['halten', 'heben', 'senken'] },
      wahl: { type: 'string', description: 'a named unplayed set track: case-insensitive part of title or artist; taken even outside the tempo window' },
      deck: { type: 'integer', enum: [...pultPlayerNumbers], description: 'target deck; must be free and closed' },
      fenster: { type: 'number', minimum: 1, maximum: 16, description: 'tempo window in percent, default 6' } } },
    lauf },
];
