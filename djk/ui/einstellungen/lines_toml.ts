// Line editor for the flat kern.toml and leitstand.toml (settings plan, task 6): top-level `key = value` lines only. Tables, comments and
// unknown lines stay byte for byte; a repeated key collapses to its first line. Lines may end in CRLF (the CR is kept per line), and a value that
// runs over several lines (an array or a multi-line string) is one unit: replacing or removing the key takes all its lines, and its continuation
// lines are never read as keys or table headers.
import { WertFehler } from './lines_env.ts';

const SCHLUESSEL = /^[A-Za-z0-9_-]+$/;
const ZEILE = /^(\s*)([A-Za-z0-9_-]+)(\s*=\s*)(.*)$/;
const TABELLE = /^\s*\[/;

function wertVon(roh: string): string {
  const s = roh.trim();
  if (s.startsWith('"')) {
    let aus = '';
    for (let i = 1; i < s.length; i++) {
      const c = s[i];
      if (c === '"') return aus;
      if (c === '\\' && i + 1 < s.length) {
        const n = s[++i];
        if (n === 'u' && /^[0-9a-fA-F]{4}$/.test(s.slice(i + 1, i + 5))) { aus += String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16)); i += 4; } else aus += n === 'n' ? '\n' : n === 't' ? '\t' : n;
      } else aus += c;
    }
    return aus;
  }
  if (s.startsWith("'")) {
    const e = s.indexOf("'", 1);
    return e < 0 ? s.slice(1) : s.slice(1, e);
  }
  const h = s.indexOf('#');
  return (h >= 0 ? s.slice(0, h) : s).trim();
}

const rumpf = (z: string): string => (z.endsWith('\r') ? z.slice(0, -1) : z);

/** Scans one line of a value; returns the bracket depth change and the multi-line string delimiter still open at the end of the line (or ''). */
function abtasten(zeile: string, offen: string): { tiefe: number; offen: string } {
  let tiefe = 0, i = 0;
  while (i < zeile.length) {
    if (offen !== '') {
      const e = zeile.indexOf(offen, i);
      if (e < 0) return { tiefe, offen };
      if (offen === '"""') {   // a backslash before the quote escapes it
        let b = 0; for (let k = e - 1; k >= i && zeile[k] === '\\'; k--) b++;
        if (b % 2 === 1) { i = e + 1; continue; }
      }
      i = e + 3; offen = ''; continue;
    }
    const c = zeile[i];
    if (c === '#') break;
    if (zeile.startsWith('"""', i) || zeile.startsWith("'''", i)) { offen = zeile.slice(i, i + 3); i += 3; continue; }
    if (c === '"') { i++; while (i < zeile.length && zeile[i] !== '"') i += zeile[i] === '\\' ? 2 : 1; i++; continue; }
    if (c === "'") { const e = zeile.indexOf("'", i + 1); i = e < 0 ? zeile.length : e + 1; continue; }
    if (c === '[') tiefe++; else if (c === ']') tiefe--;
    i++;
  }
  return { tiefe, offen };
}

/** One top-level `key = value` entry: its lines von..bis (inclusive) and the match of its first line; t is null for any other line. */
interface Gruppe { von: number; bis: number; t: RegExpExecArray | null }

/** Splits the lines before the first table into entries. A value left open at the end of its line (an unclosed `[` or `"""`) takes the following lines;
 *  an entry that is never closed counts as one line, as before. `n` is the index of the first table header. */
function gruppiere(zeilen: string[]): { gruppen: Gruppe[]; n: number } {
  const gruppen: Gruppe[] = [];
  let i = 0;
  for (; i < zeilen.length; i++) {
    const z = rumpf(zeilen[i]);
    if (TABELLE.test(z)) break;
    const t = ZEILE.exec(z);
    let bis = i;
    if (t) {
      let a = abtasten(t[4], '');
      let tiefe = a.tiefe, offen = a.offen, j = i;
      while ((tiefe > 0 || offen !== '') && j + 1 < zeilen.length) {
        a = abtasten(rumpf(zeilen[++j]), offen); tiefe += a.tiefe; offen = a.offen;
      }
      if (tiefe <= 0 && offen === '') bis = j;
    }
    gruppen.push({ von: i, bis, t });
    i = bis;
  }
  return { gruppen, n: i };
}

