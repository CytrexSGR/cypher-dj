// Logic of the UI caller guard (tests/ui_aufrufer_pflicht.test.mjs): which routes of the page server have a caller in the browser UI.
// Ported from the inventory of 2026-12-16 (werkstatt/cypher-dj/nur-agent: dump_routen.mjs, ui_extrahieren.py, analysieren.py).
//
// Everything below the two loaders is pure (data in, report out), so tests/ui_aufrufer_pflicht.test.mjs can pin each rule with a made-up table.
//   routenTabelle()    the real router table (built in-process like routes_golden.test.mjs: no listen, no core, tmp folders)
//   ladeUiLiterale()   path literals of djk/ui/public/**/*.js|html and the `// ui-ruft: METHOD /path` claims
//   lade*Liste()       djk/tools/ui_luecken.txt (frozen gaps) and djk/tools/ui_unterrouten.txt (sub-routes of prefix routes)
//   bewerte()          the rules; see the header of the test for the verdicts
// Route name = `METHOD /path`, a parameter written `:x` (pattern routes: the inventory's names, e.g. `POST /proj/spur/:spur/geraet/fenster`).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TEST_INSTANZ } from './instance.mjs';

export const DJK = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export const PUBLIC = path.join(DJK, 'ui', 'public');
export const LUECKEN_DATEI = path.join(DJK, 'tools', 'ui_luecken.txt');
export const UNTERROUTEN_DATEI = path.join(DJK, 'tools', 'ui_unterrouten.txt');
export const ARTEN = ['Diagnose', 'Lesedoppel', 'Altpfad', 'Brücke', 'Absicht'];   // the kinds a nurAgent mark may start with
export const KATEGORIEN = ['NUTZER', 'ERGEBNIS', 'UNKLAR', 'NUR_AGENT'];   // the kinds of a line in ui_luecken.txt
export const GRUND_MIN = 20;

// ---------------------------------------------------------------------------------------------------------------------------------
// 1. the router table

