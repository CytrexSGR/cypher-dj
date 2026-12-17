// A machine cell as a MIDI file (RAWLINE task 18): POST /maschine/midi_hinaus {platz, spur, slot} writes the cell as a .mid into the project folder
// (`maschine-midi/`), POST /maschine/midi_herein {platz, spur, slot, datei | daten_b64, label?} reads a file and writes the slot (command
// maschine_midi_herein, one undo step; answer as /maschine/noten). `datei` is a file name in that folder (or in the project folder itself) or an absolute path.
import fs from 'node:fs';
import path from 'node:path';
import { MASCHINEN_ZELLEN, type Projekt } from '../../project/model.ts';
import { SmfFehler, leseSmf } from '../../project/smf.ts';
import { bassProfilOderLowline } from '../../project/machine_bass_punkte.ts';
import { artenVon, graphenVon } from '../../project/machine_kind.ts';
import { smfZuMidiNoten, zelleZuSmf } from '../../project/machine_midi_zelle.ts';
import { sicherName } from '../../project/export_midi.ts';
import { leseBytes } from '../proj/midi_import.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { NotenHost, PlatzNr, Quelle } from './machine_notes.ts';

export const MIDI_ORDNER = 'maschine-midi';
export interface MidiHost extends NotenHost { offen(): { projekt: Projekt; ordner: string } }

const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
const ganz = (d: Record<string, unknown>, k: string, bis: number): number => {
  const v = d[k];
  return typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > bis ? ungueltig(`${k}: integer 1..${bis} expected`) : v;
};
const nurFelder = (d: Record<string, unknown>, erlaubt: string[]): void => {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
};

export function midiHinausRoute(d: Record<string, unknown>, host: MidiHost, quelle: Quelle): Antwort {
  nurFelder(d, ['platz', 'spur', 'slot']);
  const platz = ganz(d, 'platz', 4) as PlatzNr, spur = ganz(d, 'spur', MASCHINEN_ZELLEN), slot = ganz(d, 'slot', MASCHINEN_ZELLEN);
  host.ki(quelle);
  host.brauchLive();
  const { projekt: p, ordner } = host.offen();
  const e = host.maschineDa(p, platz) as { spuren: Projekt['spuren']; m?: unknown };
  if (spur > e.spuren.length) ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
  const s = e.spuren[spur - 1];
  const zelle = s.mzellen?.[slot - 1] ?? null;
  if (!zelle) throw new ProjFehler(409, 'muster_leer', { text: 'that pattern slot is empty; write a pattern there first' });
  const g = (p.gruppen ?? []).find((x) => x.id === s.ausgang?.id && x.maschine);
  const spuren = p.spuren.filter((x) => x.ausgang?.id === g?.id), i = spuren.indexOf(s);
  if (!g || artenVon(g.maschine!, spuren)[i] !== 'bass') ungueltig('MIDI out works on a bass track (lowline or rawline), not on this one');
  const profil = bassProfilOderLowline(graphenVon(spuren)[i], g.maschine!.typ);
  const bytes = zelleZuSmf(zelle, profil, { titel: zelle.name, tempo_bpm: p.tempo_bpm, taktart: p.taktart });
  const datei = `m${platz}-${spur}-${slot}-${sicherName(zelle.name)}.mid`;
  fs.mkdirSync(path.join(ordner, MIDI_ORDNER), { recursive: true });
  fs.writeFileSync(path.join(ordner, MIDI_ORDNER, datei), bytes);
  return { code: 200, j: { ok: true, ordner: MIDI_ORDNER, datei, noten: zelle.noten.length === 0 ? 0 : leseSmf(bytes).notenZahl, bytes: bytes.length } };
}

// the file named by `datei`: a plain name is looked up in maschine-midi/ and then in the project folder; an absolute path is taken as it is
function dateiPfad(datei: unknown, ordner: string): string {
  if (typeof datei !== 'string' || datei === '') return ungueltig('datei: a file name or an absolute path expected');
  if (path.isAbsolute(datei)) return datei;
  if (datei !== path.basename(datei) || datei.startsWith('.')) return ungueltig('datei: a plain file name (no folders) or an absolute path expected');
  const im = path.join(ordner, MIDI_ORDNER, datei);
  return fs.existsSync(im) ? im : path.join(ordner, datei);
}

export function midiHereinRoute(d: Record<string, unknown>, host: MidiHost, quelle: Quelle): Promise<Antwort> {
  nurFelder(d, ['platz', 'spur', 'slot', 'datei', 'daten_b64', 'name', 'label']);
  const platz = ganz(d, 'platz', 4) as PlatzNr, spur = ganz(d, 'spur', MASCHINEN_ZELLEN), slot = ganz(d, 'slot', MASCHINEN_ZELLEN);
  if ((d.datei === undefined) === (d.daten_b64 === undefined)) {
    ungueltig('exactly one of datei (a file name or an absolute path) and daten_b64 (the file as base64) is required');
  }
  if (d.label !== undefined && (typeof d.label !== 'string' || d.label.trim() === '' || d.label.length > 80)) {
    ungueltig('label: text of 1 to 80 characters expected');
  }
  host.ki(quelle);
  host.brauchLive();
  const quellDaten = d.datei !== undefined ? { pfad: dateiPfad(d.datei, host.offen().ordner) } : { daten_b64: d.daten_b64, name: d.name };
  let gelesen = 0;
  const hinweise: string[] = [];
  const antwort = host.schreibe(platz, quelle, typeof d.label === 'string' ? d.label : 'Pattern from MIDI', (p) => {
    const e = host.maschineDa(p, platz);
    if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
    let datei;
    try { datei = leseSmf(leseBytes(quellDaten).bytes); } catch (x) {
      if (x instanceof SmfFehler) throw new ProjFehler(400, x.grund, { detail: x.message });
      throw x;
    }
    const { noten, hinweise: dateiHinweise } = smfZuMidiNoten(datei);
    gelesen = noten.length; hinweise.length = 0; hinweise.push(...dateiHinweise);
    if (noten.length === 0) throw new ProjFehler(400, 'smf_leer', { detail: 'the file holds no note' });
    return [{ befehl: 'maschine_midi_herein', spur_id: e.spuren[spur - 1].id, slot, noten }];
  }, true);
  // one note per step stays and a note past the cell is dropped: say how many of the file did not make it
  return antwort.then((a) => {
    const j = a.j as { zellen?: { zelle?: { noten?: unknown[] } }[]; hinweise?: string[] };
    const geschrieben = j.zellen?.[0]?.zelle?.noten?.length;
    if (a.code === 200 && geschrieben !== undefined && gelesen > geschrieben) {
      hinweise.push(`${gelesen - geschrieben} of ${gelesen} note(s) of the file were dropped (a second note on one step, or a note past the end of the cell)`);
    }
    if (a.code === 200 && hinweise.length > 0) j.hinweise = hinweise;
    return a;
  });
}
