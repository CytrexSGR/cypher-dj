// The LOOP -> 1 2 3 4 row of the SEQ deck head (spec 2026-12-04-seq-strudel-loop-export): one pass of the deck is rendered offline and lands in
// track 1..4 of the target loop deck. The row looks like the one of the track decks (class nachbox, same target toggle).
import { el } from './page_state.js';
import { beiExportAenderung, exportBusy, exportZiel, exportiereVonSeq, loopdeckAnzahl, sorgeFuerStand, wechsleExportDeck } from './loopdeck/view.js';

export function baueSeqExport(n) {
  const zeile = el('div', 'sq-nach nachzeile');
  const wahl = el('button', '', 'LOOP 1');
  wahl.type = 'button'; wahl.dataset.nachdeck = ''; wahl.hidden = true;
  wahl.title = 'Target loop deck of the export (click to switch)';
  wahl.addEventListener('click', wechsleExportDeck);
  const tasten = [1, 2, 3, 4].map((s) => {
    const b = el('button', '', String(s));
    b.type = 'button'; b.dataset.seqnach = String(s);
    b.addEventListener('click', async () => {
      if (b.disabled || exportBusy(`seq${n}`)) return;
      b.textContent = 'rendering…';
      try { await exportiereVonSeq(n, s); } finally { b.textContent = String(s); }
    });
    return b;
  });
  const zeige = () => {
    const laeuft = exportBusy(`seq${n}`), ziel = exportZiel().deck;
    wahl.hidden = loopdeckAnzahl() < 2; wahl.textContent = `LOOP ${ziel}`;
    for (const b of tasten) {
      b.disabled = laeuft;
      b.title = laeuft ? 'Rendering ...'
        : `Render one pass of this deck into track ${b.dataset.seqnach} of loop deck L${ziel} (the selected cell, else the first empty one)`;
    }
  };
  zeile.append(el('label', 'nachbox', 'LOOP →'), wahl, ...tasten);
  beiExportAenderung(zeige);
  sorgeFuerStand();
  zeige();
  return zeile;
}
