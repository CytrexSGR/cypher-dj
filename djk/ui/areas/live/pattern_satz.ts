// The sentence under a Strudel editor after a refused pattern (wave 19, S2). Plain text work on the pattern and on the checker's message:
// nothing is evaluated. "Line n:" stays. An unclosed quotation mark, an unbalanced bracket and a mini-notation parse error each get one
// sentence; every other message is returned unchanged.

type Lit = { q: string; von: number; ende: number | null };   // a quoted literal: index of the opening quote, index of the closing one (null: not closed)
type Klammer = { z: string; i: number };

const PAAR: Record<string, string> = { ')': '(', ']': '[', '}': '{' };

// One pass over the pattern: quoted literals, comments skipped, brackets outside quotes.
function lese(text: string): { lits: Lit[]; offen: Klammer[]; fremd: Klammer | null; falsch: { zu: Klammer; auf: Klammer } | null } {
  const lits: Lit[] = [], stapel: Klammer[] = [];
  let fremd: Klammer | null = null, falsch: { zu: Klammer; auf: Klammer } | null = null;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); if (e < 0) break; i = e + 1; continue; }
    if (c === '"' || c === "'" || c === '`') {
      const von = i;
      let j = i + 1;
      while (j < text.length && text[j] !== c && !(c !== '`' && text[j] === '\n')) j += text[j] === '\\' ? 2 : 1;
      if (j < text.length && text[j] === c) { lits.push({ q: c, von, ende: j }); i = j; } else { lits.push({ q: c, von, ende: null }); i = text.length; }
      continue;
    }
    if (c === '(' || c === '[' || c === '{') stapel.push({ z: c, i });
    else if (c === ')' || c === ']' || c === '}') {
      const auf = stapel.pop();
      if (!auf) { fremd ??= { z: c, i }; } else if (auf.z !== PAAR[c]) { falsch ??= { zu: { z: c, i }, auf }; }
    }
  }
  return { lits, offen: stapel, fremd, falsch };
}

// 1-based line and column of an index in the pattern.
function stelle(text: string, i: number): { zeile: number; spalte: number } {
  const davor = text.slice(0, i), zeile = davor.split('\n').length;
  return { zeile, spalte: i - (davor.lastIndexOf('\n') + 1) + 1 };
}
const wo = (text: string, i: number, n: number): string => {
  const s = stelle(text, i);
  return s.zeile === n ? `column ${s.spalte}` : `line ${s.zeile}, column ${s.spalte}`;
};

// The mini-notation brackets of a literal's content that are not closed or not opened.
const miniUnausgeglichen = (inhalt: string): boolean => {
  let t = 0;
  for (const c of inhalt) { if ('[<{('.includes(c)) t++; else if (']>})'.includes(c)) t--; if (t < 0) return true; }
  return t !== 0;
};

function miniSatz(text: string, n: number, gefunden: string): string {
  const ende = gefunden === '"' || gefunden === '';
  const { lits } = lese(text);
  const zu = lits.filter((l) => l.ende !== null && l.q !== "'");
  let ort: number | null = null;
  if (ende) {
    const l = zu.find((x) => miniUnausgeglichen(text.slice(x.von + 1, x.ende!))) ?? zu[0];
    if (l) ort = l.ende;
  } else {
    for (const l of zu) { const k = text.slice(l.von + 1, l.ende!).indexOf(gefunden); if (k >= 0) { ort = l.von + 1 + k; break; } }
  }
  const was = ende ? 'the end of the string' : `"${gefunden}"`;
  return `Line ${n}: mini-notation error: found ${was}${ort === null ? '' : ` at column ${stelle(text, ort).spalte}`}`;
}

/** `text` = the pattern as sent, `meldung` = the message of the checker ("Line n: ..."). Returns the sentence to show. */
export function musterSatz(text: string, meldung: string): string {
  const m = /^Line (\d+): ([\s\S]*)$/.exec(meldung);
  if (!m) return meldung;
  const n = Number(m[1]), rest = m[2];
  const mini = /^\[mini\] parse error at line \d+: [\s\S]* but (".*"|end of input) found\.?\s*$/.exec(rest);
  if (mini) {
    let g = '';
    try { g = mini[1] === 'end of input' ? '' : String(JSON.parse(mini[1])); } catch { g = mini[1].slice(1, -1); }
    return miniSatz(text, n, g);
  }
  if (!/^(Unterminated|Unexpected)/.test(rest)) return meldung;
  const l = lese(text);
  if (l.lits.some((x) => x.ende === null)) return `Line ${n}: a quotation mark is not closed`;
  if (l.falsch) return `Line ${n}: the bracket "${l.falsch.zu.z}" at ${wo(text, l.falsch.zu.i, n)} does not match the "${l.falsch.auf.z}" at ${wo(text, l.falsch.auf.i, n)}`;
  if (l.fremd) return `Line ${n}: the bracket "${l.fremd.z}" at ${wo(text, l.fremd.i, n)} closes nothing`;
  const o = l.offen[l.offen.length - 1];
  if (o) return `Line ${n}: the bracket "${o.z}" at ${wo(text, o.i, n)} is not closed`;
  return meldung;
}
