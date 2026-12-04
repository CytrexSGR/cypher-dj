// The shared sender of step edits on an existing cell as note diffs (POST /maschine/noten), used by the RB-338 and the TAKT face (no DOM).
// At most one diff is in flight; edits meanwhile only change the drawing and go out as ONE more diff against the last SENT desired state:
// the cell of the last answer. Notes the face never knew (a recording that landed meanwhile, "foreign" ids) are never named in `weg`.
// `bestaetigt` stays until the page has re-read the write: the owner calls `vergiss()` when it drops `lokal`.
import { notenDiff } from './notes_diff.js';

/** The cell of unit `spur`, slot `slot` in a slim write answer `{ok, rev, zellen: [{spur, slot, zelle}]}`; null when the answer does not carry it. */
export const zelleAusAntwort = (j, spur, slot) => j?.zellen?.find((z) => z.spur === spur && z.slot === slot)?.zelle ?? null;

const inhaltKey = (n) => JSON.stringify(notenDiff([], [n]).dazu[0]);

/**
 * @param {{sende: Function, kopf: () => {platz: *, spur: number}, lokal: () => ({slot: number, spur?: number, zelle: object}|null),
 *   projektZelle: () => (object|null),
 *   offen: (d: number) => void, fehler: () => void, danach: () => void}} o
 */
export function neuerNotenSchreiber(o) {
  let bestaetigt = null, fremd = new Set(), flug = false;
  const schluessel = (l) => `${l.spur ?? ''}:${l.slot}`;
  function sende() {
    const l0 = o.lokal();
    if (flug || !l0) return Promise.resolve();
    const s = l0.slot, k0 = schluessel(l0);
    const basis = bestaetigt?.schluessel === k0 ? bestaetigt.zelle : o.projektZelle();
    const bekannt = (basis?.noten ?? []).filter((n) => !fremd.has(n.id));
    const { weg, dazu } = notenDiff(bekannt, l0.zelle.noten ?? []);
    const vorher = new Set((basis?.noten ?? []).map((n) => n.id));
    if (weg.length === 0 && dazu.length === 0) return Promise.resolve();
    flug = true; o.offen(1);
    const { platz, spur } = o.kopf();
    return o.sende('/maschine/noten', { platz, spur, slot: s, weg, dazu }).then((r) => {
      o.offen(-1); flug = false;
      if (!r?.ok) { vergiss(); o.fehler(); o.danach(); return undefined; }
      const zelle = zelleAusAntwort(r.j, spur, s);
      bestaetigt = zelle ? { schluessel: k0, zelle } : null;
      if (zelle) {   // a note of the answer that is neither from before nor one of ours (by content) came from another writer
        const unser = new Map();
        for (const n of dazu) unser.set(inhaltKey(n), (unser.get(inhaltKey(n)) ?? 0) + 1);
        for (const n of zelle.noten ?? []) {
          if (vorher.has(n.id)) continue;
          const k = inhaltKey(n);
          if ((unser.get(k) ?? 0) > 0) unser.set(k, unser.get(k) - 1); else fremd.add(n.id);
        }
      }
      const l = o.lokal();
      const weiter = l && schluessel(l) === k0 ? sende() : undefined;
      o.danach();
      return weiter;
    });
  }
  function vergiss() { bestaetigt = null; fremd = new Set(); }
  return { sende, vergiss, laeuft: () => flug };
}
