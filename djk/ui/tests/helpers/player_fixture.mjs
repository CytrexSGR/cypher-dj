// The loop player as the page tests need it: the markup of the player view and a `player` of GET /loopdeck/stand (eight tracks of eight cells).
export const PLAYER_HTML = '<section id="loop-player"><div class="loopdeck" data-player="1"></div></section>';
export const ruhe = async () => { for (let i = 0; i < 20; i++) await new Promise((ok) => setImmediate(ok)); };
export const zelle = (n, extra = {}) => ({ id: `z${n}`, name: `cell ${n}`, farbe: n, art: 'loop', sha256: `sha${n}`, beats: 8, bpm: 128, gain_db: 0, frames: 1000, ...extra });
export const lauf0 = () => ({ zelle: null, verwaist: false, ab_beat: 0, versatz_beats: 0, wartend: null, zuletzt: null });
export const leereZellen = () => Array.from({ length: 8 }, () => null);
// track n: `zellen` of `extra` or cells 1 and 3 filled; `nr` is the project track number (never the track number)
export const track = (n, extra = {}) => ({ track: n, spur_id: `s${n}`, nr: n + 20, name: `L${n}`, fader_db: 0, mute: false, filter: 0,
  eq: { tief: 0, mitte: 0, hoch: 0 }, kill: { tief: false, mitte: false, hoch: false }, send: { hall: -200, delay: -200 }, fx: { 1: false, 2: false, 3: false }, effekt: null,
  zellen: [zelle(1), null, zelle(3), null, null, null, null, null], lauf: lauf0(), ...extra });
export const player = (extra = () => ({}), felder = {}) => ({ group_id: 'g1', place: 9, raster: '1', tracks: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => track(n, extra(n))), ...felder });
export const standVon = (p, beat = 16, bpm = 120) => ({ player: p, beat, bpm });
export const posts = (a) => a.anrufe.filter((c) => c.methode === 'POST');
export const view = () => document.querySelector('.loopdeck[data-player]');
export const spurKnoten = (s) => view().querySelectorAll('.ld-spur')[s - 1];
export const zk = (s, z) => spurKnoten(s).querySelectorAll('.zelle')[z - 1];
