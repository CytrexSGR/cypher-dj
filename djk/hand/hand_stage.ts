// The hand tool `stage`: the optional visual stage cypher-vision next to the studio, through the /stage routes of the page server (areas/stage).
// It opens no window: the human opens the address in a browser, `views` says whether somebody did.
import { httpGrund, fehlerAntwort, type Werkzeug } from './hand_core.ts';

const ACTIONS = ['state', 'start', 'stop', 'show'] as const;
const DIRECTIONS = ['world', 'set', 'title', 'break', 'drop'] as const;

export const WERKZEUGE_STAGE: Werkzeug[] = [
  { name: 'stage', description: 'The visual stage cypher-vision, an optional add-on: a moving 3D stage drawn from what the studio plays. '
    + 'aktion state (a read): {state: absent | unreadable | stopped | running, repository, version, port, studio_connected, url, worlds, sets, '
    + 'show: {world, set, title, break, drop}, views: [{world, set, built, fps, visible}]}. '
    + 'absent = not installed (the human installs it from repository). show is what was asked for, views is what the open pages really draw: one entry '
    + 'for each page that is open; built 0..1 = how far the set has grown, visible = its tab is in front. '
    + 'An empty views means nobody sees the stage: no tool opens a window, so ask the human to open url. '
    + 'aktion start: starts the stage for this studio; aktion stop: ends the program; a window that is open keeps moving but follows nothing any more, the human closes it. '
    + 'aktion show {world?, set?, title?, break?, drop?}: directions for the running stage, only what you name changes. '
    + 'set = one of sets, or none: it grows on the island over 8 bars while the old one leaves. world = one of worlds: every open page loads anew, which takes some '
    + 'seconds of black; sets exist only in the world insel (the island). title = up to 60 characters, large for 8 bars, then small in the corner; "" takes it away. '
    + 'break and drop = bars of the studio clock (lage uhr.takt), after the current one and at most 512 ahead: the stage empties at the break and opens at the drop. '
    + 'drop alone makes the 32 bars before it the break, break alone puts the drop 32 bars after it, a new drop alone moves the announced one and keeps its break, drop 0 takes both back. They only announce: play the break and the drop yourself. '
    + 'start, stop and show answer the state after it. '
    + 'Refusals carry fehler (the reason) and text: stage_not_installed (409), stage_not_running (409), stage_too_old (409, this version takes no directions), '
    + 'stage_refused (409, text says why), stage_command_failed (502), argument_ungueltig (400).',
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...ACTIONS], description: 'state | start | stop | show' },
      world: { type: 'string', minLength: 1, maxLength: 24, description: 'show: a name from worlds' },
      set: { type: 'string', minLength: 1, maxLength: 24, description: 'show: a name from sets, or none' },
      title: { type: 'string', maxLength: 60, description: 'show: the title on the picture, "" takes it away' },
      break: { type: 'integer', minimum: 1, description: 'show: the studio bar at which the kick leaves' },
      drop: { type: 'integer', minimum: 0, description: 'show: the studio bar at which the kick comes back; 0 takes an announced break and drop back' } },
      additionalProperties: false },
    lauf: async (p) => {
      const { aktion, ...rest } = p as Record<string, unknown>;
      if (typeof aktion !== 'string' || !(ACTIONS as readonly string[]).includes(aktion)) {
        return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${ACTIONS.join(', ')}`);
      }
      const given = DIRECTIONS.filter((k) => rest[k] !== undefined);
      if (aktion !== 'show' && given.length) return fehlerAntwort(400, 'argument_ungueltig', `${given.join(', ')} belongs to show, not to ${aktion}`);
      if (aktion === 'state') return httpGrund('GET', '/stage');
      return httpGrund('POST', `/stage/${aktion}`, Object.fromEntries(given.map((k) => [k, rest[k]])));
    } },
];
