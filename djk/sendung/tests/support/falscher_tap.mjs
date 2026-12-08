// A fake tap for the sender tests: speaks the protocol of `cypherdj-abgriff` (float32 little-endian stereo on stdout at real-time pace, one JSON
// control object per line on stderr), without a ring.
//   node falscher_tap.mjs [--hz 1000] [--dbfs=-12] [--block 1024] [--warte-nach s] [--warte-fuer s] [--luecke-nach s] [--sprung-nach s]
//                             [--ende-nach s --ende-code n] [--hz2 hz --hz2-nach s | --hz2-datei path]
// (Write --dbfs with an equals sign: a bare negative value after it is not an argument for parseArgs.)
// Without --warte-fuer it never stalls. With it, after --warte-nach seconds it sends {"e":"warte"}, stays silent for --warte-fuer seconds and
// sends {"e":"liest"} again. --hz2 / --hz2-nach switch the sine to a second frequency after that many seconds, or as soon as the file
// --hz2-datei exists (a marker tone for read-back checks). --luecke-nach / --sprung-nach send one {"e":"luecke","frames":480} /
// {"e":"sprung"} line. --ende-nach exits with the code.
import fs from 'node:fs';
import { parseArgs } from 'node:util';

const { values: v } = parseArgs({
  options: {
    hz: { type: 'string', default: '1000' }, dbfs: { type: 'string', default: '-12' }, block: { type: 'string', default: '1024' },
    'warte-nach': { type: 'string' }, 'warte-fuer': { type: 'string' }, 'luecke-nach': { type: 'string' }, 'sprung-nach': { type: 'string' },
    'ende-nach': { type: 'string' }, 'ende-code': { type: 'string', default: '0' }, 
    hz2: { type: 'string' }, 'hz2-nach': { type: 'string' }, 'hz2-datei': { type: 'string' },
  },
});
const RATE = 48000;
const hz = Number(v.hz);
const amp = 10 ** (Number(v.dbfs) / 20);
const block = Number(v.block);
const sek = (name) => (v[name] === undefined ? null : Number(v[name]));
const warteNach = sek('warte-nach');
const warteFuer = sek('warte-fuer');
const lueckeNach = sek('luecke-nach');
const sprungNach = sek('sprung-nach');
const endeNach = sek('ende-nach');
const hz2 = v.hz2 === undefined ? null : Number(v.hz2);
const hz2Nach = sek('hz2-nach');
let hz2An = false;
// The phase is kept continuous across the switch: the sine runs on `phase` and advances by 2*pi*hz/RATE per frame.
let phase = 0;

const zeile = (o) => process.stderr.write(`${JSON.stringify(o)}\n`);
process.on('SIGTERM', () => process.exit(0));
process.on('SIGINT', () => process.exit(0));
process.stdout.on('error', () => process.exit(5));

const t0 = process.hrtime.bigint();
const vergangen = () => Number(process.hrtime.bigint() - t0) / 1e9;
let frame = 0;
let wartet = false;
let warteFertig = warteNach === null || warteFuer === null;
let lueckeGesendet = lueckeNach === null;
let sprungGesendet = sprungNach === null;
zeile({ e: 'liest' });

function schritt() {
  const t = vergangen();
  if (endeNach !== null && t >= endeNach) process.exit(Number(v['ende-code']));
  if (!lueckeGesendet && t >= lueckeNach) { lueckeGesendet = true; zeile({ e: 'luecke', frames: 480 }); }
  if (!sprungGesendet && t >= sprungNach) { sprungGesendet = true; zeile({ e: 'sprung' }); }
  if (!warteFertig && !wartet && t >= warteNach) { wartet = true; zeile({ e: 'warte' }); }
  if (wartet && t >= warteNach + warteFuer) { wartet = false; warteFertig = true; zeile({ e: 'liest' }); }
  if (!hz2An && hz2 !== null && ((hz2Nach !== null && t >= hz2Nach) || (v['hz2-datei'] !== undefined && fs.existsSync(v['hz2-datei'])))) hz2An = true;
  if (!wartet) {
    // Catch up to real time in whole blocks: the phase of the sine is continuous over every block.
    const soll = Math.floor(((t - (warteFertig && warteFuer !== null ? warteFuer : 0)) * RATE) / block) * block;
    while (frame < soll) {
      const b = Buffer.alloc(block * 8);
      for (let i = 0; i < block; i++) {
        const f = hz2An ? hz2 : hz;
        const w = amp * Math.sin(phase);
        phase += (2 * Math.PI * f) / RATE;
        if (phase > 2 * Math.PI) phase -= 2 * Math.PI;
        b.writeFloatLE(w, i * 8);
        b.writeFloatLE(w, i * 8 + 4);
      }
      process.stdout.write(b);
      frame += block;
    }
  }
  setTimeout(schritt, 10);
}
schritt();