// Display name of a pattern route from the source of the regex its function tests (the names of the inventory)
export function anzeigeRegex(src) {
  return src.replace(/\\\//g, '/').replace(/^\^/, '').replace(/\$$/, '')
    .replaceAll('[A-Za-z][A-Za-z0-9_-]{0,31}', ':insert').replaceAll('s[0-9]{1,6}', ':spur').replaceAll('([^/.]+)', ':x').replaceAll('([^/]+)', ':x')
    .replaceAll('(bass|melodie)', ':gruppe');
}
const MUSTER_BEISPIEL = { ':insert': 'a1', ':spur': 's1', ':x': 'x', ':gruppe': 'bass' };
const escRx = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A claim `ui-ruft: METHOD /path` names a route; placeholders may carry any name (`:x`, `:spur`, `:insert`)
const gleichRoute = (anspruch, route) => anspruch.replace(/:\w+/g, ':x') === route.pfad?.replace(/:\w+/g, ':x');
const tmplRx = (p) => new RegExp('^' + escRx(p).replace(/:\w+/g, '[^/]+') + '$');

/** A row like the ones tabelleAusRouter makes, for tests with a made-up table: `festeZeile('POST', '/x/:id', { nurAgent: 'Diagnose: ...' })` (a `:param` makes it a pattern row). */
export function festeZeile(methode, pfad, extra = {}) {
  const ms = methode === '*' ? ['GET', 'POST', 'PUT'] : [methode];
  const muster = pfad.includes(':');
  return { bereich: 'test', methode, ms, name: `${methode} ${pfad}`, pfad, art: muster ? 'muster' : 'fest', route: { pfad: () => false },
    rx: muster ? new RegExp('^' + escRx(pfad).replace(/:\w+/g, '[^/]+') + '$') : new RegExp('^' + escRx(pfad) + '$'), ...extra };
}

/** One row per (method, path) of the router: `{ name, methode, pfad, art, ms, rx, nurAgent, bereich }`.
 * art: 'fest' | 'liste' | 'muster' (a pattern function whose regex could be read) | 'praefix' (a pattern function without a regex: it dispatches
 * further inside its handler; its sub-routes come from ui_unterrouten.txt). */
export function tabelleAusRouter(router) {
  const quellen = new Set();
  const orig = RegExp.prototype.test;
  const zeilen = [];
  try {
    RegExp.prototype.test = function (s) { quellen.add(this.source); return orig.call(this, s); };
    for (const { bereich, route: r } of router.tabelle()) {
      const ms = r.methode === '*' ? ['GET', 'POST', 'PUT'] : [r.methode];
      const basis = { bereich, methode: r.methode, ms, nurAgent: r.nurAgent, route: r };
      if (typeof r.pfad === 'string') zeilen.push({ ...basis, name: `${r.methode} ${r.pfad}`, pfad: r.pfad, art: 'fest', rx: new RegExp('^' + escRx(r.pfad) + '$') });
      else if (Array.isArray(r.pfad)) for (const p of r.pfad) zeilen.push({ ...basis, name: `${r.methode} ${p}`, pfad: p, art: 'liste', rx: new RegExp('^' + escRx(p) + '$') });
      else {
        quellen.clear();
        try { r.pfad('/x/probe'); } catch { /* a pattern function must not throw; if it does it has no regex */ }
        const q = [...quellen];
        if (q.length === 0) zeilen.push({ ...basis, name: `${r.methode} (praefix:${bereich})`, pfad: null, art: 'praefix', rx: null });
        else {
          const quelle = q[0];   // the inventory asserted exactly one; with several, the first test is the route's own
          const pfad = anzeigeRegex(quelle);
          zeilen.push({ ...basis, name: `${r.methode} ${pfad}`, pfad, art: 'muster', rx: new RegExp(quelle.replace(/\\\//g, '/')) });
        }
      }
    }
  } finally { RegExp.prototype.test = orig; }
  return zeilen;
}

/** Builds the real router table without starting a server: the page server in-process, no listen, no core, every folder in tmp. */
export async function routenTabelle() {
  const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p));
  const alt = { i: process.env.CYPHERDJ_INSTANZ, bk: process.env.CYPHERDJ_BK_ORDNER, heim: process.env.CYPHERDJ_HEIM };
  process.env.CYPHERDJ_INSTANZ = TEST_INSTANZ;   // never the live studio's instance
  process.env.CYPHERDJ_HEIM = tmp('ug-heim-');
  process.env.CYPHERDJ_BK_ORDNER = tmp('ug-bk-');
  try {
    const { Oberflaeche } = await import('../../server.ts');
    const o = new Oberflaeche({ port: 48300, kernPort: 48100, aboPort: 48150, leitstandWs: 48200, bestand: tmp('ug-b-'), arbeitsbestand: tmp('ug-a-'),
      mutationen: [], loops: tmp('ug-l-'), kits: tmp('ug-k-'), welleCache: tmp('ug-w-'), musterOrdner: tmp('ug-m-'), hotcueOrdner: tmp('ug-h-'), rasterOrdner: tmp('ug-r-'),
      huellen: path.join(tmp('ug-hu-'), 'huellen'), wirtOrdner: tmp('ug-wi-'), sammlungen: tmp('ug-s-'), musterBibliothek: tmp('ug-mb-'), musterSets: tmp('ug-ms-'), musterStarter: '',
      hand: { ordner: tmp('ug-hand-'), logOrdner: tmp('ug-hlog-') },
      mediathek: path.join(tmp('ug-me-'), 'x.sqlite'), katalog: path.join(tmp('ug-ka-'), 'x.sqlite'), kernPruefmodus: true,
      geraete: { konfigPfad: path.join(tmp('ug-g-'), 'g.json'), kantenPfad: path.join(tmp('ug-g-'), 'k'), cacheMs: 0, erkenne: async () => ({ audio: [], midi: [] }) },
      lernen: { ordner: path.join(tmp('ug-le-'), 'c'), geraeteKonfig: path.join(tmp('ug-le-'), 'g.json') }, log: () => {} });
    return tabelleAusRouter(o.router);
  } finally {
    for (const [k, v] of [['CYPHERDJ_INSTANZ', alt.i], ['CYPHERDJ_BK_ORDNER', alt.bk], ['CYPHERDJ_HEIM', alt.heim]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

/** The sub-routes of the prefix routes (handler dispatches itself), from djk/tools/ui_unterrouten.txt: lines `METHOD /path/:x # parent area`. */
export function parseUnterrouten(text) {
  const zeilen = [];
  for (const z of text.split('\n')) {
    if (!z.trim() || z.startsWith('#')) continue;
    const [kopf, ...rest] = z.split(' # ');
    const m = kopf.trim().match(/^(GET|POST|PUT|\*)\s+(\/\S*)$/);
    if (!m) { zeilen.push({ fehler: `ui_unterrouten.txt: cannot read the line "${z}" (METHOD /path # reason)` }); continue; }
    zeilen.push({ name: `${m[1]} ${m[2]}`, methode: m[1], pfad: m[2], art: 'unterroute', ms: m[1] === '*' ? ['GET', 'POST', 'PUT'] : [m[1]], rx: tmplRx(m[2]), grund: rest.join(' # ').trim() });
  }
  return zeilen;
}

/** Sub-route rows plus the check that each one still has a prefix route above it (a pattern function that accepts a sample path). */
export function unterrouten(tabelle, text) {
  const zeilen = parseUnterrouten(text);
  const probleme = zeilen.filter((z) => z.fehler).map((z) => z.fehler);
  const gut = zeilen.filter((z) => !z.fehler);
  const praefixe = tabelle.filter((r) => r.art === 'praefix');
  for (const z of gut) {
    const probe = z.pfad.replace(/:\w+/g, 'x');
    const eltern = praefixe.find((r) => r.ms.includes(z.ms[0]) && r.route.pfad(probe));
    if (!eltern) probleme.push(`ui_unterrouten.txt: no prefix route in the router accepts ${z.name}; delete the line or fix the path`);
  }
  for (const r of praefixe) {
    if (!gut.some((z) => r.ms.includes(z.ms[0]) && r.route.pfad(z.pfad.replace(/:\w+/g, 'x')))) probleme.push(`ui_unterrouten.txt: no line for the prefix route ${r.name}: list its sub-routes`);
  }
  const echt = new Set(tabelle.filter((r) => r.art !== 'praefix').map((r) => r.name));
  for (const z of gut) if (echt.has(z.name)) probleme.push(`ui_unterrouten.txt: ${z.name} is a registered route of its own now: delete the line`);
  return { zeilen: gut, probleme };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 2. the UI side: path literals of the browser files

const LIT = /(['"`])(\/[a-z][A-Za-z0-9_/\-.]*(?:\$\{(?:[^{}]|\{[^{}]*\})*\}[A-Za-z0-9_/\-.]*)*)(?=[?'"`])/g;
const LIT2 = /`(\$\{[A-Za-z_][A-Za-z0-9_.]*\}(?:\/[A-Za-z0-9_\-.${}]*)+)`/g;
const CALLEE = /([A-Za-z_][A-Za-z0-9_.]*)\(\s*$/;
const GET_C = /(^|\.)(holeGet|holen|get|holeLage)$/;
const POST_C = /(^|\.)(holeJson|holeJsonFrist|sende|senden|post|postJson|jsonPost|deckPost|schreibe|lernSchicken|schicken|praesetSchicken|sendeWerkzeug|sendeFx|sendeZelle|sendeFxZuweisung|sendeTaste|sendeWert|sendeTakt|sendeSegment|sendeGriff|sendeExport|sendeVon|sendePunch|sendeNoten|sendeLoopFelder|sendeKomp|sendeGruppe|sendeGain|aendereSchnitt|schreibePlan|schicke|obsAktion|quellenAktion|presetSenden|neuOeffne|sendBeacon)$/;

// Blanks comments (// and /* */), keeps string contents; state `inBlock` crosses lines
export function ohneKommentar(zeile, inBlock) {
  let out = '', q = null, i = 0;
  while (i < zeile.length) {
    const c = zeile[i];
    if (inBlock) {
      const j = zeile.indexOf('*/', i);
      if (j < 0) return [out, true];
      i = j + 2; inBlock = false; continue;
    }
    if (q) {
      out += c;
      if (c === '\\') { out += zeile[i + 1] ?? ''; i += 2; continue; }
      if (c === q) q = null;
    } else if (c === '\'' || c === '"' || c === '`') { q = c; out += c; }
    else if (zeile.slice(i, i + 2) === '//') break;
    else if (zeile.slice(i, i + 2) === '/*') { inBlock = true; i += 2; continue; }
    else out += c;
    i++;
  }
  return [out, inBlock];
}

function lokaleHelfer(zeilen) {
  const d = {};
  zeilen.forEach((l, n) => {
    const m = l.match(/^\s*(?:export\s+)?(?:(?:const|let|var)\s+(\w+)\s*=|(?:async\s+)?function\s+(\w+)\s*\()/);
    if (!m) return;
    const nm = m[1] ?? m[2];
    const body = zeilen.slice(n, n + 6).join(' ');
    if (/method:\s*['"](POST|PUT)|JSON\.stringify/.test(body)) d[nm] = 'POST';
    else if (/\bfetch\(|fetchFn\(/.test(body)) d[nm] = 'GET';
  });
  return d;
}

/** Literals and claims of ONE file's text: `{ literale: [{ file, line, lit, method }], ruft: [{ file, line, methode, pfad }] }` (method null = not recognisable). */
export function liesUiDatei(rel, text) {
  const zeilen = text.split('\n');
  const literale = [], ruft = [];
  const LD = lokaleHelfer(zeilen);
  let blk = false;
  zeilen.forEach((roh, idx) => {
    const n = idx + 1;
    const c = roh.match(/\bui-ruft:\s*(GET|POST|PUT)\s+(\/\S*)/);
    if (c) ruft.push({ file: rel, line: n, methode: c[1], pfad: c[2].replace(/(?<=.)[`'",;)*]+$/, '') });
    let code;
    [code, blk] = ohneKommentar(roh, blk);
    for (const lm of code.matchAll(LIT)) {
      const pre = code.slice(0, lm.index);
      const cm = pre.match(CALLEE);
      const callee = cm ? cm[1] : null;
      const ctx = zeilen.slice(idx, idx + 4).join(' ');
      let method = null;
      const mfirst = pre.match(/\b\w+\(\s*['"](GET|POST|PUT)['"]\s*,\s*$/);
      if (mfirst) method = mfirst[1] === 'GET' ? 'GET' : 'POST';
      else if (callee && !callee.includes('.') && callee in LD && callee !== 'fetch') method = LD[callee];
      else if (callee) {
        if (callee === 'fetch' || callee.endsWith('.fetch')) method = /method:\s*['"](POST|PUT)/.test(ctx) ? 'POST' : 'GET';
        else if (GET_C.test(callee)) method = 'GET';
        else if (POST_C.test(callee)) method = 'POST';
      }
      literale.push({ file: rel, line: n, lit: lm[2], method, callee });
    }
    for (const lm of code.matchAll(LIT2)) {
      const pre = code.slice(0, lm.index);
      const cm = pre.match(CALLEE);
      const callee = cm ? cm[1] : null;
      let method = null;
      if (callee) {
        if (GET_C.test(callee)) method = 'GET';
        else if (POST_C.test(callee)) method = 'POST';
        else if (callee === 'fetch') method = /method:\s*['"](POST|PUT)/.test(zeilen.slice(idx, idx + 4).join(' ')) ? 'POST' : 'GET';
      }
      literale.push({ file: rel, line: n, lit: lm[1], method, callee });
    }
  });
  return { literale, ruft };
}

// `${NAME}/rest` where `const NAME = '/base'` sits in the same file
function loeseKonstante(text, lit) {
  const mm = lit.match(/^\$\{([A-Z_]+)\}(.*)$/);
  if (!mm) return lit.startsWith('${') ? null : lit;
  const m = text.match(new RegExp(`const\\s+${mm[1]}\\s*=\\s*['"\`](/[^'"\`]+)['"\`]`));
  return m ? m[1] + mm[2] : null;
}

function dateienUnter(ordner) {
  const aus = [];
  const geh = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) geh(p); else if (/\.(js|html)$/.test(e.name)) aus.push(p);
  } };
  geh(ordner);
  return aus.sort();
}

export function ladeUiLiterale(ordner = PUBLIC) {
  const literale = [], ruft = [], texte = new Map();
  for (const f of dateienUnter(ordner)) {
    const rel = path.relative(path.dirname(DJK), f);
    const text = fs.readFileSync(f, 'utf8');
    texte.set(rel, text);
    const r = liesUiDatei(rel, text);
    for (const l of r.literale) {
      const lit = loeseKonstante(text, l.lit);
      if (lit !== null) literale.push({ ...l, lit });   // `${var}/x` with an unreadable base is a composed caller: it needs a `ui-ruft` claim
    }
    ruft.push(...r.ruft);
  }
  return { literale, ruft, texte };
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 3. matching a literal against a route

const SL = '[^/]+';
const PH = /\$\{(?:[^{}]|\{[^{}]*\})*\}/g;
const PH_ENDE = /\$\{(?:[^{}]|\{[^{}]*\})*\}$/;

/** `{ statisch, konkret, rx }` of a literal: `${...}` is one path segment; a placeholder glued to a word at the end is a query decoration and dropped. */
export function normiere(lit) {
  let s = lit;
  const m = new RegExp('(?<=[A-Za-z0-9_])' + PH_ENDE.source).exec(s);
  if (m && !PH_ENDE.test(s.slice(0, m.index))) s = s.slice(0, m.index);
  const tailAny = new RegExp(PH.source + PH.source + '$').test(s);
  if (tailAny) s = s.replace(PH_ENDE, '\u0000');
  const teile = s.split(PH);
  const n = teile.length - 1;
  let konkret = teile.join('X').replace('\u0000', '/X');
  if (konkret.length > 1) konkret = konkret.replace(/\/+$/, '');
  const rx = new RegExp('^' + teile.map(escRx).join(SL).replace('\u0000', '.*') + '$');
  return { statisch: n === 0, konkret, rx };
}

// The words of the route that sit under a placeholder of the literal must appear quoted in the file (`/presets/${a}` is not every /presets/* route)
function segmentBelegt(route, lit, text) {
  // a placeholder may hold a '/' of its own (`${id.replace(':', '/')}`): blank it before the split
  const ls = lit.replace(PH, '\u0001').replace(/^\/|\/$/g, '').split('/'), rs = route.pfad.replace(/^\/|\/$/g, '').split('/');
  if (ls.length !== rs.length) return true;
  for (let i = 0; i < ls.length; i++) {
    if (ls[i].includes('\u0001') && !rs[i].startsWith(':') && !new RegExp(`['"\`/]${escRx(rs[i])}['"\`/?\\s]`).test(text)) return false;
  }
  return true;
}

function beispiel(route) {
  if (route.art !== 'muster') return route.pfad.replace(/:\w+/g, 'X');
  let p = route.pfad;
  for (const [k, v] of Object.entries(MUSTER_BEISPIEL)) p = p.split(k).join(v);
  return route.rx.test(p) ? p : null;
}

/** null (no match) | 'sicher' | 'dyn' | 'wort' (match) | 'andere_methode' */
export function trifft(lit, methode, text, route) {
  const { statisch, konkret, rx } = normiere(lit);
  let ok, art;
  if (statisch) { ok = route.rx.test(konkret); art = 'sicher'; }
  else {
    art = 'dyn';
    const smp = beispiel(route);
    if (route.rx.test(konkret)) ok = true;
    else if (route.art === 'muster') ok = smp !== null && rx.test(smp);
    else { ok = smp !== null && rx.test(smp) && segmentBelegt(route, lit, text); if (ok) art = 'wort'; }
  }
  if (!ok) return null;
  if (methode !== null && !route.ms.includes(methode)) return 'andere_methode';
  return art;
}

/** Callers of one route: literals that match (method equal or unknown) and `ui-ruft` claims with its name. */
export function aufrufer(route, ui) {
  const treffer = [];
  for (const u of ui.literale) {
    const t = trifft(u.lit, u.method, ui.texte.get(u.file) ?? '', route);
    if (t && t !== 'andere_methode') treffer.push(`${u.file}:${u.line}`);
  }
  for (const c of ui.ruft) {
    if (!route.ms.includes(c.methode)) continue;
    if (route.art === 'praefix') continue;
    if (gleichRoute(c.pfad, route)) treffer.push(`${c.file}:${c.line} (ui-ruft)`);
  }
  return treffer;
}

// ---------------------------------------------------------------------------------------------------------------------------------
// 4. the lists and the rules

/** djk/tools/ui_luecken.txt: `METHOD /path # CATEGORY # reason` */
export function parseLuecken(text) {
  const zeilen = [], fehler = [];
  for (const z of text.split('\n')) {
    if (!z.trim() || z.startsWith('#')) continue;
    const t = z.split(' # ').map((x) => x.trim());
    const m = t[0].match(/^(GET|POST|PUT|\*)\s+(\/\S*)$/);
    if (!m) { fehler.push(`ui_luecken.txt: cannot read "${z}" (METHOD /path # CATEGORY # reason)`); continue; }
    const kat = t[1] ?? '';
    if (!KATEGORIEN.includes(kat)) fehler.push(`ui_luecken.txt: ${m[1]} ${m[2]} has category "${kat}", expected one of ${KATEGORIEN.join(' ')}`);
    if (!t[2]) fehler.push(`ui_luecken.txt: ${m[1]} ${m[2]} has no reason (METHOD /path # CATEGORY # reason)`);
    zeilen.push({ name: `${m[1]} ${m[2]}`, kategorie: kat, grund: t.slice(2).join(' # '), roh: z });
  }
  return { zeilen, fehler };
}

export const nurAgentFehler = (s) => {
  if (typeof s !== 'string') return 'nurAgent must be a string "Art: Grund"';
  const m = s.match(/^([^:]+): (.+)$/s);
  if (!m || !ARTEN.includes(m[1])) return `nurAgent "${s}" must start with one of ${ARTEN.join(', ')} followed by ": " and the reason`;
  if (m[2].trim().length < GRUND_MIN) return `nurAgent "${s}": the reason after "Art: " needs at least ${GRUND_MIN} characters`;
  return null;
};

/**
 * @param {{tabelle: object[], unterrouten: object[], ui: {literale, ruft, texte}, luecken: {name, kategorie}[]}} eingabe
 * @returns {{ohne: string[], nurAgentFalsch: string[], nurAgentMitAufrufer: string[], listeMitAufrufer: string[], listeOhneRoute: string[],
 *   listeUndMarke: string[], ruftOhneRoute: string[], gezaehlt: {routen: number, mitAufrufer: number, nurAgent: number, liste: number}}}
 * ohne: routes without a caller, without nurAgent and not in the list (the guard's real finding; a new route lands here)
 */
export function bewerte({ tabelle, unterrouten: unter, ui, luecken }) {
  const routen = [...tabelle.filter((r) => r.art !== 'praefix'), ...unter];
  const inListe = new Map(luecken.map((l) => [l.name, l]));
  const r = { ohne: [], nurAgentFalsch: [], nurAgentMitAufrufer: [], listeMitAufrufer: [], listeOhneRoute: [], listeUndMarke: [], ruftOhneRoute: [],
    gezaehlt: { routen: routen.length, mitAufrufer: 0, nurAgent: 0, liste: luecken.length } };
  const namen = new Set();
  for (const route of routen) {
    namen.add(route.name);
    const wer = aufrufer(route, ui);
    const marke = route.nurAgent;
    if (marke !== undefined) {
      r.gezaehlt.nurAgent++;
      const f = nurAgentFehler(marke);
      if (f) r.nurAgentFalsch.push(`${route.name}: ${f}`);
      // a mark on a registration with a path list covers the paths without a caller; the other paths of the list need none (no warning for them)
      if (wer.length && route.art !== 'liste') r.nurAgentMitAufrufer.push(`${route.name} has nurAgent but the page calls it (${wer[0]}): remove the mark`);
      if (inListe.has(route.name)) r.listeUndMarke.push(`${route.name} carries nurAgent and is also listed in ui_luecken.txt: delete the line`);
      continue;
    }
    if (wer.length) {
      r.gezaehlt.mitAufrufer++;
      if (inListe.has(route.name)) r.listeMitAufrufer.push(`${route.name} now has a caller (${wer[0]}); its line in ui_luecken.txt goes away`);
      continue;
    }
    if (!inListe.has(route.name)) r.ohne.push(route.name);
  }
  for (const l of luecken) if (!namen.has(l.name)) r.listeOhneRoute.push(`${l.name} is in ui_luecken.txt but the router has no such route any more: delete the line`);
  for (const c of ui.ruft) {
    const gefunden = routen.some((rt) => rt.ms.includes(c.methode) && rt.art !== 'praefix' && gleichRoute(c.pfad, rt));
    if (!gefunden) r.ruftOhneRoute.push(`${c.file}:${c.line}: "ui-ruft: ${c.methode} ${c.pfad}" names no route of the router`);
  }
  return r;
}

export const luecken = () => parseLuecken(fs.existsSync(LUECKEN_DATEI) ? fs.readFileSync(LUECKEN_DATEI, 'utf8') : '');
export const unterroutenText = () => (fs.existsSync(UNTERROUTEN_DATEI) ? fs.readFileSync(UNTERROUTEN_DATEI, 'utf8') : '');

/** Rewrites ui_luecken.txt without the lines whose route now has a caller (pins_follow_up.sh does this). Returns the dropped names. */
export function streicheErledigte(text, erledigt) {
  const weg = new Set(erledigt);
  const behalten = text.split('\n').filter((z) => {
    if (!z.trim() || z.startsWith('#')) return true;
    const m = z.match(/^(GET|POST|PUT|\*)\s+(\/\S*)/);
    return !(m && weg.has(`${m[1]} ${m[2]}`));
  });
  return behalten.join('\n');
}
