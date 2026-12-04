// The second title line of a stage face ("<strip> · stage n") follows the chain: moving the stage earlier or later, or renaming the strip, updates it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { installiere } from './helpers/pages_mock.mjs';
import { neuesDokument, FE } from './support/face_dom.mjs';

FE.prototype.prepend ??= function (...k) { for (const x of k) x.eltern = this; this.kinder.unshift(...k); };   // the title bar buttons of the face go in front

installiere();
const { bindeInsertFace } = await import('../public/production/insert_face.js');
const { schliesseFace, offenesFace } = await import('../public/face/frame.js');

const ins = (id, art, slot) => ({ id, art, slot, an: true, werte: {} });
const projekt = (reihe, name = 'Bass') => ({ spuren: [{ id: 's1', nr: 1, name, art: 'instrument', farbe: '#111111', geraet: { art: 'intern', name: 'rb338', parameter: {} }, inserts: reihe }], gruppen: [], returns: [], master: { inserts: [] } });

test('a stage face shows its place in the chain and keeps it right when the stage moves or the strip is renamed', () => {
  const dok = neuesDokument();
  const alt = globalThis.document;
  globalThis.document = dok;
  try {
    const k1 = ins('i1', 'komp', 1), l1 = ins('i2', 'lim', 1);
    const ctx = { st: { projekt: projekt([k1, l1]) }, beimProjekt: [], aendere() {}, melde() {}, holeGet: async () => ({ status: 404, j: null }), $: () => null };
    const faces = bindeInsertFace(ctx, () => ({}), () => ({}));
    const f = faces.oeffne(ctx.st.projekt.spuren[0], k1);
    assert.ok(f, 'the face opened');
    const ort = () => f.el.alles().find((e) => e.klassen.has('p-face-ort')).textContent;
    assert.equal(ort(), 'Bass · stage 1');
    const hook = ctx.beimProjekt.at(-1);
    ctx.st.projekt = projekt([l1, k1]);   // the compressor moved later
    hook(ctx.st.projekt);
    assert.equal(ort(), 'Bass · stage 2');
    ctx.st.projekt = projekt([l1, k1], 'Lead');   // the strip was renamed
    hook(ctx.st.projekt);
    assert.equal(ort(), 'Lead · stage 2');
    ctx.st.projekt = projekt([l1]);   // the stage is gone: the face closes
    hook(ctx.st.projekt);
    assert.equal(offenesFace(dok), null);
  } finally { schliesseFace(dok); globalThis.document = alt; }
});
