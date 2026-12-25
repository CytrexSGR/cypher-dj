// The event line of the page head ("Bar 1413: core dropout, 256 frames"). It takes only what the head row leaves over, so it never pushes a key into
// a second row. When that is too little for the text, the whole sentence also shows in a small box under the head, over the page, for a while;
// clicks go through it. Nothing on the page moves.
export const SHOW_MS = { '': 8000, warnung: 20000 };
const TOO_NARROW = 120;   // px: a line cut narrower than this says nothing ("B...")

const boxes = new WeakMap();   // line -> {box, timer}

export function showEvent(line, text, kind = '') {
  line.textContent = text;
  line.title = text;
  line.className = `ansage ${kind}`;
  let b = boxes.get(line);
  if (!b) {
    const box = line.ownerDocument.createElement('div');
    box.className = 'ansage-voll'; box.hidden = true; box.setAttribute('aria-hidden', 'true');
    line.ownerDocument.body.append(box);
    b = { box, timer: null };
    boxes.set(line, b);
  }
  clearTimeout(b.timer);
  const cut = line.scrollWidth > line.clientWidth || line.scrollHeight > line.clientHeight + 1;   // a wide screen gives it three small lines (style.css)
  line.style.visibility = cut && line.clientWidth < TOO_NARROW ? 'hidden' : '';
  b.box.hidden = !cut;
  if (!cut) return;
  b.box.textContent = text;
  b.box.className = `ansage-voll ${kind}`;
  b.box.style.top = `${line.parentNode.getBoundingClientRect().bottom + 4}px`;   // fixed to the window, under the head as it stands now
  b.timer = setTimeout(() => { b.box.hidden = true; }, SHOW_MS[kind] ?? SHOW_MS['']);
}
