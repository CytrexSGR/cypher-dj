// oszilloskop with `tap`: the live tap (real stereo samples of one point) for the agent. The same numbers the page pictures get from
// GET /scope/samples, without the sample blobs. The first call claims one of the two slots and waits until the ring of the core holds a window;
// the claim runs out by itself two seconds after the last call.
import { type Json, http, isObj } from './hand_core.ts';
import { terzVon, TERZ_HZ } from '../ui/project/sound_contract.ts';

const FILL_MS = 400, STEP_MS = 100, LIMIT_MS = 1500, RANGE_DB = 30, FLOOR_DB = -100;
const pause = (ms: number): Promise<void> => new Promise((ok) => { setTimeout(ok, ms); });

export const TAP_DESCRIPTION = 'With `tap` instead of `kanal` it reads the live tap, real 48 kHz stereo samples of one point as it sounds now (the last 0.34 s at most, `sek` is ignored): '
  + 'peak, RMS, fundamental with note and cents (null when nothing periodic is found), stereo correlation and width, third octave spectrum. '
  + 'Points: master, cue, a place strip as in kanal (after its insert chain), strom/<n> (raw stream), spur/<n>, grp/<n>, ret/<n> and pm (append :pre for in front of the inserts, default :post), '
  + 'ins/<kind>/<n>:in|:out (in front of or behind one insert). The studio lends two points at a time (the page pictures use the same two; master and cue are free): '
  + '409 no_free_slot names who holds them.';

export async function tapAntwort(tap: string): Promise<{ code: number; j: Json; text?: string }> {
  const route = `/scope/samples?holder=hand&tap=${encodeURIComponent(tap)}`;
  let r = await http('GET', route);
  // 'starting': a lent slot is empty at first, and the page server waits to see the core write; master and cue are full as soon as it has
  if (r.code === 200 && (r.j.state === 'starting' || (r.j.slot !== undefined && r.j.state === 'live'))) {
    const end = Date.now() + LIMIT_MS;
    await pause(FILL_MS);
    r = await http('GET', route);
    while (r.code === 200 && r.j.state === 'starting' && Date.now() < end) { await pause(STEP_MS); r = await http('GET', route); }
  }
  if (r.code !== 200) return refused(tap, r);
  const j = numbers(r.j);
  return { code: r.code, j, text: tapText(tap, j) };
}

function refused(tap: string, r: { code: number; j: Json }): { code: number; j: Json } {
  let text: string | null = null;
  if (r.j.fehler === 'no_free_slot') {
    const held = (Array.isArray(r.j.taps) ? r.j.taps : []).filter(isObj).map((x) => `${String(x.tap)} (${String(x.viewers)} viewers)`);
    text = `no_free_slot: both live tap slots are in use by ${held.join(' and ')}. A slot is free two seconds after its last viewer closes the picture; master and cue need none.`;
  }
  if (r.j.fehler === 'tap') text = `unknown tap "${tap}": master, cue, a place strip, strom/<n>, spur/<n>, grp/<n>, ret/<n>, pm (with :pre or :post), ins/<kind>/<n>:in|:out`;
  return text === null ? r : { code: r.code, j: { ...r.j, text } };
}

// The answer without the sample blobs (the page draws them) and with the fine spectrum folded to third octaves.
function numbers(j: Json): Json {
  const out: Json = { ...j };
  if (isObj(j.scope)) { const { l: _l, r: _r, scale: _s, points: _p, ...rest } = j.scope; out.scope = rest; }
  if (isObj(j.stereo)) { const { vector: _v, ...rest } = j.stereo; out.stereo = rest; }
  if (isObj(j.spectrum) && Array.isArray(j.spectrum.db) && j.spectrum.db.length === 120) {
    delete out.spectrum;
    out.third_octaves = { hz: [...TERZ_HZ], db: terzVon(j.spectrum.db as number[]).map((x) => Math.round(x * 10) / 10) };
  }
  return out;
}

const WHY: Record<string, string> = {
  gone: 'the point is gone (track, group or return deleted, insert removed or place emptied): nothing is read',
  still: 'the core stands still: no new samples',
  starting: 'no samples yet: ask again',
  unavailable: 'no tap ring: the core is off, or it is from before the live tap (restart the studio)',
  no_answer: 'the core does not answer: it is off or stopped, nothing is read',
};

export function tapText(tap: string, j: Json): string {
  const name = typeof j.tap === 'string' ? j.tap : tap;
  const state = String(j.state);
  if (state !== 'live') return `Live tap ${name}: ${WHY[j.reason === 'no_answer' ? 'no_answer' : state] ?? state}`;
  if (j.silent === true) return `Live tap ${name}: silent (peak ${String(j.peak_db)} dB over the last samples)`;
  const s = isObj(j.scope) ? j.scope : {}, st = isObj(j.stereo) ? j.stereo : {};
  const pitch = typeof s.hz === 'number' ? `${s.hz} Hz, ${String(s.note)} ${Number(s.cents) >= 0 ? '+' : ''}${String(s.cents)} ct (clarity ${String(s.clarity)})` : 'none found';
  const t = isObj(j.third_octaves) ? j.third_octaves : null;
  const hz = t && Array.isArray(t.hz) ? t.hz as number[] : [], db = t && Array.isArray(t.db) ? t.db as number[] : [];
  const top = Math.max(FLOOR_DB, ...db);
  const loud = hz.map((f, i) => ({ f, d: db[i] })).filter((x) => x.d > FLOOR_DB && x.d >= top - RANGE_DB);
  return [
    `Live tap ${name}, real samples at ${String(j.rate)} Hz`,
    `Peak ${String(j.peak_db)} dB | RMS ${String(j.rms_db)} dB`,
    `Pitch: ${pitch}`,
    `Stereo: correlation ${String(st.correlation)} (lowest ${String(st.correlation_min)}), width ${String(st.width_db)} dB`,
    `Third octaves within ${RANGE_DB} dB of the loudest: ${loud.length ? loud.map((x) => `${x.f} Hz ${Math.round(x.d)}`).join(', ') : 'none'}`,
  ].join('\n');
}
