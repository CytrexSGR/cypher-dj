// RAWLINE knob names for the sender page when no panel is loaded: nr -> panel name, derived from the ONE knob table (public/maschine/rawline_table.js).
// Knob 31 stays free.
import { RW_KNOEPFE } from '../../maschine/rawline_table.js';

export const RAWLINE_NAMEN = Object.fromEntries(RW_KNOEPFE.map(([nr, , name]) => [nr, name]));
