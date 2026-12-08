// A fake `pw-cat` for the tests of the virtual master source: records its arguments and the number of bytes it was fed (files in FAKE_PWCAT_ORDNER),
// ends when its input ends or on SIGTERM. FAKE_PWCAT_FEHLER=<text>: prints the text on stderr and exits with status 1 at once.
import fs from 'node:fs';
import path from 'node:path';

const ordner = process.env.FAKE_PWCAT_ORDNER;
if (process.env.FAKE_PWCAT_FEHLER) { process.stderr.write(`${process.env.FAKE_PWCAT_FEHLER}\n`); process.exit(1); }
fs.writeFileSync(path.join(ordner, 'pwcat-args.json'), JSON.stringify(process.argv.slice(2)));
let bytes = 0;
process.stdin.on('data', (d) => { bytes += d.length; fs.writeFileSync(path.join(ordner, 'pwcat-bytes.txt'), String(bytes)); });
process.stdin.on('end', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));
