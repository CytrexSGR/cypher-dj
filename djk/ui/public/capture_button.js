// REC MIX (journey tours, task 2): the header key that records the master mix of the studio to a WAV file (POST /mitschnitt/start|stopp, GET /mitschnitt/stand).
// Idle: "REC MIX". Running: a red dot and the elapsed time, read from /mitschnitt/stand once per second (idle: every fifth), only while the tab is visible.
// The key has ONE width in every state (panel.css), so no other key of the header moves, STOP CYPHER least of all: it says SAVED for 10 s after a stop, and the
// whole line ("Saved: <file name>", or the reason of a refusal) goes to the message line of the page and into the title.
// TO PROJECT (second key, hidden until a recording has stopped): POST /mitschnitt/projekt {datei} turns the set into a new project and announces it on
// the global message line (bars, tempo, sections; the key itself says "Project created", tracks and hints in its title); the key then reads OPEN PROJECT and
// opens the new project through oeffne(slug), then zeigeProduktion() switches to the PRODUCTION view. The offer survives a page reload (speicher, per browser).
import { standardRuf } from './util.js';
const MELDUNG_MS = 10000;
export const RUHE_TEXT = 'REC MIX';
export const RUHE_TITEL = 'Record the master mix of the studio to a WAV file; click again to stop';
export const PROJEKT_TEXT = 'TO PROJECT';
export const PROJEKT_TITEL = 'Turn the recorded set into a new project with tracks and sections; the open project stays open';
export const OEFFNEN_TEXT = 'OPEN PROJECT';
export const ANGEBOT_SCHLUESSEL = 'djk.mitschnitt.projektAngebot';
const OHR_DATEI = /^ohr-\d{14}(-\d+)?\.wav$/;   // the recording of the agent's ear (areas/mitschnitt/area.ts OHR_DATEI)
export const OHR_TITEL = 'The agent listens through the recorder: this is not a recording of your set (only the last minutes are kept, deleted at the end). Click to record your set.';
const browserSpeicher = () => ({
  lies: () => { try { return JSON.parse(globalThis.localStorage?.getItem(ANGEBOT_SCHLUESSEL) ?? 'null'); } catch { return null; } },
  schreib: (v) => { try { if (v) globalThis.localStorage?.setItem(ANGEBOT_SCHLUESSEL, JSON.stringify(v)); else globalThis.localStorage?.removeItem(ANGEBOT_SCHLUESSEL); } catch { /* the offer then lives in the page only */ } },
});

