// The hand tool `rack` (plan 2026-12-16 W4-C): the drum rack of the kit streams as one tool. The actions kit_waehlen, pad_setzen, pad_einstellen and
// rueckgaengig delegate to the page routes of areas/rack/area.ts; zeige reads the grid; aehnlich and einpassen are the curation steps that need
// measured sounds (GET /rack/messung, areas/rack/measure.ts): "a darker hat", "a kick with more punch", a replacement that sits at the level and in the key.
// resample records the master or a place onto a pad (POST /rack/resample, areas/rack/resample.ts).
// Curation sets ("a kit like Detroit 1993") are a routine of Cypher on these actions, not code here.
import { langText } from './commands_help.ts';
import { type Json, http, httpGrund, fehlerAntwort, type Werkzeug } from './hand_core.ts';
import { pultContainerPfad } from '../contract/pult.ts';

const AKTIONEN = ['zeige', 'kit_waehlen', 'pad_setzen', 'pad_einstellen', 'rueckgaengig', 'aehnlich', 'einpassen', 'resample'] as const;
const RESAMPLE_QUELLEN = ['master', ...pultContainerPfad];
const RICHTUNGEN = ['dunkler', 'heller', 'punchiger', 'weicher', 'kuerzer', 'laenger'] as const;
type Richtung = typeof RICHTUNGEN[number];

// How much a candidate must differ from the pad to count as a step in the direction (smaller differences are not heard as a change).
const SCHRITT_ZENTROID = 1.1, SCHRITT_CREST_DB = 2, SCHRITT_ABKLING = 1.2;
const MESS_PAKET = 24, POOL_MAX = 72, SUCHE_LIMIT = 200, MAX_STANDARD = 8, MAX_GROESST = 20;
const GAIN_MAX = 4, GAIN_MIN = 0.001;
// the library search text of a bank when `text` is not given
const BANK_TEXT: Record<string, string> = { bd: 'kick', sd: 'snare', hh: 'hat', oh: 'open hat', cp: 'clap', cr: 'crash', rd: 'ride', rim: 'rim', lt: 'tom', mt: 'tom', ht: 'tom', sh: 'shaker', perc: 'perc' };

type Messung = { sekunden?: number; spitze_db: number | null; lufs_kurz: number | null; zentroid_hz: number | null; crest_30ms_db: number | null; abkling_ms: number | null };
type Fehler = { code: number; j: Json };
type Antwort = { code: number; j: Json };

const rund = (x: number, n: number): number => Math.round(x * 10 ** n) / 10 ** n;
const db = (x: number): number => 20 * Math.log10(x);
const arg = (text: string): Fehler => fehlerAntwort(400, 'argument_ungueltig', text);
const istFehler = (r: Antwort): boolean => r.code >= 400;
const abfrage = (felder: [string, unknown][]): string =>
  felder.filter(([, v]) => v !== undefined && v !== null).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
