// I08: Bereich geraete. GET /geraete (Lage: Eingänge, erkannte Quellen, Profile, Kern-Zustand), POST /geraete/eingang, /geraete/midi, /geraete/controller, /geraete/latenz.
// Schreiben nur mit fremdePost (Router); Quelle aus x-djk-quelle. Zuordnung und Freigabe nur andreas (F3). Kanten-Datei und Konfiguration werden atomar
// geschrieben; Hotplug ändert sie nicht (der Verbinder des Kerns holt Kanten nach, sobald beide Ports da sind).
// Setting a device up (spec 2026-12-23): POST /geraete/lauschen (the levels of the free capture inputs, the dialog asks a few times a second) and
// POST /geraete/neu (one of them becomes a device with a kind and a name). Both only the human. POST /geraete/midi_out: the MIDI cable of an instrument
// (spec 2026-12-23 I5; only the human), also named in /geraete/neu; the edge file wires the core's device port to it.
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { grundText } from '../../http/reasons.ts';
import { json } from '../../http/transport.ts';
import { leseKoerper } from '../proj/area.ts';
import { ProjFehler } from '../proj/session.ts';
import { eingangsKantenDatei, geraeteDatei } from '../../paths.ts';
import { setzeController, setzeEingang, setzeLatenz, setzeMidi, setzeMidiOut, type Quelle } from './change.ts';
import { baueKantenText } from './edges.ts';
import { schreibeAtomar } from '../../atomar.ts';
import { PROFILE, profil } from './profile.ts';
import { pwDumpErkenne, LEER, type Erkennung } from './pwdump.ts';
import { GeraeteFehler, GeraeteSpeicher, controllerPlaetze, type Konfig } from './store.ts';
import { echteGeraeteErlaubt, istEchtesGeraet } from './lock.ts';
import { Listener, type ChannelLevel, type ListenSource } from './listen.ts';
import { inputPlaceNumbers } from './place_input.ts';
import { cableSockets, defaultNames, freeInputs, freeSlots, listenable, masterInputs, present, setUpDevice, studioCards, twinCards } from './setup.ts';

// beiAenderung: called after every written change of the devices file (the controller follow re-resolves when a place starts following or its device changes)
export interface GeraeteOptionen { beiAenderung?: () => void; konfigPfad?: string; kantenPfad?: string; erkenne?: () => Promise<Erkennung>; cacheMs?: number; jetzt?: () => number; kernFristMs?: number;
  echteGeraete?: boolean;   // real MIDI devices may be wired; default: the production instance yes, a test instance only with CYPHERDJ_ECHTE_GERAETE=1 (lock.ts)
  lauscher?: { levels(sources: readonly ListenSource[]): Map<string, ChannelLevel[]> };   // the levels of free inputs (listen.ts)
  reserviert?: () => number[];    // core pairs no device may take (the pair of the voice player)
  masterSink?: () => string | null    // the sink the studio plays on: the inputs of its card (and of the S8) come first in the setup
  plaetze?: () => readonly { typ: string; device?: string; pair?: number }[] | null }   // the places the core plays: GET /geraete names them per input

const num = (x: unknown): number => Number(x ?? 0);

