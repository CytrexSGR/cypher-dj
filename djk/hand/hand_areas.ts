// The range a regler path takes, for the refusal ausserhalb_bereich (core receipt status 6): the core answers only the status, so the
// hand names the range from the table of the tool description and of the core (signalbox controls.cpp, tool_controls.h). Only rows whose range one of them
// states; others stay without. The ins/* stages are not here: regler refuses them with ueber_projekt before the core sees them.
import { chainSlotOf } from '../ui/chain.ts';
export interface Bereich { min: number; max: number; einheit: string }
const TABELLE: [RegExp, Bereich][] = [
  [/\/fader$/, { min: -200, max: 0, einheit: 'dB' }],
  [/\/trim$/, { min: -24, max: 24, einheit: 'dB' }],
  [/\/eq\/(tief|mitte|hoch)$/, { min: -200, max: 6, einheit: 'dB' }],
  [/\/filter$/, { min: -1, max: 1, einheit: '' }],
  [/\/kill\/(tief|mitte|hoch)$/, { min: 0, max: 1, einheit: 'switch' }],
  [/\/komp\/an$/, { min: 0, max: 1, einheit: 'switch' }],
  [/\/komp\/schwelle$/, { min: -60, max: 0, einheit: 'dB' }],
  [/\/komp\/ratio$/, { min: 1, max: 20, einheit: '' }],
  [/\/komp\/attack$/, { min: 0.1, max: 100, einheit: 'ms' }],
  [/\/komp\/release$/, { min: 10, max: 1000, einheit: 'ms' }],
  [/\/komp\/makeup$/, { min: 0, max: 24, einheit: 'dB' }],
  [/\/komp\/mix$/, { min: 0, max: 1, einheit: '' }],
  [/\/gate\/schwelle$/, { min: -90, max: 0, einheit: 'dBFS' }],
  [/\/gate\/hysterese$/, { min: 0, max: 24, einheit: 'dB' }],
  [/\/gate\/ratio$/, { min: 1, max: 100, einheit: '' }],
  [/\/gate\/bereich$/, { min: -120, max: 0, einheit: 'dB' }],
  [/\/gate\/attack$/, { min: 0.1, max: 500, einheit: 'ms' }],
  [/\/gate\/hold$/, { min: 0, max: 2000, einheit: 'ms' }],
  [/\/gate\/release$/, { min: 1, max: 5000, einheit: 'ms' }],
  [/\/util\/balance$/, { min: -1, max: 1, einheit: '' }],
  [/\/util\/breite$/, { min: 0, max: 200, einheit: '%' }],
  [/\/util\/bassmono$/, { min: 0, max: 500, einheit: 'Hz' }],
  [/\/send\/\d$/, { min: -200, max: 0, einheit: 'dB' }],
  [/\/bk\/\d+$/, { min: 0, max: 1, einheit: '' }],
  [/^fx\/\d\/notenwert$/, { min: 1 / 32, max: 4, einheit: '' }],
  [/^fx\/\d\/rueckkopplung$/, { min: 0, max: 0.95, einheit: '' }],
  [/^fx\/\d\/rueckweg$/, { min: -200, max: 0, einheit: 'dB' }],
  [/\/mb\/an$/, { min: 0, max: 1, einheit: 'switch' }],
  [/\/mb\/grenze_(tief|hoch)$/, { min: 20, max: 20000, einheit: 'Hz' }],
  [/\/mb\/(tief|mitte|hoch)\/schwelle$/, { min: -60, max: 0, einheit: 'dB' }],
  [/\/mb\/(tief|mitte|hoch)\/ratio$/, { min: 1, max: 20, einheit: '' }],
  [/\/mb\/(tief|mitte|hoch)\/attack$/, { min: 0.1, max: 500, einheit: 'ms' }],
  [/\/mb\/(tief|mitte|hoch)\/release$/, { min: 1, max: 5000, einheit: 'ms' }],
  [/\/mb\/(tief|mitte|hoch)\/knie$/, { min: 0, max: 24, einheit: 'dB' }],
  [/\/mb\/(tief|mitte|hoch)\/makeup$/, { min: -24, max: 24, einheit: 'dB' }],
  [/\/mb\/(tief|mitte|hoch)\/umgehen$/, { min: 0, max: 1, einheit: 'switch' }],
  [/\/lim\/an$/, { min: 0, max: 1, einheit: 'switch' }],
  [/\/lim\/decke$/, { min: -60, max: 0, einheit: 'dBFS' }],
  [/\/lim\/abklingen$/, { min: 1, max: 2000, einheit: 'ms' }],
  [/^duck\/tiefe$/, { min: -24, max: 0, einheit: 'dB' }],
  [/^duck\/release$/, { min: 50, max: 600, einheit: 'ms' }],
  [/^color\/param$/, { min: 0, max: 1, einheit: '' }],
];
export function bereichVon(pfad: string): Bereich | null {
  for (const [re, b] of TABELLE) if (re.test(pfad)) return b;
  const kette = /^(.+)\/(on|mix)$/.exec(pfad);   // the switch and the dry/wet of an effect-chain slot
  return kette && chainSlotOf(kette[1]) ? { min: 0, max: 1, einheit: kette[2] === 'on' ? 'switch' : '' } : null;
}
export function bereichText(pfad: string, nach: unknown, b: Bereich): string {
  return `${pfad} takes ${b.min}..${b.max}${b.einheit ? ` ${b.einheit}` : ''}, ${nach} is outside`;
}
