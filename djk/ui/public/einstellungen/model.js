// Settings page, pure part (settings plan task 11, spec section 6): grouping, widget kinds, what one row shows, the pending bar, the value sent.
// No DOM here; einstellungen.js builds the page from these results.

/** The groups the page shows, in this order. `entwicklung` is never shown. */
export const GRUPPEN_REIHE = ['orte', 'bibliothek', 'audio', 'leistung', 'programme', 'controller', 'sendung', 'zugriff'];   // `bausteine` is not here: the building blocks section shows each autostart switch next to its block
export const GRUPPEN_TITEL = {
  orte: 'Places', bibliothek: 'Library', audio: 'Audio', leistung: 'Performance', programme: 'Programs', controller: 'Controllers',
  sendung: 'Broadcast', zugriff: 'Access',
};

/** Sections for the page: visible entries by group in group order; `experte` entries only when asked; `intern` and unknown groups never; empty groups vanish. */
export function abschnitte(eintraege, experte) {
  const sichtbar = (x) => x.sicht === 'nutzer' || (experte && x.sicht === 'experte');
  const aus = [];
  for (const gruppe of GRUPPEN_REIHE) {
    const liste = (eintraege ?? []).filter((x) => x.gruppe === gruppe && sichtbar(x));
    if (liste.length) aus.push({ gruppe, titel: GRUPPEN_TITEL[gruppe] ?? gruppe, eintraege: liste });
  }
  return aus;
}

const WIDGET = { ordner: 'pfad', datei: 'pfad', programm: 'pfad', ganzzahl: 'zahl', zahl: 'zahl', schalter: 'schalter', auswahl: 'auswahl', text: 'text', geheim: 'geheim', senke: 'senke', headphones: 'headphones' };
/** The headphone choices as the page offers them. The front pair of the output the speakers play on (the chosen audio output, else the system default)
 *  cannot be chosen: the start would refuse it. The same holds for a device the server marks as unusable. */
export function headphoneChoices(choices, outputs, chosenOutput) {
  const speakers = chosenOutput || outputs.find((k) => k.standard)?.name;
  return choices.map((k) => (k.name === speakers ? { name: k.name, titel: `${k.titel} (the audio output plays here)`, disabled: true }
    : { name: k.name, titel: k.titel, disabled: Boolean(k.unusable) }));
}

/** The widget kind of a typ: one per typ, nothing per setting. */
export const widgetArt = (typ) => WIDGET[typ] ?? 'text';

/** How a row is drawn: an editor link, a read-only derived value, a locked value, or the widget of its typ. */
export function zeilenArt(x) {
  if (x.speicher?.art === 'editor') return 'editor';
  if (x.speicher?.art === 'abgeleitet') return 'abgeleitet';
  if (x.gesperrt) return 'gesperrt';
  return widgetArt(x.typ);
}

const QUELLE = { vorgabe: 'default', datei: 'file', umgebung: 'environment' };
export const quelleText = (q) => QUELLE[q] ?? String(q);

/** Everything one row needs, without the server's other fields. A secret never carries its value: only whether one is set. */
export function feldModell(x) {
  const geheim = x.typ === 'geheim';
  const wert = x.wert ?? null;
  return {
    id: x.id, titel: x.titel, hilfe: x.hilfe, typ: x.typ,
    art: zeilenArt(x),
    wert: geheim ? null : wert,
    // text boxes: an unset value stays an empty box showing the default as grey placeholder (the default may hold placeholders like {HOME})
    feldWert: geheim || x.quelle === 'vorgabe' ? '' : (wert ?? ''),
    platzhalter: geheim ? '' : (x.quelle === 'vorgabe' && x.vorgabe_anzeige != null ? String(x.vorgabe_anzeige) : (wert ?? (x.vorgabe === null || x.vorgabe === undefined ? '' : String(x.vorgabe)))),
    zeigeQuelle: x.speicher?.art !== 'editor' && x.speicher?.art !== 'abgeleitet',
    gesetzt: geheim ? wert !== null : wert !== null && wert !== '',
    an: x.typ === 'schalter' && ['1', 'true', 'on', 'yes'].includes(String(wert).toLowerCase()),
    pfadArt: x.typ === 'ordner' || x.typ === 'datei' || x.typ === 'programm' ? x.typ : null,
    werte: x.grenzen?.werte ?? [],
    min: x.grenzen?.min ?? null, max: x.grenzen?.max ?? null,
    quelle: x.quelle, quelleText: quelleText(x.quelle),
    gesperrt: x.gesperrt ?? null, fehler: x.fehler ?? null, ausstehend: x.ausstehend ?? null,
    zuruecksetzbar: x.quelle === 'datei' && !x.gesperrt,
    route: x.speicher?.art === 'editor' ? x.speicher.route : null,
    von: x.speicher?.art === 'abgeleitet' ? x.speicher.von : null,
    vorgabe: x.vorgabe_anzeige ?? x.vorgabe ?? null,   // resolved by the server for this instance when it sends vorgabe_anzeige
  };
}

/** The text a PUT carries for a widget's raw value. */
export function sendeWert(x, roh) {
  if (x.typ === 'schalter') return roh ? '1' : '0';
  if (x.typ === 'ganzzahl' || x.typ === 'zahl') return String(roh).trim();
  return String(roh);
}

/** The pending bar: null when nothing waits, else its text, the count and whether Apply is off (with the reason while music sounds). */
export function balkenText(ausstehend, klingt, grund = 'music is playing: apply waits until it stops') {
  const seite = ausstehend?.neustart_seite?.length ?? 0, studio = ausstehend?.neustart_studio?.length ?? 0;
  if (seite + studio === 0) return null;
  const was = seite && studio ? 'the page and the studio' : studio ? 'the studio' : 'the page';
  return { text: `Takes effect after a restart of ${was}`, anzahl: seite + studio, aus: Boolean(klingt), grund: klingt ? grund : null };
}

const STUDIO = '../index.html';   // the studio page has no deep links: the text says where to click
const EDITOR = {
  '/sendung': { href: '../sendung/index.html', text: 'Open the Broadcast page' },
  '/quellen': { href: STUDIO, text: 'Open in the studio: Library, ADD FOLDER' },
  '/plugins/pfade': { href: STUDIO, text: 'Open in the studio: Library > Devices, ADD PLUGIN FOLDER' },
  '/geraete': { href: STUDIO, text: 'Open in the studio: PRODUCTION view, INPUTS' },
  '/kopplung': { href: STUDIO, text: 'Open in the studio: PAIR TABLET' },
  '/hand': { href: STUDIO, text: 'Open in the studio: PAIR TABLET, Agent keys' },
};
/** Where an `editor` entry is edited. Only the broadcast editor has a page of its own; the others live in the studio page, which cannot be opened at one editor. */
export const editorZiel = (route) => EDITOR[route] ?? { href: STUDIO, text: 'Open in the studio' };

/** The text of a failed answer: the server's text (with its detail), else the status. */
export function antwortText(j, code) {
  if (j?.text) return j.detail ? `${j.text}: ${j.detail}` : j.text;
  return code === 0 ? 'No connection to the studio' : `The request failed (${code})`;
}
