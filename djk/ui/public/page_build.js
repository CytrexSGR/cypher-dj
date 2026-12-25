// The DJ view builds itself from the pult table (plan U2): the place heads with their type keys, the place bodies of the players, the channel strips of
// the places, the bank row, the player band with its bus strips, and the options of the COLOR target. index.html keeps the containers (#pult, #mischer,
// #mischer-unten) and the nodes that are no place (middle column, crossfader, Strudel body, loop and remix windows). Nothing here names a place:
// the model (page_layout.js) and the table (pult.js) say which and how many. `legeAn` sets the layout of the shown bank and can run again.
import { pultPlaceIds, pultContainerPfad, pultContainerPlayer, pultBusPfad, pultPlaceKinds, pultFixedPlaces, pultPlayerNumbers } from './pult.js';
import { PLATZ_WORT, typenVon } from './slots.js';
import { SEITE, seitenZeilen, platzFarbe, platzKoerperFarbe, feldVonPlatz, partnerVon, banksTasten, chipsVersteckt, bandPlaetze, MITTE_SPALTE } from './page_layout.js';

// The words and the titles of the type keys of a place head ('Track: deck N' names the place).
const TYP_KNOPF = {
  leer: ['EMPTY', () => 'Empty: nothing in this container'],
  track: ['TRACK', (n) => `Track: deck ${pultPlaceIds[n - 1]}`],
  strudel: ['STRUDEL', () => 'Strudel: the generators of the Strudel module'],
  seq: ['SEQ', () => 'SEQ: patterns of notes, values and curves, plays on the strip of this place'],
  loops: ['LOOPS', () => 'Loops: the loop player'],
  stems: ['STEMS', () => 'Stems: the separated stems of a module'],
  maschine: ['MACHINE', () => 'Machine: an RB-338 or TAKT-16 groove machine'],
  input: ['INPUT', () => 'Input: a turntable, a synthesizer or anything else plugged into the sound card'],
};
const BUS_WORT = (pfad) => `BUS ${pfad.split('/')[1]}`;

function el(doc, tag, attribute = {}, kinder = []) {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attribute)) {
    if (v === false || v === null || v === undefined) continue;
    if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...kinder);
  return e;
}
const fest = (platz) => pultFixedPlaces.includes(platz);

// The head of a place: MINI key, text, hint and the type keys (a place of a fixed kind shows no choice).
export function baueKopf(doc, platz) {
  const typen = typenVon(platz);
  const wahl = typen.length === 0 ? null : el(doc, 'div', { class: 'platzwahl chip-gruppe', role: 'group', 'aria-label': `Type of place ${pultPlaceIds[platz - 1]}` },
    [...typen.map((t) => el(doc, 'button', { 'data-platz-typ': t, class: 'chip', title: TYP_KNOPF[t][1](platz), text: TYP_KNOPF[t][0] })),
      // narrow screens (page_build.css): only the active type shows, this key opens the others
      el(doc, 'button', { 'data-platz-menu': true, class: 'chip platzwahl-auf', 'aria-expanded': 'false', 'aria-label': `All types of place ${pultPlaceIds[platz - 1]}`, title: 'All types of this place', text: '▾' })]);
  // the swap key: the partner of this place (the same field of the other bank) takes its field (bank_switch.js)
  const partner = partnerVon(SEITE, platz);
  const tausch = partner === null ? null : el(doc, 'button', { class: 'platztausch tb tb-klein', 'data-platz-tausch': platz,
    title: `Show place ${pultPlaceIds[partner - 1]} in this field`, text: `⇄ ${pultPlaceIds[partner - 1]}` });
  const kopf = el(doc, 'div', { class: 'platzkopf', 'data-platz-kopf': platz }, [
    el(doc, 'button', { class: 'platzmini tb tb-klein', 'data-platz-mini': true, hidden: true, text: 'MINI' }),
    el(doc, 'span', { class: 'platztext', 'data-platz-text': true }),
    el(doc, 'span', { class: 'platzhinweis', 'data-platz-hinweis': true, role: 'status' }),
    // GRAB (grab.js): shown while the place holds something that can sound (slots_view.js)
    el(doc, 'button', { class: 'platzgrab tb tb-klein', 'data-platz-grab': platz, hidden: true, text: 'GRAB',
      title: `Grab 1, 2 or 4 bars of place ${pultPlaceIds[platz - 1]} as a break track in a groove box` }),
    ...(tausch ? [tausch] : []),
    el(doc, 'button', { class: 'platzfenster-auf tb tb-klein', 'data-platz-fenster': pultPlaceIds[platz - 1], text: 'WINDOW ↗',
      title: `Open place ${pultPlaceIds[platz - 1]} in its own window` }),
    ...(wahl ? [wahl] : [])]);
  kopf.style.setProperty('--farbe', platzFarbe(SEITE, platz));
  return kopf;
}

