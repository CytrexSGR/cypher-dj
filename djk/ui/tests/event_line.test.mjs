// The event line of the page head: a sentence that does not fit the row shows in full under the head, and never takes room in the row.
import test from 'node:test';
import assert from 'node:assert/strict';
import { showEvent } from '../public/event_line.js';

// a line of `room` px, a text of 8 px per letter
function head(room) {
  const body = [];
  const el = () => ({ style: {}, hidden: false, className: '', textContent: '', setAttribute() {} });
  const line = { ...el(), clientWidth: room, get scrollWidth() { return Math.max(room, this.textContent.length * 8); },
    parentNode: { getBoundingClientRect: () => ({ bottom: 52 }) }, ownerDocument: { createElement: el, body: { append: (b) => body.push(b) } } };
  return { line, body };
}

test('a sentence that fits stays in the row, no second box', () => {
  const { line, body } = head(400);
  showEvent(line, 'Bar 966: core is back');
  assert.equal(line.textContent, 'Bar 966: core is back');
  assert.equal(line.style.visibility, '');
  assert.equal(body[0].hidden, true);
});

test('a cut sentence shows in full under the head; a line too narrow to say anything is not shown', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { line, body } = head(9);
  showEvent(line, 'Bar 1413: EMERGENCY LOOP playing', 'warnung');
  assert.equal(body.length, 1);
  assert.deepEqual([body[0].hidden, body[0].textContent, body[0].className, body[0].style.top],
    [false, 'Bar 1413: EMERGENCY LOOP playing', 'ansage-voll warnung', '56px']);
  assert.equal(line.style.visibility, 'hidden');
  assert.equal(line.title, 'Bar 1413: EMERGENCY LOOP playing');
  t.mock.timers.tick(20000);
  assert.equal(body[0].hidden, true);
  showEvent(line, 'Bar 1: ok');   // the same box again, not a second one
  assert.equal(body.length, 1);
});

test('a cut line that is still wide keeps its start in the row', () => {
  const { line, body } = head(160);
  showEvent(line, 'Bar 1221: core dropout, 256 frames', 'warnung');
  assert.equal(line.style.visibility, '');
  assert.equal(body[0].hidden, false);
});

test('three small lines on a wide screen: the box shows only when they do not hold the sentence either', () => {
  const { line, body } = head(400);
  line.clientHeight = 36; line.scrollHeight = 36;
  showEvent(line, 'Bar 1413: EMERGENCY LOOP playing');
  assert.equal(body[0].hidden, true);
  line.scrollHeight = 60;
  showEvent(line, 'Bar 1413: EMERGENCY LOOP playing');
  assert.equal(body[0].hidden, false);
});
