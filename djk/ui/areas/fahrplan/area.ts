// The visible plan with NOT: GET /fahrplan (what is planned), POST /fahrplan {aktion: dazu | weg | los | halt | leer} (page and hand),
// POST /fahrplan/taste {taste: "not"} (the owner's key: page, or the learn page target modul/cypher/not). The runner (runner.ts) lays each block
// as an automation track of the AI's through the track routes, so every rule of a track holds for it. The plan is one JSON file.
import fs from 'node:fs';
import { json, koerper } from '../../http/transport.ts';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { schreibeAtomar } from '../../atomar.ts';
import type { Fahrt } from '../../track.ts';
import { Laeufer, type Antwort, type LaeuferDienste } from './runner.ts';
import { ausDatei, laufName, leerPlan, pruefeSchritt, sicht, MAX_JE_AUFRUF, type HaltGrund, type Neu } from './model.ts';

export interface FahrplanOptionen {
  datei(): string;
  uhr(): { beat: number } | null;
  proTakt(): number;
  lebt(): boolean;   // false once the page server stops: the timer ends
  spur: {
    pruefe(fahrten: unknown): Promise<string | null>;   // the reason a track of the AI with these moves would be refused
    vorbereitet(name: string): Fahrt[] | null;          // the moves of a prepared track
    starte: LaeuferDienste['starte'];
    stoppe: LaeuferDienste['stoppe'];
  };
}
export type Fahrplan = Bereich & { halt(grund: HaltGrund): void; taste(): void; nachNeustart(): void };

const GRUENDE: readonly string[] = ['stille', 'halt'];

