// Request entry of the page server: guards, id handling, the route table of the page itself and its small handlers (methods of Oberflaeche).
// Moved unchanged out of server.ts (pure move): plain functions bound to the Oberflaeche instance with `this`; server.ts installs them by a method table.
import http from 'node:http';
import { postAbgewiesen, quelleAusKopf, gelesenerKoerper, gesendeteAntwort } from '../../http/transport.ts';
import { klassiere, lesbar, type RegieWissen } from '../live/regie.ts';
import { maschineAmPlatz } from '../../project/commands_machine.ts';
import { pruefeHand, type HandAnfrage } from '../../http/hand_schutz.ts';
import { kopfWert } from '../../http/hand_stufe.ts';
import { handLogKopf } from '../../http/hand_log.ts';
import { Router, type Route } from '../../http/router.ts';
import { HarmonieFehler } from '../live/harmonie.ts';
import { istKlangFahrt } from '../live/gewissen.ts';
import { ZIELE, ZIEL_KURVE } from '../../public/curves.js';
import { loeseAlias } from '../../stream_alias.ts';
import { alsAntwort } from '../proj/area.ts';
import { HAND_PRUEFMODUS_TEXT } from '../../public/messages.js';
import { leseLoops } from '../../loops.ts';
import { type Hotcue, type Fassung } from '../../deck_operation.ts';
import { kanalOffen } from '../../hand_operation.ts';
import { Mediathek, bestandIds } from '../../media_library.ts';
import { leseAusgang } from '../../output.ts';
import { oszi } from '../../ear.ts';
import { instanz } from '../../paths.ts';
import { filterGuete, kernToml } from '../proj/config.ts';
import { ereignisseVon } from '../live/strudel_ereignisse.ts';
import { leseLebt, leseMusterStand, setzeAutonom } from '../../../generator/src/pattern_state.mjs';
import { pultContainerPfad, pultPlaces, pultStroeme, pultArrTracks, PULT_ALIAS_STROEME } from '../../../contract/pult.ts';
import type { PlaceNumber } from '../../project/model_types.ts';
import { stromVonKanal } from '../../../contract/streams.ts';
import { geraetePanel } from '../../devices_parameter.ts';
import { externPanel } from '../../project/external.ts';
import { listeGraphen, findeGraph, ladePanel, withGraphTitles } from '../../graphs.ts';
import { panelFarben } from '../learn/box_farbe.ts';
import { kanalBelegung } from '../../graph_belegt.ts';
import { withCardLines } from '../../device_cards.ts';
import { eingebautVonDatei } from '../../graphs_eingebaut.ts';
import { tonhoeheFeld } from '../../graphs_tonhoehe.ts';
import { tiefFeld } from '../../graphs_tief.ts';
import { studioPult, studioModul, studioBlock, liesGraphDatei, istStudioFehler } from '../../graph_studio.ts';   // wave 4: GET /graph/studio
import { liesModulation, schreibeModulation } from '../../modulation.ts';
import { liesKatalog } from '../../modulation_catalog.ts';
import { leseBestand, istOffenesDeck } from '../../server_kopf.ts';
import { withoutSuperseded } from '../live/deck_stems.ts';
import { strudelGruppe } from '../live/strudel_group.ts';
import { schritteAntwort } from '../live/schritte_route.ts';
import { scopeAnswer } from '../live/scope.ts';
import { kitTeileFeld } from '../proj/kit_verbund.ts';
import { Oberflaeche } from '../../server.ts';
import { STREAM_HOST } from '../../stream_hosts.ts';
import { liegenGeblieben, rampenPfade, spurPfade } from '../spur/liegen.ts';
import { preparedList } from '../spur/prepared.ts';
import { loopInOf } from '../live/loop_edges.ts';
import { releaseHolds } from '../live/controls.ts';

