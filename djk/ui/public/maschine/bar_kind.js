// The part of the step face that follows the kind of instrument of the track (stand `spuren[i].face`, machine_face.ts):
//   drum kit     one lane per drum with its name, 16 steps of the page; the name picks the drum the trig keys (and VEL, LEN, locks) work on
//   poly         chords: the chords of the studio key, or ROOT and TYPE; a held step also takes the chord played on a keyboard
//   break track  slice numbers: pick a number, then click steps; REV plays it backwards, IN ORDER puts the break back as it was recorded
// Every other instrument keeps the plain face (this part is hidden). The picks are page state per track.
// baueArtFeld(o) -> { knoten, zeichne(), ton(), toeneNeu(i), ersetzt(toene), text(toene), schliesse() }
//   o: art() face of the track | null, tonart(), zelle(), neueZelle(), spur(), seite(), schritte(), gehalten(), vorgabe() {vel, laenge},
//      schreibe(zelle), zeichne() (the whole face), melde(text)
import { el } from '../page_state.js';
import { TON_NAMEN } from '../harmonie.js';
import { tonName } from './rb338.js';
import { setzeTrig } from './bar_model.js';
import { euklidSchritte, euklidTreffer } from './bar_euklid.js';
import { hoereNoten } from './notes_tasten.js';
import { AKKORD_TYPEN, akkordName, akkordToene, inReihenfolge, scheibenText, scheibenTon, setzeSchritt, stufenDerTonart, toeneImSchritt }
  from './bar_kind_model.js';

const taste = (klasse, text, titel) => { const b = el('button', klasse, text); b.setAttribute('type', 'button'); if (titel) b.title = titel; return b; };
const waehler = (klasse, optionen, titel) => {
  const s = el('select', klasse); s.title = titel;
  for (const [wert, text] of optionen) { const o = el('option', '', text); o.setAttribute('value', String(wert)); s.append(o); }
  return s;
};