// The body of an empty place: a dashed box that keeps the row of the place and names what its type keys offer (slots_view.js shows it).
function baueLeerFeld(doc, platz) {
  const worte = typenVon(platz).filter((t) => t !== 'leer').map((t) => PLATZ_WORT[t]).join(', ');
  const feld = el(doc, 'section', { class: 'platzleer', 'data-platz-leer': platz, hidden: true, 'aria-label': `Place ${pultPlaceIds[platz - 1]} is empty` },
    [el(doc, 'div', { class: 'platzleer-rahmen' }, [el(doc, 'b', { text: 'EMPTY' }), el(doc, 'span', { text: `pick a type above: ${worte}` })])]);
  feld.style.setProperty('--farbe', platzFarbe(SEITE, platz));
  return feld;
}

// A channel strip shell: baueZug of deck_view.js fills it from the template.
export function baueZugHuelle(doc, platz) {
  const z = el(doc, 'div', { class: 'zug', 'data-kanalzug': pultContainerPfad[platz - 1] }, [el(doc, 'div', { class: 'zugname', text: pultPlaceIds[platz - 1] }),
    // tweak and snap back (snap_back.js): only the strips of the places have the key, not the stream strips of the Strudel module
    el(doc, 'button', { class: 'snaphalt tb tb-klein', 'data-snap-hold': true, 'aria-pressed': 'false', text: '↺ HOLD',
      title: 'Snap back: hold it down (or tap, it stays lit), turn anything on this place, let go (or tap again): it all glides back on the next beat. Two quick taps to let go keep the new sound.' })]);
  if (pultPlaceKinds[platz - 1] === 'deck') z.dataset.deck = String(pultContainerPlayer[platz - 1]);
  z.style.setProperty('--farbe', platzFarbe(SEITE, platz));
  return z;
}
// The strip of a bus in the player band: PFL, fader, level meter and value on the bus rows (app.js binds them like every handle of the page).
function baueBusZug(doc, pfad) {
  return el(doc, 'div', { class: 'zug bus', 'data-kanalzug': pfad }, [
    el(doc, 'div', { class: 'zugname', text: BUS_WORT(pfad) }),
    el(doc, 'button', { class: 'pfl schalter tb tb-pfl', 'data-pfad': `${pfad}/pfl`, title: 'Pre-fader listen: send this bus to the headphones', text: 'PFL' }),
    el(doc, 'div', { class: 'regler senkrecht', 'data-griff': 'fader', 'data-pfad': `${pfad}/fader`, role: 'slider', tabindex: '0', 'aria-label': `${BUS_WORT(pfad)} level` },
      [el(doc, 'div', { class: 'bahn' }, [el(doc, 'div', { class: 'kappe' })])]),
    el(doc, 'div', { class: 'meter senkrecht', 'data-kanal': pfad }, [el(doc, 'i')]),
    el(doc, 'output', { class: 'faderwert', 'data-wert': `${pfad}/fader`, text: '–' })]);
}

function baueBankZeile(doc, m, auswahl) {
  const tasten = el(doc, 'div', { class: 'chip-gruppe', role: 'group', 'aria-label': 'Places shown in the fields' }, banksTasten(m, auswahl).map((k) =>
    el(doc, 'button', { class: 'chip', 'data-bank-taste': k.bank, text: k.text })));
  return el(doc, 'div', { class: 'bankzeile', id: 'bankzeile' }, [el(doc, 'label', { text: 'PLACES' }), tasten, el(doc, 'span', { class: 'bankandere', 'data-bank-andere': true }, [])]);
}

