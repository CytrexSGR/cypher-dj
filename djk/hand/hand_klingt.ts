// Wave 26 lane KLINGT: answers that say what was measured. `pegel` in a silent studio (N3), the level of a stream after a pattern write (N1) and the
// loudest-channel hint after a fader raise (N2). All of it is built from routes the page server already has (/pegel, /lage, /graphen, /proj/aktuell).
import { type Json, http, isObj, proTaktVon, PLACE_STRIPS, PLACE_LETTERS, PLACES } from './hand_core.ts';
import { masterStillZu, ringZusatz } from './hand_signal.ts';
import { streifenZuHinweis } from './hand_ueberblick.ts';

export const STILL_DB = -90;   // a channel at or below this reads as silence (the line pegel nur_hoerbar draws)

// The sentence for streams whose Baukasten graph was not computed in time (graph_late_blocks of a strom/<n> channel), or null.
export function graphLateText(kanaele: Json, sek: number): string | null {
  const late = Object.entries(kanaele)
    .map(([k, v]) => [k, Number((v as { graph_late_blocks?: number } | null)?.graph_late_blocks ?? 0)] as const)
    .filter(([, n]) => n > 0);
  if (late.length === 0) return null;
  return `graph overload: ${late.map(([k, n]) => `${k} was silent for ${n} audio blocks`).join(', ')} in the last ${String(sek)} s because its graph was not computed in time `
    + '(too many or too heavy instrument graphs at once; the mix itself keeps running). Put a lighter graph on a stream or take a graph off (tool graph).';
}

// pegel: the page server's answer, with nur_hoerbar the silent channels dropped. A studio where nothing plays must not read like a dead one:
// still true, how many channels exist, and one sentence. A level route that reports no channel at all is a different case (no data, not a silent studio).
export async function pegelAntwort(p: Json): Promise<{ code: number; j: Json }> {
  const sek = p.sek ?? 3;
  const r = await http('GET', `/pegel?sek=${sek}`);
  const k = r.j.kanaele;
  const master = r.code === 200 && isObj(k) ? await masterStillZu(k) : null;   // W28 S4: a silent master over a loud group
  const late = r.code === 200 && isObj(k) ? graphLateText(k, Number(sek)) : null;
  const satz = [master, late].filter((x) => x !== null).join(' ') || null;
  if (satz !== null && p.nur_hoerbar !== true) return { code: r.code, j: { ...r.j, text: satz } };
  if (p.nur_hoerbar !== true || r.code !== 200 || !isObj(k)) return r;
  const alle = Object.entries(k);
  const hoerbar = alle.filter(([, v]) => !(Number((v as { max_db?: number } | null)?.max_db) <= STILL_DB));
  const j: Json = { ...r.j, kanaele: Object.fromEntries(hoerbar), kanaele_gesamt: alle.length, ...(satz !== null ? { text: satz } : {}) };
  if (alle.length === 0) {
    return { code: r.code, j: { ...j, keine_daten: true, text: `no channel has reported a level in the last ${String(sek)} s: this is not a silent studio, the level route has no data. Check lage (is the core running, is the clock moving?) before you trust it` } };
  }
  if (hoerbar.length === 0) return { code: r.code, j: { ...j, still: true, text: `all ${alle.length} channels are silent: the studio runs, nothing plays` + (late !== null ? `. ${late}` : '') } };
  return { code: r.code, j };
}

// ---- N2: the loudest-channel hint after a fader raise (regler) ----
// A raise of a stream fader (erz/<n>/fader) or a container fader (deck|pad/<n>/fader) is read once after it took effect. The hint says when the raised
// channel is now the loudest one by LAUTESTE_DB or more: "more" of one part does not mean above everything else. Nothing is read for a ramp, a lowering,
// a value that did not change or a path that is no fader; a failing read never fails the write.
const LAUTESTE_DB = 3;
const FADER = /^(?:erz\/(\d+)|((?:deck|pad)\/\d+))\/fader$/;
const KEIN_KANAL = /^(?:master|pm|cue|strom\/|erz\/|grp\/|ret\/)/;   // sums, returns and the stream outputs BEFORE their fader are not "a channel next to this one"
const rund = (x: number): number => Math.round(x * 10) / 10;
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

