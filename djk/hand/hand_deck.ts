// The deck tools `loop` and `pad` (moved out of hand_live.ts, which is at its size ceiling). `loop` also rolls and slips (rollslip task 5):
// roll true makes the length a roll (POST /deck/roll, hold-key lengths of the page), slip alone switches the deck's slip (POST /deck/slip).
import { type Json, http, deck, raster, type Werkzeug, fehlerAntwort, PLAYER_NUMBERS, PAD_NUMBERS, placeOfPad, orList } from './hand_core.ts';
import { padAbschnitte } from './hand_pad.ts';

type Antwort = { code: number; j: Json };
type Http = (methode: 'GET' | 'POST', pfad: string, daten?: Json) => Promise<Antwort>;

const ROLL_BEATS = [0.25, 0.5, 1, 2];   // the lengths of the hold keys on the page; the route refuses everything else
const ROLL_RASTER = 0.25;   // the page keys quantise a roll to the next quarter beat

const ungueltig = (text: string) => fehlerAntwort(400, 'argument_ungueltig', text);

/** The `loop` tool: a loop (beats), a roll (roll true, beats 0.25 | 0.5 | 1 | 2, 0 ends it) or the slip switch (slip alone). Refuses before sending. */
export async function loopLauf(p: Json, senden: Http = http): Promise<Antwort> {
  if (p.roll !== undefined && typeof p.roll !== 'boolean') return ungueltig('roll is true or false');
  if (p.slip !== undefined && typeof p.slip !== 'boolean') return ungueltig('slip is true or false');
  if (p.slip !== undefined) {
    if (p.beats !== undefined || p.roll !== undefined) return ungueltig('slip is a call of its own: send {deck, slip} without beats and roll');
    return senden('POST', '/deck/slip', { deck: p.deck as number, an: p.slip });
  }
  const beats = p.beats;
  if (typeof beats !== 'number') return ungueltig('beats is needed: a loop length, or a roll length with roll true (0 ends it); slip alone switches slip');
  if (p.roll === true) {
    if (beats !== 0 && !ROLL_BEATS.includes(beats)) return ungueltig(`a roll is ${ROLL_BEATS.join(', ')} beats long (0 ends it), not ${beats}`);
    return senden('POST', '/deck/roll', { deck: p.deck as number, laenge: beats, raster: (p.raster as number | undefined) ?? ROLL_RASTER });
  }
  if (ROLL_BEATS.includes(beats) && beats < 1) return ungueltig(`${beats} beats is a roll length: set roll true (a loop is 1, 2, 4, 8, 16, 32 or 64 beats)`);
  return senden('POST', '/deck/loop', { deck: p.deck as number, laenge: beats, raster: (p.raster as number | undefined) ?? 4 });
}

// Pad shots (rollslip task 17): the last cut of this process, so that `schuss` may leave material_id and fassung out right after `schuss_schneiden`
let letzterSchnitt: { material_id: string; fassung: number } | null = null;
export const vergissSchnitt = (): void => { letzterSchnitt = null; };
const MATERIAL_ID = /^[0-9a-f]{16}$/;
const ganz = (x: unknown, min: number): x is number => typeof x === 'number' && Number.isInteger(x) && x >= min;

/** The shot actions of `pad`: schuss_schneiden {deck, von_beat?, beats?} cuts a piece of the deck's version into a shot (default: the head, 1 beat),
 *  schuss {pad 1|2, schuss_nr, material_id?, fassung?, pegel_db?, raster?} fires it on a pad. Refuses before sending (argument_ungueltig). */
