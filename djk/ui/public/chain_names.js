// Effect chains as the page names them: the slots of a strip, the order code and the move of a chip. The page twin of ../chain.ts
// (tests/chain_model.test.mjs compares the two). Slot 1 is the strip itself (deck/1, master), slot n is <strip>.<n>; count and strips come from pult.json.
import { pultChainSlots, pultChainSeparator, pultChainStrips } from './pult.js';

export const CHAIN_STRIPS = pultChainStrips;
export const CHAIN_NUMBERS = Array.from({ length: pultChainSlots }, (_, i) => i + 1);
export const slotName = (strip, n) => (n === 1 ? strip : `${strip}${pultChainSeparator}${n}`);
const SLOT_OF = new Map(CHAIN_STRIPS.flatMap((strip) => CHAIN_NUMBERS.map((slot) => [slotName(strip, slot), { strip, slot }])));
/** The strip and slot number of a slot name, null for anything else (fx/3, a stream). */
export const chainSlotOf = (name) => SLOT_OF.get(name) ?? null;
/** The channel whose kind and limits a graph place takes: the strip of a slot name, else the name itself. */
export const stripOfSlot = (name) => SLOT_OF.get(name)?.strip ?? name;

export const onRow = (slot) => `${slot}/on`;
export const mixRow = (slot) => `${slot}/mix`;
export const orderRow = (strip) => `${strip}/order`;

const PERMUTATIONS = CHAIN_NUMBERS.reduce((a, n) => a * n, 1);

/** The slot numbers in playing order for a value of <strip>/order (a Lehmer code, 0 = slot order; outside the range it is 0). */
export function orderDecode(code) {
  let rest = Number.isInteger(code) && code >= 0 && code < PERMUTATIONS ? code : 0;
  const pool = [...CHAIN_NUMBERS], out = [];
  let weight = PERMUTATIONS;
  while (pool.length > 0) {
    weight /= pool.length;
    const d = Math.floor(rest / weight);
    rest -= d * weight;
    out.push(pool.splice(d, 1)[0]);
  }
  return out;
}

/** The code of an order such as [2,1,3,4], null when it is not a permutation of the slot numbers. */
export function orderEncode(order) {
  if (!Array.isArray(order) || order.length !== CHAIN_NUMBERS.length) return null;
  const pool = [...CHAIN_NUMBERS];
  let code = 0, weight = PERMUTATIONS;
  for (const n of order) {
    const d = pool.indexOf(n);
    if (d < 0) return null;
    weight /= pool.length;
    code += d * weight;
    pool.splice(d, 1);
  }
  return code;
}

/** The order with the entry at position `from` inserted at position `to` (0-based, clamped): the others close up behind it. */
export function moveInOrder(order, from, to) {
  const aus = [...order];
  const [was] = aus.splice(from, 1);
  aus.splice(Math.max(0, Math.min(aus.length, to)), 0, was);
  return aus;
}
