// Fakes for the tests of the virtual master source: `pactl`, `pw-cat` and a tap as executable wrappers in a temp folder, and the environment that makes
// the code under test use them. Nothing here touches PipeWire; the folder is removed after the test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = path.dirname(fileURLToPath(import.meta.url));
const wrapper = (datei, ziel, zusatz = '') => {
  fs.writeFileSync(datei, `#!/bin/sh\n${zusatz}exec "${process.execPath}" "${ziel}" "$@"\n`, { mode: 0o755 });
};

/**
 * `tapArgs`: arguments of the fake tap (the wrapper drops the arguments the real tap takes, such as `--instanz`).
 * Returns the folder, the environment, helpers to read what the fakes recorded, and `modul(name)` for the modules of the fake list.
 */
export function pipewireAttrappen(t, { tapArgs = ['--dbfs=-6'] } = {}) {
  const ordner = fs.mkdtempSync(path.join(os.tmpdir(), 'sendung-quelle-'));
  t.after(() => fs.rmSync(ordner, { recursive: true, force: true }));
  const pactl = path.join(ordner, 'pactl'), pwcat = path.join(ordner, 'pw-cat'), abgriff = path.join(ordner, 'abgriff');
  const zustand = path.join(ordner, 'pactl.json');
  wrapper(pactl, path.join(HIER, 'falsches_pactl.mjs'));
  wrapper(pwcat, path.join(HIER, 'falsches_pwcat.mjs'));
  fs.writeFileSync(abgriff, `#!/bin/sh\nexec "${process.execPath}" "${path.join(HIER, 'falscher_tap.mjs')}" ${tapArgs.join(' ')}\n`, { mode: 0o755 });
  const env = {
    CYPHERDJ_PACTL: pactl, CYPHERDJ_PWCAT: pwcat, CYPHERDJ_ABGRIFF: abgriff, FAKE_PACTL_ZUSTAND: zustand, FAKE_PWCAT_ORDNER: ordner,
  };
  // the code under test in this process (not a child) reads the same variables: set them for the test, restore them after it
  const alt = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  t.after(() => { for (const [k, v] of Object.entries(alt)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
  const liste = () => { try { return JSON.parse(fs.readFileSync(zustand, 'utf8')).module; } catch { return []; } };
  return {
    ordner, pactl, pwcat, abgriff, zustand, env,
    /** The modules of the fake list: `{ id, name, args }`. */
    module: liste,
    /** Names of the sinks the fake list holds. */
    senken: () => liste().map((m) => /sink_name=(\S+)/.exec(m.args)?.[1]),
    /** Put modules into the fake list as another instance or a crash would have left them. */
    lege(...namen) {
      const z = (() => { try { return JSON.parse(fs.readFileSync(zustand, 'utf8')); } catch { return { naechste: 1, module: [] }; } })();
      for (const n of namen) z.module.push({ id: z.naechste++, name: 'module-null-sink', args: `sink_name=${n} rate=48000` });
      fs.writeFileSync(zustand, JSON.stringify(z));
      return z.module.map((m) => m.id);
    },
    pwcatArgs: () => { try { return JSON.parse(fs.readFileSync(path.join(ordner, 'pwcat-args.json'), 'utf8')); } catch { return null; } },
    pwcatBytes: () => { try { return Number(fs.readFileSync(path.join(ordner, 'pwcat-bytes.txt'), 'utf8')); } catch { return 0; } },
  };
}
