// Start and stop of the page server: servers, tablet listener, hand and coupling route tables (methods of Oberflaeche).
// Moved unchanged out of server.ts (pure move): plain functions bound to the Oberflaeche instance with `this`; server.ts installs them by a method table.
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { TABLET_PORT, baueTabletHandler, heimAdresse } from '../../http/coupling.ts';
import { type Route } from '../../http/router.ts';
import { sichereWerksProbenImStandardOrdner } from '../../sampler/werksproben.ts';
import { raeumeWaisenImStandardOrdner } from '../../sampler/waisen.ts';
import { projektWurzelVorgabe } from '../../project/storage.ts';
import { raeumeAuf, raeumeFassungen as raeumeFassungenIn, fassungsSchluessel } from '../../working_inventory.ts';
import { raeumeImportReste } from '../../loop_import.ts';
import { instanz } from '../../paths.ts';
import { pruefeKatalogBeiStart } from '../../catalog_job.ts';
import { modulBasisVon, KLANG_GRUPPEN } from '../../server_kopf.ts';
import { beendeLautsprecher } from '../../hoerbank_output.ts';
import type { Eintrag } from '../../server_kopf.ts';
import { Oberflaeche } from '../../server.ts';

export async function starte(this: Oberflaeche): Promise<void> {
  const gemerkt = this.leseOffenesProjektDatei();   // read before anything can overwrite it
  // note editor B4: the render service knows the engine version and the cache before the first project opens; every stand then goes through it
  await this.notenRender.start();
  this.harmonie.lade();   // the live lane comes back from the folder of stream 2
  // spec stromfilter: felder.json into every stream folder now (a file of an earlier instrument must not stay) and again whenever a Surge host reports
  // another state (the tool instrumente runs outside this process). Not persistent: the watchers never keep the process alive.
  this.felderDatei.veroeffentliche();
  for (const g of KLANG_GRUPPEN) {
    const datei = path.join(this.wirtBasis(), `wirt-${g}.json`), hoere = () => this.felderDatei.veroeffentliche();
    fs.watchFile(datei, { interval: 1000, persistent: false }, hoere);
    this.felderWacht.push(() => fs.unwatchFile(datei, hoere));
  }
  // D5: the generator of a Surge stream announces its MIDI target in lebt.json (once per bar); a target on another channel than 1 turns the filter off
  // (the CC mapping holds on channel 1 only), so a change of that file is watched too. veroeffentliche writes nothing while the content is unchanged.
  for (const st of [2, 3]) {
    const datei = path.join(this.musterOrdner(st), 'lebt.json'), hoere = () => this.felderDatei.veroeffentliche();
    fs.watchFile(datei, { interval: 1000, persistent: false }, hoere);
    this.felderWacht.push(() => fs.unwatchFile(datei, hoere));
  }
  // rollslip task 12: the declared plugin latency of the instrument hosts to the core. One poll a second covers both inputs (the host status files and the
  // MIDI targets in lebt.json); an unchanged stand sends nothing. Not persistent, stopped with the other watchers.
  const latenzTakt = setInterval(() => this.latenzSender.pruefe(), 1000);
  latenzTakt.unref();
  this.felderWacht.push(() => clearInterval(latenzTakt));
  this.proj.zugang.beiStand((p) => this.notenRender.beiStand(p));
  this.proj.sitzung.setzeNotenRender(this.notenRender);
  this.proj.sitzung.beiOffen((slug) => this.merkeOffenesProjekt(slug));
  this.proj.zugang.beiStand(() => this.meldeTaktart());   // studio-taktart: also after undo; the meter follows the open project
  this.proj.sitzung.beiOffen(() => this.meldeTaktart());   // and after a close on purpose (no project: 4)
  // first call: removes a stale meter file left by a crash. With a remembered project it waits for the reopen (which publishes the meter itself),
  // otherwise running n/4 generators would see "missing = 4" and flip to 4 in between; if the reopen fails, projektWiederOeffnen makes the call.
  if (gemerkt === null) this.meldeTaktart();
  this.spurenLaden();   // Studio S6 F2
  this.runArea?.restore();   // the run goes on; its waiting part is one of those tracks
  this.schwarmLaden();   // pattern swarm: resumes at its next boundary
  this.verhaltenLaden();   // channel behaviour layer: settings and phases, resumes when it was on
  this.ladeAktiveLoops();   // gemerkter Deck-Loop von vor dem Neustart
  this.graphGedaechtnis.lade();   // t_383b9499: the instrument graphs of before a deliberate stop (restored at the first word of the kern)
  this.ladeNeustartStand();   // t_7f487235: FX, Boxen, Graphen und ihre Besitzer von vor dem Neustart
  this.ladeTempoStand();   // W28 S7: the tempo the studio last ran at
  const reste = raeumeAuf(this.opt.arbeitsbestand);
  if (reste > 0) this.opt.log?.({ typ: 'aufgeraeumt', anzahl: reste, arbeitsbestand: this.opt.arbeitsbestand });
  this.kiste.anlass();   // rollslip task 18: the crate file after the clean-up of the stock; /k/kiste goes out when the core says hello
  const importReste = raeumeImportReste(this.loopOrdner());   // S6: Arbeitsordner eines abgestürzten Loop-Imports
  if (importReste > 0) this.opt.log?.({ typ: 'loop_import_aufgeraeumt', anzahl: importReste });
  const werks = sichereWerksProbenImStandardOrdner();   // the factory samples of the amiga device: no amiga graph translates without them
  if (werks.length > 0) this.opt.log?.({ typ: 'werksproben_angelegt', dateien: werks });
  // slot banks (amiga-<hex>, smp-p*.f32) that no project or module names any more: old ones go, see sampler/waisen.ts
  const waisen = raeumeWaisenImStandardOrdner([this.opt.proj?.wurzel ?? projektWurzelVorgabe(instanz()), modulBasisVon(this.opt.modulOrdner, instanz())]);
  if (waisen.graphen.length + waisen.samples.length > 0 || waisen.uebersprungen !== null) this.opt.log?.({ typ: 'waisenbaenke_aufgeraeumt', ...waisen });
  await this.kern.starte();
  this.planNachNeustart();   // after spurenLaden: an armed block of the visible plan does not start by itself
  this.raeumeFassungen('start', FASSUNGEN_START_MS);   // t_9f6d310c: unheld old versions of the working stock go, once the core has said which decks it holds
  this.ohrTakt = setInterval(() => { this.ohr.lies(); this.hoerscheinTakt(); }, 100);  // Ohr T5/T10: Ring 100 ms nachlesen, je neuem Takt Hörscheine
  this.graphTakt = setInterval(() => { if (this.generation !== null) this.fragGraphen('takt'); }, Oberflaeche.GRAPH_FRAGE_MS);   // Baukasten S16
  this.graphTakt.unref();
  this.schluessel.sichereLokal();   // the local hand's key file exists before anything can ask for it
  this.http = http.createServer((q, a) => { this.anfrage(q, a).catch((e: Error) => this.json(a, 500, { fehler: e.message })); });
  await new Promise<void>((ok, fehler) => {
    this.http!.once('error', fehler);
    this.http!.listen(this.opt.port, '127.0.0.1', () => ok());
  });
  await this.starteTablet();
  void pruefeKatalogBeiStart(this.katalogJob, instanz(), this.opt.log);   // the studio only: a changed music tree starts one build
  this.projektWieder = this.projektWiederOeffnen(gemerkt);
}
// The second listener (task 10): only when tablet.json says so, only on the home-network address found from the interfaces, only with a pairing cookie
// (http/coupling.ts). Any problem leaves it off and the loopback page running; it never falls back to another address.
// t_9f6d310c: the working stock (/dev/shm) only ever grew. Versions that no deck holds and that are not among the most recently loaded ones
// (cap FASSUNGEN_DECKEL) are removed, a little after the start, after a deck was emptied and after a load. Debounced; it never runs before
// /zustand/deck was heard (without that, held versions are unknown and nothing is removed). A version copied or loaded within the last
// FASSUNGEN_SCHONZEIT_MS stays: it may be on its way to a deck (copied, the core has not reported it yet).
export const FASSUNGEN_START_MS = 10000;
export const FASSUNGEN_ENTLADEN_MS = 2000;
export const FASSUNGEN_SCHONZEIT_MS = 60000;
export function raeumeFassungen(this: Oberflaeche, grund: string, nachMs: number): void {
  if (this.fassungsFrist) clearTimeout(this.fassungsFrist);
  this.fassungsFrist = setTimeout(() => {
    this.fassungsFrist = null;
    if (Object.keys(this.stand.decks).length === 0) return;
    const haltend = new Set<string>();
    for (const z of Object.values(this.stand.decks)) {
      if (Number(z.status) !== 0) haltend.add(fassungsSchluessel(String(z.material_id), Number(z.basis_bpm), Number(z.fassung)));
    }
    for (const z of Object.values(this.stand.geladen)) haltend.add(fassungsSchluessel(String(z.material_id), Number(z.basis_bpm), Number(z.fassung)));
    try {
      const r = raeumeFassungenIn(this.opt.arbeitsbestand, haltend, this.opt.fassungenDeckel, FASSUNGEN_SCHONZEIT_MS);
      if (r.geloescht.length > 0) {
        this.opt.log?.({ typ: 'fassungen_aufgeraeumt', grund, anzahl: r.geloescht.length, bytes: r.bytes, behalten: r.behalten });
        this.kiste.anlass();   // the crate file lists the stock
      }
    } catch (e) { this.opt.log?.({ typ: 'fassungen_aufraeumen_fehler', grund, text: (e as Error).message }); }
  }, nachMs);
  this.fassungsFrist.unref();
}
export async function starteTablet(this: Oberflaeche): Promise<void> {
  const t = this.opt.tablet;
  if (!t && instanz() !== '') return;   // a test instance never reads the live config
  const konfigPfad = t?.konfigPfad ?? path.join(os.homedir(), '.config', 'cypherdj', 'tablet.json');
  let an = false;
  try { an = (JSON.parse(fs.readFileSync(konfigPfad, 'utf8')) as { an?: unknown }).an === true; } catch { /* no file: off */ }
  if (!an) return;
  const adresse = heimAdresse((t?.schnittstellen ?? os.networkInterfaces)());
  if (adresse === null) { this.opt.log?.({ typ: 'tablet_verweigert', grund: 'keine_heimnetz_adresse' }); return; }
  const port = t?.port ?? TABLET_PORT;
  const host = `${adresse}:${port}`;
  this.tabletHandler = baueTabletHandler({ kopplung: this.kopplung, host, json: (a, c, d) => this.json(a, c, d), log: (z) => this.opt.log?.(z),
    logMs: t?.logMs, weiter: (q, a) => this.qs.run('andreas', () => this.anfrageInnen(q, a, `http://${host}`)) });   // a paired tablet is Andreas, whatever x-djk-quelle says
  const handler = this.tabletHandler;
  const server = http.createServer((q, a) => { handler.anfrage(q, a).catch((e: Error) => this.json(a, 500, { fehler: e.message })); });
  try {
    await new Promise<void>((ok, fehler) => { server.once('error', fehler); server.listen(port, t?.bindeAn ?? adresse, () => ok()); });
  } catch (e) { this.opt.log?.({ typ: 'tablet_verweigert', grund: 'bind', text: (e as Error).message }); this.tabletHandler = null; return; }
  this.tabletServer = server;
  this.tablet = { adresse, port };
  this.opt.log?.({ typ: 'tablet_an', adresse, port });
}
// Andreas only, from the loopback page: not the tablet, not a rebinding host name, not source cypher.
export function nurAndreasLoopback(this: Oberflaeche, q: http.IncomingMessage, a: http.ServerResponse, text: string): boolean {
  const vomTablet = this.tablet !== null && q.socket.localPort === this.tablet.port;
  if (vomTablet) { this.json(a, 403, { fehler: 'nicht_am_tablet' }); return false; }
  const host = String(q.headers.host ?? '');   // only a loopback name: a rebinding page must not reach this
  if (host !== `127.0.0.1:${this.opt.port}` && host !== `localhost:${this.opt.port}`) {
    this.json(a, 421, { fehler: 'falscher_host', text: 'open the page as http://127.0.0.1:<port>/ to manage pairing' });
    return false;
  }
  if (this.quelle() === 'cypher') { this.json(a, 403, { fehler: 'nur_andreas', text }); return false; }
  return true;
}
// The agent brake (Stop Cypher in the page): GET reads the state, POST {an} sets it.
export function routenHand(this: Oberflaeche): Route[] {
  const F = 'fremdePost' as const, O = 'offen' as const;
  return [
    { methode: 'GET', pfad: '/hand/bremse', schutz: O, nurAgent: 'Lesedoppel: read-back of the brake the page switches with POST /hand/bremse (Stop Cypher)', handler: (_q, a) => this.json(a, 200, this.handStand()) },
    { methode: 'POST', pfad: '/hand/bremse', schutz: F, handler: async (q, a) => {
      if (!this.nurAndreasLoopback(q, a, 'the agent brake is for the human only')) return;
      const an = (await this.koerper(q)).an;
      if (typeof an !== 'boolean') return this.json(a, 400, { fehler: 'an_fehlt' });
      this.setzeHandBremse(an);
      this.json(a, 200, this.handStand());
    } },
    { methode: 'GET', pfad: '/hand/log', schutz: O, handler: (q, a, url) => {
      if (!this.nurAndreasLoopback(q, a, 'the agent log is for the human only')) return;
      const n = Math.min(200, Math.max(1, Math.floor(Number(url.searchParams.get('n') ?? 50)) || 50));
      this.json(a, 200, { zeilen: this.handLog.letzte(n), datei: this.handLog.datei });
    } },
    { methode: 'GET', pfad: '/hand/ich', schutz: O, nurAgent: 'Diagnose: tells an agent who it is (id, level, stopped); the page has no agent identity', handler: (_q, a) => {
      const w = this.wer.getStore() ?? null;
      const gestoppt = this.kiGestoppt;
      this.json(a, 200, this.quelle() === 'cypher' && w ? { id: w.id, name: w.name, stufe: w.stufe, gestoppt } : { id: null, stufe: null, gestoppt });
    } },
    { methode: 'GET', pfad: '/hand/schluessel', schutz: O, handler: (q, a) => {
      if (!this.nurAndreasLoopback(q, a, 'managing agent keys is for the human only')) return;
      this.json(a, 200, { schluessel: this.schluessel.liste().map(({ id, name, stufe, zuletzt }) => ({ id, name, stufe, zuletzt })) });
    } },
    { methode: 'POST', pfad: '/hand/schluessel', schutz: F, handler: async (q, a) => {
      if (!this.nurAndreasLoopback(q, a, 'managing agent keys is for the human only')) return;
      const k = await this.koerper(q);
      const name = typeof k.name === 'string' ? k.name.trim() : '';
      if (!/^[\x20-\x7e]{1,40}$/.test(name)) {
        return this.json(a, 400, { fehler: 'name_ungueltig', text: 'the key name must be 1 to 40 printable ASCII characters' });
      }
      if (k.stufe !== 'lesen' && k.stufe !== 'schreiben' && k.stufe !== 'zerstoerend') {
        return this.json(a, 400, { fehler: 'stufe_unbekannt', text: 'the level must be lesen, schreiben or zerstoerend' });
      }
      const neu = this.schluessel.neu(name, k.stufe);
      this.json(a, 200, { id: neu.id, token: neu.token });
    } },
    { methode: 'POST', pfad: '/hand/schluessel/loeschen', schutz: F, handler: async (q, a) => {
      if (!this.nurAndreasLoopback(q, a, 'managing agent keys is for the human only')) return;
      const id = (await this.koerper(q)).id;
      if (typeof id !== 'string' || !this.schluessel.widerrufe(id)) return this.json(a, 404, { fehler: 'unbekannt' });
      this.json(a, 200, { ok: true });
    } },
  ];
}
// Pairing, from the loopback page only (the tablet handler also refuses /kopplung): a one-time link, the list of paired devices, revoking one.
export function routenKopplung(this: Oberflaeche): Route[] {
  const F = 'fremdePost' as const, O = 'offen' as const;
  const nurAndreas = (q: http.IncomingMessage, a: http.ServerResponse): boolean => this.nurAndreasLoopback(q, a, 'pairing a device is for the human only');
  return [
    { methode: 'GET', pfad: '/kopplung', schutz: O, handler: (q, a) => { if (nurAndreas(q, a)) this.json(a, 200, { an: this.tablet !== null, geraete: this.kopplung.liste() }); } },
    { methode: 'POST', pfad: '/kopplung', schutz: F, handler: (q, a) => {
      if (!nurAndreas(q, a)) return;
      if (this.tablet === null) return this.json(a, 409, { fehler: 'tablet_aus', text: 'Tablet access is off. Turn it on with {"an": true} in ~/.config/cypherdj/tablet.json, then restart the page server.' });
      const l = this.kopplung.neuerLink();
      this.json(a, 200, { link: `http://${this.tablet.adresse}:${this.tablet.port}/koppeln?t=${l.token}`, bis: l.bis, sekunden: Math.round((l.bis - Date.now()) / 1000) });
    } },
    { methode: 'POST', pfad: '/kopplung/loeschen', schutz: F, handler: async (q, a) => {
      if (!nurAndreas(q, a)) return;
      const id = (await this.koerper(q)).id;
      if (typeof id !== 'string' || !this.kopplung.widerrufe(id)) return this.json(a, 404, { fehler: 'unbekannt' });
      this.tabletHandler?.kappe(id);
      this.json(a, 200, { ok: true });
    } },
  ];
}
export async function stoppe(this: Oberflaeche): Promise<void> {
  if (this.gestoppt) return;   // zweimal (Test-Neustart und Aufräumen) darf nichts werfen
  this.gestoppt = true;
  this.padStop();   // while the core still hears it: a held or ringing XY pad effect goes back
  for (const stopp of this.felderWacht.splice(0)) stopp();
  this.graphGedaechtnis.schliesse();   // t_383b9499: the last knob moves of the instrument graphs
  const planWartete = this.offenerPlanTimer !== null, wiederLief = this.wiederTimer !== null;   // what the last write below must still know
  if (this.planTimer) { clearTimeout(this.planTimer); this.planTimer = null; this.sichereNeustartStand(); }   // what was changed in the last 300 ms
  this.history?.schliesse();   // play history: stops its clock and writes what it has
  this.setWatch?.schliesse();
  this.practice?.schliesse();   // practice room: stops its clock; the way back stays on the disk for the next start
  this.aufnahme.aufnahme.schliesse();
  this.stems.stems.schliesse();
  this.vox.schliesse();   // P3 vox: kills a running transcript child (it holds the GPU), not after its deadline of up to 240 s
  this.noten.analyse.schliesse();
  this.inhalt.analyse.schliesse?.();   // content model slice 1 (task 9): a running analysis child is killed at once
  this.notenRender.schliesse();
  this.tagsStopp();   // a running tag scan takes no further slice
  await this.einsammler.schliesse();   // kills a running copy, at most 2 s
  this.ausgabe.ausgabe.schliesse();   // Fix-Runde S3 R7: ein wartender Freeze endet jetzt mit freeze_fehler, nicht erst nach Stille oder Frist
  await this.proj.sitzung.beende();   // plan 1.11 D8: the plugin states first (at most 3 s)
  this.proj.sitzung.schliesse();   // D1 S2: ausstehenden Mixer-Eintrag schreiben, Projekt-Sperre frei
  for (const l of this.spuren.values()) for (const t of l.timer) clearTimeout(t);
  if (this.verhalten.timer) { clearInterval(this.verhalten.timer); this.verhalten.timer = null; }   // the state file stays
  if (this.schwarm?.timer) { clearInterval(this.schwarm.timer); this.schwarm.timer = null; }   // the state file stays: a restart resumes the swarm
  for (const s of this.stroeme) s.end();
  for (const t of this.wartend.values()) clearTimeout(t);
  if (this.ohrTakt) { clearInterval(this.ohrTakt); this.ohrTakt = null; }
  if (this.fassungsFrist) { clearTimeout(this.fassungsFrist); this.fassungsFrist = null; }
  if (this.graphTakt) { clearInterval(this.graphTakt); this.graphTakt = null; }
  if (this.pumpeTimer) clearTimeout(this.pumpeTimer);
  if (this.offenerPlanTimer) { clearTimeout(this.offenerPlanTimer); this.offenerPlanTimer = null; }   // the restore that waits for the guard time
  if (this.wiederTimer) { clearTimeout(this.wiederTimer); this.wiederTimer = null; }
  this.kiste.stoppe();
  this.taps.close();   // live tap: the core stops writing for a server that is gone
  this.vorbereiter.stoppe();
  this.deckStems?.stop();   // a running stem separation is killed: it holds the GPU
  this.abschnittLauf.stoppe();
  this.einsImport.stoppe();
  await this.katalogJob.schliesse();   // browser plan 1: kills a running catalogue build, at most 2 s
  await Promise.all([this.vorhoeren.ende(), beendeLautsprecher()]);   // the Hoerbank's speaker previewer goes with the page
  // The awaits above take seconds while HTTP and the kern client run on: write what changed meanwhile (merkeNeustartStand holds since gestoppt).
  // Not while the restore of an accepted restart was pending: the file keeps the old kern's stand until that restore ran, and it never will
  if (!wiederLief) this.sichereNeustartStand(planWartete);
  await this.kern.stoppe();
  if (this.tabletServer) { const t = this.tabletServer; t.closeAllConnections(); await new Promise<void>((ok) => t.close(() => ok())); }
  await new Promise<void>((ok) => (this.http ? this.http.close(() => ok()) : ok()));
}