/** A line without its trailing comment (a `#` outside quotes), trimmed. */
function ohneKommentar(z: string): string {
  let q = '';
  for (let i = 0; i < z.length; i++) {
    const c = z[i];
    if (q !== '') { if (q === '"' && c === '\\') i++; else if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '#') return z.slice(0, i).trim();
  }
  return z.trim();
}

/** The value text of an entry: its lines trimmed and joined for a multi-line value. */
function rohWert(zeilen: string[], g: Gruppe): string {
  if (g.t === null) return '';
  if (g.bis === g.von) return rumpf(g.t[4]);
  const teile = [ohneKommentar(rumpf(g.t[4]))];
  for (let k = g.von + 1; k <= g.bis; k++) teile.push(ohneKommentar(rumpf(zeilen[k])));
  return teile.filter((t) => t !== '').join(' ');
}

/** The part of a value text after the value itself, from the whitespace before an inline comment; '' when there is no comment. */
function kommentarRest(roh: string): string {
  let i = 0;
  if (roh.startsWith('"') || roh.startsWith("'")) {
    const q = roh[0];
    for (i = 1; i < roh.length; i++) {
      if (q === '"' && roh[i] === '\\') { i++; continue; }
      if (roh[i] === q) { i++; break; }
    }
    const r = roh.slice(i);
    return /^[ \t]*#/.test(r) ? r : '';
  }
  const h = roh.indexOf('#');
  if (h < 0) return '';
  const vor = roh.slice(0, h);
  return roh.slice(vor.trimEnd().length);
}

/** key → value for top-level lines; strings come back unquoted, numbers and bools as their text. */
export function liesToml(text: string): Map<string, string> {
  const m = new Map<string, string>();
  const zeilen = text === '' ? [] : text.split('\n');
  for (const g of gruppiere(zeilen).gruppen) if (g.t && !m.has(g.t[2])) m.set(g.t[2], wertVon(rohWert(zeilen, g)));
  return m;
}

function schreibweise(wert: string | number | boolean): string {
  if (typeof wert === 'boolean') return wert ? 'true' : 'false';
  if (typeof wert === 'number') {
    if (!Number.isFinite(wert)) throw new WertFehler('ungueltig', 'a number must be finite');
    return String(wert);
  }
  if (/[\n\r\0]/.test(wert)) throw new WertFehler('ungueltig', 'a value must not contain a line break or NUL');
  // TOML basic strings may not hold raw control characters: escape them as \uXXXX
  return '"' + wert.replace(/[\\"\x00-\x1f\x7f]/g, (c) => (c === '\\' || c === '"' ? '\\' + c : '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))) + '"';
}

export function setzeToml(text: string, schluessel: string, wert: string | number | boolean | null): string {
  if (!SCHLUESSEL.test(schluessel)) throw new WertFehler('ungueltig', `bad key ${JSON.stringify(schluessel)}`);
  const neuWert = wert === null ? null : schreibweise(wert);
  let zeilen = text === '' ? [] : text.split('\n');
  const endNl = zeilen.length > 0 && zeilen[zeilen.length - 1] === '';
  if (endNl) zeilen.pop();
  const { gruppen, n } = gruppiere(zeilen);
  const cr = zeilen.length > 0 && zeilen[0].endsWith('\r') ? '\r' : '';   // a new line follows the first line's ending
  const aus: string[] = [];
  let gesetzt = false;
  let letzteSchluessel = -1;
  for (const g of gruppen) {
    if (g.t && g.t[2] === schluessel) {
      if (neuWert === null || gesetzt) continue;
      aus.push(`${schluessel} = ${neuWert}${kommentarRest(rumpf(g.t[4]))}${zeilen[g.bis].endsWith('\r') ? '\r' : ''}`);
      gesetzt = true;
      letzteSchluessel = aus.length - 1;
      continue;
    }
    for (let k = g.von; k <= g.bis; k++) aus.push(zeilen[k]);
    if (g.t) letzteSchluessel = aus.length - 1;
  }
  for (let k = n; k < zeilen.length; k++) aus.push(zeilen[k]);
  if (neuWert !== null && !gesetzt) {
    const neu = `${schluessel} = ${neuWert}${cr}`;
    if (aus.length === 0) aus.push('version = 1', neu);
    else {
      const tab = aus.findIndex((z) => TABELLE.test(rumpf(z)));
      const bei = letzteSchluessel >= 0 ? letzteSchluessel + 1 : tab >= 0 ? tab : aus.length;
      aus.splice(bei, 0, neu);
    }
  }
  return aus.length === 0 ? '' : aus.join('\n') + '\n';
}
