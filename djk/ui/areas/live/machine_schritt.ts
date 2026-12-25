// POST /maschine/schritt {platz, spur, slot, schritt, an?, ton?} (MK2 groovebox task 5): toggle one step of a machine cell. Step s (counted from 1)
// covers the beats [(s-1)*sb, s*sb) with sb the step rate of the cell (a quarter beat unless the cell says otherwise). On adds one note with the type
// default; off removes every note whose beat falls in the step. With `ton` (0..127) only the note of that pitch is toggled and the other notes of the
// step stay: one drum of a kit, one note of a chord, one slice of a break. An empty slot gets a new 4-beat cell when a step goes on; going off there
// writes nothing. The write is a note diff (maschine_noten_setzen) or a cell write (maschine_zelle_setzen).
import { schrittBeats, zellenSchritte } from '../../project/machine_direction.ts';
import { MASCHINEN_ZELLEN, type Maschine } from '../../project/model.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { NotenHost, PlatzNr, Quelle } from './machine_notes.ts';
import { platzVon } from './machine_arg.ts';
import { faceOf, trigPitch } from './machine_face.ts';
import type { KlangOrdner } from '../../sampler/bar_sound.ts';

export interface SchrittHost extends NotenHost {
  typ(p: Parameters<NotenHost['maschineDa']>[0], platz: PlatzNr): Maschine['typ'];
  ordner?(): KlangOrdner;
}

const FELDER = ['platz', 'spur', 'slot', 'schritt', 'an', 'ton'];
const SCHRITT_MAX = 128;   // 32 beats of 16ths, the longest cell
const EPS = 1e-9;
const ungueltig = (text: string): never => { throw new ProjFehler(400, 'argument_ungueltig', { text }); };
function ganz(d: Record<string, unknown>, k: string, bis: number): number {
  const v = d[k];
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 1 || v > bis) return ungueltig(`${k}: integer 1..${bis} expected`);
  return v;
}
// the default note of a new step (pitch 36 for the RB-338 and the bass profiles, 60 otherwise): what the page's step entry writes (bar_model.js TRIG_VORGABE,
// rb_schritte.js)
// the note length is relative to the step of the cell (`sb`): half a step on the RB-338 (its gate), a whole step on TAKT and LOWLINE; 0.125 / 0.25 at 1/16.
// The RAWLINE keeps its fixed 0.25 on every step rate (its patterns sound as before: 50 percent of a 1/8 step, more than the step at 1/32).
const vorgabe = (typ: Maschine['typ'], sb: number) => ({ ton: typ === 'rb338' || typ === 'lowline' || typ === 'rawline' ? 36 : 60, vel: 100,
  laenge: typ === 'rawline' ? 0.25 : typ === 'rb338' ? sb / 2 : sb });

export async function schrittRoute(d: Record<string, unknown>, host: SchrittHost, quelle: Quelle): Promise<Antwort> {
  for (const k of Object.keys(d)) if (!FELDER.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { detail: k });
  const platz = platzVon(d), spur = ganz(d, 'spur', MASCHINEN_ZELLEN), slot = ganz(d, 'slot', MASCHINEN_ZELLEN);
  const schritt = ganz(d, 'schritt', SCHRITT_MAX);
  if (d.an !== undefined && typeof d.an !== 'boolean') ungueltig('an: true or false expected');
  const ton = d.ton === undefined ? undefined : d.ton;
  if (ton !== undefined && !(typeof ton === 'number' && Number.isInteger(ton) && ton >= 0 && ton <= 127)) ungueltig('ton: integer 0..127 expected');
  host.ki(quelle);
  host.brauchLive();
  let an = false;
  const a = await host.schreibe(platz, quelle, 'Toggle step', (p) => {
    const e = host.maschineDa(p, platz);
    if (spur > e.spuren.length) return ungueltig(`spur: this machine has ${e.spuren.length} track(s)`);
    const s = e.spuren[spur - 1];
    const zelle = s.mzellen?.[slot - 1] ?? null;
    const sb = zelle ? schrittBeats(zelle) : 0.25;   // the step rate of the cell (RAWLINE task 16)
    const von = (schritt - 1) * sb, bis = schritt * sb;
    if (zelle && schritt > zellenSchritte(zelle)) return ungueltig(`schritt: this cell has ${zellenSchritte(zelle)} steps`);
    if (!zelle && schritt > 16) return ungueltig('schritt: a new cell has 16 steps');
    const drin = (zelle?.noten ?? []).filter((n) => n.beat >= von - EPS && n.beat < bis - EPS && (ton === undefined || n.ton === ton));
    an = d.an ?? drin.length === 0;
    if (!an) {
      if (drin.length === 0) return [];
      return [{ befehl: 'maschine_noten_setzen', spur_id: s.id, slot, weg: drin.map((n) => n.id), dazu: [] }];
    }
    if (drin.length > 0) return [];
    const typ = host.typ(p, platz), basis = vorgabe(typ, sb);
    // a new step on a drum kit is its kick, on a break track the slice of its place, not the pitch 60 (which a 909 plays as the ride)
    const note = { beat: von, ...basis, ton: (ton as number | undefined) ?? (basis.ton === 60 ? trigPitch(faceOf(typ, s, host.ordner?.()), schritt - 1) : basis.ton) };
    if (zelle) return [{ befehl: 'maschine_noten_setzen', spur_id: s.id, slot, weg: [], dazu: [note] }];
    const neu = { name: `P${slot}`, farbe: slot - 1, art: 'midi', laenge_beats: 4, noten: [note] };   // name and colour as a copied pattern gets them
    return [{ befehl: 'maschine_zelle_setzen', spur_id: s.id, slot, zelle: neu }];
  }, true);
  return a.code === 200 ? { ...a, j: { ...a.j, an } } : a;
}