// Host guard (DNS rebinding), then the key: a valid bearer token makes the request an agent request whatever x-djk-quelle says.
// The Surge host groups sit on stream channels erz/2 (bass) and erz/3 (melodie); the standstill book is keyed by channel.
const KLANG_KANAL: Record<string, string> = { bass: 'erz/2', melodie: 'erz/3' };
export function anfrage(this: Oberflaeche, q: http.IncomingMessage, a: http.ServerResponse): Promise<void> {
  const host = String(q.headers.host ?? '');
  if (host !== `127.0.0.1:${this.opt.port}` && host !== `localhost:${this.opt.port}`) {
    this.json(a, 421, { fehler: 'falscher_host', text: 'open the page as http://127.0.0.1:<port>/' });
    return Promise.resolve();
  }
  const auth = q.headers.authorization;
  if (auth !== undefined) {
    const w = this.schluessel.pruefe(auth);
    if (w === null) {
      this.json(a, 401, { fehler: 'schluessel_ungueltig',
        text: 'the agent key is not valid (revoked or wrong); the hand re-reads ~/.config/cypherdj/hand.token' });
      return Promise.resolve();
    }
    return this.wer.run(w, () => this.qs.run('cypher', () => this.anfrageInnen(q, a)));
  }
  if (quelleAusKopf(q) === 'cypher') {
    if (this.streng()) {
      this.json(a, 401, { fehler: 'schluessel_fehlt',
        text: 'agents need the key from ~/.config/cypherdj/hand.token (djk-hand reads it by itself; restart the hand)' });
      return Promise.resolve();
    }
    const w = { id: 'ohne_schluessel', name: 'header only (test instance)', stufe: 'zerstoerend' as const };
    return this.wer.run(w, () => this.qs.run('cypher', () => this.anfrageInnen(q, a)));
  }
  return this.qs.run('andreas', () => this.anfrageInnen(q, a));
}
// true for the first request of one tool call (id + x-djk-aufruf); without an aufruf every non-GET counts as a call, GET polling does not
export function neuerAufruf(this: Oberflaeche, id: string, aufruf: string | null, methode: string): boolean {
  if (aufruf === null) return methode !== 'GET';
  const k = `${id}\u0000${aufruf}`;
  if (this.gesehenAufrufe.has(k)) return false;
  this.gesehenAufrufe.add(k);
  if (this.gesehenAufrufe.size > 2000) this.gesehenAufrufe.delete(this.gesehenAufrufe.values().next().value as string);
  return true;
}
export async function anfrageInnen(this: Oberflaeche, q: http.IncomingMessage, a: http.ServerResponse, herkunft?: string): Promise<void> {
  const url = new URL(q.url ?? '/', 'http://127.0.0.1');
  if (this.quelle() === 'cypher') {
    const anfrage: HandAnfrage = { methode: q.method ?? '', pfad: url.pathname, quelle: 'cypher', wer: this.wer.getStore() ?? null,
      werkzeug: kopfWert(q.headers['x-djk-werkzeug']), aktion: kopfWert(q.headers['x-djk-aktion']), aufruf: kopfWert(q.headers['x-djk-aufruf'], true) };
    const u = pruefeHand(this.handRegeln, anfrage);
    const w = anfrage.wer;
    if (w) {   // agent log: a refusal at once, an allowed call when its response is finished (first request of an aufruf only)
      const lk = handLogKopf(q, anfrage);
      const eintrag = { t: Date.now(), id: w.id, name: w.name, werkzeug: lk.werkzeug, aktion: lk.aktion, methode: anfrage.methode, pfad: anfrage.pfad };
      if (!u.ok) this.handLog.schreibe({ ...eintrag, code: u.code, ok: false, fehler: u.fehler });
      else if (this.neuerAufruf(w.id, lk.aufruf, anfrage.methode)) {
        a.once('finish', () => this.handLog.schreibe({ ...eintrag, code: a.statusCode, ok: a.statusCode < 400 }));
      }
    }
    if (!u.ok) {
      this.opt.log?.({ typ: 'hand_abgewiesen', methode: anfrage.methode, pfad: anfrage.pfad, fehler: u.fehler });
      return this.json(a, u.code, { fehler: u.fehler, text: u.text, ...u.mehr });
    }
  }
  const r = this.router.finde(q.method ?? '', url.pathname);
  if (r) {
    if ((q.method ?? 'GET') !== 'GET') regieAbgreifen.call(this, q, a, url.pathname);
    if (r.schutz === 'fremdePost' && q.method === 'POST' && postAbgewiesen(q, a, this.opt.port, herkunft)) return;
    return await r.handler(q, a, url);
  }
  if (q.method === 'GET') return this.datei(url.pathname, a);
  this.json(a, 405, { fehler: 'methode' });
}
// ziel of an ansage: only the known keys of the regie target, each checked; anything else (or a wrong type) refuses the whole value
export function ansageZiel(x: unknown): Record<string, unknown> | null {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return null;
  const aus: Record<string, unknown> = {};
  const ganz = (v: unknown, lo: number, hi: number) => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
  for (const [k, v] of Object.entries(x)) {
    if (k === 'strom' && ganz(v, 1, pultStroeme)) aus[k] = v;
    else if (k === 'platz' && ganz(v, 1, pultPlaces)) aus[k] = v;
    else if (k === 'spur' && ganz(v, 1, pultArrTracks)) aus[k] = v;
    else if (k === 'einheit' && ganz(v, 1, 4)) aus[k] = v;
    else if (k === 'kanal' && typeof v === 'string' && /^[a-z]{2,6}\/\d{1,3}(\.\d)?$/.test(v)) aus[k] = v;
    else if (k === 'pfad' && typeof v === 'string' && /^[a-z0-9_/.]{1,80}$/.test(v)) aus[k] = v;
    else return null;
  }
  return Object.keys(aus).length ? aus : null;
}
// Broadcast page: one `regie` SSE event per successful write, whichever route answered it. The tap runs when the response is finished,
// so it sees the status, the parsed body (http/transport.ts keeps it) and the answer; it changes nothing about the request.
function regieAbgreifen(this: Oberflaeche, q: http.IncomingMessage, a: http.ServerResponse, pfad: string): void {
  const quelle: 'cypher' | 'andreas' = this.quelle() === 'cypher' ? 'cypher' : 'andreas';   // the store of this request: gone once the response callback runs
  const methode = q.method ?? '';
  const reglerVorher = pfad === '/regler' ? { ...this.stand.regler } : null;   // the value before the write (the echo of the core may be quicker than the tap)
  a.once('finish', () => {
    try {
      const wissen: RegieWissen = {
        stromName: (strom) => {
          const m = leseMusterStand(this.musterOrdner(strom));
          const rolle = lesbar(m.bezeichnung);
          const g = STREAM_HOST[strom] ?? null;
          const plugin = g ? this.wirtPlugin(g)?.name ?? null : null;   // a host that plays a plugin instrument is named by the plugin, not by a Surge sound
          const klang = plugin ?? (g ? lesbar(((this.leseWirtMeldungen()[g] as { klang?: unknown } | null) ?? {}).klang) : null);
          return [`Stream ${strom}`, rolle, klang].filter((x, i, l) => x && l.indexOf(x) === i).join(' · ');
        },
        maschinenName: (platz) => {
          const o = this.proj.zugang.offen();
          if (!o) return null;
          try { const t = maschineAmPlatz(o.projekt, platz as PlaceNumber).maschine?.typ; return t ? ({ rb338: 'RB-338', takt16: 'TAKT-16',
            lowline: 'LOWLINE', rawline: 'RAWLINE', frei: 'Box' } as Record<string, string>)[t] ?? null : null; } catch { return null; }
        },
        reglerAlt: (p) => { const v = reglerVorher?.[p]; return typeof v === 'number' && Number.isFinite(v) ? v : null; },
      };
      const f = klassiere({ methode, pfad, status: a.statusCode, quelle, koerper: gelesenerKoerper(q), antwort: gesendeteAntwort(a), t: Date.now() }, wissen);
      if (f) this.verteile({ a: 'regie', f });
    } catch (e) { this.opt.log?.({ typ: 'regie_fehler', text: e instanceof Error ? e.message : String(e) }); }
  });
}
// Plan d1-s1 Task 9: die frühere if-Kette (bfdd3983 server.ts:1445-1648) als Routentabelle, Reihenfolge unverändert (erster Treffer
// gewinnt). schutz 'fremdePost' prüft der Router vor dem Handler, nur bei POST (415 vor 403, wie zuvor an jeder Stelle einzeln).
// Riegel (ki_gestoppt, nur_cypher, nur_andreas, AUTO) bleiben an ihrer Stelle im Handler: ihre Rangfolge hängt am Ort (Karte 01.10.).
export function routenOberflaeche(this: Oberflaeche): Route[] {
  const F = 'fremdePost' as const, O = 'offen' as const;
  return [
    ...this.seitenfehler.routen(),   // R7: POST /seite/fehler
    { methode: 'GET', pfad: '/strom', schutz: O, handler: (q, a) => this.strom(q, a) },
    { methode: 'GET', pfad: '/bestand', schutz: O, handler: (_q, a) => this.json(a, 200, withoutSuperseded(leseBestand(this.opt.bestand)).map((e) => { const t = this.tonartQuelleVon(e.material_id, e); return { ...e, camelot: t.tonart, tonart_quelle: t.quelle }; })) },   // slice 2 (task 5): the store's key first
    { methode: 'GET', pfad: '/mediathek/anschluss', schutz: O, handler: (_q, a, url) => this.anschlussAus(url, a) },
    { methode: 'GET', pfad: '/mediathek', schutz: O, nurAgent: 'Lesedoppel: the page searches the library through the browser (/stoebern); this search is the agents own tool', handler: (_q, a, url) => this.mediathekSuche(url, a) },
    { methode: 'GET', pfad: '/mediathek/vorbereiten', schutz: O, handler: (_q, a, url) => this.vorbereitenStand(url, a) },
    { methode: 'POST', pfad: '/mediathek/vorbereiten', schutz: F, handler: async (q, a) => this.vorbereiten(await this.koerper(q), a) },
    { methode: 'GET', pfad: '/stoebern', schutz: O, handler: (_q, a, url) => (url.searchParams.get('typ') === 'strudel' ? this.stoebernMuster(url, a) : this.stoebern(url, a)) },
    { methode: 'GET', pfad: '/stoebern/quellen', schutz: O, handler: (_q, a, url) => this.stoebernQuellen(url, a) },
    { methode: 'GET', pfad: '/stoebern/detail', schutz: O, handler: (_q, a, url) => this.stoebernDetail(url, a) },
    { methode: 'GET', pfad: '/stoebern/baum', schutz: O, handler: (_q, a, url) => (url.searchParams.get('typ') === 'strudel' ? this.stoebernMusterBaum(a) : this.stoebernBaum(url, a)) },
    { methode: 'POST', pfad: '/muster', schutz: F, handler: (q, a) => this.musterSpeichern(q, a) },
    { methode: 'GET', pfad: '/vorhoeren', schutz: O, handler: async (_q, a) => this.json(a, 200, await this.vorhoeren.stand()) },
    { methode: 'POST', pfad: '/vorhoeren', schutz: F, handler: async (q, a) => this.vorhoerenAus(await this.koerper(q), a) },   // S7: Vorhören als Kern-Eingang
    { methode: 'GET', pfad: '/klaenge/karte', schutz: O, handler: (_q, a) => this.klaengeKarte(a) },
    { methode: 'GET', pfad: '/klaenge', schutz: O, nurAgent: 'Lesedoppel: the page searches sounds through the browser (/stoebern); this search is the agents own tool', handler: (_q, a, url) => this.klaengeSuche(url, a) },
    { methode: 'GET', pfad: '/mediathek/listen', schutz: O, handler: (_q, a) => { try { return this.json(a, 200, this.mediathek.listen()); } catch (e) { return this.mediathekFehler(e, a); } } },
    { methode: '*', pfad: (p) => p === '/sammlungen' || p.startsWith('/sammlungen/'), schutz: F, handler: (q, a, url) => this.sammlungRoute(q, url, a) },
    { methode: 'GET', pfad: '/konfig', schutz: O, handler: (_q, a) => this.json(a, 200, { leitstand_ws: `ws://127.0.0.1:${this.opt.leitstandWs}/`, ziel_kurve: this.opt.zielKurve ?? ZIEL_KURVE,
      kern_pruefmodus: this.pruefmodus, filter_guete: filterGuete(kernToml(instanz())) }) },
    { methode: 'POST', pfad: '/griff', schutz: F, handler: async (q, a) => this.griff(await this.koerper(q), a) },   // Riegel 2026-09-30
    { methode: 'GET', pfad: '/lage', schutz: O, handler: (_q, a) => this.json(a, 200, this.lage()) },
    { methode: 'POST', pfad: '/plaetze', schutz: F, handler: async (q, a) => this.plaetzeSetzen(await this.koerper(q), a) },
    { methode: 'GET', pfad: '/spektrum', schutz: O, nurAgent: 'Diagnose: spectrum reading for the agents measuring; the page shows the meters of its own', handler: (_q, a) => this.json(a, 200, this.spektrum()) },   // 1.15 A7b
    { methode: 'GET', pfad: '/ausgang', schutz: O, handler: (_q, a) => this.json(a, 200, leseAusgang(this.opt.digitalout)) },   // Glanz 2.1 (F22)
    { methode: 'POST', pfad: ['/deck/start', '/deck/stopp'], schutz: F, nurAgent: 'Absicht: the page switches a deck through /deck/start (PLAY); the explicit stop is the agents deck_stopp. The mark covers the path without a caller', handler: async (q, a, url) => await this.deckStartStopp(url.pathname === '/deck/start', await this.koerper(q), a) },   // Plan Hand T5
    { methode: 'POST', pfad: '/abbruch', schutz: F, nurAgent: 'Absicht: only Cypher aborts its own parts; the human uses Stop Cypher (/hand/bremse)', handler: async (_q, a) => {   // Plan Hand T8: Cypher bricht die eigenen Teile ab
      if (this.quelle() !== 'cypher') return this.json(a, 403, { fehler: 'nur_cypher', text: 'the human stops Cypher with Stop Cypher' });
      const felder = { id: Number(++this.id), quelle: 'cypher', plan: 'cypher', teile: '*' };
      const liegen = liegenGeblieben.call(this, [...rampenPfade(this.fahrtEnde, this.kern.uhr?.beat ?? 0),   // W25 F2: what the stop leaves where
        ...[...this.spuren.values()].filter((l) => l.quelle === 'cypher').flatMap(spurPfade)]);
      this.kern.sende('/k/abbruch', felder);
      this.gesendet++;
      this.fahrtEnde.clear();
      const released = releaseHolds.call(this, 'cypher');   // after the abort on the socket, or it would take these parts too
      const taken = await this.cypherSpurenAbbrechen();   // Studio S6: „alle meine Rampen“
      return this.json(a, 200, { ok: true, felder, ...(liegen.length ? { liegen_geblieben: liegen } : {}), ...(released.length ? { released } : {}), ...(taken.length ? { taken_back: taken } : {}) });
    } },
    { methode: 'GET', pfad: '/pegel', schutz: O, handler: (_q, a, url) => {   // Schnappschuss der letzten N Sekunden je Kanal
      const roh = url.searchParams.get('sek');
      const sek = roh === null ? 3 : Number(roh);
      if (roh !== null && !/^\d+$/.test(roh) || !Number.isInteger(sek) || sek < 1 || sek > 10) return this.json(a, 400, { fehler: 'sek', text: 'sek must be an integer 1..10' });
      return this.json(a, 200, { sek, kanaele: this.pegelPuffer.lies(sek) });
    } },
    { methode: 'GET', pfad: '/spur', schutz: O, handler: (_q, a, url) => this.json(a, 200, url.searchParams.has('prepared') ? preparedList.call(this) : this.spurListe()) },
    { methode: 'POST', pfad: '/szene', schutz: F, handler: async (q, a) => { const d = await this.koerper(q); if (!this.aktionPasst(q, d, a)) return; await this.szene(d, a); } },   // strand 11 slice 5: live scenes
    { methode: 'POST', pfad: '/aufbau', schutz: F, handler: async (q, a) => { const d = await this.koerper(q); if (!this.aktionPasst(q, d, a)) return; await this.aufbau(d, a); } },   // strand 11 slice 7: session setups
    { methode: 'POST', pfad: ['/spur', '/spur/stopp'], schutz: F, handler: async (q, a, url) => {   // Studio S6
      const d = await this.koerper(q);
      return url.pathname === '/spur' ? await this.spurStart(d, a) : await this.spurStopp(d, a);
    } },
    { methode: 'POST', pfad: '/bogen', schutz: F, nurAgent: 'Absicht: plays an arc, writes patterns of several streams ahead of the beat; the agent plays it, the page has no arc editor', handler: async (q, a) => await this.bogenStart(await this.koerper(q), a) },   // strand 11 task 7.5
    { methode: 'POST', pfad: '/schwarm', schutz: F, nurAgent: 'Absicht: the agent starts and steers a pattern swarm; the page has no swarm controls yet (ADR 046 later)', handler: async (q, a) => await this.schwarmAntwort(await this.koerper(q), a) },   // pattern swarm
    { methode: 'GET', pfad: '/schwarm', schutz: O, nurAgent: 'Lesedoppel: read-back of the swarm the agent steers', handler: (_q, a) => this.json(a, 200, this.schwarmLage()) },
    { methode: 'POST', pfad: '/schwarm/knopf', schutz: F, handler: async (q, a) => await this.schwarmKnopfAntwort(await this.koerper(q), a) },   // the two knobs of the swarm
    { methode: 'GET', pfad: '/schwarm/knopf', schutz: O, handler: (_q, a) => this.json(a, 200, this.schwarmKnopfLage()) },
    { methode: 'POST', pfad: '/verhalten', schutz: F, handler: async (q, a) => await this.verhaltenAntwort(await this.koerper(q), a) },   // channel behaviour layer
    { methode: 'GET', pfad: '/verhalten', schutz: O, handler: (_q, a) => this.json(a, 200, this.verhaltenLage()) },
    { methode: 'POST', pfad: '/spur/aendern', schutz: F, handler: async (q, a) => await this.spurAendern(await this.koerper(q), a) },   // 1.12 S7
    { methode: 'POST', pfad: '/regler', schutz: F, handler: async (q, a) => await this.regler(await this.koerper(q), a, kopfWert(q.headers['x-djk-werkzeug'])) },   // Plan Hand
    { methode: 'POST', pfad: '/taste', schutz: F, handler: async (q, a) => this.taste(await this.koerper(q), a) },   // Riegel 2026-09-30
    { methode: 'POST', pfad: '/laden', schutz: F, handler: async (q, a) => await this.laden(await this.koerper(q), a) },   // Riegel 2026-09-30
    { methode: 'POST', pfad: '/tempo', schutz: F, handler: async (q, a) => await this.tempo(await this.koerper(q), a) },   // Plan Tempo-Folge: Master-Tempo, Andreas' Hand
    { methode: 'GET', pfad: '/link', schutz: O, nurAgent: 'Lesedoppel: read-back of the Link bridge state the page switches with POST /link', handler: (_q, a) => this.json(a, 200, this.link.lesen()) },   // LINK: the bridge's state
    { methode: 'POST', pfad: '/link', schutz: F, handler: async (q, a) => { const r = await this.link.schalte((await this.koerper(q)).an, this.quelle(), this.kiGestoppt); this.json(a, r.code, r.j); } },
    { methode: 'GET', pfad: '/loops', schutz: O, handler: (_q, a) => this.json(a, 200, leseLoops(this.loopOrdner())) },
    { methode: 'POST', pfad: '/loops/aus-katalog', schutz: F, nurAgent: 'Altpfad: the page loads a catalogue loop through the loop player (/loopdeck/laden); kept for the agent', handler: async (q, a) => this.loopAusKatalog(await this.koerper(q), a) },   // Browser S6
    { methode: 'POST', pfad: '/loop', schutz: F, handler: async (q, a) => this.loop(await this.koerper(q), a) },   // Riegel 2026-09-30
    { methode: 'GET', pfad: '/deck/hotcues', schutz: O, handler: (_q, a, url) => this.hotcuesAus(Number(url.searchParams.get('deck')), a) },
    { methode: 'GET', pfad: '/deck/abschnitte', schutz: O, handler: (_q, a, url) => this.deckAbschnitteAus(Number(url.searchParams.get('deck')), a) },   // track structure task 3
    { methode: 'GET', pfad: '/deck/loop', schutz: O, handler: (_q, a, url) => {   // aktiver Deck-Loop für die Anzeige, {} ohne
      const st = this.deckStand(Number(url.searchParams.get('deck')));
      const l = st ? this.loopVon(st) : null;
      const mark = st && !l ? loopInOf(this, st.deck, `${st.f.material_id}|${st.f.basis_bpm}|${st.f.fassung}`) : null;   // IN pressed, OUT not yet
      return this.json(a, 200, l ? { start: Math.round(l.start * 1000) / 1000, laenge: l.laenge } : mark === null ? {} : { in: mark });
    } },
    { methode: 'GET', pfad: '/deck/slip', schutz: O, handler: (_q, a, url) => this.deckSlipAus(Number(url.searchParams.get('deck')), a) },   // rollslip task 4
    { methode: 'GET', pfad: '/deck/raster', schutz: O, handler: (_q, a, url) => {
      // D1 S3 Auftrag 15: nur an das gebunden, was rasterWert braucht (geladenes Deck mit Fassung), nicht an deckStand (Uhr, /zustand/deck)
      const deck = Number(url.searchParams.get('deck')), f = this.rasterFassung(deck);
      return f ? this.json(a, 200, this.rasterWert(deck, f)) : this.json(a, 409, { fehler: 'kein_kernstand' });   // Form wie bisher (Route-Golden)
    } },
    { methode: 'GET', pfad: '/hoeren', schutz: O, handler: (_q, a, url) => this.hoerenAus(url, a) },
    { methode: 'GET', pfad: '/analyse/live', schutz: O, handler: (_q, a) => this.analyseLiveAus(a) },
    { methode: 'GET', pfad: '/analyse/pegel', schutz: O, handler: (_q, a) => this.analysePegelAus(a) },
    { methode: 'POST', pfad: '/analyse/pegel/reset', schutz: F, handler: async (q, a) => { await this.koerper(q); this.analysePegelAus(a, true); } },
    { methode: 'GET', pfad: '/oszi', schutz: O, handler: (_q, a, url) => this.osziAus(url, a) },
    { methode: 'GET', pfad: '/scope/live', schutz: O, handler: (_q, a, url) => { const r = scopeAnswer(url.searchParams, this.huellenPfad()); this.json(a, r.code, r.j); } },
    { methode: 'GET', pfad: '/scope/samples', schutz: O, handler: (_q, a, url) => { const r = this.taps.answer(url.searchParams); this.json(a, r.code, r.j); } },
    { methode: 'GET', pfad: '/ohr/takte', schutz: O, nurAgent: 'Diagnose: the bars the ear window holds, read by the agent for its strudel and mischung readings', handler: (_q, a, url) => this.ohrTakteAus(url, a) },
    { methode: 'GET', pfad: '/fx', schutz: O, nurAgent: 'Lesedoppel: the beat FX state reaches the page over /strom; the page writes with POST /fx', handler: (_q, a) => this.json(a, 200, this.stand.fx) },   // [FX1, FX2] oder null je Einheit
    { methode: 'GET', pfad: '/fx/zuweisung', schutz: O, nurAgent: 'Lesedoppel: the FX channel assignment reaches the page over /strom; the page writes with POST', handler: (_q, a) => this.json(a, 200, this.stand.fxZuweisung) },
    { methode: 'GET', pfad: '/graphen', schutz: O, handler: (_q, a) => this.json(a, 200, { ...withCardLines(listeGraphen(undefined, { ordner: this.opt.samplerOrdner, katalogName: (sha) => this.katalog.anzeigeName(sha) })), geladen: this.stand.graphen_geladen, belegt: kanalBelegung(this.proj.zugang.offen()?.projekt ?? null, this.stand.graphen_geladen, (n) => findeGraph(n)?.art ?? null), geladen_geprueft_vor_ms: this.graphenVomKernMs === null ? null : Date.now() - this.graphenVomKernMs }) },   // Baukasten S12/S16
    // wave 4 (D5): the studio as a graph, read only. ?ebene=pult | modul&container=A..D | block&platz=<slot id>
    { methode: 'GET', pfad: '/graph/studio', schutz: O, handler: (_q, a, url) => {
      const ebene = url.searchParams.get('ebene') ?? 'pult';
      const projekt = this.proj.zugang.offen()?.projekt ?? null;
      const r = ebene === 'pult' ? studioPult(projekt, this.stand.regler)
        : ebene === 'modul' ? studioModul(projekt, url.searchParams.get('container') ?? '')
        : ebene === 'block' ? studioBlock(url.searchParams.get('platz') ?? '', { projekt, geladen: this.stand.graphen_geladen, regler: this.stand.regler, liesGraph: (n) => liesGraphDatei(n) })
        : { code: 400, fehler: 'argument_ungueltig' as const, text: 'ebene: pult, modul or block expected' };
      if (istStudioFehler(r)) return this.json(a, r.code, { fehler: r.fehler, ...(r.text ? { text: r.text } : {}) });
      return this.json(a, 200, r);
    } },
    { methode: 'GET', pfad: '/graphen/panel', schutz: O, handler: (_q, a, url) => {   // front panel of one graph (sidecar panels/<name>.json) plus its knob ranges
      const r = ladePanel(url.searchParams.get('name') ?? '');
      if (!r) return this.json(a, 404, { fehler: 'unbekannt' });
      if (!r.panel) { const g = geraetePanel({ art: 'bk', graph: r.name }); if (g.panel) r.panel = g.panel; }   // no file or a refused one (fehler keeps its problems): the automatic panel
      const farben = r.panel ? panelFarben(r.name) : {};   // ADR 048: the fixed colour of the box of every knob (additive; absent when no section has a schema)
      return this.json(a, 200, Object.keys(farben).length ? { ...r, farben } : r);
    } },
    { methode: 'GET', pfad: '/graphen/modulation', schutz: O, handler: (_q, a, url) => {   // modulation slots of one graph file (format baukasten/3), mod_id = 1-based position
      const r = liesModulation(url.searchParams.get('name') ?? '');
      return this.json(a, r.code, r.j);
    } },
    { methode: 'GET', pfad: '/graphen/modulation_katalog', schutz: O, handler: (_q, a, url) => {   // what the modulation view may pick: sources, modulatable targets (engine table), knob that feeds each target
      const r = liesKatalog(url.searchParams.get('name') ?? '');
      return this.json(a, r.code, r.j);
    } },
    { methode: 'POST', pfad: '/graphen/modulation', schutz: F, handler: async (q, a) => {   // replace the slot list of a graph file, or write it as a copy (als)
      if (this.quelle() === 'cypher' && this.kiGestoppt) return this.json(a, 409, { fehler: 'ki_gestoppt' });
      const d = await this.koerper(q);
      const r = schreibeModulation(typeof d.name === 'string' ? d.name : '', d.slots, typeof d.als === 'string' ? d.als : undefined);
      return this.json(a, r.code, r.j);
    } },
    { methode: 'GET', pfad: '/geraete/panel', schutz: O, handler: (_q, a, url) => {   // panel and parameter table of a device: ?art=bk&graph=<name> | ?art=rb338 | ?art=surge | ?art=external&device=&cc=
      const art = url.searchParams.get('art') ?? '';
      if (art === 'external') return this.json(a, 200, externPanel(url.searchParams.get('device') ?? '', url.searchParams.get('cc')));
      if (art !== 'bk' && art !== 'rb338' && art !== 'surge') return this.json(a, 400, { fehler: 'art' });
      if (art !== 'bk') return this.json(a, 200, geraetePanel({ art }));
      const graph = url.searchParams.get('graph') ?? '';
      if (!findeGraph(graph)) return this.json(a, 404, { fehler: 'unbekannt' });
      return this.json(a, 200, { ...geraetePanel({ art: 'bk', graph }), ...eingebautVonDatei(graph), ...tonhoeheFeld(graph), ...tiefFeld(graph) });   // + eingebaut / leise_vorgaben / tonhoehe / tief_regler when the graph has something to say
    } },
    { methode: 'POST', pfad: '/graph', schutz: F, handler: async (q, a) => this.graphLaden(await this.koerper(q), a) },
    { methode: 'GET', pfad: '/graph/plaetze', schutz: O, handler: (_q, a, url) => {   // Wave 4 lane A: every graph slot as one record, ?ebene=pult|modul
      const e = url.searchParams.get('ebene');
      if (e !== null && e !== 'pult' && e !== 'modul') return this.json(a, 400, { fehler: 'ebene' });
      return this.json(a, 200, withGraphTitles({ plaetze: this.graphPlaetze(e ?? undefined), ...(e !== 'modul' ? { chains: this.chainViews() } : {}) }));
    } },
    { methode: 'POST', pfad: '/graph/platz', schutz: F, handler: async (q, a) => { const r = await this.graphPlatzSetzen(await this.koerper(q), this.quelle()); this.json(a, r.code, r.j); } },
    // effect chains: the chain of a strip (or all), and its order, on, mix and remove. Loading stays POST /graph with the slot name (deck/1.2)
    { methode: 'GET', pfad: '/graph/chain', schutz: O, nurAgent: 'Lesedoppel: the chain state reaches the page over /strom; the hand reads it through graph_plaetze', handler: (_q, a, url) => { const r = this.chainGet(url.searchParams.get('channel')); this.json(a, r.code, r.j); } },
    { methode: 'POST', pfad: '/graph/chain', schutz: F, handler: async (q, a) => { const r = await this.chainSet(await this.koerper(q), this.quelle()); this.json(a, r.code, r.j); } },
    { methode: 'GET', pfad: '/fx/routing', schutz: O, nurAgent: 'Lesedoppel: read-back of the FX routing the page switches with POST /fx/routing', handler: (_q, a) => this.json(a, 200, { routing: this.stand.fxRouting }) },
    { methode: 'POST', pfad: '/fx/routing', schutz: F, handler: async (q, a) => {   // Ohr T18: the Insert / Post Fader switch; strand 11: Cypher may switch it too (Stop Cypher still refuses)
      if (this.quelle() === 'cypher' && this.kiGestoppt) return this.json(a, 409, { fehler: 'ki_gestoppt' });
      const d = await this.koerper(q);
      if (d.routing !== 'post_fader' && d.routing !== 'insert') return this.json(a, 400, { fehler: 'routing' });
      const felder = this.fxRoutingSenden(d.routing, this.quelle());
      this.fxRoutingWunsch = d.routing;
      return this.json(a, 200, { ok: true, felder, quittung: await this.warteQuittung(felder.id) });
    } },
    { methode: 'POST', pfad: ['/fx', '/fx/zuweisung'], schutz: F, handler: async (q, a, url) => {
      const d = await this.koerper(q);
      if (this.fxRiegel(a)) return;
      return url.pathname === '/fx' ? this.fx(d, a) : this.fxZuweisung(d, a);
    } },
    { methode: 'POST', pfad: ['/deck/sprung', '/deck/scrub', '/deck/hotcue', '/deck/loop', '/deck/loop/sichern', '/deck/raster', '/deck/raster/fix'], schutz: F, handler: async (q, a, url) => {   // Plan E9
      const d = await this.koerper(q);
      // Owner decision 2026-12: no lock for Cypher on decks; jump, scrub and hotcue play work on an open deck too.
      if (url.pathname === '/deck/sprung') return this.deckSprung(d, a);
      if (url.pathname === '/deck/scrub') return this.deckScrub(d, a);
      if (url.pathname === '/deck/loop') return this.deckLoop(d, a);
      if (url.pathname === '/deck/loop/sichern') return this.deckLoopSichern(d, a);
      if ((url.pathname === '/deck/raster' || url.pathname === '/deck/raster/fix') && this.quelle() === 'cypher') {
        // strand 11: Cypher may move the grid; the old grid goes into the log line, so it is reversible
        if (this.kiGestoppt) return this.json(a, 409, { fehler: 'ki_gestoppt' });
        const st = istOffenesDeck(d.deck) ? this.deckStand(d.deck) : null;
        this.opt.log?.({ typ: 'raster_cypher', deck: d.deck, vorher: st ? this.rasterWert(st.deck, st.f) : null });
      }
      if (url.pathname === '/deck/raster') return this.deckRaster(d, a);
      if (url.pathname === '/deck/raster/fix') return this.deckRasterFix(d, a);
      return this.deckHotcue(d, a);
    } },
    // rollslip task 4: roll and slip are free for Cypher like the loop (they repeat or return to heard material, nothing unheard plays)
    { methode: 'POST', pfad: ['/deck/roll', '/deck/slip'], schutz: F, handler: async (q, a, url) => {
      const d = await this.koerper(q);
      return url.pathname === '/deck/roll' ? this.deckRoll(d, a) : this.deckSlip(d, a);
    } },
    // rollslip task 17: pad shots (cut out of a deck version, fire on a pad); free for Cypher, the core's I3b guards an open pad
    { methode: 'POST', pfad: ['/schuss/schneiden', '/schuss/spielen'], schutz: F, handler: async (q, a, url) => {
      const d = await this.koerper(q);
      return url.pathname === '/schuss/schneiden' ? this.schussSchneiden(d, a) : this.schussSpielen(d, a);
    } },
    { methode: 'POST', pfad: '/deck/cues_uebernehmen', schutz: F, handler: async (q, a) => this.deckCuesUebernehmen(await this.koerper(q), a) },   // track structure task 6
    { methode: 'GET', pfad: '/harmonie', schutz: O, handler: (_q, a) => this.json(a, 200, this.harmonie.lesen(this.harmonieTakte()) ?? { tonart: null, folge: [], takte_je_akkord: null, ab_takt: null, jetzt: { takt: this.harmonieTakte().jetzt, akkord: null }, naechster_wechsel_takt: null }) },
    { methode: 'POST', pfad: '/harmonie', schutz: F, handler: async (q, a) => {
      const d = await this.koerper(q);
      if (this.quelle() === 'cypher' && this.kiGestoppt) return this.json(a, 409, { fehler: 'ki_gestoppt' });
      try {
        const r = this.harmonie.setze(d, this.harmonieTakte());
        if (!r.probe) this.opt.log?.({ typ: 'harmonie', tonart: r.tonart, folge: r.folge, ab_takt: r.ab_takt });
        return this.json(a, 200, r);
      } catch (e) {
        if (e instanceof HarmonieFehler) return this.json(a, e.code, { fehler: e.fehler, text: e.message, ...e.extra });
        throw e;
      }
    } },
    { methode: 'GET', pfad: '/strudel', schutz: O, handler: (_q, a, url) => {
      const strom = Oberflaeche.strom(url.searchParams.get('strom'));
      if (strom === null) return this.json(a, 400, { fehler: 'strom' });
      // `ziel` (large view, task 6): the target the stream process reports in its heartbeat (e.g. 'kit:battery'), null without a heartbeat
      const ordner = this.musterOrdner(strom);
      // only while the heartbeat is fresh (the rule of the "no generator" hint): a dead stream process names no kit
      const ziel = this.erzeugerLebt(strom) ? leseLebt(ordner)?.ziel : null;
      const host = STREAM_HOST[strom]; const pl = host ? this.wirtPlugin(host) : null;   // the stream plays a plugin instrument: art plugin and its name
      return this.json(a, 200, { ...leseMusterStand(ordner), ziel: typeof ziel === 'string' ? ziel : null, ...kitTeileFeld(ziel), ...(pl ? { instrument: { art: pl.art, name: pl.name } } : {}) });   // wave 31 S3: kit_teile when the kit is a composite
    } },
    { methode: 'POST', pfad: '/strudel/ereignisse', schutz: F, handler: async (q, a) => {   // large view: the events of one pattern, nothing is written
      const r = await ereignisseVon(await this.koerper(q));
      return this.json(a, r.code, r.j);
    } },
    { methode: 'GET', pfad: '/schritte', schutz: O, handler: (_q, a, url) => {   // wave 26 V1: the step map of the streams that play, nothing is written
      const t = url.searchParams.get('takte');
      return schritteAntwort.call(this, t === null ? {} : { takte: /^\d+$/.test(t) ? Number(t) : t }, a);
    } },
    { methode: 'POST', pfad: '/schritte', schutz: F, nurAgent: 'Diagnose: the step map with a candidate pattern that is not written; the page draws the map from /strom', handler: async (q, a) => schritteAntwort.call(this, await this.koerper(q), a) },   // same map, with a candidate pattern that is not written
    { methode: 'POST', pfad: ['/strudel', '/strudel/autonom', '/strudel/gruppe'], schutz: F, handler: async (q, a, url) => {
      if (url.pathname === '/strudel/gruppe') {
        const { schreiber: _intern, ...koerper } = (await this.koerper(q)) as Record<string, unknown>;   // the own-write marker is set by internal calls only
        return await strudelGruppe.call(this, koerper, a);
      }
      if (url.pathname === '/strudel/autonom') {
        if (this.quelle() === 'cypher') return this.json(a, 403, { fehler: 'nur_andreas' });   // sein AUTO-Schalter (Review M5)
        const d = await this.koerper(q);
        if (typeof d.an !== 'boolean') return this.json(a, 400, { fehler: 'an_muss_bool' });
        const strom = Oberflaeche.strom(d.strom);
        if (strom === null) return this.json(a, 400, { fehler: 'strom' });
        setzeAutonom(this.musterOrdner(strom), d.an);
        this.opt.log?.({ typ: 'autonom', an: d.an, strom });
        if (d.an === false && strom === 1) this.fxCypherAuslaufen();   // FX-Riegel hängt an Strom 1 (Plan: unverändert)
        return this.json(a, 200, { ok: true, autonom: d.an });
      }
      return await this.strudel(await this.koerper(q), a);
    } },
    // Demo overlay (2026-11-07): one line of text that the page shows over every view, "what Cypher is doing now". Both
    // sources may set it; an empty text clears it. GET answers the current line (null without one).
    { methode: 'GET', pfad: '/ansage', schutz: O, nurAgent: 'Absicht: the announcement line reaches the page over /strom; the GET is the agents read-back', handler: (_q, a) => this.json(a, 200, { ansage: this.ansageZeile }) },
    { methode: 'POST', pfad: '/ansage', schutz: F, nurAgent: 'Absicht: only the agent announces; the page shows the line it gets over /strom', handler: async (q, a) => {
      const d = await this.koerper(q);
      if (typeof d.text !== 'string') return this.json(a, 400, { fehler: 'text_muss_text' });
      const text = d.text.replace(/\s+/g, ' ').trim();
      if (text.length > 300) return this.json(a, 400, { fehler: 'text_zu_lang', max: 300 });
      const art = d.quelle === 'stimme' ? 'stimme' : 'tat';
      // broadcast page: Cypher may announce a cut before she makes it: ziel (where) and in_takten (in how many bars)
      let ziel: Record<string, unknown> | undefined;
      if (d.ziel !== undefined && d.ziel !== null) {
        ziel = ansageZiel(d.ziel);
        if (!ziel) return this.json(a, 400, { fehler: 'ziel_ungueltig', text: 'ziel: an object with strom 1..16, kanal, platz 1..4, spur 1..128, pfad or einheit 1..4' });
      }
      if (d.in_takten !== undefined && d.in_takten !== null && !(typeof d.in_takten === 'number' && Number.isFinite(d.in_takten) && d.in_takten >= 0 && d.in_takten <= 64))
        return this.json(a, 400, { fehler: 'in_takten_ungueltig', text: 'in_takten: a number of bars from 0 to 64' });
      this.ansageZeile = text ? { text, art, von: this.quelle(), zeit: Date.now(), ...(ziel ? { ziel } : {}), ...(typeof d.in_takten === 'number' ? { in_takten: d.in_takten } : {}) } : null;
      this.verteile({ a: 'ansage', f: this.ansageZeile });
      if (text) this.setBuch.vermerke('ansage', { text });
      return this.json(a, 200, { ok: true, ansage: this.ansageZeile });
    } },
    { methode: 'GET', pfad: '/klang', schutz: O, handler: (_q, a) => this.json(a, 200, this.leseWirtMeldungen()) },   // Task 3: was die Wirte gerade melden (wirt-<gruppe>.json), null ohne Datei
    { methode: 'POST', pfad: '/klang', schutz: F, handler: async (q, a) => { const d = await this.koerper(q); if (!this.aktionPasst(q, d, a)) return; await this.klang(d, a); if (a.statusCode === 200 && ['lade', 'setze', 'fahre', 'param'].includes(String(d.aktion))) { const kanal = KLANG_KANAL[String(d.gruppe)]; if (kanal) { this.bewegung.vermerke(kanal, 'klang'); if (d.aktion === 'lade') { this.gewissen.material(stromVonKanal(kanal)!, 'klang'); this.setBuch.vermerke('klang', { gruppe: String(d.gruppe), klang: typeof d.klang === 'string' ? d.klang : (typeof d.name === 'string' ? d.name : null) }); } else if (istKlangFahrt(d)) this.gewissen.fahrt(stromVonKanal(kanal)!, this.gewissenRolle); } } } },   // the book keys the stream channel; `params` is a read
    { methode: 'GET', pfad: '/welle', schutz: O, handler: async (_q, a, url) => await this.welleAus(url, a) },
    { methode: 'GET', pfad: '/fassung', schutz: O, handler: (_q, a, url) => this.fassungAus(url, a) },
  ];
}
// Ein Griff: pfad aus ZIELE, u = midi_roh 0..1. Riegel vor dem Senden: falsches Ziel → 400, nichts an den Kern.
export async function griff(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  if (this.quelle() === 'cypher') return this.json(a, 403, { fehler: 'nur_hand' });   // Plan Hand D1: die Hand ist Andreas
  const pfad = d.pfad;
  const u = d.u;
  const riegel = !(this.opt.mutationen ?? []).includes('riegel_aus');
  if (typeof pfad !== 'string' || (riegel && !ZIELE.has(pfad))) {
    this.opt.log?.({ typ: 'abgelehnt', grund: 'unbekanntes_ziel', pfad });
    return this.json(a, 400, { fehler: 'unbekanntes_ziel', pfad });
  }
  if (typeof u !== 'number' || !(u >= 0 && u <= 1)) {
    this.opt.log?.({ typ: 'abgelehnt', grund: 'ausserhalb_bereich', pfad, u });
    return this.json(a, 400, { fehler: 'ausserhalb_bereich', pfad });
  }
  if (pfad.length > 47) return this.json(a, 400, { fehler: 'unbekanntes_ziel', pfad });
  // The strip of a Strudel row is bound to erz/<n>/<suffix>; the core has no erz rows (container core K1), so the grip goes to the strom row of the
  // stream, resolved like POST /regler does (Andreas 2026-12-18: the drums fader had no effect, the core dropped the unknown row in silence).
  const loese = () => loeseAlias(this.proj.zugang.offen()?.projekt ?? null, pfad, (k) => this.graphArt(k), (z) => this.hostSlot(z));
  let alias = loese();
  const strom = Number(/^erz\/(\d+)\//.exec(pfad)?.[1]);
  if (alias.art === 'fehler' && alias.code === 'keine_strom_spur' && (PULT_ALIAS_STROEME as readonly number[]).includes(strom)) {
    // the tab of a stream without a track shows its strip: the grip creates the track, like the alias write of POST /regler (R9)
    try { await this.sorgeFuerStromSpur(strom, 'andreas'); } catch (e) { const r = alsAntwort(e, this.bereichKontext()); return this.json(a, r.code, r.j); }
    alias = loese();
  }
  if (alias.art === 'fehler') return this.json(a, 409, { fehler: alias.code, text: alias.text, pfad, ...(alias.code === 'kein_strudel_modul' ? { strom } : {}) });
  if (alias.art === 'insert') return this.json(a, 409, { fehler: 'griff_ueber_projekt', pfad, text: 'this control is a project value (compressor or graph knob): it is set through POST /regler, not as a hand grip' });
  const kernPfad = alias.art === 'zeile' ? alias.pfad : pfad;
  // Kern ohne Prüfmodus: /test/hand käme nie an. Sichtbar ablehnen statt still 200 (bis 35 hand_osc bringt).
  if (this.pruefmodus === 'aus') {
    this.opt.log?.({ typ: 'abgelehnt', grund: 'pruefmodus_aus', pfad });
    return this.json(a, 409, { fehler: 'pruefmodus_aus', pfad, text: HAND_PRUEFMODUS_TEXT });
  }
  // stellung: the position of the handle on the page, not a move. As a grip it counted as a turn from the position the core knew last, and a control
  // that somebody else had moved since then jumped on a mere click.
  if (d.stellung === true) {
    const lage = { id: Number(++this.id), quelle: 'andreas', pfad: kernPfad, wert: u };
    this.kern.sende('/k/hand/shown', lage);   // not /k/hand/stellung: no device was given this position
    this.gesendet++;
    return this.json(a, 200, { ok: true, gesendet: '/k/hand/shown', felder: lage });
  }
  const felder = { pfad: kernPfad, midi_roh: u, sample: this.kern.uhr?.sample ?? 0 };
  this.kern.sende('/test/hand', felder);
  this.gesendet++;
  this.json(a, 200, { ok: true, gesendet: '/test/hand', felder });
}
// Mediathek T2 (Plan 2026-10-03): Suche über die ganze Mediathek (nur lesen) und Vorbereiten durch die Werkstatt.
// Kein Kern-Befehl in diesen Routen; ins Deck kommt ein vorbereiteter Track wie jeder andere über POST /laden.
// Anschluss-Vorauswahl (Plan 2026-10-10-anschluss-vorauswahl, T3/T4): material_id oder deck (1|2), energie halten|heben|senken,
// fenster in Prozent (Vorgabe 6, 1..16), limit (Vorgabe 10).
export function anschlussAus(this: Oberflaeche, url: URL, a: http.ServerResponse): void {
  try {
    const p = url.searchParams;
    let mid = p.get('material_id');
    const deck = p.get('deck');
    if (mid && deck) return this.json(a, 400, { fehler: 'material_id_oder_deck' });
    if (!mid && deck) {
      if (deck !== '1' && deck !== '2') return this.json(a, 400, { fehler: 'deck_ungueltig' });
      mid = (this.stand.geladen[deck]?.material_id as string | undefined) ?? null;
      if (!mid) return this.json(a, 409, { fehler: 'deck_leer' });
    }
    if (!mid) return this.json(a, 400, { fehler: 'material_id_oder_deck' });
    const energie = p.get('energie') ?? 'halten';
    if (energie !== 'halten' && energie !== 'heben' && energie !== 'senken') return this.json(a, 400, { fehler: 'energie_ungueltig' });
    const zahlOder = (s: string | null, vorgabe: number): number => { if (s === null || s === '') return vorgabe; const n = Number(s); return Number.isFinite(n) ? n : vorgabe; };
    const fenster = Math.min(16, Math.max(1, zahlOder(p.get('fenster'), 6)));
    const limit = Math.min(50, Math.max(1, Math.floor(zahlOder(p.get('limit'), 10))));
    this.json(a, 200, this.mediathek.anschluss(mid, { fenster, energie, limit }, bestandIds(this.opt.bestand), (m) => this.vorbereiter.anzeige(m)));
  } catch (e) { this.mediathekFehler(e, a); }
}
