// A fake `pactl` for the tests of the virtual master source: a module list in a JSON file (FAKE_PACTL_ZUSTAND), no PipeWire.
//   list short modules | list short sinks | load-module module-null-sink <args...> | unload-module <id> | get-default-sink
// FAKE_PACTL_FEHLER=<text>: every call fails with that text on stderr and exit status 1.
import fs from 'node:fs';

const datei = process.env.FAKE_PACTL_ZUSTAND;
const fehler = process.env.FAKE_PACTL_FEHLER;
const [a, b, ...rest] = process.argv.slice(2);
const aus = (t) => process.stdout.write(`${t}\n`);
const scheitere = (t) => { process.stderr.write(`${t}\n`); process.exit(1); };

if (fehler) scheitere(fehler);
let z = { naechste: 1, module: [] };
try { z = JSON.parse(fs.readFileSync(datei, 'utf8')); } catch { /* an empty list */ }
const speichere = () => fs.writeFileSync(datei, JSON.stringify(z));
const sinkName = (args) => /(?:^|\s)sink_name=(\S+)/.exec(args)?.[1] ?? null;

if (a === 'list' && b === 'short' && rest[0] === 'modules') {
  for (const m of z.module) aus(`${m.id}\t${m.name}\t${m.args}`);
} else if (a === 'list' && b === 'short' && rest[0] === 'sinks') {
  for (const m of z.module) aus(`${m.id + 100}\t${sinkName(m.args)}\tmodule-null-sink.c\ts16le 2ch 44100Hz\tRUNNING`);
} else if (a === 'load-module') {
  const args = rest.join(' ');
  if (z.module.some((m) => sinkName(m.args) === sinkName(args))) scheitere('Failure: Module initialization failed');
  const id = z.naechste++;
  z.module.push({ id, name: b, args });
  speichere();
  aus(String(id));
} else if (a === 'unload-module') {
  const id = Number(b);
  if (!z.module.some((m) => m.id === id)) scheitere(`Failure: No such entity`);
  z.module = z.module.filter((m) => m.id !== id);
  speichere();
} else if (a === 'get-default-sink') {
  aus('alsa_output.fake');
} else {
  scheitere(`fake pactl: unknown call ${[a, b, ...rest].join(' ')}`);
}
