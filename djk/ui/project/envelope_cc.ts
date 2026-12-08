// Regler überall, strand F: clip envelopes on a Surge CC (`geraet.cc<c>`, absolute 0..1). The core takes one absolute lane per CC and track,
// so the playback folds the
// envelopes of the track's clips like `send.<id>` does (envelope_send.ts): inside a clip copy the envelope, between and after the copies
// the end value of the copy
// before (a CC is sticky, there is no base value), before the first copy its first value. Every copy edge is a jump pair. Pure.
import type { Punkt } from './lane.ts';
import { hkStrecke } from './envelope.ts';
import { FORM_NR, falte, kopienVon, type Kopie } from './envelope_send.ts';
import { MAX_LANE_PUNKTE, type Clip, type Spur } from './model.ts';
import { istSurgeCcZiel, istSurgeGeraet } from './surge_cc.ts';
import { WiedergabeFehler, type WAuto } from './playback.ts';

/** The absolute lanes of a Surge track plus one folded `geraet.cc<c>` lane per CC that has envelopes on the track's clips (the lane of that CC
 * in `absolut`, if any, is replaced).
 *  A track that is no Surge host, or no cc envelope: `absolut` as it came. */
export function ccLanen(absolut: WAuto[], clips: readonly Clip[], spur: Spur): WAuto[] {
  if (!istSurgeGeraet(spur.geraet)) return absolut;
  const jeZiel = new Map<string, Kopie[]>();
  for (const c of [...clips].sort((a, b) => a.start_beat - b.start_beat)) {
    if (c.art !== 'midi') continue;
    for (const hk of c.huellkurven ?? []) {
      if (!istSurgeCcZiel(hk.ziel)) continue;
      const liste = jeZiel.get(hk.ziel) ?? [];
      for (const [k0, laenge] of kopienVon(c)) liste.push({ a: c.start_beat + k0, k0, laenge, hk, loop: c.loop_beats });
      jeZiel.set(hk.ziel, liste);
    }
  }
  let aus = absolut;
  for (const [ziel, kopien] of jeZiel) {
    kopien.sort((x, y) => x.a - y.a);
    const erste: Punkt | undefined = hkStrecke(kopien[0].hk, kopien[0].k0, kopien[0].laenge, kopien[0].loop)[0];
    const punkte = falte(kopien, [], erste?.wert ?? 0, ziel, true);
    if (punkte.length > MAX_LANE_PUNKTE) {
      throw new WiedergabeFehler('zu_gross', `${ziel} envelopes of ${spur.id}: ${punkte.length} lane points > ${MAX_LANE_PUNKTE}`);
    }
    const lane: WAuto = { ziel: ziel as WAuto['ziel'], punkte: punkte.map((q): [number, number, number] => [q.beat, q.wert, FORM_NR[q.form ?? 'linear']]) };
    aus = [...aus.filter((l) => l.ziel !== ziel || l.relativ), lane];
  }
  return aus;
}
