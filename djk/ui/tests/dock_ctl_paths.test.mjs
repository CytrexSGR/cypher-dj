// The controls of the dock cards carry the controller row they stand for (`data-ctl-pfad`, public/dock/ctl_farben.js): sends, pan, the model numbers behind them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sendKnoepfe } from '../public/dock/sends.js';
import { mischerZeile } from '../public/dock/mischer.js';

// a tolerant stand-in for the DOM: attributes, children, classList and style are real, every other method is a no-op that returns the element
function dom() {
  const neu = () => {
    const kern = { attr: {}, children: [], style: { setProperty() {}, removeProperty() {} }, dataset: {}, className: '', classList: { add() {}, remove() {}, toggle() {}, contains: () => false } };
    const e = new Proxy(kern, {
      get(t, k) {
        if (k in t) return t[k];
        if (k === 'setAttribute') return (n, v) => { t.attr[n] = String(v); };
        if (k === 'getAttribute') return (n) => t.attr[n] ?? null;
        if (k === 'append') return (...x) => { t.children.push(...x); };
        if (k === 'childElementCount') return t.children.length;
        if (k === 'querySelector' || k === 'closest') return () => null;
        if (typeof k === 'symbol') return undefined;
        return () => e;
      },
      set(t, k, v) { t[k] = v; return true; },
    });
    return e;
  };
  globalThis.document = { createElement: neu, createElementNS: neu, createTextNode: neu, addEventListener() {} };
}
const host = { schalter: { sends: true, mischer: true }, projekt: () => ({ spuren: [{ id: 's1', nr: 3, sends: [] }], gruppen: [{ id: 'g1', nr: 2, pan: 0 }], returns: [] }), aendere() {}, kopfBeat: () => null, beimBild: () => {} };

test('a send knob names its row: spur/<track nr>/send/<return nr>, grp/<group nr>/send/<return nr>', () => {
  dom();
  try {
    const sends = [{ return_id: 'r1', ret_nr: 2, name: 'Echo', kurz: 'Echo', db: 0 }, { return_id: 'r9', ret_nr: undefined, name: 'Loop', kurz: 'Loop', db: 0 }];
    const spur = sendKnoepfe(host, { art: 'spur', id: 's1', nr: 3, name: 'Bass', sends }, []);
    const pfade = (box) => box.children.map((sp) => sp.children[0].getAttribute('data-ctl-pfad') ?? null);
    assert.deepEqual(pfade(spur[0]), ['spur/3/send/2', null], 'a return without a number gets no row');
    const grp = sendKnoepfe(host, { art: 'grp', id: 'g1', nr: 2, name: 'Drums', sends }, []);
    assert.equal(pfade(grp[0])[0], 'grp/2/send/2');
  } finally { delete globalThis.document; }
});

test('the pan knob of a group card names grp/<nr>/pan, that of a return ret/<nr>/pan', () => {
  dom();
  try {
    assert.equal(mischerZeile(host, { art: 'grp', id: 'g1', nr: 2, name: 'Drums' }, [])[0].getAttribute('data-ctl-pfad'), 'grp/2/pan');
    assert.equal(mischerZeile(host, { art: 'ret', id: 'r1', nr: 4, name: 'Echo' }, [])[0].getAttribute('data-ctl-pfad'), 'ret/4/pan');
  } finally { delete globalThis.document; }
});
