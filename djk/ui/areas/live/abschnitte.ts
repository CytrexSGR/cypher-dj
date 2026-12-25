// GET /deck/abschnitte (track structure task 3) and POST /deck/cues_uebernehmen (task 6): sections and suggested cues of the track on a deck.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { abschnittSicht, lageAbschnitt, uebernahme, vorschlaege, type AbschnittSicht, type Eintrag, type Karte } from '../../abschnitte.ts';
import { hotcueDatei, schreibeHotcues, type Hotcue } from '../../deck_operation.ts';
import { inhaltOrdnerVorgabe } from '../../paths.ts';
import { istOffenesDeck } from '../../server_kopf.ts';
import { ohneStand } from './deck.ts';
import type { Oberflaeche } from '../../server.ts';

// What the core reports per deck and pad (/e/hotcue). The page server keeps no pad state of its own beyond the cue file, and a controller mapping
// can set a pad in the core without it; the take-over must not overwrite such a pad. Reset on /e/geladen of the deck and on a new core generation.
export type KernHotcues = Record<string, { material_id: string; pads: Record<number, number> }>;
export function merkeHotcueEreignis(this: Oberflaeche, f: Record<string, unknown>): void {
  const nr = Number(f.nr), q = f.quell_beat;
  if (!Number.isInteger(nr) || nr < 1 || nr > 8) return;
  const n = String(f.deck), mid = String(f.material_id);
  let z = this.kernHotcues[n];
  if (!z || z.material_id !== mid) z = this.kernHotcues[n] = { material_id: mid, pads: {} };
  if (typeof q === 'number' && Number.isFinite(q)) z.pads[nr] = q; else delete z.pads[nr];   // NaN is "cleared"
}
export function vergissKernHotcues(this: Oberflaeche, deck?: number): void {
  if (deck === undefined) { for (const k of Object.keys(this.kernHotcues)) delete this.kernHotcues[k]; } else delete this.kernHotcues[String(deck)];
}

const gemeldet = new WeakMap<object, Set<string>>();   // one log line per material and server
const SHA = /^[0-9a-f]{64}$/;

// The source sha of a material: its material.json first, else the one store source whose sha starts with the material id.
function shaVon(this: Oberflaeche, mid: string): string {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(this.opt.bestand, mid, 'material.json'), 'utf8')) as { quelle?: { sha256?: unknown } };
    const s = m?.quelle?.sha256;
    if (typeof s === 'string' && SHA.test(s)) return s;
  } catch { /* no material record: the prefix decides */ }
  return this.inhaltZugang.loeseSync(mid);
}
// true when the file exists and is no JSON object (leseHotcues reads such a file as {})
function cueDateiUnlesbar(datei: string): boolean {
  let roh: string;
  try { roh = fs.readFileSync(datei, 'utf8'); } catch (e) { return (e as { code?: string }).code !== 'ENOENT'; }
  try { const j = JSON.parse(roh) as unknown; return !(j && typeof j === 'object' && !Array.isArray(j)); } catch { return true; }
}
const mtime = (datei: string): number => { try { return fs.statSync(datei).mtimeMs; } catch { return 0; } };

type Schicht = { sha: string; eintraege: Eintrag[]; k: Karte };
type Stand = NonNullable<ReturnType<Oberflaeche['deckStand']>>;

const UNLESBAR = 'unlesbar' as const;
// The merged layer of the loaded material with the deck's map; null without a layer, UNLESBAR when the store cannot be read (logged once per material).
function schichtVon(this: Oberflaeche, deck: number, st: Stand): Schicht | null | typeof UNLESBAR {
  const mid = st.f.material_id;
  try {
    const sha = shaVon.call(this, mid);
    const eintraege = (this.inhaltZugang.liesSync(sha, 'abschnitte')?.eintraege ?? []) as Eintrag[];
    if (!eintraege.length) return null;
    return { sha, eintraege, k: { esf: st.erster, fpb: 48000 * 60 / st.f.basis_bpm, v: this.rasterWert(deck, st.f).versatz_frames, eins: st.eins } };
  } catch (e) {
    const code = (e as { code?: string }).code;
    if (code !== 'inhalt_unbekannt') {   // no source in the store is the normal case of a track never analysed: silent
      const schon = gemeldet.get(this) ?? new Set<string>();
      gemeldet.set(this, schon);
      if (!schon.has(mid)) { schon.add(mid); this.opt.log?.({ typ: 'abschnitte_unlesbar', material_id: mid, fehler: (e as Error).message }); }
      return UNLESBAR;
    }
    return null;
  }
}
const TEXT_STORE_UNLESBAR = (deck: unknown): string => `the sections store of the track on deck ${deck} is unreadable: nothing was changed`;

const lageCache = new WeakMap<object, Map<number, { key: string; stand: string; sicht: AbschnittSicht[] | null }>>();
const standVon = (sha: string): string => {
  const o = path.join(inhaltOrdnerVorgabe(), sha.slice(0, 2), sha);
  return `${mtime(path.join(o, 'abschnitte.json'))}|${mtime(path.join(o, 'abschnitte.korrektur.json'))}`;
};

