// I08: Zuordnung, Freigabe und Latenz als reine Übergänge Konfig -> Konfig. F3 (Andreas 2026-10-22): externe Eingänge nur nach Einzelfreigabe durch Andreas.
import { profil } from './profile.ts';
import { capturePairs, type Erkennung } from './pwdump.ts';
import { CONTROLLER_PLAETZE, ENCODER_FAKTOR_MAX, ENCODER_FAKTOR_MIN, GeraeteFehler, LEAD_MAX, MIDI_VERSATZ_MAX, encoderFaktorGueltig, portName, type Konfig, type Latenz, type Lead } from './store.ts';
import { pultDevicePorts } from '../../../contract/pult.ts';

export type Quelle = 'andreas' | 'cypher';
const ungueltig = (t: string): never => { throw new GeraeteFehler('argument_ungueltig', 400, t); };
const nurAndreas = (q: Quelle, grund = 'nur_andreas'): void => { if (q !== 'andreas') throw new GeraeteFehler(grund, 403, 'only the human changes devices and releases inputs for Cypher'); };

function ports(d: Record<string, unknown>): string[] | null {
  if (d.ports === undefined) return null;
  if (!Array.isArray(d.ports) || d.ports.length < 1 || d.ports.length > 2 || !d.ports.every(portName)) return ungueltig('ports: 1 or 2 port names (no tab, no line break)');
  return d.ports as string[];
}

export function setzeEingang(alt: Konfig, quelle: Quelle, d: Record<string, unknown>, erk: Erkennung): Konfig {
  if (!Number.isInteger(d.k) || (d.k as number) < 1 || (d.k as number) > 4) ungueltig('k: 1 to 4');
  const k = structuredClone(alt);
  const e = k.eingaenge[(d.k as number) - 1];
  if (d.name !== undefined) {
    if (typeof d.name !== 'string' || d.name.length < 1 || d.name.length > 40) ungueltig('name: 1 to 40 characters');
    nurAndreas(quelle);
    e.name = d.name as string;
  }
  if (d.ports !== undefined && (!('profil' in d) || d.profil === null)) ungueltig('ports: only together with a profile');
  if (d.knoten !== undefined && (!('profil' in d) || d.profil === null)) ungueltig('knoten: only together with a profile');
  if (d.knoten !== undefined && !portName(d.knoten)) ungueltig('knoten: a node name (no tab, no line break)');
  if (d.knoten !== undefined && d.ports !== undefined) ungueltig('knoten: not together with ports (explicit ports already name the device)');
  if (d.pair !== undefined && (!('profil' in d) || d.profil === null)) ungueltig('pair: only together with a profile');
  if (d.pair !== undefined && d.ports !== undefined) ungueltig('pair: not together with ports');
  if ('profil' in d) {
    nurAndreas(quelle);
    if (d.profil === null) {
      e.profil = null; e.audio = null; e.frei_fuer_cypher = false; e.latenz = null; delete e.kind; delete e.midi_out; delete e.lead;
    } else {
      const p = profil(d.profil);
      if (!p) throw new GeraeteFehler('profil_unbekannt', 400, `profile ${String(d.profil)}`);
      if (!p.audio) throw new GeraeteFehler('profil_ohne_audio', 400, `${p.name} has no audio input`);
      const eigene = ports(d);
      // ein Knoten ohne Ports lässt sich nicht verbinden; T5a: `knoten` wählt unter mehreren passenden Knoten einen bestimmten, sonst der erste
      const q = erk.audio.find((x) => p.audio!.passt(x) && x.ports.length > 0 && (d.knoten === undefined || x.knoten === d.knoten));
      if (!q && !eigene) throw new GeraeteFehler('geraet_nicht_da', 409, `${p.name} is not connected (or give ports explicitly)`);
      // a card with several capture pairs: `pair` (from 1) picks one, the first without it
      const pairs = q ? capturePairs(q.ports) : [];
      if (d.pair !== undefined && !eigene && (!Number.isInteger(d.pair) || (d.pair as number) < 1 || (d.pair as number) > pairs.length)) {
        ungueltig(`pair: 1 to ${pairs.length}, the capture pairs of this device`);
      }
      // Knoten und Ports stammen immer vom selben Gerät: ausdrückliche Ports bestimmen auch den Knoten
      const neu = eigene ? { knoten: eigene[0].split(':')[0], ports: eigene } : { knoten: q!.knoten, ports: pairs[((d.pair as number | undefined) ?? 1) - 1] };
      // eine Freigabe gilt für Eingang und Gerät: dieselben Ports am selben Knoten, sonst fällt sie zurück
      const gleich = e.profil === p.id && e.audio !== null && e.audio.knoten === neu.knoten
        && e.audio.ports.length === neu.ports.length && e.audio.ports.every((x, i) => x === neu.ports[i]);
      e.profil = p.id;
      e.audio = neu;
      if (!gleich) { e.frei_fuer_cypher = false; e.latenz = null; delete e.midi_out; delete e.lead; }   // Freigabe und Latenzprofil gehören zum Gerät (Spec 4.4)
    }
  }
  if (d.frei_fuer_cypher !== undefined) {
    nurAndreas(quelle, 'freigabe_nur_andreas');
    if (typeof d.frei_fuer_cypher !== 'boolean') ungueltig('frei_fuer_cypher: true or false');
    if (d.frei_fuer_cypher && !e.audio) throw new GeraeteFehler('eingang_leer', 409, 'there is no device on this input to release');
    e.frei_fuer_cypher = d.frei_fuer_cypher;
  }
  return k;
}

