// The WAVETABLE key of the shelf: POST /sampler/wavetable makes a synth sound of the recording behind a row or card. With a module open the sound goes onto
// a new note track; without one it is only stored (the device pickers list it). Used by regal_samples.js, regal_catalog.js and regal.js.
export const WAVETABLE_TEXT = {
  knopf: 'WAVETABLE',
  titel: 'Make a synth sound of this recording: its position knob moves through it',
  baut: 'Making the wavetable…',
  ohneModul: 'It is listed with the instruments.',
};

/** One key. `lauf()` runs on a click; while one build runs every key of the page stays off. */
export function wavetableKnopf(klasse, lauf) {
  const b = document.createElement('button');
  b.className = klasse; b.textContent = WAVETABLE_TEXT.knopf; b.type = 'button';
  b.setAttribute('data-w', 'wavetable'); b.setAttribute('title', WAVETABLE_TEXT.titel);
  b.addEventListener('click', (ev) => { ev.stopPropagation?.(); lauf(); });
  return b;
}

let laeuft = false;
/** `quelle` is {art, ref} of the route; `refusalText(r)` words a refused answer. True when a sound was made. */
export async function baueWavetable(ctx, quelle, refusalText) {
  const { st } = ctx;
  if (laeuft) return false;
  laeuft = true;
  try {
    if (st.entsteht && !(await ctx.warteAufModul())) return false;   // the module did not come: its own message says why
    const slug = st.slug, spur = !!st.projekt;
    ctx.melde(WAVETABLE_TEXT.baut);
    const r = await ctx.holeJson('/sampler/wavetable', { quelle, spur });
    if (r.status !== 200 || !r.j?.graph) { ctx.melde(refusalText(r), true); return false; }
    ctx.beiInstrumentGebaut?.();
    if (spur && r.j.projekt) {
      if (st.slug !== slug) { ctx.melde('The track was added to the module you just left.'); return true; }
      ctx.uebernimm(slug, r.j.projekt);
      if (typeof r.j.spur_id === 'string') ctx.waehle(r.j.spur_id);
    }
    ctx.melde(spur ? r.j.text : `${r.j.text}. ${WAVETABLE_TEXT.ohneModul}`);
    return true;
  } finally { laeuft = false; }
}
