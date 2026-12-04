// Sample player, SFZ import and export, the pure part: the text parser (headers and inheritance, #define, #include, note names, Windows paths) and the writer.
// No file is touched here. Includes come from a callback of the caller (which keeps them inside the sample root); the samples are resolved and decoded in
// sfz_instrument.ts.
//
// Supported opcodes (everything else is counted as ignored, never an error):
//   sample, default_path (<control>), lokey, hikey, key, pitch_keycenter, lovel, hivel, tune, transpose, volume, pan, offset, end, loop_mode, loop_start, loop_end,
//   trigger (attack, release), seq_length, seq_position (round robin), group_label (velocity layer label), ampeg_attack, ampeg_decay, ampeg_sustain, ampeg_release
//   (read per region; the instrument takes the most common value for its envelope knobs), octave_offset, note_offset.
// Inheritance: <control> (default_path, octave_offset, note_offset) > <global> > <master> > <group> > <region>; a value of a lower header replaces the one above
// it (volume, pan, tune are not added up). A header resets the headers below it.

export type SfzHuelle = { attack?: number; decay?: number; sustain?: number; release?: number };

/** One region after inheritance. `tune` is in cents (tune + 100 x transpose), `volume` in dB, `pan` -1..1, `offset`/`end` in frames of the source file
 *  (`end` inclusive, as written), `loopStart`/`loopEnd` in frames of the source file (`loopEnd` inclusive, as written). `huelle` is as written: seconds, sustain in percent. */
export type SfzRegion = {
  sample: string; lokey: number; hikey: number; keycenter: number; lovel: number; hivel: number; tune: number; volume: number; pan: number;
  offset: number | null; end: number | null; loopMode: 'no_loop' | 'one_shot' | 'loop_continuous' | 'loop_sustain' | null; loopStart: number | null; loopEnd: number | null;
  art: 'attack' | 'release'; seqLength: number | null; seqPosition: number | null; label: string | null; huelle: SfzHuelle;
  /** The cross-fade values of a cypher-dj export (`cypherdj_*` opcodes): keys, velocity steps, seconds; absent when the file does not say. */
  blenden: { taste_blende?: number; vel_blende?: number; frei_halte?: number };
  /** The effective opcodes this reader does not use (names, or `name=value` for a supported opcode with a value it does not use). */
  unbenutzt: string[];
};
export type SfzErgebnis = {
  regionen: SfzRegion[];
  /** Opcodes and headers that were read but not used: `{opcode, anzahl}`, most frequent first (regions that have the opcode, inherited ones included; headers by count). */
  ignoriert: { opcode: string; anzahl: number }[];
  /** Regions that were left out: `no_sample`, `generator` (a `*sine`-like sample), `never_plays` (key or velocity range empty, hikey -1, end -1). */
  uebersprungen: { grund: string; anzahl: number }[];
  warnungen: string[];
};
/** An include: the text of the file and the folder it lives in (relative to whatever the caller resolves against). */
export type SfzInclude = { text: string; ordner: string };
export type SfzOptionen = { inkludiere?: (pfad: string, basis: string) => SfzInclude | null };

export const SFZ_TEXT_MAX = 8 * 1024 * 1024;
const INCLUDE_TIEFE = 8;
const REGIONEN_MAX = 20000;

const NOTE = /^([a-g])([#b]?)(-?\d{1,2})$/i;
const PC = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 } as const;
/** A key as the SFZ files write it: a number (-1 stays -1) or a name (`c4` is 60, `c#4`, `db4`, `c-1` is 0); `oktaveVersatz` is octave_offset. Null: not a key. */
export function noteVonName(s: string, oktaveVersatz = 0): number | null {
  const t = s.trim();
  if (/^-?\d+$/.test(t)) return Number(t);
  const m = NOTE.exec(t);
  if (!m) return null;
  return 12 * (Number(m[3]) + 1 + oktaveVersatz) + PC[m[1].toLowerCase() as keyof typeof PC] + (m[2] === '#' ? 1 : m[2].toLowerCase() === 'b' ? -1 : 0);
}

const ALIAS: Record<string, string> = { loopmode: 'loop_mode', loopstart: 'loop_start', loopend: 'loop_end' };
const SCHLUESSEL_STUFEN = ['control', 'global', 'master', 'group', 'region'] as const;
type Stufe = typeof SCHLUESSEL_STUFEN[number];
const STUFE_NR: Record<string, number> = { control: 0, global: 1, master: 2, group: 3, region: 4 };
const BENUTZT = new Set(['sample', 'default_path', 'lokey', 'hikey', 'key', 'pitch_keycenter', 'lovel', 'hivel', 'tune', 'transpose', 'volume', 'pan', 'offset', 'end',
  'loop_mode', 'loop_start', 'loop_end', 'trigger', 'seq_length', 'seq_position', 'group_label', 'ampeg_attack', 'ampeg_decay', 'ampeg_sustain', 'ampeg_release',
  'octave_offset', 'note_offset', 'cypherdj_taste_blende', 'cypherdj_vel_blende', 'cypherdj_frei_halte']);
const LOOP_MODI = new Set(['no_loop', 'one_shot', 'loop_continuous', 'loop_sustain']);

const entferneKommentare = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, '');

