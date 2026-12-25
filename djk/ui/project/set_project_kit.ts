// Set to project, the drum kit of stream 1: a combined kit `a+b` becomes its two parts, and each hit of a pattern goes to the part that played it.
// The rule is the one of the live generator (generator/src/kit.mjs): the variants of a sound count over both kits, `n` runs in that ring, the second
// kit wins where both name the same variant, and a sound or variant neither kit has is silent. Pure: the kit sounds come in through `klaenge`.
import type { EreignisSieb, KitKlang, MusterEreignis } from './pattern_clip.ts';

export type KitKlaenge = (name: string) => readonly KitKlang[] | null;
/** One part of the kit that played: the kit a project track can name, and which hits are its own (absent: the kit cannot be read, all hits). */
export interface KitTeil { kit: string; sieb?: EreignisSieb }

// per sound the variant names in the order a project kit counts them
function baenke(klaenge: readonly KitKlang[]): Map<string, string[]> {
  const aus = new Map<string, { v: number; name: string }[]>();
  for (const k of klaenge) {
    const [s, v] = k.name.split(':');
    aus.set(s, [...(aus.get(s) ?? []), { v: Number(v ?? 0), name: `${s}:${Number(v ?? 0)}` }]);
  }
  return new Map([...aus].map(([s, l]) => [s, l.sort((a, b) => a.v - b.v).map((x) => x.name)]));
}

/** The parts of the kit target `ziel`; `still` hears every sound whose hits are silent. */
export function kitTeile(ziel: string, klaenge: KitKlaenge, still: (klang: string) => void): KitTeil[] {
  const [a, b] = ziel.split('+');
  const erster = klaenge(a);
  if (erster === null) return [{ kit: a }];
  const zweiter = b ? klaenge(b) : null;
  const teile = zweiter ? [{ kit: a, b: baenke(erster) }, { kit: b, b: baenke(zweiter) }] : [{ kit: a, b: baenke(erster) }];
  const sieb = (teil: number): EreignisSieb => (ereignisse) => ereignisse.flatMap((e): MusterEreignis[] => {
    const s = e.werte.s;
    if (typeof s !== 'string') { still('(no sound name)'); return []; }
    const anzahl = teile.reduce((n, x) => n + (x.b.get(s)?.length ?? 0), 0);
    if (anzahl === 0) { still(s); return []; }
    const n = e.werte.n;
    const idx = n !== undefined && n !== '' && Number.isFinite(Number(n)) ? Math.max(0, Math.floor(Number(n))) % anzahl : 0;
    const name = `${s}:${idx}`;
    let wo = teile.length - 1;
    while (wo >= 0 && !teile[wo].b.get(s)?.includes(name)) wo--;
    if (wo < 0) { still(name); return []; }
    return wo === teil ? [{ ...e, werte: { ...e.werte, n: teile[teil].b.get(s)!.indexOf(name) } }] : [];
  });
  return teile.map((x, i) => ({ kit: x.kit, sieb: sieb(i) }));
}
