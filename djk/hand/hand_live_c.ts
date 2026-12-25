// Wave 22 lane C: helpers of the live hand that hand_live.ts calls (several regler moves in one call, the full stop of stille, warte until a bar).
import { vorabLauteste, nachLauteste } from './hand_klingt.ts';
import { bricheAlleRampen } from './hand_machine.ts';
import { stopVoice } from './hand_voice_box.ts';
import { type Json, http, AUFRUF, lageForm, proTaktVon, FEHL_STATUS, WARTE_FRIST_MAX_MS, PLACE_STRIPS, STUDIO_STREAMS } from './hand_core.ts';

const isObj = (x: unknown): x is Json => x !== null && typeof x === 'object' && !Array.isArray(x);
const ungueltig = (text: string) => ({ code: 400, j: { fehler: 'argument_ungueltig', text } });
export const GRIFFE_MAX = 8;

// A move failed when the page refused it (HTTP 4xx/5xx) or the core receipt says refused, cancelled or late-dropped.
const gescheitert = (r: { code: number; j: Json }): boolean => r.code >= 400 || FEHL_STATUS.has(Number((r.j.quittung as { status?: number } | null | undefined)?.status));

// regler {griffe: [{pfad, nach, takte?, ab?, form?}, ...]}: the moves go out together (one HTTP call each, all started at once), so they land on the same bar line.
export async function reglerGriffe(p: Json): Promise<{ code: number; j: Json }> {
  const liste = p.griffe;
  if (!Array.isArray(liste) || liste.length < 1 || liste.length > GRIFFE_MAX) return ungueltig(`griffe: a list of 1..${GRIFFE_MAX} moves {pfad, nach, takte?, ab?, form?}`);
  if (p.pfad !== undefined || p.nach !== undefined || p.takte !== undefined || p.ab !== undefined || p.form !== undefined || p.hold_beats !== undefined) {
    return ungueltig('griffe: give either griffe or a single move (pfad, nach, ...), not both');
  }
  for (const [i, g] of liste.entries()) {
    if (!isObj(g) || typeof g.pfad !== 'string' || g.pfad === '' || typeof g.nach !== 'number') return ungueltig(`griffe[${i}]: pfad (text) and nach (number) are needed`);
    const fremd = Object.keys(g).filter((k) => !['pfad', 'nach', 'takte', 'ab', 'form'].includes(k));
    if (fremd.length) return ungueltig(`griffe[${i}]: unknown field ${fremd.join(', ')} (allowed: pfad, nach, takte, ab, form)`);
  }
  // Every move is its own write for the rate limit: each request carries its own call id (else the bucket would count the whole call once).
  const aufruf = AUFRUF.getStore();
  const sende = (g: Json, i: number) => (aufruf ? AUFRUF.run({ ...aufruf, aufruf: `${aufruf.aufruf}#${i}` }, () => http('POST', '/regler', g)) : http('POST', '/regler', g));
  const vor = await Promise.all((liste as Json[]).map(vorabLauteste));
  const antworten = await Promise.all((liste as Json[]).map((g, i) => sende(g, i).catch((e: Error) => ({ code: 502, j: { fehler: 'seite_nicht_erreichbar', text: e.message } as Json }))));
  const lauteste = await nachLauteste(antworten.map((r, i) => ({ v: vor[i], r })));   // the raises of one call share one level read (N2)
  const griffe = antworten.map((r, i) => ({ ...r.j, pfad: (liste as Json[])[i].pfad, code: r.code, ok: !gescheitert(r), ...(lauteste[i] !== null ? { hinweise: [...(Array.isArray(r.j.hinweise) ? r.j.hinweise : []), lauteste[i]] } : {}) }));   // W28: the server's own hints stay
  const takte = new Set(griffe.map((g) => (g.felder as { ab_beat?: number } | undefined)?.ab_beat).filter((x) => typeof x === 'number'));
  const schlecht = griffe.filter((g) => !g.ok);
  const j: Json = { ok: schlecht.length === 0, griffe, gleicher_takt: takte.size <= 1 };
  if (schlecht.length === 0) return { code: 200, j };
  const grund = (g: Json) => `${String(g.pfad)}: ${String(g.fehler ?? (g.quittung as { grund?: string } | undefined)?.grund ?? `http ${String(g.code)}`)}`;
  return { code: Math.max(...schlecht.map((g) => (g.code as number) >= 400 ? g.code as number : 409)), j: { ...j, detail: { griffe }, fehler: 'teilweise', text: `${schlecht.length} of ${griffe.length} moves refused: ${schlecht.map(grund).join('; ')}` } };
}

