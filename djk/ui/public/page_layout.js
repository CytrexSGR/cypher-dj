// The page model of the DJ view (plan U2): which fields the place grid has, which places form a bank, which bank is shown, in which field each
// place of the shown bank sits, the chips of the hidden banks, the player band, the colour of each place and its body, the side columns.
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

// The places of a bank by field, the field of a place in the shown bank (null when the bank does not show it).
export function platzeImFeld(m, bank) { return m.banks[bank] ?? []; }
export function feldVonPlatz(m, bank, platz) {
  const i = platzeImFeld(m, bank).indexOf(platz);
  return i < 0 ? null : m.fields[i] ?? null;
}

// The places of one side column of the shown bank, top place first: { l: [...], r: [...] }.
export function seitenSpalten(m, bank) {
  const out = {};
  for (const f of m.fields) out[f.side] ??= [];
  platzeImFeld(m, bank).forEach((p, i) => { const f = m.fields[i]; if (f) out[f.side].push({ row: f.row, p }); });
  return Object.fromEntries(Object.entries(out).map(([s, l]) => [s, l.sort((a, b) => a.row - b.row).map((x) => x.p)]));
}

// One chip per place of every bank that is not shown: { platz, id, farbe, bank }.
export function chipsVersteckt(m, bank) {
  return m.banks.flatMap((b, i) => (i === bank ? [] : b.map((platz) => ({ platz, id: m.ids[platz - 1], farbe: platzFarbe(m, platz), bank: i }))));
}

// The keys of the bank row: the first and the last place of each bank ("A - D"), `an` for the shown bank.
export function banksTasten(m, bank) {
  return m.banks.map((b, i) => ({ bank: i, an: i === bank,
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
