// The refusal texts of the tempo map (D5), word for word as the page server answers them. The server holds each text as a literal at the place
// that refuses (the reason text test reads literals only); the tests of the refusals compare against this one list.
export const KARTEN_TEXT = {
  freeze: 'Freeze does not work under a tempo map yet; the export (offline or real time) plays the map, or remove the map to freeze.',
  bounce: 'Bounce does not work under a tempo map yet; the export (offline or real time) plays the map, or remove the map to bounce.',
  resample: 'Resample does not work under a tempo map yet; the export (offline or real time) plays the map, or remove the map to resample.',
  merge: 'Merging does not work under a tempo map yet; the export (offline or real time) plays the map, or remove the map to merge.',
  aufnahme: 'Recording does not follow a tempo map yet; remove the map to record, or record in a project without one.',
};
