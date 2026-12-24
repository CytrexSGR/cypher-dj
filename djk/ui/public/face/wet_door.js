// Marks a HALL or DELAY name on the page as the door to the measured picture of its return (face/wet_open.js listens). No imports: the builders of
// the strips use it. art: 'hall' | 'delay'; owner: whose return: 'strudel', 'loopdeck' or 'machine' (with the place of the machine).
export function markDoor(el, art, owner, place) {
  el.dataset.wetArt = art;
  el.dataset.wetOwner = owner;
  if (place !== undefined) el.dataset.wetPlace = String(place);
  el.classList.add('wet-open');
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  el.setAttribute('title', `Show the measured ${art === 'hall' ? 'tail of the HALL' : 'repeats of the DELAY'} return`);
}
