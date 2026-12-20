// ADR 050: the dock paints the controls a controller drives right now in the fixed family colour GET /lernen gives their row (public/dock/ctl_farben.js): the
// row paths of the strip controls (pure), and the painting of the elements that carry `data-ctl-pfad`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { sendPfad, streifenPfad, hallPfad, stufenPfad, MASTER_PFAD, festeFarben, faerbeKarten } from '../public/dock/ctl_farben.js';

test('the row paths of the strip controls: sends of a track and a group, level pan of a group and return, Hall, a Baukasten stage knob, the master fader', () => {
  assert.equal(sendPfad('spur', 3, 2), 'spur/3/send/2');
  assert.equal(sendPfad('grp', 1, 8), 'grp/1/send/8');
  assert.equal(streifenPfad('grp', 1, 'fader'), 'grp/1/fader');
  assert.equal(streifenPfad('ret', 4, 'pan'), 'ret/4/pan');
  assert.equal(hallPfad(2, 'groesse'), 'ret/2/hall/groesse');
  assert.equal(stufenPfad(3, 'k5'), 'ins/bk/3/k5');
  assert.equal(MASTER_PFAD, 'pm/fader');
});

test('a path is null without a number (a card of an older model, a send without a return number, a parameter that is no knob row)', () => {
  assert.equal(sendPfad('spur', undefined, 2), null);
  assert.equal(sendPfad('grp', 1, undefined), null);
  assert.equal(sendPfad('grp', 0, 1), null);
  assert.equal(streifenPfad('ret', 'x', 'fader'), null);
  assert.equal(hallPfad(null, 'decay'), null);
  assert.equal(stufenPfad(3, 'groesse'), null, 'the Hall knobs are no stage knobs');
  assert.equal(stufenPfad(undefined, 'k1'), null);
});

test('festeFarben: pfad -> the fixed colour; an entry without a fixed colour gives none; the lowest place wins', () => {
  const t = festeFarben([
    { pfad: 'grp/1/fader', platz: 4, familie: 'output', farbe: [0, 51, 64] },
    { pfad: 'grp/1/fader', platz: 2, familie: 'output', farbe: [0, 102, 127] },
    { pfad: 'grp/1/send/1', platz: 2, box: 0 },
    { pfad: 'grp/1/send/2', platz: 2, familie: 'send', farbe: [127, 127, 0] },
    null,
  ]);
  assert.deepEqual([...t.keys()].sort(), ['grp/1/fader', 'grp/1/send/2']);
  assert.equal(t.get('grp/1/fader').led, '#00cdff');
  assert.equal(t.get('grp/1/send/2').led, '#ffff00');
});

// a stand-in for an element: dataset, a style that remembers custom properties, closest and querySelector for the name of a send column
function el(pfad, farbe = '', eltern = null) {
  const stil = new Map(farbe ? [['--farbe', farbe]] : []);
  const e = { dataset: pfad ? { ctlPfad: pfad } : {}, style: { setProperty: (k, v) => stil.set(k, v), removeProperty: (k) => stil.delete(k), getPropertyValue: (k) => stil.get(k) ?? '' },
    farbe: () => stil.get('--farbe') ?? '', closest: (s) => (s === '.w-karte-sendspalte' ? eltern : null) };
  return e;
}
const wurzel = (...kinder) => ({ querySelectorAll: (s) => (s === '[data-ctl-pfad]' ? kinder : []) });

test('faerbeKarten: a control a controller drives takes the colour of its row, the identity colour comes back when the controller moves away', () => {
  const dreh = el('grp/1/send/2', '#ff8800'), fader = el('grp/1/fader', '#ff8800'), frei = el('grp/2/fader', '#00ff00');
  const w = wurzel(dreh, fader, frei);
  faerbeKarten(w, [{ pfad: 'grp/1/send/2', platz: 2, familie: 'send', farbe: [127, 127, 0] }, { pfad: 'grp/1/fader', platz: 2, familie: 'output', farbe: [0, 102, 127] }]);
  assert.equal(dreh.farbe(), '#ffff00');
  assert.equal(fader.farbe(), '#00cdff');
  assert.equal(frei.farbe(), '#00ff00', 'a strip the controller does not drive keeps its own colour');
  faerbeKarten(w, []);   // the focus moved to another strip
  assert.equal(dreh.farbe(), '#ff8800');
  assert.equal(fader.farbe(), '#ff8800');
  assert.equal(dreh.dataset.ctlFarbe, undefined);
});

test('faerbeKarten: the table of the last learn update is kept, so a card that was rebuilt is painted without a new answer; a darker box repaints', () => {
  const alt = el('ret/1/hall/decay', '#123456');
  faerbeKarten(wurzel(alt), [{ pfad: 'ret/1/hall/decay', platz: 2, familie: 'echo', farbe: [0, 0, 127] }]);
  assert.equal(alt.farbe(), '#0000ff');
  const neu = el('ret/1/hall/decay', '#123456');   // the dock was rebuilt
  faerbeKarten(wurzel(neu));
  assert.equal(neu.farbe(), '#0000ff');
  faerbeKarten(wurzel(neu), [{ pfad: 'ret/1/hall/decay', platz: 2, familie: 'echo', farbe: [0, 0, 64] }]);
  assert.equal(neu.farbe(), '#000081', 'the second box of the family is its half shade');
});

test('faerbeKarten: the short name of a send column takes a readable tone of the colour and loses it again', () => {
  const name = { style: { color: '' } };
  const spalte = { querySelector: (s) => (s === '.w-karte-sendname' ? name : null) };
  const dreh = el('spur/1/send/1', '#aaaaaa', spalte);
  faerbeKarten(wurzel(dreh), [{ pfad: 'spur/1/send/1', platz: 2, familie: 'send', farbe: [127, 127, 0] }]);
  assert.notEqual(name.style.color, '');
  faerbeKarten(wurzel(dreh), []);
  assert.equal(name.style.color, '');
});
