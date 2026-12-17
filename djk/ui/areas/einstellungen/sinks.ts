// The audio outputs the settings page offers for `audio.master` (plan 2026-12-14 task 10).
//   GET /einstellungen/senken   → { senken: { name, titel, standard }[] }
// Real sinks come from `pactl list short sinks` and `pactl get-default-sink`; the studio's own virtual sinks (cypher_stumm[-<i>], cypherdj-*) are not
// offered as real outputs. The silent sink `cypher_stumm` is always the last entry, also when pactl is missing or fails.
import { execFile } from 'node:child_process';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { pactlProgramm } from '../../../sendung/paths_sendung.ts';

export interface Senke { name: string; titel: string; standard: boolean }
export type Lauf = (programm: string, args: string[]) => Promise<string>;

export const STUMM_NAME = 'cypher_stumm';
export const STUMM_TITEL = 'Silent (no sound reaches your speakers)';

const eigene = (n: string): boolean => n === STUMM_NAME || n.startsWith(`${STUMM_NAME}-`) || n.startsWith('cypherdj-');

const echterLauf: Lauf = (programm, args) => new Promise((ok, nein) => {
  execFile(programm, args, { timeout: 5000, maxBuffer: 1 << 20 }, (e, aus) => (e ? nein(e) : ok(aus)));
});

export async function senkenLesen(lauf: Lauf = echterLauf, programm: string = pactlProgramm()): Promise<Senke[]> {
  const stumm: Senke = { name: STUMM_NAME, titel: STUMM_TITEL, standard: false };
  let liste: string;
  try { liste = await lauf(programm, ['list', 'short', 'sinks']); } catch { return [stumm]; }
  let vorgabe = '';
  try { vorgabe = (await lauf(programm, ['get-default-sink'])).trim(); } catch { /* no default known: none is marked */ }
  const senken: Senke[] = [];
  for (const zeile of liste.split('\n')) {
    const name = zeile.split('\t')[1]?.trim();
    if (!name || eigene(name) || senken.some((s) => s.name === name)) continue;
    senken.push({ name, titel: name, standard: name === vorgabe });
  }
  return [...senken, stumm];
}

export interface SenkenOptionen { lauf?: Lauf; programm?: string }

export function senkenBereich(ctx: Pick<BereichKontext, 'log'>, opt: SenkenOptionen = {}): Bereich {
  const routen = (): Route[] => [{
    methode: 'GET', pfad: '/einstellungen/senken', schutz: 'offen',
    handler: async (_q, a) => {
      try { json(a, 200, { senken: await senkenLesen(opt.lauf, opt.programm) }); }
      catch (e) { ctx.log({ typ: 'senken_fehler', fehler: (e as Error)?.message ?? String(e) }); json(a, 200, { senken: [{ name: STUMM_NAME, titel: STUMM_TITEL, standard: false }] }); }
    },
  }];
  return { name: 'einstellungen_senken', routen };
}