export function setzeMidi(alt: Konfig, quelle: Quelle, d: Record<string, unknown>, erk: Erkennung): Konfig {
  const k = structuredClone(alt);
  if (d.port !== undefined && (!('profil' in d) || d.profil === null)) ungueltig('port: only together with a profile');
  if (d.port !== undefined && !portName(d.port)) ungueltig('port: a port name (no tab, no line break)');
  if ('profil' in d) {
    nurAndreas(quelle);
    if (d.profil === null) { k.midi = { profil: null, port: null, frei_fuer_cypher: false }; return k; }
    const p = profil(d.profil);
    if (!p) throw new GeraeteFehler('profil_unbekannt', 400, `profile ${String(d.profil)}`);
    if (!p.midi) throw new GeraeteFehler('profil_ohne_midi', 400, `${p.name} has no MIDI input`);
    const q = erk.midi.find((x) => p.midi!.passt(x));
    const eigene = d.port === undefined ? null : d.port as string;
    if (!q && !eigene) throw new GeraeteFehler('geraet_nicht_da', 409, `${p.name} is not connected (or give port explicitly)`);
    if ((k.controller ?? []).some((c) => c.port === (eigene ?? q!.port))) throw new GeraeteFehler('port_vergeben', 409, 'this device already sits on a controller place');
    const gleich = k.midi.profil === p.id && k.midi.port === (eigene ?? q!.port);
    // release and offset belong to the device (spec 4.4): another profile or port takes both away
    k.midi = { profil: p.id, port: eigene ?? q!.port, frei_fuer_cypher: gleich ? k.midi.frei_fuer_cypher : false,
      ...(gleich && k.midi.versatz_samples !== undefined ? { versatz_samples: k.midi.versatz_samples } : {}),
      ...(gleich && k.midi.encoder_faktor !== undefined ? { encoder_faktor: k.midi.encoder_faktor } : {}),   // the factor belongs to the device on the place
      ...(k.midi.folgen ? { folgen: true } : {}) };   // the follow flag belongs to the place, not to the device
  }
  if (d.versatz_samples !== undefined) {   // 1.8 T8: like a cable latency, a value without Andreas' own measurement would be invented
    nurAndreas(quelle, 'latenz_nur_andreas');
    const v = d.versatz_samples;
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > MIDI_VERSATZ_MAX) ungueltig(`versatz_samples: an integer from 0 to ${MIDI_VERSATZ_MAX}`);
    if (!k.midi.port) throw new GeraeteFehler('eingang_leer', 409, 'there is no device on this input');
    k.midi.versatz_samples = v as number;
  }
  if (d.frei_fuer_cypher !== undefined) {
    nurAndreas(quelle, 'freigabe_nur_andreas');
    if (typeof d.frei_fuer_cypher !== 'boolean') ungueltig('frei_fuer_cypher: true or false');
    if (d.frei_fuer_cypher && !k.midi.port) throw new GeraeteFehler('eingang_leer', 409, 'there is no device on this input to release');
    k.midi.frei_fuer_cypher = d.frei_fuer_cypher;
  }
  return k;
}

