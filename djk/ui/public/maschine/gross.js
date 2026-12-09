// Machine pop-up: an overlay above the DJ view that shows ONE machine large: the full frame (bank, PLAY/STOP, grid, FILL, PERFORM, track select) and the
// face slot of the machine type. It shares the page state of the place (edit pattern, selected track) and its write chain with the compact frame, and
// reads the same stand and events. The nodes are built per open; closing removes them, the key listener and the hook of the place (nothing outlives it).
import { el, melde as meldeStandard } from '../page_state.js';
import { containerName, pfadVonPlatz } from '../kanaele.js';
import { fokus } from '../controller_fokus.js';
import { maschineAnsicht, TYP_WORT } from './model.js';
import { baueRahmen } from './frame.js';
import { baueRbFace } from './rb338.js';
import { baueTaktGehaeuse } from './bar_gehaeuse.js';
import { baueLowlineGehaeuse } from './lowline_gehaeuse.js';
import { ladeMaschinen, maschinenStand, maschinenSeite, maschinenSende, maschinenAenderung, maschinenBeat, maschinenBpm,
  setzeMaschineGrossPlatz } from './platz.js';

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const tippFeld = (t) => { const tag = String(t?.tagName ?? '').toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
  || t?.isContentEditable === true; };

/**
 * The face of a machine type: `baue(slot, ctx) -> {zeichne(), schliesse()}`, or null while the face does not exist yet (the slot then shows a
 * placeholder). The RB-338 and TAKT faces replace the branches here.
 */
function faceFuer(typ) {
  if (typ === 'rb338') return baueRbFace;
  if (typ === 'takt16' || typ === 'frei') return baueTaktGehaeuse;   // a free box: the housing shows the face of each track's kind
  if (typ === 'lowline') return baueLowlineGehaeuse;
  return null;
}

/**
 * opt: { frage?(text, vorgabe) -> name | '' | null (null = cancel; default window.prompt), projekt() -> live project | null,
   beiOffen?(offen) (the page key handler stands down while open), melde?, live?(platz, spur, key, wert), dokument? (where Esc is caught;
     tests pass their own) }.
 * Returns { oeffne(platz, anker), schliesse(), istOffen(), ereignis(a, f) }.
 */