type Token = { art: 'kopf'; name: string } | { art: 'op'; name: string; wert: string };
const TOKEN = /<([A-Za-z_][A-Za-z0-9_]*)>|(?<=^|\s)([A-Za-z_][A-Za-z0-9_]{2,})=/g;
/** The headers and `opcode=value` pairs of one line. A value runs to the next opcode, header or the end of the line (so a sample name may hold spaces). */
function zerlege(zeile: string): Token[] {
  const treffer = [...zeile.matchAll(TOKEN)];
  const aus: Token[] = [];
  treffer.forEach((m, i) => {
    if (m[1] !== undefined) { aus.push({ art: 'kopf', name: m[1].toLowerCase() }); return; }
    const von = (m.index ?? 0) + m[0].length, bis = i + 1 < treffer.length ? (treffer[i + 1].index ?? zeile.length) : zeile.length;
    aus.push({ art: 'op', name: m[2].toLowerCase(), wert: zeile.slice(von, bis).trim() });
  });
  return aus;
}

/** Reads an SFZ text. Never throws on content: what cannot be used is counted in `ignoriert` / `uebersprungen` or said in `warnungen`. */
export function parseSfz(text: string, opt: SfzOptionen = {}): SfzErgebnis {
  const warnungen: string[] = [];
  const defines = new Map<string, string>();
  const zeilen: string[] = [];
  const lies = (t: string, tiefe: number, basis: string): void => {
    for (const roh of entferneKommentare(t).split(/\r\n|\r|\n/)) {
      let z = roh;
      const d = /^\s*#define\s+(\$[A-Za-z0-9_]+)\s*(.*?)\s*$/.exec(z);
      if (d) { defines.set(d[1], ersetze(d[2], defines)); continue; }
      const inc = /^\s*#include\s+"([^"]+)"/.exec(z);
      if (inc) {
        const pfad = inc[1].replace(/\\/g, '/');
        if (tiefe >= INCLUDE_TIEFE) { warnungen.push(`#include "${pfad}": nested too deep (more than ${INCLUDE_TIEFE} levels, a cycle?), not read`); continue; }
        const x = opt.inkludiere?.(pfad, basis) ?? null;
        if (x === null) { warnungen.push(`#include "${pfad}": file not found or not readable, skipped`); continue; }
        lies(x.text.length > SFZ_TEXT_MAX ? '' : x.text, tiefe + 1, x.ordner);
        continue;
      }
      if (/^\s*#/.test(z)) continue;   // other preprocessor lines (#ifdef ...) are not read
      z = ersetze(z, defines);
      if (z.trim() !== '') zeilen.push(z);
    }
  };
  lies(text.length > SFZ_TEXT_MAX ? '' : text, 0, '');

  const stufen: Record<string, string>[] = SCHLUESSEL_STUFEN.map(() => ({}));
  const ignZaehler = new Map<string, number>();
  const uebZaehler = new Map<string, number>();
  const hoch = (m: Map<string, number>, k: string): void => { m.set(k, (m.get(k) ?? 0) + 1); };
  let stufe: Stufe | null = null;
  let aktuelle: Record<string, string> | null = null;
  const regionenRoh: Record<string, string>[] = [];
  const fertig = (): void => { if (aktuelle !== null) { regionenRoh.push(aktuelle); aktuelle = null; } };
  for (const z of zeilen) {
    for (const t of zerlege(z)) {
      if (t.art === 'kopf') {
        fertig();
        if (t.name in STUFE_NR) {
          stufe = t.name as Stufe;
          for (let k = STUFE_NR[t.name]; k < stufen.length; k++) stufen[k] = {};
          if (t.name === 'region') aktuelle = Object.assign({}, ...stufen);   // what the headers above hold at this point; the region's own opcodes replace it
        } else { stufe = null; hoch(ignZaehler, `<${t.name}>`); }
        continue;
      }
      if (stufe === null) continue;   // opcodes of a header this reader does not know, or before any header
      const name = ALIAS[t.name] ?? t.name;
      if (stufe === 'control' && !BENUTZT.has(name)) { hoch(ignZaehler, name); continue; }   // set_cc, label_cc ...: counted once, they are not per region
      const ziel = stufe === 'region' ? aktuelle! : stufen[STUFE_NR[stufe]];
      if (name === 'key') { ziel.lokey = t.wert; ziel.hikey = t.wert; ziel.pitch_keycenter = t.wert; }   // the shorthand sets the three; a later one of the same level wins
      else ziel[name] = t.wert;
    }
  }
  fertig();

  const regionen: SfzRegion[] = [];
  if (regionenRoh.length > REGIONEN_MAX) warnungen.push(`more than ${REGIONEN_MAX} regions: only the first ${REGIONEN_MAX} are read`);
  for (const ops of regionenRoh.slice(0, REGIONEN_MAX)) {
    const r = baueRegion(ops);
    if (typeof r === 'string') { hoch(uebZaehler, r); continue; }
    regionen.push(r);
    for (const u of r.unbenutzt) hoch(ignZaehler, u);
  }
  return { regionen, ignoriert: sortiert(ignZaehler).map(([opcode, anzahl]) => ({ opcode, anzahl })), uebersprungen: sortiert(uebZaehler).map(([grund, anzahl]) => ({ grund, anzahl })), warnungen };
}

const sortiert = (m: Map<string, number>): [string, number][] => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));

