// Tests des CLI-Werkzeugs djk-spiel gegen ECHTE Prozesse: die Kern-Attrappe (djk/contract/mock_core.mjs) und der
// echte Leitstand (djk/conductor/src/conductor.ts, nur gelesen, nie verändert). Kein Mock des Leitstand-Protokolls:
// das CLI läuft als eigener Kindprozess, genau wie ein Aufruf von Cypher aus der CLI-Hauptinstanz.
//
// Zwei Sitzungen:
//  1) HAUPTSITZUNG (before/after): ein Leitstand direkt gegen die Kern-Attrappe, für die sieben Kommandos.
//  2) SPIEGEL-SITZUNG (im eigenen Test): ein zweiter Leitstand über einen "Vermittler" (UDP-Relais nach dem Muster
//     von djk/conductor/check/check_client.ts Abschnitt 1) zur Kern-Attrappe, damit die Negativ-Kontrolle wirklich
//     mitzählen kann, wie viele Leitstand→Kern-Nachrichten (/k/...) ein CLI-Aufruf auslöst.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { liesUndDekodiere } from '../../conductor/src/addresses.ts';
import { beende, freierTcpPort, freierUdpPort, ohneInstanz, starte, warte, type Kind } from '../../conductor/tests/support/process.ts';
// own kern.toml per test: the process helper refuses the mock core without --konfig (it would read the user's real one)
function kernToml(dir: string): string {
  const f = path.join(dir, 'kern.toml');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(f, `version = 1\narbeitsbestand = "${path.join(dir, 'arbeitsbestand')}"\n`);
  return f;
}
import { Spielerverbindung } from '../src/client.ts';

// Polls a condition; the cap only bounds a real hang, never the expected path.
async function warteBis(bedingung: () => boolean, was: string, kappeMs = 60000): Promise<void> {
  const ende = Date.now() + kappeMs;
  while (!bedingung()) {
    if (Date.now() > ende) throw new Error(`timeout waiting for ${was}`);
    await warte(20);
  }
}

// what the leitstand sends to the core when the connection to it is (re)established (conductor/src/intake.ts verbunden())
const NACH_VERBINDUNG = new Set(['/k/ki/spur', '/k/ki/stufe', '/k/led', '/k/vorschlag_kanal']);

const HIER = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.resolve(HIER, '..', 'player.ts');
const DJK = path.resolve(HIER, '..', '..');

interface Ausgabe { code: number | null; stdout: string; stderr: string }

function cli(args: string[], wsPort: number, env: NodeJS.ProcessEnv = ohneInstanz(), timeoutMs = 20000): Promise<Ausgabe> {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [CLI, ...args, '--ws-port', String(wsPort)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => { stdout += d; });
    p.stderr.on('data', (d) => { stderr += d; });
    const wecker = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.once('exit', (code) => { clearTimeout(wecker); ok({ code, stdout, stderr }); });
  });
}

// ---------------------------------------------------------------------------------------------------------------
// HAUPTSITZUNG: attrappe_kern + leitstand, direkt verbunden (keine Prüfinstanz nötig, freie Ports wie integration.test.ts)
// ---------------------------------------------------------------------------------------------------------------
let tmp: string;
let kp: Kind | undefined;
let lp: Kind | undefined;
let wsPort: number;

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'spieler-cli-'));
  const kernPort = await freierUdpPort();
  const abo = await freierUdpPort();
  wsPort = await freierTcpPort();
  const konfig = path.join(tmp, 'leitstand.toml');
  fs.writeFileSync(konfig, `version = 1\nws_port = ${wsPort}\nabo_port = ${abo}\nsets = "${tmp}/sets"\n`);
  kp = await starte(
    path.join(DJK, 'contract', 'mock_core.mjs'),
    ['--udp-port', String(kernPort), '--arbeitsbestand', path.join(tmp, 'arbeitsbestand'), '--konfig', kernToml(tmp)],
    'attrappe_kern:',
  );
  lp = await starte(
    path.join(DJK, 'conductor', 'src', 'conductor.ts'),
    ['--konfig', konfig, '--kern-port', String(kernPort), '--set-id', '2026-09-26_1000'],
    'leitstand:',
  );
  // Kern handshake (/k/hallo -> /k/willkommen -> /uhr): wait until the journal records the core as there
  const journal = path.join(tmp, 'sets', '2026-09-26_1000', 'journal.jsonl');
  await warteBis(() => { try { return fs.readFileSync(journal, 'utf8').includes('"kern_da"'); } catch { return false; } }, 'kern_da in the journal');
});

