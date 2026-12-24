// Test helper: the console lists from the generated pult module (one source). Use these instead of [1, 2, 3, 4] in tests.
import * as P from '../../public/pult.js';

export const PLACES = [...P.pultPlaceNumbers];
export const PLACE_STRIPS = [...P.pultContainerPfad];
export const PLAYERS = [...P.pultPlayerNumbers];
export const PLAYER_PATHS = P.pultPlayerNumbers.map((n) => `${P.pultPlayerPraefix}/${n}`);
export const BUSSES = [...P.pultBusPfad];
export const SENDS = [...P.pultSendPfad];
export const ALIAS_STREAMS = [...P.PULT_ALIAS_STROEME];
export const ALIAS_PATHS = P.PULT_ALIAS_STROEME.map((n) => `erz/${n}`);
export const INPUT_PAIRS = [...P.pultInputPairNumbers];
export const MIDI_IN_PORTS = [...P.pultMidiInPortNumbers];
export const STRIP_PATHS = [...PLACE_STRIPS, ...BUSSES, ...P.pultOutputs.map((o) => o.role)];

export const withSuffix = (paths, suffix) => paths.map((p) => `${p}/${suffix}`);