export function bindeMaschineGross(opt = {}) {
  const melde = opt.melde ?? meldeStandard;
  const dok = opt.dokument ?? globalThis.document;
  let offen = null;   // { platz, anker, abbauen }

  function baue(platz, anker) {
    let zu = false, face = null, faceTyp = null;
    const wurzel = el('div', 'ma-overlay');
    const panel = el('div', 'ma-panel');
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-modal', 'true'); panel.setAttribute('aria-label', `Machine ${platz}`);
    panel.dataset.maschine = String(platz); panel.tabIndex = -1; panel.setAttribute('tabindex', '-1');
    const zuTaste = taste('ma-zu', '×', 'Close (Esc)'); zuTaste.setAttribute('aria-label', 'Close');
    zuTaste.addEventListener('click', () => schliesse());
    const rahmenWurzel = el('div', 'ma-rahmen');
    // TO STUDIO and SAVE BOX: both copy this machine into a new workbench module (the place keeps it and plays on; D3), only the wording differs.
    // A saved box is listed under BOXES in the browser and loaded onto a place from there.
    function kopierTaste(klasse, text, titel, frage, fertig, fehler) {
      const t = taste(klasse, text, titel);
      let laeuft = false;
      t.addEventListener('click', async () => {
        if (laeuft || zu) return;
        const eingabe = (opt.frage ?? ((q, v) => globalThis.prompt?.(q, v) ?? null))(frage, '');
        if (eingabe === null) return;   // cancelled
        const name = String(eingabe).trim();
        laeuft = true; t.disabled = true;
        try {
          const a = await fetch('/maschine/ins_studio', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(name ? { platz,
            name } : { platz }) });
          const j = await a.json().catch(() => ({}));
          if (a.ok && j?.ok !== false) melde(fertig(j?.name ?? name));
          else melde(`${fehler} refused: ${j?.text ?? j?.fehler ?? 'unknown'}`, true);
        } catch (e) { melde(`${fehler} failed: ${e.message}`, true); }
        laeuft = false; t.disabled = false;
      });
      return t;
    }
    const studioTaste = kopierTaste('ma-studio', 'TO STUDIO', 'Copy this machine into the studio as a new module (the machine stays here and keeps playing)',
      'Name of the studio module (empty: default name)', (n) => `Copied to the studio as ${n}; open it from the shelf`, 'TO STUDIO');
    const boxTaste = kopierTaste('ma-box', 'SAVE BOX', 'Save this machine as a box with its patterns and strips; load it onto a place from BOXES',
      'Name of the box', (n) => `Saved as ${n}`, 'SAVE BOX');
    panel.append(zuTaste, rahmenWurzel);
    wurzel.append(panel);
    wurzel.addEventListener('click', (e) => { if (e.target === wurzel) schliesse(); });

    const seite = maschinenSeite(platz);
    const rahmen = baueRahmen(rahmenWurzel, platz, { kompakt: false, sende: maschinenSende(platz), seite, beiAenderung: () => maschinenAenderung(platz) });
    (rahmenWurzel.querySelector('.ma-steuer') ?? panel).append(studioTaste, boxTaste);   // both are normal keys of the head row, next to PLAY
    const ansichtVon = () => maschineAnsicht(maschinenStand()[String(platz)] ?? null, platz);
    const ctx = {
      platz, get typ() { return ansichtVon().typ; }, projekt: () => opt.projekt?.() ?? null, stand: () => maschinenStand()[String(platz)] ?? null,
      editMuster: () => rahmen.bearbeit(), spur: () => rahmen.spur(), sende: maschinenSende(platz), melde, beiAenderung: () => maschinenAenderung(platz), beat: () => maschinenBeat(),
      seite,   // page state of the place; a unit keeps its selected pattern in seite.einheiten[nr]
      fokus: (spurId) => fokus.melde({ spur_id: spurId }, 'maschine'),   // REC on a unit: a controller follows it
        bpm: () => maschinenBpm(),
      // (key, value, spur?) -> sends the live value of a knob while it is dragged (opt.live(platz, spur, key, value)); optional. `spur` is the
      // 1-based machine track (an RB-338 unit passes its own); absent = the selected track.
      live: opt.live ? (key, wert, spur) => opt.live(platz, spur ?? rahmen.spur(), key, wert) : undefined,
    };

    function faceSlot(a) {
      const typ = a.typ ?? null;
      if (typ === faceTyp) return;
      face?.schliesse?.(); face = null; faceTyp = typ;
      rahmen.face.replaceChildren();
      if (!typ) { rahmen.face.append(el('span', 'ma-face-text', 'No machine on this place')); return; }
      const f = faceFuer(typ);
      if (f) face = f(rahmen.face, ctx);
      else rahmen.face.append(el('span', 'ma-face-text', `Face of ${TYP_WORT[typ] ?? typ} comes next`));
    }
    function zeichne() {
      if (zu) return;
      const a = ansichtVon();
      rahmen.zeichne(a, { buchstabe: containerName(pfadVonPlatz(platz)) ?? '',
        gruppe: (opt.projekt?.()?.gruppen ?? []).find((g) => g.id === maschinenStand()[String(platz)]?.gruppe_id)?.name ?? '' });
      faceSlot(a);
      face?.zeichne?.();
    }

    // No redraw here: a `proj` or `maschine` event comes before the live project is read again, and a face drawn from the old project would show old
    // steps while its clicks write from the fresh one. The redraws come after the stand read, after a run state event (platz.js) and after the live
    // project was read again (`zeichne()` below, hooked in live_view.js).
    function ereignis() { /* see above */ }

    function abbauen() {
      if (zu) return;
      zu = true;
      face?.schliesse?.(); face = null;
      setzeMaschineGrossPlatz(null);
      opt.beiOffen?.(false);
      dok?.removeEventListener?.('keydown', beiTaste);
      wurzel.remove();
    }
    function beiTaste(e) {
      if (e.key !== 'Escape' || tippFeld(e.target)) return;
      e.preventDefault?.(); e.stopPropagation?.();
      schliesse();
    }
    dok?.addEventListener?.('keydown', beiTaste);

    setzeMaschineGrossPlatz({
      zeichne: (p) => { if (p === null || p === undefined || p === platz) zeichne(); },
      ereignis: (a) => ereignis(a),
    });
    zeichne();
    opt.beiOffen?.(true);
    (globalThis.document?.body ?? dok?.body)?.append(wurzel);
    zuTaste.focus?.();
    ladeMaschinen();
    return { platz, anker, abbauen, ereignis, zeichne };
  }

  function schliesse() {
    if (!offen) return;
    const a = offen.anker;
    offen.abbauen(); offen = null;
    a?.focus?.({ preventScroll: true });
  }
  return {
    oeffne(platz, anker) {
      if (offen?.platz === platz) return;
      if (offen) { offen.abbauen(); offen = null; }
      try { offen = baue(platz, anker); } catch (e) { setzeMaschineGrossPlatz(null); opt.beiOffen?.(false); offen = null; throw e; }
    },
    schliesse,
    istOffen: () => offen !== null,
    ereignis: (a) => offen?.ereignis(a),
    zeichne: () => offen?.zeichne(),   // the live project was read again
  };
}