export function baueArtFeld(o) {
  const knoten = el('div', 'tk-art');
  knoten.hidden = true;
  const wahlen = new Map();   // track -> { bahn, akkord, grundton, typ, oktave, scheibe, rueck }
  const wahl = () => {
    const nr = o.spur();
    if (!wahlen.has(nr)) wahlen.set(nr, { bahn: null, akkord: null, grundton: o.tonart()?.grundton ?? 9, typ: 'min', oktave: 3, scheibe: null, rueck: false });
    return wahlen.get(nr);
  };
  let gebaut = '', teile = null;

  // the drum the trig keys work on: the picked lane, else the first one (the kick)
  const bahnen = () => {
    const a = o.art();
    const karte = a.lanes.map((l) => ({ ton: l.ton, name: l.name }));
    const fremd = [...new Set((o.zelle()?.noten ?? []).map((n) => n.ton))].filter((t) => !karte.some((l) => l.ton === t)).sort((x, y) => x - y);
    return [...karte, ...fremd.map((ton) => ({ ton, name: tonName(ton) }))];
  };
  const bahnTon = () => {
    const a = o.art(), w = wahl(), alle = a.lanes;
    if (w.bahn !== null && bahnen().some((l) => l.ton === w.bahn)) return w.bahn;
    return (alle.find((l) => l.ton === 36) ?? alle[0]).ton;
  };

  // write `toene` onto the held steps; false without a held step
  function aufGehaltene(toene, schritte = o.gehalten()) {
    if (schritte.length === 0) return false;
    const v = o.vorgabe();
    let z = o.zelle() ?? o.neueZelle();
    for (const i of schritte) z = setzeSchritt(z, i, toene, v);
    o.schreibe(z);
    return true;
  }

  // ---------- drum lanes ----------
  const euklidVon = (z, ton) => z?.zeilen?.[String(ton)]?.euklid ?? null;   // this drum plays its Euclid pattern; its own notes do not sound
  function baueBahnen(liste) {
    const reihen = liste.map((bahn) => {
      const reihe = el('div', 'tk-bahn');
      const name = taste('tk-bahn-name tb tb-klein', bahn.name, `The trig keys and VEL, LEN and locks work on ${bahn.name}`);
      name.addEventListener('click', () => { wahl().bahn = bahn.ton; o.zeichne(); });
      reihe.append(name);
      const zellen = Array.from({ length: 16 }, (_, k) => {
        const b = taste(`tk-punkt${k % 4 === 0 ? ' viertel' : ''}`, '', `${bahn.name}, step ${k + 1}`);
        b.addEventListener('click', () => {
          const i = o.seite() * 16 + k;
          if (i >= o.schritte()) return;
          const z = o.zelle() ?? o.neueZelle();
          if (euklidVon(z, bahn.ton)) { o.melde?.('Euclid is on for this track: switch it off to edit trigs'); return; }
          const da = toeneImSchritt(z, i).includes(bahn.ton);
          o.schreibe(da ? setzeTrig(z, i, null, undefined, bahn.ton) : setzeTrig(z, i, {}, { ...o.vorgabe(), ton: bahn.ton }, bahn.ton));
        });
        reihe.append(b);
        return b;
      });
      knoten.append(reihe);
      return { bahn, name, zellen };
    });
    return { reihen };
  }
  function zeichneBahnen() {
    const z = o.zelle(), L = o.schritte(), gewaehlt = bahnTon();
    const je = Array.from({ length: 16 }, (_, k) => new Set(toeneImSchritt(z, o.seite() * 16 + k)));
    for (const { bahn, name, zellen } of teile.reihen) {
      const e = euklidVon(z, bahn.ton), treffer = e ? new Set(euklidTreffer(e, euklidSchritte(z))) : null;
      name.classList.toggle('an', bahn.ton === gewaehlt);
      name.setAttribute('aria-pressed', String(bahn.ton === gewaehlt));
      zellen.forEach((b, k) => {
        const i = o.seite() * 16 + k, aus = i >= L, an = !aus && (treffer ? treffer.has(i) : je[k].has(bahn.ton));
        b.disabled = aus;
        b.classList.toggle('an', an);
        b.setAttribute('aria-pressed', String(an));
      });
    }
  }

  // ---------- chords ----------
  function nimmAkkord(toene, schritte) {
    wahl().akkord = toene;
    if (!aufGehaltene(toene, schritte)) o.zeichne();
  }
  function baueAkkorde(stufen) {
    const reihe = el('div', 'tk-art-reihe');
    const knoepfe = stufen.map((s) => {
      const b = taste('tk-stufe tb tb-klein', s.name, `${s.name} from the studio key: for the held step, or for the next steps you click`);
      // the pitches of now, not of when the key was built: the octave can change without the keys being rebuilt
      b.addEventListener('click', () => nimmAkkord(stufenDerTonart(o.tonart(), wahl().oktave).find((x) => x.name === s.name)?.toene ?? s.toene));
      reihe.append(b);
      return { s, b };
    });
    const grund = waehler('tk-grundton', TON_NAMEN.map((n, i) => [i, n]), 'Root of the chord');
    const typ = waehler('tk-akkordtyp', AKKORD_TYPEN.map(([id, , text]) => [id, text]), 'Type of the chord');
    const oktave = waehler('tk-oktave', [1, 2, 3, 4, 5].map((n) => [n, `oct ${n}`]), 'Octave of the root');
    const neu = () => {
      const w = wahl();
      w.grundton = Number(grund.value); w.typ = typ.value; w.oktave = Number(oktave.value);
      nimmAkkord(akkordToene(w.grundton, w.typ, w.oktave));
    };
    for (const s of [grund, typ, oktave]) s.addEventListener('change', neu);
    const setze = taste('tk-akkord-setze tb tb-klein', 'CHORD', 'Use ROOT and TYPE');
    setze.addEventListener('click', neu);
    const einzeln = taste('tk-einzeln tb tb-klein', 'ONE NOTE', 'New steps take one note again (NOTE below)');
    einzeln.addEventListener('click', () => { wahl().akkord = null; o.zeichne(); });
    const stand = el('span', 'tk-art-stand', '');
    reihe.append(grund, typ, oktave, setze, einzeln, stand);
    knoten.append(reihe);
    return { knoepfe, grund, typ, oktave, einzeln, stand };
  }
  function zeichneAkkorde() {
    const w = wahl(), name = w.akkord ? akkordName(w.akkord) : null;
    for (const { s, b } of teile.knoepfe) b.classList.toggle('an', s.name === name);
    teile.grund.value = String(w.grundton); teile.typ.value = w.typ; teile.oktave.value = String(w.oktave);
    teile.einzeln.classList.toggle('an', !w.akkord);
    teile.stand.textContent = o.gehalten().length ? 'Held step: pick a chord or play it on a keyboard'
      : name ? `New steps: ${name}` : 'Hold a step (or Shift+click it) and play keys, or pick a chord';
  }

  // ---------- slices ----------
  function baueScheiben(anzahl) {
    const reihe = el('div', 'tk-art-reihe tk-scheiben');
    const tasten = Array.from({ length: anzahl }, (_, k) => {
      const b = taste('tk-scheibe tb tb-klein', String(k + 1), `Slice ${k + 1}: for the held step, or for the next steps you click`);
      b.addEventListener('click', () => {
        const w = wahl();
        w.scheibe = w.scheibe === k && o.gehalten().length === 0 ? null : k;
        if (w.scheibe === null || !aufGehaltene([scheibenTon(k, w.rueck)])) o.zeichne();
      });
      reihe.append(b);
      return b;
    });
    const rueck = taste('tk-rueck tb tb-klein', 'REV', 'The picked slice plays backwards');
    rueck.addEventListener('click', () => { const w = wahl(); w.rueck = !w.rueck; o.zeichne(); });
    const gerade = taste('tk-gerade tb tb-klein', 'IN ORDER', 'The break as it was recorded: step 1 plays slice 1, and so on');
    gerade.addEventListener('click', () => o.schreibe(inReihenfolge(o.zelle() ?? o.neueZelle(), o.schritte(), anzahl)));
    const stand = el('span', 'tk-art-stand', '');
    reihe.append(rueck, gerade, stand);
    knoten.append(reihe);
    return { tasten, rueck, stand };
  }
  function zeichneScheiben() {
    const w = wahl();
    teile.tasten.forEach((b, k) => { b.classList.toggle('an', w.scheibe === k); b.setAttribute('aria-pressed', String(w.scheibe === k)); });
    teile.rueck.classList.toggle('an', w.rueck); teile.rueck.setAttribute('aria-pressed', String(w.rueck));
    teile.stand.textContent = w.scheibe === null ? 'Pick a slice number, then click steps' : `Clicked steps play slice ${w.scheibe + 1}${w.rueck ? ' backwards' : ''}`;
  }

  // ---------- keys played on a keyboard: a chord for the held steps ----------
  const unten = new Set(), sammlung = new Set();
  let ziele = [], zielSpur = null;
  const abmelden = hoereNoten((f) => {
    const ton = Number(f?.ton), vel = Number(f?.vel);
    if (!Number.isInteger(ton)) return;
    if (vel > 0) {
      if (o.art()?.kind !== 'poly') return;
      if (unten.size === 0) { sammlung.clear(); ziele = o.gehalten(); zielSpur = o.spur(); }
      unten.add(ton); sammlung.add(ton);
      return;
    }
    // a release counts whatever the face shows by now, so no key stays down; the chord goes only to the track it was played on
    if (!unten.delete(ton) || unten.size > 0 || ziele.length === 0) return;
    if (o.art()?.kind === 'poly' && o.spur() === zielSpur) nimmAkkord([...sammlung].sort((a, b) => a - b), ziele);
    ziele = [];
  });

  function zeichne() {
    const a = o.art();
    knoten.hidden = !a;
    if (!a) { if (gebaut) { knoten.replaceChildren(); gebaut = ''; teile = null; } return; }
    const stufen = a.kind === 'poly' ? stufenDerTonart(o.tonart(), wahl().oktave) : [];
    const liste = a.kind === 'drum' ? bahnen() : [];
    const schluessel = `${a.kind}|${liste.map((l) => l.ton).join()}|${stufen.map((s) => s.name).join()}|${a.slices ?? ''}|${o.spur()}`;
    if (schluessel !== gebaut) {
      gebaut = schluessel;
      knoten.replaceChildren();
      knoten.dataset.art = a.kind;
      teile = a.kind === 'drum' ? baueBahnen(liste) : a.kind === 'poly' ? baueAkkorde(stufen) : baueScheiben(a.slices);
    }
    if (a.kind === 'drum') zeichneBahnen(); else if (a.kind === 'poly') zeichneAkkorde(); else zeichneScheiben();
  }

  return {
    knoten, zeichne,
    ton: () => (o.art()?.kind === 'drum' ? bahnTon() : undefined),
    /** The pitches a new trig on step i gets; null: the plain default note. */
    toeneNeu(i) {
      const a = o.art();
      if (a?.kind === 'drum') return [bahnTon()];
      if (a?.kind === 'poly') return wahl().akkord;
      if (a?.kind === 'slice') { const w = wahl(); return [scheibenTon(w.scheibe ?? i % a.slices, w.rueck)]; }
      return null;
    },
    /** A click on a filled step writes the picked slice instead of clearing the step. */
    ersetzt(toene) {
      const a = o.art(), w = wahl();
      return a?.kind === 'slice' && w.scheibe !== null && !(toene.length === 1 && toene[0] === scheibenTon(w.scheibe, w.rueck));
    },
    /** What a filled trig key shows instead of its step number; null: the number. */
    text(toene) {
      const a = o.art();
      if (toene.length === 0) return null;
      if (a?.kind === 'poly') return akkordName(toene);
      if (a?.kind === 'slice') return `#${toene.map((t) => scheibenText(t, a.slices)).join('+')}`;   // marked: it is not the step number
      return null;
    },
    schliesse() { abmelden(); knoten.remove(); },
  };
}
