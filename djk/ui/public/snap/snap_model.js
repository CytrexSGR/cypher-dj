// The SNAP popover, pure part: names, the two lists, plain-language refusals, what plays now, and the list of changes a snapshot or a session
// setup would make on the running studio. No DOM, no fetch. The streams come from the server's own plan (aktion plan: the same planeLaden the load runs,
// with phase offset, label and fades); the page compares only what it can read itself (graphs, controls, tempo). The server stays the authority.
import { CONTAINER, stromName } from '../kanaele.js';
import { deviceName } from '../device_names.js';
import { playerAnsicht } from '../loopdeck/model.js';
import { maschineAnsicht } from '../maschine/model.js';
import { pultPlaceNumbers, pultPlaceIds, pultContainerPfad } from '../pult.js';

const NAME_REGEL = /^[a-z0-9_-]{1,32}$/;
const MAX_REGLER_ZEILEN = 12;
const GESCHLOSSEN_DB = -90;   // a container fader at or below this level is a closed strip: a setup never restores it
const TEMPO_SCHWELLE = 0.005;

const zahl = (x) => (typeof x === 'number' && Number.isFinite(x));
const rund = (x, stellen = 1) => { const f = 10 ** stellen; return String(Math.round(x * f) / f); };
const klingt = (t) => typeof t === 'string' && t.trim() !== '' && t.trim() !== 'silence' && t.trim() !== 'silence;';
const nutzerOhne = (s) => (s && typeof s === 'object' ? s : {});
const plural = (n, eins, viele) => `${n} ${n === 1 ? eins : viele}`;

/** Checks a typed name against the route rule. Lower-cases, joins blanks and dots with dashes. A leading underscore is the automatic space. */
export function namePruefen(roh) {
  const name = String(roh ?? '').trim().toLowerCase().replace(/[\s.]+/g, '-');
  if (name === '') return { ok: false, grund: 'Enter a name first (a-z, 0-9, - and _, up to 32 characters)' };
  if (name.startsWith('_')) return { ok: false, grund: 'A leading underscore is kept for the automatic saves; pick another name' };
  if (!NAME_REGEL.test(name)) return { ok: false, grund: 'Use a-z, 0-9, - and _ only, up to 32 characters' };
  return { ok: true, name };
}

