// Wave 28 lane SIGNAL, the hand side: what the answers say about the level ring.
// S2: hearing before the master. `klingt` behind a closed fader with a sounding generator compares the low end of that stream with the stream that
//     carries the kick, from the ring before the fader (the comparison itself is `tiefVergleich` of mischung.ts).
// S3: a stream without a slot in the ring (stream 10 on a kern from before wave 28 K4) gets a plain reason where the ring was asked, so the answer
//     never ends in a bare 409. The reason is built only from the page server's own `kein_ring_kanal`, so it goes away when the kern writes the slot.
import { type Json, http, isObj, PLACE_STRIPS, PLACES, BK_STREAMS, orList } from './hand_core.ts';
import { OSZI_KANAELE } from '../ui/ear.ts';
import { STILL_RMS_DB, notenAusText, tiefVergleich, type NotenAus, type Rolle, type TaktEin } from './mischung.ts';

// The ring channels the tools accept: the list of the ring plus stream 10, which the page server names even where the kern has no slot for it.
export const RING_KANAELE: string[] = [...new Set([...Object.keys(OSZI_KANAELE), 'erz/10'])];

export const STARK_SUB_DB = -24;   // a sub band (30-90 Hz) mean at or above this is a strong low end (a kick or a bass sits around -15 to -20 dBFS)
const KICK_WORT = /\b(?:bd|kick|kik|bassdrum)\w*/i;
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const lies = async (pfad: string): Promise<Json | null> => { try { const r = await http('GET', pfad); return r.code === 200 && isObj(r.j) ? r.j : null; } catch { return null; } };

// The reason a channel cannot be read before its fader. `wo` is where the sentence stands: klingt answers the level after the fader itself.
export function keinSlotGrund(kanal: string, wo: 'klingt' | 'ring' = 'ring'): string {
  if (kanal !== 'erz/10') return `${kanal} is not written by this running kern (a kern from before that channel was added): restart the studio to get it`;
  const n = kanal.slice(4);
  return `${kanal} has no slot in the level ring of this kern: it cannot be read before its fader there (no grid verdict, no low end comparison). `
    + `What is read instead: the level after the fader (${wo === 'klingt' ? 'this answer, the track' : 'pegel spur/<k>, the track of the stream'}) and pegel strom/${n} before the fader.`;
}

const keinSlot = (r: { code: number; j: Json }): boolean => r.code === 409 && r.j.fehler === 'kein_ring_kanal';

// An answer of a ring route: a 409 kein_ring_kanal gets the plain reason (grund, and text because a tool error carries only that) next to the page server's own
// fields, every other answer stays as it is.
export function ringFehler(r: { code: number; j: Json }, kanal: string): { code: number; j: Json } {
  if (!keinSlot(r)) return r;
  const k = typeof r.j.kanal === 'string' ? r.j.kanal : kanal;
  const grund = keinSlotGrund(k);
  return { code: r.code, j: { ...r.j, kanal: k, grund, text: grund } };   // text is the field a tool error carries to the agent
}

// GET /ohr/takte for several channels. A channel without a slot is left out and named under `ohne` with its reason, the rest is read once more
// (at most once per channel); when nothing is left the answer is the plain 409 with the reason.
export async function ohrTakteOhneLuecken(namen: string[], takte: number): Promise<{ rr: { code: number; j: Json }; ohne: Record<string, string> }> {
  const ohne: Record<string, string> = {};
  let rest = [...namen];
  for (;;) {
    const rr = await http('GET', `/ohr/takte?kanaele=${rest.join(',')}&takte=${takte}`);
    if (!keinSlot(rr)) return { rr, ohne };
    const k = typeof rr.j.kanal === 'string' && rest.includes(rr.j.kanal) ? rr.j.kanal : null;
    if (k === null) return { rr: ringFehler(rr, rest[0]), ohne };
    ohne[k] = keinSlotGrund(k);
    rest = rest.filter((x) => x !== k);
    if (rest.length === 0) return { rr: ringFehler({ code: rr.code, j: { ...rr.j, kanal: k } }, k), ohne };
  }
}

