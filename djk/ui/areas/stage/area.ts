// The optional add-on cypher-vision, a visual stage with its own repository, installer and server. The studio is complete without it and downloads nothing:
// it looks for the command, asks it for its state, starts and stops it and hands it directions. Nothing runs in the background, nothing is remembered and a
// read writes no log line, so without the add-on this area costs nothing. An agent may do all of it (tool `stage`): the add-on was installed by the human,
// and a stage only draws pictures on this computer.
//   GET  /stage        -> { state: 'absent' | 'unreadable', repository } | { state: 'stopped' | 'running', repository, version, port, studio_connected, url, worlds, sets, show, views }   open
//   POST /stage/start  -> the state after it   runs `cypher-vision start --studio http://127.0.0.1:<page port>`                                              page, agent
//   POST /stage/stop   -> the state after it   runs `cypher-vision stop`                                                                                     page, agent
//   POST /stage/show {world?, set?, title?, break?, drop?}  -> the state after it   runs `cypher-vision show`                                                page, agent
// The command's contract: `status` prints JSON {version, port, running, studio_connected}; `start` returns once the stage is up (the stage lives on without
// it); `stop` returns once it is down; `show` returns 1 with the reason on standard error when it cannot follow. The command is run without a shell, with a time limit, and only `running` is required of its answer, so an older
// version still works. The address to open is built here from the port number; no text of the command becomes a link.
// Docs for the add-on's side (the read routes of the studio): docs/stage-interface.md.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json, koerper } from '../../http/transport.ts';
import { fehlerKoerper } from '../../http/error_form.ts';
import { grundText } from '../../http/reasons.ts';

/** Where the add-on is published. */
export const STAGE_REPOSITORY: string = 'https://github.com/CytrexSGR/cypher-vision';

const COMMAND = 'cypher-vision';
const STATUS_MS = 3000, CONTROL_MS = 10000, OUTPUT_MAX = 65536;

export interface StageOptions {
  port: () => number;
  env?: () => NodeJS.ProcessEnv;
  repository?: string;
  statusMs?: number;
  controlMs?: number;
}

/** The command on PATH (absolute entries only), else in ~/.local/bin, where its installer puts it; null when it is not there. */
export function findStage(env: NodeJS.ProcessEnv): string | null {
  const folders = (env.PATH ?? '').split(path.delimiter);
  if (env.HOME) folders.push(path.join(env.HOME, '.local', 'bin'));
  for (const folder of folders) {
    if (!path.isAbsolute(folder)) continue;
    const file = path.join(folder, COMMAND);
    try {
      if (!fs.statSync(file).isFile()) continue;
      fs.accessSync(file, fs.constants.X_OK);
      return file;
    } catch { /* not in this folder */ }
  }
  return null;
}

/** Runs the command in its own process group, without a shell. Resolves when the command itself has ended (a daemon it left behind is not waited for):
 *  its output, or null for a failure, a time-out (the group is killed) or too much output. `complaint` gets what a failing command wrote to standard error. */
function run(file: string, args: string[], env: NodeJS.ProcessEnv, ms: number, read: boolean, complaint?: (text: string) => void): Promise<string | null> {
  return new Promise((done) => {
    let out = '', err = '', over = false, settled = false;
    const child = spawn(file, args, { env, detached: true, stdio: ['ignore', read ? 'pipe' : 'ignore', complaint ? 'pipe' : 'ignore'] });
    child.stderr?.setEncoding('utf8').on('data', (part: string) => { if (err.length < 1000) err += part; });
    const killGroup = (): void => { try { if (child.pid) process.kill(-child.pid, 'SIGKILL'); } catch { /* gone already */ } };
    const end = (result: string | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.destroy();
      child.stderr?.destroy();
      if (result === null && err) complaint?.(err);
      done(result);
    };
    const timer = setTimeout(() => { killGroup(); end(null); }, ms);
    child.stdout?.setEncoding('utf8').on('data', (part: string) => {
      out += part;
      if (out.length > OUTPUT_MAX) { over = true; killGroup(); end(null); }
    });
    child.on('error', () => end(null));
    // `exit` is the end of the command; `close` also waits for every holder of the pipe. A run that is read takes what the pipe still holds, at most 100 ms.
    child.on('exit', (code) => {
      const result = (): string | null => (code === 0 && !over ? out : null);
      if (!read && !complaint) return end(result());
      const late = setTimeout(() => end(result()), 100);
      child.on('close', () => { clearTimeout(late); end(result()); });
    });
  });
}

type StageState =
  | { state: 'absent' | 'unreadable' }
  | { state: 'stopped' | 'running'; version: string | null; port: number | null; studio_connected: boolean | null; url: string | null;
    worlds: string[]; sets: string[]; show: Show | null; views: View[] };
interface Show { world: string | null; set: string | null; title: string; break: number | null; drop: number | null }
/** What one open page says it draws. */
interface View { world: string | null; set: string | null; built: number | null; fps: number | null; visible: boolean }

