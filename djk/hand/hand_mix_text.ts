// The text of the FIND MIX answer (tool mix_runde), taken out of hand_proj.ts.
import type { Json } from './hand_core.ts';

// FIND MIX: the answer of `start` as lines, one per place, closed by one line that tells the assistant what to do next
interface MixPlatzZeile { platz?: string; text?: string; wort?: string; staerke?: number; hoerbar?: boolean; pegel_db?: number; gemessen?: boolean;
  abgelehnt?: { grund?: string; text?: string } }
export function mixText(j: Json): string {
  const plaetze = Array.isArray(j.plaetze) ? (j.plaetze as MixPlatzZeile[]) : [];
  const db = (x: number | undefined): string => `${(x ?? 0) >= 0 ? '+' : ''}${(x ?? 0).toFixed(1)} dB`;
  const zeile = (q: MixPlatzZeile): string => {
    if (q.abgelehnt) return `${q.platz}  refused: ${q.abgelehnt.grund} · ${q.abgelehnt.text}`;
    if (q.platz === 'A') return `A  ${q.text}`;
    if (q.gemessen === false) return `${q.platz}  ${q.text} · not measured yet`;
    return `${q.platz}  ${q.text} · ${q.wort || 'no clear word'} · strength ${(q.staerke ?? 0).toFixed(1)}${q.hoerbar === false ? ' · not audible' : ''} · ${db(q.pegel_db)}`;
  };
  const kopf = `runde ${String(j.runde)} · ${String(j.zustand)}${j.zustand === 'misst' ? ' (still measuring, call lage to wait further)' : ''}`
    + `${j.zustand === 'fehler' ? ` · ${String(j.fehler ?? '')} ${String(j.text ?? '')}`.trimEnd() : ''}`;
  return [kopf, ...plaetze.map(zeile),
    'Next: tell the human in one sentence what the places are, let them switch with keys 1 to 4 in the FIND MIX window (or switch for them with hoeren), and pick only what the human chose.',
  ].join('\n');
}