// stille {alles: true}, before the first silence: my automation tracks end (abbrechen), else one starts a machine or writes a pattern again.
// Answers the tracks that ran, as entries of gestoppt, or why they could not be ended. A track of the human runs on and is named under nicht_gestoppt:
// it may start a machine or write a pattern again.
export async function spurenBeenden(): Promise<{ gestoppt: Json[]; nicht_gestoppt: Json[] }> {
  let spuren: Json[] = [];
  try {
    const r = await http('GET', '/spur');
    if (r.code === 200 && Array.isArray(r.j)) spuren = r.j as Json[];
  } catch { /* the abort below says whether they ended */ }
  const namen = (cypher: boolean): Json[] => spuren.filter((s) => (s.quelle === 'cypher') === cypher).map((s) => ({ art: 'spur', name: s.name }));
  const seine = namen(false).map((s) => ({ ...s, grund: 'nur_andreas' }));
  bricheAlleRampen();   // the machine ramps of this hand are not tracks of the server
  const r = await http('POST', '/abbruch', {}).catch((e: Error) => ({ code: 0, j: { fehler: e.message } as Json }));
  const wartend = await wartendeStarts();   // now, not behind the streams: such a start can lie a beat ahead
  return r.code === 200 ? { gestoppt: [...namen(true), ...wartend.gestoppt], nicht_gestoppt: [...seine, ...wartend.nicht_gestoppt] }
    : { gestoppt: wartend.gestoppt, nicht_gestoppt: [{ art: 'spur', grund: String(r.j.fehler ?? `http ${r.code}`) }, ...seine, ...wartend.nicht_gestoppt] };
}

// machines that play nothing yet but wait for a start: the stop takes the place of that start (the core holds one launch per track)
async function wartendeStarts(): Promise<{ gestoppt: Json[]; nicht_gestoppt: Json[] }> {
  const gestoppt: Json[] = [], nicht_gestoppt: Json[] = [];
  const stand = await http('GET', '/maschine/stand').then((r) => (r.code === 200 ? r.j : null), () => null);
  await Promise.all(Object.entries(stand ?? {}).map(async ([platz, e]) => {
    const spuren = (e as { spuren?: { lauf?: { muster?: number | null; wartend?: { muster: number | null } | null } }[] } | null)?.spuren ?? [];
    if (spuren.some((s) => s.lauf?.muster != null) || !spuren.some((s) => s.lauf?.wartend?.muster != null)) return;
    const r = await http('POST', '/maschine/stopp', { platz: Number(platz) }).catch((x: Error) => ({ code: 0, j: { fehler: x.message } as Json }));
    if (r.code < 400 && r.code > 0) gestoppt.push({ art: 'maschine', nr: Number(platz) });
    else nicht_gestoppt.push({ art: 'maschine', nr: Number(platz), grund: String(r.j.fehler ?? `http ${r.code}`) });
  }));
  return { gestoppt, nicht_gestoppt };
}