export function fahrplanBereich(k: BereichKontext, o: FahrplanOptionen): Fahrplan {
  let laeufer: Laeufer | null = null;
  const holen = (): Laeufer => {
    if (laeufer) return laeufer;
    let plan = leerPlan();
    try { plan = ausDatei(fs.readFileSync(o.datei(), 'utf8')); } catch { /* no plan yet */ }
    laeufer = new Laeufer({
      uhr: o.uhr, proTakt: o.proTakt, kiGestoppt: () => k.kiGestoppt(), jetzt: () => performance.now(),
      starte: o.spur.starte, stoppe: o.spur.stoppe,
      sichere: (p) => {
        try { schreibeAtomar(o.datei(), JSON.stringify(p), { endung: 'neu' }); } catch (e) { k.log({ typ: 'fahrplan_sichern_fehler', fehler: (e as Error).message }); }
      },
      melde: () => k.verteile({ a: 'fahrplan', f: lage() }),
    }, plan);
    return laeufer;
  };
  const lage = (opt: { seit?: number; max?: number } = {}): Record<string, unknown> => {
    const u = o.uhr();
    return sicht(holen().plan, u ? Math.floor(u.beat / o.proTakt() + 1e-9) + 1 : null, opt);
  };
  const timer = setInterval(() => {
    if (!o.lebt()) return clearInterval(timer);
    try { laeufer?.tick(); } catch (e) { k.log({ typ: 'fahrplan_fehler', fehler: (e as Error).message }); }
  }, 200);
  timer.unref();

  // one step of `dazu`: its moves come inline or from a prepared track, and are checked now, so a wrong step is refused while the AI still listens
  const schritt = async (roh: unknown): Promise<Neu | { fehler: string }> => {
    const kopf = pruefeSchritt(roh);
    if ('fehler' in kopf) return kopf;
    const bewegungen = async (d: Record<string, unknown>): Promise<Fahrt[] | { fehler: string }> => {
      let fahrten = d.fahrten;
      if (fahrten === undefined && typeof d.spur === 'string') {
        fahrten = o.spur.vorbereitet(d.spur) ?? undefined;
        if (fahrten === undefined) return { fehler: `no track is prepared under ${d.spur} (POST /spur {prepare: true, spur}, tool spur)` };
      }
      const grund = await o.spur.pruefe(fahrten);
      return grund === null ? fahrten as Fahrt[] : { fehler: grund };
    };
    const d = roh as Record<string, unknown>;
    const fahrten = await bewegungen(d);
    if ('fehler' in fahrten) return fahrten;
    let statt: Neu['statt'] = null;
    if (d.statt !== undefined) {
      const s = d.statt as Record<string, unknown>;
      const kopf2 = pruefeSchritt({ ...kopf, text: s?.text });
      if ('fehler' in kopf2) return { fehler: `statt.${kopf2.fehler}` };
      const f2 = await bewegungen(s);
      if ('fehler' in f2) return { fehler: `statt: ${f2.fehler}` };
      statt = { text: kopf2.text, fahrten: f2 };
    }
    return { ...kopf, fahrten, statt };
  };

  const ergebnis = (a: Parameters<typeof json>[0], r: Antwort): void => {
    if (r.ok === false) return json(a, r.fehler === 'kein_schritt' ? 404 : 409, { fehler: r.fehler, text: r.text });
    json(a, 200, { ...lage(), ...r });
  };

  const routen = (): Route[] => [
    { methode: 'GET', pfad: '/fahrplan', schutz: 'offen', handler: (_q, a, url) => {
      const seit = url.searchParams.get('seit');
      json(a, 200, lage({ ...(seit !== null && Number.isFinite(Number(seit)) ? { seit: Number(seit) } : {}), ...(url.searchParams.has('alle') ? { max: Infinity } : {}) }));
    } },
    { methode: 'POST', pfad: '/fahrplan', schutz: 'fremdePost', handler: async (q, a) => {
      const quelle = k.quelle(), d = await koerper(q);
      switch (d.aktion) {
        case 'dazu': {
          const roh = d.eintraege;
          if (!Array.isArray(roh) || roh.length < 1 || roh.length > MAX_JE_AUFRUF) return json(a, 400, { fehler: 'eintraege', text: `eintraege: 1 to ${MAX_JE_AUFRUF} steps per call` });
          const gut: Neu[] = [], index: number[] = [], abgelehnt: { index: number; grund: string }[] = [];
          for (const [i, x] of roh.entries()) {
            const s = await schritt(x);
            if ('fehler' in s) abgelehnt.push({ index: i, grund: s.fehler }); else { gut.push(s); index.push(i); }
          }
          const r = gut.length ? holen().dazu(gut) : { ok: true as const, nrn: [] };
          if (r.ok === false) return ergebnis(a, r);
          return json(a, 200, { ...lage(), ok: true, dazu: (r.nrn as number[]).map((nr, i) => ({ index: index[i], nr })), abgelehnt });
        }
        case 'weg': return ergebnis(a, holen().weg(Number(d.nr), quelle));
        case 'los': return ergebnis(a, holen().los());
        case 'leer': return ergebnis(a, holen().leer(quelle));
        case 'halt':
          holen().halt(typeof d.grund === 'string' && GRUENDE.includes(d.grund) ? d.grund as HaltGrund : 'halt');
          return ergebnis(a, { ok: true });
        default: return json(a, 400, { fehler: 'aktion', text: 'aktion: dazu, weg, los, halt or leer' });
      }
    } },
    { methode: 'POST', pfad: '/fahrplan/taste', schutz: 'fremdePost', handler: async (q, a) => {
      if (k.quelle() === 'cypher') return json(a, 403, { fehler: 'nur_hand', text: 'NOT is the human\'s key' });
      const d = await koerper(q);
      if (d.taste !== 'not') return json(a, 400, { fehler: 'taste', text: 'taste: not' });
      ergebnis(a, holen().not());
    } },
  ];
  return {
    name: 'fahrplan', routen,
    // nothing runs before the file is read (a saved plan comes back held), so a halt has nothing to do until then
    halt: (grund) => laeufer?.halt(grund),
    taste: () => { holen().not(); },
    // The stored automation tracks come back with the server. A block that was armed but not begun is among them and would start on its bar
    // although the plan is held: take it back. The file says which (ausDatei plans it again).
    nachNeustart: () => {
      let plan: { eintraege?: { nr: number; stand: string; getauscht: boolean }[] };
      try { plan = JSON.parse(fs.readFileSync(o.datei(), 'utf8')) as typeof plan; } catch { return; }
      for (const e of Array.isArray(plan?.eintraege) ? plan.eintraege : []) {
        if (e.stand === 'scharf') void o.spur.stoppe(laufName(e)).catch((x: Error) => k.log({ typ: 'fahrplan_fehler', fehler: x.message }));
      }
      holen();
    },
    ereignis: (adresse) => { if (adresse === '/e/neustart') laeufer?.halt('neustart'); },
  };
}
