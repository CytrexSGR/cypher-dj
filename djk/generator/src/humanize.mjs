// Rack W3-B: humanize of a kit stream, applied in the generator (the core only parses and range-checks the keys, kit_param.h KIT_HUMANIZE_FELDER).
// `humanize_ms` (0..30) shifts the onset by 0..ms and `humanize_vel` (0..0.5) scales the velocity by 1 +- vel. Both offsets are a pure function of
// (beat, note, pattern number): a window that is planned again (a re-sent window, a window cut at another beat, a kit reload) gives the same offsets, and a
// new pattern text (a new pattern number) gives new ones. No random generator, no state.
//
// The time offset is never negative. It travels as seconds on the tail pair `nudge` (code 106, adds to the pad default and to a pattern's own `.nudge()`),
// because the core starts a voice in the block that holds its onset and has no look-ahead: a later onset waits in the voice, an earlier one could fall into a
// block that has already run. The velocity offset is relative, so a soft hit stays soft.

// The limits of kit_param.h (KIT_HUMANIZE_FELDER); pinned against the header by humanize.test.mjs.
export const HUMANIZE_MS_MAX = 30;
export const HUMANIZE_VEL_MAX = 0.5;

const ZWEI32 = 4294967296;
const klemme = (x, a, b) => Math.min(b, Math.max(a, x));

// 32 bit murmur3 style mix of integer words.
function mische(woerter) {
  let h = 0x9e3779b9 | 0;
  for (const w of woerter) {
    let k = Math.imul(w | 0, 0xcc9e2d51);
    k = (k << 15) | (k >>> 17);
    k = Math.imul(k, 0x1b873593);
    h ^= k;
    h = (h << 13) | (h >>> 19);
    h = (Math.imul(h, 5) + 0xe6546b64) | 0;
  }
  h ^= woerter.length;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * The offsets of one hit. `hm` = {ms, vel} (amounts from kit.json), `beat` = onset beat of the pattern, `note` = note of the kit, `nr` = pattern number of the
 * plan entry, `velocity` = the velocity of the hit (0..1). Returns {nudge (seconds, 0..ms/1000), velocity (0..1)}.
 */
export function humanisiere(hm, beat, note, nr, velocity) {
  const ms = klemme(Number(hm?.ms) || 0, 0, HUMANIZE_MS_MAX);
  const vel = klemme(Number(hm?.vel) || 0, 0, HUMANIZE_VEL_MAX);
  const ticks = Math.round(beat * 1e6);   // 1e-6 beat: float noise of the same beat computed twice does not change the hash
  const schluessel = [Math.floor(ticks / ZWEI32), ticks - Math.floor(ticks / ZWEI32) * ZWEI32, note, nr ?? 0];
  const u = (salz) => mische([...schluessel, salz]) / ZWEI32;
  return {
    nudge: ms > 0 ? (u(1) * ms) / 1000 : 0,
    velocity: vel > 0 ? klemme(velocity * (1 + (2 * u(2) - 1) * vel), 0, 1) : velocity,
  };
}
