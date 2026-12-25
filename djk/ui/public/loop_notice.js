// What the page says when the core reports a finished loop recording (/e/mitschnitt). Recordings under a helper name say nothing here: the take
// of a resample onto a pad (`rk-<hex>`, gone once the pad exists), the take of a GRAB (`gr-<hex>`, gone once the break track exists) and the channel
// record keys (`k<place>-<time>-<n>`), whose take is named by its title when the order is done (record_control.js).
const HELPER = /^((rk|gr)-[0-9a-f]{8}|k[a-z]-\d{6}-\d+)$/;
const barText = (beats, perBar) => (beats % perBar === 0 ? `${beats / perBar} bar${beats / perBar === 1 ? '' : 's'}` : `${beats} beat${beats === 1 ? '' : 's'}`);

/** `{ text, error }` for the message line, or null. */
export function loopNotice(f, perBar) {
  if (HELPER.test(String(f.name))) return null;
  return f.status === 0 ? { text: `Loop “${f.name}” recorded (${barText(f.beats, perBar)})`, error: false } : { text: `Recording “${f.name}” failed`, error: true };
}
