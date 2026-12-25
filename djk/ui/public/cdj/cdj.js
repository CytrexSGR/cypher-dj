// CDJ page (plan task 24): USB sticks in the Device Library format, managed through the routes of the /cdj area and nothing else.
// The pure helpers at the top run anywhere; `baueSeite` gets everything from outside (document, containers, API, confirm dialog, clock), so it can run on a
// stand-in; the boot code at the end binds it to the real page. Heavy work (plan, export) never happens here: the page asks the area, which starts the units.
// A refusal is shown with the English text the area sends. UI texts English.

import { zaehlText } from '../format_text.js';

// ---- pure helpers -------------------------------------------------------------------------------------------------------------------------

const EINHEITEN = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
/** Byte counts in binary units, one decimal from KiB up; `-` for no value. */
export function bytesText(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return '-';
  const minus = n < 0 ? '-' : '';
  let x = Math.abs(n), i = 0;
  while (x >= 1024 && i < EINHEITEN.length - 1) { x /= 1024; i++; }
  return `${minus}${i === 0 ? String(Math.round(x)) : x.toFixed(1)} ${EINHEITEN[i]}`;
}

/** The texts of the hints that a plan or a report carries; they are the texts of djk/cdj/reasons.ts, pinned by the page test. */
export const HINWEIS_TEXT = Object.freeze({
  welle_fehlt: 'warning: the waveform could not be computed; the track is exported without waveform sections',
  zeitbasis_ungeprueft: 'informational: the time-base constant was not measured for this file type',
  cue_datei_veraltet: 'warning: the cue file no longer matches the audio file (size or content changed) and was ignored',
  cue_ohne_musikwurzel: 'informational: the track lies outside the cue tool music root, so it has no cue file',
  deck_cues_naeherung: 'warning: hot cues come from the deck store through the tempo map; check their positions at the player',
  tempo_fehlt: 'warning: the track has no tempo map (two entries needed), so its deck hot cues were not exported',
  cover_unlesbar: 'cover could not be decoded; the track is exported without art',
  kein_raster: 'the track has no beat grid (skipped or exported without, per option)',
});
/** Why a track counts as changed, by part (djk/cdj/diff.ts `warum`). */
export const WARUM_TEXT = Object.freeze({
  tags: 'tags changed', cues: 'cues changed', raster: 'beat grid changed', cover: 'cover changed', welle: 'waveform changed',
  datei: 'audio file changed', pfad: 'name or place changed', optionen: 'options changed',
});
export const ZUSTAND_TEXT = Object.freeze({ da: 'PRESENT', unbenannt: 'UNNAMED', fremd: 'FOREIGN', abwesend: 'ABSENT' });
const ENDE_TEXT = Object.freeze({
  fertig: 'Done',
  abgebrochen: 'Stopped: the run was aborted, finished tracks are kept',
  unterbrochen_musik: 'Stopped: the run was stopped because music started; repeat later, finished tracks are kept',
  stick_weg: 'Stopped: the stick disappeared during the run; finished tracks are kept, the previous database is intact, repeat the run',
});
export const ZEILEN_MAX = 300;      // rows shown per list; the rest is a count
export const NAMEN_MAX = 50;        // names in a confirm dialog

/** The verdict of the fit check from the plan's byte numbers: `passt` is true, false, or null when there is no plan. */
export function passtText(bytes) {
  if (!bytes) return { passt: null, text: 'Plan to see whether the assignment fits' };
  if (bytes.frei_danach >= 0) return { passt: true, text: `Fits: needs ${bytesText(bytes.neu)}, ${bytesText(bytes.frei_danach)} stay free` };
  return { passt: false, text: `The plan does not fit: needs ${bytesText(bytes.neu)}, short by ${bytesText(-bytes.frei_danach)}` };
}

/** Who wrote the stick, from its state (a foreign stick holds a database and no marker of ours). */
export function schreiberText(stick) {
  if (stick.zustand === 'fremd') return 'rekordbox or another tool';
  if (stick.zustand === 'unbenannt') return 'nothing of this tool yet';
  return 'this tool';
}

const zweistellig = (n) => String(n).padStart(2, '0');
/** `2026-12-08 14:03` in the local time of the page; `never` without a value. */
export function zeitText(iso) {
  const d = typeof iso === 'string' ? new Date(iso) : null;
  if (d === null || Number.isNaN(d.getTime())) return 'never';
  return `${d.getFullYear()}-${zweistellig(d.getMonth() + 1)}-${zweistellig(d.getDate())} ${zweistellig(d.getHours())}:${zweistellig(d.getMinutes())}`;
}

const kurz = (t, n) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
/** `Title - Artist` of a row of a plan or of a stick. */
export const trackName = (z) => (z.kuenstler ? `${z.titel} - ${z.kuenstler}` : z.titel);

/** The text of a refusal as the area sends it: the English text, the detail in brackets. */
export function fehlerText(r) {
  const j = r?.j;
  if (j && typeof j.text === 'string') return typeof j.detail === 'string' && j.detail ? `${j.text} (${j.detail})` : j.text;
  if (j && typeof j.fehler === 'string') return j.fehler;
  return 'The page server did not answer';
}