const ganz = (v: unknown, von: number, bis: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= von && v <= bis;
const nurStrom = (p: Json): Json => (p.strom === undefined ? {} : { strom: p.strom });

/** One quantity of the measurement against the pad's: how far a candidate lies in the direction. null = does not count (no step, wrong side, or not measurable). */
function schrittVon(richtung: Richtung, pad: Messung, k: Messung): { abstand: number; aenderung: Record<string, number> } | null {
  const zentroid = pad.zentroid_hz !== null && k.zentroid_hz !== null ? k.zentroid_hz / pad.zentroid_hz : null;
  const crest = pad.crest_30ms_db !== null && k.crest_30ms_db !== null ? k.crest_30ms_db - pad.crest_30ms_db : null;
  const abkling = pad.abkling_ms !== null && pad.abkling_ms > 0 && k.abkling_ms !== null ? k.abkling_ms / pad.abkling_ms : null;
  const aenderung: Record<string, number> = {};
  if (zentroid !== null) aenderung.zentroid = rund(zentroid, 2);
  if (crest !== null) aenderung.crest_db = rund(crest, 1);
  if (abkling !== null) aenderung.abkling = rund(abkling, 2);
  // the distance is how far the candidate went in the direction (a smaller one lies nearer to the pad)
  switch (richtung) {
    case 'dunkler': return zentroid !== null && zentroid <= 1 / SCHRITT_ZENTROID ? { abstand: 1 - zentroid, aenderung } : null;
    case 'heller': return zentroid !== null && zentroid >= SCHRITT_ZENTROID ? { abstand: zentroid - 1, aenderung } : null;
    case 'punchiger': return crest !== null && crest >= SCHRITT_CREST_DB ? { abstand: crest, aenderung } : null;
    case 'weicher': return crest !== null && crest <= -SCHRITT_CREST_DB ? { abstand: -crest, aenderung } : null;
    case 'kuerzer': return abkling !== null && abkling <= 1 / SCHRITT_ABKLING ? { abstand: 1 - abkling, aenderung } : null;
    case 'laenger': return abkling !== null && abkling >= SCHRITT_ABKLING ? { abstand: abkling - 1, aenderung } : null;
  }
}

/** The measurement of one pad as played (and, with `tonart`, its tuning to the key). */
const messungVon = (p: Json, note: number, tonart?: string): Promise<Antwort> =>
  httpGrund('GET', '/rack/messung?' + abfrage([['strom', p.strom], ['note', note], ['tonart', tonart]]));

async function zeige(p: Json): Promise<Antwort> {
  const z = await httpGrund('GET', '/rack/zustand' + (p.strom === undefined ? '' : `?strom=${encodeURIComponent(String(p.strom))}`));
  if (istFehler(z)) return z;
  const pads = Array.isArray(z.j.pads) ? (z.j.pads as Json[]).map(({ welle: _w, ...rest }) => rest) : [];   // the peaks hash is for the browser
  const aus: Json = { ...z.j, pads };
  if (p.pad !== undefined) {
    if (!ganz(p.pad, 0, 255)) return arg('pad: a note from 0 to 255 expected');
    const m = await messungVon(p, p.pad);
    if (istFehler(m)) return m;
    const pad = m.j.pad as Json | undefined;
    aus.messung = { pad: p.pad, ...(pad?.messung as Json | null ?? {}), ...(pad?.quelle ? { quelle: pad.quelle } : {}) };
  }
  return { code: 200, j: aus };
}

async function setzeEinstellung(p: Json): Promise<Antwort> {
  if (!ganz(p.pad, 0, 255)) return arg('pad_einstellen needs pad (the note, 0 to 255)');
  const e = p.einstellung;
  if (typeof e !== 'object' || e === null || Array.isArray(e) || Object.keys(e).length === 0) return arg('pad_einstellen needs einstellung: {key: value, ...} (null removes a key)');
  return httpGrund('POST', '/rack/pad_einstellen', { ...nurStrom(p), note: p.pad, ...(e as Json) });
}

async function setzePad(p: Json): Promise<Antwort> {
  if (!ganz(p.pad, 0, 255)) return arg('pad_setzen needs pad (the note, 0 to 255)');
  if ((p.sha === undefined) === (p.pfad === undefined)) return arg('pad_setzen needs exactly one of sha (a library sound, from klaenge) and pfad (an audio file)');
  return httpGrund('POST', '/rack/pad_setzen', { ...nurStrom(p), note: p.pad, ...(p.sha !== undefined ? { sha: p.sha } : { pfad: p.pfad }), ...(p.name !== undefined ? { name: p.name } : {}) });
}

async function rueckgaengig(p: Json): Promise<Antwort> {
  const n = p.schritte ?? 1;
  if (!ganz(n, 1, 50)) return arg('schritte: a whole number from 1 to 50');
  let letzte: Antwort = { code: 200, j: {} };
  for (let i = 0; i < n; i++) {
    letzte = await httpGrund('POST', '/rack/rueckgaengig', nurStrom(p));
    if (istFehler(letzte)) return { code: letzte.code, j: { ...letzte.j, schritte_getan: i } };
  }
  return { code: 200, j: { ...letzte.j, schritte_getan: n } };
}

/** A take of the master or of a place onto a pad (POST /rack/resample); the answer comes when the take is on the pad. */
async function resample(p: Json): Promise<Antwort> {
  if (!ganz(p.pad, 0, 255)) return arg('resample needs pad (the note, 0 to 255)');
  const felder = Object.fromEntries(['quelle', 'takte', 'name', 'trim'].filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
  return httpGrund('POST', '/rack/resample', { ...nurStrom(p), note: p.pad, ...felder });
}

/** The library candidates for a pad in a direction, measured: the neighbours by sound of the pad's source first, then the search hits. */
async function aehnlich(p: Json): Promise<Antwort> {
  if (!ganz(p.pad, 0, 255)) return arg('aehnlich needs pad (the note, 0 to 255)');
  if (typeof p.richtung !== 'string' || !(RICHTUNGEN as readonly string[]).includes(p.richtung)) return arg(`aehnlich needs richtung: ${RICHTUNGEN.join(' | ')}`);
  const max = p.max ?? MAX_STANDARD;
  if (!ganz(max, 1, MAX_GROESST)) return arg(`max: a whole number from 1 to ${MAX_GROESST}`);
  const richtung = p.richtung as Richtung;
  const alt = await messungVon(p, p.pad);
  if (istFehler(alt)) return alt;
  const pad = alt.j.pad as { name: string; quelle: string | null; messung: Messung | null };
  if (pad.messung === null) return { code: 422, j: { fehler: 'pad_still', text: `the pad ${p.pad} is silent as it plays; there is nothing to compare with` } };
  const bank = pad.name.split(':')[0];
  const text = typeof p.text === 'string' && p.text !== '' ? p.text : BANK_TEXT[bank];

  const pool = new Map<string, { titel: string | null; pack: string | null; instrument: string | null }>();
  const eigene = pad.quelle?.startsWith('datei:') ? pad.quelle.slice(6) : null;
  const nimm = (sha: unknown, info: { titel: string | null; pack: string | null; instrument: string | null }): void => {
    if (typeof sha === 'string' && sha !== '' && sha !== eigene && !pool.has(sha) && pool.size < POOL_MAX) pool.set(sha, info);
  };
  if (pad.quelle !== null) {   // what the graph holds as near by sound comes first: it is the sound-alike set of the sound the pad plays
    const v = await http('GET', `/tags/verwandt?item=${encodeURIComponent(pad.quelle)}`);
    if (v.code === 200 && Array.isArray(v.j.aehnlich)) for (const i of v.j.aehnlich) if (typeof i === 'string' && i.startsWith('datei:')) nimm(i.slice(6), { titel: null, pack: null, instrument: null });
  }
  const s = await http('GET', '/klaenge?' + abfrage([['typ', 'oneshot'], ['text', text], ['limit', SUCHE_LIMIT]]));
  const treffer = s.code === 200 && Array.isArray(s.j.treffer) ? s.j.treffer as Json[] : [];
  for (const t of treffer) {
    if (t.einsatz === 'nur_live' || typeof t.sha !== 'string') continue;   // a sound only Live plays cannot be measured or loaded
    nimm(t.sha, { titel: (t.titel as string | null) ?? null, pack: (t.pack as string | null) ?? null, instrument: (t.instrument as string | null) ?? null });
  }
  for (const [sha, info] of pool) {   // the titles of the neighbours come from the search when it saw them too
    const t = treffer.find((x) => x.sha === sha);
    if (t && info.titel === null) pool.set(sha, { titel: (t.titel as string | null) ?? null, pack: (t.pack as string | null) ?? null, instrument: (t.instrument as string | null) ?? null });
  }

  const alle = [...pool.keys()], gemessen: { sha: string; messung: Messung }[] = [];
  for (let i = 0; i < alle.length; i += MESS_PAKET) {
    const m = await http('GET', '/rack/messung?' + abfrage([['strom', p.strom], ['sha', alle.slice(i, i + MESS_PAKET).join(',')]]));
    if (m.code >= 400) return { code: m.code, j: m.j };
    for (const k of (m.j.kandidaten as { sha: string; messung: Messung | null }[] | undefined) ?? []) if (k.messung !== null) gemessen.push({ sha: k.sha, messung: k.messung });
  }
  const gewaehlt = gemessen
    .map((k) => ({ k, s: schrittVon(richtung, pad.messung as Messung, k.messung) }))
    .filter((x): x is { k: { sha: string; messung: Messung }; s: NonNullable<ReturnType<typeof schrittVon>> } => x.s !== null)
    .sort((a, b) => a.s.abstand - b.s.abstand)
    .slice(0, max)
    .map(({ k, s: st }) => ({ sha: k.sha, ...pool.get(k.sha), messung: k.messung, aenderung: st.aenderung }));
  const j: Json = { ok: true, pad: { note: p.pad, name: pad.name, quelle: pad.quelle, messung: pad.messung }, richtung, ...(text ? { text } : {}), geprueft: alle.length, messbar: gemessen.length, kandidaten: gewaehlt };
  if (gewaehlt.length === 0) j.hinweis = alle.length === 0
    ? 'the library search found no one-shot to measure: give text (e.g. "hat", "kick", "909") or check klaenge'
    : `none of the ${gemessen.length} measured sounds lies ${richtung} than the pad by a clear step: try another text, or another richtung`;
  return { code: 200, j };
}

/** Replace a pad with a sound, match the level to the old pad and tune it to the key; the old pad is two undo steps away. */
async function einpassen(p: Json): Promise<Antwort> {
  if (!ganz(p.pad, 0, 255)) return arg('einpassen needs pad (the note, 0 to 255)');
  if ((p.sha === undefined) === (p.pfad === undefined)) return arg('einpassen needs exactly one of sha (a library sound, from klaenge or aehnlich) and pfad (an audio file)');
  const nach = p.nach ?? 'spitze';
  if (nach !== 'spitze' && nach !== 'lautheit') return arg('nach: spitze (match the sample peak, default) | lautheit (match the short loudness)');
  const tonart = p.tonart === undefined ? 'projekt' : String(p.tonart);
  const stimmen = tonart !== 'aus';
  const alt = await messungVon(p, p.pad);
  if (istFehler(alt)) {
    if (alt.j.fehler === 'pad_unbekannt') return fehlerAntwort(404, 'pad_unbekannt', `the pad ${p.pad} is empty: einpassen replaces a pad and matches it to the old one. Use pad_setzen for a new pad`);
    return alt;
  }
  const vorher = (alt.j.pad as { messung: Messung | null }).messung;
  const gesetzt = await setzePad(p);
  if (istFehler(gesetzt)) return gesetzt;
  const neu = await messungVon(p, p.pad as number, stimmen ? tonart : undefined);
  if (istFehler(neu)) return { code: neu.code, j: { ...neu.j, hinweis: 'the sound is on the pad; the level was not matched. rueckgaengig undoes the swap' } };
  const np = neu.j.pad as { params: Json; messung: Messung | null; messung_gestimmt?: Messung | null };
  const stimmung = neu.j.stimmung as { ziel: string | null; halbton: number | null } | undefined;
  const alsGespielt = np.messung_gestimmt ?? np.messung;
  const j: Json = { ok: true, pad: p.pad, ersetzt: vorher, ...(stimmung ? { stimmung } : {}) };
  const schluessel = nach === 'spitze' ? 'spitze_db' : 'lufs_kurz';
  const a = vorher?.[schluessel] ?? null, b = alsGespielt?.[schluessel] ?? null;
  const halbton = stimmung && stimmung.ziel !== null && stimmung.halbton !== null && stimmung.halbton !== ((np.params.halbton as number | undefined) ?? 0) ? stimmung.halbton : undefined;
  if (a === null || b === null) {
    j.hinweis = a === null ? 'the old pad was silent, so there is no level to match (the sound is set)' : 'the new sound is silent (the sound is set, no level to match)';
    if (halbton === undefined) return { code: 200, j };
  }
  const aender: Json = {};
  if (a !== null && b !== null) {
    const g0 = typeof np.params.gain === 'number' ? np.params.gain : 1;
    const wunsch = g0 * 10 ** ((a - b) / 20), g = Math.min(GAIN_MAX, Math.max(GAIN_MIN, wunsch));
    if (Math.abs(g - g0) > 1e-4) aender.gain = rund(g, 4);
    if (g !== wunsch) { j.begrenzt = true; j.hinweis = `the gain is limited to ${GAIN_MAX} (x${rund(wunsch, 2)} would be needed): pick a louder sound`; }
    j.gain = rund(g, 4);
  }
  if (halbton !== undefined) { aender.halbton = halbton; j.halbton = halbton; }
  let schritte = 1;
  if (Object.keys(aender).length > 0) {
    const e = await httpGrund('POST', '/rack/pad_einstellen', { ...nurStrom(p), note: p.pad, ...aender });
    if (istFehler(e)) return { code: e.code, j: { ...e.j, hinweis: 'the sound is on the pad but the level and tuning were not written. rueckgaengig undoes the swap' } };
    schritte = 2;
  }
  j.rueckgaengig_schritte = schritte;
  const nachher = await messungVon(p, p.pad);
  const nm = !istFehler(nachher) ? (nachher.j.pad as { messung: Messung | null }).messung : null;
  if (nm) {
    j.neu = nm;
    j.abweichung_db = {
      ...(vorher?.spitze_db != null && nm.spitze_db !== null ? { spitze: rund(nm.spitze_db - vorher.spitze_db, 2) } : {}),
      ...(vorher?.lufs_kurz != null && nm.lufs_kurz !== null ? { lautheit: rund(nm.lufs_kurz - vorher.lufs_kurz, 2) } : {}),
    };
    j.text = `the pad now plays ${p.sha ?? p.pfad}; the level was matched by ${nach === 'spitze' ? 'sample peak' : 'short loudness'} (the model counts window, shift and gain, not filters or envelopes); rueckgaengig {schritte: ${schritte}} restores the old pad`;
  }
  return { code: 200, j };
}

export const WERKZEUGE_RACK: Werkzeug[] = [
  { name: 'rack', description: langText('rack',
      'The drum rack of a kit stream, and the curation of its pads by measured sound. aktion: zeige {strom?, pad?} (the grid of pads with their parameters; with pad also its measurement) | '
      + 'kit_waehlen {kit, strom?} | pad_setzen {pad, sha | pfad, name?} | pad_einstellen {pad, einstellung} | rueckgaengig {schritte?} | '
      + 'aehnlich {pad, richtung: dunkler | heller | punchiger | weicher | kuerzer | laenger, text?, max?} (library candidates measured in that direction) | einpassen {pad, sha | pfad, nach?, tonart?} (swap a pad, match its level, tune it) | '
      + 'resample {pad, quelle?, takte?: 1 | 2 | 4, name?, trim?} (record the master or a place onto a pad).',
      'The drum rack of a kit stream (strom 1 to 3; the default is 1): the kit it plays, its pads by MIDI note (pad = the note, 0 to 255, 128 and up is the extra kit of a kit like techno+rec), and curation by numbers instead of by ear. '
    + 'The rack edits the kit in place; every pad_setzen and every pad_einstellen is one undo step, a kit that a saved project names is frozen first. All edits are refused while Cypher is stopped (ki_gestoppt). '
    + 'zeige {strom?, pad?}: {kit, teile, schema, pads [{note, name: bank, variante, params}], unbekannt (pattern names no pad answers to), rueckgaengig (steps left)}; with pad also messung {pad, quelle, sekunden, spitze_db, lufs_kurz, zentroid_hz, crest_30ms_db, abkling_ms} of that pad as it plays now. '
    + 'kit_waehlen {kit, strom?}: the kit the stream plays from now on (a name, or base+extra); a frozen version is no kit. '
    + 'pad_setzen {pad, sha | pfad, name?}: a library sound (sha from klaenge, never a nur_live one) or an audio file (absolute path) onto a note; it keeps the old pad\'s name and settings (gain, halbton, filters) except the window, and name sets a new bank. '
    + 'pad_einstellen {pad, einstellung: {key: value}}: the keys of kit.json, null removes one. Schema 2: halbton (-48..48), start_ms, ende_ms, attack_ms, release_ms, halten, choke, tasten. '
    + 'Schema 3: pan, cutoff, resonance, hcutoff, hresonance, bandf, bandq, lpenv, lpattack, lpdecay, lpsustain, lprelease, ftype (12db | ladder | 24db), shape, distort, crush, coarse, decay, sustain, room, delay, gain (0..4 linear), accelerate, loop, loop_begin, loop_end, nudge, humanize_ms, humanize_vel. A value outside its range is ausserhalb_bereich, an unknown key parameter_unbekannt. '
    + 'rueckgaengig {schritte?: 1..50}: undoes that many edits, the last edited part first; answers schritte_getan. '
    + 'aehnlich {pad, richtung, text?, max?}: measures the pad as it plays and library one-shots (the sound-alikes of the pad\'s source, then the search hits for text, default from the bank: bd kick, sd snare, hh hat, oh open hat, cp clap, cr crash, rd ride, rim, toms, sh shaker, perc; at most 72 are measured, sounds only Live plays are skipped) '
    + 'and answers the ones that lie in the direction by a clear step, nearest to the pad first: dunkler = lower spectral centroid (at least 10 percent), heller = higher; punchiger = higher crest in the first 30 ms (at least 2 dB), weicher = lower; kuerzer = shorter decay (at most 1/1.2), laenger = longer. '
    + 'Answers {pad {note, name, quelle, messung}, richtung, geprueft, messbar, kandidaten [{sha, titel, pack, instrument, messung, aenderung {zentroid: ratio to the pad, crest_db: difference, abkling: ratio}}], hinweis?}. The numbers pick the candidates, the ear decides: audition the pad after einpassen with kits {aktion: vorhoeren, name, pad}. '
    + 'einpassen {pad, sha | pfad, nach?, tonart?}: replaces the pad with the sound and then writes the gain that brings it to the old pad\'s level: nach spitze (default) matches the sample peak, nach lautheit the K-weighted loudness of the first 400 ms. '
    + 'A tonal pad (kick, toms, sub, tonal percussion; noise sounds are never tuned) is also tuned: tonart (a note name like a, cs, bb, or a pitch class 0..11; default projekt = the key of the open project; aus = no tuning) puts its pitch on the tonic or fifth within 3 semitones by halbton. '
    + 'Answers {pad, ersetzt (measurement of the old pad), neu (measurement now), gain, halbton?, stimmung {tonika, halbton, ziel, f0, grund?}, abweichung_db {spitze, lautheit}, begrenzt? (the gain hit its limit 4), rueckgaengig_schritte (1 or 2: use rueckgaengig to restore the old pad), hinweis?}. '
    + 'A refused swap changes nothing; an empty pad is not replaced (pad_unbekannt: pad_setzen it). '
    + 'resample {pad, quelle?, takte?, name?, trim?}: records takte bars (1, 2 or 4, default 1) of quelle (default master; else the strip of a place behind its fader, one of the enum) through the loop recorder and puts them on the pad, also an empty one. 1 bar starts on the next bar line; 2 or 4 bars: from the start of the next 2- or 4-bar block (counted from beat 0). The call answers when the take is done, so it takes up to two takes of time. '
    + 'The take lands in the kit the stream played when it started. It goes on with neutral pad settings, so it sounds as heard (halbton, filters, attack, gain, choke of the old sound do not carry over; a key range tasten stays). At another tempo than 128 BPM the take is stretched back to the length of the bars at its tempo; the silence at its start stays, so it is on the beat (trim true cuts the silence before the first onset). One undo step brings the old sound back with its settings. Answers {note, name, fassung, frames, takte, quelle, bpm, abgeschnitten_frames}; refusals: aufnahme_abgelehnt, aufnahme_keine_quittung, aufnahme_zeitueberschreitung, aufnahme_abgebrochen (the core gave the take up: tempo change or restart), ki_gestoppt (also a stop during the take), aufnahme_unlesbar, aufnahme_stumm (the source was silent, no pad written), aufnahme_nicht_verfuegbar. '
    + 'The measurement counts the pad\'s window, halbton and gain and the kit level, nothing else: Filters and envelopes are not modelled, so a pad with cutoff, lpenv or decay may still sound at another level; check with pegel or hoeren. '
    + 'Descriptors: spitze_db = sample peak; lufs_kurz = ungated K-weighted loudness of the first 400 ms; zentroid_hz = spectral centroid from the onset (8192 samples); crest_30ms_db = peak over RMS of the first 30 ms; abkling_ms = time from the envelope peak to 30 dB below; a silent sound has null descriptors. '
    + 'Curation recipe: a kit like Detroit 1993 = klaenge for each bank, aehnlich/einpassen per pad, then one hoeren pass; measure first, say what you changed in numbers.'),
    inputSchema: { type: 'object', additionalProperties: false, required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...AKTIONEN] },
      strom: { type: 'integer', minimum: 1, maximum: 3, description: 'the kit stream (default 1)' },
      pad: { type: 'integer', minimum: 0, maximum: 255, description: 'the note of the pad (128 and up: the extra kit)' },
      quelle: { type: 'string', enum: RESAMPLE_QUELLEN, description: 'resample: what is recorded (default master)' },
      takte: { type: 'integer', enum: [1, 2, 4], description: 'resample: the length in bars (default 1)' },
      trim: { type: 'boolean', description: 'resample: cut the silence before the first onset (default false: the take stays on the beat)' },
      kit: { type: 'string', description: 'kit_waehlen: a kit name, or base+extra' },
      sha: { type: 'string', description: 'pad_setzen, einpassen: the library sound (sha from klaenge or aehnlich)' },
      pfad: { type: 'string', description: 'pad_setzen, einpassen: an audio file (absolute path in the allowed folders)' },
      name: { type: 'string', description: 'pad_setzen, resample: the bank name of the pad (default: the old pad\'s)' },
      einstellung: { type: 'object', additionalProperties: true, description: 'pad_einstellen: {key: value}, null removes a key' },
      schritte: { type: 'integer', minimum: 1, maximum: 50, description: 'rueckgaengig: how many edits (default 1)' },
      richtung: { type: 'string', enum: [...RICHTUNGEN], description: 'aehnlich: dunkler (lower centroid), heller, punchiger (higher crest in 30 ms), weicher, kuerzer (shorter decay), laenger' },
      text: { type: 'string', description: 'aehnlich: the library search text (default from the bank of the pad)' },
      max: { type: 'integer', minimum: 1, maximum: MAX_GROESST, description: `aehnlich: the number of candidates (default ${MAX_STANDARD})` },
      nach: { type: 'string', enum: ['spitze', 'lautheit'], description: 'einpassen: match the sample peak (default) or the short loudness' },
      tonart: { type: ['string', 'integer'], description: 'einpassen: the key for tonal pads: a note name, a pitch class 0..11, projekt (default) or aus' } } },
    lauf: async (p) => {
      switch (p.aktion) {
        case 'zeige': return zeige(p);
        case 'kit_waehlen':
          if (typeof p.kit !== 'string' || p.kit === '') return arg('kit_waehlen needs kit (a kit name, or base+extra)');
          return httpGrund('POST', '/rack/kit_waehlen', { ...nurStrom(p), kit: p.kit });
        case 'pad_setzen': return setzePad(p);
        case 'pad_einstellen': return setzeEinstellung(p);
        case 'rueckgaengig': return rueckgaengig(p);
        case 'aehnlich': return aehnlich(p);
        case 'einpassen': return einpassen(p);
        case 'resample': return resample(p);
        default: return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${AKTIONEN.join(', ')}`);
      }
    } },
];
