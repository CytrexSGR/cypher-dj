// A pattern move of a track that is refused at its bar (AUTO off, Stop Cypher) shows in the track's abgelehnt, not only in the server log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spurMuster } from '../areas/spur/run.ts';

test('a pattern move refused at its bar is listed as a refused part of the track', async () => {
  const lauf = { quelle: 'cypher', fahrten: [{ ziel: 'bus/1/fader', ab_takt: 1, nach: -6 }, { ziel: 'strom:2', ab_takt: 2, muster: 's("hh")' }] };
  const server = {
    spuren: new Map([['x', lauf]]), kern: { uhr: { beat: 4 } }, qs: { run: (_q, f) => f() }, opt: {},
    strudel: async (_d, a) => { a.writeHead(409); a.end(JSON.stringify({ fehler: 'auto_aus' })); },
  };
  await spurMuster.call(server, 'x', lauf, { strom: 2, text: 's("hh")', ab_beat: 8 });
  assert.deepEqual(lauf.maschineFehler, [{ teil: 1, pfad: 'strom:2', status: 6, grund: 'auto_aus' }]);
});