function baueBand(doc, m) {
  const plaetze = bandPlaetze(m);
  // the player builds its own head (loopdeck/view.js); a place of a fixed kind has no place head
  const spieler = el(doc, 'section', { id: 'loop-player', class: 'deckflaeche', 'aria-label': 'Loop player' }, [el(doc, 'div', { class: 'loopdeck', 'data-player': '1' })]);
  spieler.style.setProperty('--farbe', platzFarbe(SEITE, plaetze[0]));
  const zuege = plaetze.map((p) => baueZugHuelle(doc, p));
  const busse = el(doc, 'div', { class: 'busband' }, pultBusPfad.map((pfad) => baueBusZug(doc, pfad)));
  return el(doc, 'section', { class: 'playerband', id: 'playerband' }, [spieler, ...zuege, busse]);
}

// The layout of the shown fields (`auswahl`: a bank index or one place per field): heads, strips and the bank row. Attributes and custom properties only,
// no node moves (a drag may be running).
export function legeAn(doc, m, auswahl) {
  const pult = doc.querySelector('#pult');
  if (!pult) return;
  const z = seitenZeilen(m);
  pult.style.setProperty('--versatz', String(z.versatz));
  pult.style.setProperty('--pult-zeilen', z.vorlage);
  for (const [i, pfad] of pultContainerPfad.entries()) {
    const platz = i + 1;
    if (fest(platz)) continue;
    const feld = feldVonPlatz(m, auswahl, platz);
    for (const knoten of [doc.querySelector(`.zug[data-kanalzug="${pfad}"]`), doc.querySelector(`.platzkopf[data-platz-kopf="${platz}"]`)]) {
      if (!knoten) continue;
      knoten.hidden = !feld;
      knoten.classList.toggle('bank-aus', !feld);
    }
    const zug = doc.querySelector(`.zug[data-kanalzug="${pfad}"]`);
    if (zug && feld) {
      zug.dataset.mixZeile = String(feld.row);
      zug.dataset.mixSpalte = String(feld.strip.column);
      zug.style.setProperty('--feld-zeile', String(feld.row));
      zug.style.setProperty('--feld-spalte', String(feld.strip.column));
    }
  }
  const reihen = [...new Set(m.fields.map((f) => f.row))];   // the middle column: the master beside the first field row, beat FX and COLOR beside the last
  for (const [wahl, row] of [['#mischer .mitte', reihen[0]], ['#fxmitte', reihen[reihen.length - 1]]]) {
    const knoten = doc.querySelector(wahl);
    if (!knoten) continue;
    knoten.dataset.mixZeile = String(row);
    knoten.dataset.mixSpalte = String(MITTE_SPALTE);
    knoten.style.setProperty('--feld-zeile', String(row));
    knoten.style.setProperty('--feld-spalte', String(MITTE_SPALTE));
  }
  const tasten = banksTasten(m, auswahl);
  for (const t of doc.querySelectorAll('[data-bank-taste]')) {
    const an = tasten[Number(t.dataset.bankTaste)]?.an === true;
    t.classList.toggle('an', an);
    t.setAttribute('aria-pressed', String(an));
  }
  const andere = doc.querySelector('[data-bank-andere]');
  if (andere) {
    andere.replaceChildren(el(doc, 'label', { text: 'NOT SHOWN' }), ...chipsVersteckt(m, auswahl).map((c) => {
      // letter, type and level of a place that is not shown; slots_view.js writes the type of the live project, the level events drive the meter
      const b = el(doc, 'button', { class: 'bankchip', 'data-bank-chip': c.platz, draggable: 'true', title: `Show place ${c.id}: click, or drag it onto a field` }, [
        el(doc, 'b', { text: c.id }), el(doc, 'span', { 'data-bank-typ': true, text: PLATZ_WORT.leer }),
        el(doc, 'div', { class: 'meter waagrecht einfarbig', 'data-kanal': pultContainerPfad[c.platz - 1] }, [el(doc, 'i')])]);
      b.style.setProperty('--farbe', c.farbe);
      return b;
    }));
  }
}

