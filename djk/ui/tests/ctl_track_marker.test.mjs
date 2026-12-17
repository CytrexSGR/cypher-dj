// The CTL mark on the track head the controllers drive (public/ctl_track_marker.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ctlMarkeStil, ctlMarkeSpur, ctlMarkeZiel, ctlZielStil, ctlMarkeStrang, ctlStrangStil, ctlMarkeLive, ctlLiveStil, zeigeCtlMarke } from '../public/ctl_track_marker.js';

/** The badge must not change the size of any card (point C of the second check at the running program: a padding-bottom of 16px moved the dock grid by 10 px).
 *  Geometry relied on, read from dock.css: a card has `padding: 5px 8px 6px`, `border-top: 3px`, `position: relative`; the badge is absolute, its top edge on the
 *  card's outer top edge (top: -3px from the padding edge), 7px high (font-size 7px, line-height 1, no vertical padding): it ends 4px below the outer edge, inside
 *  border (3px) + padding (5px) = 8px, so it covers no content and sticks out of the card nowhere (the dock row clips overflow). */
function assertGroessenneutral(css) {
  const regeln = [...css.matchAll(/^(.+?) \{ ?([^}]*)\}$/gms)].map((m) => ({ sel: m[1].trim(), body: m[2].trim() }));
  assert.ok(regeln.length >= 2, 'a ring rule and a badge rule');
  for (const r of regeln.filter((x) => !x.sel.includes('::'))) {
    const eigenschaften = [...r.body.matchAll(/([a-z-]+):/g)].map((m) => m[1]);
    assert.ok(eigenschaften.every((e) => e === 'box-shadow' || e === 'position'), `the card rule only draws a ring (${eigenschaften})`);
  }
  for (const r of regeln.filter((x) => /::(after|before)$/.test(x.sel))) {
    assert.match(r.body, /position: absolute/);
    assert.match(r.body, /top: -3px/, 'the badge sits on the top edge of the card');
    assert.match(r.body, /font-size: 7px; font-weight: 800; letter-spacing: \.06em; line-height: 1;/);
    assert.match(r.body, /padding: 0 3px;/, 'no vertical padding: 7px high in all');
  }
}

test('ctlMarkeSpur: the focused track while a place follows, else none', () => {
  assert.equal(ctlMarkeSpur({ fokus: { spur_id: 's2' }, plaetze: [{ folgen: false }, { folgen: true }] }), 's2');
  assert.equal(ctlMarkeSpur({ fokus: { spur_id: 's2' }, plaetze: [{ folgen: false }] }), null, 'no place follows: the controllers do not drive it');
  assert.equal(ctlMarkeSpur({ fokus: { kanal: 'erz/5' }, plaetze: [{ folgen: true }] }), null, 'a live channel is no track head');
  assert.equal(ctlMarkeSpur(null), null);
});

