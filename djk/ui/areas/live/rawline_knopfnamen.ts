// The panel names of the RAWLINE knobs (knob number -> English panel name), for the page server's regie labels. Derived from the ONE knob table
// `public/maschine/rawline_table.js` (compared with `rawline_vorgaben.py` by a test); knob 31 stays free.
import { RW_KNOEPFE } from '../../public/maschine/rawline_table.js';

export const RAWLINE_KNOPF_NAMEN: Readonly<Record<number, string>> = Object.fromEntries(RW_KNOEPFE.map(([nr, , name]) => [nr, name as string]));