/** `$NAME` replaced by its value, the longest name first (so `$KICKHI` is not read as `$KICK` + `HI`). */
function ersetze(z: string, defines: Map<string, string>): string {
  if (defines.size === 0 || !z.includes('$')) return z;
  let aus = z;
  for (const k of [...defines.keys()].sort((a, b) => b.length - a.length)) aus = aus.split(k).join(defines.get(k)!);
  return aus;
}

const zahl = (s: string | undefined): number | null => {
  if (s === undefined) return null;
  const x = Number.parseFloat(s);
  return Number.isFinite(x) && /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s.trim()) ? x : null;
};

/** One region from its effective opcodes, or the reason it is left out. */
function baueRegion(o: Record<string, string>): SfzRegion | string {
  const unbenutzt: string[] = [];
  const ungueltig = (n: string): void => { unbenutzt.push(`${n}=invalid`); };
  const num = (n: string): number | null => { const w = o[n]; if (w === undefined) return null; const x = zahl(w); if (x === null) ungueltig(n); return x; };
  const oktave = num('octave_offset') ?? 0, halbton = num('note_offset') ?? 0;
  const taste = (n: string, vorgabe: number): number => {
    const w = o[n];
    if (w === undefined) return vorgabe;
    const x = noteVonName(w, oktave);
    if (x === null) { ungueltig(n); return vorgabe; }
    return x < 0 ? x : x + halbton;   // -1 is "no key" and stays
  };
  const roh = (o.sample ?? '').trim().replace(/\\/g, '/');
  if (roh === '') return 'no_sample';
  if (roh.startsWith('*')) return 'generator';
  const dp = (o.default_path ?? '').trim().replace(/\\/g, '/');
  const sample = roh.startsWith('/') || /^[A-Za-z]:\//.test(roh) ? roh : `${dp}${dp !== '' && !dp.endsWith('/') ? '/' : ''}${roh}`;
  const lokey = taste('lokey', 0), hikey = taste('hikey', 127), keycenter = taste('pitch_keycenter', 60);
  const lovel = Math.max(1, Math.min(127, Math.round(num('lovel') ?? 0))), hivel = Math.min(127, Math.round(num('hivel') ?? 127));
  const end = num('end');
  if (hikey < 0 || lokey > hikey || hivel < lovel || (end !== null && end < 0)) return 'never_plays';
  const modus = o.loop_mode;
  let loopMode: SfzRegion['loopMode'] = null;
  if (modus !== undefined) { if (LOOP_MODI.has(modus)) loopMode = modus as SfzRegion['loopMode']; else unbenutzt.push(`loop_mode=${modus}`); }
  const trigger = o.trigger ?? 'attack';
  let art: SfzRegion['art'] = 'attack';
  if (trigger === 'release' || trigger === 'release_key') art = 'release';
  else if (trigger !== 'attack') unbenutzt.push(`trigger=${trigger}`);
  const huelle: SfzHuelle = {};
  for (const [n, k] of [['ampeg_attack', 'attack'], ['ampeg_decay', 'decay'], ['ampeg_sustain', 'sustain'], ['ampeg_release', 'release']] as const) {
    const x = num(n);
    if (x !== null) huelle[k] = x;
  }
  const pan = num('pan');
  const blenden: SfzRegion['blenden'] = {};
  for (const [n, k] of [['cypherdj_taste_blende', 'taste_blende'], ['cypherdj_vel_blende', 'vel_blende'], ['cypherdj_frei_halte', 'frei_halte']] as const) {
    const x = num(n);
    if (x !== null) blenden[k] = x;
  }
  const r: SfzRegion = {
    sample, lokey: Math.max(0, lokey), hikey: Math.min(127, hikey), keycenter, lovel, hivel,
    tune: (num('tune') ?? 0) + 100 * (num('transpose') ?? 0), volume: num('volume') ?? 0, pan: pan === null ? 0 : Math.max(-100, Math.min(100, pan)) / 100,
    offset: num('offset'), end, loopMode, loopStart: num('loop_start'), loopEnd: num('loop_end'), art,
    seqLength: num('seq_length'), seqPosition: num('seq_position'), label: o.group_label?.trim() || null, huelle, blenden, unbenutzt,
  };
  for (const n of Object.keys(o)) if (!BENUTZT.has(n)) unbenutzt.push(n);
  return r;
}