export interface Vorab { kanal: string; name: string; beat: number; bpm: number; t: number }
type Antwort = { code: number; j: Json };

// Before the write: is this a raise of a fader whose level can be read afterwards? The old value and the clock come from /lage, the track of a stream from
// the open project (the level after the fader is the track spur/<k>); a stream without a track has no measurable post-fader channel.
export async function vorabLauteste(p: Json): Promise<Vorab | null> {
  try {
    const m = typeof p.pfad === 'string' ? FADER.exec(p.pfad) : null;
    if (m === null || !zahl(p.nach) || (p.takte !== undefined && p.takte !== 0)) return null;
    const strom = m[1] !== undefined ? Number(m[1]) : null;
    const [lage, proj] = await Promise.all([http('GET', '/lage'), strom !== null ? http('GET', '/proj/aktuell?noten=zahl') : Promise.resolve(null)]);
    const alt = isObj(lage.j.regler) ? lage.j.regler[p.pfad as string] : undefined;
    if (lage.code !== 200 || !zahl(alt) || !(p.nach > alt)) return null;
    let kanal = m[2] ?? '';
    if (strom !== null) {
      const spuren = isObj(proj?.j.projekt) && Array.isArray(proj.j.projekt.spuren) ? proj.j.projekt.spuren : [];
      const s = spuren.find((x) => isObj(x) && x.art === 'strom' && x.strom === strom);
      if (!isObj(s) || !zahl(s.nr)) return null;
      kanal = `spur/${s.nr}`;
    }
    const uhr = isObj(lage.j.uhr) ? lage.j.uhr : {};
    return { kanal, name: strom !== null ? `stream ${strom}` : kanal, beat: zahl(uhr.beat) ? uhr.beat : 0, bpm: zahl(uhr.bpm) && uhr.bpm > 0 ? uhr.bpm : 0, t: Date.now() };
  } catch { return null; }
}

// After the writes: wait until the latest fader moved (ab_beat plus half a beat, at most 3 s), read pegel once, one hint (or null) per entry.
export async function nachLauteste(eintraege: { v: Vorab | null; r: Antwort }[]): Promise<(string | null)[]> {
  const aus: (string | null)[] = eintraege.map(() => null);
  try {
    const da = eintraege.flatMap((e, i) => (e.v !== null && e.r.code === 200 ? [{ v: e.v, i, ab: (e.r.j.felder as { ab_beat?: number } | undefined)?.ab_beat }] : []));
    if (da.length === 0) return aus;
    const warte = Math.max(...da.map(({ v, ab }) => (v.bpm > 0 && zahl(ab) ? ((ab + 0.5 - v.beat) * 60_000) / v.bpm - (Date.now() - v.t) : 500)));
    await new Promise((ok) => setTimeout(ok, Math.min(3000, Math.max(0, warte))));
    const r = await http('GET', '/pegel?sek=1');
    if (r.code !== 200 || !isObj(r.j.kanaele)) return aus;
    const db = (k: string): number | null => { const v = (r.j.kanaele as Json)[k]; return isObj(v) && zahl(v.max_db) ? v.max_db : null; };
    for (const { v, i } of da) {
      const eigen = db(v.kanal);
      if (eigen === null || eigen <= STILL_DB) continue;
      const andere = Object.keys(r.j.kanaele as Json).filter((k) => k !== v.kanal && !KEIN_KANAL.test(k)).map((k) => ({ k, d: db(k) }))
        .filter((x): x is { k: string; d: number } => x.d !== null && x.d > STILL_DB).sort((a, b) => b.d - a.d);
      if (andere.length === 0 || eigen - andere[0].d < LAUTESTE_DB) continue;
      aus[i] = `${v.name} is now the loudest channel at ${rund(eigen)} dB, ${rund(eigen - andere[0].d)} dB above the next (${andere[0].k} at ${rund(andere[0].d)} dB): "more" of one part does not mean above everything else`;
    }
  } catch { /* the hint is a courtesy: the write stands */ }
  return aus;
}

