// RAWLINE housing: the registry of the pages built here. The shell (rawline_gehaeuse.js, VOICE page and head line) calls
//   RAWLINE_SEITEN[name](slot, kontext) -> { zeichne(), schliesse(), wurzel }     for name 'stack' | 'bands'
// and keeps the returned page while its tab is open (page context: see rawline_controls.js).
import { baueStackSeite } from './rawline_stack.js';
import { baueBaenderSeite } from './rawline_bands.js';

export const RAWLINE_SEITEN = { stack: baueStackSeite, bands: baueBaenderSeite };
export const RAWLINE_SEITEN_NAMEN = ['voice', 'stack', 'bands'];
