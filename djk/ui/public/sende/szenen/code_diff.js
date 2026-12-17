// Pure helpers for the "code" scene: tokenizer (one kind letter per char),
// line/token diff of old vs new pattern text, and a typing plan over time.
// No DOM, no imports. Kind letters:
//   k plain/punctuation, f function name, M method name, n number,
//   s string delimiter/plain string text, m mini-notation operator,
//   w note name / word inside a string, v number inside a string, c comment

export const KIND_VAR = {
  k: '--text', f: '--d3', M: '--b', n: '--c', s: '--a',
  m: '--warn', w: '--gut', v: '--c', c: '--dim',
};

export const CPS = 40;          // typed characters per second
export const FADE_MS = 400;     // removed text fades out over this
export const TYPE_DELAY_MS = 300; // typing starts after this (removal is already running)

const isIdStart = (c) => /[A-Za-z_$]/.test(c);
const isId = (c) => /[A-Za-z0-9_$]/.test(c);
const isDigit = (c) => c >= '0' && c <= '9';

/** One kind letter per character of `text`. */
export function classify(text) {
  const n = text.length;
  const out = new Array(n).fill('k');
  let i = 0;
  while (i < n) {
    const c = text[i];
    if (c === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') out[i++] = 'c';
    } else if (c === '"' || c === "'" || c === '`') {
      out[i++] = 's';
      while (i < n && text[i] !== c) {
        if (text[i] === '\\' && i + 1 < n) { out[i++] = 's'; out[i++] = 's'; continue; }
        if (text[i] === '\n' && c !== '`') break;
        const ch = text[i];
        if (isIdStart(ch) || (isDigit(ch) && false)) {
          let j = i;
          while (j < n && (isId(text[j]) || text[j] === '#')) j++;
          // inside a string a word is a note name or sample/word
          for (let q = i; q < j; q++) out[q] = 'w';
          i = j;
        } else if (isDigit(ch) || (ch === '-' && isDigit(text[i + 1] || ''))) {
          let j = i + 1;
          while (j < n && (isDigit(text[j]) || text[j] === '.')) j++;
          for (let q = i; q < j; q++) out[q] = 'v';
          i = j;
        } else if ('<>[]{}~*/!@,:|?()%_=^-.'.includes(ch)) {
          out[i++] = 'm';
        } else out[i++] = 's';
      }
      if (i < n && text[i] === c) out[i++] = 's';
    } else if (isDigit(c) || (c === '.' && isDigit(text[i + 1] || '') && !isId(text[i - 1] || ' '))) {
      let j = i;
      while (j < n && (isDigit(text[j]) || text[j] === '.')) j++;
      for (let q = i; q < j; q++) out[q] = 'n';
      i = j;
    } else if (isIdStart(c)) {
      let j = i;
      while (j < n && isId(text[j])) j++;
      let k = j;
      while (k < n && (text[k] === ' ')) k++;
      const call = text[k] === '(';
      const method = text[i - 1] === '.';
      const kind = method ? (call ? 'M' : 'k') : (call ? 'f' : 'k');
      for (let q = i; q < j; q++) out[q] = kind;
      i = j;
    } else i++;
  }
  return out.join('');
}

/** Tokens for diffing: words, whitespace runs, single other chars. */
export function tokens(text) {
  return text.match(/[A-Za-z0-9_$#]+|[ \t]+|\n|[\s\S]/g) || [];
}

function lcsPairs(a, b) {
  // returns matched index pairs [[ia, ib], ...] ascending
  const n = a.length, m = b.length;
  const w = m + 1;
  const dp = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + j + 1] + 1
        : Math.max(dp[(i + 1) * w + j], dp[i * w + j + 1]);
    }
  }
  const pairs = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { pairs.push([i, j]); i++; j++; }
    else if (dp[(i + 1) * w + j] >= dp[i * w + j + 1]) i++;
    else j++;
  }
  return pairs;
}

function push(ops, op, text, kinds) {
  if (!text) return;
  const last = ops[ops.length - 1];
  if (last && last.op === op) { last.text += text; last.kinds += kinds; }
  else ops.push({ op, text, kinds });
}

/**
 * Diff old vs new. Returns ops in display order: [{op:'keep'|'add'|'del', text, kinds}].
 * Concatenating keep+add gives `neu`; keep+del gives `alt`.
 * Lines are matched first (LCS); within a changed block, lines are paired
 * by position and diffed by tokens.
 */