// regler {pfad, nach}: the write as it is, plus the hint in hinweise when there is one.
export async function reglerEinzeln(p: Json): Promise<Antwort> {
  const v = await vorabLauteste(p);
  const r = await http('POST', '/regler', p);
  if (v === null) return r;
  const [h] = await nachLauteste([{ v, r }]);
  return h === null ? r : { code: r.code, j: { ...r.j, hinweise: [...(Array.isArray(r.j.hinweise) ? r.j.hinweise : []), h] } };
}

// ---- N1: `klingt` in the single stream write of strudel ----
// The page server answers ok as soon as the pattern compiled and is written. That is not a sound: three parts in a row were announced and never heard.
// The hand therefore waits until the new pattern has played (the switch bar, then a window of whole seconds, 3 s in all) and reads the stream.
// The wait is in the hand: the page server's answer is not delayed for other clients. Nothing here changes the write; a failing read says ungeprueft.
const FADER_ZU_DB = -60;   // a fader at or below this holds the sound back (the same line as the overview)
const WARTE_MAX_MS = 3000;
const lies = async (pfad: string): Promise<Json | null> => { try { const r = await http('GET', pfad); return r.code === 200 && isObj(r.j) ? r.j : null; } catch { return null; } };

// The reason a stream stayed silent, from what the hand can read: who holds it, the fader, the signal before the fader, the sound source, the pattern.
// harmlos: the pattern itself is silent, nothing to repair.
async function stilleGrund(strom: number, code: string, lage: Json, spur: number | null, vor: number | null, sek: number): Promise<{ grund: string; pruefen?: string }> {
  const stroeme = isObj(lage.studio) && Array.isArray(lage.studio.stroeme) ? lage.studio.stroeme : [];
  if (stroeme.some((s) => isObj(s) && s.strom === strom && s.autonom === false)) return { grund: `AUTO is off for stream ${strom}: the human holds it`, pruefen: `AUTO of stream ${strom} (the human holds it)` };
  const fader = isObj(lage.regler) ? lage.regler[`erz/${strom}/fader`] : undefined;
  const hoert = vor !== null && vor > STILL_DB;
  if (zahl(fader) && fader <= FADER_ZU_DB) {
    return hoert
      ? { grund: `the fader is closed (erz/${strom}/fader at ${rund(fader)} dB) and the generator sounds at ${rund(vor)} dBFS before the fader: open the fader`, pruefen: `the fader erz/${strom}/fader (${rund(fader)} dB), the generator sounds at ${rund(vor)} dBFS before it` }
      : { grund: `the fader is closed (erz/${strom}/fader at ${rund(fader)} dB) and nothing arrives before the fader either`, pruefen: `the fader erz/${strom}/fader (${rund(fader)} dB) and the instrument: nothing arrives before the fader either` };
  }
  if (hoert && spur !== null) {   // here the level after the fader is known to be silent
    return { grund: `the generator sounds at ${rund(vor)} dBFS before the fader but nothing arrives on spur/${spur}`, pruefen: `the strom track spur/${spur} (muted, fader down or no content)` };
  }
  const [graphen, muster] = await Promise.all([lies('/graphen'), lies(`/strudel?strom=${strom}`)]);
  const graph = isObj(graphen?.geladen) ? graphen.geladen[`erz/${strom}`] : undefined;
  if (graphen !== null && muster !== null && !graph && !(typeof muster.ziel === 'string' && muster.ziel !== '')) {
    return { grund: `stream ${strom} has no instrument: no graph is loaded on erz/${strom} and no generator reports a target`, pruefen: `the instrument of stream ${strom} (load a graph or a kit first)` };
  }
  try {
    const e = await http('POST', '/strudel/ereignisse', { text: code, takte: 1 });
    if (e.code === 200 && Array.isArray(e.j.ereignisse) && e.j.ereignisse.length === 0) return { grund: 'the pattern has no notes in its first bar: rests only' };
  } catch { /* the reason stays open */ }
  return { grund: `no level on stream ${strom} in the ${sek} s after the switch bar, although the fader is open and a sound source reports in; a note that starts later than that is not seen`, pruefen: `the pattern (does a note fall in the first ${sek} s?), then the fader, the instrument and AUTO` };
}

