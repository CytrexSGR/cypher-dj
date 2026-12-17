// Rack W2-D: the tail pairs [code, value] a kit sound takes from a Strudel hap value (codes 80..107 of contract/osc_addresses.ts), in the order of KIT_FELDER.
// A pair is sent exactly when the hap carries the key (and the value is a finite number); an absent key means "the pad default applies in the core". The
// generator never infers pad defaults, so a pad edit cannot leave a stale default in a window that was sent before.
import { ERZ_PARAMETER } from '../../contract/osc_addresses.ts';
import { KIT_FELDER, FTYPE } from './fields_bekannt.mjs';

const zahl = (x) => (x == null || x === '' ? NaN : Number(x));

export function kitPaare(v) {
  const paare = [];
  if (v == null || typeof v !== 'object') return paare;
  for (const [key, name] of KIT_FELDER) {
    let w;
    if (name === 'gain') {
      // gain times postgain (superdough applies both); velocity stays its own field
      if (v.gain == null && v.postgain == null) continue;
      w = (v.gain == null ? 1 : zahl(v.gain)) * (v.postgain == null ? 1 : zahl(v.postgain));
    } else if (name === 'ftype' && typeof v.ftype === 'string') {
      w = Object.hasOwn(FTYPE, v.ftype.toLowerCase()) ? FTYPE[v.ftype.toLowerCase()] : NaN;
    } else w = zahl(v[key]);
    if (Number.isFinite(w)) paare.push([ERZ_PARAMETER[name], w]);
  }
  // wire flag: an explicit n (also from "bd:3") names the variant, the group pick of the pad is off (R3 in the core)
  if (Number.isFinite(zahl(v.n))) paare.push([ERZ_PARAMETER.variante, 1]);
  return paare;
}