// ---- the writer ----

/** What the writer needs of a zone. `sample` is the path of its file relative to the .sfz, `laenge` the frames of the file, `loop` the loop in frames of that file
 *  (`[start, end)`, end exclusive), the key and velocity ranges and the root as the instrument store holds them. */
export type SfzZone = { sample: string; lo: number; hi: number; vlo: number; vhi: number; grund: number; gain_db: number; pan: number; laenge: number;
  loop?: [number, number]; lage?: string; art?: 'release' };
/** The envelope of the instrument as the store holds it: milliseconds, sustain 0..1 (the Attack, Decay, Sustain and Release knobs). */
export type Huelle = { attack_ms?: number; decay_ms?: number; sustain?: number; release_ms?: number };

const fmt = (x: number): string => String(Math.round(x * 1e6) / 1e6);

/** The text of a valid .sfz for zones whose samples lie next to it (relative paths, forward slashes). Round robin cells (zones with the same ranges and kind)
 *  get seq_length / seq_position in table order; every region says its loop mode explicitly, so a file with loop points of its own cannot change it. */
export function schreibeSfz(zonen: SfzZone[], opt: { name: string; huelle?: Huelle; blenden?: { taste_blende: number; vel_blende: number; frei_halte: number } }): string {
  const zeilen: string[] = [`// ${opt.name.replace(/[\r\n]+/g, ' ')}`, '// SFZ export of a cypher-dj instrument', '<control>', '<global>'];
  const h = opt.huelle;
  if (h) {
    if (h.attack_ms !== undefined) zeilen.push(`ampeg_attack=${fmt(h.attack_ms / 1000)}`);
    if (h.decay_ms !== undefined) zeilen.push(`ampeg_decay=${fmt(h.decay_ms / 1000)}`);
    if (h.sustain !== undefined) zeilen.push(`ampeg_sustain=${fmt(h.sustain * 100)}`);
    if (h.release_ms !== undefined) zeilen.push(`ampeg_release=${fmt(h.release_ms / 1000)}`);
  }
  // the cross-fades of the engine are one value for the whole instrument: written as opcodes of this program (other players ignore unknown opcodes), read back on import
  const b = opt.blenden;
  if (b) {
    if (b.taste_blende > 0) zeilen.push(`cypherdj_taste_blende=${fmt(b.taste_blende)}`);
    if (b.vel_blende > 0) zeilen.push(`cypherdj_vel_blende=${fmt(b.vel_blende)}`);
    if (b.frei_halte > 0) zeilen.push(`cypherdj_frei_halte=${fmt(b.frei_halte)}`);
  }
  const zelle = (z: SfzZone): string => `${z.art ?? 'a'}|${z.lo}|${z.hi}|${z.vlo}|${z.vhi}`;
  const groesse = new Map<string, number>(), lauf = new Map<string, number>();
  for (const z of zonen) groesse.set(zelle(z), (groesse.get(zelle(z)) ?? 0) + 1);
  for (const z of zonen) {
    const kc = Math.round(z.grund), tune = Math.round((kc - z.grund) * 100 * 1e4) / 1e4;
    const k = zelle(z), n = groesse.get(k)!, pos = (lauf.get(k) ?? 0) + 1;
    lauf.set(k, pos);
    const p = [`<region> sample=${z.sample.replace(/\\/g, '/')}`, `lokey=${z.lo}`, `hikey=${z.hi}`, `pitch_keycenter=${kc}`, `lovel=${z.vlo}`, `hivel=${z.vhi}`];
    if (tune !== 0) p.push(`tune=${fmt(tune)}`);
    if (z.gain_db !== 0) p.push(`volume=${fmt(z.gain_db)}`);
    if (z.pan !== 0) p.push(`pan=${fmt(z.pan * 100)}`);
    if (z.art === 'release') p.push('trigger=release');
    else if (z.loop) p.push('loop_mode=loop_continuous', `loop_start=${z.loop[0]}`, `loop_end=${z.loop[1] - 1}`);
    else p.push('loop_mode=no_loop');
    if (n > 1) p.push(`seq_length=${n}`, `seq_position=${pos}`);
    if (z.lage !== undefined) p.push(`group_label=${z.lage}`);
    zeilen.push(p.join(' '));
  }
  return `${zeilen.join('\n')}\n`;
}