export function geraeteBereich(ctx: BereichKontext, opt: GeraeteOptionen = {}): Bereich {
  const speicher = new GeraeteSpeicher(opt.konfigPfad ?? geraeteDatei());
  const kantenPfad = opt.kantenPfad ?? eingangsKantenDatei();
  const erkenneRoh = opt.erkenne ?? pwDumpErkenne;
  const uhr = opt.jetzt ?? Date.now, kernFrist = opt.kernFristMs ?? 2000;
  const echte = opt.echteGeraete ?? echteGeraeteErlaubt();
  const gesperrt = (port: string | null): boolean => !echte && port !== null && istEchtesGeraet(port);   // a real device this instance does not wire
  let kern: Record<string, number> | null = null;       // letzter /zustand/ein
  let kernZeit = 0;                                     // Gesamtreview m4: wann er kam; der Kern meldet im Takt der Pegel (50 ms), 2 s Schweigen heißt: unbekannt
  const pegel = new Map<string, number>();              // letzter /pegel je ein/<k>
  let cache: { bis: number; p: Promise<Erkennung> } | null = null;
  const erkenne = (): Promise<Erkennung> => {           // eine Abfrage je Sekunde, gemeinsam genutzt
    const jetzt = Date.now();
    if (!cache || cache.bis <= jetzt) cache = { bis: jetzt + (opt.cacheMs ?? 1000), p: erkenneRoh() };
    return cache.p;
  };
  const schreibeAlles = (k: Konfig): void => { speicher.schreibe(k); schreibeAtomar(kantenPfad, baueKantenText(k, echte)); };
  // Beim Start die Kanten-Datei zur vorhandenen Konfiguration herstellen (der Kern liest sie bei seinem Start). Ohne Konfigurationsdatei: nichts anfassen.
  try { if (speicher.existiert()) schreibeAtomar(kantenPfad, baueKantenText(speicher.lies(), echte)); } catch (e) { ctx.log({ typ: 'geraete_start_fehler', fehler: (e as Error).message }); }

  async function lage(): Promise<Record<string, unknown>> {
    let erk = LEER, erkennung = 'ok';
    try { erk = await erkenne(); } catch (e) { erkennung = 'nicht_verfuegbar'; ctx.log({ typ: 'geraete_erkennung_fehler', fehler: (e as Error).message }); }
    const k = speicher.lies();
    const lebt = kern !== null && uhr() - kernZeit <= kernFrist;
    const maske = lebt ? (kern?.verbunden ?? 0) : 0;
    const vb = (bit: number): boolean | null => (lebt ? (maske & bit) !== 0 : null);   // null = unbekannt (Kern still oder noch nie gehört)
    const plaetze = opt.plaetze?.() ?? null, auf = plaetze ? inputPlaceNumbers(k, plaetze) : null;   // null: not known, no key
    return {
      erkennung,
      eingaenge: k.eingaenge.map((e) => ({
        ...e,
        ...(auf && e.audio ? { plaetze: auf.get(e.k) ?? [] } : {}),
        da: !!e.audio && e.audio.ports.every((p) => erk.audio.some((q) => q.ports.includes(p))),
        verbunden: vb(1 << (e.k - 1)),
        pegel_db: pegel.get(`ein/${e.k}`) ?? null,
        audio_hinweis: e.profil ? (profil(e.profil)?.audio?.hinweis ?? '') : '',
      })),
      echte_geraete: echte,   // false: a test instance, real devices are listed as present and never connected
      midi: { ...k.midi, da: !!k.midi.port && erk.midi.some((m) => m.port === k.midi.port), gesperrt: gesperrt(k.midi.port), verbunden: gesperrt(k.midi.port) ? false : vb(256) },
      // every controller place (1 = the MIDI input above): bit 7 + platz of the kern's mask says whether its raw input midi_ein_<platz> is linked
      controller: controllerPlaetze(k).map((c) => ({ ...c, da: erk.midi.some((m) => m.port === c.port), gesperrt: gesperrt(c.port), verbunden: gesperrt(c.port) ? false : vb(1 << (7 + c.platz)) })),
      quellen: { ...erk, midi: erk.midi.map((m) => ({ ...m, gesperrt: gesperrt(m.port) })) },
      profile: PROFILE.map((p) => ({ id: p.id, name: p.name, audio: p.audio !== null, midi: p.midi !== null, audio_hinweis: p.audio?.hinweis ?? '' })),
      kern: { ein: lebt ? kern : null },
    };
  }

  const antwort = (e: unknown): { code: number; j: Record<string, unknown> } => {
    if (e instanceof GeraeteFehler) return { code: e.code, j: { fehler: e.grund, text: e.text || grundText(e.grund) } };
    if (e instanceof ProjFehler) return { code: e.code, j: { fehler: e.fehler, text: grundText(e.fehler), ...e.extra } };
    ctx.log({ typ: 'geraete_fehler', fehler: (e as Error)?.message ?? String(e) });
    return { code: 500, j: { fehler: 'intern', text: grundText('intern') } };
  };
  const lauscher = opt.lauscher ?? new Listener({ log: (z) => ctx.log(z) });
  const reserviert = opt.reserviert ?? ((): number[] => []);
  // the levels of the free inputs, from one recording per card; the loudest channel of a pair is the pair's level. others: also the inputs of other cards
  async function lauschen(others: boolean): Promise<Record<string, unknown>> {
    const erk = await erkenne();
    const k = speicher.lies(), frei = freeInputs(erk, k, echte);
    // The inputs of the studio's card and of the S8 come first; a room microphone, a webcam or a headset on another card is never picked by itself, and recorded
    // only while the dialog shows it: recording a Bluetooth headset can switch it to telephony.
    const sink = opt.masterSink?.() ?? null, own = masterInputs(sink);
    const cards = studioCards(present(erk, echte), sink);
    const shown = frei.filter((f) => others || cards.first(f.node)), karten = new Set(shown.map((f) => f.node));
    const levels = lauscher.levels(listenable(erk, echte).filter((q) => karten.has(q.knoten))
      .map((q) => ({ node: q.knoten, channels: q.ports.length, ...(q.positions ? { positions: q.positions } : {}) })));
    const laut = (node: string, kanaele: number[], f: (x: ChannelLevel) => number): number =>
      Math.round(Math.max(-200, ...kanaele.map((c) => { const x = levels.get(node)?.[c]; return x ? f(x) : -200; })) * 10) / 10;
    return {
      card_missing: cards.missing,
      master_s8: own === null || /Traktor_Kontrol_S8/i.test(own),
      twins: twinCards(erk, echte),
      inputs: shown.map((f) => ({ id: f.id, label: f.label, pair: f.pair, s8: f.s8, auto: cards.auto(f.node), other: !cards.first(f.node),
        now_db: laut(f.node, f.channels, (x) => x.now_db), max_db: laut(f.node, f.channels, (x) => x.max_db) })),
      other_inputs: frei.filter((f) => !cards.first(f.node)).length,
      devices: k.eingaenge.filter((e) => e.audio !== null).map((e) => ({ k: e.k, name: e.name })),
      slots: freeSlots(k, reserviert()),
      names: defaultNames(k),
      cables: cableSockets(erk, k),
    };
  }
  const lauschRoute: Route = { methode: 'POST', pfad: '/geraete/lauschen', schutz: 'fremdePost', handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
    const quelle = ctx.quelle();
    try {
      const d = await leseKoerper(q);
      if (quelle !== 'andreas') throw new GeraeteFehler('nur_andreas', 403);
      json(a, 200, { ok: true, ...(await lauschen(d.others === true)) });
    } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
  } };
  let kette: Promise<unknown> = Promise.resolve();   // Schreibwege nacheinander
  // zusatz: what the answer carries beside the state (the device a setup created)
  const schreib = (pfad: string, f: (k: Konfig, d: Record<string, unknown>, q: Quelle, erk: Erkennung) => Konfig, zusatz?: () => Record<string, unknown>): Route => ({
    methode: 'POST', pfad, schutz: 'fremdePost',
    handler: async (q: http.IncomingMessage, a: http.ServerResponse) => {
      const quelle = ctx.quelle();
      const lauf = kette.then(async () => {
        const d = await leseKoerper(q);
        let erk = LEER;
        try { erk = await erkenne(); } catch { /* ohne Erkennung nur mit ausdrücklichen Ports */ }
        const alt = speicher.lies();
        const neu = f(alt, d, quelle, erk);
        const wired = (k: Konfig): (string | null)[] => [k.midi.port, ...(k.controller ?? []).map((c) => c.port), ...k.eingaenge.map((e) => e.midi_out?.to ?? null)];
        const neuePorts = wired(neu).filter((p): p is string => p !== null && !wired(alt).includes(p));
        if (neuePorts.some(gesperrt)) throw new GeraeteFehler('echte_geraete_gesperrt', 409);   // nothing is written: the real devices stay with the production instance
        schreibeAlles(neu);
        cache = null;
        try { opt.beiAenderung?.(); } catch (e) { ctx.log({ typ: 'geraete_haken_fehler', fehler: (e as Error).message }); }
        const extra = zusatz?.() ?? {};   // read before the next write of the chain
        return { ...(await lage()), ...extra };
      });
      kette = lauf.catch(() => undefined);
      try { json(a, 200, { ok: true, ...(await lauf) }); } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
    },
  });
  let angelegt: Record<string, unknown> = {};
  const neuRoute = schreib('/geraete/neu', (k, d, q, erk) => {
    const r = setUpDevice(k, q, d, erk, reserviert(), echte);
    angelegt = { device: r.name, k: r.k };
    return r.konfig;
  }, () => angelegt);
  return {
    name: 'geraete',
    routen: () => [
      { methode: 'GET', pfad: '/geraete', schutz: 'offen', handler: async (_q: http.IncomingMessage, a: http.ServerResponse) => {
        try { json(a, 200, await lage()); } catch (e) { const r = antwort(e); json(a, r.code, r.j); }
      } },
      schreib('/geraete/eingang', (k, d, q, erk) => setzeEingang(k, q, d, erk)),
      schreib('/geraete/midi', (k, d, q, erk) => setzeMidi(k, q, d, erk)),
      schreib('/geraete/controller', (k, d, q) => setzeController(k, q, d)),
      schreib('/geraete/latenz', (k, d, q) => setzeLatenz(k, q, d)),
      schreib('/geraete/midi_out', (k, d, q) => setzeMidiOut(k, q, d)),
      lauschRoute,
      neuRoute,
    ],
    ereignis(adresse: string, f: Record<string, unknown>): void {
      if (adresse === '/zustand/ein') { kernZeit = uhr(); kern = { verbunden: num(f.verbunden), midi_gesehen: num(f.midi_gesehen), midi_verloren: num(f.midi_verloren), midi_sample: num(f.midi_sample), flanke_sample: num(f.flanke_sample) }; }
      else if (adresse === '/pegel' && typeof f.kanal === 'string' && f.kanal.startsWith('ein/')) pegel.set(f.kanal, num(f.spitze_db));
    },
  };
}