// W31 G6 follow-up: the strip of the place that holds the stream is closed: the level read on the stream is not heard, whether the master is silent or
// plays something else. One plain sentence with the wording of `ueberblick` (streifenZuHinweis). The place is found from the stream's track: its group, up
// the nesting, to a place that holds it.
export function streifenZuSatz(strom: number, pegel: Json, lage: Json, projekt: Json | null): string | null {
  if (projekt === null || !Array.isArray(projekt.plaetze) || !isObj(lage.regler)) return null;
  const master = isObj(pegel.master) && zahl(pegel.master.max_db) ? pegel.master.max_db : null;
  const lead = master !== null && master <= STILL_DB ? 'the master is silent, so this level is not heard' : 'this stream is not heard on the master';
  const spur = Array.isArray(projekt.spuren) ? projekt.spuren.find((x) => isObj(x) && x.art === 'strom' && x.strom === strom) : undefined;
  const gruppen = Array.isArray(projekt.gruppen) ? projekt.gruppen.filter(isObj) : [];
  let id: unknown = isObj(spur) && isObj(spur.ausgang) && spur.ausgang.art === 'gruppe' ? spur.ausgang.id : undefined;
  for (let n = 0; n < 8 && typeof id === 'string'; n++) {
    const i = projekt.plaetze.findIndex((x) => isObj(x) && x.gruppe === id);
    if (i >= 0 && i < PLACES) {
      const db = lage.regler[`${PLACE_STRIPS[i]}/fader`];
      const typ = String((projekt.plaetze[i] as Json).typ);
      return zahl(db) && db <= FADER_ZU_DB ? `${lead}: ${streifenZuHinweis(PLACE_LETTERS[i], PLACE_STRIPS[i], typ, db)}` : null;
    }
    const g = gruppen.find((x) => x.id === id);
    id = g !== undefined && isObj(g.ausgang) ? g.ausgang.id : undefined;
  }
  return null;
}

