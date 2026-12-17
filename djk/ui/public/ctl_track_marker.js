// Which project track the controllers drive right now, marked on its track head in PRODUCTION (2026-11-18, Andreas: "weiß aber nicht ob ich noch im richtigen
// kanal bin da der aktive kanal nicht hervorgehoben wird"). The server's controller focus (controller_fokus event, GET /controller/fokus) names the track; the
// mark is one generated style rule on its id, so it survives every rebuild of the heads. Only while a controller place follows the focus (FOLLOW on a place).
// UI texts English.

// The badge of a dock card (track, strip or live card) sits ON THE TOP EDGE of the card and changes nothing in the layout. Geometry relied on (dock.css, `.w-karte-dock`):
// the card is `position: relative` with `border-top: 3px` and `padding: 5px 8px 6px`; an absolute box measures from the padding edge, so `top: -3px` puts the badge's top
// on the card's outer top edge; it is 7px high (font-size 7px, line-height 1, no vertical padding), so it ends 4px below that edge, inside border (3px) + padding (5px):
// it covers no text or button and does not stick out of the card (the dock row clips overflow). The ring is an inset shadow, which takes no room either.
const KARTEN_MARKE = 'content: "CTL"; position: absolute; top: -3px; right: 6px; z-index: 2; font-size: 7px; font-weight: 800; letter-spacing: .06em; line-height: 1;'
  + ' padding: 0 3px; border-radius: 2px; background: #ffd60a; color: #000; pointer-events: none;';
const MASCHINEN_KOPF = ':is(.ma-kopf, .ll-kopf, .rw-kopf, .tg-kopf)';
const KARTEN_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** The CSS for the mark of track `spurId` (null: none). The id is checked: only plain track ids like s12 go into the selector. Pure. */
export function ctlMarkeStil(spurId) {
  if (typeof spurId !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(spurId)) return '';
  // the track head in the arrangement (its own corner rule) and the card of the track in the dock (the shared badge on the top edge, see KARTEN_MARKE)
  const kopf = `.p-kopf[data-spur="${spurId}"]`, karte = `[data-w="karte-spur"][data-spur-id="${spurId}"]`;
  return `${kopf} { box-shadow: inset 0 0 0 2px #ffd60a; }\n`
    + `${kopf}::after { content: "CTL"; position: absolute; top: 2px; right: 3px; font-size: 9px; font-weight: 800; letter-spacing: .06em; line-height: 1;`
    + ` padding: 1px 3px; border-radius: 2px; background: #ffd60a; color: #000; pointer-events: none; }\n`
    + `${karte} { box-shadow: inset 0 0 0 2px #ffd60a; }\n`
    + `${karte}::after { ${KARTEN_MARKE} }\n`
    // the head of a machine unit (rb_unit.js sets data-spur): its keys play this unit and its notes are recorded when REC is lit
    + `.rb-einheit-kopf[data-spur="${spurId}"]::after { content: "KEYS"; margin-left: 6px; padding: 0 4px; border-radius: 2px;`
    + ` background: #ffd60a; color: #000; font-size: 9px; font-weight: 800; letter-spacing: .06em; }\n`
    // the head of a machine: the compact frame of a place and the pop-up (.ma-kopf), the housings (.ll-kopf, .rw-kopf, .tg-kopf). They carry the ids of the tracks they
    // show in `data-ctl-spuren` (space separated: a TAKT-16 has many), set from the stand, so the mark follows the track id and not the place number.
    // The badge is a normal box at the end of the head (a flex head puts it to the far end: margin-left:auto, align-self:flex-end), not an absolute one: it covers
    // no key (the enlarge key and the range chips of .ma-kopf, the two rows of .ll-kopf and .rw-kopf) and the head's own positioning stays as the CSS set it.
    // No ring on a machine head, only the badge: a framed first row looked like a layout fault (2026-12-16, Andreas: "warum hat takt-16 immer noch die umrandete
    // zeile eins während alle anderen es nicht haben"). The badge sits centred in the row, not on its bottom edge.
    + `${MASCHINEN_KOPF}[data-ctl-spuren~="${spurId}"]::after { content: "CTL"; display: inline-block; flex: 0 0 auto; align-self: center; margin-left: auto; z-index: 2;`
    + ` font-size: 9px; font-weight: 800; letter-spacing: .06em; line-height: 1; padding: 1px 3px; border-radius: 2px; background: #ffd60a; color: #000; pointer-events: none; }\n`;
}

