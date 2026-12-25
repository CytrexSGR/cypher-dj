// Workbench SOUND region, Phoenix task 14: the PHOENIX button on the cut strip.
//
// PHOENIX is a button the strip draws after FIT (the action hook of schnitt_streifen.js, as TO TONE). It sends the source of the cut that the selected
// track plays as POST /sampler/phoenix {quelle} (the whole cut, no slice selection needed) and shows what the analysis found: the root frequency
// (f0_ref), the length and the partial count. PUT ON A TRACK then adds an instrument track with the generated Phoenix device (the command of
// + INSTRUMENT TRACK) and selects it. The box is hidden whenever another track or cut is selected.
//
// Markup: div[data-w="phoenix"] (inserted after the strip host, hidden until an answer) holding span[data-w="phoenix-text"] and
// button[data-w="phoenix-spur"].
import { neueSpurBefehl, NEU_TEXT } from './tracks.js';
import { learnNames, deviceName, deviceTip } from '../device_names.js';

export const PHOENIX_TEXT = {
  knopf: 'PHOENIX',
  titel: 'Analyse the whole cut into partials and make a Phoenix device that plays it as a frozen moment on the keys',
  katalogTitel: 'A cut of a catalogue file cannot be analysed yet: cut a library loop, a module track or a sample file instead',
  spur: 'PUT ON A TRACK', spurTitel: 'Add an instrument track with this Phoenix device',
  keinSchnitt: 'This cut cannot be read', katalog: 'A cut of a catalogue file cannot be analysed yet',
  nichtGelegt: 'The track was not added',
  andereWahl: 'finished while another track was selected: the device is in the device list, put it on a track from there',
};
// The names of f0_quelle the route sends (sampler/phoenix.ts). This page never sends `grund`, so 'detected' is the usual one: the pitch detection of the
// page server found the root before the analysis; 'given' (a root sent with the request) is for the hand tool.
const QUELLE = {
  given: 'set by hand', detected: 'detected before the analysis', harmonic: 'found by the analysis',
  estimate: 'estimated from the whole cut', none: 'no clear pitch',
};
const el = (tag, klasse, text) => {
  const e = document.createElement(tag);
  if (klasse) e.className = klasse;
  if (text !== undefined) e.textContent = text;
  return e;
};
const markiere = (e, name) => { e.setAttribute('data-w', name); return e; };
const grossAnfang = (t) => `${t.charAt(0).toUpperCase()}${t.slice(1)}`;
const refusalText = (ctx, r) => {
  const t = ctx.antwortText(r);
  return t.startsWith('Rejected:') && typeof r?.j?.text === 'string' && r.j.text !== '' ? grossAnfang(r.j.text) : t;
};
const zahlText = (x) => String(Math.round(x * 100) / 100);
export const phoenixZeile = (a) => {
  const f0 = a.f0_ref > 0 ? `root ${zahlText(a.f0_ref)} Hz (${QUELLE[a.f0_quelle] ?? a.f0_quelle})` : 'unpitched';
  return `${f0} · ${zahlText(a.dauer_s)} s · ${a.teiltoene} partials`;
};

