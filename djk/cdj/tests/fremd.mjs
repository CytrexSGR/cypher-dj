// Helper (not a test): runs the foreign readers of the gate image over one file. Test-only programs, invoked as separate processes, never
// linked or vendored: rekordcrate (CYPHERDJ_REKORDCRATE, path of the CLI) and a Kaitai parser generated from crate-digger's specs at image
// build time (CYPHERDJ_KAITAI, folder with rekordbox_pdb.py and rekordbox_anlz.py; the kaitaistruct runtime must be importable by python3).
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HIER = path.dirname(new URL(import.meta.url).pathname);
export const KAITAI_LESEN = path.join(HIER, 'fremd', 'kaitai_read.py');
const GRENZE_MS = 120_000;
const PUFFER = 512 << 20;

const rekordcrate = () => process.env.CYPHERDJ_REKORDCRATE || '';
const kaitaiOrdner = () => process.env.CYPHERDJ_KAITAI || '';

/** Which foreign readers this machine has. A tool counts as present only when it can actually start. */
export function fremdVorhanden() {
  const rc = rekordcrate();
  const ka = kaitaiOrdner();
  const rcOk = rc !== '' && fs.existsSync(rc) && spawnSync(rc, ['--version'], { timeout: 20_000 }).status === 0;
  const kaOk = ka !== '' && fs.existsSync(path.join(ka, 'rekordbox_pdb.py')) && fs.existsSync(path.join(ka, 'rekordbox_anlz.py'))
    && spawnSync('python3', ['-I', '-c', 'import kaitaistruct'], { timeout: 20_000 }).status === 0;
  return { rekordcrate: rcOk, kaitai: kaOk };
}

function lauf(werkzeug, programm, args, env) {
  return new Promise((fertig) => {
    execFile(programm, args, { timeout: GRENZE_MS, maxBuffer: PUFFER, encoding: 'utf8', env }, (fehler, ausgabe, fehlerText) => {
      if (fehler) {
        // rekordcrate colors its backtrace banner: drop the escape codes and the lines that carry no word
        const roh = (fehlerText || ausgabe || fehler.message).replace(/\x1b\[[0-9;]*m/g, '');
        const text = roh.split('\n').filter((z) => /[A-Za-z0-9]/.test(z)).slice(0, 6).join('\n');
        fertig({ werkzeug, ok: false, fehler: text.slice(0, 1500) });
        return;
      }
      try {
        fertig({ werkzeug, ok: true, json: JSON.parse(ausgabe) });
      } catch (e) {
        fertig({ werkzeug, ok: false, fehler: `the output of ${werkzeug} is not JSON: ${e.message}` });
      }
    });
  });
}

/**
 * Reads one file with every installed foreign reader. `art` is 'pdb' (export.pdb or exportExt.pdb, told apart by the file name) or 'anlz'
 * (.DAT, .EXT, .2EX). Only installed tools are in the result; a tool that cannot read the file gives `ok: false` and its first error lines.
 */
export async function fremdLesen(datei, art) {
  if (art !== 'pdb' && art !== 'anlz') throw new RangeError(`art must be 'pdb' or 'anlz', not ${art}`);
  const da = fremdVorhanden();
  const aus = [];
  if (da.rekordcrate) {
    aus.push(lauf('rekordcrate', rekordcrate(), [art === 'pdb' ? 'dump-pdb' : 'dump-anlz', '--format', 'json', datei], process.env));
  }
  if (da.kaitai) {
    aus.push(lauf('kaitai', 'python3', ['-I', KAITAI_LESEN, art, datei], process.env));
  }
  return Promise.all(aus);
}