// What the hand measured on stream `strom` after the write of `code`: {klingt, hinweis?}. Never throws.
export async function messeKlingt(strom: number, code: string): Promise<{ klingt: Json; hinweis?: string; mehr?: string[] }> {
  const ungeprueft = (grund: string) => ({ klingt: { strom, ungeprueft: true, grund } });
  try {
    const [lage, proj] = await Promise.all([lies('/lage'), lies('/proj/aktuell?noten=zahl')]);
    const tLage = Date.now();
    const uhr = lage !== null && isObj(lage.uhr) ? lage.uhr : null;
    if (lage === null || uhr === null || !zahl(uhr.beat) || !zahl(uhr.bpm) || uhr.bpm <= 0 || !zahl(uhr.naechster_takt)) return ungeprueft('the clock could not be read (lage has no uhr), so the switch bar is unknown');
    const proTakt = proTaktVon(lage), beatMs = 60_000 / uhr.bpm;
    const bisUmschalten = Math.max(0, (((uhr.naechster_takt - 1) * proTakt - uhr.beat) * 60_000) / uhr.bpm);
    // the window ends after whole seconds at the latest at 3 s in all, and covers at most one bar (one cycle of a pattern)
    const sek = Math.floor(Math.min(WARTE_MAX_MS - bisUmschalten, proTakt * beatMs) / 1000);
    if (sek < 1) return ungeprueft(`the pattern takes effect in ${rund(bisUmschalten / 1000)} s (one bar lasts ${rund((proTakt * beatMs) / 1000)} s): that does not fit the 3 s a write waits. Read pegel after the switch bar`);
    await new Promise((ok) => setTimeout(ok, Math.max(0, bisUmschalten + sek * 1000 - (Date.now() - tLage))));
    let pegel: Json | null = null;
    try { const r = await http('GET', `/pegel?sek=${sek}`); if (r.code === 200 && isObj(r.j.kanaele)) pegel = r.j.kanaele; } catch { /* below */ }
    if (pegel === null) return ungeprueft('the level read failed (pegel did not answer), so it is not known whether the stream sounds');
    const spuren = isObj(proj?.projekt) && Array.isArray(proj.projekt.spuren) ? proj.projekt.spuren : [];
    const s = spuren.find((x) => isObj(x) && x.art === 'strom' && x.strom === strom);
    const spur = isObj(s) && zahl(s.nr) ? s.nr : null;
    const db = (k: string): number | null => { const v = pegel[k]; return isObj(v) && zahl(v.max_db) ? v.max_db : null; };
    const nach = spur !== null ? db(`spur/${spur}`) : null, vor = db(`strom/${strom}`);
    const fader = isObj(lage.regler) ? lage.regler[`erz/${strom}/fader`] : undefined;
    const zu = zahl(fader) && fader <= FADER_ZU_DB;
    // W28 S2 and S3: what the level ring adds (the low end against the kick behind a closed fader with a sounding generator; the reason for a stream without a slot)
    const streifenSatz = streifenZuSatz(strom, pegel, lage, proj !== null && isObj(proj.projekt) ? proj.projekt : null);
    const mitRing = async (klingt: Json, hinweis: string | undefined, tiefNoetig: boolean) => {
      const z = await ringZusatz(strom, tiefNoetig, uhr.naechster_takt);
      return { klingt: { ...klingt, ...(streifenSatz !== null ? { streifen_zu: streifenSatz } : {}), ...(z.ring !== undefined ? { ring: z.ring } : {}), ...(z.tief !== undefined ? { tief: z.tief } : {}) },
        ...(hinweis !== undefined ? { hinweis } : {}), ...(z.satz !== undefined ? { mehr: [z.satz] } : {}) };
    };
    if (nach !== null && nach > STILL_DB && !zu) return mitRing({ strom, pegel_db: rund(nach) }, undefined, false);
    if (spur === null && vor !== null && vor > STILL_DB && !zu) return mitRing({ strom, pegel_db: rund(vor), vor_fader: true }, undefined, false);
    const g = await stilleGrund(strom, code, lage, spur, vor, sek);
    return mitRing({ strom, still: true, grund: g.grund }, g.pruefen !== undefined ? `this stream does not sound: do not announce it; check ${g.pruefen}` : undefined, zu && vor !== null && vor > STILL_DB);
  } catch (e) { return ungeprueft(`the measurement failed: ${e instanceof Error ? e.message : String(e)}`); }
}

// strudel {code, strom?, bezeichnung?, ohne_messung?}: the write as it was, then (default) the measurement. silence is not measured.
export async function strudelSchreiben(p: Json): Promise<Antwort> {
  const probe = p.pruefen === true || p.probe === true;   // the dry run: the page server evaluates and writes nothing, so there is nothing to measure
  const r = await http('POST', '/strudel', { text: p.code, strom: p.strom ?? 1, ...(p.bezeichnung !== undefined ? { bezeichnung: p.bezeichnung } : {}), ...(probe ? { pruefen: true } : {}) });
  if (r.code !== 200 || r.j.ok !== true || p.ohne_messung === true || probe || typeof p.code !== 'string' || p.code.trim() === 'silence') return r;
  const m = await messeKlingt(Number(p.strom ?? 1), p.code);
  const hinweise = [...(m.hinweis !== undefined ? [m.hinweis] : []), ...(m.mehr ?? []), ...(Array.isArray(r.j.hinweise) ? r.j.hinweise : [])];
  return { code: r.code, j: { ...r.j, ...(hinweise.length > 0 || Array.isArray(r.j.hinweise) ? { hinweise } : {}), klingt: m.klingt } };
}
