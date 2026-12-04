// POST /maschine/schritt {platz, spur, slot, schritt, an?} (MK2 groovebox task 5): toggle one step of a machine cell. Step s covers the beats
// [(s-1)/4, s/4). On adds one note with the type default; off removes every note whose beat falls in the step. An empty slot gets a new 4-beat cell
// when a step goes on; going off there writes nothing. The write is a note diff (maschine_noten_setzen) or a cell write (maschine_zelle_setzen).
import { MASCHINEN_ZELLEN, type Maschine } from '../../project/model.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { NotenHost, PlatzNr, Quelle } from './machine_notes.ts';

export interface SchrittHost extends NotenHost {
  typ(p: Parameters<NotenHost['maschineDa']>[0], platz: PlatzNr): Maschine['typ'];
}

const FELDER = ['platz', 'spur', 'slot', 'schritt', 'an'];
const SCHRITT_MAX = 128;   // 32 beats of 16ths, the longest cell
const EPS = 1e-9;
const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
function ganz(d: Record<string, unknown>, k: string, bis: number): number {
  const v = d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > bis) return ungueltig(`${k}: integer 1..${bis} expected`);
  return v;
}
// the default note of a new step: what the page's step entry writes (bar_model.js TRIG_VORGABE, rb_schritte.js)
const vorgabe = (typ: Maschine['typ']) => typ === 'rb338' ? { ton: 36, vel: 100, laenge: 0.125 } : { ton: 60, vel: 100, laenge: 0.25 };

export async function schrittRoute(d: Record<string, unknown>, host: SchrittHost, quelle: Quelle): Promise<Antwort> {
  for (const k of Object.keys(d)) if (!FELDER.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
  const platz = ganz(d, 'platz', 4) as PlatzNr, spur = ganz(d, 'spur', MASCHINEN_ZELLEN), slot = ganz(d, 'slot', MASCHINEN_ZELLEN);
  const schritt = ganz(d, 'schritt', SCHRITT_MAX);
  if (d.an !== undefined && typeof d.an !== 'boolean') ungueltig('an: true or false expected');
  host.ki(quelle);
  host.brauchLive();
  let an = false;
  const a = await host.schreibe(platz, quelle, 'Toggle step', (p) => {
    const e = host.maschineDa(p, platz);
    if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
    const s = e.spuren[spur - 1];
    const zelle = s.mzellen?.[slot - 1] ?? null;
    const von = (schritt - 1) / 4, bis = schritt / 4;
    if (zelle && schritt > zelle.laenge_beats * 4) return ungueltig(`schritt: this cell has ${zelle.laenge_beats * 4} steps`);
    if (!zelle && schritt > 16) return ungueltig('schritt: a new cell has 16 steps');
    const drin = (zelle?.noten ?? []).filter((n) => n.beat >= von - EPS && n.beat < bis - EPS);
    an = d.an ?? drin.length === 0;
    if (!an) {
      if (drin.length === 0) return [];
      return [{ befehl: 'maschine_noten_setzen', spur_id: s.id, slot, weg: drin.map((n) => n.id), dazu: [] }];
    }
    if (drin.length > 0) return [];
    const note = { beat: von, ...vorgabe(host.typ(p, platz)) };
    if (zelle) return [{ befehl: 'maschine_noten_setzen', spur_id: s.id, slot, weg: [], dazu: [note] }];
    const neu = { name: `P${slot}`, farbe: slot - 1, art: 'midi', laenge_beats: 4, noten: [note] };   // name and colour as a copied pattern gets them
    return [{ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot, zelle: neu }];
  }, true);
  return a.code === 200 ? { ...a, j: { ...a.j, an } } : a;
}
