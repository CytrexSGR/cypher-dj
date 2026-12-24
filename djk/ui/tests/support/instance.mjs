// Instanz der Server-Tests (ROADMAP Z2: Ports +1000·k). Vorgabe h wie bisher; zwei Sessions, die zugleich testen, wählen
// verschiedene Buchstaben: CYPHERDJ_TEST_INSTANZ=g node --test … . i ist die Prüfinstanz der Browser-Proben, also meiden.
// j bis m (Ports bis 60300) gibt es nur für die Seiten-Tests: die Shards ui-seriell-j..m von alles.sh; djk-start, der Kern und die Hosts kennen nur a bis i.
import fs from 'node:fs';
import net from 'node:net';
import { nimmSperre, SperreBelegt } from '../../lock.ts';
import './no_keepalive.mjs';   // no pooled keep-alive socket may outlive a test server on the fixed port (ECONNRESET flake)
const roh = process.env.CYPHERDJ_TEST_INSTANZ ?? 'h';
if (!/^[a-m]$/.test(roh)) throw new Error(`CYPHERDJ_TEST_INSTANZ=${roh}: erlaubt sind a bis m`);
export const TEST_INSTANZ = roh;
export const K = 1000 * (roh.charCodeAt(0) - 96);

// Instanz des Prüfstapel-Tests (stack.test.mjs). Sie ist nie die der Server-Tests derselben Session, nie h (Vorgabe der Server-Tests, die
// Schwester) und nie g (Abnahme); i ist die Browser-Probe. Es bleiben a bis f als Ziele für acht Quellen, Kollisionen sind darum
// unvermeidlich und stehen hier offen (tests/instance.test.mjs prüft genau diese Liste):
//   b und g teilen sich a, e und h teilen sich f (h, die Vorgabe, behält f wie bisher). Zwei Sessions mit diesen Buchstaben, die gleichzeitig
//   stack.test.mjs laufen lassen, stoßen aneinander. Wer das vermeiden will, setzt CYPHERDJ_STAPEL_INSTANZ=<a..f> (überschreibt das Mapping).
const STAPEL = { a: 'b', b: 'a', c: 'd', d: 'c', e: 'f', f: 'e', g: 'a', h: 'f', j: 'c', k: 'd', l: 'e', m: 'f' };
const ueber = process.env.CYPHERDJ_STAPEL_INSTANZ;
if (ueber !== undefined && (!/^[a-m]$/.test(ueber) || ueber === roh)) throw new Error(`CYPHERDJ_STAPEL_INSTANZ=${ueber}: erlaubt sind a bis m, nicht die Test-Instanz ${roh}`);
export const STAPEL_INSTANZ = ueber ?? STAPEL[roh] ?? 'f';

// Sperre der Test-Instanz (Plan 2026-10-15-d1-s1, Task 1): zwei Suiten auf demselben Buchstaben binden dieselben Ports
// (Attrappe UDP 47100+K, Seite TCP 47300+K) und scheitern sonst verschränkt mit „attrappe rc 3“ (EADDRINUSE), ohne Hinweis
// auf die Ursache (Erhebung u4 vom 15.10.: vier Mediathek-Tests rot, allein grün). Wer einen Server startet, ruft
// belegeTestInstanz() einmal je Prozess; ein zweiter lebender Prozess auf demselben Buchstaben scheitert sofort und laut.
// Grenze: die Sperre gilt dem Buchstaben der Server-Tests (TEST_INSTANZ); stack.test.mjs läuft auf STAPEL_INSTANZ und ist nicht gesperrt.
// Die Sperrdatei liegt fest in /dev/shm (nicht in TMPDIR: zwei Sitzungen mit verschiedenem TMPDIR müssen sich sehen).
let freigabe = null;
export const SPERRDATEI = `/dev/shm/cypherdj-testinstanz-${roh}.sperre`;
export function belegeTestInstanz() {
  if (freigabe !== null) return;
  // Under `tools/tour/slots.py run` the lock of the letter is that hold's (field `slot`): page tests inside it lock one level below.
  let datei = SPERRDATEI;
  try { if (process.env.CYPHERDJ_SLOT && JSON.parse(fs.readFileSync(SPERRDATEI, 'utf8')).slot === process.env.CYPHERDJ_SLOT) datei = `${SPERRDATEI}.slot`; } catch { /* no lock */ }
  try { freigabe = nimmSperre(datei); }
  catch (e) {
    if (!(e instanceof SperreBelegt)) throw e;
    let wer = '?'; try { wer = JSON.parse(fs.readFileSync(datei, 'utf8')).pid; } catch { /* schon weg */ }
    throw new Error(`Testinstanz ${roh} belegt (PID ${wer}, ${datei}): läuft eine zweite Suite auf CYPHERDJ_TEST_INSTANZ=${roh}? ` +
      'Anderen Buchstaben wählen (a bis f) oder --test-concurrency=1 setzen.');
  }
  process.once('exit', () => { freigabe?.(); freigabe = null; });
}

