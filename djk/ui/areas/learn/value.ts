// The value a learned Baukasten knob has right now (0..1), so a controller with motor faders or endless encoders can take it over (the Launch
// Control 3 picks up a CC sent back to an encoder, djk/hand_bruecke/lc3.py): after a sound preset, a program change or a mouse move the encoder
// continues from the real value instead of jumping.
// spur/<slot>/bk/<k>: the value of the project track on that slot (geraet.parameter.k<k>, BK_KNOPF_VORGABE when untouched). The core row is only a
// transient override that the write-back (areas/controller/zurueck.ts) stores in the project 400 ms after the last grip, so the project is the truth.
// rack/<slot>/m<n>: the stored macro value of the rack on that slot (the project, as for a track knob; the write-back is zurueck.ts).
// grp/<n>/fader, grp/<n>/send/<r>, ret/<n>/fader, pm/fader (dB rows): the project value mapped back through the core fader curve;
// ret/<n>/hall/<f>: the project value.
// spur/<slot>/bk/<k> on a machine track (S4): the value that sounds (BereichKontext.maschine.klingenderWert: live value, else the kit of the running cell, else the device value), since
// the knob of a machine is turned live and the project does not know it.
// <channel>/bk/<n> (a live channel): the last value the kern reported for the row (/e/regler), undefined before the first report.
import type { BereichKontext } from '../../http/router.ts';
import { BK_KNOPF_VORGABE } from '../../project/model.ts';
import { insertZeileVon, rackMakroVon, spurVonSlot, streifenZeileVon } from './beschriftung.ts';

const SPUR_KNOPF = /^spur\/([1-9][0-9]*)\/bk\/([1-9][0-9]?)$/;
const KANAL_KNOPF = /^.+\/bk\/\d+$/;

// A dB strip row (fader, send) is the core's fader curve (core/signalbox/src/controls.cpp, KurvenTyp::fader_db, max +6 dB: ReglerTabelle::zu_x):
// x = 10^((dB - 6) / 20), clamped to 0..1, silent (0) at or below the mute limit (-120 dB). A CC sets x, so x is what the controller takes over.
const FADER_MAX_DB = 6, STUMM_GRENZE_DB = -120;
export const dbZuX = (db: number): number => (db <= STUMM_GRENZE_DB ? 0 : Math.min(1, Math.max(0, 10 ** ((db - FADER_MAX_DB) / 20))));

export function wertVon(ctx: Pick<BereichKontext, 'projekt' | 'maschine'>, pfad: string, gemeldet: ReadonlyMap<string, number>): number | undefined {
  const rm = rackMakroVon(ctx, pfad);
  if (rm) return Number.isFinite(rm.wert) ? Math.min(1, Math.max(0, rm.wert)) : undefined;
  const iz = insertZeileVon(ctx, pfad);   // an insert row is linear in the core table: the stored value scaled onto its range
  if (iz) return iz.max > iz.min ? Math.min(1, Math.max(0, (iz.wert - iz.min) / (iz.max - iz.min))) : undefined;
  const sz = streifenZeileVon(ctx, pfad);   // a strip row: Hall values are 0..1, level and sends are dB on the core's fader curve
  if (sz) return sz.db ? dbZuX(sz.wert) : Math.min(1, Math.max(0, sz.wert));
  const m = SPUR_KNOPF.exec(pfad);
  if (m) {
    const g = spurVonSlot(ctx, Number(m[1]))?.geraet as { art?: string; name?: string; parameter?: Record<string, unknown> } | undefined;
    if (!g || g.art !== 'intern' || g.name !== 'bk') return undefined;
    const spur = spurVonSlot(ctx, Number(m[1]));
    const mw = spur ? ctx.maschine?.klingenderWert(spur.id, `k${Number(m[2])}`) : undefined;
    if (mw !== undefined) return Number.isFinite(mw) ? Math.min(1, Math.max(0, mw)) : BK_KNOPF_VORGABE;
    const w = g.parameter?.[`k${Number(m[2])}`];
    return typeof w === 'number' && Number.isFinite(w) ? Math.min(1, Math.max(0, w)) : BK_KNOPF_VORGABE;
  }
  if (!KANAL_KNOPF.test(pfad)) return undefined;
  const w = gemeldet.get(pfad);
  return w === undefined ? undefined : Math.min(1, Math.max(0, w));
}
