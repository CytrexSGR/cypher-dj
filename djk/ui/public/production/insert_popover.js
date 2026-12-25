// PRODUCTION: the parameter popover of one insert stage as a function (extracted from inserts.js, behaviour unchanged), and the floating popover the dock opens
// at a chip. baueStufenPopover(ctx, strang, insert) -> { el, aktualisiere(p), zerstoere() } builds the rows of a utility, a gate, a multiband (grouped by band), a transient shaper, an imager, a plugin (its generic parameter
// list), a compressor (with the key select), a saturator, a limiter, an EQ, or the K rows of a Baukasten stage (a Baukasten panel is the window's or
// the old row's business, see inserts.js and dock/window.js). bindeStufenPopover(ctx) sets ctx.oeffneStufenPopover(strang, insert, anker) -> { schliesse }:
// one floating popover at a time, position: fixed at the bottom left of the anchor, closed by its X, Escape, a click outside, a project switch or when its stage is gone.
// Every change goes through ctx.aendere (insert_param_setzen, coalesced per parameter), like the old rows did.
import {
  ARTEN, KOPF, BK_PARAMETER, EQ_BAENDER, EQ_BAND_PARAMETER, MB_BAENDER, MB_BAND_PARAMETER, MB_UP_PARAMETER, bandText, mbBandName, mbUpName, POS_MAX, bkZahl, eqBandName, freqVonPos, posVonFreq, parameterVon, wertText, paramBefehl, straenge,
  gemapptVon, rackWerte, makroWert, merkeGraphKnoepfe,
} from './inserts.js';
import { baueParameterListe } from './plugin_parameter.js';
import { zeigePluginPanel } from './plugin_panel_view.js';
import { PLUGIN_ZIEL } from './lanes.js';
import { baueModFeld, insertModZiel, pluginModZiel, pluginModIndizes, modKnopfZustand } from './mod_line.js';
import { knopfAnBereich } from '../bedien/button_field.js';
import { esc } from '../util.js';
import { learnNames } from '../device_names.js';
import { SC_EIGEN, schluesselGruppen, schluesselBefehl, schluesselWert, schluesselLabel, hostHatSchluessel, ohneSpurPre } from './key_choice.js';

// a continuous parameter is a CELL of the master knob (knob, value, name; bedien/button_field.js turns the range input into the knob); a menu or a switch keeps its row
const zeileHtml = (art, q, name, beschriftung) => {
  const wahl = q.typ === 'wahl', schalter = q.typ === 'schalter';
  const titel = `Double click: ${wertText(art, name, q.vorgabe)}`;
  let steuer;
  if (schalter) steuer = `<input class="p-ins-param" data-param="${name}" type="checkbox">`;
  else if (wahl) steuer = `<select class="p-ins-param" data-param="${name}">${q.optionen.map((o, k) => `<option value="${k}">${o}</option>`).join('')}</select>`;
  else if (q.skala === 'log') steuer = `<input class="p-ins-param" data-param="${name}" data-skala="log" type="range" min="0" max="${POS_MAX}" step="1" title="${titel}">`;
  else steuer = `<input class="p-ins-param" data-param="${name}" type="range" min="${q.min}" max="${q.max}" step="${q.schritt}" title="${titel}">`;
  if (wahl || schalter) return `<label class="p-ins-zeile">${esc(beschriftung)}${steuer}<output class="p-ins-wert" data-param="${name}"></output></label>`;
  return `<label class="p-ins-zeile knopf-zelle"><span class="p-ins-name knopf-name" title="${esc(beschriftung)}">${esc(beschriftung)}</span>${steuer}<output class="p-ins-wert knopf-wert" data-param="${name}"></output></label>`;
};
// a labelled group of cells side by side (rule 4: every knob visible at once)
const gruppeHtml = (kopf, zeilen, extra = '') => `<div class="p-ins-band knopf-gruppe"${extra}><span class="p-ins-band-kopf knopf-gruppe-kopf">${kopf}</span>${zeilen}</div>`;
// Baukasten knob k<n>: the name the graph gives it (regler_namen {"1": "Cutoff"}), else "Knob n"
const bkName = (namen, nr) => { const n = namen?.[nr] ?? namen?.[String(nr)]; return typeof n === 'string' && n.trim() !== '' ? n.trim() : `Knob ${nr}`; };
const SC_NAME = { komp: 'compressor', mb: 'multiband', eq: 'EQ' };   // the stage kinds with a key and how the labels call them
// the value a control carries: a log slider maps its position, a checkbox is 0/1, everything else is the number in it
const lies = (r, q) => (r.type === 'checkbox' ? (r.checked ? 1 : 0) : r.dataset.skala === 'log' ? freqVonPos(Number(r.value), q) : Number(r.value));
const setze = (r, q, v) => {
  if (r.type === 'checkbox') r.checked = v >= 0.5;
  else if (r.dataset.skala === 'log') r.value = String(posVonFreq(v, q));
  else r.value = String(v);
};

