// The page model of the DJ view (plan U2): which fields the place grid has, which places form a bank, which place each field shows (a bank or a
// free mix), the partner of a place, the chips of the hidden places, the player band, the colour of each place and its body, the side columns.
// Pure: no DOM, the pult table is an argument (the page passes its pult.js, a test passes the table of another source). Nothing here names a
// place or counts places; the table says.
import * as tabelleHeute from './pult.js';

// The page grid of the DJ view has five columns (side column, strip, middle, strip, side column) and the rows toolbar, head 1, body 1, head 2, body 2,
// foot. A field is one cell of it per side and row; the strip of a place stands beside its head and body.
const SEITEN_SPALTE = { l: 1, r: 5 };
const ZUG_SPALTE = { l: 2, r: 4 };
export const MITTE_SPALTE = 3;   // the middle column (master above, beat FX and COLOR below) sits between the strip columns
const ERSTE_ZEILE = 2;   // the grid row of the first head

export function seitenModell(tabelle = tabelleHeute) {
  const felder = tabelle.pultPageFields.map((f, i) => {
    const kopf = ERSTE_ZEILE + 2 * (f.row - 1);
    return { nr: i + 1, side: f.side, row: f.row,
      head: { column: SEITEN_SPALTE[f.side], row: kopf }, body: { column: SEITEN_SPALTE[f.side], row: kopf + 1 },
      strip: { column: ZUG_SPALTE[f.side], row: kopf, span: 2 } };
  });
  return { fields: felder, banks: tabelle.pultPageBanks.map((b) => [...b]), band: [...tabelle.pultPlayerBand],
    ids: [...tabelle.pultPlaceIds], colours: [...tabelle.pultPlaceColour], bodyColours: [...tabelle.pultPlaceBodyColour] };
}

// The bank to show for a stored key (a string of the bank index, or null): the stored one when it exists, else the first.
export function gewaehlteBank(m, gespeichert) {
  const n = typeof gespeichert === 'string' && /^(0|[1-9][0-9]*)$/.test(gespeichert) ? Number(gespeichert) : 0;
  return n < m.banks.length ? n : 0;
}

// What the fields show (`auswahl`): a bank by its index, or a free choice with one place per field (null: the field is empty).
export function platzeImFeld(m, auswahl) { return Array.isArray(auswahl) ? auswahl : m.banks[auswahl] ?? []; }
export function feldVonPlatz(m, auswahl, platz) {
  const i = platzeImFeld(m, auswahl).indexOf(platz);
  return i < 0 ? null : m.fields[i] ?? null;
}

export const bankVon = (m, platz) => m.banks.findIndex((b) => b.includes(platz));
// The partner of a place: the same field of the next bank (the first after the last), null without a second bank.
export function partnerVon(m, platz) {
  const b = bankVon(m, platz);
  return b < 0 || m.banks.length < 2 ? null : m.banks[(b + 1) % m.banks.length][m.banks[b].indexOf(platz)] ?? null;
}
// The field (index) a called place goes to: the one it is in, else the one its partner is in, else its own field in its bank.
export function zielFeld(m, gezeigt, platz) {
  for (const p of [platz, partnerVon(m, platz)]) if (p !== null && gezeigt.includes(p)) return gezeigt.indexOf(p);
  const b = bankVon(m, platz);
  return b < 0 ? -1 : m.banks[b].indexOf(platz);
}
// The fields after `platz` went into field `feld`. A place that was shown elsewhere changes places with the one in `feld`: no place shows twice.
export function belege(gezeigt, feld, platz) {
  const neu = [...gezeigt], alt = neu.indexOf(platz);
  if (alt >= 0) neu[alt] = neu[feld];
  neu[feld] = platz;
  return neu;
}
// The fields for the stored texts of this browser: the free choice when it is whole, else the bank stored before there were free fields.
export function gewaehlteFelder(m, gespeichert, alteBank) {
  let f = null;
  try { f = JSON.parse(gespeichert ?? 'null'); } catch { /* not a choice */ }
  const ganz = Array.isArray(f) && f.length === m.fields.length && new Set(f).size === f.length && f.every((p) => bankVon(m, p) >= 0);
  return [...(ganz ? f : m.banks[gewaehlteBank(m, alteBank)])];
}

// The places of one side column, top place first: { l: [...], r: [...] }.
export function seitenSpalten(m, auswahl) {
  const out = {};
  for (const f of m.fields) out[f.side] ??= [];
  platzeImFeld(m, auswahl).forEach((p, i) => { const f = m.fields[i]; if (f && p !== null) out[f.side].push({ row: f.row, p }); });
  return Object.fromEntries(Object.entries(out).map(([s, l]) => [s, l.sort((a, b) => a.row - b.row).map((x) => x.p)]));
}

// One chip per place that is not shown, bank by bank: { platz, id, farbe, bank }.
export function chipsVersteckt(m, auswahl) {
  const gezeigt = platzeImFeld(m, auswahl);
  return m.banks.flatMap((b, i) => b.filter((p) => !gezeigt.includes(p)).map((platz) => ({ platz, id: m.ids[platz - 1], farbe: platzFarbe(m, platz), bank: i })));
}

// The keys of the bank row: the first and the last place of each bank ("A - D"), `an` while the fields show exactly that bank.
export function banksTasten(m, auswahl) {
  const gezeigt = platzeImFeld(m, auswahl);
  return m.banks.map((b, i) => ({ bank: i, an: b.every((p, k) => gezeigt[k] === p),
    text: b.length > 1 ? `${m.ids[b[0] - 1]} - ${m.ids[b[b.length - 1] - 1]}` : m.ids[b[0] - 1] }));
}

export const bandPlaetze = (m) => [...m.band];
export const platzFarbe = (m, platz) => m.colours[platz - 1] ?? null;
export const platzKoerperFarbe = (m, platz) => m.bodyColours[platz - 1] ?? null;

// The page model of this page (pult.js of the page), and the rows of the page grid that follow from it: a bank row above the first head when
// there is more than one bank, a band row under the crossfader row when the table has a loops place.
export const SEITE = seitenModell();
const FELD_ZEILE = 'minmax(var(--feld-min, 0px), var(--feld-max, 1fr))';   // the body row of a field; page_build.css bounds it on short and narrow screens
const ZEILEN_FELDER = `auto auto ${FELD_ZEILE} auto ${FELD_ZEILE} auto`;   // toolbar notice, head, body, head, body, foot (crossfader)
export function seitenZeilen(m) {
  const bankzeile = m.banks.length > 1, band = m.band.length > 0;
  return { versatz: bankzeile ? 1 : 0, bankzeile, band,
    vorlage: [ZEILEN_FELDER.replace('auto ', bankzeile ? 'auto auto ' : 'auto '), band ? 'var(--band-hoehe)' : null].filter(Boolean).join(' ') };
}
