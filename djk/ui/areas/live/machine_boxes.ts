// The boxes of a machine (moved out of machine.ts): GET /maschine/boxen lists every workbench module that holds a machine, POST /maschine/werkboxen
// makes the factory boxes of a machine voice (machine_werkboxen.ts builds them).
import fs from 'node:fs';
import { neuesProjekt, type Projekt } from '../../project/model.ts';
import { projektSlug } from '../../project/storage.ts';
import { BefehlFehler } from '../../project/commands.ts';
import type { BefehlsKontext } from '../../project/machine_module.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { ProjZugang } from '../proj/area.ts';
import { maschineAm } from './machine_am.ts';
import { WERKBOX_TYPEN, werkBoxen, werkBoxProjekt, type WerkboxTyp } from './machine_werkboxen.ts';
import { nurFelder, ungueltig } from './machine_arg.ts';
import { REMOVED_BOX } from './machine_sichern.ts';

// BOXES: the workbench modules that hold a machine (a module that cannot be read is left out), newest first, the copies of removed machines
// (machine_sichern.ts, `removed: true`) after all others
export function boxenListe(zugang: ProjZugang): Antwort {
  const boxen: { slug: string; name: string; typ: string; einheiten: number; geaendert: string; removed?: true }[] = [];
  for (const e of zugang.projektListe()) {
    if (e.fehler !== undefined || !e.werkbank) continue;
    let m: ReturnType<typeof maschineAm> = null;
    try { m = maschineAm(zugang.liesProjekt(e.slug), 1); } catch { /* an unreadable module is not a box */ }
    if (m) boxen.push({ slug: e.slug, name: e.name, typ: m.m.typ, einheiten: m.spuren.length, geaendert: e.geaendert, ...(REMOVED_BOX.test(e.name) ? { removed: true } : {}) });
  }
  boxen.sort((a, b) => Number(a.removed ?? false) - Number(b.removed ?? false) || (a.geaendert < b.geaendert ? 1 : a.geaendert > b.geaendert ? -1 : 0));
  return { code: 200, j: { boxen } };
}

export type BoxenHost = { zugang: ProjZugang; kontext(): BefehlsKontext; ki(quelle: 'andreas' | 'cypher'): void; werkOrdner?: string };

// FACTORY BOXES (RAWLINE task 27b): one workbench module per factory preset of `typ`, sound and patterns together. Idempotent by slug: a module under
// the slug of a box is NEVER written again (the user may have changed it); a box that was removed is made again. Every box is built on a stand-in
// first, so a refusal leaves no folder behind. Answer {angelegt: [{slug, name}], vorhanden: [{slug, name}]}.
export function legeWerkBoxen(d: Record<string, unknown>, h: BoxenHost, quelle: 'andreas' | 'cypher'): Antwort {
  nurFelder(d, ['typ']);
  if (!(WERKBOX_TYPEN as readonly unknown[]).includes(d.typ)) ungueltig(`typ: one of ${WERKBOX_TYPEN.join(' ')} expected`);
  const typ = d.typ as WerkboxTyp;
  h.ki(quelle);
  const kontext = h.kontext();
  const da = new Set(h.zugang.projektListe().map((e) => e.slug));
  const angelegt: { slug: string; name: string }[] = [], vorhanden: { slug: string; name: string }[] = [];
  try {
    for (const box of werkBoxen(typ, h.werkOrdner)) {
      const slug = projektSlug(box.name);
      if (da.has(slug)) { vorhanden.push({ slug, name: box.name }); continue; }
      const attrappe: Projekt = neuesProjekt(box.name);
      attrappe.werkbank = { schema: 1 }; attrappe.loop = { an: true, von_beat: 0, bis_beat: 16 };
      werkBoxProjekt(attrappe, typ, box, { ...kontext, quelle });
      const neu = h.zugang.legeModul(box.name);
      try { h.zugang.speichereProjekt(neu.slug, werkBoxProjekt(neu.projekt, typ, box, { ...kontext, quelle })); } catch (x) {
        try { fs.rmSync(h.zugang.projektOrdner(neu.slug), { recursive: true, force: true }); } catch { /* the original failure is the one to report */ }
        throw x;
      }
      da.add(neu.slug);
      angelegt.push({ slug: neu.slug, name: box.name });
    }
  } catch (x) {
    if (x instanceof BefehlFehler) throw new ProjFehler(409, x.grund, { detail: x.detail });
    throw x;
  }
  return { code: 200, j: { angelegt, vorhanden } };
}