// `lage` (task 7): the section a deck stands in, `{abschnitt}` or nothing. The mapped view is cached per deck by version, offset and the two
// store files' mtimes, so the store is read again only when it changed.
export function abschnittLage(this: Oberflaeche, deck: number, st: Stand | null, z: Record<string, unknown>): { abschnitt?: object } {
  if (!st) return {};
  let sha: string;
  try { sha = shaVon.call(this, st.f.material_id); } catch { return {}; }
  const v = this.rasterWert(deck, st.f).versatz_frames;
  const key = `${st.f.material_id}|${st.f.basis_bpm}|${st.f.fassung}|${v}|${st.eins}|${st.erster}`, stand = standVon(sha);
  const karten = lageCache.get(this) ?? new Map();
  lageCache.set(this, karten);
  let c = karten.get(deck);
  if (!c || c.key !== key || c.stand !== stand) {
    const sc = schichtVon.call(this, deck, st);
    c = { key, stand, sicht: sc && sc !== UNLESBAR ? abschnittSicht(sc.eintraege, sc.k) : null };
    karten.set(deck, c);
  }
  const a = c.sicht ? lageAbschnitt(c.sicht, Math.round(Number(z.quell_beat) * 100) / 100) : null;
  return a ? { abschnitt: a } : {};
}

export function deckAbschnitteAus(this: Oberflaeche, deck: number, a: http.ServerResponse): void {
  const st = this.deckStand(deck);
  if (!st) return this.json(a, 200, {});
  const sc = schichtVon.call(this, deck, st);
  if (sc === UNLESBAR) return this.json(a, 409, { fehler: 'abschnitte_unlesbar', text: TEXT_STORE_UNLESBAR(deck) });
  if (!sc) return this.json(a, 200, {});
  const ordner = path.join(inhaltOrdnerVorgabe(), sc.sha.slice(0, 2), sc.sha);
  const stand = `${mtime(path.join(ordner, 'abschnitte.json'))}|${mtime(path.join(ordner, 'abschnitte.korrektur.json'))}`;
  this.json(a, 200, { material_id: st.f.material_id, fassung: st.f.fassung, stand, abschnitte: abschnittSicht(sc.eintraege, sc.k),
    vorschlaege: vorschlaege(sc.eintraege, sc.k, this.hotcuesErbeVon(st.f).hotcues) });
}

// POST /deck/cues_uebernehmen {deck} (task 6): the suggested cues go into the free pads; set pads stay untouched.
export function deckCuesUebernehmen(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): void {
  if (!istOffenesDeck(d.deck)) return this.json(a, 400, { fehler: 'unbekanntes_deck' });
  const st = this.deckStand(d.deck);
  if (!st) return this.json(a, 409, ohneStand(this, d.deck));
  const sc = schichtVon.call(this, d.deck, st);
  if (sc === UNLESBAR) return this.json(a, 409, { fehler: 'abschnitte_unlesbar', text: TEXT_STORE_UNLESBAR(d.deck) });
  if (!sc) return this.json(a, 200, { ok: true, gesetzt: [], offen: [], schon_da: 0, text: `deck ${d.deck} has no sections: nothing to take over` });
  const datei = hotcueDatei(this.hotcueOrdner(), st.f);
  if (cueDateiUnlesbar(datei)) {   // an unreadable file reads as empty, every pad would look free, and the write path would move the file aside
    return this.json(a, 409, { fehler: 'hotcues_unlesbar', text: `the cue file of the track on deck ${d.deck} is unreadable: nothing was changed` });
  }
  const alle = this.hotcuesErbeVon(st.f).hotcues;
  // a pad is taken when the cue file or the core says so
  const kern = this.kernHotcues[String(st.deck)];
  const imKern = kern && kern.material_id === st.f.material_id ? kern.pads : {};
  const belegt = new Set(Object.entries(alle).filter(([, h]) => Number.isFinite(h?.quell_beat)).map(([nr]) => Number(nr)));
  const pruef: Record<string, Hotcue> = { ...alle };
  for (const [nr, q] of Object.entries(imKern)) { belegt.add(Number(nr)); if (!(nr in pruef) || !Number.isFinite(pruef[nr]?.quell_beat)) pruef[nr] = { quell_beat: q, art: 'shot' }; }
  const vs = vorschlaege(sc.eintraege, sc.k, pruef);
  const u = uebernahme(vs, belegt);
  if (u.setzen.length) {
    for (const { nr, vorschlag: v } of u.setzen) {
      alle[String(nr)] = { quell_beat: v.quell_beat, art: 'shot', name: v.name, farbe: v.farbe, von: 'analyse' };
    }
    schreibeHotcues(datei, alle);
    for (const { nr, vorschlag: v } of u.setzen) {
      this.kern.sende('/k/deck/hotcue_setzen', { id: Number(++this.id), quelle: this.quelle(), deck: st.deck, nr, quell_beat: v.quell_beat });
      this.gesendet++;
    }
  }
  const n = u.setzen.length, m = u.offen.length;
  let text: string;
  if (vs.length === 0) text = `deck ${d.deck} has sections but none that makes a cue: nothing to take over`;
  else if (n + m === 0) text = `nothing new to place: all ${u.schon_da} suggested cues are already set`;
  else {
    text = `placed ${n} of ${n + m} suggested cues`;
    if (m) text += `; ${m} ${m === 1 ? 'stays a suggestion' : 'stay suggestions'}: no free pad`;
    if (u.schon_da) text += `; ${u.schon_da} already set`;
  }
  this.json(a, 200, { ok: true, gesetzt: u.setzen.map(({ nr, vorschlag: v }) => ({ nr, name: v.name, quell_beat: v.quell_beat, takt: v.takt })),
    offen: u.offen.map((v) => ({ name: v.name, quell_beat: v.quell_beat, takt: v.takt })), schon_da: u.schon_da, text });
}
