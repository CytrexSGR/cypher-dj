// BREED (PRESETS section): crosses the presets the human kept for one instrument or effect into new ones and opens them on the listening bench.
// Effects with too few kept presets to cross are varied instead, one kept preset at a time, and the control says so.
// The work is the server's (presets/zucht.ts, some 10 s to four minutes); this file shows what can be bred, sends the order and opens the bench.
const PFAD = '/presets/hoerbank/zucht';
export const ZUCHT_LIMIT_S = 240;   // the server stops a run after this long (BREED_KILL_MS in presets/zucht.ts, held equal by tests/breed_progress.test.mjs)
const clockText = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
/** Why a run brought nothing: a refusal is the server's own sentence; a run that broke off (500) or a server that did not answer is named as stopped. */
export function zuchtStopped(r, titel) {
  if (!r.code) return `Breeding ${titel} stopped: the page server did not answer (${r.j?.text || 'no connection'})`;
  if (r.code === 500) return `Breeding ${titel} stopped: ${r.j?.text || 'the page server failed'}`;
  return r.j?.text || `Breeding failed (${r.code})`;
}

/** The options of the list: ready ones first, one that still lacks kept presets is shown with what is missing and cannot be picked. Effects are marked FX. */
export function zuchtOptionen(j) {
  const min = j?.mindestens ?? 8;
  return (Array.isArray(j?.graphen) ? j.graphen : []).map((g) => ({ wert: g.graph, aus: g.bereit !== true, ...(g.vary === true ? { variiert: true } : {}),
    text: g.bereit !== true ? `${g.titel} (${g.eltern} of ${min} kept)` : `${g.fx ? 'FX ' : ''}${g.titel} (${g.eltern} kept${g.vary ? ', variations' : ''})` }));
}
const tries = (z) => (z?.weise === 'vary' ? 'variations' : 'crosses');
/** What the page says after a run without a new sound. */
export const zuchtLeer = (z, titel) => (z?.short === 'time'
  ? `No new sound for ${titel} this time: time ran out ${z.probiert ? `after ${z.probiert} ${tries(z)}` : `before one ${tries(z) === 'crosses' ? 'cross' : 'variation'} was finished`}. A busy computer is slower: press BREED again.`
  : `No new sound for ${titel} this time: ${z?.probiert ?? 0} ${tries(z)} tried, all too close to what exists or not clean. Press BREED again for other ${tries(z)}.`);
/** What it says when some came, but fewer than were asked for (`short` of the answer). */
export function zuchtWeniger(z, titel, n) {
  const came = `${n} new sound${n === 1 ? '' : 's'} for ${titel}`;
  if (z?.short === 'time') return `${came}, then time ran out. Press BREED again for more.`;
  return z?.short === 'nothing_new' ? `${came}, no further one: the other ${tries(z)} are too close to what exists or not clean.` : '';
}
/** What it says about a run that varied: these are no crosses. */
export const zuchtVaried = (n, titel, min) => `${n} variation${n === 1 ? '' : 's'} of kept ${titel} presets: each moves a few controls of one of them. They are not crosses, those need ${min} kept presets.`;

/** host = {holen, senden} answering {code, j}; melde(text, fehler, stays) writes the message line, line() reads it; oeffne(ids) opens the bench.
 *  Returns {element, lade, starte, wahl, knopf}. */
export function baueZucht({ holen, senden }, { melde, oeffne, line = () => '', doc = globalThis.document, jetzt = () => Date.now(), takt = setInterval, stopp = clearInterval }) {
  const element = doc.createElement('span'), wahl = doc.createElement('select'), knopf = doc.createElement('button');
  element.className = 'b-zucht'; element.hidden = true;
  wahl.className = 'b-zucht-wahl'; wahl.title = 'The instrument or effect to breed: its kept presets are the parents'; wahl.setAttribute('aria-label', 'Instrument or effect to breed');
  knopf.type = 'button'; knopf.className = 'b-taste tb tb-klein'; knopf.textContent = 'BREED';
  element.append(wahl, knopf);
  let laeuft = false, optionen = [], min = 8;
  const erklaere = () => {
    knopf.title = optionen.find((x) => x.wert === wahl.value)?.variiert
      ? `Make variations of one preset you kept (too few kept to cross two: that needs ${min}) and listen to them on the bench`
      : 'Cross the presets you kept into new ones and listen to them on the bench';
  };
  erklaere();
  wahl.addEventListener('change', erklaere);

  async function lade() {
    if (laeuft) return;
    const r = await holen(PFAD);
    const o = r.code === 200 ? zuchtOptionen(r.j) : [];   // an older server has no such route: the control stays hidden
    const vorher = wahl.value;
    wahl.textContent = '';
    for (const x of o) { const e = doc.createElement('option'); e.value = x.wert; e.textContent = x.text; e.disabled = x.aus; wahl.append(e); }
    const frei = o.filter((x) => !x.aus);
    if (frei.length) wahl.value = frei.some((x) => x.wert === vorher) ? vorher : frei[0].wert;
    element.hidden = frei.length === 0;
    optionen = o; min = r.j?.mindestens ?? 8;
    erklaere();
  }
  async function starte() {
    if (laeuft || !wahl.value) return;
    const graph = wahl.value, titel = (wahl.selectedOptions?.[0]?.textContent ?? graph).replace(/ \(.*$/, '');
    laeuft = true; knopf.disabled = wahl.disabled = true;
    const began = jetzt();
    let own = '';
    const tick = () => {
      const so = clockText(Math.round((jetzt() - began) / 1000));
      knopf.textContent = `BREEDING… ${so}`;
      const free = line() === '' || line() === own;   // another message (a refusal, an alarm) is never written over
      if (free) { own = `Breeding ${titel}: computing, ${so} of at most ${clockText(ZUCHT_LIMIT_S)}`; melde(own, false, true); }
    };
    knopf.textContent = 'BREEDING…';
    if (line() !== '') own = line();   // the click starts over whatever the line still shows
    const clock = takt(tick, 1000);
    let said = false;
    const end = (text, fehler) => { said = true; melde(text, fehler, 'stays'); };
    try {
      const r = await senden(PFAD, { graph, einreihen: false });
      const ids = (r.j?.zucht?.entwuerfe?.angelegt ?? []).map((x) => x.id);
      if (r.code !== 200 || r.j?.ok === false) end(zuchtStopped(r, titel), true);
      else if (!ids.length) end(zuchtLeer(r.j.zucht, titel), false);
      else {
        oeffne(ids);
        const weniger = zuchtWeniger(r.j.zucht, titel, ids.length);
        const satz = [r.j.zucht?.weise === 'vary' ? zuchtVaried(ids.length, titel, min) : '', weniger].filter(Boolean).join(' ');
        if (satz) end(satz, false);   // all that was asked for: the open bench says it
      }
    } catch (e) {
      end(`Breeding ${titel} stopped: ${e.message}`, true);
    } finally {
      stopp(clock);
      if (!said && own && line() === own) melde('', false);
      laeuft = false; knopf.disabled = wahl.disabled = false; knopf.textContent = 'BREED';
    }
  }
  knopf.addEventListener('click', (e) => { e.stopPropagation(); void starte(); });
  return { element, lade, starte, wahl, knopf };
}