const word = (v: unknown): string | null => (typeof v === 'string' && /^[a-z0-9_-]{1,24}$/.test(v) ? v : null);
const words = (v: unknown): string[] => (Array.isArray(v) ? v.slice(0, 32).map(word).filter((w): w is string => w !== null) : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, max) : '');
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** The answer of `status`, taken field by field. */
export function readStatus(text: string | null): StageState {
  let v: unknown;
  try { v = JSON.parse(text ?? ''); } catch { return { state: 'unreadable' }; }
  const o = obj(v);
  if (typeof o?.running !== 'boolean') return { state: 'unreadable' };
  const port = Number.isInteger(o.port) && (o.port as number) > 0 && (o.port as number) <= 65535 ? o.port as number : null;
  const show = obj(o.show);
  return {
    state: o.running ? 'running' : 'stopped',
    version: typeof o.version === 'string' && /^[\w.+~-]{1,40}$/.test(o.version) ? o.version : null,
    port,
    studio_connected: typeof o.studio_connected === 'boolean' ? o.studio_connected : null,
    url: o.running && port !== null ? `http://127.0.0.1:${port}/${o.studio_connected === true ? '?stream=1' : ''}` : null,   // ?stream=1: the stage follows the studio
    worlds: words(o.worlds), sets: words(o.sets),
    show: show && { world: word(show.world), set: word(show.set), title: line(show.title, 60), break: num(show.break), drop: num(show.drop) },
    views: (Array.isArray(o.views) ? o.views : []).slice(0, 8).map(obj).filter((w) => w !== null)
      .map((w) => ({ world: word(w.world), set: word(w.set), built: num(w.built), fps: num(w.fps), visible: w.visible === true })),
  };
}

/** The arguments of `show` for a request body, or the reason why it is refused. Values the command knows (names, bars ahead) are judged by the command. */
export function showArgs(d: Record<string, unknown>): string[] | string {
  const args: string[] = [];
  for (const [k, v] of Object.entries(d)) {
    if (k === 'world' || k === 'set') { if (word(v) === null) return `${k} must be a name from ${k}s`; }
    else if (k === 'title') { if (typeof v !== 'string' || v.length > 60 || /\p{C}/u.test(v)) return 'title must be one line of at most 60 characters'; }
    else if (k === 'break' || k === 'drop') { if (!Number.isSafeInteger(v) || (v as number) < (k === 'drop' ? 0 : 1)) return `${k} must be a bar number of the studio`; }
    else return `unknown field ${line(k, 30)}; show takes world, set, title, break, drop`;
    args.push(`--${k}=${v}`);   // one argument each: a value can never be read as an option
  }
  return args.length ? args : 'show needs at least one of world, set, title, break, drop';
}

export function stageArea(ctx: Pick<BereichKontext, 'log'>, opt: StageOptions): Bereich {
  const env = opt.env ?? (() => process.env);
  const repository = (opt.repository ?? STAGE_REPOSITORY) || null;

  async function state(): Promise<StageState & { repository: string | null }> {
    const e = env(), file = findStage(e);
    if (!file) return { state: 'absent', repository };
    const { state: s, ...rest } = readStatus(await run(file, ['status'], e, opt.statusMs ?? STATUS_MS, true)) as StageState & Record<string, unknown>;
    return { state: s, repository, ...rest } as StageState & { repository: string | null };
  }

  const control = (action: 'start' | 'stop' | 'show'): Route['handler'] => async (q, a) => {
    const refuse = (code: number, grund: string, text: string): void => {
      ctx.log({ typ: 'stage_refused', action, grund });
      json(a, code, fehlerKoerper(grund, text));
    };
    let told: string[] = [];
    if (action === 'show') {
      let body: Record<string, unknown>;
      try { body = await koerper(q); } catch { return refuse(400, 'json', grundText('json')); }
      const args = showArgs(body);
      if (typeof args === 'string') return refuse(400, 'argument_ungueltig', args);
      told = args;
    }
    const e = env(), file = findStage(e);
    if (!file) return refuse(409, 'stage_not_installed', 'cypher-vision is not installed');
    if (action === 'show') {
      const now = await state();
      if (now.state !== 'running') return refuse(409, 'stage_not_running', 'the stage is not running: start it first');
      if (!now.sets.length) return refuse(409, 'stage_too_old', 'this version of cypher-vision takes no directions: the human updates it with its install.sh');
      let why = '';
      if (await run(file, ['show', ...told], e, opt.controlMs ?? CONTROL_MS, false, (text) => { why = line(text, 300); }) === null) {
        return refuse(409, 'stage_refused', why || 'cypher-vision show failed or did not return in time');
      }
      ctx.log({ typ: 'stage', action });
      return json(a, 200, await state());
    }
    const args = action === 'start' ? ['start', '--studio', `http://127.0.0.1:${opt.port()}`] : ['stop'];
    const ok = await run(file, args, e, opt.controlMs ?? CONTROL_MS, false);
    if (ok === null) return refuse(502, 'stage_command_failed', `cypher-vision ${action} failed or did not return in time; run it in a terminal to see why`);
    ctx.log({ typ: 'stage', action });
    json(a, 200, await state());
  };

  return {
    name: 'stage',
    routen: (): Route[] => [
      { methode: 'GET', pfad: '/stage', schutz: 'offen', handler: async (_q, a) => json(a, 200, await state()) },
      { methode: 'POST', pfad: '/stage/start', schutz: 'fremdePost', handler: control('start') },
      { methode: 'POST', pfad: '/stage/stop', schutz: 'fremdePost', handler: control('stop') },
      { methode: 'POST', pfad: '/stage/show', schutz: 'fremdePost', handler: control('show') },
    ],
  };
}