const zustaende = new WeakMap();
/** The state every popover of one view shares: the sliders under the hand, the key options per stage, the graph list (knob rows and latencies of Baukasten graphs). */
export function stufenZustand(ctx) {
  let z = zustaende.get(ctx);
  if (z) return z;
  z = {
    greift: new Set(),        // `${insert}:${param}` while the hand is on a slider
    graphNamen: new Map(),    // graph name -> regler_namen (GET /graphen): how many knob rows a Baukasten popover shows
    graphLatenzen: {},        // graph name -> latency in samples (GET /graphen): counted in the strip latency (pdc.js)
    schl: new Map(),          // insert id -> {gruppen} (the server's key options of the stage) or {fehler} (why they are not available)
    ladeGraphNamen: null,
  };
  z.ladeGraphNamen = async () => {
    // a plain fetch: a missing list must neither throw nor change the connection state the project calls keep (holeGet does)
    let j = null;
    try { const r = await fetch('/graphen'); if (r.ok) j = await r.json(); } catch { /* no list: the popover shows k1..k8 */ }
    learnNames(j?.graphen);
    for (const g of j?.graphen ?? []) if (g && typeof g.name === 'string') { z.graphNamen.set(g.name, g.regler_namen); merkeGraphKnoepfe(g.name, g.regler_namen); if (Number.isFinite(g.latenz)) z.graphLatenzen[g.name] = g.latenz; }
  };
  zustaende.set(ctx, z);
  return z;
}

