// The places of a /lage answer at the size of the pult table (plan U3): a test names the places it is about (the first ones), every further place is
// empty and the loop player place keeps its fixed type, as the page server answers. null stays null (no live project).
import { pultPlaceNumbers, pultFixedPlaces } from '../../public/pult.js';

export const voll = (erste) => (erste ? pultPlaceNumbers.map((n) => erste[n - 1] ?? { typ: pultFixedPlaces.includes(n) ? 'loops' : 'leer' }) : erste);
