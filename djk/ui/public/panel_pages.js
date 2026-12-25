// The pages of a panel (panel.js). In a wide view every page lies open: its modules stand as a labelled group, and the former tabs are jump
// marks that choose the group a controller's eight encoders grab (marked in the picture). A narrow window keeps the tabs, one page at a time
// (bedien/README.md rule 4: knobs that are turned are not behind tabs). The structure is built once; a change of width only switches classes.
export const OFFEN_AB = 900;   // px of host width from which the pages lie open
const SPALTE_PX = 80, RAHMEN_PX = 22;   // the room one knob column and the frame of a module take (panel.css .fp-breit .fp-modul)

/** Whether a host is wide enough for open pages; a host without a layout yet (hidden, a test DOM) takes the word of its builder. */
export const passtOffen = (host, breit) => (host.clientWidth > 0 ? host.clientWidth >= OFFEN_AB : !!breit);

const spaltenVon = (s) => s?.cols ?? Math.min(4, s?.controls?.length ?? 1);

/** Where each section of the panel stands: the page of a section (without one: the first page) and whether the pages become groups. A panel
 *  with a page that shows everything (`all`) keeps its own layout, its pages only mark their sections. */
export function seitenPlan(panel, seiten) {
  const erste = panel.pages?.find((p) => !p.all)?.id ?? panel.pages?.[0]?.id;
  const seiteVon = new Map(panel.sections.map((s) => [s.id, s.page ?? panel.pages?.[0]?.id ?? erste]));
  const mitAllem = (panel.pages ?? []).some((p) => p.all === true);
  const gruppen = mitAllem ? [] : seiten.filter((p) => panel.sections.some((s) => seiteVon.get(s.id) === p.id));
  return { seiteVon, gruppen: gruppen.length > 1 ? gruppen : [] };
}

/** The rows of a module panel: the layout rows, then the sections they do not name. */
function zeilenVon(panel) {
  const benannt = new Set(panel.layout.rows.flat());
  const zeilen = panel.layout.rows.map((r) => [...r]);
  const rest = panel.sections.map((s) => s.id).filter((id) => !benannt.has(id));
  if (rest.length) zeilen.push(rest);
  return zeilen;
}

function baueReihe(panel, sektionen, ids, el) {
  const r = el('div', 'fp-reihe');
  ids.forEach((id, i) => { const m = sektionen.get(id); if (i > 0) m.classList.add('fp-teiler'); r.append(m); });
  // the voices of a device (ids with one stem and a number: voice1..voice4, v1..v4; four or more in a row, one column count): the row is a grid of equal cells, so a voice
  // that wraps alone onto a new line keeps the width and the knob grid of its neighbours instead of growing across the whole row (panel.css .fp-gleich). Other rows stay flex.
  const sp = new Set(ids.map((id) => { const s = panel.sections.find((x) => x.id === id); return s ? String(spaltenVon(s)) : ''; }));
  const staemme = new Set(ids.map((id) => /^(.*\D)?\d+$/.test(id) ? id.replace(/\d+$/, '') : null));
  if (ids.length >= 4 && sp.size === 1 && !sp.has('') && staemme.size === 1 && !staemme.has(null)) { r.classList.add('fp-gleich'); r.style.setProperty('--spalten', [...sp][0]); }
  return r;
}

/**
 * Fills `koerper` with the sections: rows of a layout, and one group per page where the pages can lie open. Returns
 * { reihen: [{el, ids}], gruppen: [{id, el, kopf}] }; `beiKopf(id)` is a click on the head of a group.
 */
export function ordneSektionen({ panel, plan, sektionen, koerper, el, beiKopf }) {
  const modul = !!panel.layout?.rows;
  const zeilen = modul ? zeilenVon(panel) : [panel.sections.map((s) => s.id)];
  const reihen = [], gruppen = [];
  const fuelle = (ziel, liste) => {
    for (const ids of liste) {
      if (!modul) { for (const id of ids) ziel.append(sektionen.get(id)); continue; }
      const r = baueReihe(panel, sektionen, ids, el);
      reihen.push({ el: r, ids });
      ziel.append(r);
    }
  };
  if (!plan.gruppen.length) { fuelle(koerper, zeilen); return { reihen, gruppen }; }
  for (const p of plan.gruppen) {
    const eigene = zeilen.map((ids) => ids.filter((id) => plan.seiteVon.get(id) === p.id)).filter((ids) => ids.length);
    const breite = Math.max(...eigene.map((ids) => ids.reduce((n, id) => n + spaltenVon(panel.sections.find((s) => s.id === id)) * SPALTE_PX + RAHMEN_PX, 0)));
    const g = el('div', 'fp-gruppe');
    g.dataset.seite = p.id;
    g.style.setProperty('--breite', `${breite}px`);
    g.style.setProperty('--gewicht', String(Math.round(breite / SPALTE_PX)));
    const kopf = el('button', 'fp-gruppenkopf');
    kopf.type = 'button';
    kopf.setAttribute('title', 'The eight knobs of a controller grab this group');
    kopf.append(el('span', 'fp-gruppenname', p.title), el('span', 'fp-greift-marke', 'CONTROLLER'));
    kopf.addEventListener('click', () => beiKopf(p.id));
    g.append(kopf);
    fuelle(g, eigene);
    gruppen.push({ id: p.id, el: g, kopf });
    koerper.append(g);
  }
  return { reihen, gruppen };
}

/** The bar of the former tabs. Returns { el (null without pages), tabs }. */
export function baueSprungmarken({ seiten, el, beiKlick }) {
  if (!seiten.length) return { el: null, tabs: [] };
  const zeile = el('div', 'fp-seitenzeile');
  zeile.dataset.n = String(seiten.length);
  const leiste = el('div', 'fp-seiten');
  leiste.setAttribute('role', 'tablist');
  const tabs = seiten.map((p) => {
    const t = el('button', 'fp-seite', p.title);
    t.type = 'button';
    t.setAttribute('role', 'tab');
    t.addEventListener('click', () => beiKlick(p.id));
    leiste.append(t);
    return t;
  });
  zeile.append(el('span', 'fp-seitenwort', 'CONTROLLER KNOBS'), leiste);
  return { el: zeile, tabs };
}

/** Shows page `id`: open, it is marked and everything stays; narrow, only its sections show. */
export function stelleSeite({ id, offen, seiten, alleSeiteId, plan, sektionen, reihen, gruppen, tabs, platte }) {
  const alle = id === alleSeiteId;
  const aus = (sid) => !offen && !alle && plan.seiteVon.get(sid) !== id;
  for (const [sid, sek] of sektionen) {
    sek.classList.toggle('fp-aus', aus(sid));
    sek.classList.toggle('fp-gegriffen', offen && !gruppen.length && seiten.length > 1 && plan.seiteVon.get(sid) === id);
  }
  for (const r of reihen) r.el.classList.toggle('fp-aus', r.ids.every(aus));
  for (const g of gruppen) g.el.classList.toggle('fp-greift', offen && g.id === id);
  platte.classList.toggle('fp-schrank', alle || (offen && alleSeiteId !== null));
  tabs.forEach((t, i) => { const an = seiten[i].id === id; t.setAttribute('aria-selected', String(an)); t.classList.toggle('an', an); });
}

/** The first thing to bring into sight for page `id`: its group, else its first section. */
export function sprungZiel(id, { gruppen, sektionen, plan }) {
  return gruppen.find((g) => g.id === id)?.el ?? [...sektionen].find(([sid]) => plan.seiteVon.get(sid) === id)?.[1] ?? null;
}
