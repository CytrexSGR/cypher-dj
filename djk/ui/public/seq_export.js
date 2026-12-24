// The LOOP keys of the SEQ deck head (spec 2026-12-04-seq-strudel-loop-export, plan L-P5): one pass of the deck is rendered offline and lands in a track of
// the loop player, the one the target key shows (the same choice as the record control of the strip of this place, record_control.js).
import { el } from './page_state.js';
import { beiExportAenderung, exportBusy, exportiereVonSeq, sorgeFuerStand } from './loopdeck/view.js';
import { buildTargetKey, targetOf } from './record_control.js';

export function baueSeqExport(n) {
  const source = `container/${n}`;
  const zeile = el('div', 'sq-nach nachzeile');
  const ziel = buildTargetKey(source);
  const b = el('button', 'sq-export tb tb-klein', 'EXPORT');
  b.type = 'button'; b.dataset.seqexport = String(n);
  b.addEventListener('click', async () => {
    if (b.disabled || exportBusy(`seq${n}`)) return;
    b.textContent = 'rendering…';
    try { await exportiereVonSeq(n, targetOf(source)); } finally { b.textContent = 'EXPORT'; }
  });
  const zeige = () => {
    const laeuft = exportBusy(`seq${n}`);
    b.disabled = laeuft; ziel.draw();
    b.title = laeuft ? 'Rendering ...'
      : `Render one pass of this deck into track ${targetOf(source)} of the loop player (the selected cell when it lies there, else the first empty one)`;
  };
  zeile.append(el('label', 'nachbox', 'LOOP →'), ziel.node, b);
  beiExportAenderung(zeige);
  sorgeFuerStand();
  zeige();
  return zeile;
}
