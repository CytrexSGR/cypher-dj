// Line editor for umgebung.env style files (settings plan D9). It reads the shell semantics of the lines it writes and of the usual
// hand-written forms (NAME=value, export NAME=value, single and double quotes) and rewrites only the lines of the one name it is asked
// about: comments, blank lines and unknown lines stay byte for byte. No expansion: `$HOME` in a value is data, not a variable.

/** A refusal with one of the reasons of the settings routes; callers map `grund` to the HTTP answer. */
export class WertFehler extends Error {
  grund: 'ungueltig' | 'ordner_fehlt' | 'nicht_beschreibbar';
  constructor(grund: 'ungueltig' | 'ordner_fehlt' | 'nicht_beschreibbar', detail: string) {
    super(detail);
    this.grund = grund;
  }
}

const ZEILE = /^\s*(export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s;
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Value of the right hand side of an assignment as bash would see it, without expansion. A line this cannot parse yields null. */
function wortWert(rest: string): { wert: string; ende: number } | null {
  let aus = '';
  let i = 0;
  while (i < rest.length) {
    const c = rest[i];
    if (c === ' ' || c === '\t') break; // the word ends; whatever follows (a comment or a command) is not part of the value
    if (c === '#' && i === 0) return { wert: aus, ende: 0 };
    if (c === "'") {
      const e = rest.indexOf("'", i + 1);
      if (e < 0) return null;
      aus += rest.slice(i + 1, e);
      i = e + 1;
    } else if (c === '"') {
      i++;
      let zu = false;
      while (i < rest.length) {
        const d = rest[i];
        if (d === '"') { zu = true; i++; break; }
        if (d === '\\' && i + 1 < rest.length && '"\\$`'.includes(rest[i + 1])) { aus += rest[i + 1]; i += 2; continue; }
        aus += d;
        i++;
      }
      if (!zu) return null;
    } else if (c === '\\') {
      if (i + 1 >= rest.length) return null;
      aus += rest[i + 1];
      i += 2;
    } else {
      aus += c;
      i++;
    }
  }
  return { wert: aus, ende: i };
}

function zeilenVon(text: string): string[] {
  return text === '' ? [] : text.split('\n');
}

/** NAME → value for every assignment line; for a repeated name the last one wins, as in bash. */
export function liesEnv(text: string): Map<string, string> {
  const m = new Map<string, string>();
  for (const z of zeilenVon(text)) {
    const t = ZEILE.exec(z.replace(/\r$/, ''));
    if (!t) continue;
    const w = wortWert(t[3]);
    if (w !== null) m.set(t[2], w.wert);
  }
  return m;
}

function anfuehren(wert: string): string {
  return '"' + wert.replace(/[\\"$`]/g, (c) => '\\' + c) + '"';
}

/** D9: set `name` to `wert` (the first line of the name gets it, later duplicates go) or, with null, remove every line of the name. */
export function setzeEnv(text: string, name: string, wert: string | null): string {
  if (!NAME.test(name)) throw new WertFehler('ungueltig', `bad variable name ${JSON.stringify(name)}`);
  if (wert !== null && /[\n\r\0]/.test(wert)) throw new WertFehler('ungueltig', 'a value must not contain a line break or NUL');
  const zeilen = zeilenVon(text);
  const aus: string[] = [];
  let gesetzt = false;
  for (const z of zeilen) {
    const t = ZEILE.exec(z.replace(/\r$/, ''));
    if (!t || t[2] !== name) { aus.push(z); continue; }
    const w = wortWert(t[3]);
    // an unclosed quote means a multi-line value: rewriting its first line would leave the rest as a broken line
    if (w === null) throw new WertFehler('ungueltig', `the existing line of ${name} is not a complete assignment (multi-line value); edit the file by hand`);
    if (wert === null || gesetzt) continue;
    // systemd ignores `export NAME=...` lines, so the prefix goes; a trailing comment of the line stays
    const rest = t[3].slice(w.ende);
    const komm = /^[ \t]*#/.test(rest) ? rest : '';
    aus.push(`${name}=${anfuehren(wert)}${komm}`);
    gesetzt = true;
  }
  if (wert !== null && !gesetzt) {
    if (aus.length && aus[aus.length - 1] === '') aus.pop(); // text ended with a newline: the split left an empty tail
    aus.push(`${name}=${anfuehren(wert)}`);
    return aus.join('\n') + '\n';
  }
  const r = aus.join('\n');
  // keep the final newline of the original text when anything is left
  return aus.length === 0 ? '' : (aus[aus.length - 1] === '' ? r : r + '\n');
}