after(async () => {
  await beende(lp); await beende(kp);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('zustand (RPC lage): jetzt.seq = seq des Antwort-Umschlags, ereignisse als Feld (§10)', async () => {
  const r = await cli(['zustand'], wsPort);
  assert.equal(r.code, 0, r.stderr);
  const d = JSON.parse(r.stdout) as { id: number; ergebnis: { jetzt: { seq: number; takt: number }; ereignisse: unknown[] } };
  assert.ok(d.ergebnis.jetzt.seq >= 1, JSON.stringify(d));
  assert.ok(Array.isArray(d.ergebnis.ereignisse), JSON.stringify(d));
  assert.equal(typeof d.ergebnis.jetzt.takt, 'number');
});

test('takt: wartet auf die naechste gepushte takt-Nachricht (§14.7 Takt-Zustand direkt in daten)', async () => {
  const r = await cli(['takt', '--timeout-ms', '8000'], wsPort);
  assert.equal(r.code, 0, r.stderr);
  const d = JSON.parse(r.stdout) as { takt: number; autonomie: number; plaene: unknown[]; vorschlaege: unknown[] };
  assert.equal(typeof d.takt, 'number', JSON.stringify(d));
  assert.equal(typeof d.autonomie, 'number', JSON.stringify(d));
  assert.ok(Array.isArray(d.plaene), JSON.stringify(d));
  assert.ok(Array.isArray(d.vorschlaege), JSON.stringify(d));
});

test('vorschlaege: liest das vorschlaege-Feld der Lage (kein eigenes RPC-Werkzeug in §10)', async () => {
  const r = await cli(['vorschlaege'], wsPort);
  assert.equal(r.code, 0, r.stderr);
  const d = JSON.parse(r.stdout) as { vorschlaege: unknown[] };
  assert.ok(Array.isArray(d.vorschlaege), JSON.stringify(d));
});

// Rollen-Befund direkt am echten Hub gemessen (nicht behauptet): die Aufgabe verlangt wörtlich Rolle "spieler" für
// Cyphers Leitstand-Werkzeug; djk/conductor/src/hub.ts DARF_SENDEN (Zeile ~14-21) erlaubt dieser Rolle nur
// "zug_status", kein "rpc". Eine Verbindung mit Rolle "spieler" bekommt bei jedem RPC-Versuch rpc_fehler "form".
test('Rollen-Befund: Rolle "spieler" darf laut hub.ts DARF_SENDEN kein rpc senden (gemessen am echten Hub)', async () => {
  const c = await Spielerverbindung.angemeldet(wsPort, 'spieler', 'rollen-befund');
  try {
    const n = await c.rpc('lage', {});
    assert.equal(n.typ, 'rpc_fehler', JSON.stringify(n));
    assert.equal((n.daten as { code: string }).code, 'form', JSON.stringify(n.daten));
    assert.match((n.daten as { text: string }).text, /Rolle spieler darf rpc nicht senden/, JSON.stringify(n.daten));
  } finally {
    c.schliesse();
  }
});

// Negativ-Kontrolle zum Rollen-Befund: Rolle "mcp" (die Rolle, mit der djk-spiel sich tatsächlich anmeldet) darf
// rpc senden und bekommt eine echte Antwort, kein rpc_fehler "form" wegen der Rolle.
test('Negativ-Kontrolle zum Rollen-Befund: Rolle "mcp" darf rpc senden', async () => {
  const c = await Spielerverbindung.angemeldet(wsPort, 'mcp', 'rollen-negativ');
  try {
    const n = await c.rpc('lage', {});
    assert.equal(n.typ, 'rpc_antwort', JSON.stringify(n));
  } finally {
    c.schliesse();
  }
});

// Früher GAP-Belege (bestand/laden/warte fehlten im Leitstand), seit djk 31-Leitstand registriert. Jetzt: echte
// Antwort bzw. fachlicher Fehler statt "gibt es noch nicht". Die Attrappe hat keinen Bestand mit dieser ID.
test('bestand: Leitstand antwortet mit Liste', async () => {
  const r = await cli(['bestand'], wsPort);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.doesNotMatch(r.stdout, /gibt es in diesem Leitstand noch nicht/);
});

test('laden: unbekannte Fassung gibt material_fehlt, nicht mehr "form"', async () => {
  const r = await cli(['laden', '1', 'abcdef0123456789'], wsPort);
  assert.equal(r.code, 1, r.stderr);
  const d = JSON.parse(r.stdout) as { code: string; text: string };
  assert.equal(d.code, 'material_fehlt', JSON.stringify(d));
});

test('warte-takt: Frist läuft ab, Antwort mit Lage statt Fehler', async () => {
  const r = await cli(['warte-takt', '999999', '--max-s', '1'], wsPort);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  assert.doesNotMatch(r.stdout, /gibt es in diesem Leitstand noch nicht/);
});

// FEHLERFALL vorher/nachher am selben Fall: ein Plan bei Autonomie-Stufe 1 (Vorgabe der leitstand.toml, kein
// --ki-spur gesetzt) wird KEIN direkter Kern-Befehl, sondern ein Vorschlag mit Ansage (§10 Stufe 1). Vorher: kein
// Plan eingereicht (vorschlaege/plaene leer, siehe obiger Test). Nachher: status "vorgeschlagen" plus wörtliche
// Ansage im JSON, danach ein plan_abbrechen auf denselben Plan.
test('plan + abbrechen: Autonomie Stufe 1 macht aus einem EQ-Teil einen Vorschlag, Ansage kommt woertlich durch', async () => {
  const z = JSON.parse((await cli(['zustand'], wsPort)).stdout) as { ergebnis: { jetzt: { takt: number } } };
  const abTakt = z.ergebnis.jetzt.takt + 40;
  const planDatei = path.join(tmp, 'plan_eq.json');
  fs.writeFileSync(planDatei, JSON.stringify({
    grund: 'spieler-cli Test: EQ-Teil an hoerbarem Deck',
    teile: [{ regler: 'deck/1/eq/hoch', art: 'setze', ab_takt: abTakt, nach: -6 }],
  }));
  const r = await cli(['plan', planDatei], wsPort);
  const d = JSON.parse(r.stdout) as {
    id: number; ergebnis?: { status: string; plan_id: string; ansage: string };
    code?: string; text?: string;
  };
  assert.ok(d.ergebnis, `erwartet ergebnis, bekam ${JSON.stringify(d)}`);
  const erg = d.ergebnis!;
  assert.equal(erg.status, 'vorgeschlagen', JSON.stringify(erg)); // §10 Stufe 1, gemessen
  assert.equal(r.code, 0, r.stderr);
  assert.ok(erg.ansage.length > 0, 'ansage-Feld leer');
  // Gemessene Form eines Vorschlags (§14.3 Vorschlag.text): "T <Takt>: <Grund>", nicht die Verriegelungs-Form
  // "Plan <id> <status>. ..." aus hints.ts ansageVerriegelt (die gilt nur bei Ablehnung/Verriegelung).
  assert.match(erg.ansage, /^T \d+: spieler-cli Test/, erg.ansage);

  const a = await cli(['abbrechen', erg.plan_id], wsPort);
  const ad = JSON.parse(a.stdout) as { ergebnis?: Record<string, unknown>; code?: string; text?: string };
  // Negativ-Kontrolle zum selben Fall: ein FRISCH ERFUNDENER plan_id (harmloser Input) muss scheitern, ein
  // ECHTER (der eben eingereichte) darf nicht denselben "unbekannter Plan"-Fehler zeigen.
  const b = await cli(['abbrechen', 'plan-gibt-es-nicht-' + Date.now()], wsPort);
  const bd = JSON.parse(b.stdout) as { code?: string; text?: string };
  assert.notDeepEqual(ad, bd, 'abbrechen des echten Plans und eines erfundenen liefern dasselbe Ergebnis');
});

// ---------------------------------------------------------------------------------------------------------------
// SPIEGEL-SITZUNG: eigener Leitstand über einen UDP-Vermittler (Muster check_client.ts §1), zaehlt jede
// Leitstand→Kern-Nachricht. Negativ-Kontrolle (zustand: 0 Nachrichten) UND Positiv-Kontrolle (ein direkt
// angenommener Plan auf einem KI-Spur-Kanal sendet mindestens eine /k/teil-Nachricht), am selben Zaehler.
// ---------------------------------------------------------------------------------------------------------------
test('Negativ-Kontrolle: zustand (RPC lage) sendet 0 Nachrichten an den Kern; Positiv-Kontrolle zeigt, dass der Zaehler etwas faengt', async () => {
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), 'spieler-cli-spiegel-'));
  const kernPort = await freierUdpPort();
  const vermPort = await freierUdpPort();
  const abo = await freierUdpPort();
  const ws2 = await freierTcpPort();
  const konfig = path.join(tmp2, 'leitstand.toml');
  fs.writeFileSync(konfig, `version = 1\nws_port = ${ws2}\nabo_port = ${abo}\nsets = "${tmp2}/sets"\n`);

  const gezaehlt: string[] = [];
  const verm = dgram.createSocket('udp4');
  verm.on('message', (buf) => {
    let adresse = '?';
    try { adresse = liesUndDekodiere(buf).adresse; } catch { /* trotzdem zaehlen */ }
    gezaehlt.push(adresse);
    verm.send(buf, kernPort, '127.0.0.1'); // an die echte Attrappe weiterreichen (§4.1 muss funktionieren)
  });
  await new Promise<void>((ok) => verm.bind(vermPort, '127.0.0.1', () => ok()));

  const kp2 = await starte(
    path.join(DJK, 'contract', 'mock_core.mjs'),
    ['--udp-port', String(kernPort), '--arbeitsbestand', path.join(tmp2, 'arbeitsbestand'), '--konfig', kernToml(tmp2)],
    'attrappe_kern:',
  );
  // --ki-spur deck/1: macht einen Plan, der ausschliesslich deck/1 leiser stellt (Kill an), zur DIREKTEN Annahme
  // (§10 Stufe 1 Ausnahme), damit die Positiv-Kontrolle wirklich einen Kern-Befehl ausloest.
  const lp2 = await starte(
    path.join(DJK, 'conductor', 'src', 'conductor.ts'),
    ['--konfig', konfig, '--kern-port', String(vermPort), '--set-id', '2026-09-26_1001', '--ki-spur', 'deck/1'],
    'leitstand:',
  );
  // The leitstand answers /k/willkommen with /k/ki/spur, /k/ki/stufe and the LED state: wait for that start state before the quiet check
  await warteBis(() => gezaehlt.includes('/k/ki/stufe'), 'the start state of the leitstand at the core');
  // The leitstand pushes its start state (/k/ki/*, /k/led, /k/vorschlag_kanal) after the handshake; on a slow host that lands after the 400 ms
  // above and would be counted as a result of zustand (CI 238: 26 messages). Wait until the stream has been quiet for 400 ms (at most 8 s).
  for (let still = 0, n = -1, i = 0; still < 400 && i < 80; i++) {
    await warte(50);
    still = gezaehlt.length === n ? still + 50 : 0;
    n = gezaehlt.length;
  }

  try {
    const vorZustand = gezaehlt.length;
    const r = await cli(['zustand'], ws2);
    assert.equal(r.code, 0, r.stderr);
    await warte(150); // Nachlauf (negative check: nothing arrives, so a short quiet period is all there is to wait for)
    // /k/hallo ist der Verbindungs-Handshake des Leitstands (§4.1: 100 ms ohne /uhr → hallo, dann alle 50 ms bis willkommen),
    // keine Folge von zustand; auf einem belasteten Rechner feuert er sporadisch (gemessen 4-5 Stück). Gezählt werden
    // darum die Befehle ohne ihn; die Positiv-Kontrolle unten zählt weiter ungefiltert (/k/teil).
    // The same goes for the state the leitstand pushes again after it LOST the core and found it again (Annahme.verbunden: /k/ki/spur, /k/ki/stufe, /k/led,
    // /k/vorschlag_kanal): on a loaded host the mock core's /uhr stalls for 100 ms, the watcher leaves "verbunden" and the push follows the next /k/willkommen,
    // anywhere in the counting window. The leitstand journals every such loss as kern_weg, written before the push it causes, so the journal says whether the
    // push belongs to a reconnect (then it is no result of zustand) or not (then it is counted). Every other address is always counted.
    const verloren = (fs.readFileSync(path.join(tmp2, 'sets', '2026-09-26_1001', 'journal.jsonl'), 'utf8').match(/"kern_weg"/g) ?? []).length;
    const befehle = gezaehlt.slice(vorZustand).filter((a) => a !== '/k/hallo' && !(verloren > 0 && NACH_VERBINDUNG.has(a)));
    assert.equal(befehle.length, 0,
      `zustand sollte 0 Kern-Befehle ausloesen, gemessen ${befehle.length} (${JSON.stringify(befehle)})`);

    // Positiv-Kontrolle, gleicher Zaehler, gleiche Sitzung: ein Plan, der NUR deck/1 (KI-Spur) per Kill leiser macht.
    const z = JSON.parse((await cli(['zustand'], ws2)).stdout) as { ergebnis: { jetzt: { takt: number } } };
    const abTakt = z.ergebnis.jetzt.takt + 40;
    const planDatei = path.join(tmp2, 'plan_kispur.json');
    fs.writeFileSync(planDatei, JSON.stringify({
      grund: 'spieler-cli Positiv-Kontrolle: KI-Spur leiser',
      teile: [{ regler: 'deck/1/kill/tief', art: 'setze', ab_takt: abTakt, nach: 1 }],
    }));
    const vorPlan = gezaehlt.length;
    const rp = await cli(['plan', planDatei], ws2);
    const dp = JSON.parse(rp.stdout) as { ergebnis?: { status: string; ansage: string }; code?: string; text?: string };
    await warteBis(() => gezaehlt.slice(vorPlan).includes('/k/teil'), '/k/teil at the core after the plan');
    const nachPlan = gezaehlt.length;
    assert.ok(dp.ergebnis, `Positiv-Kontrolle: erwartet ergebnis, bekam ${JSON.stringify(dp)}`);
    assert.equal(dp.ergebnis!.status, 'angenommen', JSON.stringify(dp.ergebnis)); // §10 Stufe 1 Ausnahme, gemessen
    assert.ok(nachPlan - vorPlan > 0,
      `Positiv-Kontrolle: ein angenommener Plan sollte mindestens eine Kern-Nachricht ausloesen, gemessen ${nachPlan - vorPlan}`);
    assert.ok(gezaehlt.slice(vorPlan).some((a) => a === '/k/teil'), JSON.stringify(gezaehlt.slice(vorPlan)));
  } finally {
    await beende(lp2); await beende(kp2);
    verm.close();
    fs.rmSync(tmp2, { recursive: true, force: true });
  }
});
