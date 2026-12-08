// Assembles the ANLZ files from a TrackSatz, in the section order of the reference.
//   .DAT  PMAI, PPTH, PVBR, PQTZ, PWAV, PWV2, PCOB (hot), PCOB (memory). PQTZ is left out without a raster, PWAV and PWV2 without a waveform.
//   .EXT  PMAI, PPTH, PWV3, PCOB (hot), PCOB (memory), PCO2 (hot), PCO2 (memory), PWV5, PWV4. The map of the reference files without PQT2: the payload
//         of PQT2 is not understood, so it is never written (whether the player needs it is a device question). PWV3, PWV5, PWV4 go without a waveform.
//   .2EX  PMAI, PPTH, PWV7, PWV6, PWVC. Without a waveform only PMAI and PPTH remain (the gains describe a waveform that is not there).
import type { TrackSatz } from '../model.ts';
import { pmai, ppth, pvbr, PMAI_KOPF } from './kopf.ts';
import { pcob, pco2 } from './cues.ts';
import { pqtz } from './bar.ts';
import { pwav, pwv2, pwv3, pwv4, pwv5, pwv6, pwv7, pwvc } from './wave.ts';

/** The `.DAT` file of one track. */
export function schreibeDat(t: TrackSatz): Buffer {
  const teile: Buffer[] = [ppth(t.stick_pfad), pvbr(t.rate_hz, t.dauer_s)];
  if (t.raster) teile.push(pqtz(t.raster));
  if (t.welle) teile.push(pwav(t.welle, t.dauer_s), pwv2(t.welle, t.dauer_s));
  teile.push(pcob(t.cues, 'hot'), pcob(t.cues, 'memory'));
  return mitKopf(teile);
}

function mitKopf(teile: Buffer[]): Buffer {
  const rumpf = Buffer.concat(teile);
  return Buffer.concat([pmai(PMAI_KOPF + rumpf.length), rumpf]);
}

/** The `.EXT` file of one track: detail waveform, both cue list forms, color waveform and color preview. */
export function schreibeExt(t: TrackSatz): Buffer {
  const teile: Buffer[] = [ppth(t.stick_pfad)];
  if (t.welle) teile.push(pwv3(t.welle, t.dauer_s));
  teile.push(pcob(t.cues, 'hot'), pcob(t.cues, 'memory'), pco2(t.cues, 'hot'), pco2(t.cues, 'memory'));
  if (t.welle) teile.push(pwv5(t.welle, t.dauer_s), pwv4(t.welle, t.dauer_s));
  return mitKopf(teile);
}

/** The `.2EX` file of one track: the 3-band detail, the 3-band preview and the gains. */
export function schreibe2ex(t: TrackSatz): Buffer {
  const teile: Buffer[] = [ppth(t.stick_pfad)];
  if (t.welle) teile.push(pwv7(t.welle, t.dauer_s), pwv6(t.welle, t.dauer_s), pwvc());
  return mitKopf(teile);
}