// A controller on one of the places 2..8 (place 1 is the MIDI input above). {port} without platz takes the lowest free place; {platz, port: null}
// frees the place (its learn table stays in the controller folder and comes back with the next device on that place); {platz, name} renames.
// Cypher may set a controller place and its follow flag too (Andreas, 2026-11-18: "was für ein quatsch das nur ich follow umstellen"): a MIDI controller
// is no audio input, nothing is released by it. The audio inputs, their release and the cable latency above stay his.
export function setzeController(alt: Konfig, quelle: Quelle, d: Record<string, unknown>): Konfig {
  void quelle;
  const k = structuredClone(alt);
  const liste = k.controller ?? [];
  if (d.encoder_faktor !== undefined) {   // sensitivity of the knobs of a place: the value alone (0.25..8), or null for the catalogue value of the model
    if (d.encoder_faktor !== null && !encoderFaktorGueltig(d.encoder_faktor)) ungueltig(`encoder_faktor: a number from ${ENCODER_FAKTOR_MIN} to ${ENCODER_FAKTOR_MAX}, or null for the default of the model`);
    if (!Number.isInteger(d.platz) || (d.platz as number) < 1 || (d.platz as number) > CONTROLLER_PLAETZE) ungueltig(`platz: 1 to ${CONTROLLER_PLAETZE}, the place whose knobs are set`);
    if (d.port !== undefined || d.folgen !== undefined || d.name !== undefined) ungueltig('encoder_faktor: not together with port, folgen or name; set it on its own');
    const c = d.platz === 1 ? k.midi : liste.find((x) => x.platz === d.platz);
    if (!c || (d.platz === 1 && !k.midi.port)) throw new GeraeteFehler('eingang_leer', 409, 'there is no device on this place');
    if (d.encoder_faktor === null) delete c.encoder_faktor; else c.encoder_faktor = d.encoder_faktor as number;
    return k;
  }
  if (d.folgen !== undefined) {   // controller follow: the flag alone, for place 1 (midi.folgen) or a place 2..8 (its entry)
    if (typeof d.folgen !== 'boolean') ungueltig('folgen: true or false');
    if (!Number.isInteger(d.platz) || (d.platz as number) < 1 || (d.platz as number) > CONTROLLER_PLAETZE) ungueltig(`platz: 1 to ${CONTROLLER_PLAETZE}, the place that follows`);
    if (d.port !== undefined) ungueltig('folgen: not together with port; set the flag on its own');
    const c = d.platz === 1 ? k.midi : liste.find((x) => x.platz === d.platz);
    if (!c || (d.platz === 1 && !k.midi.port)) throw new GeraeteFehler('eingang_leer', 409, 'there is no device on this place');
    if (d.folgen) c.folgen = true; else delete c.folgen;
    return k;
  }
  if (d.platz !== undefined && (!Number.isInteger(d.platz) || (d.platz as number) < 2 || (d.platz as number) > CONTROLLER_PLAETZE)) ungueltig(`platz: 2 to ${CONTROLLER_PLAETZE} (place 1 is the MIDI input)`);
  if (d.name !== undefined && (typeof d.name !== 'string' || d.name.length < 1 || d.name.length > 40)) ungueltig('name: 1 to 40 characters');
  if (d.port === null) {
    if (d.platz === undefined) ungueltig('platz: which place to free');
    const rest = liste.filter((c) => c.platz !== d.platz);
    if (rest.length === liste.length) throw new GeraeteFehler('eingang_leer', 409, 'there is no device on this place');
    if (rest.length) k.controller = rest; else delete k.controller;
    return k;
  }
  if (d.port === undefined) {   // rename only
    const c = liste.find((x) => x.platz === d.platz);
    if (!c || d.name === undefined) return ungueltig('port: a port name, or null to free the place');
    c.name = d.name as string;
    return k;
  }
  if (!portName(d.port)) ungueltig('port: a port name (no tab, no line break)');
  const port = d.port as string;
  const dort = liste.find((c) => c.port === port);
  if (k.midi.port === port || (dort && dort.platz !== (d.platz ?? dort.platz))) throw new GeraeteFehler('port_vergeben', 409, 'this device already sits on another place');
  const platz = (d.platz as number | undefined) ?? dort?.platz ?? [2, 3, 4, 5, 6, 7, 8].find((p) => !liste.some((c) => c.platz === p));
  if (platz === undefined) throw new GeraeteFehler('kein_platz_frei', 409, `all ${CONTROLLER_PLAETZE} controller places are taken`);
  const alt1 = liste.find((c) => c.platz === platz);
  const selbe = alt1?.port === port ? alt1 : undefined;   // the same device again keeps its name; the name belongs to the device
  const name = (d.name as string | undefined) ?? selbe?.name;
  // the follow flag belongs to the place (as midi.folgen does for place 1): another port on the place keeps it
  k.controller = [...liste.filter((c) => c.platz !== platz), { platz, port, ...(name !== undefined ? { name } : {}), ...(alt1?.folgen ? { folgen: true } : {}), ...(selbe?.encoder_faktor !== undefined ? { encoder_faktor: selbe.encoder_faktor } : {}) }].sort((a, b) => a.platz - b.platz);
  return k;
}