export function baueStufenPopover(ctx, strang, i0) {
  const z = stufenZustand(ctx), { greift, graphNamen, schl } = z;
  const s = { id: strang.id, name: strang.name }, i = i0;
  const el = document.createElement('div');
  el.className = `p-ins-popover p-ins-${i.art}`; el.dataset.insert = i.id;
  let weg = false;
  let platteWeg = () => {};   // a plugin stage: the panel drawn into the popover is torn down with it
  const zerstoere = () => { weg = true; platteWeg(); el.remove(); };
  // strand 6 task 4.4: the modulator controls of the target the last "Mod" button chose (a row button creates the modulator, a second click hides the controls)
  const modFeld = baueModFeld({ aendere: (...a) => ctx.aendere(...a), projekt: () => ctx.st.projekt, strangId: strang.id, art: strang.art });
  if (i.art === 'host') {   // the generic parameter list of a plugin: its own module, the values live in the plugin
    const pfad = `/proj/insert/${encodeURIComponent(i.id)}`;
    // "Lane" button per row: creates the lane `plugin.<stage id>.<index>` on this strip with the current value as its first point, then shows it
    const anlegen = async (index, wert) => {
      const ziel = `plugin.${i.id}.${index}`;
      const punkte = [{ beat: 0, wert: Number(wert) || 0, form: 'linear' }];
      const ok = await ctx.aendere(`Lane ${ziel} on ${s.name}`, [{ befehl: 'auto_neu', strang_id: s.id, ziel, punkte }]);
      if (ok !== false) ctx.waehle?.(s.id, ziel);
      return ok;
    };
    // The paths are built from `pfad` (/proj/insert/<id>), so the guard (tests/ui_aufrufer_pflicht.test.mjs) cannot see them:
    // ui-ruft: GET /proj/insert/:insert/parameter
    // ui-ruft: POST /proj/insert/:insert/param
    // ui-ruft: POST /proj/insert/:insert/lernen
    // ui-ruft: POST /proj/insert/:insert/lernen/loeschen
    // the list and, on a toggle, the front panel of the plugin (ADR 049) sit in two children of the popover: the list keeps the older mapping, the panel sends `abbildung: 1`
    const listeEl = document.createElement('div'), platteEl = document.createElement('div'), wechsel = document.createElement('button');
    listeEl.className = 'p-hp-wurzel'; platteEl.className = 'p-geraet-inhalt'; platteEl.hidden = true;
    wechsel.type = 'button'; wechsel.className = 'p-ins-liste p-ins-platte'; wechsel.textContent = 'Panel';
    wechsel.setAttribute('aria-label', `Show the front panel of the plugin on ${s.name}`);
    let platte = null, wechselt = 0;
    platteWeg = () => { platte?.zerstoere?.(); platte = null; };
    const platteZu = () => { platte?.zerstoere?.(); platte = null; platteEl.replaceChildren(); platteEl.hidden = true; listeEl.hidden = false; wechsel.textContent = 'Panel'; };
    wechsel.addEventListener('click', async () => {
      if (platte || !platteEl.hidden) { wechselt++; platteZu(); return; }
      const mein = ++wechselt;
      const p = await zeigePluginPanel(platteEl, { holeListe: () => ctx.holeGet(`${pfad}/parameter`), sende: (w) => ctx.holeJson(`${pfad}/param`, { werte: w, abbildung: 1 }),
        fehler: (r) => ctx.melde(ctx.antwortText(r), true), titel: i.plugin?.name ?? s.name });
      if (mein !== wechselt || weg) { p?.zerstoere(); return; }
      if (!p) return;
      platte = p; platteEl.hidden = false; listeEl.hidden = true; wechsel.textContent = 'List';
    });
    const pl = baueParameterListe(listeEl, { holeListe: () => ctx.holeGet(`${pfad}/parameter`), sende: (w) => ctx.holeJson(`${pfad}/param`, { werte: w }),
      fehler: (r) => ctx.melde(ctx.antwortText(r), true), lane: { insertId: i.id, anlegen },
      mod: { zustand: (index) => modKnopfZustand(ctx.st.projekt, s.id, pluginModZiel(i.id, index)), knopf: (index) => modFeld.knopf(pluginModZiel(i.id, index)) },
      midi: { lernen: (index) => ctx.holeJson(`${pfad}/lernen`, { index }), loeschen: (index) => ctx.holeJson(`${pfad}/lernen/loeschen`, { index }) } });
    el.append(wechsel, listeEl, platteEl);
    // strand 2 task 3.5: the key row of a host stage; the plugin's index entry (GET /plugins) says whether it has a key input (4 or more audio inputs)
    el.prepend(modFeld.el);
    const zeile = document.createElement('label'); zeile.className = 'p-ins-zeile p-ins-hostkey';
    zeile.append('Key');
    const sel = document.createElement('select'); sel.className = 'p-ins-sc'; sel.setAttribute('aria-label', `Sidechain key of the plugin on ${s.name}`);
    const aus = document.createElement('output'); zeile.append(sel, aus); el.prepend(zeile);
    let hk = { zustand: 'laedt', gruppen: [] };
    const zeichneKey = (p) => {
      const ins = straenge(p).flatMap((x) => x.inserts).find((x) => x.id === i.id);
      sel.hidden = hk.zustand !== 'ja';
      if (hk.zustand !== 'ja') { aus.textContent = hk.zustand === 'laedt' ? '' : hk.zustand === 'nein' ? 'No key input' : hk.zustand; return; }
      const jetzt = schluesselWert(ins);
      let gr = hk.gruppen;
      if (!gr.some((g) => g.eintraege.some((x) => x.wert === jetzt))) gr = [...gr, { titel: 'Current', eintraege: [{ label: schluesselLabel(jetzt, p), wert: jetzt, gesperrt: false }] }];
      const sig = JSON.stringify(gr);
      if (sel.dataset.sig !== sig) {
        sel.dataset.sig = sig; sel.textContent = '';
        for (const g of gr) {
          const og = document.createElement('optgroup'); og.label = g.titel;
          for (const x of g.eintraege) {
            const o = document.createElement('option'); o.value = x.wert; o.textContent = x.label; o.disabled = x.gesperrt; if (x.text) o.title = x.text;
            og.append(o);
          }
          sel.append(og);
        }
      }
      sel.value = jetzt; aus.textContent = '';
    };
    sel.addEventListener('change', (e) => ctx.aendere(`Key plugin on ${s.name}`, [schluesselBefehl(i.id, e.target.value)]));
    (async () => {
      const pr = await ctx.holeGet(`/plugins?${new URLSearchParams({ text: '', art: '', format: i.plugin?.format ?? '' })}`);
      const liste = Array.isArray(pr.j) ? pr.j : pr.j?.plugins;
      if (weg) return;
      if (pr.status !== 200 || !Array.isArray(liste)) hk = { zustand: 'Key input not known' };
      else if (!hostHatSchluessel(liste, i.plugin)) hk = { zustand: 'nein' };
      else {
        const r = await ctx.holeGet(`/proj/routing?optionen=${encodeURIComponent(i.id)}`);
        const o = r.status === 200 ? r.j?.straenge?.flatMap((x) => x.stufen).find((x) => x.insert_id === i.id)?.optionen : null;
        hk = o ? { zustand: 'ja', gruppen: ohneSpurPre(schluesselGruppen(o, ctx.st.projekt)) } : { zustand: `Key options not available: ${ctx.fehlerText(r)}` };
      }
      if (!weg && el.isConnected) zeichneKey(ctx.st.projekt);
    })();
    // the project says which parameters of this stage have a lane
    el.aktualisiere = (p) => {
      zeichneKey(p);
      modFeld.zeige();
      pl.setzeMods(pluginModIndizes(p, s.id, i.id));
      const st = [...(p?.spuren ?? []), ...(p?.gruppen ?? []), ...(p?.returns ?? []), ...(p?.master ? [p.master] : [])].find((x) => x.id === s.id);
      pl.setzeLanen((st?.automation ?? []).flatMap((l) => { const m = PLUGIN_ZIEL.exec(l.ziel ?? ''); return m && m[1] === i.id ? [Number(m[2])] : []; }));
    };
    return { el, aktualisiere: el.aktualisiere, zerstoere };
  }

  function baue() {
    // a Baukasten stage: the knobs carry the names of the graph (regler_namen), in groups of eight
    const bkNamen = i.art === 'bk' ? graphNamen.get(i.graph) : null;
    const kopfZeilen = i.art === 'bk' ? BK_PARAMETER.slice(0, bkZahl(bkNamen)).map((q, k) => ({ ...q, label: bkName(bkNamen, k + 1) })) : KOPF[i.art];
    const kopfHtml = kopfZeilen.map((q) => zeileHtml(i.art, q, q.name, q.label));
    let html = '';
    if (i.art === 'bk') for (let a = 0; a < kopfHtml.length; a += 8) html += gruppeHtml(`Knobs ${a + 1}\u2013${Math.min(a + 8, kopfHtml.length)}`, kopfHtml.slice(a, a + 8).join(''));
    else html = gruppeHtml(ARTEN[i.art].name, kopfHtml.join(''), ' data-gruppe="kopf"');
    if (i.art === 'komp' || i.art === 'mb' || i.art === 'eq') html += `<label class="p-ins-zeile">Key<select class="p-ins-sc" aria-label="Sidechain key of the ${SC_NAME[i.art]} on ${s.name}"></select><output></output></label>`;
    if (i.art === 'eq') {
      for (let m = 1; m <= EQ_BAENDER; m++) {
        html += gruppeHtml(`Band ${m}`, EQ_BAND_PARAMETER.map((q) => { const n = eqBandName(m, q.name); return zeileHtml('eq', parameterVon('eq', n), n, q.label); }).join(''), ` data-band="${m}"`);
      }
    }
    if (i.art === 'mb') {   // the three bands as groups: b1 Low, b2 Mid, b3 High
      for (let m = 1; m <= MB_BAENDER; m++) {
        html += gruppeHtml(bandText('mb', m), MB_BAND_PARAMETER.map((q) => { const n = mbBandName(m, q.name); return zeileHtml('mb', parameterVon('mb', n), n, q.label); }).join('')
          + MB_UP_PARAMETER.map((q) => { const n = mbUpName(m, q.name); return zeileHtml('mb', parameterVon('mb', n), n, q.label); }).join(''), ` data-band="${m}"`);
      }
    }
    const zu = el.querySelector(':scope > .p-ins-zu'), umschalter = el.querySelector(':scope > .p-ins-liste');   // what a caller put in front survives a rebuild
    el.innerHTML = html;
    knopfAnBereich(el);   // the range inputs of the cells get the master knob (the inputs stay the carriers below)
    if (umschalter) el.prepend(umschalter);
    el.prepend(modFeld.el);
    if (zu) el.prepend(zu);
    for (const r of el.querySelectorAll('.p-ins-param')) {
      const name = r.dataset.param, k = `${i.id}:${name}`, q = parameterVon(i.art, name);
      const lbl = i.art === 'bk' ? bkName(bkNamen, Number(name.slice(1))) : q.label;   // the graph's name of a Baukasten knob
      const m = /^[bu]([1-8])\//.exec(name), bt = m ? bandText(i.art, Number(m[1])) : '';
      r.closest('.p-ins-zeile').dataset.name = name;
      r.setAttribute('aria-label', `${bt ? `${bt} ` : ''}${lbl} of the ${ARTEN[i.art].name} on ${s.name}`);
      const sende = () => {
        const v = lies(r, q);
        el.querySelector(`.p-ins-wert[data-param="${name}"]`).textContent = wertText(i.art, name, v);
        ctx.aendere(`${bt ? `${bt} ` : ''}${lbl} ${ARTEN[i.art].name} on ${s.name}`, [paramBefehl(i.id, name, v)], k);
      };
      const stetig = r.type === 'range';
      const modZiel = insertModZiel(i, name, q);   // a continuous parameter of a built-in stage: a Mod button at its row
      if (modZiel) {
        const mb = document.createElement('button');
        mb.type = 'button'; mb.className = 'p-ins-mod'; mb.textContent = 'Mod'; mb.dataset.ziel = modZiel;
        mb.setAttribute('aria-label', `Modulate ${lbl} of the ${ARTEN[i.art].name} on ${s.name}`);
        mb.addEventListener('click', () => { modFeld.knopf(modZiel).then(() => modKnoepfe()); });
        r.closest('.p-ins-zeile').append(mb);
      }
      r.addEventListener(stetig ? 'input' : 'change', sende);
      if (stetig) {
        r.addEventListener('pointerdown', () => greift.add(k));
        r.addEventListener('change', () => greift.delete(k));
        r.addEventListener('pointerup', () => greift.delete(k));
        r.addEventListener('dblclick', () => { setze(r, q, q.vorgabe); sende(); greift.delete(k); });
      }
    }
    const sc = el.querySelector('.p-ins-sc');
    if (sc) {
      sc.addEventListener('change', (e) => ctx.aendere(`Key ${SC_NAME[i.art] ?? 'compressor'} on ${s.name}`, [schluesselBefehl(i.id, e.target.value)]));
      ladeOptionen();
    }
  }

  // the key options of one stage come from the server (every cell answered by its rules); the select shows the offline fallback until they arrive
  async function ladeOptionen() {
    schl.delete(i.id);
    const r = await ctx.holeGet(`/proj/routing?optionen=${encodeURIComponent(i.id)}`);
    const o = r.status === 200 ? r.j?.straenge?.flatMap((x) => x.stufen).find((x) => x.insert_id === i.id)?.optionen : null;
    schl.set(i.id, o ? { gruppen: schluesselGruppen(o, ctx.st.projekt) } : { fehler: `Key options not available: ${ctx.fehlerText(r)}` });
    const jetzt = straenge(ctx.st.projekt).flatMap((x) => x.inserts).find((x) => x.id === i.id);
    if (el.isConnected && jetzt) werte(el, s, jetzt, ctx.st.projekt);
  }

  // the state of the row buttons from the project (active = the parameter has a modulator)
  function modKnoepfe() {
    modFeld.zeige();
    for (const b of el.querySelectorAll('.p-ins-mod')) {
      const z = modKnopfZustand(ctx.st.projekt, s.id, b.dataset.ziel);
      b.classList.toggle('an', z.aktiv); b.setAttribute('aria-pressed', String(z.aktiv)); b.disabled = z.gesperrt || b.closest('.p-ins-zeile')?.classList.contains('gemappt'); b.title = z.titel;
    }
  }
  function werte(e, st, ins, p) {
    e.panel?.aktualisiere();
    const str = straenge(p).find((x) => x.id === st.id), mw = rackWerte(str);
    for (const r of e.querySelectorAll('.p-ins-param')) {
      const name = r.dataset.param, q = parameterVon(ins.art, name);
      // slice 4c: a mapped parameter is driven by its macro; its own control is greyed and shows what the macro gives (Q4: the own row is ignored)
      const nr = gemapptVon(str, ins.id, name), zeile = r.closest('.p-ins-zeile');
      let v = ins.werte[name];
      if (nr !== null) { const zl = str.rack.makros[nr - 1].ziel.find((x) => x.insert === ins.id && x.param === name); v = makroWert(zl, mw[nr - 1]); }
      r.disabled = nr !== null;
      zeile.classList.toggle('gemappt', nr !== null);
      zeile.title = nr !== null ? `Driven by macro ${nr}${str.rack.namen?.[nr - 1] ? ` (${str.rack.namen[nr - 1]})` : ''} of the rack on ${st.name}: remove the mapping to use this control` : '';
      if (!greift.has(`${ins.id}:${name}`)) setze(r, q, v);
      e.querySelector(`.p-ins-wert[data-param="${name}"]`).textContent = (nr !== null ? `M${nr} ` : '') + wertText(ins.art, name, v);
    }
    modKnoepfe();
    const sc = e.querySelector('.p-ins-sc');
    if (!sc) return;
    const info = schl.get(ins.id), jetzt = schluesselWert(ins);
    // before the server answers (or when it cannot): own signal and the tracks' pre keys, the offline fallback
    let gr = info?.gruppen ?? [{ titel: 'Tracks', eintraege: [{ label: SC_EIGEN, wert: 'own', gesperrt: false },
      ...(p.spuren ?? []).map((x) => ({ label: `Track ${x.nr} ${x.name}`, wert: `spur:${x.nr}:pre`, gesperrt: false }))] }];
    // a stage whose key is not in the list (stored before the rules changed) still shows what it holds
    if (!gr.some((g) => g.eintraege.some((x) => x.wert === jetzt))) gr = [...gr, { titel: 'Current', eintraege: [{ label: schluesselLabel(jetzt, p), wert: jetzt, gesperrt: false }] }];
    const sig = JSON.stringify(gr);
    if (sc.dataset.sig !== sig) {
      sc.dataset.sig = sig; sc.textContent = '';
      for (const g of gr) {
        const og = document.createElement('optgroup'); og.label = g.titel;
        for (const x of g.eintraege) {
          const o = document.createElement('option'); o.value = x.wert; o.textContent = x.label; o.disabled = x.gesperrt; if (x.text) o.title = x.text;
          og.append(o);
        }
        sc.append(og);
      }
    }
    sc.value = jetzt;
    sc.disabled = !!info?.fehler;
    sc.closest('label').querySelector('output').textContent = info?.fehler ?? '';
  }

  baue();
  if (i.art === 'bk' && !graphNamen.has(i.graph)) {   // opens at once with the knobs known so far; the graph list rebuilds it with as many rows as the graph defines
    z.ladeGraphNamen().then(() => { if (!weg && el.isConnected && graphNamen.has(i.graph)) { baue(); aktualisiere(ctx.st.projekt); } });
  }
  function aktualisiere(p) {
    const str = straenge(p).find((x) => x.id === s.id), ins = str?.inserts.find((x) => x.id === i.id);
    if (str && ins) werte(el, s, ins, p);
  }
  el.aktualisiere = aktualisiere;
  return { el, aktualisiere, zerstoere };
}