export function diffPlan(alt, neu) {
  alt = alt || ''; neu = neu || '';
  const ka = classify(alt), kn = classify(neu);
  const la = alt.split('\n'), ln = neu.split('\n');
  // char offsets of each line
  const offA = [], offN = [];
  let o = 0; for (const l of la) { offA.push(o); o += l.length + 1; }
  o = 0; for (const l of ln) { offN.push(o); o += l.length + 1; }
  const nlA = (i) => (i < la.length - 1 ? '\n' : '');
  const nlN = (i) => (i < ln.length - 1 ? '\n' : '');
  const lineA = (i) => la[i] + nlA(i);
  const lineN = (i) => ln[i] + nlN(i);
  const kA = (i) => ka.slice(offA[i], offA[i] + la[i].length + (i < la.length - 1 ? 1 : 0));
  const kN = (i) => kn.slice(offN[i], offN[i] + ln[i].length + (i < ln.length - 1 ? 1 : 0));

  const ops = [];
  const pairs = lcsPairs(la.map((_, i) => lineA(i)), ln.map((_, i) => lineN(i)));
  pairs.push([la.length, ln.length]);
  let ia = 0, ib = 0;
  for (const [pa, pb] of pairs) {
    const dels = [], adds = [];
    for (; ia < pa; ia++) dels.push(ia);
    for (; ib < pb; ib++) adds.push(ib);
    const both = Math.min(dels.length, adds.length);
    for (let q = 0; q < both; q++) tokenDiff(ops, dels[q], adds[q]);
    for (let q = both; q < dels.length; q++) push(ops, 'del', lineA(dels[q]), kA(dels[q]));
    for (let q = both; q < adds.length; q++) push(ops, 'add', lineN(adds[q]), kN(adds[q]));
    if (pa < la.length) { push(ops, 'keep', lineN(pb), kN(pb)); ia++; ib++; }
  }
  return ops;

  function tokenDiff(out, ai, bi) {
    const sa = lineA(ai), sb = lineN(bi);
    const ta = tokens(sa), tb = tokens(sb);
    const kaL = kA(ai), kbL = kN(bi);
    const pa = [0]; for (const t of ta) pa.push(pa[pa.length - 1] + t.length);
    const pb = [0]; for (const t of tb) pb.push(pb[pb.length - 1] + t.length);
    const m = lcsPairs(ta, tb);
    m.push([ta.length, tb.length]);
    let x = 0, y = 0;
    for (const [mx, my] of m) {
      if (mx > x) push(out, 'del', sa.slice(pa[x], pa[mx]), kaL.slice(pa[x], pa[mx]));
      if (my > y) push(out, 'add', sb.slice(pb[y], pb[my]), kbL.slice(pb[y], pb[my]));
      if (mx < ta.length) { push(out, 'keep', tb[my], kbL.slice(pb[my], pb[my + 1])); }
      x = mx + 1; y = my + 1;
    }
  }
}

export const textOf = (ops, ops2 = ['keep', 'add']) =>
  ops.filter((p) => ops2.includes(p.op)).map((p) => p.text).join('');

/** Total number of characters that get typed. */
export const addCount = (ops) => ops.reduce((s, p) => s + (p.op === 'add' ? p.text.length : 0), 0);

/** Total duration of the animation in ms. */
export function durationMs(ops, cps = CPS) {
  const n = addCount(ops);
  const hasDel = ops.some((p) => p.op === 'del');
  return Math.max(hasDel ? FADE_MS : 0, n ? TYPE_DELAY_MS * (hasDel ? 1 : 0) + (n / cps) * 1000 : 0);
}

/**
 * State at time t (ms since the plan started).
 * Returns per op: { shown: chars visible (adds: typed so far; keep: all; del: all),
 * alpha: 1 for keep/add, 1..0 for del (0 = gone) }, plus cursor
 * { op, at } = index of the op being typed and the char index in it (null if none typing),
 * and `done`.
 */
export function stateAt(ops, t, cps = CPS) {
  const hasDel = ops.some((p) => p.op === 'del');
  const start = hasDel ? TYPE_DELAY_MS : 0;
  let typed = Math.max(0, Math.floor(((t - start) / 1000) * cps));
  const total = addCount(ops);
  const out = [];
  let cursor = null;
  for (let i = 0; i < ops.length; i++) {
    const p = ops[i];
    if (p.op === 'keep') out.push({ shown: p.text.length, alpha: 1 });
    else if (p.op === 'del') out.push({ shown: p.text.length, alpha: Math.max(0, 1 - t / FADE_MS) });
    else {
      const s = Math.min(p.text.length, typed);
      typed -= s;
      out.push({ shown: s, alpha: 1 });
      if (s < p.text.length && cursor === null) cursor = { op: i, at: s };
    }
  }
  if (cursor === null && total > 0) {
    // all typed: cursor stays at the end of the last add
    for (let i = ops.length - 1; i >= 0; i--) if (ops[i].op === 'add') { cursor = { op: i, at: ops[i].text.length }; break; }
  }
  const done = t >= durationMs(ops, cps);
  return { parts: out, cursor, done };
}

/**
 * Line index (0-based) of the cursor in the displayed text, counting
 * removed text only while it is still visible (delGone=false).
 */
export function cursorLine(ops, cursor, delGone) {
  if (!cursor) return 0;
  let line = 0;
  for (let i = 0; i < ops.length; i++) {
    const p = ops[i];
    if (p.op === 'del' && delGone) continue;
    const upto = i === cursor.op ? cursor.at : p.text.length;
    for (let k = 0; k < upto; k++) if (p.text[k] === '\n') line++;
    if (i === cursor.op) break;
  }
  return line;
}

/** Number of displayed lines (new text only when delGone). */
export function lineCount(ops, delGone) {
  let n = 1;
  for (const p of ops) {
    if (p.op === 'del' && delGone) continue;
    for (const ch of p.text) if (ch === '\n') n++;
  }
  return n;
}

/** First and last line index (new text) touched by an add op. */
export function changedLines(ops) {
  let line = 0, first = -1, last = -1;
  for (const p of ops) {
    if (p.op === 'del') continue;
    if (p.op === 'add' && p.text.trim() !== '') {
      const lead = (p.text.slice(0, p.text.length - p.text.trimStart().length).match(/\n/g) || []).length;
      if (first < 0) first = line + lead;
      last = line + (p.text.trimEnd().match(/\n/g) || []).length;
    }
    for (const ch of p.text) if (ch === '\n') line++;
  }
  return first < 0 ? null : { first, last };
}

/**
 * Scroll offset in lines so the cursor line stays visible in `rows` visible lines,
 * given the current offset (hysteresis: only moves when the cursor leaves the window).
 */
export function scrollFor(cursorLn, rows, total, current) {
  const maxOff = Math.max(0, total - rows);
  let off = current;
  if (cursorLn < off) off = cursorLn - 1;
  else if (cursorLn > off + rows - 2) off = cursorLn - rows + 2;
  return Math.min(maxOff, Math.max(0, off));
}