export async function schussLauf(p: Json, senden: Http = http): Promise<Antwort> {
  if (p.aktion === 'schuss_schneiden') {
    if (!PLAYER_NUMBERS.includes(p.deck as number)) return ungueltig('deck is 1 to 4: the deck whose version is cut');
    const laenge = p.beats ?? 1;
    if (typeof laenge !== 'number' || !Number.isFinite(laenge) || laenge <= 0) return ungueltig('beats is a number above 0 (default 1)');
    let von = p.von_beat;
    if (von !== undefined && (typeof von !== 'number' || !Number.isFinite(von) || von < 0)) return ungueltig('von_beat is a source beat, 0 or more');
    if (von === undefined) {
      const lage = (await senden('GET', '/lage')).j as { decks?: Json[] };
      von = lage.decks?.find((x) => x.deck === p.deck)?.quell_beat;
      if (typeof von !== 'number') return fehlerAntwort(409, 'kein_kernstand', `deck ${p.deck} has no playhead yet: give von_beat, or load and start the deck`);
    }
    const r = await senden('POST', '/schuss/schneiden', { deck: p.deck as number, von_beat: von, laenge_beats: laenge });
    const j = r.j as { material_id?: string; fassung?: number };
    if (r.code === 200 && typeof j.material_id === 'string' && ganz(j.fassung, 1)) letzterSchnitt = { material_id: j.material_id, fassung: j.fassung };
    return r;
  }
  if (!PAD_NUMBERS.includes(p.pad as number)) return ungueltig('pad is ' + orList(PAD_NUMBERS, ' or '));
  if (!ganz(p.schuss_nr, 1)) return ungueltig('schuss_nr is a whole number from 1: the number the cut answered with');
  const mid = p.material_id ?? letzterSchnitt?.material_id;
  if (typeof mid !== 'string' || !MATERIAL_ID.test(mid)) {
    return ungueltig('material_id is needed (16 hex characters), or cut a shot first with schuss_schneiden');
  }
  if (p.fassung !== undefined && !ganz(p.fassung, 1)) return ungueltig('fassung is a whole number from 1');
  const pg = p.pegel_db;
  if (pg !== undefined && (typeof pg !== 'number' || !Number.isFinite(pg) || pg < -60 || pg > 6)) {
    return ungueltig('pegel_db is -60 to 6 (dB, default 0)');
  }
  const fassung = p.fassung ?? (letzterSchnitt && letzterSchnitt.material_id === mid ? letzterSchnitt.fassung : 1);
  return senden('POST', '/schuss/spielen', { pad: p.pad, material_id: mid, fassung, schuss_nr: p.schuss_nr,
    ...(p.pegel_db === undefined ? {} : { pegel_db: p.pegel_db }), raster: (p.raster as number | undefined) ?? 4 });
}

const LOOP_BEATS = [1, 2, 4, 8, 16, 32, 64];   // a loop cue is one of the loop lengths of the page; the route would fall back to 4 beats silently

/** The hotcue actions of `pad` (setzen, spielen, loeschen, vorschlaege, uebernehmen): needs the deck, and `beats` (a loop cue length) is one of 1 .. 64. */
export async function hotcueLauf(p: Json, senden: Http = http): Promise<Antwort> {
  if (p.deck === undefined) return ungueltig('deck is needed for this action');
  if (p.beats !== undefined && (typeof p.beats !== 'number' || !LOOP_BEATS.includes(p.beats))) {
    return ungueltig(`beats of a loop cue is ${LOOP_BEATS.join(', ')}, not ${JSON.stringify(p.beats)} (schuss_schneiden takes any length above 0)`);
  }
  if (p.aktion === 'vorschlaege' || p.aktion === 'uebernehmen') return padAbschnitte(p);
  const d: Json = { deck: p.deck, nr: p.nr, aktion: p.aktion, raster: p.raster ?? 1 };
  if (p.aktion === 'setzen') {
    const l = await senden('GET', `/deck/loop?deck=${p.deck}`);
    if (p.art !== 'shot' && (l.j as Json).laenge) Object.assign(d, { aus_loop: true, laenge: (l.j as Json).laenge });
    else {
      const lage = (await senden('GET', '/lage')).j as { decks: Json[] };
      const q = lage.decks.find((x) => x.deck === p.deck)?.quell_beat;
      Object.assign(d, { quell_beat: q, art: p.art ?? 'shot', ...(p.art === 'loop' ? { laenge: p.beats ?? 4 } : {}) });
    }
  }
  return senden('POST', '/deck/hotcue', d);
}

/** The `fx` tool (here for room, hand_live.ts is at its ceiling). POST /fx writes the whole unit: a param the agent leaves out keeps what the
 *  unit holds for the same effect (GET /lage `fx`, the kern's word), else 0.5. */
export async function fxLauf(p: Json, senden: Http = http): Promise<Antwort> {
  const namen = ['param1', 'param2', 'param3'];
  let halten: Json = {};
  if (namen.some((k) => p[k] === undefined)) {
    const einheit = ((await senden('GET', '/lage')).j as { fx?: (Json | null)[] }).fx?.[Number(p.einheit) - 1];
    if (einheit && einheit.art === p.art) halten = einheit;
  }
  return senden('POST', '/fx', { ...Object.fromEntries(namen.map((k) => [k, typeof halten[k] === 'number' ? halten[k] : 0.5])), ...p });
}

/** The `pad` tool: the shot actions go to schussLauf, everything else is a hotcue action. */
export const padLauf = (p: Json): Promise<Antwort> => (p.aktion === 'schuss_schneiden' || p.aktion === 'schuss' ? schussLauf(p) : hotcueLauf(p));