/** The question of a confirm dialog that removes tracks: the count and the names (at most NAMEN_MAX, then a count of the rest). */
export function entfernenFrage(kopf, zeilen) {
  const namen = zeilen.slice(0, NAMEN_MAX).map((z) => `- ${kurz(trackName(z), 90)}`);
  if (zeilen.length > NAMEN_MAX) namen.push(`... and ${zeilen.length - NAMEN_MAX} more`);
  return `${kopf.replace('{n}', `${zeilen.length} ${zeilen.length === 1 ? 'track' : 'tracks'}`)}\n${namen.join('\n')}`;
}

// ---- the page ------------------------------------------------------------------------------------------------------------------------------

const SPINNER_NACH_MS = 300;
const STICK_TAKT_MS = 2500;
const LAUF_TAKT_MS = 600;

/**
 * doc: the document; wurzel: { sticks, detail, meldung } containers; api: { get(path), post(path, body) } answering { code, j };
 * bestaetige(text, { ok }) -> Promise<boolean>; zeit: { setTimeout, clearTimeout } (tests); jetzt(): Date.
 */
export function baueSeite({ doc, wurzel, api, bestaetige, zeit = globalThis, jetzt = () => new Date() }) {
  const h = (tag, o = {}, ...kinder) => {
    const e = doc.createElement(tag);
    if (o.klasse) e.className = o.klasse;
    if (o.text !== undefined) e.textContent = o.text;
    if (o.rolle) e.dataset.rolle = o.rolle;
    for (const [k, v] of Object.entries(o.data ?? {})) e.dataset[k] = v;
    for (const [k, v] of Object.entries(o.eig ?? {})) e[k] = v;
    for (const [k, v] of Object.entries(o.attr ?? {})) e.setAttribute(k, v);
    for (const [n, f] of Object.entries(o.auf ?? {})) e.addEventListener(n, f);
    e.append(...kinder.filter(Boolean));
    return e;
  };
  const knopf = (text, rolle, auf, eig = {}, klasse) => h('button', { text, rolle, klasse, eig: { type: 'button', ...eig }, auf: { click: auf } });

  let sticks = [];
  let sticksJson = '';
  let gewaehlt = null;        // id of the selected stick
  let detail = null;          // { stick, inhalt } of GET /cdj/stick/<id>
  let detailJson = '';
  let zu = null;              // { zuordnung, angebot, tracks } of GET .../zuordnung (named sticks only)
  let plan = null;            // the plan shown
  let planVeraltet = false;   // the assignment changed after the plan
  let lauf = null;            // the run shown: { key, laeuft, zeilen, bericht }
  let namenEntwurf = '';
  let planLaeuft = false;
  let spinner = false;
  let kette = Promise.resolve();   // the writes of the assignment, one after the other (each needs the revision of the one before)
  let laufZeit = null;
  let ladung = 0;                  // counts the selections: an answer of an earlier one is dropped

  const meldung = (text, art = 'info') => { wurzel.meldung.textContent = text; wurzel.meldung.className = `meldung ${art}`; };
  const fehlerMeldung = (r) => meldung(fehlerText(r), 'fehler');
  const stickAktuell = () => detail?.stick ?? sticks.find((s) => s.id === gewaehlt) ?? null;

  // ---- the stick list ------------------------------------------------------------------------------------------------------------------

  function zeigeSticks() {
    const kopf = h('h2', { text: 'Sticks' });
    if (sticks.length === 0) {
      wurzel.sticks.replaceChildren(kopf, h('p', { klasse: 'leer', rolle: 'keine-sticks', text: 'No stick is plugged in and none is known yet.' }));
      return;
    }
    const zeilen = sticks.map((s) => h('div', { klasse: `stick${s.id === gewaehlt ? ' an' : ''}${s.da ? '' : ' weg'}`, rolle: 'stick', data: { stick: s.id } },
      h('div', { klasse: 'oben' },
        knopf(s.name ?? (s.fremd ? 'Foreign stick' : 'Unnamed stick'), 'waehle', () => waehle(s.id),
          { title: s.mount ? 'Open this stick' : 'Open this stick (not plugged in)' }, 'name'),
        h('span', { klasse: `zustand zustand-${s.zustand}`, rolle: 'zustand', text: ZUSTAND_TEXT[s.zustand] ?? s.zustand })),
      h('dl', { klasse: 'werte' },
        h('dt', { text: 'Capacity' }), h('dd', { rolle: 'kapazitaet', text: bytesText(s.kapazitaet) }),
        h('dt', { text: 'Free' }), h('dd', { rolle: 'frei', text: bytesText(s.frei) }),
        h('dt', { text: 'Last export' }), h('dd', { rolle: 'zuletzt', text: zeitText(s.zuletzt) }),
        h('dt', { text: 'Written by' }), h('dd', { rolle: 'schreiber', text: schreiberText(s) })),
      s.grund ? h('p', { klasse: 'warnung', text: s.text ?? s.grund }) : null));
    wurzel.sticks.replaceChildren(kopf, ...zeilen);
  }

  async function ladeSticks() {
    const r = await api.get('/cdj/sticks');
    if (r.code !== 200) { fehlerMeldung(r); return false; }
    const neu = JSON.stringify(r.j.sticks);
    if (neu === sticksJson) return false;
    sticksJson = neu;
    sticks = r.j.sticks;
    zeigeSticks();
    return true;
  }

  // ---- selecting a stick ---------------------------------------------------------------------------------------------------------------

  async function waehle(id) {
    gewaehlt = id; detail = null; detailJson = ''; zu = null; plan = null; planVeraltet = false; lauf = null; namenEntwurf = '';
    stoppeLauf();
    const mein = ++ladung;
    meldung('');
    zeigeSticks();
    zeigeDetail();
    await Promise.all([ladeDetail(mein), ladeZuordnung(mein), ladePlan(mein)]);
    if (mein !== ladung) return;
    const s = stickAktuell();
    if (s?.lauf) await ladeLetztenLauf(s.lauf, mein);
    if (mein === ladung) zeigeDetail();
  }

  async function ladeDetail(mein = ladung) {
    const r = await api.get(`/cdj/stick/${encodeURIComponent(gewaehlt)}`);
    if (mein !== ladung) return false;
    if (r.code !== 200) { detail = null; detailJson = ''; fehlerMeldung(r); return false; }
    const neu = JSON.stringify(r.j);
    if (neu === detailJson) return false;
    detailJson = neu;
    detail = r.j;
    return true;
  }

  async function ladeZuordnung(mein = ladung) {
    const s = sticks.find((x) => x.id === gewaehlt);
    if (!s || (s.zustand !== 'da' && s.zustand !== 'abwesend')) { zu = null; return; }
    const r = await api.get(`/cdj/stick/${encodeURIComponent(gewaehlt)}/zuordnung`);
    if (mein !== ladung) return;
    if (r.code === 200) zu = r.j; else { zu = null; fehlerMeldung(r); }
  }

  async function ladePlan(mein = ladung) {
    const s = sticks.find((x) => x.id === gewaehlt);
    if (!s || (s.zustand !== 'da' && s.zustand !== 'abwesend')) { plan = null; return; }
    const r = await api.get(`/cdj/stick/${encodeURIComponent(gewaehlt)}/plan`);
    if (mein !== ladung) return;
    // 404 plan_fehlt: no plan yet. A plan the last run already carried out (its id is the stick's last plan hash) is history, not a plan to show.
    plan = r.code === 200 && r.j.plan.id !== s.plan_hash ? r.j.plan : null;
  }

  async function ladeLetztenLauf(key, mein = ladung) {
    const r = await api.get(`/cdj/bericht/${key}`);
    if (mein !== ladung || r.code !== 200) return;
    if (r.j.laeuft) { lauf = { key, laeuft: true, zeilen: [], bericht: null, fremderStart: true }; planeLaufAbfrage(); return; }
    lauf = { key, laeuft: false, zeilen: [], bericht: r.j };
  }

  // ---- naming --------------------------------------------------------------------------------------------------------------------------

  async function benenne() {
    const s = stickAktuell();
    if (!s) return;
    const r = await api.post(`/cdj/stick/${encodeURIComponent(s.id)}/benennen`, { name: namenEntwurf, ...(s.zustand === 'da' ? { rev: s.rev } : {}) });
    if (r.code !== 200) { fehlerMeldung(r); return; }
    meldung(`Named: ${r.j.stick.name}`, 'gut');
    namenEntwurf = '';
    sticksJson = '';
    await ladeSticks();
    await waehle(r.j.stick.id);
  }

  // ---- the assignment ------------------------------------------------------------------------------------------------------------------

  function speichere(aenderung) {
    kette = kette.then(async () => {
      const id = gewaehlt;
      if (zu === null || id === null) return;
      const z = zu.zuordnung;
      const koerper = { saetze: z.saetze, listen: z.listen, shas: z.shas, optionen: z.optionen, ...aenderung, rev: z.rev };
      const r = await api.post(`/cdj/stick/${encodeURIComponent(id)}/zuordnung`, koerper);
      if (id !== gewaehlt) return;
      if (r.code === 200) {
        zu = { ...zu, zuordnung: r.j.zuordnung };
        if (plan !== null) planVeraltet = true;
        if (aenderung.shas) await ladeZuordnung();
      } else {
        fehlerMeldung(r);
        await ladeZuordnung();
      }
      zeigeDetail();
    }).catch(() => { meldung('The page server did not answer', 'fehler'); });
    return kette;
  }

  const schalte = (liste, slug, an) => (an ? [...new Set([...liste, slug])] : liste.filter((x) => x !== slug));
  const SHA = /^[0-9a-f]{64}$/;

  function zuordnungBox(s) {
    if (zu === null) return null;
    const z = zu.zuordnung;
    const angebot = zu.angebot?.sammlungen ?? [];
    const sets = angebot.filter((x) => x.art === 'set');
    const listen = angebot.filter((x) => x.art === 'playlist');
    const bekannt = new Set(angebot.map((x) => x.slug));
    const fehlend = (liste, art) => liste.filter((slug) => !bekannt.has(slug)).map((slug) => ({ slug, name: slug, art, fehlt: true }));
    const wahl = (e, feld) => h('label', { klasse: `wahl${e.fehlt ? ' fehlt' : ''}`, data: { slug: e.slug } },
      h('input', { rolle: 'wahl', data: { slug: e.slug, art: feld }, eig: { type: 'checkbox', checked: z[feld].includes(e.slug) },
        auf: { change: (ev) => speichere({ [feld]: schalte(z[feld], e.slug, ev.target.checked) }) } }),
      h('span', { text: e.fehlt ? `${e.name} (no longer in the library)` : e.name }));
    const gruppe = (titel, eintraege, feld) => h('div', { klasse: 'wahlgruppe', data: { gruppe: feld } },
      h('h3', { text: titel }),
      eintraege.length ? h('div', { klasse: 'wahlen' }, ...eintraege.map((e) => wahl(e, feld))) : h('p', { klasse: 'leer',
        text: `No ${titel.toLowerCase()} in the library.` }));
    const tracks = zu.tracks ?? [];
    const sha = h('input', { rolle: 'sha-feld', eig: { type: 'text', placeholder: 'track id (64 hex characters)', autocomplete: 'off', spellcheck: false } });
    const fuegeSha = () => {
      const v = String(sha.value).trim().toLowerCase();
      if (!SHA.test(v)) { meldung('A track id is 64 hexadecimal characters', 'fehler'); return; }
      sha.value = '';
      speichere({ shas: schalte(z.shas, v, true) });
    };
    const ob = z.optionen;
    const schalter = (rolle, text, feld, titel) => h('label', { klasse: 'schalter', attr: { title: titel } },
      h('input', { rolle, eig: { type: 'checkbox', checked: ob[feld] === true }, auf: { change: (ev) => speichere({ optionen: { ...ob,
        [feld]: ev.target.checked } }) } }),
      h('span', { text }));
    const raster = h('select', { rolle: 'opt-raster', auf: { change: (ev) => speichere({ optionen: { ...ob, rasterLos: ev.target.value } }) } },
      h('option', { text: 'Skip tracks without a beat grid', eig: { value: 'auslassen', selected: ob.rasterLos === 'auslassen' } }),
      h('option', { text: 'Export them without a grid', eig: { value: 'ohne_raster', selected: ob.rasterLos === 'ohne_raster' } }));
    const n = (x, w) => `${x.length} ${x.length === 1 ? w : `${w}s`}`;
    return h('section', { klasse: 'bereich', rolle: 'zuordnung', attr: { 'aria-label': 'Assignment' } },
      h('h2', { text: 'Assignment' }),
      h('p', { klasse: 'auswahl', rolle: 'auswahl', text: `Selected: ${n(z.saetze, 'set')}, ${n(z.listen, 'playlist')}, ${n(z.shas, 'single track')}` }),
      h('div', { klasse: 'wahlspalten' }, gruppe('Sets', [...sets, ...fehlend(z.saetze, 'set')], 'saetze'), gruppe('Playlists', [...listen,
        ...fehlend(z.listen, 'playlist')], 'listen')),
      h('h3', { text: 'Single tracks' }),
      tracks.length ? h('ul', { klasse: 'einzeln' }, ...tracks.map((t) => h('li', { rolle: 'einzeltrack', data: { sha: t.sha } },
        h('span', { text: t.titel ? trackName(t) : `${t.sha.slice(0, 12)} (not in the catalog)` }),
        knopf('REMOVE', 'einzeltrack-weg', () => speichere({ shas: z.shas.filter((x) => x !== t.sha) }),
          { title: 'Take this track out of the assignment' })))) : h('p', { klasse: 'leer', text: 'No single track chosen.' }),
      h('div', { klasse: 'zeile' }, sha, knopf('ADD TRACK', 'sha-knopf', fuegeSha)),
      h('h3', { text: 'Options' }),
      h('div', { klasse: 'optionen' },
        schalter('opt-memory', 'Derive memory cues', 'memoryAbleiten', 'Memory cues are derived from the track sections; switch off to export hot cues only'),
        schalter('opt-spiegeln', 'Mirror: remove from the stick what is not assigned', 'spiegeln',
          'The stick follows the assignment; tracks that leave need a confirm click at export'),
        raster));
  }

  // ---- the plan ------------------------------------------------------------------------------------------------------------------------

  async function planen() {
    const s = stickAktuell();
    if (!s || planLaeuft) return;
    planLaeuft = true; spinner = false; meldung('');
    const t = zeit.setTimeout(() => { if (planLaeuft) { spinner = true; zeigeDetail(); } }, SPINNER_NACH_MS);
    zeigeDetail();
    let r;
    try { r = await api.post('/cdj/plan', { stick: s.id }); } finally { zeit.clearTimeout(t); planLaeuft = false; spinner = false; }
    if (gewaehlt !== s.id) { zeigeDetail(); return; }   // another stick is selected by now: this plan or error is not about it
    if (r.code === 200) { plan = r.j.plan; planVeraltet = false; lauf = null; } else fehlerMeldung(r);
    zeigeDetail();
  }

  function zeileMitGroesse(z, extra) {
    return h('li', { rolle: 'plan-zeile', data: { sha: z.sha ?? '' } },
      h('span', { klasse: 'titel', text: trackName(z) }), extra ?? null, z.groesse !== undefined ? h('span', { klasse: 'klein',
        text: bytesText(z.groesse) }) : null);
  }

  function planGruppe(art, titel, zeilen, rest) {
    const kopf = h('div', { klasse: 'gruppenkopf' }, h('h3', { text: titel }), h('span', { klasse: 'anzahl', rolle: 'anzahl', text: String(zeilen.length) }));
    const sichtbar = zeilen.slice(0, ZEILEN_MAX);
    return h('section', { klasse: `gruppe gruppe-${art}`, data: { gruppe: art } }, kopf,
      sichtbar.length ? h('ul', { klasse: 'zeilen' }, ...sichtbar.map(rest)) : null,
      zeilen.length > ZEILEN_MAX ? h('p', { klasse: 'klein', text: `... and ${zeilen.length - ZEILEN_MAX} more` }) : null);
  }

  function planBox(s) {
    const kannPlanen = s.zustand === 'da';
    const passt = passtText(plan?.bytes ?? null);
    const kopf = h('div', { klasse: 'zeile' },
      knopf('PLAN', 'plan-knopf', planen, { disabled: !kannPlanen || planLaeuft,
        title: 'Compare the assignment with the stick: new, changed, removed, unchanged' }, 'haupt'),
      knopf('EXPORT', 'export-knopf', exportieren, {
        disabled: !kannPlanen || !s.schreibbar || plan === null || planVeraltet || planLaeuft || (lauf?.laeuft ?? false),
        title: 'Write the plan to the stick',
      }, 'haupt'),
      spinner ? h('span', { klasse: 'dreher', rolle: 'spinner', attr: { role: 'progressbar', 'aria-label': 'Planning' }, text: 'Planning...' }) : null);
    const teile = [h('h2', { text: 'Plan and export' }), kopf];
    if (!kannPlanen) teile.push(h('p', { klasse: 'leer', text: 'The stick has to be plugged in and named to plan.' }));
    if (plan !== null) {
      if (planVeraltet) teile.push(h('p', { klasse: 'warnung', rolle: 'plan-veraltet',
        text: 'The assignment changed after this plan: plan again before the export.' }));
      teile.push(
        h('p', { klasse: `passt ${passt.passt === false ? 'nicht' : 'ja'}`, rolle: 'passt', text: passt.text }),
        h('div', { klasse: 'gruppen', rolle: 'plan-ansicht' },
          planGruppe('neu', 'NEW', plan.neu, (z) => zeileMitGroesse(z)),
          planGruppe('geaendert', 'CHANGED', plan.geaendert, (z) => zeileMitGroesse(z, h('span', { klasse: 'warum',
            text: z.warum.map((w) => WARUM_TEXT[w] ?? w).join(', ') }))),
          planGruppe('entfernt', 'REMOVED', plan.entfernt, (z) => zeileMitGroesse(z)),
          h('section', { klasse: 'gruppe gruppe-gleich', data: { gruppe: 'gleich' } },
            h('div', { klasse: 'gruppenkopf' }, h('h3', { text: 'UNCHANGED' }), h('span', { klasse: 'anzahl', rolle: 'anzahl', text: String(plan.gleich) })))));
      if (plan.abgelehnt.length) {
        teile.push(h('div', { klasse: 'abgelehnt', rolle: 'abgelehnt' }, h('h3', { text: 'Refused' }),
          h('ul', { klasse: 'zeilen' }, ...plan.abgelehnt.slice(0, ZEILEN_MAX).map((a) => h('li', { rolle: 'abgelehnt-zeile' },
            h('span', { klasse: 'titel', text: a.posten ?? `${a.sha.slice(0, 12)}` }), h('span', { klasse: 'warum', text: a.text ?? a.grund }))))));
      }
      const hinweise = Object.entries(plan.hinweise ?? {});
      if (hinweise.length) {
        teile.push(h('div', { klasse: 'hinweise', rolle: 'hinweise' }, h('h3', { text: 'Hints' }),
          h('ul', { klasse: 'zeilen' }, ...hinweise.map(([code, anzahl]) => h('li', { data: { code } },
            h('span', { klasse: 'titel', text: `${code} (${anzahl})` }), h('span', { klasse: 'warum', text: HINWEIS_TEXT[code] ?? code }))))));
      }
    } else if (kannPlanen) {
      teile.push(h('p', { klasse: 'passt', rolle: 'passt', text: passt.text }));
    }
    return h('section', { klasse: 'bereich', rolle: 'plan', attr: { 'aria-label': 'Plan' } }, ...teile);
  }

  // ---- the run -------------------------------------------------------------------------------------------------------------------------

  async function exportieren() {
    const s = stickAktuell();
    if (!s || plan === null) return;
    let bestaetigt = false;
    if (plan.entfernt.length > 0) {
      const ja = await bestaetige(entfernenFrage(`This removes {n} from the stick "${s.name ?? ''}" (files and database entries):`, plan.entfernt),
        { ok: 'REMOVE' });
      if (!ja) return;
      bestaetigt = true;
    }
    meldung('');
    const r = await api.post(`/cdj/stick/${encodeURIComponent(s.id)}/export`, { plan: plan.id, ...(bestaetigt ? { bestaetigt: true } : {}) });
    if (r.code !== 202) { fehlerMeldung(r); return; }
    const zeilen = [...plan.neu.map((z) => ({ ...z, art: 'neu' })), ...plan.geaendert.map((z) => ({ ...z, art: 'geaendert' })),
      ...plan.entfernt.map((z) => ({ ...z, art: 'entfernt' }))];
    starteLauf(r.j.lauf, zeilen);
  }

  async function leeren() {
    const s = stickAktuell();
    if (!s || !detail?.inhalt) return;
    const tracks = detail.inhalt.tracks;
    const ja = await bestaetige(entfernenFrage(`This wipes the stick "${s.name ?? ''}": it removes all {n} this tool wrote (files and database entries):`,
      tracks), { ok: 'WIPE' });
    if (!ja) return;
    meldung('');
    const r = await api.post(`/cdj/stick/${encodeURIComponent(s.id)}/leeren`, { bestaetigt: true });
    if (r.code !== 202) { fehlerMeldung(r); return; }
    starteLauf(r.j.lauf, tracks.map((t) => ({ ...t, art: 'entfernt', sha: String(t.id) })));
  }

  function stoppeLauf() { if (laufZeit !== null) { zeit.clearTimeout(laufZeit); laufZeit = null; } }

  function starteLauf(key, zeilen) {
    stoppeLauf();
    lauf = { key, laeuft: true, zeilen, bericht: null, seit: jetzt().getTime() };
    plan = null; planVeraltet = false;
    zeigeDetail();
    planeLaufAbfrage();
  }

  function planeLaufAbfrage() {
    stoppeLauf();
    const mein = ladung, key = lauf?.key;
    laufZeit = zeit.setTimeout(async () => {
      laufZeit = null;
      if (mein !== ladung || lauf?.key !== key) return;
      const r = await api.get(`/cdj/bericht/${key}`);
      if (mein !== ladung || lauf?.key !== key) return;
      if (r.code !== 200) { lauf.laeuft = false; fehlerMeldung(r); zeigeDetail(); return; }
      if (r.j.laeuft) { planeLaufAbfrage(); return; }
      lauf.laeuft = false; lauf.bericht = r.j;
      await Promise.all([ladeSticks(), ladeDetail(mein)]);
      await ladeZuordnung(mein);
      zeigeDetail();
    }, LAUF_TAKT_MS);
  }

  /** The state of one row of the run once its report is in: written, removed, refused (with the text), with hints. */
  function laufStand(z, b) {
    if (b === null) return { text: 'in the run', klasse: 'laeuft' };
    if (b.ende === 'fehler') return { text: 'not run', klasse: 'fehler' };
    const abgelehnt = b.abgelehnt.find((a) => a.sha === z.sha);
    if (abgelehnt) return { text: `refused: ${abgelehnt.text ?? abgelehnt.grund}`, klasse: 'fehler' };
    const stehtNoch = b.ende !== 'fertig';
    if (stehtNoch) return { text: 'not finished', klasse: 'warnung' };
    return { text: z.art === 'entfernt' ? 'removed' : 'written', klasse: 'gut' };
  }

  function laufBox() {
    if (lauf === null) return null;
    const b = lauf.bericht;
    const kopf = h('h2', { text: lauf.laeuft ? 'Run in progress' : 'Report' });
    const teile = [kopf];
    if (lauf.laeuft) {
      teile.push(h('p', { klasse: 'dreher', rolle: 'lauf-status',
        text: lauf.zeilen.length ? `Running: ${zaehlText(lauf.zeilen.length, 'track')} in this run` : 'A run is active on this stick' }));
    }
    if (lauf.zeilen.length) {
      const sichtbar = lauf.zeilen.slice(0, ZEILEN_MAX);
      teile.push(h('ul', { klasse: 'zeilen', rolle: 'lauf-liste' }, ...sichtbar.map((z) => {
        const st = laufStand(z, b);
        const hinweise = (b?.hinweise ?? []).filter((x) => x.sha === z.sha);
        return h('li', { rolle: 'lauf-zeile', data: { sha: z.sha ?? '', art: z.art } },
          h('span', { klasse: 'titel', text: trackName(z) }),
          h('span', { klasse: `stand ${st.klasse}`, rolle: 'lauf-stand', text: st.text }),
          ...hinweise.map((x) => h('span', { klasse: 'warum', data: { code: x.code }, text: x.text ?? HINWEIS_TEXT[x.code] ?? x.code })));
      })));
      if (lauf.zeilen.length > ZEILEN_MAX) teile.push(h('p', { klasse: 'klein', text: `... and ${lauf.zeilen.length - ZEILEN_MAX} more` }));
    }
    if (b !== null) teile.push(berichtAnsicht(b));
    return h('section', { klasse: 'bereich', rolle: 'lauf-abschnitt', attr: { 'aria-label': 'Run' } }, ...teile);
  }

  function berichtAnsicht(b) {
    const z = b.zaehler ?? {};
    const wert = (name, rolle, v) => [h('dt', { text: name }), h('dd', { rolle, text: String(v ?? 0) })];
    const ende = b.ende === 'fehler' ? `Failed: ${b.fehler?.text ?? b.fehler?.grund ?? ''}` : ENDE_TEXT[b.ende] ?? b.ende;
    return h('div', { klasse: 'bericht', rolle: 'bericht' },
      h('p', { klasse: `ende ${b.ende === 'fertig' ? 'gut' : 'fehler'}`, rolle: 'bericht-ende', text: ende }),
      h('dl', { klasse: 'werte' },
        ...wert('Written', 'bericht-geschrieben', z.geschrieben), ...wert('New', 'bericht-neu', z.neu), ...wert('Changed', 'bericht-geaendert', z.geaendert),
        ...wert('Unchanged', 'bericht-gleich', z.gleich), ...wert('Removed', 'bericht-entfernt', z.entfernt), ...wert('Skipped', 'bericht-uebersprungen',
          z.uebersprungen),
        ...wert('Tracks on the stick', 'bericht-tracks', z.tracks),
        h('dt', { text: 'Time' }), h('dd', { rolle: 'bericht-dauer', text: `${((b.dauer_ms ?? 0) / 1000).toFixed(1)} s` })),
      (b.abgelehnt ?? []).length ? h('div', { rolle: 'bericht-abgelehnt' }, h('h3', { text: 'Refused' }),
        h('ul', { klasse: 'zeilen' }, ...b.abgelehnt.slice(0, ZEILEN_MAX).map((a) => h('li', {},
          h('span', { klasse: 'titel', text: a.posten ?? a.sha.slice(0, 12) }), h('span', { klasse: 'warum', text: a.text ?? a.grund }))))) : null,
      (b.ungeprueft_zeitbasis ?? []).length ? h('p', { klasse: 'warum', rolle: 'bericht-zeitbasis',
        text: `${zaehlText(b.ungeprueft_zeitbasis.length, 'file')} with an unverified time base: `
          + HINWEIS_TEXT.zeitbasis_ungeprueft.replace('informational: ', '') }) : null,
      (b.listen ?? []).length ? h('p', { klasse: 'klein', rolle: 'bericht-listen',
        text: `Playlists written: ${b.listen.map((l) => `${l.name} (${l.tracks})`).join(', ')}` }) : null);
  }

  // ---- what the stick holds -------------------------------------------------------------------------------------------------------------

  const jaNein = (x) => (x ? 'ja' : 'nein');
  function listenKnoten(baum, eltern, tiefe, titel) {
    return baum.filter((k) => k.eltern === eltern).sort((a, b) => a.sort - b.sort).flatMap((k) => [
      h('li', { klasse: `liste${k.ordner ? ' ordner' : ''}`, rolle: 'liste', data: { ordner: String(k.ordner), tiefe: String(tiefe) } },
        h('span', { klasse: 'titel', text: `${k.ordner ? 'Folder' : 'Playlist'}: ${k.name}` }),
        k.ordner ? null : h('span', { klasse: 'klein', text: `${k.tracks.length} ${k.tracks.length === 1 ? 'track' : 'tracks'}` }),
        k.ordner ? null : h('details', {}, h('summary', { text: 'Tracks' }), h('ol', {}, ...k.tracks.map((id) => h('li',
          { text: titel.get(id) ?? `#${id}` }))))),
      ...(k.ordner ? listenKnoten(baum, k.id, tiefe + 1, titel) : []),
    ]);
  }

  function inhaltBox(s) {
    if (!detail || detail.inhalt === null) return h('section', { klasse: 'bereich', rolle: 'inhalt' }, h('h2', { text: 'On the stick' }), h('p',
      { klasse: 'leer', text: 'The stick is not plugged in.' }));
    const inh = detail.inhalt;
    const titel = new Map(inh.tracks.map((t) => [t.id, trackName(t)]));
    const kopf = [h('h2', { text: 'On the stick' })];
    if (inh.fremd || s.fremd) {
      kopf.push(h('p', { klasse: 'warnung', rolle: 'fremd-hinweis',
        text: 'Written by rekordbox or another tool: shown read only. This page never changes it.' }));
    }
    const zeilen = inh.tracks.slice(0, ZEILEN_MAX).map((t) => h('tr', { rolle: 'track', data: {
      cues: String(t.cues), raster: jaNein(t.raster), welle: jaNein(t.welle), gesund: jaNein(t.gesund.audio && t.gesund.anlz) } },
    h('td', { klasse: 'titel', text: t.titel }), h('td', { text: t.kuenstler ?? '' }), h('td', { klasse: 'zahl',
      text: t.bpm === null ? '' : t.bpm.toFixed(1) }),
    h('td', { text: t.tonart ?? '' }), h('td', { klasse: 'zahl', rolle: 'cues', text: String(t.cues) }),
    h('td', { klasse: t.raster ? 'gut' : 'schlecht', rolle: 'raster', text: t.raster ? 'grid' : 'no grid' }),
    h('td', { klasse: t.welle ? 'gut' : 'schlecht', rolle: 'welle', text: t.welle ? 'wave' : 'no wave' }),
    h('td', { klasse: t.gesund.audio && t.gesund.anlz ? 'gut' : 'schlecht', rolle: 'gesund',
      text: t.gesund.audio && t.gesund.anlz ? 'ok' : `${t.gesund.audio ? '' : 'audio missing '}${t.gesund.anlz ? '' : 'analysis damaged'}`.trim() })));
    const tabelle = inh.tracks.length
      ? h('div', { klasse: 'tabelle' }, h('table', { rolle: 'tracks' },
        h('thead', {}, h('tr', {}, ...['Title', 'Artist', 'BPM', 'Key', 'Cues', 'Grid', 'Waveform', 'Health'].map((n) => h('th', { text: n })))),
        h('tbody', {}, ...zeilen)))
      : h('p', { klasse: 'leer', rolle: 'inhalt-leer', text: 'The stick holds no tracks.' });
    const waisen = inh.waisen.anlz.length + inh.waisen.audio.length;
    return h('section', { klasse: 'bereich', rolle: 'inhalt', attr: { 'aria-label': 'Content' } }, ...kopf,
      inh.listen.length ? h('div', {}, h('h3', { text: 'Playlists' }), h('ul', { klasse: 'listen' }, ...listenKnoten(inh.listen, 0, 0, titel))) : null,
      h('h3', { text: `Tracks (${inh.tracks.length})` }), tabelle,
      inh.tracks.length > ZEILEN_MAX ? h('p', { klasse: 'klein', text: `... and ${inh.tracks.length - ZEILEN_MAX} more` }) : null,
      waisen ? h('p', { klasse: 'warnung', rolle: 'waisen', text: `${zaehlText(waisen, 'file')} on the stick ${waisen === 1 ? 'belongs' : 'belong'} to no track of the database` }) : null);
  }

  // ---- the detail ----------------------------------------------------------------------------------------------------------------------

  function kopfBox(s) {
    const darfBenennen = (s.zustand === 'unbenannt' || s.zustand === 'da') && s.schreibbar;
    const feld = h('input', { rolle: 'name-feld', eig: { type: 'text', maxLength: 64, value: namenEntwurf,
      placeholder: s.zustand === 'unbenannt' ? 'Name this stick' : 'New name', autocomplete: 'off' },
      attr: { 'aria-label': 'Stick name' }, auf: { input: (e) => { namenEntwurf = e.target.value; }, keydown: (e) => { if (e.key === 'Enter') benenne(); } } });
    return h('section', { klasse: 'bereich', rolle: 'stick-kopf', attr: { 'aria-label': 'Stick' } },
      h('div', { klasse: 'oben' }, h('h2', { text: s.name ?? (s.fremd ? 'Foreign stick' : 'Unnamed stick') }),
        h('span', { klasse: `zustand zustand-${s.zustand}`, text: ZUSTAND_TEXT[s.zustand] ?? s.zustand })),
      h('dl', { klasse: 'werte' },
        h('dt', { text: 'File system' }), h('dd', { text: s.dateisystem ?? '-' }),
        h('dt', { text: 'Capacity' }), h('dd', { text: bytesText(s.kapazitaet) }),
        h('dt', { text: 'Free' }), h('dd', { text: bytesText(s.frei) }),
        h('dt', { text: 'Last export' }), h('dd', { rolle: 'letzter-export', text: zeitText(s.zuletzt) }),
        h('dt', { text: 'Written by' }), h('dd', { text: schreiberText(s) })),
      s.grund ? h('p', { klasse: 'warnung', text: s.text ?? s.grund }) : null,
      darfBenennen ? h('div', { klasse: 'zeile' }, feld, knopf(s.zustand === 'unbenannt' ? 'NAME' : 'RENAME', 'name-knopf', benenne,
        { title: 'Writes the name to the stick and remembers it' })) : null,
      s.zustand === 'unbenannt' && s.schreibbar ? h('p', { klasse: 'leer', text: 'Name the stick before assigning anything to it.' }) : null);
  }

  function gefahrBox(s) {
    if (s.zustand !== 'da' || !s.schreibbar || !detail?.inhalt || detail.inhalt.tracks.length === 0) return null;
    return h('section', { klasse: 'bereich gefahr', rolle: 'gefahr', attr: { 'aria-label': 'Wipe' } }, h('h2', { text: 'Wipe' }),
      h('p', { klasse: 'leer', text: 'Removes everything this tool wrote on the stick. Nothing else on the stick is touched.' }),
      knopf('WIPE', 'leeren-knopf', leeren, { title: 'Remove the library this tool wrote from the stick (asks first)' }, 'gefahr'));
  }

  function zeigeDetail() {
    const s = stickAktuell();
    if (s === null) {
      wurzel.detail.replaceChildren(h('section', { klasse: 'bereich', rolle: 'nichts' }, h('p', { klasse: 'leer',
        text: gewaehlt === null ? 'Choose a stick on the left.' : 'This stick is gone.' })));
      return;
    }
    const fokus = doc.activeElement?.dataset?.rolle ?? null;
    const start = doc.activeElement?.selectionStart ?? null;
    const schreibt = s.zustand !== 'fremd';
    const teile = [kopfBox(s)];
    if (schreibt) teile.push(zuordnungBox(s), planBox(s), laufBox());
    teile.push(inhaltBox(s));
    if (schreibt) teile.push(gefahrBox(s));
    wurzel.detail.replaceChildren(...teile.filter(Boolean));
    if (fokus === 'name-feld' || fokus === 'sha-feld') {
      const e = wurzel.detail.querySelector?.(`[data-rolle="${fokus}"]`);
      if (e) { e.focus?.(); if (start !== null) try { e.setSelectionRange(start, start); } catch { /* not a text field */ } }
    }
  }

  // ---- the poll ------------------------------------------------------------------------------------------------------------------------

  async function tick() {
    const listeNeu = await ladeSticks();
    if (gewaehlt === null || lauf?.laeuft) return;
    const veraendert = (await ladeDetail()) || listeNeu;
    if (veraendert) zeigeDetail();
  }

  return {
    start: async () => { zeigeSticks(); zeigeDetail(); await ladeSticks(); },
    waehle, tick, ladeSticks, planen, exportieren, benenne, leeren, zeigeDetail,
    stand: () => ({ sticks, gewaehlt, detail, zu, plan, lauf }),
  };
}

// ---- boot ------------------------------------------------------------------------------------------------------------------------------

async function rufe(methode, pfad, body) {
  try {
    const r = await fetch(pfad, {
      method: methode, cache: 'no-store',
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    });
    let j = null;
    try { j = await r.json(); } catch { /* an answer without a body */ }
    return { code: r.status, j };
  } catch { return { code: 0, j: null }; }
}

async function boot() {
  const d = globalThis.document;
  const w = (n) => d.getElementById(`cdj-${n}`);
  if (!w('sticks')) return;
  const { bestaetige } = await import('../dock/bestaetigen.js');
  const seite = baueSeite({
    doc: d, wurzel: { sticks: w('sticks'), detail: w('detail'), meldung: w('meldung') },
    api: { get: (p) => rufe('GET', p), post: (p, b) => rufe('POST', p, b ?? {}) }, bestaetige,
  });
  await seite.start();
  let frage = false;
  const tick = async () => {
    if (frage || d.hidden) return;
    frage = true;
    try { await seite.tick(); } finally { frage = false; }
  };
  globalThis.setInterval(tick, STICK_TAKT_MS);
  d.addEventListener('visibilitychange', tick);
}

if (typeof globalThis.document?.getElementById === 'function') boot();
