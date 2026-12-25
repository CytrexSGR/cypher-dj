// Preset chooser in the head of a machine housing: ONE button "PRESET <name>" that opens a short list of the factory and user presets of the voice on
// this unit (same graph; an RB-338 unit: the RB-338 presets), plus SAVE AS PRESET. A pick applies the preset to exactly this machine track: the server plans it
// (POST /presets/anwenden, target spur), the housing sends the plan as ONE POST /maschine/befehle (device values + cell kits of the sounding patterns, one
// undo step). The knobs on the screen and the controller read-back follow the stand like after any write. Rules without DOM: preset_choice_model.js.
// bauePresetWahl({ ctx, nr(), slots(), speichern?, holen?, frage?, grund? }) -> { knoten, zeichne(), schliesse() }
//   ctx: the face context of gross.js (platz, stand(), projekt(), sende, melde, beiAenderung?); nr() the 1-based unit; slots() the patterns whose kit follows
//   speichern false: no SAVE AS PRESET (an RB-338 unit); holen(methode, pfad, body) -> {status, j} (tests inject it); frage(text, vorgabe) -> name | null
//   grund(graph) -> {k<n>: default}: a face with locks per step (TAKT) gives it, so the steps without a lock follow the preset
import { el } from '../page_state.js';
import { deviceTip } from '../device_names.js';
import { presetArt, presetZeilen, aktuelleId, sollWerte, geaendert, planZuBefehle, speicherKoerper } from './preset_choice_model.js';

