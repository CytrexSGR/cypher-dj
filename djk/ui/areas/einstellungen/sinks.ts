// The audio outputs the settings page offers for `audio.master` (plan 2026-12-14 task 10).
//   GET /einstellungen/senken   → { senken: { name, titel, standard }[] }
// Real sinks come from `pactl list short sinks` and `pactl get-default-sink`; the studio's own virtual sinks (cypher_stumm[-<i>], cypherdj-*) are not
// offered as real outputs. The silent sink `cypher_stumm` is always the last entry, also when pactl is missing or fails.
// The same answer carries `headphones`, the choices of `audio.cue` beside "automatic" and "off" (djk-start --cue-auto reads the value): every real
// sink with a front-left/front-right pair as `<sink>`, plus `<sink>:rear` when it also has rear-left/rear-right (outputs 3 and 4 of a DJ controller).
// A sink without such a pair (Pro Audio profile: aux ports; mono) cannot be used: the core appends L and R to a port prefix.
// A choice the start would refuse (djk/start/target.py --headphones-beside) carries `unusable` with the reason and is no accepted value: a device
// name that a second sink shares, or one with a character the start cannot pass on.
import { execFile } from 'node:child_process';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { pactlProgramm } from '../../../sendung/paths_sendung.ts';

export interface Senke { name: string; titel: string; standard: boolean }
export interface Headphones { name: string; titel: string; unusable?: string }
export type Lauf = (programm: string, args: string[]) => Promise<string>;

export const STUMM_NAME = 'cypher_stumm';
export const STUMM_TITEL = 'Silent (no sound reaches your speakers)';

const eigene = (n: string): boolean => n === STUMM_NAME || n.startsWith(`${STUMM_NAME}-`) || n.startsWith('cypherdj-');

const echterLauf: Lauf = (programm, args) => new Promise((ok, nein) => {
  execFile(programm, args, { timeout: 5000, maxBuffer: 1 << 20, env: { ...process.env, LC_ALL: 'C.UTF-8', LANGUAGE: 'C' } }, (e, aus) => (e ? nein(e) : ok(aus)));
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

// The sinks of the text output of `pactl list sinks` (C.UTF-8: the keys stay English, the values keep their letters). Only the lines of the sink
// itself, indented by one tab; properties and ports are indented further.
function sinkList(text: string): Array<{ name: string; description: string; channels: Set<string> }> {
  return text.split(/^Sink #/m).slice(1).map((block) => {
    const feld = (key: string): string => new RegExp(`^\t${key}: (.*)$`, 'm').exec(block)?.[1] ?? '';
    const name = feld('Name'), description = feld('Description');
    return { name, description: description && description !== '(null)' ? description : name, channels: new Set(feld('Channel Map').split(',')) };
  }).filter((s) => s.name);
}

// the characters djk/start/target.py refuses in a headphone device name (they would be read by the shell, systemd or the unit templates)
const UNPASSABLE = /["\\$%@;\x00-\x1f\x7f]/;

export async function headphonesLesen(lauf: Lauf = echterLauf, programm: string = pactlProgramm()): Promise<Headphones[]> {
  let sinks: ReturnType<typeof sinkList>;
  try { sinks = sinkList(await lauf(programm, ['list', 'sinks'])); } catch { return []; }
  const choices: Headphones[] = [];
  for (const sink of sinks) {
    const { name, description, channels } = sink;
    if (eigene(name) || !channels.has('front-left') || !channels.has('front-right')) continue;
    const reason = sinks.some((o) => o !== sink && o.description === description) ? 'two outputs have this name'
      : UNPASSABLE.test(description) ? 'a character in its name' : undefined;
    const choice = (value: string, outputs: string): Headphones => ({
      name: value, titel: `${description}${outputs}${reason ? ` (cannot be used: ${reason})` : ''}`, ...(reason ? { unusable: reason } : {}),
    });
    if (channels.has('rear-left') && channels.has('rear-right')) choices.push(choice(name, ', outputs 1 and 2'), choice(`${name}:rear`, ', outputs 3 and 4'));
    else choices.push(choice(name, ''));
  }
  return choices;
}

/** The values `audio.cue` accepts beside "off". */
export async function headphoneValues(lauf?: Lauf, programm?: string): Promise<string[]> {
  return (await headphonesLesen(lauf, programm)).filter((k) => !k.unusable).map((k) => k.name);
}

export interface SenkenOptionen { lauf?: Lauf; programm?: string }

export function senkenBereich(ctx: Pick<BereichKontext, 'log'>, opt: SenkenOptionen = {}): Bereich {
  const routen = (): Route[] => [{
    methode: 'GET', pfad: '/einstellungen/senken', schutz: 'offen',
    handler: async (_q, a) => {
      try { json(a, 200, { senken: await senkenLesen(opt.lauf, opt.programm), headphones: await headphonesLesen(opt.lauf, opt.programm) }); }
      catch (e) { ctx.log({ typ: 'senken_fehler', fehler: (e as Error)?.message ?? String(e) }); json(a, 200, { senken: [{ name: STUMM_NAME, titel: STUMM_TITEL, standard: false }], headphones: [] }); }
    },
  }];
  return { name: 'einstellungen_senken', routen };
}
