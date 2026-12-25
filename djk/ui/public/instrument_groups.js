// One grouping module for every instrument picker (INSTRUMENTS area, strip pickers, SEQ and workbench menus, PRODUCTION device browser).
// Tiers: entries with `stufe: "flagship"` form the first group "Flagship" on both axes, all others follow under "Simple"; sampled sounds (`sample: true`)
// form the last group "Samples", closed at first. wahlAbschnitte() turns a list of entries into the ordered sections every picker draws (search, Recent,
// Favourites, groups with a count, the hidden ones behind "Show all"); the one surface that draws them is instrument_choice.js.
// The axis is one page-wide choice: the instruments are grouped by synthesis type (`prinzip`) or by role (`kategorie`, called `rolle` here).
// Everything is pure except the axis storage (leseAchse, merkeAchse); tests/instrument_gruppen.test.mjs.
import { entryName } from './device_names.js';

export const ACHSEN = ['prinzip', 'rolle'];
/** Synthesis types (ids as in kategorien.json `prinzip`). `host` is the Surge/plugin entry of erz/2 and erz/3, `sonst` collects graphs without the field. */
export const PRINZIPIEN = [
  { id: 'analog', name: 'Analog' }, { id: 'wavetable', name: 'Wavetable' }, { id: 'fm', name: 'FM' }, { id: 'physik', name: 'Strings & Bodies' },
  { id: 'granular', name: 'Granular' }, { id: 'sampler', name: 'Sampler' }, { id: 'drums', name: 'Drum Synthesis' }, { id: 'feedback', name: 'Feedback' },
  { id: 'host', name: 'Host (Surge/plugins)' }, { id: 'sonst', name: 'Other' },
];
/** Instrument roles (ids as in kategorien.json `kategorie`); the same `host` and `sonst` at the end. */
export const GRAPH_KATEGORIEN = [
  { id: 'drums', name: 'Drums' }, { id: 'bass', name: 'Bass' }, { id: 'lead', name: 'Lead' }, { id: 'pad', name: 'Pad & Poly' },
  { id: 'keys', name: 'Keys & Plucks' }, { id: 'textur', name: 'Texture & FX' }, { id: 'sampler', name: 'Sampler' }, { id: 'host', name: 'Host (Surge/plugins)' }, { id: 'sonst', name: 'Other' },
];

const FELD = { prinzip: 'prinzip', rolle: 'kategorie' };
const achseVon = (a) => (a === 'rolle' ? 'rolle' : 'prinzip');
export const andereAchse = (a) => (achseVon(a) === 'prinzip' ? 'rolle' : 'prinzip');
// the id of an entry: the graph name of an instrument (a row of the device browser carries it as `graph`), a kit name, else what it shows
const nameVon = (e) => String(e?.name ?? e?.graph ?? e?.titel ?? e?.text ?? e?.wert ?? '');

/** The ordered groups `[{id, name}]` of an axis. */
export const gruppenVon = (achse) => (achseVon(achse) === 'rolle' ? GRAPH_KATEGORIEN : PRINZIPIEN);

/** The group id of an entry on an axis: `host` for the host entry (`host: true`), `sonst` for an entry without the field or with an id the axis does not know,
 *  so that no instrument ever drops out of a picker. */
export function gruppeVon(eintrag, achse) {
  if (eintrag?.host === true) return 'host';
  const a = achseVon(achse), id = eintrag?.[FELD[a]];
  return typeof id === 'string' && id !== 'host' && gruppenVon(a).some((g) => g.id === id) ? id : 'sonst';
}

/** The short name of the OTHER axis (`Bass` behind an instrument grouped by type, `Analog` behind one grouped by role); '' when unknown. */
export function nebenText(eintrag, achse) {
  const id = gruppeVon(eintrag, andereAchse(achse));
  if (id === gruppeVon(eintrag, achse)) return '';   // sampler and drums exist on both axes: no "· Sampler" behind an instrument in the group Sampler
  return id === 'sonst' || id === 'host' ? '' : gruppenVon(andereAchse(achse)).find((g) => g.id === id)?.name ?? '';
}

/** The label of an entry in an option or a menu: its name plus ` · <nebenText>` when the other axis is known. */
export function mitNeben(name, eintrag, achse) {
  const n = nebenText(eintrag, achse);
  return n ? `${name} · ${n}` : name;
}