async function holeStandard(methode, pfad, body) {
  try {
    const a = await fetch(pfad, { method: methode, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    return { status: a.status, j: await a.json().catch(() => ({})) };
  } catch (e) { return { status: 0, j: { text: `page server unreachable: ${e.message}` } }; }
}
const ID = /^(werk|nutzer):([a-z0-9-]+)\/(.+)$/;
const presetPfad = (id) => { const m = ID.exec(id); return m ? `/presets/${m[1]}/${m[2]}/${m[3]}` : null; };

export function bauePresetWahl({ ctx, nr, slots, speichern = true, holen = holeStandard, frage, grund = null }) {
  let zu = false, liste = null, laedt = null, offen = false, flug = false, versucht = false;
  const soll = new Map();      // `<track>|<preset id>` -> {knob: position} the preset sets (null while unknown / unreadable)
  const werteCache = new Map();   // preset id -> preset file
  const knoten = el('div', 'pw-wahl'); knoten.hidden = true;
  const knopf = el('button', 'tb pw-knopf'); knopf.setAttribute('type', 'button'); knopf.setAttribute('aria-haspopup', 'listbox'); knopf.setAttribute('aria-expanded', 'false');
  const name = el('span', 'pw-name'), pfeil = el('span', 'pw-pfeil', '\u25BE');
  knopf.append(el('span', 'pw-wort', 'PRESET'), name, pfeil);
  const menue = el('div', 'pw-liste'); menue.hidden = true; menue.setAttribute('role', 'listbox');
  knoten.append(knopf, menue);

  const standSpur = () => ctx.stand()?.spuren?.[nr() - 1] ?? null;
  const spur = () => { const id = standSpur()?.spur_id; return id ? (ctx.projekt?.()?.spuren ?? []).find((s) => s.id === id) ?? null : null; };
  const zeilen = () => presetZeilen(liste, spur());

  function ladeListe() {
    versucht = true;   // one attempt per open: a failing read must not redraw into another read
    laedt ??= holen('GET', '/presets').then((r) => { if (r.status === 200 && Array.isArray(r.j)) liste = r.j; laedt = null; if (!zu) zeichne(); });
    return laedt;
  }
  async function presetDatei(id) {
    if (werteCache.has(id)) return werteCache.get(id);
    const p = presetPfad(id), r = p ? await holen('GET', p) : null;
    const datei = r?.status === 200 ? r.j : null;
    if (datei) werteCache.set(id, datei);
    return datei;
  }
  // what the preset of the track sets, to tell "modified" (one plan request, no write)
  function ladeSoll(sp, id) {
    const k = `${sp.id}|${id}`;
    if (soll.has(k)) return;
    soll.set(k, null);
    (async () => {
      const [plan, datei] = await Promise.all([holen('POST', '/presets/anwenden', { id, ziel: { art: 'spur', spur_id: sp.id } }), presetDatei(id)]);
      if (plan.status === 200 && datei) soll.set(k, sollWerte(plan.j, datei.werte));
      // on failure the entry stays null: deleting it would make the redraw ask again, forever
      if (!zu) zeichne();
    })().catch(() => {});
  }

  async function wende(z) {
    const sp = spur();
    if (!sp || flug) return;
    flug = true;
    try {
      const plan = await holen('POST', '/presets/anwenden', { id: z.id, ziel: { art: 'spur', spur_id: sp.id } });
      if (plan.status !== 200) return ctx.melde(`Not applied: ${plan.j?.text ?? plan.j?.fehler ?? `HTTP ${plan.status}`}`, true);
      const datei = await presetDatei(z.id);
      const befehle = planZuBefehle(plan.j, sp, slots(), datei?.werte ?? {}, grund ? await grund(sp.geraet?.graph) : null);
      if (!befehle) return ctx.melde('The preset gives nothing to change here', true);
      const r = await ctx.sende('/maschine/befehle', { platz: ctx.platz, label: plan.j.label ?? `Preset ${z.name}`, befehle });
      if (r?.ok) { soll.set(`${sp.id}|${z.id}`, sollWerte(plan.j, datei?.werte ?? {})); ctx.melde(`Preset ${z.name} applied`, false); }
    } finally { flug = false; zu || zeichne(); }
  }

  async function sichere() {
    const sp = spur(), art = presetArt(sp), st = standSpur();
    if (!sp || !art?.graph || !st) return;
    const rein = (frage ?? ((t, v) => globalThis.prompt?.(t, v) ?? null))('Name of the new preset', '');
    const n = typeof rein === 'string' ? rein.trim() : '';
    if (!n) return;
    const vorlage = zeilen().find((z) => z.id === aktuelleId(sp)) ?? zeilen()[0];
    const datei = vorlage ? await presetDatei(vorlage.id) : null;
    const koerper = speicherKoerper(n, art, st.werte, datei?.beschreibung);
    if (!koerper) return ctx.melde('Nothing to save: no knob values or no preset of this voice to take the description from', true);
    const r = await holen('POST', '/presets', koerper);
    if (r.status === 409 && r.j?.fehler === 'name_vergeben') return ctx.melde(`A preset named "${n}" already exists: pick another name`, true);
    if (r.status !== 200 && r.status !== 201) return ctx.melde(`Not saved: ${r.j?.text ?? r.j?.fehler ?? `HTTP ${r.status}`}`, true);
    ctx.melde(`Saved preset ${n}`, false);
    liste = null; versucht = false; await ladeListe();
  }

  function zu_() { offen = false; menue.hidden = true; knopf.setAttribute('aria-expanded', 'false'); }
  const aussen = (e) => { if (offen && !knoten.contains(e.target)) zu_(); };
  const taste = (e) => { if (offen && e.key === 'Escape') { zu_(); e.stopPropagation?.(); } };
  knopf.addEventListener('click', () => {
    if (offen) return zu_();
    // read again on every open: a preset saved elsewhere shows at once. The old list stays until the answer: without rows and without SAVE AS PRESET
    // zeichne() would hide the whole chooser and close it again
    versucht = false; ladeListe();
    offen = true; menue.hidden = false; knopf.setAttribute('aria-expanded', 'true'); zeichne();
  });
  globalThis.document?.addEventListener?.('pointerdown', aussen, true);
  knoten.addEventListener('keydown', taste);   // on the node, not on the document: the pop-up counts the document's key listeners

  function zeichne() {
    if (zu) return;
    const sp = spur(), art = presetArt(sp);
    if (liste === null && !laedt && !versucht) ladeListe();
    const z = zeilen(), kannSichern = speichern && !!art?.graph;
    knoten.hidden = !art || (z.length === 0 && !kannSichern);
    if (knoten.hidden) return zu_();
    const id = aktuelleId(sp), aktuell = z.find((x) => x.id === id);
    let text = aktuell?.name ?? (id ? id.slice(id.lastIndexOf('/') + 1) : '\u2013');
    if (id && sp) {
      ladeSoll(sp, id);
      if (geaendert(soll.get(`${sp.id}|${id}`), standSpur()?.werte)) text += ' *';
    }
    name.textContent = text;
    knopf.title = id ? `Preset of this ${art.graph ? deviceTip(art.graph) : 'RB-338'} voice (* = a knob was turned since)` : 'Pick a preset for this voice';
    knopf.disabled = flug;
    if (!offen) return;
    menue.replaceChildren();
    for (const e of z) {
      const b = el('button', `pw-eintrag${e.id === id ? ' an' : ''}${e.herkunft === 'nutzer' ? ' pw-nutzer' : ''}`, e.name);
      b.setAttribute('type', 'button'); b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(e.id === id));
      b.title = e.herkunft === 'nutzer' ? 'Your preset' : 'Factory preset';
      b.addEventListener('click', () => { zu_(); wende(e); });
      menue.append(b);
    }
    if (z.length === 0) menue.append(el('span', 'pw-leer', 'No preset for this voice yet'));
    if (kannSichern) {
      const s = el('button', 'pw-eintrag pw-sichern', 'SAVE AS PRESET\u2026');
      s.setAttribute('type', 'button'); s.title = 'Store the sound that plays now as a preset of this voice';
      s.addEventListener('click', () => { zu_(); sichere(); });
      menue.append(s);
    }
  }
  function schliesse() {
    if (zu) return;
    zu = true;
    globalThis.document?.removeEventListener?.('pointerdown', aussen, true);
    knoten.remove();
  }
  return { knoten, zeichne, schliesse };
}