/** The place of a floating popover of size `groesse` ({width, height}) below `ref` (a rect, or null: the fixed fallback), moved back into the window `fenster`
 *  ({innerWidth, innerHeight}). Pure. */
export function popoverLage(ref, groesse, fenster) {
  let left = ref ? ref.left : 16, top = ref ? ref.bottom + 2 : 60;
  if (left + groesse.width > fenster.innerWidth) left = Math.max(0, fenster.innerWidth - groesse.width - 4);
  if (top + groesse.height > fenster.innerHeight) top = Math.max(0, fenster.innerHeight - groesse.height - 4);
  return { left: Math.max(0, left), top: Math.max(0, top) };   // an anchor scrolled out at the left or the top leaves the popover at the edge
}

/** Keeps a floating popover `el` in place while it is open: at the bottom left of its anchor (without one, of `ersatz`), clamped to the window at every
 *  scroll (anywhere but inside the popover) and resize, so it follows its chip and never sits half outside. A click outside closes it through `zu`; so does Escape,
 *  and that Escape belongs to the popover alone (default prevented and not passed on: no track selection is cleared, no drawer or pop-up closes with it).
 *  Returns the function that takes the listeners off again. */
export function haltSchwebend({ el, anker, ersatz, zu, fenster = globalThis.window }) {
  let ref = (anker ?? ersatz)?.getBoundingClientRect?.() ?? null;
  const lege = () => {
    if (anker?.isConnected !== false) ref = (anker ?? ersatz)?.getBoundingClientRect?.() ?? ref;   // a chip the dock rebuilt keeps the last place
    const l = popoverLage(ref, el.getBoundingClientRect(), fenster);
    el.style.left = `${l.left}px`; el.style.top = `${l.top}px`;
  };
  // measured once at the anchor first, then clamped by the size the popover really has
  el.style.left = `${ref ? ref.left : 16}px`; el.style.top = `${ref ? ref.bottom + 2 : 60}px`;
  lege();
  const aussen = (e) => {
    if (e.type === 'keydown') { if (e.key === 'Escape') { e.preventDefault?.(); e.stopPropagation?.(); zu(); } return; }
    if (el.contains(e.target) || anker?.contains?.(e.target)) return;   // the chip toggles itself
    zu();
  };
  const folge = (e) => { if (!el.contains?.(e?.target)) lege(); };
  fenster.addEventListener('pointerdown', aussen, true); fenster.addEventListener('keydown', aussen, true);
  fenster.addEventListener('scroll', folge, true); fenster.addEventListener('resize', folge);
  return () => {
    fenster.removeEventListener('pointerdown', aussen, true); fenster.removeEventListener('keydown', aussen, true);
    fenster.removeEventListener('scroll', folge, true); fenster.removeEventListener('resize', folge);
  };
}

