// The production sheet (project field `sheet`, command sheet_set, hand tool proj_sheet): the pass names, the pure text lines and the flag on the page. The AI
// player writes the sheet, the human reads it: one flag at the right end of the marker strip (where the comment flags are), a click lists the sheet, a click
// on a part jumps to its marker. Read only on the page. The pure helpers have no DOM; the server check (project/sheet.ts) reads the pass names from here.
import { oeffneMenue } from './context_menu.js';

/** The passes of a track, in order: pass n is SHEET_PASSES[n - 1]. */
export const SHEET_PASSES = ['skeleton', 'motif and harmony', 'arrangement', 'movement', 'emphasis', 'mix', 'master'];

/** The text of the flag. */
export const sheetFlag = (s) => `SHEET ${s.pass}/${SHEET_PASSES.length}`;

/** One line of a part: who leads, who supports, what lies under it, the wanted energy. */
export function sheetPartLine(t) {
  const out = [`${t.name}: lead ${t.lead}`];
  if (t.support?.length) out.push(`support ${t.support.join(', ')}`);
  if (t.bed?.length) out.push(`bed ${t.bed.join(', ')}`);
  const e = [t.level_db === undefined ? null : `level ${t.level_db} dB`, t.bright_db === undefined ? null : `bright ${t.bright_db} dB`].filter(Boolean);
  if (e.length) out.push(e.join(', '));
  return out.join(' · ');
}

/** The lines of the list behind the flag: {text, part?} (part = index of a part line). */
export function sheetLines(s) {
  const lines = [{ text: `${s.genre} · pass ${s.pass} of ${SHEET_PASSES.length}: ${SHEET_PASSES[s.pass - 1]}` }];
  if (s.reference) lines.push({ text: `Reference: ${s.reference}` });
  (s.parts ?? []).forEach((t, part) => lines.push({ text: sheetPartLine(t), part }));
  for (const o of s.open ?? []) lines.push({ text: `Open: ${o}` });
  for (const w of s.words ?? []) lines.push({ text: `You said: ${w}` });
  return lines;
}

/** DOM: the sheet flag in `leiste` (the marker strip). Shown only while the open project has a sheet. */
export function bindeSheet(ctx, leiste) {
  const { st } = ctx;
  let flag = null, shown = null;
  const sheet = () => (st.projekt && !st.projekt.live ? st.projekt.sheet ?? null : null);

  function list(ev) {
    const s = sheet();
    if (!s) return;
    const marker = st.projekt.marker ?? [];
    const points = sheetLines(s).map(({ text, part }) => (part === undefined || !marker[part]
      ? { gruppe: true, text }
      : { text, aktion: () => ctx.springeZu(marker[part].beat, { exakt: true }) }));
    oeffneMenue(points, ev.clientX, ev.clientY);
  }

  ctx.beimBild.push(() => {
    const s = sheet();
    const text = s ? sheetFlag(s) : null;
    if (text === shown) return;
    shown = text;
    if (!s) { flag?.remove(); flag = null; return; }
    if (!flag) {
      flag = document.createElement('button');
      flag.setAttribute('type', 'button'); flag.className = 'p-sheet'; flag.setAttribute('data-p', 'sheet');
      flag.title = 'Production sheet of this track';
      Object.assign(flag.style, { position: 'absolute', top: '0', right: '0', height: '15px', margin: '0', padding: '0 6px', fontSize: '10px', lineHeight: '14px',
        background: 'var(--panel)', color: 'inherit', cursor: 'pointer', border: '0', borderLeft: '1px solid var(--line)', zIndex: '3' });
      flag.addEventListener('click', list);
      flag.addEventListener('keyup', (e) => { if (e.key === ' ') e.preventDefault(); });
      flag.addEventListener('keydown', (e) => { if (e.key === ' ') e.preventDefault(); });   // Space belongs to the library preview
      leiste.append(flag);
    }
    flag.textContent = text;
  });
}
