// PRODUCTION: SLICES → TRACK on the page (card t_8ec3d888 point 4c, follow-up 1). The button opens a short panel with the cuts of the sampler (GET /sampler/liste);
// one cut is picked and ADD TRACK sends POST /sampler/scheiben_spur: the slices become the pads of a new kit, the kit a new instrument track with one MIDI clip that
// plays them in their original order, in one undo step. The same command the hand tool sampler kit_spur calls. Pure parts first (tested without a browser).

// reasons of the request that have no text elsewhere (the server texts in http/reasons.ts are for the hand)
export const SLICES_FEHLER = {
  kit_vorhanden: 'A kit of that name exists already: choose another name',
  schnitt_unbekannt: 'Cut does not exist any more',   // shared with the workbench strip (FEHLER_TEXT): no panel wording
  klang_zu_lang: 'A slice is too long to become a pad',
};

const rund = (x, n = 2) => Math.round(x * 10 ** n) / 10 ** n;

// The list as plain data: one row per cut with its tempo note against the project tempo. `projektBpm`: tempo of the open project (null: none open).
export function schnittZeilen(antwort, projektBpm) {
  const liste = Array.isArray(antwort?.schnitte) ? antwort.schnitte : [];
  return liste.map((s) => {
    const gleich = projektBpm === null || projektBpm === undefined || Math.abs(projektBpm - s.bpm) < 1e-9;
    return { id: s.id, name: s.name, scheiben: s.scheiben, bpm: s.bpm,
      text: `${s.name} · ${s.scheiben} slices · ${rund(s.bpm)} BPM${gleich ? '' : ` (project ${rund(projektBpm)} BPM: hits move to the project grid, slices keep their length)`}` };
  });
}

// the request body: the id, and the name only when the person typed one
export const spurKoerper = (id, name) => ({ id, ...(name && name.trim() !== '' ? { name: name.trim() } : {}) });

// the line after a successful request: what was made, and the tempo remark of the server when the tempos differ
export function erfolgText(j) {
  const n = j?.klaenge?.length ?? 0;
  return `Slices on a new track: ${n} pad${n === 1 ? '' : 's'}, kit ${j?.kit} (one undo step)${j?.tempo?.text ? `. ${j.tempo.text}` : ''}`;
}

export function bindeSlicesSpur(ctx) {
  const { st, $ } = ctx;
  const gruppe = document.createElement('div');
  gruppe.className = 'p-gruppe p-slices-wahl';
  const knopf = document.createElement('button');
  knopf.className = 'tb';
  knopf.dataset.p = 'slices-spur'; knopf.textContent = 'SLICES → TRACK'; knopf.disabled = true;
  knopf.title = 'Put the slices of a cut on a new kit track with one MIDI clip that plays them in order';
  gruppe.append(knopf);
  $('meldung').before(gruppe);
  const feld = document.createElement('section');
  feld.className = 'p-midi p-slices'; feld.hidden = true; feld.dataset.p = 'slices-feld'; feld.setAttribute('aria-label', 'Slices to track');
  $('verlauf-liste').before(feld);

  let lauf = false;
  const sperre = () => { knopf.disabled = !st.projekt || lauf; };
  ctx.beimProjekt.push(() => sperre());
  const schliesse = () => { feld.hidden = true; feld.replaceChildren(); };

  async function starte(id, name, los) {
    if (lauf || !st.projekt) return;
    lauf = true; los.disabled = true; sperre(); ctx.melde('Making the track…');
    try {
      await ctx.schreiber.leerWarten();   // our own writes first
      const slug = st.slug;
      const r = await ctx.holeJson('/sampler/scheiben_spur', spurKoerper(id, name));
      if (r.status !== 200) { ctx.melde(SLICES_FEHLER[r.j?.fehler] ?? ctx.antwortText(r), true); if (r.status === 409 && r.j?.fehler === 'rev_veraltet') ctx.ladeAktuell(); return; }
      schliesse();
      if (st.slug === slug) ctx.ladeAktuell();
      ctx.melde(erfolgText(r.j));
    } finally { lauf = false; los.disabled = false; sperre(); }   // every answer, refusal or network error, gives the button back
  }

  function zeige(zeilen) {
    const kopf = document.createElement('div'); kopf.className = 'p-midi-kopf';
    kopf.textContent = zeilen.length ? 'Pick a cut' : 'No cuts yet: cut a loop in the sampler first';
    const liste = document.createElement('ul'); liste.className = 'p-midi-spuren';
    const radios = [];
    zeilen.forEach((z, i) => {
      const li = document.createElement('li'), l = document.createElement('label'), c = document.createElement('input');
      c.type = 'radio'; c.name = 'slices-schnitt'; c.value = z.id; c.checked = i === 0; c.setAttribute('aria-label', z.name);
      const t = document.createElement('span'); t.textContent = z.text;
      l.append(c, t); li.append(l); liste.append(li); radios.push(c);
    });
    const name = document.createElement('input');
    name.type = 'text'; name.maxLength = 80; name.placeholder = 'Track name (optional)'; name.dataset.p = 'slices-name'; name.setAttribute('aria-label', 'Track name');
    const los = document.createElement('button'); los.className = 'tb'; los.dataset.p = 'slices-los'; los.textContent = 'ADD TRACK'; los.disabled = zeilen.length === 0;
    const weg = document.createElement('button'); weg.className = 'tb'; weg.dataset.p = 'slices-weg'; weg.textContent = 'CANCEL';
    weg.addEventListener('click', schliesse);
    los.addEventListener('click', () => {
      const gewaehlt = radios.find((c) => c.checked);
      if (!gewaehlt) { ctx.melde('Pick a cut', true); return; }
      return starte(gewaehlt.value, name.value, los);
    });
    feld.replaceChildren(kopf, liste, name, los, weg);
    feld.hidden = false;
  }

  knopf.addEventListener('click', async () => {
    if (knopf.disabled) return;
    if (!feld.hidden) { schliesse(); return; }
    lauf = true; sperre(); ctx.melde('Reading the cuts…');
    try {
      const r = await ctx.holeGet('/sampler/liste');
      if (r.status !== 200) { ctx.melde(ctx.antwortText(r), true); return; }
      zeige(schnittZeilen(r.j, st.projekt?.tempo_bpm ?? null));
      ctx.melde('');
    } finally { lauf = false; sperre(); }
  });
}
