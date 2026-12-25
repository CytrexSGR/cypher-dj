// The XY pad of the DJ view's effect centre (public/xy_pad.js). One pad for every window and for the two learned controller knobs, so it lives here:
// the choice of target and axes, the gesture (engine.ts) and what it writes (targets.ts).
//   GET  /xy-pad  -> {ok, target, targets: [{id, short, label}], params: [{key, label, steps?}], x, y, pos: {x, y}, phase, held}
//   POST /xy-pad  {target?, x?, y?, hold?: bool, touch?: {x?: 0..1, y?: 0..1}, release?: true}  -> the same
//        `target` fx1 | fx2 | a chain slot: a strip or master (slot 1), or <strip>.<n> (only while the slot holds an effect graph: else 409 no_effect).
//        A `touch` is a finger that lies for FINGER_SILENCE_MS: it has to be said again before that, else the pad lets go (a page that is reloaded or
//        closed never says release). Every POST stands under the rule of POST /fx for Cypher.
// Event {a: 'xypad', f: {target, x, y, pos, phase, held, choice}} on the page stream while a gesture moves; `choice: true` when target or axes changed
// (read GET again). A controller knob has no finger to lift: its gesture ends after CONTROLLER_REST_MS without a value, unless HOLD is on.
import type http from 'node:http';
import type { BereichKontext, Route, Bereich } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { leseKoerper } from '../proj/area.ts';
import { PadGesture, type PadTarget } from './engine.ts';
import { chainSlotOf } from '../../chain.ts';
import { chainInfos, channelInfo, channelTarget, fxInfo, fxTarget, type PadZugang, type Quelle, type TargetInfo } from './targets.ts';

export const TICK_MS = 20;
export const CONTROLLER_REST_MS = 2500;
export const FINGER_SILENCE_MS = 1500;   // the page repeats a resting finger every 500 ms (public/xy_pad_finger.js)
const SEND_EVERY_MS = 40;   // the pages draw the trail from these

export interface XyPadOptionen extends PadZugang {
  /** The rule of POST /fx for Cypher (stopped, AUTO off): answers the request and returns true when it refuses. */
  riegel(a: http.ServerResponse): boolean;
  now?(): number;                      // test hook
  takt?(fn: () => void): () => void;   // test hook: the tick source, returns its stop
}

export interface XyPadBereich extends Bereich {
  /** A learned controller knob moved (position 0..1). */
  lern(achse: 'x' | 'y', wert: number): boolean;
  /** The page server ends: everything goes back now, held and ringing alike. */
  stop(): void;
}

