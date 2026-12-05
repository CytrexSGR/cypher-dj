// The refusal texts that are left under a tempo map, word for word as the page server answers them. The server holds each text as a literal at the
// place that refuses (the reason text test reads literals only); the tests of the refusals compare against this one list.
export const KARTEN_TEXT = {
  // recording.ts: loop recording with unequal loop ends (409 tempo_karte); the numbers are the rounded tempi at the two ends
  aufnahme_loop: (va, vb) => `Loop recording needs the same tempo at both loop ends; the tempo map plays ${va} BPM at the loop start and `
    + `${vb} BPM at its end: make them equal, or switch the loop off to record across the change.`,
  // output_controls.ts: a freeze or resample while a live ramp of another source is open (409 beschaeftigt)
  live_rampe_freeze: 'a live tempo ramp is open (not the map of the project); let it end or stop it, then freeze again',
  live_rampe_resample: 'a live tempo ramp is open (not the map of the project); let it end or stop it, then resample again',
  // tempo_check.ts: the map edit text of a stamped clip (409 tempo_im_clip, carried as detail)
  im_clip_karten_edit: 'c1 was rendered under the tempo map and the edit changes the map inside it (beat 8 to 24): warp it, or render it again after the edit',
};
