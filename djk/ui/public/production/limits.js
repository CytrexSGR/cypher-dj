// Spurgrenze der Seite. Statisch, weil das Projekt-Schema geschlossen ist und die Antwortform exakt geprüft wird (E3 Task 10).
import { pultArrTracks, pultGroups, pultArrReturns } from '../pult.js';
export const MAX_SPUREN = pultArrTracks;  // gleich project/model.ts MAX_SPUREN, geprüft von tests/limits.test.mjs
export const MAX_GRUPPEN = pultGroups;  // gleich project/model.ts MAX_GRUPPEN, geprüft von tests/limits.test.mjs
export const MAX_RETURNS = pultArrReturns;   // equal to project/model.ts MAX_RETURNS, checked by tests/limits.test.mjs
export const WIRT_SLOTS = 2;   // equal to project/model.ts WIRT_SLOTS (1.9 U3), checked by tests/limits.test.mjs
export const MAX_KIT_GERAETE = 8;   // equal to project/model.ts MAX_KIT_GERAETE (1.9), checked by tests/limits.test.mjs
export const MAX_HOST = 8;   // equal to project/model.ts MAX_HOST (plugin host processes), checked by tests/limits.test.mjs
