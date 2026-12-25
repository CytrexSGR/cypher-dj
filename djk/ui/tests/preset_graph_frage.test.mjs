// The one question before a preset loads another device (public/preset_graph_frage.js): it names what comes and what goes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { planMitFrage } from '../public/preset_graph_frage.js';

const refusal = (extra) => ({ code: 409, j: { fehler: 'graph_anders', graph: 'fx-pump', ...extra } });

test('the question says which device goes when the place is taken, and only then', async () => {
  const asked = [];
  const ask = async (extra) => {
    const sent = [];
    const senden = async (body) => { sent.push(body); return body.graph_laden ? { code: 200, j: {} } : refusal(extra); };
    const r = await planMitFrage(senden, { id: 'x' }, { presetName: 'Slam', zielName: 'B, FX 3', bestaetige: async (t) => { asked.push(t); return true; } });
    assert.equal(r.r.code, 200);
    assert.deepEqual(sent, [{ id: 'x' }, { id: 'x', graph_laden: true }]);
  };
  await ask({ loaded: 'fx-filter-motion' });
  await ask({});
  assert.match(asked[0], /^"Slam" is a sound of .+\. Load .+ on B, FX 3 and apply it\? It takes the place of .+\.$/);
  assert.match(asked[1], /apply it\?$/);
});
