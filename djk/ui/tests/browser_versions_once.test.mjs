// PROJECTS section: two overlapping loads (the open and the project event after it) left the VERSIONS block standing twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere, attrappe } from './helpers/pages_mock.mjs';

installiere();
const { baueProjekteAbschnitt } = await import('../public/browser/sektion_projekte.js');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('two loads at the same time draw VERSIONS once', async () => {
  const host = {
    projekt: () => ({ slug: 'beat' }), melde: () => {}, holeJson: async () => ({ status: 200, j: {} }),
    holeGet: async (url) => {
      await wait(url === '/proj/versionen' ? 20 : 1);
      return url === '/proj/liste' ? { status: 200, j: [{ slug: 'beat', name: 'Beat' }] } : { status: 200, j: { versionen: [] } };
    },
  };
  const s = baueProjekteAbschnitt(host);
  attrappe.body.append(s.wurzel);
  await Promise.all([s.laden(), s.laden()]);
  await wait(60);
  const heads = s.wurzel.querySelectorAll('.b-gruppe').filter((e) => e.textContent === 'VERSIONS');
  assert.equal(heads.length, 1);
});