// stille {alles: true}: after the strudel silence, stop what the hand may stop (running track decks, groove machines, the loop player, the transport that
// plays SEQ decks and jam tracks) and report the master level. A transport the person started is refused by the page: that goes to nicht_gestoppt.
export async function stilleAlles(): Promise<{ gestoppt: Json[]; nicht_gestoppt: Json[]; master_pegel: unknown }> {
  const lies = async (pfad: string): Promise<Json | null> => { try { const r = await http('GET', pfad); return r.code === 200 ? r.j : null; } catch { return null; } };
  const [lage, maschinen, loopdecks] = await Promise.all([lies('/lage'), lies('/maschine/stand'), lies('/loopdeck/stand')]);
  const ziele: { art: string; nr?: number; pfad: string; koerper: Json }[] = [];
  for (const d of (Array.isArray(lage?.decks) ? lage.decks : []) as Json[]) if (Number(d.status) >= 2) ziele.push({ art: 'deck', nr: Number(d.deck), pfad: '/deck/stopp', koerper: { deck: Number(d.deck) } });
  for (const [platz, e] of Object.entries(maschinen ?? {})) {
    // a start that only waits counts: the core holds one launch per track, so the stop takes its place
    const spielt = (e as { spuren?: { lauf?: { muster?: number | null; wartend?: { muster: number | null } | null } }[] } | null)?.spuren
      ?.some((s) => s.lauf?.muster != null || s.lauf?.wartend?.muster != null);
    if (spielt) ziele.push({ art: 'maschine', nr: Number(platz), pfad: '/maschine/stopp', koerper: { platz: Number(platz) } });
  }
  const spielt = ((loopdecks?.player as { tracks?: { lauf?: { zelle?: number | null; wartend?: { zelle?: number | null } | null } }[] } | null | undefined)?.tracks ?? [])
      .some((s) => s.lauf?.zelle != null || s.lauf?.wartend?.zelle != null);   // a start that waits for its bar sounds unless it is stopped too
  if (spielt) ziele.push({ art: 'loopdeck', pfad: '/loopdeck/stopp', koerper: {} });   // no address: every track of the player
  // The project transport is listed under gestoppt only when it ran: kern.status of GET /proj/aktuell?noten=zahl (the narrow ?nur=rev view carries no kern) is 0 stopped, 1 waiting for its downbeat, 2 playing.
  // A stopped transport gets no stop (it would answer ok and read like a stop). A state that cannot be read (no project, no core pair yet) keeps the stop,
  // as before: the page answers kein_projekt then, which is no failure.
  const transportStatus = ((await lies('/proj/aktuell?noten=zahl'))?.kern as { status?: number | null } | undefined)?.status;
  if (transportStatus !== 0) ziele.push({ art: 'transport', pfad: '/proj/transport', koerper: { aktion: 'stopp' } });
  const gestoppt: Json[] = [], nicht_gestoppt: Json[] = [];
  await Promise.all(ziele.map(async (z) => {
    const r = await http('POST', z.pfad, z.koerper).catch((e: Error) => ({ code: 0, j: { fehler: e.message } as Json }));
    const kopf = { art: z.art, ...(z.nr !== undefined ? { nr: z.nr } : {}) };
    // no project open is no failure of the transport stop: there is nothing of it to stop
    if (r.code < 400 && !FEHL_STATUS.has(Number((r.j.quittung as { status?: number } | null | undefined)?.status))) gestoppt.push(kopf);
    else if (!(z.art === 'transport' && r.j.fehler === 'kein_projekt')) nicht_gestoppt.push({ ...kopf, grund: String(r.j.fehler ?? `http ${r.code}`) });
  }));
  const nach = await lies('/lage');
  return { gestoppt, nicht_gestoppt, master_pegel: (nach?.regler as Json | undefined)?.['master/pegel'] ?? null };
}

