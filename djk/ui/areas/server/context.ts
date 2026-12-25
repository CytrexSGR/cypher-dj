// The facade the areas get from the page server (BereichKontext): send, acknowledgements, source, log, host and baukasten hooks (method of Oberflaeche).
// Moved unchanged out of server.ts (pure move): plain functions bound to the Oberflaeche instance with `this`; server.ts installs them by a method table.
import http from 'node:http';
import path from 'node:path';
import { type Bereich, type BereichKontext } from '../../http/router.ts';
import type { Felder } from '../../../conductor/src/addresses.ts';
import { abBeat } from '../../deck_operation.ts';
import { wirtRuf } from '../../track.ts';
import { leseMusterStand } from '../../../generator/src/pattern_state.mjs';
import { stromVonKanal } from '../../../contract/streams.ts';
import { findeGraph, graphHash, INSTRUMENT_KANAELE } from '../../graphs.ts';
import type { Oberflaeche } from '../../server.ts';

// Learn page targets: run a deck route method against a stub response and answer its status and JSON body (json() calls writeHead, then end)
async function deckAntwort(lauf: (a: http.ServerResponse) => void | Promise<void>): Promise<{ code: number; j: unknown }> {
  let code = 0, body = '';
  const stub = { writeHead: (c: number) => { code = c; }, end: (b?: string) => { body = b ?? ''; } } as unknown as http.ServerResponse;
  await lauf(stub);
  return { code, j: JSON.parse(body || '{}') };
}

// Spec D1 2.10: dünne Fassade für Bereiche; sende nutzt denselben id-Zähler und zählt gesendet wie die Bestandsrouten
export function bereichKontext(this: Oberflaeche): BereichKontext {
  return {
    // id kommt nur aus dem gemeinsamen Zähler (eine id in felder wirft); quelle ist die der Anfrage, wenn felder keine tragen
    sende: (adresse, felder) => {
      if ('id' in felder) throw new Error('sende: id vergibt der Server, felder darf keine tragen');
      const id = Number(++this.id);
      this.kern.sende(adresse, { id, quelle: this.quelle(), ...felder } as Felder); this.gesendet++; return id;
    },
    warteQuittung: (id, abBeat, bisEnde, maxMs, ersteGenuegt) => this.warteQuittung(id, abBeat, bisEnde, maxMs, ersteGenuegt),
    quelle: () => (this.quelle() === 'cypher' ? 'cypher' : 'andreas'),
    kiGestoppt: () => this.kiGestoppt,
    abbruchZahl: () => this.abbruchZahl,
    verteile: (ereignis) => this.verteile(ereignis),
    log: (zeile) => { this.opt.log?.(zeile); },
    host: {   // host learn: the wirt sockets of the instrument hosts and the control rows
      art: (gruppe) => { const a = (this.leseWirtMeldungen()[gruppe] as { art?: unknown } | null)?.art; return typeof a === 'string' ? a : null; },
      ruf: (gruppe, befehl) => wirtRuf(this.wirtSock(gruppe), befehl),
      setzeRegler: async (pfad, nach) => {   // the path of POST /regler, in the running request (source andreas)
        let code = 0;
        const stub = { writeHead: (c: number) => { code = c; }, end: () => undefined } as unknown as http.ServerResponse;
        await this.regler({ pfad, nach, ab: 'jetzt' }, stub);
        return code === 200;
      },
    },
    deck: {   // learn page targets: the deck routes without HTTP (source andreas outside a request)
      hotcue: (d) => deckAntwort((a) => this.deckHotcue(d, a)),
      loop: (d) => deckAntwort((a) => this.deckLoop(d, a)),
      sprung: (d) => deckAntwort((a) => this.deckSprung(d, a)),
      hotcueBelegt: (deck, nr) => { const st = this.deckStand(deck); return st !== null && String(nr) in this.hotcuesErbeVon(st.f).hotcues; },
      loopLaeuft: (deck) => { const st = this.deckStand(deck); return st !== null && (this.constructor as unknown as { loopScharf(z: Record<string, unknown>): boolean }).loopScharf(st.z); },
    },
    projekt: () => this.proj.zugang.offen()?.projekt ?? null,
    maschine: {   // S4: the machine area registers itself at the project access (maschinenWerte); asked at call time, so the order of the areas does not matter
      istMaschinenSpur: (id) => this.proj.zugang.maschinenWerte?.istMaschinenSpur(id) ?? false,
      klingenderWert: (id, key, ohneHand) => this.proj.zugang.maschinenWerte?.klingenderWert(id, key, ohneHand),
      zeigeHand: (id, key, wert) => this.proj.zugang.maschinenWerte?.zeigeHand(id, key, wert),
      griff: (id, key, wert) => this.proj.zugang.maschinenWerte?.griff(id, key, wert),
      vergissHand: (id, key) => this.proj.zugang.maschinenWerte?.vergissHand(id, key),
      bearbeiteteZelle: (id) => this.proj.zugang.maschinenWerte?.bearbeiteteZelle(id),
      schreibeHand: (id, key, wert, q) => this.proj.zugang.maschinenWerte?.schreibeHand(id, key, wert, q) ?? Promise.resolve(false),
    },
    baukasten: {   // S17: the proj Bereich restores and captures graphs through the same checks as POST /graph
      geladen: () => ({ ...this.stand.graphen_geladen }),
      setzeGraph: (kanal, name, quelle, opt) => this.graphSetzen({ kanal, name, ...(opt?.vorgaben === false ? { vorgaben: false } : {}) }, quelle, { zeilen: opt?.zeilen }),
      latenz: (name) => findeGraph(name)?.latenz ?? 0,
      autoAus: (kanal) => { const st = stromVonKanal(kanal); return INSTRUMENT_KANAELE.includes(kanal) && typeof st === 'number' && !leseMusterStand(this.musterOrdner(st)).autonom; },   // S17+S18: stream from the shared table (pad/N is stream 8+N)
      graphHash: (name) => graphHash(name),
      entleert: () => this.graphEmptied,
      vorNeustart: () => this.graphenVorNeustart,
      kernDa: () => this.kern.zustand === 'verbunden',   // S17: without a kern the restore sends nothing and answers kein_kern at once
    },
  };
}