/** Sets ctx.oeffneStufenPopover(strang, insert, anker) -> { schliesse } | null: the parameter popover of a stage, floating at the chip (anker). A second call for
 *  the stage that is open closes it; a call for another stage replaces it. */
export function bindeStufenPopover(ctx) {
  let offen = null;   // { insertId, strangId, pop, abbau }
  const zu = () => { const o = offen; offen = null; o?.abbau(); };
  ctx.oeffneStufenPopover = (strang, insert, anker) => {
    if (offen?.insertId === insert.id) { zu(); return null; }
    zu();
    const pop = baueStufenPopover(ctx, strang, insert);
    const el = pop.el;
    el.classList.add('p-ins-schwebend');
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'p-ins-zu'; x.textContent = '✕';
    x.title = 'Close'; x.setAttribute('aria-label', `Close the parameters of ${insert.art === 'host' ? (insert.plugin?.name ?? 'Plugin') : ARTEN[insert.art]?.name ?? insert.art} on ${strang.name}`);
    x.addEventListener('click', zu);
    el.prepend(x);
    document.body.append(el);
    const halt = haltSchwebend({ el, anker, ersatz: ctx.$?.('dock-wurzel'), zu, fenster: window });
    pop.aktualisiere(ctx.st.projekt);
    const abbau = () => { halt(); pop.zerstoere(); };
    offen = { insertId: insert.id, strangId: strang.id, pop, abbau };
    return { schliesse: () => { if (offen?.pop === pop) zu(); } };
  };
  ctx.beimProjekt.push((p, wechsel) => {
    if (!offen) return;
    if (!p || wechsel) { zu(); return; }
    const s = straenge(p).find((x) => x.id === offen.strangId);
    if (!s || !s.inserts.some((x) => x.id === offen.insertId)) { zu(); return; }   // the stage is gone
    offen.pop.aktualisiere(p);
  });
}