// ---------- tiers: the group "Flagship" first, every other entry under "Simple" ----------
/** The tier group of the flagship instruments (kategorien.json `stufe: "flagship"`); it comes first on both axes and holds every flagship entry. */
export const FLAGSHIP = { id: 'flagship', name: 'Flagship' };
/** Heading prefix of the groups below Flagship: every group of the axis keeps its order and reads `Simple · <name>`. */
export const SIMPLE_VORSATZ = 'Simple \u00b7 ';
const istFlagship = (e) => e?.stufe === 'flagship' && e?.host !== true;
/** The last group of both axes: sampled sounds (`sample: true`: generated smp-/ton-/ins- devices, sample libraries). Closed at first. */
export const SAMPLES = { id: 'samples', name: 'Samples' };
const istSample = (e) => e?.sample === true && e?.host !== true;
/** The groups of an axis as the pickers show them for the entries `eintraege` (the ones offered): when one of them is flagship, Flagship first and then the groups
 *  of the axis named `Simple · <name>` (ids as in `gruppenVon`); without any flagship entry the plain groups of the axis, as before the tiers. When one of them is
 *  a sample, the group Samples comes last. */
export const stufenGruppen = (achse, eintraege) => [...((eintraege ?? []).some(istFlagship)
  ? [FLAGSHIP, ...gruppenVon(achse).map((g) => ({ id: g.id, name: SIMPLE_VORSATZ + g.name }))] : gruppenVon(achse)), ...((eintraege ?? []).some(istSample) ? [SAMPLES] : [])];
/** The group id of an entry in the tiered view: `samples` for a sample, `flagship` for a flagship entry (it does not appear a second time under its type or role), else `gruppeVon`. */
export const stufenGruppeVon = (eintrag, achse) => (istSample(eintrag) ? SAMPLES.id : istFlagship(eintrag) ? FLAGSHIP.id : gruppeVon(eintrag, achse));

/** The entries ordered by tier (Flagship first; the samples last, among themselves by their shown name), then by group of the axis, inside a group by the order of the other axis, then by the shown name. Does not change its argument. */
export function sortiere(eintraege, achse) {
  const a = achseVon(achse), b = andereAchse(a);
  const rang = (e, ax) => { const i = gruppenVon(ax).findIndex((g) => g.id === gruppeVon(e, ax)); return i < 0 ? gruppenVon(ax).length : i; };
  return (eintraege ?? []).map((e, i) => ({ e, i }))
    .sort((x, y) => (istSample(x.e) - istSample(y.e)) || (istSample(x.e) && anzeigeVon(x.e).localeCompare(anzeigeVon(y.e))) || (istFlagship(y.e) - istFlagship(x.e)) || rang(x.e, a) - rang(y.e, a) || rang(x.e, b) - rang(y.e, b) || anzeigeVon(x.e).localeCompare(anzeigeVon(y.e)) || x.i - y.i)
    .map((x) => x.e);
}

/** Names of the test and leftover kits the pickers do not offer: `pruef-*`, `*-probe-*`, `hoerrunde-*`, `rec`, `rec-a` and `th-*` (check rounds, listening rounds, recordings). */
export const istTestKit = (name) => /^(pruef-|hoerrunde-|th-)/.test(String(name ?? '')) || /-probe-/.test(String(name ?? '')) || /^rec(-a)?$/.test(String(name ?? ''));
const istVerborgen = (e) => e?.verborgen === true || (e?.kit === true && istTestKit(e?.name));

/** The entries without the hidden ones (`verborgen === true`: duplicates the pickers do not offer; test kits count as hidden), except the one named `behalte` (the
 *  instrument loaded or selected at that place: it must still show as the selected one). `name(e)` reads the instrument name of an entry. `zeigeAlle` keeps every
 *  entry (the "Show all" switch). Pure; every picker uses this one. */
export function ohneVerborgene(eintraege, behalte, name = (e) => e?.name, zeigeAlle = false) {
  return (eintraege ?? []).filter((e) => zeigeAlle || !istVerborgen(e) || (behalte !== undefined && behalte !== null && behalte !== '' && name(e) === behalte));
}

