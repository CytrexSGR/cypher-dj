// Size of a front plate in the device window and on the device page. It grows to use the width (up to the given maximum), and a plate that
// reaches below the window shrinks so that no knob has to be scrolled to: first the waveform above it goes to its compact height, then the
// plate is zoomed out, down to ZOOM_MIN. A plate that does not fit even then keeps its full size and the window scrolls.
export const ZOOM_MAX = 1.8;    // the plate grows at most this much to use the window width
export const ZOOM_MIN = 0.72;   // below this the labels are not readable any more
const STUFE = 0.05;

/** How far the bottom edge of `e` lies below the window, with everything scrolled back to the top. */
function ueberstand(e, fenster) {
  let gescrollt = 0;
  for (let p = e.parentElement; p; p = p.parentElement) gescrollt += p.scrollTop || 0;
  return e.getBoundingClientRect().bottom + gescrollt - fenster.innerHeight;
}

/**
 * Sizes `platte` inside `host`. Natural width = what the plate needs at max-content width; narrower than that it wraps.
 * opt: { max (default ZOOM_MAX; 1 = never enlarge), fenster (default: the window of the host) }.
 */
export function passePlatte(host, platte, { max = ZOOM_MAX, fenster = host.ownerDocument?.defaultView } = {}) {
  if (!platte?.style) return;
  let frei = host.clientWidth;
  if (!(frei > 0)) return;   // no layout (a test DOM, a hidden window)
  const welle = host.querySelector?.('.wv-large, .wv[data-was-large]') ?? null;
  const welleKlein = (an) => {
    if (!welle) return;
    if (an) welle.dataset.wasLarge = '1'; else delete welle.dataset.wasLarge;
    welle.classList.toggle('wv-compact', an); welle.classList.toggle('wv-large', !an);
  };
  const stelle = (faktor, voll) => {
    platte.style.zoom = faktor === 1 ? '' : String(Number(faktor.toFixed(3)));
    platte.style.width = voll ? `${Math.floor(frei / faktor)}px` : '';   // the layout width inside the zoom: the plate fills the host exactly
  };
  welleKlein(false);
  if (platte.dataset.wasTight) { platte.classList.remove('fp-eng'); delete platte.dataset.wasTight; }
  platte.style.zoom = ''; platte.style.width = 'max-content';
  const natuerlich = platte.offsetWidth;
  platte.style.width = '';
  let faktor = natuerlich > 0 && frei > natuerlich ? Math.max(1, Math.min(max, frei / natuerlich)) : 1;
  let voll = faktor !== 1;
  stelle(faktor, voll);
  if (fenster && ueberstand(platte, fenster) > 0) {
    welleKlein(true);
    if (platte.classList.contains('fp-breit') && !platte.classList.contains('fp-eng')) { platte.classList.add('fp-eng'); platte.dataset.wasTight = '1'; }
    while (faktor > ZOOM_MIN && ueberstand(platte, fenster) > 0) {
      faktor = Math.max(ZOOM_MIN, faktor - STUFE);
      stelle(faktor, voll = true);
    }
    if (ueberstand(platte, fenster) > 0) stelle(faktor = 1, voll = false);   // it scrolls either way: then at full size
  }
  if (voll && host.clientWidth !== frei) { frei = host.clientWidth; stelle(faktor, voll); }   // a scrollbar came with the new height
}
