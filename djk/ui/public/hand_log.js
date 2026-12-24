// Agent log panel: the button AGENT LOG in #cypher opens a popover with the last 50 lines of GET /hand/log (newest first). While open it refreshes every
// 2 s; closed, nothing is fetched. A 404 (route not there yet) shows one quiet line instead of an error.
import { placeNames } from './place_names.js';

const pad = (n) => String(n).padStart(2, '0');

/** One log line {t, id, name, werkzeug, aktion, ok, fehler?} -> { zeit: 'HH:MM:SS', schluessel, werkzeug, urteil, abgelehnt }. */
export function logZeile(z) {
  const d = new Date(Number(z?.t));
  const zeit = Number.isFinite(d.getTime()) ? `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` : '--:--:--';
  const abgelehnt = z?.ok === false;
  return {
    zeit,
    schluessel: z?.name ? String(z.name) : '-',
    werkzeug: [z?.werkzeug, z?.aktion].filter(Boolean).join(' ') || '-',
    urteil: abgelehnt ? `refused: ${z?.fehler ?? 'unknown'}` : 'allowed',
    abgelehnt,
  };
}

const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const HEAD = '<div class="hand-log-head"><b>AGENT LOG</b><span>What the agent called, newest first. The list holds still while you scroll.</span>'
  + '<button type="button" class="tb tb-klein" data-close title="Close (Esc)">CLOSE</button></div>';

/** Binds the button and the popover. holen(n) -> {code, j}; defaults to fetch. Returns { oeffne, schliesse }.
 *  The panel is a manual popover, so it lies in the top layer and no box of the page header cuts it off. */
export function bindeHandLog({ knopf, fenster, holen, takt = setInterval, stopp = clearInterval, doc = globalThis.document }) {
  const lade = holen ?? (async (n) => {
    const r = await fetch(`/hand/log?n=${n}`);
    return { code: r.status, j: await r.json().catch(() => ({})) };
  });
  let uhr = null, shown = '';
  const zeichne = (body) => {
    const html = HEAD + body;
    if (html === shown) return;
    shown = html;
    fenster.innerHTML = html;
  };
  const aktualisiere = async () => {
    if (fenster.scrollTop > 8) return;   // being read further down: nothing moves under the eyes
    let a;
    try { a = await lade(50); } catch { zeichne('<p class="hand-log-leer">Log not reachable.</p>'); return; }
    if (uhr === null) return;   // closed while the answer was on its way
    if (a.code === 404) { zeichne('<p class="hand-log-leer">No agent log on this server.</p>'); return; }
    if (a.code !== 200) { zeichne('<p class="hand-log-leer">Log not available.</p>'); return; }
    const zeilen = (Array.isArray(a.j?.zeilen) ? a.j.zeilen : []).slice().reverse().map(logZeile);
    zeichne(zeilen.length
      ? `<table class="hand-log-tab"><thead><tr><th>TIME</th><th>WHO</th><th>WHAT</th><th>RESULT</th></tr></thead><tbody>${zeilen.map((z) => `<tr${z.abgelehnt ? ' class="refused"' : ''}><td>${z.zeit}</td><td>${esc(z.schluessel)}</td>`
        + `<td>${esc(z.werkzeug)}</td><td>${esc(placeNames(z.urteil))}</td></tr>`).join('')}</tbody></table>`
      : '<p class="hand-log-leer">No agent calls yet.</p>');
  };
  const onKey = (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault(); e.stopPropagation();   // the log lies over everything, so Esc is its own while it is open
    schliesse();
  };
  const onPress = (e) => { if (!fenster.contains?.(e.target) && !knopf.contains?.(e.target)) schliesse(); };
  const oeffne = () => {
    if (uhr !== null) return;
    const below = knopf.getBoundingClientRect?.().bottom;   // under its key, which stays free to close it
    if (below > 0) fenster.style?.setProperty('--hand-log-top', `${Math.round(below) + 8}px`);
    fenster.hidden = false; fenster.showPopover?.();fenster.scrollTop = 0; knopf.setAttribute('aria-expanded', 'true');
    doc?.addEventListener('keydown', onKey, true);
    doc?.addEventListener('pointerdown', onPress, true);
    uhr = takt(aktualisiere, 2000);
    aktualisiere();
  };
  function schliesse() {
    if (uhr === null) return;
    stopp(uhr); uhr = null;
    doc?.removeEventListener('keydown', onKey, true);
    doc?.removeEventListener('pointerdown', onPress, true);
    fenster.hidePopover?.(); fenster.hidden = true; knopf.setAttribute('aria-expanded', 'false');
  }
  knopf.addEventListener('click', () => (uhr === null ? oeffne() : schliesse()));
  fenster.addEventListener('click', (e) => { if (e.target.closest?.('[data-close]')) schliesse(); });
  return { oeffne, schliesse };
}