// ---------- the search ----------
/** The name an entry shows: its title (device_names.js), a kit its own name. The file name stays as the tooltip. */
export const anzeigeVon = (e) => (e?.kit === true ? String(e.anzeige ?? nameVon(e)) : entryName({ ...e, name: e?.name ?? e?.graph }) || nameVon(e));
const gruppenName = (e, a) => (gruppenVon(a).find((g) => g.id === gruppeVon(e, a))?.name ?? '');
/** All words an entry is found by, lower case: name, anzeige, the group names of both axes, `flagship`/`samples`, its description and its tags. */
function suchText(e) {
  return [nameVon(e), anzeigeVon(e), e?.anzeige, e?.titel, e?.graph, gruppenName(e, 'prinzip'), gruppenName(e, 'rolle'), istFlagship(e) ? 'flagship' : '', istSample(e) ? 'samples sample' : '', e?.text, ...(Array.isArray(e?.tags) ? e.tags : [])]
    .filter((x) => typeof x === 'string' && x !== '').join(' ').toLowerCase();
}
/** True when every word of `text` (split at blanks, any case) occurs in the search text of the entry; an empty search matches everything. */
export function passtSuche(e, text) {
  const woerter = String(text ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (woerter.length === 0) return true;
  const hay = suchText(e);
  return woerter.every((w) => hay.includes(w));
}

// ---------- recent choices and open groups: per browser, kept in localStorage ----------
const ZULETZT_SCHLUESSEL = 'djk-instrument-zuletzt', OFFEN_SCHLUESSEL = 'djk-instrument-offen';
/** At most this many instruments under "Recent". */
export const ZULETZT_MAX = 8;
let zuletztGemerkt = [], offenGemerkt = {};   // without a usable storage the state holds until the page is reloaded
const KEIN_SPEICHER = Symbol('no storage');
/** The stored JSON of a key: null when nothing is stored, undefined when what is stored is damaged, KEIN_SPEICHER when the storage is unusable (the memory of this page load counts then). */
function lies(schluessel) {
  let r;
  try { if (!globalThis.localStorage) return KEIN_SPEICHER; r = globalThis.localStorage.getItem(schluessel) ?? null; } catch { return KEIN_SPEICHER; }
  if (r === null) return null;
  try { return JSON.parse(r); } catch { return undefined; }
}
function schreibe(schluessel, wert) { try { globalThis.localStorage?.setItem(schluessel, JSON.stringify(wert)); } catch { /* without storage: only now */ } }
/** The names last chosen, newest first (at most ZULETZT_MAX, no duplicates); damaged storage gives []. Unknown names are dropped when drawing, not here. */
export function zuletztLesen() {
  const r = lies(ZULETZT_SCHLUESSEL);
  const liste = Array.isArray(r) ? r : r === KEIN_SPEICHER ? zuletztGemerkt : [];
  return [...new Set(liste.filter((n) => typeof n === 'string' && n !== ''))].slice(0, ZULETZT_MAX);
}
/** Puts `name` first of the recent choices and returns the new list. */
export function merkeZuletzt(name) {
  if (typeof name !== 'string' || name === '') return zuletztLesen();
  const neu = [name, ...zuletztLesen().filter((n) => n !== name)].slice(0, ZULETZT_MAX);
  zuletztGemerkt = neu;
  schreibe(ZULETZT_SCHLUESSEL, neu);
  return neu;
}
/** The open/closed choices of the groups on an axis: `{<group id>: boolean}`; a group without a choice is open, except Samples (see istOffen). */
export function offenLesen(achse) {
  const r = lies(OFFEN_SCHLUESSEL), a = achseVon(achse);
  const quelle = r === KEIN_SPEICHER ? offenGemerkt : r && typeof r === 'object' && !Array.isArray(r) ? r : {};
  const roh = quelle?.[a];
  const aus = {};
  if (roh && typeof roh === 'object' && !Array.isArray(roh)) for (const [k, v] of Object.entries(roh)) if (typeof v === 'boolean') aus[k] = v;
  return aus;
}
export function merkeOffen(achse, id, offen) {
  const a = achseVon(achse), r = lies(OFFEN_SCHLUESSEL);
  const alle = r && typeof r === 'object' && r !== KEIN_SPEICHER && !Array.isArray(r) ? r : r === KEIN_SPEICHER ? { ...offenGemerkt } : {};
  alle[a] = { ...(alle[a] && typeof alle[a] === 'object' && !Array.isArray(alle[a]) ? alle[a] : {}), [id]: !!offen };
  offenGemerkt = alle;
  schreibe(OFFEN_SCHLUESSEL, alle);
}
/** Whether a group is open: its stored choice, else open (Samples: closed). */
export const istOffen = (offen, id) => (typeof offen?.[id] === 'boolean' ? offen[id] : id !== SAMPLES.id);

// ---------- the sections of a picker ----------
/** The ordered sections of an instrument picker: `{abschnitte: [{id, name, anzahl, offen, eintraege}], ausgeblendet}`.
 *  `eintraege` are the instruments (`name`, `anzeige?`, `text?`, `tags?`, `kategorie`, `prinzip`, `stufe`, `verborgen`, `sample`; kits carry `kit: true`).
 *  Options: `achse`, `suche` (text), `zuletzt` (names, newest first), `favoriten` (a Set or list of names), `zeigeAlle` (the hidden entries too), `offen` (`{id: boolean}` of the axis),
 *  `behalte` (name that stays even when hidden), `behalteOffen` (the groups that hold the `behalte` entry are open whatever was stored, e.g. Samples; not while the entry is not listed). Order: Recent, Favourites (both only without a search), Flagship, the groups of the axis, Samples; empty sections fall away.
 *  With a search every group that has a hit is open. `ausgeblendet` counts the hidden entries that match the search, whether shown or not (the number behind "Show all"). */
export function wahlAbschnitte(eintraege, { achse, suche = '', zuletzt = [], favoriten = [], zeigeAlle = false, offen = {}, behalte, behalteOffen = false } = {}) {
  const a = achseVon(achse), suchend = String(suche ?? '').trim() !== '';
  const alle = (eintraege ?? []).filter((e) => e && nameVon(e) !== '' && passtSuche(e, suche));
  const ausgeblendet = alle.filter((e) => istVerborgen(e) && !(behalte && nameVon(e) === behalte)).length;
  const sichtbar = sortiere(ohneVerborgene(alle, behalte, nameVon, zeigeAlle), a);
  const fav = favoriten instanceof Set ? favoriten : new Set(favoriten ?? []);
  const aus = [];
  const abschnitt = (id, name, liste) => { if (liste.length) aus.push({ id, name, anzahl: liste.length, offen: suchend || istOffen(offen, id) || (behalteOffen && !!behalte && liste.some((e) => nameVon(e) === behalte)), eintraege: liste }); };
  if (!suchend) {
    const nachName = new Map(sichtbar.map((e) => [nameVon(e), e]));
    abschnitt('zuletzt', 'Recent', [...new Set(zuletzt ?? [])].map((n) => nachName.get(n)).filter(Boolean).slice(0, ZULETZT_MAX));
    abschnitt('favoriten', 'Favourites', sichtbar.filter((e) => fav.has(nameVon(e))));
  }
  for (const g of stufenGruppen(a, sichtbar)) abschnitt(g.id, g.name, sichtbar.filter((e) => stufenGruppeVon(e, a) === g.id));
  // an entry whose group the axis does not list can not happen (gruppeVon falls back to Other), so nothing is lost here
  return { abschnitte: aus, ausgeblendet };
}

/** The tooltip of an entry: its file name, and the group it has on the other axis ("Analog", "Bass"). */
export function tooltipVon(e, achse) {
  const n = nebenText(e, achse);
  return n ? `${nameVon(e)} \u00b7 ${n}` : nameVon(e);
}

// ---------- the axis: page-wide, kept in localStorage (key djk-instrument-achse), default 'prinzip' ----------
const ACHSE_SCHLUESSEL = 'djk-instrument-achse';
let gemerkt = null;   // without a usable storage the choice still holds until the page is reloaded
const hoerer = [];
export function leseAchse() {
  try { const v = globalThis.localStorage?.getItem(ACHSE_SCHLUESSEL); if (ACHSEN.includes(v)) return v; } catch { /* without storage: the choice of this page load */ }
  return gemerkt ?? ACHSEN[0];
}
export function merkeAchse(a) {
  if (!ACHSEN.includes(a)) return;
  const alt = leseAchse();
  gemerkt = a;
  try { globalThis.localStorage?.setItem(ACHSE_SCHLUESSEL, a); } catch { /* without storage: only now */ }
  if (a !== alt) for (const f of hoerer) f(a);
}
/** `f(achse)` runs after the axis changed: the pickers that are not focused redraw. Nothing is sent to the server. */
export function beiAchse(f) { hoerer.push(f); return () => { const i = hoerer.indexOf(f); if (i >= 0) hoerer.splice(i, 1); }; }   // returns the function that removes the listener again

// ---------- the group remembered per channel and axis: { <kanal>: { prinzip?: id, rolle?: id } } (an old string value is the role) ----------
/** Reads the stored text of `djk-instrument-kat` into `{kanal: {prinzip?, rolle?}}`; anything that does not fit is dropped. */
export function katSpeicherLesen(roh) {
  let r = null;
  try { r = JSON.parse(roh ?? '{}'); } catch { return {}; }
  if (!r || typeof r !== 'object' || Array.isArray(r)) return {};
  const aus = {};
  for (const [k, v] of Object.entries(r)) {
    if (typeof v === 'string') aus[k] = { rolle: v };
    else if (v && typeof v === 'object' && !Array.isArray(v)) {
      const o = {};
      for (const a of ACHSEN) if (typeof v[a] === 'string') o[a] = v[a];
      aus[k] = o;
    }
  }
  return aus;
}
/** A copy of the memory with `id` set for the channel on the axis. */
export const katMerken = (speicher, kanal, achse, id) => ({ ...speicher, [kanal]: { ...(speicher?.[kanal] ?? {}), [achseVon(achse)]: id } });

