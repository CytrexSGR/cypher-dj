// The HALL and DELAY returns behind the sends of the DJ view (the streams of the Strudel module, the loop player, the machines): the name at a send
// (face/wet_door.js) opens the measured picture of the return it feeds. HALL: what leaves the Hall (the tap of the return in front of its stages).
// DELAY: in front of and behind the delay stage of the return.
import { oeffneFace } from './frame.js';
import { createWetPicture } from './wet_picture.js';
import { stageWetPicture } from './wet_stage.js';
import { wetKind } from './wet_model.js';
import { hallBandT60, hallEinstellung } from './reverb.js';

const echoStage = (r) => r?.inserts?.find((i) => i.art === 'bk' && wetKind(i.graph) === 'echo') ?? null;

/** The return a send feeds, out of the project as it is now; null while there is none. */
export function returnBehind(projekt, { art, owner, place }) {
  const returns = projekt?.returns ?? [];
  if (owner === 'machine') {
    const group = projekt?.plaetze?.[place - 1]?.gruppe;
    return returns.find((r) => echoStage(r) && (projekt.live ? r.gruppe === group : r.name === 'DELAY')) ?? null;
  }
  return returns.find((r) => r[owner]?.art === art) ?? null;
}

const NONE = { hall: 'NO HALL RETURN YET · IT COMES WITH THE FIRST SEND', delay: 'NO DELAY RETURN YET · IT COMES WITH THE FIRST SEND' };

/** The picture of one return into `host`; follow() after the project changed rebuilds it when the return or its stage is another one. */
export function returnPicture(host, { art, find, feed }) {
  let pic = null, key = null;
  const stage = () => echoStage(find());
  function build() {
    const r = find();
    if (art === 'delay' && r && stage()) return stageWetPicture(host, { insert: stage, feed });
    return createWetPicture(host, {
      mode: art === 'hall' ? 'tail' : 'echo', title: art === 'hall' ? 'MEASURED TAIL' : 'MEASURED REPEATS',
      out: () => { const now = find(); return now ? `ret/${now.nr}:pre` : null; },
      quiet: () => {
        const now = find();
        if (!now) return NONE[art];
        if (art === 'delay') return 'THIS RETURN HAS NO DELAY';
        return now.hall?.an === false ? 'HALL IS OFF · THE RETURN PASSES ITS INPUT DRY' : null;
      },
      model: () => (art === 'hall' && find()?.hall ? { t60: hallBandT60(hallEinstellung(find().hall)) } : null),
      note: art === 'hall' ? 'The wet sound behind the Hall, in front of the stages and the fader of the return.' : '',
      ...(feed === undefined ? {} : { feed }),
    });
  }
  function follow() {
    const r = find(), next = `${r?.id ?? ''}|${art === 'delay' ? stage()?.id ?? '' : ''}`;
    // the same return and stage: what the picture reads of them may have changed (switched off or on, the knobs of the model)
    if (next === key) { pic?.refresh(); return; }
    key = next;
    pic?.destroy();
    pic = build();
  }
  follow();
  return { follow, destroy() { pic?.destroy(); } };
}

/** Opens the face of the return behind a send (one device face per page; the same door again closes it). */
export function openReturnPicture(doc, projekt, door) {
  const find = () => returnBehind(projekt(), door);
  const name = find()?.name ?? '';
  let pic = null, params = '';
  oeffneFace({
    id: `wet:${door.owner}:${door.art}:${door.place ?? ''}`, titel: door.art === 'hall' ? 'HALL' : 'DELAY', untertitel: name, wurzel: doc,
    bauen(inhalt) {
      inhalt.parentElement.classList.add('wet-face');
      pic = returnPicture(inhalt, { art: door.art, find });
      return { zerstoere: () => pic.destroy() };
    },
    // the project is replaced as a whole on every change: a cheap look each frame
    live: () => {
      const r = find(), now = JSON.stringify([r?.id, r?.hall, echoStage(r)?.an, echoStage(r)?.werte]);
      if (now === params) return false;
      params = now;
      pic.follow();
      return true;
    },
  });
}

/** One listener for every door of the page. projekt() -> the live project or null. */
export function bindReturnDoors(doc, projekt) {
  const open = (e) => {
    const el = e.target?.closest?.('[data-wet-art]');
    if (!el) return;
    e.preventDefault?.();
    openReturnPicture(doc, projekt, { art: el.dataset.wetArt, owner: el.dataset.wetOwner, place: el.dataset.wetPlace === undefined ? undefined : Number(el.dataset.wetPlace) });
  };
  doc.addEventListener('click', open);
  doc.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') open(e); });
}