// The stream that carries the kick, other than `ich`: a kit stream whose pattern writes a kick sound, or a Baukasten stream whose graph is named kick.
async function kickStrom(ich: number): Promise<number | null> {
  const kandidaten = [1, 5, 6, 7, 9, 10, 2, 3].filter((s) => s !== ich);
  const [graphen, ...muster] = await Promise.all([lies('/graphen'), ...kandidaten.map((s) => lies(`/strudel?strom=${s}`))]);
  const geladen = isObj(graphen?.geladen) ? graphen.geladen : {};
  for (const [i, s] of kandidaten.entries()) {
    const m = muster[i];
    const text = typeof m?.text === 'string' ? m.text.trim() : '';
    if (m === null || text === '' || /^silence\b/.test(text)) continue;
    const ziel = typeof m.ziel === 'string' ? m.ziel : '';
    const graph = typeof geladen[`erz/${s}`] === 'string' ? (geladen[`erz/${s}`] as string) : '';
    if (ziel.startsWith('kit:') && KICK_WORT.test(text)) return s;
    if (/kick/i.test(graph) || (ziel.startsWith('bk:') && /kick/i.test(ziel))) return s;
  }
  return null;
}

// S2: the low end of stream `strom` against the kick stream, read from the ring before the fader. null when no stream carries a kick.
// The ring holds whole bars only, so only bars numbered `abTakt` (the switch bar of the write) or later count for `strom`: older bars are the previous
// pattern, and a verdict from them would be given as the new part's.
export async function tiefGegenKick(strom: number, abTakt: number): Promise<{ tief: Json; satz?: string } | null> {
  const gegen = await kickStrom(strom);
  if (gegen === null) return null;
  const a = `erz/${strom}`, b = `erz/${gegen}`;
  const offen = (grund: string) => ({ tief: { gegen, ungeprueft: true, grund } });
  let r: { code: number; j: Json };
  try { r = await http('GET', `/ohr/takte?kanaele=${a},${b}&takte=3`); } catch (e) { return offen(`the level ring could not be read (${e instanceof Error ? e.message : String(e)})`); }
  if (keinSlot(r)) return offen(keinSlotGrund(typeof r.j.kanal === 'string' ? r.j.kanal : b));
  const k = isObj(r.j.kanaele) ? r.j.kanaele : null;
  if (r.code !== 200 || k === null || !Array.isArray(k[a]) || !Array.isArray(k[b])) return offen(`the level ring could not be read (${typeof r.j.fehler === 'string' ? r.j.fehler : `status ${r.code}`})`);
  const neu = (k[a] as TaktEin[]).filter((t) => isObj(t) && zahl(t.takt) && t.takt >= abTakt);
  if (neu.length === 0) return offen(`no whole bar of the new pattern of ${a} is in the level ring yet (the ring holds whole bars, the write took effect at bar ${abTakt}): read ohr takte or mischung after one full bar`);
  const v = tiefVergleich({ name: a, takte: neu }, { name: b, takte: k[b] as TaktEin[] });
  if (v.differenz_db === null) return offen(v.zeile);
  const sub = (n: string): number | null => { const t = v.baender_db[n]; return t !== null && zahl(t.sub) ? t.sub : null; };
  const sa = sub(a), sb = sub(b);
  const stark = sa !== null && sb !== null && sa >= STARK_SUB_DB && sb >= STARK_SUB_DB;
  return {
    tief: { gegen, urteil: v.zeile, zahlen: { baender_db: v.baender_db, differenz_db: v.differenz_db } },
    ...(stark ? { satz: `stream ${strom} and stream ${gegen} both carry strong low end (sub band ${sa} and ${sb} dBFS): opened together they compete below 120 Hz; give this stream the gaps of the kick (schritte shows the steps) before you open the fader` } : {}),
  };
}