test('ctlMarkeStil: one rule on the track id, nothing for a strange id', () => {
  const css = ctlMarkeStil('s2');
  assert.match(css, /\.p-kopf\[data-spur="s2"\] \{ box-shadow/);
  assert.match(css, /\.p-kopf\[data-spur="s2"\]::after \{ content: "CTL"/);
  assert.equal(ctlMarkeStil(null), '');
  assert.equal(ctlMarkeStil('s2"] , body { x'), '', 'nothing but a plain id goes into the selector');
});

test('ctlMarkeStil: the dock card of the track gets the same outline and CTL badge', () => {
  const css = ctlMarkeStil('s3');
  assert.match(css, /\[data-w="karte-spur"\]\[data-spur-id="s3"\] \{ box-shadow/);
  assert.match(css, /\[data-w="karte-spur"\]\[data-spur-id="s3"\]::after \{ content: "CTL"/);
  assert.doesNotMatch(ctlMarkeStil('s3"] , body { x'), /karte-spur/, 'a bad id adds nothing for the card either');
});

test('ctlMarkeStil: the head of a machine (compact frame, pop-up, housings) is found by the track ids it shows', () => {
  const css = ctlMarkeStil('s7');
  const kopf = ':is(.ma-kopf, .ll-kopf, .rw-kopf, .tg-kopf)[data-ctl-spuren~="s7"]';
  assert.ok(!css.includes(`${kopf} {`), 'no ring on the machine head: only the badge marks it (a framed row looked like a layout fault)');
  const stil = css.split(`${kopf}::after {`)[1].split('}')[0];
  assert.match(stil, /content: "CTL"/);
  assert.doesNotMatch(stil, /position: absolute/, 'the badge is in the flow of the head: it covers no key of the head');
  assert.match(stil, /margin-left: auto/);
  assert.match(stil, /pointer-events: none/);
  assert.doesNotMatch(ctlMarkeStil('s7"] , body { x'), /ctl-spuren/, 'a bad id adds nothing for the machine head either');
  assert.equal(ctlMarkeStil(null), '');
});

test('ctlMarkeZiel: the stage in front while a place follows, else none', () => {
  assert.equal(ctlMarkeZiel({ fokus: { ziel: 'ins:i7' }, plaetze: [{ folgen: true }] }), 'i7');
  assert.equal(ctlMarkeZiel({ fokus: { ziel: 'ins:i7' }, plaetze: [{ folgen: false }] }), null);
  assert.equal(ctlMarkeZiel({ fokus: { ziel: 'grp:g1' }, plaetze: [{ folgen: true }] }), null, 'only a stage has its chip marked in this task');
  assert.equal(ctlMarkeZiel({ fokus: { spur_id: 's2' }, plaetze: [{ folgen: true }] }), null);
  assert.equal(ctlMarkeZiel(null), null);
});

test('ctlZielStil: the chip of the stage gets the outline and CTL badge, a strange id nothing', () => {
  const css = ctlZielStil('i7');
  assert.match(css, /\[data-w="karte-teil"\]\[data-teil="i7"\] \{ box-shadow: inset 0 0 0 2px #ffd60a; position: relative; \}/);
  assert.match(css, /\[data-w="karte-teil"\]\[data-teil="i7"\]::before \{ content: "CTL"; position: absolute; top: 100%; right: 0;/, 'the badge hangs below the chip, outside it');
  assert.doesNotMatch(css, /::after/, 'the chip keeps its own ::after (off)');
  assert.doesNotMatch(css, /\.w-karte|\.w-chip/, 'the mark keys on data attributes, not on the shared classes');
  assert.equal(ctlZielStil('i7"] , body { x'), '');
  assert.equal(ctlZielStil(null), '');
});

test('zeigeCtlMarke: one style element holds the stage rule, and no track rule for a target focus', () => {
  const e = { id: '', textContent: '' };
  const dok = { head: { append: (x) => { e.dran = x; } }, getElementById: () => (e.dran ? e : null), createElement: () => e };
  zeigeCtlMarke({ fokus: { ziel: 'ins:i7' }, plaetze: [{ folgen: true }] }, dok);
  assert.match(e.textContent, /data-teil="i7"/);
  assert.doesNotMatch(e.textContent, /p-kopf|karte-spur/);
  zeigeCtlMarke({ fokus: { spur_id: 's2' }, plaetze: [{ folgen: true }] }, dok);
  assert.match(e.textContent, /karte-spur/);
  assert.doesNotMatch(e.textContent, /data-teil/);
});

test('strip cards: the badge goes on the card of a group, a return and the master by data-strang', () => {
  assert.equal(ctlMarkeZiel({ fokus: { ziel: 'ret:r1' }, plaetze: [{ folgen: true }] }), null, 'the stage id of ctlMarkeZiel stays for stages');
  assert.equal(ctlMarkeStrang({ fokus: { ziel: 'ret:r1' }, plaetze: [{ folgen: true }] }), 'r1');
  assert.equal(ctlMarkeStrang({ fokus: { ziel: 'grp:g2' }, plaetze: [{ folgen: true }] }), 'g2');
  assert.equal(ctlMarkeStrang({ fokus: { ziel: 'master' }, plaetze: [{ folgen: true }] }), 'master');
  assert.equal(ctlMarkeStrang({ fokus: { ziel: 'master' }, plaetze: [{ folgen: false }] }), null);
  assert.equal(ctlMarkeStrang({ fokus: { ziel: 'ins:i7' }, plaetze: [{ folgen: true }] }), null);
  const css = ctlStrangStil('master');
  assert.match(css, /data-strang="master"\] \{ box-shadow: inset 0 0 0 2px #ffd60a/);
  assert.match(css, /\[data-strang="master"\]::after \{ content: "CTL"; position: absolute; top: -3px; right: \d+px;/, 'on the top edge: over the 3px border, the 5px padding below it holds no text');
  assertGroessenneutral(css);
  assert.doesNotMatch(css, /\.w-karte|\.w-chip/, 'the mark keys on data attributes, not on the shared classes');
  assert.equal(ctlStrangStil('r1"] , body { x'), '');
});

test('zeigeCtlMarke: a return in front writes the strang rule only', () => {
  const e = { id: '', textContent: '' };
  const dok = { head: { append: (x) => { e.dran = x; } }, getElementById: () => (e.dran ? e : null), createElement: () => e };
  zeigeCtlMarke({ fokus: { ziel: 'ret:r1' }, plaetze: [{ folgen: true }] }, dok);
  assert.match(e.textContent, /data-strang="r1"/);
  assert.doesNotMatch(e.textContent, /data-teil|p-kopf|karte-spur/);
});

test('track card (point D): the badge of a dock track card sits on the top edge too, so it touches no button below it; the arrangement head keeps its rule', () => {
  const css = ctlMarkeStil('s3');
  const karte = css.split('\n').filter((z) => z.includes('karte-spur'));
  assertGroessenneutral(karte.join('\n'));
  assert.doesNotMatch(karte.join('\n'), /top: 2px/, 'the old corner overlapped the first 2px of the row of buttons');
  assert.match(css, /\.p-kopf\[data-spur="s3"\]::after \{ content: "CTL"; position: absolute; top: 2px; right: 3px;/, 'the track head of the arrangement is unchanged');
});

test('live cards (point B): the focus of a channel, FX3, FX4 or the live MASTER while a place follows marks the card with data-w karte-live and that data-strang', () => {
  const folgt = [{ folgen: true }];
  assert.equal(ctlMarkeLive({ fokus: { kanal: 'fx/3' }, plaetze: folgt }), 'fx/3');
  assert.equal(ctlMarkeLive({ fokus: { kanal: 'fx/4' }, plaetze: folgt }), 'fx/4');
  assert.equal(ctlMarkeLive({ fokus: { kanal: 'master' }, plaetze: folgt }), 'master');
  assert.equal(ctlMarkeLive({ fokus: { kanal: 'erz/5' }, plaetze: folgt }), 'erz/5');
  assert.equal(ctlMarkeLive({ fokus: { kanal: 'fx/3' }, plaetze: [{ folgen: false }] }), null, 'no place follows');
  assert.equal(ctlMarkeLive({ fokus: { spur_id: 's2' }, plaetze: folgt }), null);
  assert.equal(ctlMarkeLive({ fokus: { ziel: 'master' }, plaetze: folgt }), null, 'the project master is a strip card, not a live card');
  assert.equal(ctlMarkeLive(null), null);
  const css = ctlLiveStil('fx/3');
  assert.match(css, /\[data-w="karte-live"\]\[data-strang="fx\/3"\] \{ box-shadow: inset 0 0 0 2px #ffd60a; position: relative; \}/);
  assert.match(css, /\[data-w="karte-live"\]\[data-strang="fx\/3"\]::after \{ content: "CTL"; position: absolute; top: -3px;/);
  assertGroessenneutral(css);
  assert.match(ctlLiveStil('master'), /data-strang="master"/);
  for (const schlecht of [null, '', 'fx/3"] , body { x', 'FX/3', 'fx/', '../x']) assert.equal(ctlLiveStil(schlecht), '', String(schlecht));
});

test('zeigeCtlMarke: a live card focus writes the live rule only; a strip focus writes no live rule', () => {
  const e = { id: '', textContent: '' };
  const dok = { head: { append: (x) => { e.dran = x; } }, getElementById: () => (e.dran ? e : null), createElement: () => e };
  zeigeCtlMarke({ fokus: { kanal: 'master' }, plaetze: [{ folgen: true }] }, dok);
  assert.match(e.textContent, /karte-live/);
  assert.doesNotMatch(e.textContent, /data-teil|p-kopf|karte-spur|karte-grp/);
  zeigeCtlMarke({ fokus: { ziel: 'ret:r1' }, plaetze: [{ folgen: true }] }, dok);
  assert.doesNotMatch(e.textContent, /karte-live/);
  zeigeCtlMarke({ fokus: { kanal: 'fx/4' }, plaetze: [{ folgen: false }] }, dok);
  assert.equal(e.textContent, '', 'a place that does not follow: nothing is marked');
});

test('the marks never change the size of a card: no rule of this file sets padding, margin or size on a card (the file itself)', async () => {
  const fs = await import('node:fs');
  const quelle = fs.readFileSync(new URL('../public/ctl_track_marker.js', import.meta.url), 'utf8');
  assert.doesNotMatch(quelle, /padding-bottom|padding-top|!important/, 'the 16px padding of the old strip rule is gone');
});