// The type menu of a narrow head: the key opens the types of its place, any other click and Escape close it. Attributes and classes only.
export function bindeTypMenue(doc) {
  const zu = (ausser) => {
    for (const w of doc.querySelectorAll('.platzwahl.offen')) if (w !== ausser) { w.classList.remove('offen'); w.querySelector('[data-platz-menu]')?.setAttribute('aria-expanded', 'false'); }
  };
  doc.addEventListener('click', (e) => {
    const t = e.target?.closest?.('[data-platz-menu]'), wahl = t?.closest('.platzwahl');
    zu(wahl);
    if (wahl) t.setAttribute('aria-expanded', String(wahl.classList.toggle('offen')));
  });
  doc.addEventListener('keydown', (e) => { if (e.key === 'Escape') zu(null); });
}

// Below this height of the place grid (px) the player band takes its flat form (page_build.css .band-flach): the two field rows keep the height of
// their strips and give away empty space first, the band before them. The library open on a 1440 px screen is below it.
export const BAND_FLACH_UNTER = 1100;
function beobachteHoehe(doc, pult) {
  const R = doc.defaultView?.ResizeObserver;
  if (!R) return;
  new R(([e]) => {   // a class only: no node moves (a drag may be running); height 0 is a hidden grid (another view)
    const h = e.contentRect.height;
    if (h > 0) pult.classList.toggle('band-flach', h < BAND_FLACH_UNTER);
  }).observe(pult);
}

// Builds everything once; `doc` is the page. Returns nothing: the nodes are in the page.
export function baueSeite(doc = document, m = SEITE, auswahl = 0) {
  const pult = doc.querySelector('#pult');
  if (!pult) return;
  const platzNummern = pultPlaceKinds.map((_k, i) => i + 1).filter((p) => !fest(p));
  const erster = pult.querySelector('#deck-c') ?? pult.firstElementChild;
  for (const n of pultPlayerNumbers) {   // the bodies of the players: any place with a player may show a track
    const platz = pultContainerPlayer.indexOf(n) + 1;
    const d = el(doc, 'section', { class: 'deck', 'data-deck': n, 'data-platz-body': 'track', hidden: true });
    d.style.setProperty('--farbe', platzKoerperFarbe(m, platz));
    pult.insertBefore(d, erster);
  }
  const oben = doc.querySelector('#mischer'), unten = doc.querySelector('#mischer-unten');
  for (const platz of platzNummern) {   // the strips: the row of a place in its own bank says whether it sits above or below the middle column
    const zug = baueZugHuelle(doc, platz);
    const f = m.fields[m.banks.find((b) => b.includes(platz)).indexOf(platz)];
    if (f.row === 1 && oben) oben.insertBefore(zug, f.side === 'l' ? oben.querySelector('.mitte') : oben.querySelector('.xfader'));
    else (unten ?? oben)?.append(zug);
  }
  for (const platz of platzNummern) {   // a head sits in the side column of its field at once; slots_view.js orders head and body after /lage
    const kopf = baueKopf(doc, platz), feld = feldVonPlatz(m, auswahl, platz);
    ((feld && doc.querySelector(`.seitenspalte[data-seite="${feld.side}"]`)) || pult).append(kopf, baueLeerFeld(doc, platz));
  }
  const bandKnoten = m.band.length ? baueBand(doc, m) : null;
  if (m.banks.length > 1) {
    const zeile = baueBankZeile(doc, m, auswahl);
    const live = pult.querySelector('#live-zu');
    pult.insertBefore(zeile, live ? live.nextElementSibling : pult.firstElementChild);
  }
  if (bandKnoten) { pult.append(bandKnoten); beobachteHoehe(doc, pult); }
  const ziel = doc.querySelector('#colorziel');
  if (ziel) {
    ziel.replaceChildren(el(doc, 'option', { value: '', text: 'ALL' }),
      ...pultContainerPfad.map((pfad, i) => el(doc, 'option', { value: pfad, text: pultPlaceIds[i] })),
      ...pultBusPfad.map((pfad) => el(doc, 'option', { value: pfad, text: BUS_WORT(pfad) })));
  }
  legeAn(doc, m, auswahl);
}
