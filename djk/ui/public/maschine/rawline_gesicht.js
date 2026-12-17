// RAWLINE housing: where the workbench region finds the face of a RAWLINE machine (werkbank/machine.js, `faceFuer`). The face is the housing of the VOICE
// page (rawline_gehaeuse.js); this module holds it so that the workbench does not import a file that a parallel task builds.
// JOIN: when rawline_gehaeuse.js exists, replace the `let f = null` below by
//   import { baueRawlineGehaeuse } from './rawline_gehaeuse.js'; let f = baueRawlineGehaeuse;
// (until then `setzeRawlineGesicht(f)` registers a face, and the workbench shows the placeholder text of an unknown face).
import { baueRawlineGehaeuse } from './rawline_gehaeuse.js';
let f = baueRawlineGehaeuse;
/** Registers the face builder `f(slot, ctx) -> { zeichne(), schliesse() }` (or null). */
export const setzeRawlineGesicht = (g) => { f = typeof g === 'function' ? g : null; };
/** The face builder of a RAWLINE machine, or null while none is registered. */
export const rawlineGesicht = () => f;