export const uhrText = (sekunden) => {
  const s = Math.max(0, Math.floor(Number(sekunden) || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const zwei = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${zwei(m)}:${zwei(r)}` : `${zwei(m)}:${zwei(r)}`;
};
const dateiName = (pfad) => String(pfad ?? '').split('/').pop() || String(pfad ?? '');
/** The name TO PROJECT sends: the first segment of a cut set, else the recording file (the route maps a segment back to its journal). */
const aufnahmeName = (segmente, datei) => dateiName((Array.isArray(segmente) ? segmente.map((g) => g?.datei).find((d) => typeof d === 'string') : undefined) ?? datei);
const plural = (n, wort) => `${n} ${wort}${n === 1 ? '' : 's'}`;

/** The one line that announces a new project, and the title with its tracks and hints (answer of POST /mitschnitt/projekt). */
export function projektMeldung(j) {
  const abschnitte = Array.isArray(j?.abschnitte) ? j.abschnitte.length : 0;
  const teile = [];
  if (Number.isFinite(j?.takte)) teile.push(plural(j.takte, 'bar'));
  if (Number.isFinite(j?.tempo_bpm)) teile.push(`${Math.round(j.tempo_bpm * 10) / 10} BPM`);
  if (abschnitte > 0) teile.push(plural(abschnitte, 'section'));
  const text = `Project "${j?.name ?? j?.slug}"${teile.length ? `: ${teile.join(', ')}` : ''}`;
  const spuren = Array.isArray(j?.spuren) ? j.spuren.map((s) => `${s.name} (${s.quelle ?? ''}, ${plural(s.clips ?? 0, 'clip')})`) : [];
  const titel = [
    text,
    ...(abschnitte > 0 ? [`Sections: ${j.abschnitte.map((x) => x.name).join(', ')}`] : []),
    ...(spuren.length ? [`Tracks: ${spuren.join('; ')}`] : []),
    ...(Array.isArray(j?.hinweise) ? j.hinweise : []),
  ].join('\n');
  return { text, titel };
}
/** Binds the key. ruf(methode, pfad, body?) -> {code, j} (default: fetch); zeit gives the timers and the tab visibility (tests inject them).
 *  Returns { tick, klick, zustand }: tick() = one stand poll, klick() = what a click does. */
export function bindeMitschnitt({ knopf, projektKnopf, ruf, zeit = {}, sichtbar, oeffne, melde, zeigeProduktion, speicher = browserSpeicher() }) {
  const http = ruf ?? standardRuf;
  const setzeInterval = zeit.setInterval ?? ((f, ms) => setInterval(f, ms));
  const setzeTimeout = zeit.setTimeout ?? ((f, ms) => setTimeout(f, ms)), loescheTimeout = zeit.clearTimeout ?? ((id) => clearTimeout(id));
  const istSichtbar = sichtbar ?? (() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  let laeuft = false, meldung = null, beschaeftigt = false, sekunden = 0, datei = '', klicks = 0, ruhe = 0;
  // the recording is this page's own (started here, or running when the page loaded): only then does a read take the one-time notice that it ended by itself
  let eigen = false;
  let projektDatei = null, neuSlug = null, projektBusy = false;   // the recording TO PROJECT works on; the slug of the project it made (then the key opens it)

  const zeichneProjekt = () => {
    if (!projektKnopf) return;
    projektKnopf.hidden = projektDatei === null;
    projektKnopf.textContent = neuSlug ? OEFFNEN_TEXT : PROJEKT_TEXT;
    projektKnopf.title = neuSlug ? 'Open the new project (the live container is asked first when it plays)' : PROJEKT_TITEL;
    projektKnopf.disabled = projektBusy;
  };
  const merkeAngebot = () => speicher.schreib(projektDatei === null ? null : { datei: projektDatei, slug: neuSlug });
  const bieteProjektAn = (name) => { projektDatei = name; neuSlug = null; merkeAngebot(); zeichneProjekt(); };
  const alt = speicher.lies();   // after a reload the offer of the last stop is still there
  if (typeof alt?.datei === 'string' && alt.datei) { projektDatei = alt.datei; neuSlug = typeof alt.slug === 'string' && alt.slug ? alt.slug : null; }

  let schreibfehler = false;   // the recorder could not write some of the set: the running key shows it
  const ohrLaeuft = () => laeuft && OHR_DATEI.test(dateiName(datei));
  const zeichne = () => {
    if (meldung) return;   // a line (saved or refused) holds the key's text until it expires
    const rec = laeuft && !ohrLaeuft();   // the ear's recording is not REC: the key stays unfilled and says EAR
    knopf.classList.toggle('laeuft', rec);
    knopf.classList.toggle('an', rec);   // key master: running = the record colour filled
    knopf.classList.toggle('meldung', false);
    knopf.setAttribute('aria-pressed', rec ? 'true' : 'false');
    knopf.textContent = rec ? `● ${uhrText(sekunden)}` : ohrLaeuft() ? `EAR ${uhrText(sekunden)}` : RUHE_TEXT;
    const kaputt = rec && schreibfehler;
    knopf.classList.toggle('fehler', kaputt);
    knopf.title = kaputt ? `WRITE ERROR: part of the recording is lost. Recording to ${datei}. Click to stop.` : rec ? `Recording to ${datei}. Click to stop.` : ohrLaeuft() ? OHR_TITEL : RUHE_TITEL;
  };
  const zeigeMeldung = (text, titel, fehler, kurz = 'SAVED') => {
    if (meldung) loescheTimeout(meldung);
    melde?.(text, !!fehler);
    knopf.classList.toggle('laeuft', false);
    knopf.classList.toggle('an', false);
    knopf.classList.toggle('meldung', true);
    knopf.classList.toggle('fehler', !!fehler);
    knopf.textContent = fehler ? RUHE_TEXT : kurz;
    knopf.title = titel || text;
    meldung = setzeTimeout(() => { meldung = null; knopf.classList.toggle('fehler', false); zeichne(); if (!laeuft) pruefe(); }, MELDUNG_MS);
  };
  const setze = (an, s, d) => {
    laeuft = an; sekunden = s ?? 0; if (d) datei = d;
    if (an && !ohrLaeuft() && projektDatei !== null) { projektDatei = null; neuSlug = null; merkeAngebot(); zeichneProjekt(); }   // a new recording: the old offer is gone
    zeichne();
  };
  const pruefe = async (laden = false) => {
    try {
      const gefragt = klicks, nehmen = laden || (laeuft && eigen);
      const r = await http('GET', nehmen ? '/mitschnitt/stand' : '/mitschnitt/stand?peek=1');
      if (r.code === 200 && gefragt === klicks) {   // an answer asked before a click would undo what the click did
        const lief = laeuft;
        const neuKaputt = !!r.j.laeuft && !!r.j.schreibfehler && !schreibfehler;
        schreibfehler = !!r.j.laeuft && !!r.j.schreibfehler;
        setze(!!r.j.laeuft, r.j.sekunden, r.j.datei);
        if (neuKaputt) melde?.('Recording: WRITE ERROR, part of the set is lost. Check the recording drive.', true);
        if (laden || !r.j.laeuft) eigen = !!r.j.laeuft;
        // the recorder ended by itself: a page that only peeks offers it when it saw that recording run
        if (!r.j.laeuft && typeof r.j.beendet?.datei === 'string' && (nehmen || lief) && !OHR_DATEI.test(dateiName(r.j.beendet.datei))) bieteProjektAn(aufnahmeName(r.j.beendet.segmente, r.j.beendet.datei));
      }
    } catch { /* page server gone: the key keeps its state */ }
  };
  const tick = async () => { if (laeuft) await pruefe(); };
  const grundText = (r) => r.j?.text || r.j?.grund || 'The request was refused.';

  const klick = async () => {
    if (beschaeftigt) return;
    beschaeftigt = true; klicks++;
    try {
      if (meldung) { loescheTimeout(meldung); meldung = null; knopf.classList.toggle('fehler', false); }
      if (laeuft && !ohrLaeuft()) {
        const r = await http('POST', '/mitschnitt/stopp', {});
        setze(false, 0);
        if (r.code === 200 && r.j.ok) {
          const dateien = Array.isArray(r.j.segmente) ? r.j.segmente.map((g) => g?.datei).filter((d) => typeof d === 'string') : [];
          bieteProjektAn(aufnahmeName(r.j.segmente, r.j.datei));
          if (dateien.length > 1) zeigeMeldung(`Saved: ${dateiName(dateien[0])} and ${dateien.length - 1} more file${dateien.length > 2 ? 's' : ''}`, dateien.join('\n'), false);   // a cut set: the plain name is no file
          else zeigeMeldung(`Saved: ${dateiName(dateien[0] ?? r.j.datei)}`, dateien[0] ?? r.j.datei, false);
        }
        else zeigeMeldung(grundText(r), r.j?.detail, true);
      } else {
        const r = await http('POST', '/mitschnitt/start', {});
        if (r.code === 200 && r.j.ok) { eigen = true; setze(true, 0, r.j.datei); }
        else zeigeMeldung(grundText(r), r.j?.detail, true);
      }
    } catch { zeigeMeldung('The page server did not answer.', '', true); }
    finally { beschaeftigt = false; }
  };
  // TO PROJECT: first click makes the project and announces it, the key then opens it
  const projektKlick = async () => {
    if (projektBusy || projektDatei === null) return;
    projektBusy = true; zeichneProjekt();
    try {
      if (neuSlug) {
        const o = await (oeffne ?? (async () => ({ ok: false, text: 'The project cannot be opened from here.' })))(neuSlug);
        if (o?.ok) { const slug = neuSlug; projektDatei = null; neuSlug = null; merkeAngebot(); zeigeMeldung(`Opened: ${slug}`, '', false, 'OPENED'); zeigeProduktion?.(); }
        else zeigeMeldung(o?.text || 'The project was not opened.', '', true);
      } else {
        const r = await http('POST', '/mitschnitt/projekt', { datei: projektDatei });
        if (r.code === 200 && r.j?.slug) {
          neuSlug = r.j.slug; merkeAngebot();
          const m = projektMeldung(r.j);
          zeigeMeldung(m.text, m.titel, false, 'DONE');
        }
        else zeigeMeldung(grundText(r), r.j?.detail, true);
      }
    } catch { zeigeMeldung('The page server did not answer.', '', true); }
    finally { projektBusy = false; zeichneProjekt(); }
  };
  knopf.addEventListener('click', klick);
  if (projektKnopf) { projektKnopf.addEventListener('click', projektKlick); zeichneProjekt(); }
  if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => { if (istSichtbar() && !beschaeftigt) pruefe(); });
  // once a second while recording; idle every fifth second, because an agent can start a recording too (audit DJ-4)
  setzeInterval(() => { if (istSichtbar() && !beschaeftigt && (laeuft || ++ruhe % 5 === 0)) pruefe(); }, 1000);
  zeichne();
  pruefe(true);   // a page reload during a recording shows it again
  return { tick, klick, zustand: () => ({ laeuft, sekunden, meldung: meldung !== null }) };
}