// Nachzug R2 (m4): ein Server im Testprozess liest seine Instanz zur Laufzeit aus CYPHERDJ_INSTANZ (paths.ts instanz()). Leer wäre der Betrieb:
// Vorhoeren.ende() schriebe bei jedem Stopp /dev/shm/cypherdj/kanten des Betriebs per grep -v und mv neu. Wer einen Oberflaeche im Testprozess
// baut, ruft dies vor `new Oberflaeche`; t.after stellt die Umgebung wieder her (nach den früher registrierten Stopp-Hooks).
export function serverInstanzSetzen(t) {
  const alt = process.env.CYPHERDJ_INSTANZ;
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;
  t.after(() => { if (alt === undefined) delete process.env.CYPHERDJ_INSTANZ; else process.env.CYPHERDJ_INSTANZ = alt; });
}

// Fixed test ports (47100 + K .. 47300 + K, up to 60300 for m) lie inside the kernel's ephemeral range (ip_local_port_range 32768-60999). On a host
// that does not reserve them (ip_local_reserved_ports; the CI runner does not), any outgoing connection of any process picks such a port as its
// source port now and then, and the port then refuses a listen for as long as the connection lives and 60 s of TIME_WAIT after it (CI 241: two whole
// files of shard g, "listen EADDRINUSE 127.0.0.1:54300"). A server start that meets such a port waits for it instead of failing: the port is free again
// within a minute, and nothing the test does can free it sooner. Probes with the same listen the server does; no busy loop (100 ms between probes).
export const PORT_FRIST_MS = 70000;
// fristMs 0: no probe, the start meets a busy port as it is (stack_help.test.mjs uses it to test the clean-up of a failed start).
export async function warteBisPortFrei(port, fristMs = PORT_FRIST_MS) {
  if (fristMs <= 0) return;
  const ende = Date.now() + fristMs;
  for (;;) {
    const frei = await new Promise((ok) => {
      const s = net.createServer();
      s.once('error', (e) => ok(e.code === 'EADDRINUSE' ? false : e));
      s.listen(port, '127.0.0.1', () => s.close(() => ok(true)));
    });
    if (frei === true) return;
    if (frei !== false) throw frei;
    if (Date.now() >= ende) throw new Error(`listen EADDRINUSE: Testport 127.0.0.1:${port} blieb ${fristMs} ms belegt (Instanz ${TEST_INSTANZ}); wer hält ihn? ss -tanp | grep :${port}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

// The one way for a test to start an in-process server: waits for the page port (see above) and closes whatever a failed start has already opened
// (the abo socket is bound before the page port; left open it fails every later start of the file with "bind EADDRINUSE"). `o` is a constructed Oberflaeche.
export async function starteOberflaeche(o, fristMs = PORT_FRIST_MS) {
  await warteBisPortFrei(o.opt.port, fristMs);
  try { await o.starte(); } catch (e) { await o.stoppe().catch(() => {}); throw e; }
}