export function xyPadBereich(ctx: BereichKontext, opt: XyPadOptionen): XyPadBereich {
  const now = opt.now ?? (() => Date.now());
  const takt = opt.takt ?? ((fn: () => void) => { const t = setInterval(fn, TICK_MS); t.unref(); return () => clearInterval(t); });
  let gesture = new PadGesture({ now });   // of the chosen target
  const ringing = new Map<string, PadGesture>();   // targets left while their tail rang: the tail goes on, the stand of before waits with it
  let fingerSeen: number | null = null;   // last word of a finger that lies on the field
  const achsen = new Map<string, { x: string; y: string }>();   // per target, the last choice
  let gewaehlt = 'fx1';
  let laeuft: (() => void) | null = null;
  let regler: number | null = null;   // time of the last value of a controller knob while its gesture runs
  let gesendet = 0;
  let ziel: PadTarget | null = null;

  const info = (id: string): TargetInfo | null => id === 'fx1' || id === 'fx2' ? fxInfo(opt, id === 'fx1' ? 1 : 2) : channelInfo(opt, id);
  const alle = (): TargetInfo[] => [fxInfo(opt, 1), fxInfo(opt, 2), ...chainInfos(opt)];
  const wahl = (i: TargetInfo) => {
    const a = achsen.get(i.id), da = (k: string | undefined) => i.params.some((p) => p.key === k);
    return { x: da(a?.x) ? a!.x : i.x, y: da(a?.y) ? a!.y : i.y };
  };
  const baue = (id: string, quelle: Quelle): PadTarget => id === 'fx1' || id === 'fx2' ? fxTarget(opt, id === 'fx1' ? 1 : 2, quelle) : channelTarget(opt, id, quelle);

  function stand() {
    const i = info(gewaehlt) ?? fxInfo(opt, 1);
    const { x, y } = wahl(i), g = gesture.state();
    const lese = g.target === i.id ? { x: g.x, y: g.y } : (() => { const t = baue(i.id, 'andreas'); return { x: t.read(x), y: t.read(y) }; })();
    return { ok: true, target: i.id, targets: alle().map((t) => ({ id: t.id, short: t.short, label: t.label })), params: i.params, x, y, pos: lese, phase: g.phase, held: g.held };
  }

  const melde = (choice = false) => {
    gesendet = now();
    const s = stand();
    ctx.verteile({ a: 'xypad', f: { target: s.target, x: s.x, y: s.y, pos: s.pos, phase: s.phase, held: s.held, choice } });
  };

  function tick(): void {
    if (regler !== null && now() - regler >= CONTROLLER_REST_MS) { regler = null; gesture.release(); melde(); }
    if (fingerSeen !== null && now() - fingerSeen >= FINGER_SILENCE_MS) { fingerSeen = null; gesture.release(); melde(); }
    for (const [id, g] of ringing) if (!g.tick()) ringing.delete(id);
    const ran = gesture.active();
    if (!gesture.tick()) {
      regler = null; fingerSeen = null;
      if (ran) melde();
      if (!ringing.size) { laeuft?.(); laeuft = null; }
      return;
    }
    if (gesture.state().phase !== 'tail' && now() - gesendet >= SEND_EVERY_MS) melde();   // a ringing tail moves nothing on the field
  }
  const starte = () => { laeuft ??= takt(tick); };

  function waehle(d: { target?: unknown; x?: unknown; y?: unknown }): string | null {
    const id = d.target === undefined ? gewaehlt : String(d.target);
    const i = info(id);
    if (!i) return id === 'fx1' || id === 'fx2' || chainSlotOf(id) ? 'no_effect' : 'target';
    const alt = wahl(i), x = d.x === undefined ? alt.x : String(d.x), y = d.y === undefined ? alt.y : String(d.y);
    if (!i.params.some((p) => p.key === x) || !i.params.some((p) => p.key === y)) return 'param';
    if (id === gewaehlt && x === alt.x && y === alt.y) return null;
    const held = gesture.state().held;
    // the old pair goes back before the new one is chosen; a ringing tail of another target is left alone
    if (id !== gewaehlt && gesture.state().phase === 'tail') { ringing.set(gewaehlt, gesture); gesture = new PadGesture({ now }); }
    else gesture.stop();
    if (id !== gewaehlt) { const back = ringing.get(id); if (back) { ringing.delete(id); gesture = back; } }
    gesture.hold(held);
    gewaehlt = id;
    achsen.set(id, { x, y });
    return null;
  }

  function fasse(px: number | null, py: number | null, quelle: Quelle): boolean {
    if (!info(gewaehlt)) waehle({ target: 'fx1' });   // its effect was taken out: the field shows FX1 (stand), so a finger or a learned knob plays FX1
    const i = info(gewaehlt);
    if (!i) return false;
    const { x, y } = wahl(i);
    if (!gesture.active() || ziel?.id !== i.id) ziel = baue(i.id, quelle);
    gesture.touch(ziel!, x, y, px, py);
    starte();
    return true;
  }

  const anteil = (v: unknown): number | null => (typeof v === 'number' && v >= 0 && v <= 1 ? v : null);

  async function post(q: http.IncomingMessage, a: http.ServerResponse): Promise<void> {
    let d: Record<string, unknown>;
    try { d = await leseKoerper(q); } catch { return json(a, 400, { fehler: 'json' }); }
    if (opt.riegel(a)) return;   // every POST may write: another target or axis puts the old ones back, release lets an effect go
    const vorher = `${gewaehlt}|${JSON.stringify(achsen.get(gewaehlt))}`;
    if (d.target !== undefined || d.x !== undefined || d.y !== undefined) {
      const fehler = waehle(d);
      if (fehler) return json(a, fehler === 'no_effect' ? 409 : 400, { fehler });
    }
    const geaendert = vorher !== `${gewaehlt}|${JSON.stringify(achsen.get(gewaehlt))}`;
    if (d.hold !== undefined) {
      if (typeof d.hold !== 'boolean') return json(a, 400, { fehler: 'hold' });
      gesture.hold(d.hold);
    }
    if (d.touch !== undefined) {
      const t = (d.touch ?? {}) as Record<string, unknown>;
      for (const k of ['x', 'y']) if (t[k] !== undefined && t[k] !== null && anteil(t[k]) === null) return json(a, 400, { fehler: 'touch' });
      regler = null;   // a finger has it now
      if (!fasse(anteil(t.x), anteil(t.y), ctx.quelle())) return json(a, 409, { fehler: 'no_effect' });
      fingerSeen = now();
    }
    if (d.release === true) { regler = null; fingerSeen = null; gesture.release(); if (gesture.active()) starte(); }
    if (geaendert || d.hold !== undefined || d.release === true) melde(geaendert);
    json(a, 200, stand());
  }

  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/xy-pad', schutz: 'offen', handler: (_q, a) => json(a, 200, stand()) },
    { methode: 'POST', pfad: '/xy-pad', schutz: 'fremdePost', handler: post },
  ];

  return {
    name: 'xy_pad',
    routen,
    lern(achse, wert) {
      if (ctx.kiGestoppt() && ctx.quelle() === 'cypher') return false;
      const v = anteil(wert);
      if (v === null) return false;
      if (!fasse(achse === 'x' ? v : null, achse === 'y' ? v : null, 'andreas')) return false;
      regler = now();
      return true;
    },
    stop() {
      regler = null; fingerSeen = null;
      gesture.stop();
      for (const g of ringing.values()) g.stop();
      ringing.clear();
      laeuft?.(); laeuft = null;
    },
  };
}
