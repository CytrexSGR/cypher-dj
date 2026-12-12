// Wave edit core, extended: op lists that may hold the ops which render through a program (dehnen, tonhoehe, preverb). Same contract as `wendeAn` of core.ts
// (a new buffer, the frame map of all ops, short texts of ops), but async. Every op of core.ts runs as there.
import { abbildung, wendeEineAn } from './core.ts';
import { dehnen, tonhoehe } from './dehnen.ts';
import { preverb } from './preverb.ts';
import { ASYNC_OPS, EDIT_MAX_FRAMES, MAX_OPS, WaveFehler, type EditOp } from './model.ts';

/** True when the list holds an op that renders through a program. */
export const hatAsyncOp = (ops: readonly EditOp[]): boolean => ops.some((o) => ASYNC_OPS.has(o.op));

/** One op, async ones included. */
export async function wendeEineAnAsync(d: Float32Array, op: EditOp): Promise<{ daten: Float32Array; meldung?: string }> {
  const vorher = d.length / 2;
  switch (op.op) {
    case 'dehnen': {
      const daten = await dehnen(d, op.faktor, op.bereich);
      return { daten, meldung: `stretched x${op.faktor}: ${vorher} -> ${daten.length / 2} frames` };
    }
    case 'tonhoehe': {
      const st = op.halbtoene + (op.cent ?? 0) / 100;
      return { daten: await tonhoehe(d, op.halbtoene, op.cent ?? 0, op.formant === true, op.bereich), meldung: `pitch ${st >= 0 ? '+' : ''}${Math.round(st * 100) / 100} semitones` };
    }
    case 'preverb': {
      const daten = await preverb(d, op.einsatz, op.vorlauf_ms, op.hall);
      return { daten, meldung: `pre-verb of ${op.vorlauf_ms} ms before frame ${op.einsatz}${daten.length / 2 > vorher ? ` (the buffer grew by ${daten.length / 2 - vorher} frames at the front)` : ''}` };
    }
    default: return wendeEineAn(d, op);
  }
}

/** Applies the ops in order. `aufloesen` (batch) turns an op into the op to apply, knowing the length of the buffer at that point. A result with NaN or Inf is
 *  refused `nicht_endlich` (422). */
export async function wendeAnAsync(d: Float32Array, ops: EditOp[], opt: { aufloesen?: (op: EditOp, frames: number) => EditOp } = {}):
  Promise<{ daten: Float32Array; abbilden: (f: number) => number; meldungen: string[] }> {
  if (d.length / 2 > EDIT_MAX_FRAMES) throw new WaveFehler(422, 'zu_lang', `the edit core takes at most ${EDIT_MAX_FRAMES / 48000 / 60} min of audio`);
  if (ops.length > MAX_OPS) throw new WaveFehler(422, 'zu_viele_ops', `at most ${MAX_OPS} ops per clip`);
  let daten = d;
  const karten: ((f: number) => number)[] = [], meldungen: string[] = [];
  for (const [i, o] of ops.entries()) {
    const op = opt.aufloesen ? opt.aufloesen(o, daten.length / 2) : o;
    try {
      const vorher = daten.length / 2, r = await wendeEineAnAsync(daten, op);
      karten.push(abbildung(op, vorher));
      daten = r.daten;
      if (r.meldung) meldungen.push(r.meldung);
    } catch (e) {
      if (e instanceof WaveFehler) throw new WaveFehler(e.code, e.grund, `ops[${i}] (${op.op}): ${e.text}`);
      throw e;
    }
  }
  for (let i = 0; i < daten.length; i++) if (!Number.isFinite(daten[i])) throw new WaveFehler(422, 'nicht_endlich', `the result has a non-finite sample at frame ${i >> 1}`);
  return { daten: daten === d ? d.slice() : daten, abbilden: (f) => karten.reduce((x, k) => k(x), f), meldungen };
}