// stille over a stream whose AUTO is off: the page refuses the write (auto_aus) and the pattern of that stream plays on. The answer must say which
// stream that is, whether it still plays a pattern, and what is left to the agent: the container strip that carries the Strudel module can be closed
// (the three studio streams 1..3 run through it; a Baukasten stream has no such strip), and only the human gives the stream back.
export async function stilleGesperrt(stroeme: number[]): Promise<{ gesperrt: Json[]; text: string }> {
  let lage: Json | null = null;
  try { const r = await http('GET', '/lage'); lage = r.code === 200 ? r.j : null; } catch { /* the answer then says what it does not know */ }
  const kurz = new Map<number, string>();
  for (const s of ((lage?.studio as { stroeme?: Json[] } | undefined)?.stroeme ?? [])) if (typeof s.text_kurz === 'string') kurz.set(Number(s.strom), s.text_kurz);
  const streifen = (Array.isArray(lage?.plaetze) ? lage.plaetze as (Json | null)[] : []).flatMap((pl, i) => (pl?.typ === 'strudel' && PLACE_STRIPS[i] ? [PLACE_STRIPS[i]] : []));
  const gesperrt = stroeme.map((strom) => {
    const muster = kurz.get(strom) ?? null;
    const spielt = muster === null ? null : !['', 'silence'].includes(muster.trim());
    return { strom, muster, spielt, ...(STUDIO_STREAMS.includes(strom) && streifen.length ? { streifen } : {}) };
  });
  const laut = gesperrt.filter((g) => g.spielt !== false);
  const wo = (l: Json[]) => `stream${l.length === 1 ? '' : 's'} ${l.map((g) => String(g.strom)).join(', ')}`;
  if (laut.length === 0) return { gesperrt, text: `AUTO is off on ${wo(gesperrt)}, but the pattern there is silence already: nothing of it sounds.` };
  const zu = [...new Set(laut.flatMap((g) => (g.streifen as string[] | undefined) ?? []))];
  const ohne = laut.filter((g) => !g.streifen);
  return { gesperrt, text: `AUTO is off on ${wo(laut)}: the pattern there is unchanged and plays on, and no tool can change it or move its erz fader. `
    + (zu.length ? `To make it inaudible now, close the container strip that carries the Strudel module: regler ${zu.map((s) => `${s}/fader`).join(', ')} to -200 (that strip also carries the other studio streams). ` : '')
    + (ohne.length ? `${wo(ohne)[0].toUpperCase()}${wo(ohne).slice(1)} ${ohne.length === 1 ? 'has' : 'have'} no strip I can close. ` : '')
    + 'Then tell the human which stream it is: only the AUTO button of that stream on the studio page gives it back.' };
}

// stille without alles leaves the automation tracks running: the ones that still write a pattern over this silence, with the bar and how to end them.
async function schreibtWieder(): Promise<Json[]> {
  try {
    const [r, l] = await Promise.all([http('GET', '/spur'), http('GET', '/lage')]);
    const beat = (l.j.uhr as { beat?: number } | undefined)?.beat ?? 0, proTakt = proTaktVon(l.j);
    return (Array.isArray(r.j) ? r.j as Json[] : []).flatMap((s) => {
      const schleife = Number(s.schleife_takte ?? 0) * proTakt;
      const starts = ((s.fahrten ?? []) as Json[]).filter((f) => String(f.ziel).startsWith('strom:')).map((f) => {
        const start = Number(s.anker_beat) + (Number(f.ab_takt) - 1) * proTakt;
        return start > beat ? start : schleife ? start + schleife : null;
      }).filter((x): x is number => x !== null);
      if (!starts.length) return [];
      const takt = Math.floor(Math.min(...starts) / proTakt) + 1, name = String(s.name);
      const ende = s.quelle === 'cypher' ? `spur_stopp {name: "${name}"} or stille {alles: true} ends it` : "it is the human's track";
      return [{ name, quelle: s.quelle, takt, text: `track ${name} writes a pattern again at bar ${takt}: ${ende}` }];
    });
  } catch { return []; }   // the silence itself is done; this is a hint
}