// S4: the master reads silent while a group carries level. The usual cause is a closed container fader (the group sits in a place, the place feeds one
// of the container strips). `kanaele` is the channel map of GET /pegel, `projekt` the open project (places and groups) or null when it could not be read.
const pegelDb = (v: unknown): number | null => (isObj(v) && zahl(v.max_db) ? v.max_db : null);
export function masterStillSatz(kanaele: unknown, projekt: Json | null): string | null {
  if (!isObj(kanaele)) return null;
  const master = pegelDb(kanaele.master);
  if (master === null || master > -90) return null;
  const laut = Object.keys(kanaele).filter((k) => /^grp\/\d+$/.test(k) && (pegelDb(kanaele[k]) ?? -200) > -90);
  if (laut.length === 0) return null;
  const plaetze = projekt !== null && Array.isArray(projekt.plaetze) ? projekt.plaetze : null;
  const gruppen = projekt !== null && Array.isArray(projekt.gruppen) ? projekt.gruppen : [];
  const streifenVon = (k: string): string | null => {
    const g = gruppen.find((x) => isObj(x) && `grp/${String(x.nr)}` === k);
    const i = plaetze === null || !isObj(g) ? -1 : plaetze.findIndex((x) => isObj(x) && x.gruppe === g.id);
    return i >= 0 && i < PLACES ? PLACE_STRIPS[i] : null;
  };
  const wer = laut.length === 1 ? laut[0] : `${laut.slice(0, -1).join(', ')} and ${laut[laut.length - 1]}`;
  const kopf = `the master is silent but ${wer} ${laut.length === 1 ? 'carries' : 'carry'} level: `;
  if (plaetze === null) return `${kopf}a container fader is closed (read lage ${orList(PLACE_STRIPS, ' or ')} fader)`;
  const streifen = [...new Set(laut.map(streifenVon).filter((x): x is string => x !== null))];
  const ohne = laut.filter((k) => streifenVon(k) === null);
  const lese = streifen.map((s) => `${s}/fader`).join(' or ');
  const teile = [streifen.length > 0 ? `a container fader is closed (read lage ${lese})` : 'a container fader is closed (read lage ' + orList(PLACE_STRIPS, ' or ') + ' fader)'];
  if (ohne.length > 0 && streifen.length > 0) teile.push(`${ohne.join(', ')} sits in no container`);
  return kopf + teile.join('; ');
}
// The open project for masterStillSatz, null when it cannot be read.
async function offenesProjekt(): Promise<Json | null> {
  const r = await lies('/proj/aktuell?noten=zahl');
  return r !== null && isObj(r.projekt) ? r.projekt : null;
}
// The sentence for a /pegel channel map, or null: reads the project only when the master is silent and a group is loud.
export async function masterStillZu(kanaele: unknown): Promise<string | null> {
  if (masterStillSatz(kanaele, null) === null) return null;
  return masterStillSatz(kanaele, await offenesProjekt());
}
// The 409 of mischung when no sample was usable: the old reason, plus the sentence when the master is silent while a group carries level.
export async function nichtsGehoert(): Promise<{ code: number; j: Json }> {
  const grund = 'no usable sample: the engine stands or the master is silent';
  let satz: string | null = null;
  try { const r = await lies('/pegel?sek=3'); satz = r === null ? null : await masterStillZu(r.kanaele); } catch { satz = null; }
  return { code: 409, j: { fehler: 'nichts_gehoert', text: satz === null ? grund : `${grund}. ${satz}`, proben: 0 } };
}

// ---- S5: pitches and sounds from the evaluation of the pattern, not from its text ----
// The facts of a stream, as the pattern check says them (generator/src/pattern_fakten.mjs: events, events with a pitch, the sound names of s(...)), plus the
// pitch classes and the mean pitch, all counted over the events of the evaluation (POST /strudel/ereignisse, 8 bars like the check).
export interface StromFakten { ereignisse: number; mit_ton: number; klaenge: string[]; klassen: number[]; mittel_midi: number | null }
export const FAKTEN_TAKTE = 8;
export const MASKER_DB = 3;   // a sample stream whose 2-6 kHz level is at most this far under the melody's is a possible masker

// null when the events do not say whether they carry a pitch (an answer that is not the evaluation of a pattern).
export function faktenVonEreignissen(ereignisse: unknown): StromFakten | null {
  if (!Array.isArray(ereignisse) || !ereignisse.every((e) => isObj(e) && 'ton' in e)) return null;
  const klassen = new Array<number>(12).fill(0);
  const klaenge = new Set<string>();
  let mitTon = 0, summe = 0;
  for (const e of ereignisse as Json[]) {
    if (zahl(e.ton)) { mitTon++; summe += e.ton; klassen[((Math.round(e.ton) % 12) + 12) % 12]++; }
    if (isObj(e.werte) && typeof e.werte.s === 'string') klaenge.add(e.werte.s);
  }
  return { ereignisse: ereignisse.length, mit_ton: mitTon, klaenge: [...klaenge].sort().slice(0, 8), klassen, mittel_midi: mitTon > 0 ? summe / mitTon : null };
}

async function stromFakten(text: string): Promise<StromFakten | null> {
  try {
    const r = await http('POST', '/strudel/ereignisse', { text, takte: FAKTEN_TAKTE });
    return r.code === 200 ? faktenVonEreignissen(r.j.ereignisse) : null;
  } catch { return null; }
}