/** Local `MM-DD HH:MM` of a stored stamp, a dash for none. */
export function zeitText(iso) {
  const d = typeof iso === 'string' ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '-';
  const z = (n) => String(n).padStart(2, '0');
  return `${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
}

/** The words for an automatic snapshot name and its older generations. */
export function autoText(name) {
  const m = /^(_vor_laden|_vor_stille)(?:-(\d+))?$/.exec(String(name));
  if (!m) return String(name);
  const grund = m[1] === '_vor_laden' ? 'before the last load' : 'before silence';
  return m[2] ? `${grund} (older)` : grund;
}

const nachName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/** Rows of the snapshot list: yours by name first, the automatic ones after them. */
export function szenenZeilen(j) {
  const liste = Array.isArray(j?.szenen) ? j.szenen : [];
  const zeile = (s) => ({
    name: s.name, automatisch: s.automatisch === true, anzeige: s.automatisch === true ? autoText(s.name) : s.name,
    meta: zahl(s.takt) ? `bar ${s.takt}` : '', zeit: zeitText(s.geschrieben),
  });
  const alle = liste.filter((s) => s && typeof s.name === 'string').map(zeile);
  return [...alle.filter((z) => !z.automatisch).sort(nachName), ...alle.filter((z) => z.automatisch).sort(nachName)];
}

/** Rows of the setup list, by name. */
export function aufbauZeilen(j) {
  const liste = Array.isArray(j?.aufbauten) ? j.aufbauten : [];
  return liste.filter((a) => a && typeof a.name === 'string').map((a) => ({
    name: a.name, automatisch: false, anzeige: a.name, meta: zahl(a.bpm) ? `${rund(a.bpm, 2)} BPM` : 'no tempo', zeit: zeitText(a.geschrieben),
  })).sort(nachName);
}

const GRUND_TEXT = {
  kein_liveprojekt: 'Open the live set first, snapshots live inside it',
  ki_gestoppt: 'Stop Cypher is set: clear it before loading',
  szene_vorhanden: 'A snapshot with this name exists. Use REPLACE to overwrite it',
  aufbau_vorhanden: 'A setup with this name exists. Use REPLACE to overwrite it',
  szene_unbekannt: 'That snapshot is not there any more',
  aufbau_unbekannt: 'That setup is not there any more',
  keine_uhr: 'The clock is not running yet, so there is no bar to load at',
  name: 'Use a-z, 0-9, - and _ only, up to 32 characters',
  netz: 'The studio did not answer',
  // the server words of these two address Cypher ("Andreas must confirm, Cypher cannot"); here the person reading is the one who confirmed
  live_laeuft: 'The live container is running or sounding, and loading would stop it. Stop it first, then load',
  transport_laeuft: 'A transport is running on the project that is open. Stop it first, then load',
  projekt_offen: 'Another project is open. Open the live container first (LIVE), then load',
};
const FUER_CYPHER = /\bCypher\b|\bAndreas\b|\bthe human\b/i;

/** Plain words for a refused or failed call: `{code, j}` as `standardRuf` answers it. The server text wins for the cases that carry a decision. */
export function grundText(antwort) {
  const code = antwort?.code, j = antwort?.j ?? {};
  const fehler = typeof j.fehler === 'string' ? j.fehler : '';
  if (code === 0 || fehler === 'netz') return GRUND_TEXT.netz;
  if (GRUND_TEXT[fehler]) return GRUND_TEXT[fehler];
  // a server text that speaks to Cypher or about Andreas is not for the person in this window
  if (typeof j.text === 'string' && j.text !== '' && !FUER_CYPHER.test(j.text)) return j.text;
  if (fehler) return `Refused: ${fehler}`;
  return `Failed (${code})`;
}

const AUSGELASSEN_GRUND = {
  auto_aus: 'AUTO is off on that stream',
  strom_ohne_erzeuger: 'no pattern process runs on that stream',
  nur_hand: 'only you may move this control',
  pfad: 'this control is not available here',
  ueber_projekt: 'belongs to the project, not to the live set',
  nur_rampe: 'can only move as a ramp',
  zu_viele: 'too many moves at once',
  ki_gestoppt: 'Stop Cypher is set',
  wirt: 'the instrument host did not answer',
};

const machineName = (platz) => `Machine ${pultPlaceIds[Number(platz) - 1] ?? platz}`;
const MACHINE_REASON = {
  platz_offen: 'its channel is open and it sounds', platz_belegt: 'the place holds something else now', deck_laeuft: 'a deck plays there',
};
const MACHINE_TYPE = { rb338: 'RB-338', takt16: 'TAKT-16', lowline: 'LOWLINE', rawline: 'RAWLINE', frei: 'FREE BOX' };

/** One row per stored machine of the `zeige` answer. */
function machineRows(machines) {
  return Object.entries(nutzerOhne(machines)).map(([platz, m]) => {
    if (!m) return { art: 'maschine', text: `${machineName(platz)}: not stored` };
    const runs = m.kette ? `chain ${m.kette.join('-')}`
      : [...new Set((m.units ?? []).map((u) => (u.kette ? `chain ${u.kette.join('-')}` : u.muster === null ? 'stopped' : `pattern ${u.muster}`)))].join(' / ');
    return { art: 'maschine', text: `${machineName(platz)}: ${m.name ?? MACHINE_TYPE[m.typ] ?? m.typ}, ${runs}, ${plural(m.cells ?? 0, 'cell', 'cells')}` };
  });
}

/** The rows of the machine steps of aktion plan; a step that changes nothing has none, a refused one stands under "Left out". */
function machineChanges(steps) {
  return (Array.isArray(steps) ? steps : []).flatMap((s) => {
    if (s.action === 'refused' || s.action === 'left') return [];
    const what = [
      ...(s.action === 'placed' ? ['put on the place'] : s.action === 'replaced' ? ['another machine is put there'] : s.action === 'updated' ? ['patterns set back'] : []),
      ...(s.launch ? ['launches'] : []), ...(s.knobs ? [`${plural(s.knobs, 'knob moves', 'knobs move')}`] : []),
      ...(s.strips ? [`${plural(s.strips, 'strip changes', 'strips change')}`] : []),
    ];
    return what.length ? [{ art: 'maschine', text: `${machineName(s.platz)}: ${what.join(', ')}` }] : [];
  });
}

/** One line for a part a load left out: where, and why in words. */
export function ausgelassenText({ ziel, grund }) {
  const g = AUSGELASSEN_GRUND[grund] ?? String(grund);
  const z = String(ziel);
  let m;
  if ((m = /^maschine\/(\d+)$/.exec(z))) return `${machineName(m[1])}: ${MACHINE_REASON[grund] ?? g}`;
  if ((m = /^strom:(\d+)$/.exec(z))) return `${stromName(Number(m[1]))}: ${g}`;
  if ((m = /^graph:(.+)$/.exec(z))) return `${m[1]} graph: ${g}`;
  if ((m = /^wirt:(.+)$/.exec(z))) return `${m[1]} instrument patch: ${g}`;
  if ((m = /^spur:(.+)$/.exec(z))) return `Cypher loop ${m[1]}: ${g}`;
  return `${z}: ${g}`;
}

/** The machine places that run a pattern now (or a track of them): from the answer of GET /maschine/stand ({'1'..'4': entry|null}). */
function maschinenSpielen(stand) {
  const j = nutzerOhne(stand);
  return pultPlaceNumbers.filter((n) => {
    const a = maschineAnsicht(j[String(n)] ?? null, n);
    return a.da && (!!a.spielt || a.spuren.some((x) => !!x.spielt));
  });
}
/** The tracks of the loop player that play a cell: from the answer of GET /loopdeck/stand ({player}). */
function loopTracksPlaying(stand) {
  const player = nutzerOhne(stand).player;
  return player ? playerAnsicht(player).spuren.filter((x) => x.spielt).map((x) => x.nr) : [];
}
/** What plays now: decks from status 2 (playing, loop, roll, fallback), streams with a sounding pattern text, machine places with a running pattern,
 *  tracks of the loop player that play, SEQ places whose deck plays (`jetzt.seq`: place -> true while the transport runs and its group is not muted).
 *  Instrument patches have no play state of their own on the page: they sound through a stream, a SEQ deck or a track, which are all counted here. */
export function spielt(jetzt) {
  const nummern = (o, ok) => Object.entries(nutzerOhne(o)).filter(([, w]) => ok(w)).map(([n]) => Number(n)).sort((a, b) => a - b);
  const decks = nummern(jetzt?.decks, (d) => zahl(d?.status) && d.status >= 2);
  const stroeme = nummern(jetzt?.muster, klingt);
  const maschinen = maschinenSpielen(jetzt?.maschinen), loopTracks = loopTracksPlaying(jetzt?.loopdeck), seq = nummern(jetzt?.seq, (w) => w === true);
  return { decks, stroeme, maschinen, loopTracks, seq, an: [decks, stroeme, maschinen, loopTracks, seq].some((l) => l.length > 0) };
}

const nieZurueck = (pfad) => /(^|\/)pfl$/.test(pfad) || /(^|\/)kill(\/|$)/.test(pfad);
const faderPfad = (c) => `${c.pfad}/fader`;

const STROM_ART = {
  start: 'starts', text: 'pattern replaced', blende: 'same pattern, its fades move on', phase: 'same pattern, set again in phase with the bar',
  bezeichnung: 'same pattern, label changes', still: 'goes silent',
};

/** The changes a load would make, as rows `{art, text, titel?}`. `ziel` = `{szene, aufbau?}` (aufbau = the block of a setup), `jetzt` = what the page reads now:
 *  `{muster:{strom:text}, graphen:{kanal:name}, regler:{pfad:wert}, bpm, liveOffen}`, `plan` = the answer of aktion plan (`{muster:[{strom, art}], ausgelassen}`).
 *  With the plan the stream rows are exactly the streams the server sends again (it also sends a stream whose phase offset, label or fades differ, which
 *  the page cannot read); without it the page compares the pattern text alone and says so (`genau` false). FX, instrument patches and loops are restored as
 *  saved, not diffed. */
export function aenderungen(ziel, jetzt, plan = null) {
  const s = nutzerOhne(ziel?.szene), a = ziel?.aufbau ?? null;
  const jm = nutzerOhne(jetzt?.muster), jr = nutzerOhne(jetzt?.regler), jg = nutzerOhne(jetzt?.graphen);
  const genau = !!plan && Array.isArray(plan.muster);
  const zeilen = [];
  if (a && jetzt?.liveOffen === false) zeilen.push({ art: 'live', text: 'Opens the live container' });
  if (a && zahl(a.bpm) && Math.abs((zahl(jetzt?.bpm) ? jetzt.bpm : 0) - a.bpm) >= TEMPO_SCHWELLE) {
    zeilen.push({ art: 'tempo', text: `Tempo: ${zahl(jetzt?.bpm) ? rund(jetzt.bpm, 2) : '?'} → ${rund(a.bpm, 2)} BPM` });
  }
  const sm = nutzerOhne(s.muster);
  if (genau) {
    // streams: what the server sends again, with its reason, in stream order
    for (const { strom: n, art } of [...plan.muster].sort((x, y) => x.strom - y.strom)) {
      zeilen.push({ art: 'strom', text: `${stromName(n)}: ${STROM_ART[art] ?? 'set again'}`, titel: art === 'still' ? jm[n] : sm[n] });
    }
    for (const x of Array.isArray(plan.ausgelassen) ? plan.ausgelassen : []) zeilen.push({ art: 'strom', text: `Left out: ${ausgelassenText(x)}` });
  } else {
    // no plan: the same cases by pattern text only, in stream order
    const nummern = new Set([...Object.keys(sm), ...Object.keys(jm)].map(Number).filter(Number.isInteger));
    for (const n of [...nummern].sort((x, y) => x - y)) {
      const soll = sm[n], ist = jm[n];
      if (klingt(soll)) {
        if (!klingt(ist)) zeilen.push({ art: 'strom', text: `${stromName(n)}: starts`, titel: soll });
        else if (soll.trim() !== String(ist).trim()) zeilen.push({ art: 'strom', text: `${stromName(n)}: pattern replaced`, titel: soll });
      } else if (klingt(ist)) zeilen.push({ art: 'strom', text: `${stromName(n)}: goes silent`, titel: ist });
    }
  }
  zeilen.push(...machineChanges(plan?.machines));
  // a place whose machine is refused or left alone keeps its strip: no graph, control or fader of it moves (as szeneLaden does it)
  const kept = (plan?.machines ?? []).filter((m) => m.action === 'refused' || m.action === 'left').map((m) => m.platz);
  const keptStrips = new Set(kept.map((platz) => pultContainerPfad[platz - 1]));
  const stays = (ziel) => keptStrips.has(ziel.split('/').slice(0, 2).join('/').replace(/\.\d+$/, '')) || kept.some((platz) => ziel.startsWith(`maschine/${platz}/`));
  // graphs: the setup's graphs win over the scene's
  const sg = { ...nutzerOhne(s.graphen), ...(a ? nutzerOhne(a.graphen) : {}) };
  for (const [k, name] of Object.entries(sg)) if (!stays(k) && (jg[k] ?? '') !== name) zeilen.push({ art: 'graph', text: `${k}: graph ${name ? deviceName(name) : 'removed'}` });
  for (const [k, name] of Object.entries(jg)) if (!stays(k) && name && !(k in sg)) zeilen.push({ art: 'graph', text: `${k}: graph removed` });
  // controls: a setup moves the four container faders itself, so they leave the scene's rows
  const faderPfade = new Set(a ? CONTAINER.map(faderPfad) : []);
  // a snapshot also holds the rows at their default, which the page never heard of: the plan says which rows really move
  const wandert = genau && Array.isArray(plan.regler) ? (p) => plan.regler.includes(p) : (p, w) => jr[p] !== w;
  const bewegt = Object.entries(nutzerOhne(s.regler)).filter(([p, w]) => zahl(w) && !nieZurueck(p) && !faderPfade.has(p) && !stays(p) && wandert(p, w)).sort(([x], [y]) => x.localeCompare(y));
  if (bewegt.length) {
    const titel = bewegt.slice(0, MAX_REGLER_ZEILEN).map(([p, w]) => `${p}: ${zahl(jr[p]) ? rund(jr[p], 2) : '?'} → ${rund(w, 2)}`);
    if (bewegt.length > MAX_REGLER_ZEILEN) titel.push(`… and ${bewegt.length - MAX_REGLER_ZEILEN} more`);
    zeilen.push({ art: 'regler', text: bewegt.length === 1 ? '1 control moves' : `${bewegt.length} controls move`, titel: titel.join('\n') });
  }
  if (a) {
    for (const c of CONTAINER) {
      const nach = nutzerOhne(a.kanaele)[c.pfad] ?? nutzerOhne(s.regler)[faderPfad(c)];
      if (stays(c.pfad) || !zahl(nach) || nach <= GESCHLOSSEN_DB) continue;
      const ist = jr[faderPfad(c)];
      if (ist === nach) continue;
      zeilen.push({ art: 'fader', text: `Container ${c.id} fader: ${zahl(ist) ? rund(ist) : '?'} → ${rund(nach)} dB` });
    }
  }
  const fxDa = (Array.isArray(s.fx) && s.fx.some((f) => f)) || (Array.isArray(s.fx_zuweisung) && s.fx_zuweisung.some((z) => z && Object.keys(z).length > 0));
  if (fxDa) zeilen.push({ art: 'fx', text: 'Beat FX: restored as saved' });
  const klang = Object.keys(nutzerOhne(s.klang));
  if (klang.length) zeilen.push({ art: 'klang', text: `Instrument patches: ${klang.join(', ')}` });
  const spuren = (Array.isArray(s.spuren) ? s.spuren : []).map((x) => x?.name).filter((x) => typeof x === 'string');
  if (spuren.length) zeilen.push({ art: 'spuren', text: `Cypher loops of the snapshot: ${spuren.join(', ')}` });
  if (!genau) zeilen.push({ art: 'text', text: 'This list may be incomplete: the studio also sends a stream again when its phase, label or fades differ, and it could not be asked.' });
  return { zeilen, leer: zeilen.length === 0, genau };
}

/** The answer of a load as one sentence plus the lines for what was left out. `art` is `szene` or `aufbau`. */
export function ergebnisText(art, j) {
  const teile = [];
  const anz = (x) => (Array.isArray(x) ? x.length : 0);
  if (art === 'aufbau') {
    if (j.live_geoeffnet) teile.push('opened the live container');
    if (zahl(j.bpm)) teile.push(`tempo ${rund(j.bpm, 2)} BPM`);
    if (anz(j.kanaele)) teile.push(plural(anz(j.kanaele), 'container fader', 'container faders'));
  }
  if (anz(j.muster)) teile.push(plural(anz(j.muster), 'stream', 'streams'));
  if (anz(j.regler)) teile.push(plural(anz(j.regler), 'control', 'controls'));
  if (anz(j.graphen)) teile.push(plural(anz(j.graphen), 'graph', 'graphs'));
  if (anz(j.graphen_entfernt)) teile.push(plural(anz(j.graphen_entfernt), 'graph removed', 'graphs removed'));
  if (anz(j.fx)) teile.push(plural(anz(j.fx), 'FX unit', 'FX units'));
  if (anz(j.klang)) teile.push(plural(anz(j.klang), 'instrument patch', 'instrument patches'));
  const takt = zahl(j.anker_takt) ? `, takes effect at bar ${j.anker_takt}` : '';
  return {
    text: `Loaded "${j.name}"${takt}: ${teile.length ? teile.join(', ') : 'nothing differed'}`,
    ausgelassen: (Array.isArray(j.ausgelassen) ? j.ausgelassen : []).map(ausgelassenText),
  };
}

const anzahl = (x) => (Array.isArray(x) ? x.length : zahl(x) ? x : 0);
const containerBuchstabe = (pfad) => CONTAINER.find((c) => c.pfad === pfad)?.id ?? String(pfad);

/** The answer of a save as one sentence, plus the warnings (setup strips that sit closed and were not stored). `art` is `szene` or `aufbau`. */
export function gesichertText(art, j) {
  if (j?.geschrieben === false) return { text: 'Nothing saved: everything is silent already', warnungen: [] };
  const teile = [];
  if (art === 'aufbau') {
    if (zahl(j.bpm)) teile.push(`${rund(j.bpm, 2)} BPM`);
    if (anzahl(j.kanaele)) teile.push(plural(anzahl(j.kanaele), 'container fader', 'container faders'));
    if (anzahl(j.graphen)) teile.push(plural(anzahl(j.graphen), 'graph', 'graphs'));
    if (anzahl(j.muster)) teile.push(plural(anzahl(j.muster), 'stream', 'streams'));
  } else {
    if (anzahl(j.muster)) teile.push(plural(anzahl(j.muster), 'stream', 'streams'));
    if (anzahl(j.regler)) teile.push(plural(anzahl(j.regler), 'control', 'controls'));
    if (anzahl(j.graphen)) teile.push(plural(anzahl(j.graphen), 'graph', 'graphs'));
    if (anzahl(j.klang)) teile.push(plural(anzahl(j.klang), 'instrument patch', 'instrument patches'));
    if (anzahl(j.spuren)) teile.push(plural(anzahl(j.spuren), 'Cypher loop', 'Cypher loops'));
  }
  const kopf = art === 'aufbau' ? `Saved setup "${j.name}"` : `Saved "${j.name}"${zahl(j.takt) ? ` at bar ${j.takt}` : ''}`;
  const warnungen = (Array.isArray(j.warnung) ? j.warnung : []).map((w) => `Container ${containerBuchstabe(w.kanal)} is closed (${GESCHLOSSEN_DB} dB or lower) and was not stored`);
  const text = teile.length ? `${kopf}: ${teile.join(', ')}` : kopf;
  return { text: j.machines_text ? `${text}. ${j.machines_text}` : text, warnungen };
}

/** What happens to the studio as it is before a load: a load keeps it as the automatic snapshot `_vor_laden`, except when that very entry is loaded (the server
 *  writes no new copy then, and the entry stays as it is). */
export function vorLadenSatz(name) {
  return name === '_vor_laden'
    ? 'You are loading "before the last load" itself: the studio as it is now is not kept anywhere, and this entry stays as it is.'
    : 'The studio before the load is kept as "before the last load" in the SNAPSHOTS tab.';
}

const KURZ_ZEICHEN = 70;
const kurz = (text) => { const e = String(text).replace(/\s+/g, ' ').trim(); return e.length > KURZ_ZEICHEN ? `${e.slice(0, KURZ_ZEICHEN)}…` : e; };

/** What a stored snapshot or setup holds, for the preview: a head line and rows. `j` = the answer of `zeige`. */
export function inhaltZeilen(art, j) {
  const a = art === 'aufbau' ? j?.aufbau : null;
  const s = nutzerOhne(a ? a.szene : j?.szene), block = a ? nutzerOhne(a.aufbau) : null;
  const geschrieben = zeitText(a ? a.geschrieben : s.geschrieben);
  const kopfTeile = [];
  if (!a && zahl(s.takt)) kopfTeile.push(`Bar ${s.takt}`);
  const bpm = a ? block.bpm : s.bpm;
  if (zahl(bpm)) kopfTeile.push(`${rund(bpm, 2)} BPM`);
  kopfTeile.push(`saved ${geschrieben}`);
  const zeilen = [];
  for (const [n, t] of Object.entries(nutzerOhne(s.muster)).sort(([x], [y]) => Number(x) - Number(y))) {
    if (klingt(t)) zeilen.push({ art: 'strom', text: `${stromName(Number(n))}: ${kurz(t)}`, titel: t });
  }
  const graphen = { ...nutzerOhne(s.graphen), ...(block ? nutzerOhne(block.graphen) : {}) };
  for (const [k, name] of Object.entries(graphen)) if (name) zeilen.push({ art: 'graph', text: `${k}: graph ${deviceName(name)}` });
  if (block) {
    for (const c of CONTAINER) {
      const w = nutzerOhne(block.kanaele)[c.pfad];
      if (zahl(w) && w > GESCHLOSSEN_DB) zeilen.push({ art: 'fader', text: `Container ${c.id} fader: ${rund(w)} dB` });
    }
  }
  const faderPfade = new Set(block ? CONTAINER.map(faderPfad) : []);
  const regler = Object.entries(nutzerOhne(s.regler)).filter(([p, w]) => zahl(w) && !nieZurueck(p) && !faderPfade.has(p)).length;
  if (regler) zeilen.push({ art: 'regler', text: plural(regler, 'control', 'controls') });
  if ((Array.isArray(s.fx) && s.fx.some((f) => f)) || (Array.isArray(s.fx_zuweisung) && s.fx_zuweisung.some((z) => z && Object.keys(z).length > 0))) zeilen.push({ art: 'fx', text: 'Beat FX' });
  const klang = Object.keys(nutzerOhne(s.klang));
  if (klang.length) zeilen.push({ art: 'klang', text: `Instrument patches: ${klang.join(', ')}` });
  const spuren = (Array.isArray(s.spuren) ? s.spuren : []).map((x) => x?.name).filter((x) => typeof x === 'string');
  if (spuren.length) zeilen.push({ art: 'spuren', text: `Cypher loops: ${spuren.join(', ')}` });
  zeilen.push(...machineRows(s.machines));
  return { kopf: kopfTeile.join(', '), zeilen };
}