// The answer of stille: the streams, the snapshot, with alles what was stopped, and for streams with AUTO off what stilleGesperrt found.
// A refused stream makes the call an error, and the error form of the hand keeps only fehler, text and detail: what the agent needs goes there.
export async function stilleAntwort(code: number, stroeme: Json[], sicherung: Json | string, fehler: string[], spuren: Awaited<ReturnType<typeof spurenBeenden>> | null): Promise<{ code: number; j: Json }> {
  const rest = spuren ? await stilleAlles() : null;
  const stimme: Json[] = spuren && stopVoice() ? [{ art: 'stimme' }] : [];   // my spoken clips are part of "everything"
  const mehr = spuren && rest ? { ...rest, gestoppt: [...spuren.gestoppt, ...rest.gestoppt, ...stimme], nicht_gestoppt: [...spuren.nicht_gestoppt, ...rest.nicht_gestoppt] } : {};
  const zu = stroeme.filter((s) => s.fehler === 'auto_aus').map((s) => s.strom as number);
  const sperre = zu.length ? await stilleGesperrt(zu) : null;
  const wieder = spuren ? [] : await schreibtWieder();
  const detail = fehler.length ? { detail: { ...(sperre ? { gesperrt: sperre.gesperrt } : {}), ...mehr, ...(wieder.length ? { writes_again: wieder } : {}) } } : {};
  return { code, j: { stroeme, szene_vorher: sicherung, ...mehr, ...(wieder.length ? { writes_again: wieder } : {}),...(fehler.length ? { fehler: 'teilweise: ' + fehler.join('; ') } : {}), ...(sperre ? { text: sperre.text } : {}), ...detail } };
}

export const WARTE_TAKTE_MAX = 64;
export const BIS_TAKT_VORAUS_MAX = 128;

// warte {bis_takt: N}: wait until the master clock reaches the start of absolute bar N (bars count from 1, the meter of lage). A bar that has begun already
// answers at once with grund "schon_da". Answer {grund: "takt", takt_ziel, ...lage}. The deadline is the remaining time at 60 BPM plus 10 s, capped.
export async function warteBis(p: Json): Promise<{ code: number; j: Json }> {
  const n = p.bis_takt;
  if (p.takte !== undefined) return { code: 400, j: { fehler: 'bis_takt', text: 'bis_takt and takte exclude each other' } };
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1) return { code: 400, j: { fehler: 'bis_takt', text: 'bis_takt: an absolute bar, integer from 1 (bar 1 starts at beat 0)' } };
  const l0 = await http('GET', '/lage');
  const beat0 = (l0.j as { uhr?: { beat?: number } }).uhr?.beat;
  if (typeof beat0 !== 'number') return { code: l0.code >= 400 ? l0.code : 502, j: { fehler: 'keine_uhr', text: 'GET /lage carries no master clock beat', lage: l0.j } };
  const proTakt = proTaktVon(l0.j);
  const ziel = (n - 1) * proTakt;
  const mit = (l: { code: number; j: Json }, grund: string) => { const f = lageForm(l, p); return f.code === 200 ? { code: 200, j: { grund, takt_ziel: n, ...f.j } } : f; };
  if (beat0 >= ziel) return mit(l0, 'schon_da');
  if (ziel - beat0 > BIS_TAKT_VORAUS_MAX * proTakt) {
    return { code: 400, j: { fehler: 'bis_takt', text: `bis_takt ${n} is more than ${BIS_TAKT_VORAUS_MAX} bars ahead of the clock (bar ${Math.floor(beat0 / proTakt) + 1}); wait in steps` } };
  }
  const t0 = Date.now(), fristMs = Math.min(WARTE_FRIST_MAX_MS, (ziel - beat0) * 1000 + 10_000);
  for (;;) {
    const l = await http('GET', '/lage');
    if ((l.j as { uhr?: { beat?: number } }).uhr?.beat! >= ziel) return mit(l, 'takt');
    if (Date.now() - t0 > fristMs) return { code: 504, j: { fehler: 'warte_frist', text: `the master clock did not reach bar ${n} (beat ${ziel}) within ${Math.round(fristMs / 1000)} s (clock stopped?)`, lage: l.j } };
    await new Promise((r) => setTimeout(r, 100));
  }
}
