// Slot list rules of the modulation matrix (format baukasten/3), pure: no file, no graph folder. Shared by the graph file side (modulation.ts),
// the project model (a bk track's own `geraet.modulation`) and the presets. The engine (modular_dsp, modmatrix.rs) stays the last word.
export const MOD_MAX_SLOTS = 64;
export const MOD_REGLER = 64;
export const MOD_FORMAT = 'baukasten/3';

const POLARITAET = ['bipolar', 'unipolar', 'invertiert'];
const KURVE = ['linear', 'exp', 'log', 's'];
const EBENE = ['stimme', 'szene'];
const RATE = ['block', 'audio'];
const FELDER = ['quelle', 'ziel', 'tiefe', 'polaritaet', 'via', 'via_tiefe', 'kurve', 'glatt', 'ebene', 'rate', 'bypass'];
const NOTE_QUELLEN = ['note.velocity', 'note.gate', 'note.hz'];
// Bar-locked source takt:<beats>[:form] (modmatrix.rs TAKT_FORMEN / TAKT_MAX): a plain decimal above 0 up to 256, no sign, exponent or bare dot.
export const TAKT_FORMEN = ['sinus', 'dreieck', 'saege', 'quadrat'];
export const TAKT_MAX = 256;
const TAKT_HILFE = `a takt source is takt:<beats>[:${TAKT_FORMEN.join('|')}] with beats above 0 up to ${TAKT_MAX}`;
const taktOk = (v: string): boolean => {
  const m = /^takt:(\d+(?:\.\d+)?)(?::([a-z]+))?$/.exec(v);
  const beats = m ? Math.fround(Number(m[1])) : 0;   // the engine parses an f32: a value that rounds to 0 is refused, one that rounds to 256 is fine
  return !!m && beats > 0 && beats <= TAKT_MAX && (m[2] === undefined || TAKT_FORMEN.includes(m[2]));
};

export interface ModSlot {
  quelle: string; ziel: string; tiefe: number; polaritaet?: string; via?: string; via_tiefe?: number; kurve?: string; glatt?: number;
  ebene?: string; rate?: string; bypass?: number;
}

const zahl = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** First problem of a slot list as `slots[i].feld: reason`, or null. Block names are checked against the graph's nodes (`null`: the graph is not at hand, only the shape is checked). */
export function modulationFehler(slots: unknown, knotenIds: ReadonlySet<string> | null): string | null {
  if (!Array.isArray(slots)) return 'slots must be a list';
  if (slots.length > MOD_MAX_SLOTS) return `slots: ${slots.length} slots, at most ${MOD_MAX_SLOTS}`;
  for (const [i, s] of slots.entries()) {
    const wo = `slots[${i}]`;
    if (typeof s !== 'object' || s === null || Array.isArray(s)) return `${wo}: must be an object`;
    const o = s as Record<string, unknown>;
    for (const k of Object.keys(o)) if (!FELDER.includes(k)) return `${wo}.${k}: unknown field (fields: ${FELDER.join(', ')})`;
    const quelle = (feld: string, v: unknown): string | null => {
      if (typeof v !== 'string' || v === '') return `${wo}.${feld}: a non-empty string expected`;
      const m = /^regler:k([1-9][0-9]?)$/.exec(v);
      if (v.startsWith('regler:')) return m && Number(m[1]) <= MOD_REGLER ? null : `${wo}.${feld}: '${v}': a macro source is regler:k1..regler:k${MOD_REGLER}`;
      if (NOTE_QUELLEN.includes(v)) return null;
      if (v.startsWith('takt:')) return taktOk(v) ? null : `${wo}.${feld}: '${v}': ${TAKT_HILFE}`;
      const [blk, port] = v.split('.');
      if (!port || v.split('.').length !== 2) return `${wo}.${feld}: '${v}': expected block.port, regler:kN, takt:<beats>, note.velocity, note.gate or note.hz`;
      return !knotenIds || knotenIds.has(blk) ? null : `${wo}.${feld}: '${v}': unknown block '${blk}'`;
    };
    let f = quelle('quelle', o.quelle);
    if (f) return f;
    if (typeof o.ziel !== 'string' || o.ziel.split('.').length !== 2 || o.ziel.startsWith('.') || o.ziel.endsWith('.')) return `${wo}.ziel: expected block.port`;
    if (knotenIds && !knotenIds.has(o.ziel.split('.')[0])) return `${wo}.ziel: '${o.ziel}': unknown block '${o.ziel.split('.')[0]}'`;
    if (!zahl(o.tiefe) || o.tiefe < -1 || o.tiefe > 1) return `${wo}.tiefe: a number from -1 to 1 expected`;
    if (o.polaritaet !== undefined && !POLARITAET.includes(o.polaritaet as string)) return `${wo}.polaritaet: ${POLARITAET.join(', ')}`;
    if (o.kurve !== undefined && !KURVE.includes(o.kurve as string)) return `${wo}.kurve: ${KURVE.join(', ')}`;
    if (o.ebene !== undefined && !EBENE.includes(o.ebene as string)) return `${wo}.ebene: ${EBENE.join(', ')}`;
    if (o.rate !== undefined && !RATE.includes(o.rate as string)) return `${wo}.rate: ${RATE.join(', ')}`;
    // two rules the engine enforces at load that need no port table (modmatrix.rs): audio rate is per voice, and a voice source has no value on a scene slot
    if (o.rate === 'audio' && o.ebene === 'szene') return `${wo}.rate: rate audio cannot be combined with ebene szene (audio rate runs per voice)`;
    if (o.ebene === 'szene' && NOTE_QUELLEN.includes(o.quelle as string)) return `${wo}.quelle: '${o.quelle}' is a voice source and cannot drive an ebene szene slot`;
    if (o.via !== undefined && (f = quelle('via', o.via))) return f;
    if (o.via_tiefe !== undefined && (!zahl(o.via_tiefe) || o.via_tiefe < 0 || o.via_tiefe > 1)) return `${wo}.via_tiefe: a number from 0 to 1 expected`;
    if (o.via_tiefe !== undefined && o.via === undefined) return `${wo}.via_tiefe: via_tiefe needs via`;
    if (o.glatt !== undefined && (!zahl(o.glatt) || o.glatt < 0 || o.glatt > 100)) return `${wo}.glatt: 0..100 ms expected`;
    if (o.bypass !== undefined && o.bypass !== 0 && o.bypass !== 1) return `${wo}.bypass: 0 or 1 expected`;
  }
  return null;
}

