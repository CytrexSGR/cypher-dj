// POST /rack/pad_aus_schnitt (Strudel machine W4-B): slices of a stored workbench cut onto consecutive pads of the stream's kit, the "to rack pad" target of the
// cut dialog. {strom?, kit?, note, id, scheiben: number[], banken?: string[]}; the slices go onto note, note + 1, ... in slice order. The writer is the rack's own
// (pad_audio.ts); the audio is read by sampler/kit.ts schnittStuecke.
import { KitFehler } from '../../project/kit_storage.ts';
import { schnittStuecke, type KitOrdner } from '../../sampler/kit.ts';
import { SchnittFehler } from '../../sampler/schnitt.ts';
import type { PadAuftrag, PadErgebnis } from './pad_audio.ts';
import type { PadAusSchnittAntwort } from './contract.ts';

export interface PadSchnittDeps {
  ordner: () => KitOrdner;
  legePads: (a: PadAuftrag) => Promise<PadErgebnis[]>;
  nichtGestoppt: () => void;
}

const SCHLUESSEL = ['strom', 'kit', 'note', 'id', 'scheiben', 'banken'];

/** The handler of POST /rack/pad_aus_schnitt. */
export function padAusSchnittKern(dep: PadSchnittDeps): (d: Record<string, unknown>) => Promise<PadAusSchnittAntwort> {
  return async (d) => {
    dep.nichtGestoppt();
    for (const k of Object.keys(d)) if (!SCHLUESSEL.includes(k)) throw new KitFehler(400, 'argument_ungueltig', `${k}: the request has no field of that name`);
    if (typeof d.id !== 'string' || d.id === '') throw new KitFehler(400, 'argument_ungueltig', 'id: the id of a cut expected');
    let s;
    try { s = schnittStuecke({ id: d.id, scheiben: d.scheiben as number[], ...(d.banken !== undefined ? { banken: d.banken as string[] } : {}) }, dep.ordner()); } catch (e) {
      if (e instanceof SchnittFehler) throw new KitFehler(e.code, e.grund, e.text);
      throw e;
    }
    const r = await dep.legePads({ strom: d.strom, kit: d.kit, note: d.note, stuecke: s.stuecke.map((x) => ({ daten: x.daten, quelle: x.quelle, ...(x.bank !== undefined ? { name: x.bank } : {}) })) });
    return { ok: true, pads: r.map((p) => ({ note: p.note, name: p.name, frames: p.frames })) };
  };
}