export const WERKZEUGE_DECK: Werkzeug[] = [
  { name: 'loop', description: 'Deck loop on/off: beats 1, 2, 4, 8, 16, 32, 64 starts a loop at the raster; beats 0 ends it. '
    + 'Allowed on an open deck (repeats what is heard). '
    + 'roll true makes it a ROLL instead: beats 0.25, 0.5, 1 or 2 repeats that slice from the playhead (raster default 0.25) '
    + 'while the track keeps running underneath, and beats 0 ends the roll: the deck returns to where the track would be now, '
    + 'on the grid (the same as the ROLL keys on the page). A roll stays on until you end it, so end it in the bar you start it. '
    + 'slip true or false switches the slip of the deck (a call of its own, without beats and roll): with slip on, '
    + 'a loop, jump or hot cue remembers where the track would be, and ending the loop or switching slip off returns there. '
    + 'Refused with argument_ungueltig before anything is sent: roll with another length, roll without beats, '
    + '0.25 or 0.5 without roll, slip together with beats or roll.',
    inputSchema: { type: 'object', required: ['deck'], properties: { deck,
      beats: { type: 'number', enum: [0, 0.25, 0.5, 1, 2, 4, 8, 16, 32, 64], description: 'loop: 1..64 beats, 0 ends; roll true: 0.25, 0.5, 1, 2, 0 ends' },
      roll: { type: 'boolean', description: 'true: beats is a roll length (the track keeps running underneath, the deck returns to it)' },
      slip: { type: 'boolean', description: 'true or false: the slip switch of the deck, alone' }, raster } },
    lauf: (p) => loopLauf(p) },
  { name: 'pad', description: 'Hotcue pads 1-8: setzen (shot or loop cue at the playhead, or while a loop runs and art is not shot: that loop), spielen (jump in; refused on an open deck), loeschen; vorschlaege (no nr: the suggested cues of the sections of the deck as {takt, name, quell_beat, da}, da = already set), uebernehmen (no nr: puts the suggested cues into the free pads, set pads stay). Sections are a reading of loudness and bass share by bar against the track\'s own full level, not a listening model (names: intro, break, drop, outro, and voll for the full stretches between); a correction by hand in the content store wins. '
    + 'PAD SHOTS (deck and nr are for the hotcue actions above, the fields below for these two): schuss_schneiden cuts a piece of the version on a deck '
    + 'into a shot (von_beat default the playhead, beats default 1; answers material_id, fassung, schuss_nr), '
    + 'schuss fires it on pad ' + orList(PAD_NUMBERS, ' or ') + ' at the next raster beat (default one bar; schuss_nr from the cut, pegel_db -60 to 6, default 0; '
    + 'material_id and fassung default to the last cut). A shot sounds at the version\'s own tempo: it is refused (tempo_passt_nicht) '
    + 'when the master tempo is another one, and the place of the pad (' + PAD_NUMBERS.map((k) => placeOfPad(k) + ' for pad ' + k).join(', ') + ') must hold a player (platz_kein_player otherwise). '
    + 'The answer carries the receipt of the core; '
    + 'an open pad needs no hearing licence for Cypher.',
    inputSchema: { type: 'object', required: ['aktion'], properties: { deck, nr: { type: 'integer', minimum: 1, maximum: 8 },
      aktion: { type: 'string', enum: ['setzen', 'spielen', 'loeschen', 'vorschlaege', 'uebernehmen', 'schuss_schneiden', 'schuss'] },
      art: { type: 'string', enum: ['shot', 'loop'] },
      beats: { type: 'number', description: 'setzen with art loop: 1, 2, 4, 8, 16, 32 or 64 (anything else is refused); schuss_schneiden: the shot length in beats, above 0 (default 1)' },
      von_beat: { type: 'number', description: 'schuss_schneiden: source beat of the first frame (default the playhead of the deck)' },
      pad: { type: 'integer', enum: [...PAD_NUMBERS], description: 'schuss: the pad that fires' },
      schuss_nr: { type: 'integer', minimum: 1, description: 'schuss: number from the cut' },
      material_id: { type: 'string', description: 'schuss: default the material of the last cut' },
      fassung: { type: 'integer', minimum: 1, description: 'schuss: default the version of the last cut, else 1' },
      pegel_db: { type: 'number', minimum: -60, maximum: 6, description: 'schuss: level in dB, default 0' }, raster } },
    lauf: (p) => padLauf(p) },
  { name: 'deck_stems', description: 'The four stems of the track on a DJ deck (drums, bass, vocals, other), read only: stems true means the rows deck/N/stem/* work (regler). Without stems the studio separates the track by itself and swaps them in under the running deck: swapping, job {state, stage, part, seconds, reason, waiting_gpu}, ready (only a new load takes them), swap_failed.',
    inputSchema: { type: 'object', required: ['deck'], properties: { deck } },
    lauf: (p) => http('GET', `/deck/stems?deck=${Number(p.deck)}`) },
]