/** The track the mark goes on from a controller focus state ({ fokus: { spur_id }, plaetze: [{ folgen }] }), or null. Pure. */
export function ctlMarkeSpur(stand) {
  const id = stand?.fokus?.spur_id;
  const folgt = (stand?.plaetze ?? []).some((p) => p?.folgen === true);
  return folgt && typeof id === 'string' && id !== '' ? id : null;
}

/** The stage in front (focus `ziel` = `ins:<stage id>`) while a place follows, or null. Pure. */
export function ctlMarkeZiel(stand) {
  const m = /^ins:(.+)$/.exec(stand?.fokus?.ziel ?? '');
  const folgt = (stand?.plaetze ?? []).some((p) => p?.folgen === true);
  return folgt && m ? m[1] : null;
}

/** The CSS for the mark on the chip of stage `id` (the chip is the stage's card in the dock). The chip keeps the ring; the badge hangs below its lower right corner, outside the
 *  chip, over the gap under the chip row, so it never covers the chip's name (it is the ::before: an off chip already uses ::after for "off"). The id is checked like a track id. Pure. */
export function ctlZielStil(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(id)) return '';
  const k = `[data-w="karte-teil"][data-teil="${id}"]`;
  return `${k} { box-shadow: inset 0 0 0 2px #ffd60a; position: relative; }\n`
    + `${k}::before { content: "CTL"; position: absolute; top: 100%; right: 0; margin-top: 1px; z-index: 2; font-size: 8px; font-weight: 800; letter-spacing: .06em; line-height: 1;`
    + ` padding: 1px 3px; border-radius: 2px; background: #ffd60a; color: #000; pointer-events: none; }\n`;
}

/** The strip card in front (focus `ziel` = `grp:<id>`, `ret:<id>` or `master`) while a place follows: its data-strang value, or null. Pure. */
export function ctlMarkeStrang(stand) {
  const m = /^(?:grp:(.+)|ret:(.+)|(master))$/.exec(stand?.fokus?.ziel ?? '');
  const folgt = (stand?.plaetze ?? []).some((p) => p?.folgen === true);
  return folgt && m ? (m[1] ?? m[2] ?? m[3]) : null;
}

/** The CSS for the mark on the card of a group, return or the master (`data-strang`, set on every strip card). The card keeps the ring and its size: the badge
 *  sits on the top edge (KARTEN_MARKE). The id is checked like a track id. Pure. */
export function ctlStrangStil(id) {
  if (typeof id !== 'string' || !KARTEN_ID.test(id)) return '';
  const k = `:is([data-w="karte-grp"], [data-w="karte-fx"], [data-w="karte-master"])[data-strang="${id}"]`;
  return `${k} { box-shadow: inset 0 0 0 2px #ffd60a; position: relative; }\n${k}::after { ${KARTEN_MARKE} }\n`;
}

/** The live card in front (focus `kanal`: a channel, `fx/3`, `fx/4` or the live `master`) while a place follows: its data-strang value, or null. Pure. */
export function ctlMarkeLive(stand) {
  const k = stand?.fokus?.kanal;
  const folgt = (stand?.plaetze ?? []).some((p) => p?.folgen === true);
  return folgt && typeof k === 'string' && /^(?:[a-z]{1,8}\/[1-9][0-9]{0,2}|master)$/.test(k) ? k : null;
}

/** The CSS for the mark on a live card of the DJ/LIVE dock (`data-w="karte-live"`, `data-strang` = the channel path or `master`). Same ring and badge as a strip card. Pure. */
export function ctlLiveStil(id) {
  if (typeof id !== 'string' || !/^(?:[a-z]{1,8}\/[1-9][0-9]{0,2}|master)$/.test(id)) return '';
  const k = `[data-w="karte-live"][data-strang="${id}"]`;
  return `${k} { box-shadow: inset 0 0 0 2px #ffd60a; position: relative; }\n${k}::after { ${KARTEN_MARKE} }\n`;
}

/** stream.js: a controller_fokus event (or the body of GET /controller/fokus) moves the mark. */
export function zeigeCtlMarke(stand, dok = globalThis.document) {
  if (!dok?.head) return;
  let e = dok.getElementById('ctl-spur-marke');
  if (!e) { e = dok.createElement('style'); e.id = 'ctl-spur-marke'; dok.head.append(e); }
  const css = ctlMarkeStil(ctlMarkeSpur(stand)) + ctlZielStil(ctlMarkeZiel(stand)) + ctlStrangStil(ctlMarkeStrang(stand)) + ctlLiveStil(ctlMarkeLive(stand));
  if (e.textContent !== css) e.textContent = css;
}
