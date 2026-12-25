// Effect chains of the console strips and the DJ master (INTERFACES section 1.5, "Effect chains"): the names of the slots, the order code and the
// chain rows. Pure leaf module (contract imports only): the page server, the project model and the scene plan read the same names. Slot 1 is the strip
// itself (deck/1, master), slot n is <strip>.<n>; the slot count and the strips come from pult.json.
import { pultChainExtraSlots, pultChainSeparator, pultChainSlots, pultChainStrips } from '../contract/pult.ts';

export const CHAIN_STRIPS: readonly string[] = pultChainStrips;
export const CHAIN_NUMBERS: readonly number[] = Array.from({ length: pultChainSlots }, (_, i) => i + 1);
export const slotName = (strip: string, n: number): string => (n === 1 ? strip : `${strip}${pultChainSeparator}${n}`);
export const chainSlotNames = (strip: string): string[] => CHAIN_NUMBERS.map((n) => slotName(strip, n));
/** Every slot name: the strips (slot 1), then slots 2.. strip by strip. */
export const CHAIN_SLOT_NAMES: readonly string[] = [...pultChainStrips, ...pultChainExtraSlots];
const SLOT_OF = new Map<string, { strip: string; slot: number }>(CHAIN_STRIPS.flatMap((strip) => CHAIN_NUMBERS.map((slot) => [slotName(strip, slot), { strip, slot }])));
/** The strip and slot number of a slot name, null for anything else (fx/3, fx/4, a stream). */
export const chainSlotOf = (name: string): { strip: string; slot: number } | null => SLOT_OF.get(name) ?? null;

export const onRow = (slot: string): string => `${slot}/on`;
export const mixRow = (slot: string): string => `${slot}/mix`;
export const orderRow = (strip: string): string => `${strip}/order`;

const PERMUTATIONS: number = CHAIN_NUMBERS.reduce((a, n) => a * n, 1);

/** The slot numbers in playing order for a value of <strip>/order (a Lehmer code, 0 = slot order; outside the range it is 0, as in the core). */
export function orderDecode(code: number): number[] {
  let rest = Number.isInteger(code) && code >= 0 && code < PERMUTATIONS ? code : 0;
  const pool = [...CHAIN_NUMBERS], out: number[] = [];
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
export function orderEncode(order: unknown): number | null {
  if (!Array.isArray(order) || order.length !== CHAIN_NUMBERS.length) return null;
  const pool = [...CHAIN_NUMBERS];
  let code = 0, weight = PERMUTATIONS;
  for (const n of order) {
    const d = pool.indexOf(n as number);
    if (d < 0) return null;
    weight /= pool.length;
    code += d * weight;
    pool.splice(d, 1);
  }
  return code;
}

/** `regler` plus the order, on and mix rows of every strip that carries a graph in `graphen`, at their defaults where `regler` has no value. The core
 *  reports a row only once it has left its default, so a scene (or a comparison with the live state) has to write the defaults out, or a later reorder,
 *  switch or mix would survive a load. A new object; `regler` is not changed. */
export function mitKettenZeilen(regler: Readonly<Record<string, number>>, graphen: Readonly<Record<string, string>>): Record<string, number> {
  const aus: Record<string, number> = { ...regler };
  for (const [name, graph] of Object.entries(graphen)) {
    const s = graph ? chainSlotOf(name) : null;
    if (!s) continue;
    aus[orderRow(s.strip)] ??= 0;
    aus[onRow(name)] ??= 1;
    aus[mixRow(name)] ??= 1;
  }
  return aus;
}

/** A copy of `regler` for showing it: an order row is given as the order it stands for ([2,1,3,4]), never as the code. */
export function zeigeRegler(regler: Readonly<Record<string, number>>): Record<string, number | number[]> {
  return Object.fromEntries(Object.entries(regler).map(([p, w]) => {
    const strip = p.endsWith('/order') ? p.slice(0, -'/order'.length) : null;
    return [p, strip !== null && CHAIN_STRIPS.includes(strip) ? orderDecode(w) : w];
  }));
}