// The planned notes and the role of each stream among `namen` (erz/<n>; erz/4 is the production sum). The evaluation wins where it knows pitches: a melody
// written as note(cat(...)) or with chord brackets has notes there, and a sample pattern has none. Where the evaluation is not available, or the pattern
// follows the harmony lane or holds scale degrees, the text is read as before.
export async function notenUndRollen(namen: readonly string[]): Promise<{ noten: ({ name: string } & NotenAus)[]; rollen: Record<string, Rolle>; fakten: Record<string, StromFakten> }> {
  const noten: ({ name: string } & NotenAus)[] = [];
  const rollen: Record<string, Rolle> = {};
  const fakten: Record<string, StromFakten> = {};
  for (const n of namen) {
    const m = /^erz\/(\d+)$/.exec(n);
    if (!m || m[1] === '4') { rollen[n] = 'summe'; continue; }
    rollen[n] = 'ton';
    const t = await http('GET', `/strudel?strom=${m[1]}`);
    const text = t.code === 200 && typeof t.j.text === 'string' ? t.j.text : null;
    if (text === null) continue;
    const na = notenAusText(text);
    const f = text.trim() !== '' ? await stromFakten(text) : null;
    const textTon = na.noten > 0 || na.grad || na.folgt_lane;
    if (f !== null && f.ereignisse > 0) {
      fakten[n] = f;
      rollen[n] = f.mit_ton > 0 || textTon ? 'ton' : 'schlag';
      noten.push({ name: n, ...(f.mit_ton > 0 && !na.folgt_lane ? { noten: f.mit_ton, klassen: f.klassen, grad: false, folgt_lane: false } : na) });
      continue;
    }
    noten.push({ name: n, ...na });
    if (text.trim() !== '' && !textTon) rollen[n] = 'schlag';   // a readable pattern without any pitch (drums, one-shots) is percussion
  }
  return { noten, rollen, fakten };
}

// The power mean of the presence band (2-6 kHz, the fifth band of the ring) over the bars that sound, dB; null when no bar sounds.
function praesenzMittel(takte: readonly TaktEin[]): number | null {
  const laut = takte.filter((t) => t.rms_db > STILL_RMS_DB && t.baender_db.length === 6 && zahl(t.baender_db[4]));
  return laut.length === 0 ? null : 10 * Math.log10(laut.reduce((s, t) => s + 10 ** (t.baender_db[4] / 10), 0) / laut.length);
}
const rund1 = (x: number): number => Math.round(x * 10) / 10;

// The sample or kit streams (percussion with sound names) whose 2-6 kHz level is within MASKER_DB of the melody's or above it. The melody is the tonal
// stream with the highest mean pitch. Onsets come from the pattern, the level from the ring before the fader. [] when there is nothing to say.
export function maskiererVon(eintraege: readonly { name: string; rolle: Rolle; fakten: StromFakten | null; takte: readonly TaktEin[] }[]): Json[] {
  const melodien = eintraege.filter((e) => e.rolle === 'ton' && e.fakten !== null && e.fakten.mittel_midi !== null && praesenzMittel(e.takte) !== null);
  if (melodien.length === 0) return [];
  const mel = melodien.reduce((a, b) => ((b.fakten?.mittel_midi ?? 0) > (a.fakten?.mittel_midi ?? 0) ? b : a));
  const mp = rund1(praesenzMittel(mel.takte) as number);
  const aus: Json[] = [];
  for (const e of eintraege) {
    if (e.rolle !== 'schlag' || e.fakten === null || e.fakten.ereignisse === 0 || e.fakten.klaenge.length === 0) continue;
    const p0 = praesenzMittel(e.takte);
    if (p0 === null) continue;
    const p = rund1(p0), d = rund1(p - mp);
    if (d < -MASKER_DB) continue;
    const vs = d >= 0 ? `${d.toFixed(1)} dB above` : `${(-d).toFixed(1)} dB under`;
    aus.push({ strom: e.name, klaenge: e.fakten.klaenge, gegen: mel.name, praesenz_db: p, melodie_praesenz_db: mp, differenz_db: d,
      urteil: `${e.name} (${e.fakten.klaenge.join(', ')}) may mask ${mel.name}: its 2-6 kHz level is ${p.toFixed(1)} dBFS, ${vs} the melody's ${mp.toFixed(1)} dBFS` });
  }
  return aus.sort((a, b) => (b.differenz_db as number) - (a.differenz_db as number));
}

// What `klingt` adds from the ring. `ring` (S3): the stream cannot be read there, with the reason; asked only for the Baukasten streams, the others always
// have their slot. `tief` and `satz` (S2): only when the caller says the fader is closed while the generator sounds.
export async function ringZusatz(strom: number, tiefNoetig: boolean, abTakt: number): Promise<{ ring?: Json; tief?: Json; satz?: string }> {
  try {
    if (BK_STREAMS.includes(strom)) {
      const r = await http('GET', `/ohr/takte?kanaele=erz/${strom}&takte=1`);
      if (keinSlot(r)) return { ring: { lesbar: false, grund: keinSlotGrund(`erz/${strom}`, 'klingt') } };
    }
    return tiefNoetig ? (await tiefGegenKick(strom, abTakt)) ?? {} : {};
  } catch { return {}; }   // the ring is a courtesy of klingt: a failing read leaves the answer as it was
}
