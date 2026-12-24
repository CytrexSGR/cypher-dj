// Fakes for the Hoerbank tests: a store with a few presets, a preview service that records what it was asked, and two outputs.
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PresetSpeicher } from '../../presets/store.ts';
import { PresetVorhoerFehler } from '../../presets/prelisten.ts';
import { HoerbankUrteile } from '../../presets/hoerbank_urteile.ts';
import { Hoerbank } from '../../presets/hoerbank.ts';
import { EntwurfLager } from '../../presets/hoerbank_entwuerfe.ts';
import { benchOutputFile } from '../../presets/bench_output.ts';

export const WARTE = (ms) => new Promise((r) => setTimeout(r, ms));
const B = (art, genre, text) => ({ art, unterart: art === 'bass' ? 'acid' : 'mono', charakter: ['warm'], genre, einsatz: ['drop'], energie: 3, text });

export function speicherMit(t, namen = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo']) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'hb-bank-'));
  t.after(() => fs.rmSync(d, { recursive: true, force: true }));
  const speicher = new PresetSpeicher({ nutzer: path.join(d, 'nutzer'), werk: path.join(d, 'werk') });
  namen.forEach((n, i) => speicher.speichere({ name: n, geraet: 'rb338', werte: { cutoff: 500 + (i % 20) * 100 }, beschreibung: B(i % 2 ? 'lead' : 'bass', [i % 2 ? 'house' : 'techno'], `${n} test sound for the bench.`) }));
  return { d, speicher, ids: namen.map((n) => `nutzer:rb338/${n.toLowerCase()}`) };
}

export function rendererAttrappe(o = {}) {
  const aufrufe = [];
  return {
    aufrufe,
    audible: (device) => !o.silent?.includes(device),
    pruefe: (id) => { if (o.verweigert?.includes(id)) throw new PresetVorhoerFehler(422, 'vorhoeren_nicht_moeglich', 'no'); },
    vorhoer: async (id, opt) => {
      aufrufe.push(id);
      if (!opt?.bank) throw new Error('the bench must render in bank mode');
      await WARTE(o.verzoegerung ?? 2);
      if (o.scheitert?.includes(id)) throw new PresetVorhoerFehler(503, 'render_fehlgeschlagen', 'boom');
      return { schluessel: `k-${id}`, datei: `/cache/${id.replace(/[:/]/g, '_')}.wav`, aus_cache: false, dauer_s: 7.5, spitze_db: -6, rms_db: -9, render_ms: 1, bpm: 128, takte: 4, genre: 'techno', lufs_i: -18, true_peak_dbtp: -2 };
    },
  };
}

export function ausgangAttrappe(name, o = {}) {
  const a = { name, gespielt: [], gestoppt: 0, kopfhoerer: o.kopfhoerer ?? true, nr: 0, beendet: 0 };
  a.neuerKlick = () => ++a.nr;
  a.spiele = async (e, klick) => { if (o.fehler) throw o.fehler; if (klick !== undefined && klick !== a.nr) { const { VorhoerFehler } = await import('../../prelisten.ts'); throw new VorhoerFehler(409, 'ueberholt'); } a.gespielt.push(e); a.zuletzt = e; };
  a.stoppe = () => { a.gestoppt++; a.nr++; };
  a.stand = async () => ({ spielt: a.gespielt.length > 0, kopfhoerer: a.kopfhoerer });
  a.ende = async () => { a.beendet++; };
  return a;
}

// The repo's demo graphs: a draft names a graph, and the installed device folder of this machine is not there on a runner.
export const DEMO_GRAPHEN = fileURLToPath(new URL('../../../instruments/modular_dsp/demos', import.meta.url));

export function bankAufbau(t, o = {}) {
  const s = speicherMit(t, o.namen);
  const urteile = new HoerbankUrteile(s.speicher.nutzer);
  s.speicher.verborgen = urteile.verborgen;
  const renderer = rendererAttrappe(o.renderer);
  const kopf = ausgangAttrappe('kopfhoerer', { kopfhoerer: o.kopfhoerer ?? true });
  const laut = o.ohneLautsprecher ? null : ausgangAttrappe('lautsprecher');
  const live = { an: o.klingt ?? false };
  const logs = [];
  const lager = o.entwuerfe ? new EntwurfLager({ speicher: s.speicher, pruefe: (id) => renderer.pruefe(id), graphenOrdner: DEMO_GRAPHEN }) : undefined;
  const memory = o.memory ? benchOutputFile(s.speicher.nutzer) : undefined;
  const bank = new Hoerbank({ memory, speicher: s.speicher, urteile, renderer, entwuerfe: lager, kopfhoerer: kopf, lautsprecher: laut, klingt: () => live.an, wache_ms: 20, log: (z) => logs.push(z), voraus: o.voraus });
  t.after(async () => { await bank.ende(); });
  return { ...s, urteile, renderer, kopf, laut, live, bank, logs, lager, memory };
}

/** A draft as the hand or the page sends it: a Baukasten graph with knob values and a description. */
export function entwurf(name, o = {}) {
  return { name, graph: 'amiga', werte: { knob1: 0.2, knob5: 0.5, ...(o.werte ?? {}) },
    beschreibung: { art: 'lead', unterart: 'poly', charakter: ['dirty'], genre: ['electro'], einsatz: ['drop'], energie: 5, text: `${name} draft for the bench.` }, ...(o.rest ?? {}) };
}