export function bindePhoenix(ctx, streifenHost) {
  const { st } = ctx;
  let laeuft = false, ergebnis = null;   // ergebnis: { slug, spur_id, antwort }

  const box = markiere(el('div', 'w-phoenix'), 'phoenix');
  box.hidden = true;
  const text = markiere(el('span', 'w-phoenix-text'), 'phoenix-text');
  const spur = markiere(el('button', 'w-phoenix-spur tb', PHOENIX_TEXT.spur), 'phoenix-spur');
  spur.setAttribute('type', 'button'); spur.setAttribute('title', PHOENIX_TEXT.spurTitel);
  box.append(text, spur);
  (streifenHost.nextElementSibling ?? streifenHost).after(box);   // behind the ROOT box of schnitt_tone.js, which sits right after the strip

  const verstecke = () => { ergebnis = null; box.hidden = true; text.textContent = ''; };

  async function lauf(wahl) {
    if (laeuft) return;
    const slug = st.slug;
    laeuft = true; ctx.zeichneSchnitt();
    try {
      const s = await ctx.holeGet(`/sampler/schnitt?id=${encodeURIComponent(wahl.schnitt_id)}`);
      const q = s.j?.schnitt?.quelle;
      if (s.status !== 200 || typeof q?.art !== 'string' || typeof q?.ref !== 'string') {
        ctx.melde(s.status === 200 ? PHOENIX_TEXT.keinSchnitt : refusalText(ctx, s), true);
        return;
      }
      if (q.art === 'katalog') { ctx.melde(PHOENIX_TEXT.katalog, true); return; }   // the route takes no catalogue source (as TO TONE)
      const r = await ctx.holeJson('/sampler/phoenix', { quelle: q });
      if (r.status !== 200 || typeof r.j?.graph !== 'string') { ctx.melde(refusalText(ctx, r), true); return; }
      try { learnNames((await ctx.holeGet('/graphen'))?.j?.graphen); } catch { /* the new device keeps its file name until a list is read */ }
      const name = deviceName(r.j.graph), kopf = name.startsWith('Phoenix') ? name : `Phoenix ${name}`;
      if (st.slug !== slug || st.wahl !== wahl.spur_id) {   // another module or track meanwhile: the device exists, the box would belong to nothing
        ctx.melde(`${kopf}: ${phoenixZeile(r.j)} (${PHOENIX_TEXT.andereWahl})`);
        return;
      }
      ergebnis = { slug, spur_id: wahl.spur_id, antwort: r.j };
      text.textContent = `${name}: ${phoenixZeile(r.j)}`;
      text.title = deviceTip(r.j.graph);
      box.hidden = false;
      ctx.melde(`${kopf}: ${phoenixZeile(r.j)}`);
    } finally { laeuft = false; ctx.zeichneSchnitt(); }
  }
  // inactive while it runs and for a cut of a catalogue file (the strip knows the cut's source once it is loaded; unknown counts as fine, the route decides)
  const katalogSchnitt = (wahl) => ctx.schnittQuelle?.(wahl.schnitt_id)?.art === 'katalog';
  (ctx.schnittAktionen ??= []).push({
    id: 'phoenix', text: PHOENIX_TEXT.knopf, aktiv: (wahl) => !laeuft && !katalogSchnitt(wahl), lauf,
    get titel() { const w = ctx.schnittWahl; return w && katalogSchnitt(w) ? PHOENIX_TEXT.katalogTitel : PHOENIX_TEXT.titel; },
  });
  ctx.zeichneSchnitt();

  let legt = false;
  spur.addEventListener('click', async () => {
    const e = ergebnis;
    if (!e || legt || !st.projekt || st.slug !== e.slug) return;
    const b = neueSpurBefehl(st.projekt, { name: e.antwort.graph, geraet: { art: 'intern', name: 'bk', graph: e.antwort.graph, parameter: {} } });
    if (!b) { ctx.melde(NEU_TEXT.voll, true); return; }
    legt = true;
    try {
      const ok = await ctx.aendere(`Add track ${b.name}`, [b]);
      if (!ok) { ctx.melde(ctx.$('meldung')?.textContent || PHOENIX_TEXT.nichtGelegt, true); return; }   // the writer showed the refusal already
      const neu = st.projekt?.spuren?.find((x) => x.art === 'instrument' && x.name === b.name);
      if (ergebnis === e) verstecke();
      if (neu) ctx.waehle(neu.id);
    } finally { legt = false; }
  });

  const pruefe = () => { if (ergebnis && (st.slug !== ergebnis.slug || st.wahl !== ergebnis.spur_id)) verstecke(); };
  ctx.beiWahl.push(pruefe);
  ctx.beimProjekt.push(pruefe);
}