// External instruments (spec 2026-12-23 I2, I5): the MIDI cable of an input's instrument, {k, to, channel?}; to null takes it off. A cable that another instrument
// already uses (MIDI Thru) gives the same device port; otherwise the device keeps its port, or takes the first free one. The lead was measured over one cable: another
// cable is measured again, another channel is not.
export function setzeMidiOut(alt: Konfig, quelle: Quelle, d: Record<string, unknown>): Konfig {
  nurAndreas(quelle);
  if (!Number.isInteger(d.k) || (d.k as number) < 1 || (d.k as number) > alt.eingaenge.length) ungueltig(`k: 1 to ${alt.eingaenge.length}`);
  const k = structuredClone(alt);
  const e = k.eingaenge[(d.k as number) - 1];
  if (d.to === null) { delete e.midi_out; delete e.lead; return k; }
  if (!portName(d.to)) ungueltig('to: the MIDI port the cable is on (no tab, no line break), or null');
  const to = d.to as string;
  if (d.channel !== undefined && (!Number.isInteger(d.channel) || (d.channel as number) < 1 || (d.channel as number) > 16)) ungueltig('channel: 1 to 16');
  if (!e.audio) throw new GeraeteFehler('eingang_leer', 409, 'there is no device on this input');
  const others = k.eingaenge.filter((x) => x !== e && x.midi_out);
  const used = new Set(others.map((x) => x.midi_out!.port));
  const own = e.midi_out && !used.has(e.midi_out.port) ? e.midi_out.port : undefined;
  const port = others.find((x) => x.midi_out!.to === to)?.midi_out!.port ?? own ?? pultDevicePorts.find((p) => !used.has(p));
  if (port === undefined) throw new GeraeteFehler('midi_port_taken', 409);
  if (e.midi_out?.to !== to) delete e.lead;
  e.midi_out = { to, channel: (d.channel as number | undefined) ?? e.midi_out?.channel ?? 1, port };
  return k;
}

/** The lead of the instrument on input `k`, measured by ALIGN or typed in; null forgets it. Only the owner (spec I12). */
export function setzeLead(alt: Konfig, quelle: Quelle, k: number, lead: Lead | null): Konfig {
  nurAndreas(quelle);
  const neu = structuredClone(alt);
  const e = neu.eingaenge[k - 1];
  if (!e?.midi_out) ungueltig('this input has no instrument with a MIDI cable');
  if (lead === null) { delete e.lead; return neu; }
  if (!Number.isInteger(lead.samples) || lead.samples < 0 || lead.samples > LEAD_MAX) ungueltig(`lead: 0 to ${LEAD_MAX} samples`);
  e.lead = lead;
  return neu;
}

// Task 12 benutzt es; hier steht die Form, damit alle Übergänge an einem Ort liegen.
export function setzeLatenz(alt: Konfig, quelle: Quelle, d: Record<string, unknown>, jetzt: () => string = () => new Date().toISOString()): Konfig {
  if (!Number.isInteger(d.k) || (d.k as number) < 1 || (d.k as number) > 4) ungueltig('k: 1 to 4');
  const art = d.art;
  if (art !== 'software' && art !== 'kabel') ungueltig('art: software or kabel');
  if (art === 'kabel') nurAndreas(quelle, 'latenz_nur_andreas');   // die Kabelschleife kann nur er stecken; ein Wert ohne sie wäre erfunden
  const zahl = (f: string, min: number, max: number, ganz = false): number => {
    const v = d[f];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (ganz && !Number.isInteger(v))) return ungueltig(`${f}: ${min} to ${max}`);
    return v;
  };
  const l: Latenz = { samples: zahl('samples', 0, 48000), streuung: zahl('streuung', 0, 48000), min: zahl('min', 0, 96000), max: zahl('max', 0, 96000),
    laeufe: zahl('laeufe', 20, 10000, true), quantum: zahl('quantum', 16, 8192, true), rate: zahl('rate', 8000, 192000, true), art, gemessen_am: jetzt() };
  if (l.min > l.max) ungueltig('min: not above max');
  const k = structuredClone(alt);
  const e = k.eingaenge[(d.k as number) - 1];
  if (!e.audio) throw new GeraeteFehler('eingang_leer', 409, 'there is no device on this input');
  // Spec 1.8 Z. 226: Cypher legt kein Latenzprofil an, das Kabel braucht. Auch art software überschreibt keine Kabelmessung (Nachzug R2, M1)
  if (e.latenz?.art === 'kabel') nurAndreas(quelle, 'latenz_nur_andreas');
  e.latenz = l;
  return k;
}
