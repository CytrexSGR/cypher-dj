// Pattern swarm, task T1: the pure model. Voices on a 16-step bar react to each other like birds in a flock:
//   separation: do not strike where others strike (the other voices and every foreign onset),
//   alignment:  keep the metric relation to the leader that the home pattern has,
//   home:       stay near the pattern the voice started from (limit `ferne`, in moved hits).
// Every generation each voice makes at most `unruhe` small moves (shift a hit, drop one, add one). A hit that just arrived
// renders as a ghost note. No I/O, no Math.random, no clock: the only randomness is `zufall(seed, generation, name)`.
// Reference: the prototype schwarm.py (scoring and move set); the deviations are named in the plan.
export const N = 16;
export const TEMPERATUR = 0.55;

export type Zug = { art: 'schieb' | 'weg' | 'dazu'; von: number; nach: number };   // steps 0..15
export type Ton = string | number;                                                // note name or MIDI number, as given
export type StimmeEingabe = { name: string; strom: number; heim: string; note?: Ton; toene?: Ton[];
  dichte?: number; ferne?: number; unruhe?: number; meidet_fuehrer?: boolean;
  tonweite?: number; tonvorrat?: number[] };   // slice B: how many scale degrees the tones may wander; a closed set of degrees (bass)
export type Tonart = { wurzel: number; leiter: number[] };   // root pitch class 0..11 and the seven scale offsets
export type StimmeZustand = { name: string; strom: number; heim: boolean[]; jetzt: boolean[];
  ton: (Ton | null)[];          // length 16, the tone of the hit on each step (null where no hit)
  heimTon: (Ton | null)[];      // the tones of home
  dichte: number; ferne: number; unruhe: number; meidetFuehrer: boolean;
  tabu: Zug[]; neu: number[]; profil: number[] | null;
  // slice B (absent or tonweite 0: fixed tones as in slice A)
  tonweite?: number; tonvorrat?: number[];
  basis?: number;                       // MIDI note of degree 0
  grad?: (number | null)[];             // length 16, scale degree of the hit on each step
  heimGrad?: (number | null)[];         // degrees of home
  tabuTon?: { i: number; d: number }[] };
export type SchwarmZustand = { seed: number; generation: number; stimmen: StimmeZustand[]; tonart?: Tonart };
export type Umgebung = { fuehrer: boolean[] | null;   // null = silent leader: alignment off
  fremd: number[];                                     // onsets per step of every stream the swarm does not own
  pausiert?: ReadonlySet<string>;                      // voice names that do not move this generation
  akkord?: number[];                                   // pitch classes of the chord that sounds; absent = the tonic triad
  weicht?: boolean };                                  // the knob swarm: a taken step weighs more than home, so a voice leaves it
export type Abweisung = { fehler: 'raster_ungueltig' | 'zu_viele_stimmen' | 'stimme_unbekannt' | 'tonart_ungueltig'; text: string; stimme?: string };

const MAX_STIMMEN = 8;
const STANDARD_NOTE: Ton = 'c3';
const treffer = (m: boolean[]): number => m.reduce((n, b) => n + (b ? 1 : 0), 0);

// 16 characters of x and . (spaces ignored), else null
export function raster(s: string): boolean[] | null {
  const t = s.replace(/ /g, '');
  if (t.length !== N || !/^[x.]+$/.test(t)) return null;
  return [...t].map((c) => c === 'x');
}
export function rasterText(m: boolean[]): string { return m.map((b) => (b ? 'x' : '.')).join(''); }

// Half the Hamming distance: one shifted hit counts 1
export function abstand(a: boolean[], b: boolean[]): number {
  let n = 0;
  for (let i = 0; i < N; i++) if (a[i] !== b[i]) n++;
  return n / 2;
}

// Steps since the last leader onset (0 when the leader is silent)
export function lag(i: number, fuehrer: boolean[]): number {
  for (let k = 0; k < N; k++) if (fuehrer[((i - k) % N + N) % N]) return k;
  return 0;
}

// How often the home pattern strikes k steps after a leader hit (k = 0..15)
export function lagProfil(heim: boolean[], fuehrer: boolean[]): number[] {
  const prof = new Array<number>(N).fill(0);
  const hits = heim.flatMap((b, i) => (b ? [i] : []));
  if (hits.length === 0 || !fuehrer.some(Boolean)) return prof;
  for (const i of hits) prof[lag(i, fuehrer)] += 1 / hits.length;
  return prof;
}

// mulberry32 over an FNV-1a hash of `${seed}:${generation}:${name}`
export function zufall(seed: number, generation: number, name: string): () => number {
  let h = 0x811c9dc5;
  for (const c of new TextEncoder().encode(`${seed}:${generation}:${name}`)) { h ^= c; h = Math.imul(h, 0x01000193); }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 2 ** 32;
  };
}

const ablehnen = (fehler: Abweisung['fehler'], text: string, stimme?: string): Abweisung =>
  stimme === undefined ? { fehler, text } : { fehler, text, stimme };

const MOLL = [0, 2, 3, 5, 7, 8, 10], DUR = [0, 2, 4, 5, 7, 9, 11];
const NOTEN: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const mod = (a: number, n: number): number => ((a % n) + n) % n;

// "F:minor", "C:major", "f#:minor", "Bb:major" (case does not matter), else null
export function leseTonart(t: unknown): Tonart | null {
  if (typeof t !== 'string') return null;
  const m = /^([a-gA-G])([#b]?):(major|minor)$/i.exec(t.trim());
  if (!m) return null;
  const acc = m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0;
  return { wurzel: mod(NOTEN[m[1].toLowerCase()] + acc, 12), leiter: m[3].toLowerCase() === 'minor' ? [...MOLL] : [...DUR] };
}

// A note name ("f#2", "eb1", Strudel: c3 = MIDI 48) or a MIDI number as MIDI number, else null
export function tonMidi(t: Ton): number | null {
  if (typeof t === 'number') return Number.isFinite(t) ? Math.round(t) : null;
  const m = /^([a-gA-G])([#bs]*)(-?\d+)$/.exec(t.trim());
  if (m) {
    let acc = 0;
    for (const c of m[2]) acc += c === '#' || c === 's' ? 1 : -1;
    return (Number(m[3]) + 1) * 12 + NOTEN[m[1].toLowerCase()] + acc;
  }
  return /^-?\d+$/.test(t.trim()) ? Number(t.trim()) : null;
}

// MIDI note of a scale degree, degree 0 sitting on `basis`
export function gradMidi(d: number, basis: number, leiter: number[]): number {
  return basis + 12 * Math.floor(d / 7) + leiter[mod(d, 7)] - leiter[0];
}

// The degree whose note is nearest to `m` (tie: the lower)
function gradVon(m: number, basis: number, leiter: number[]): number {
  let best = 0, bd = Infinity;
  for (let d = -21; d <= 35; d++) {
    const x = Math.abs(gradMidi(d, basis, leiter) - m);
    if (x < bd) { bd = x; best = d; }
  }
  return best;
}

const ersterTreffer = (m: boolean[]): number => m.findIndex(Boolean);
const mitBassRegel = (s: StimmeZustand): boolean => s.meidetFuehrer || (s.tonvorrat !== undefined && s.tonvorrat.length > 0);
const tonAktiv = (s: StimmeZustand, art: Tonart | undefined): boolean => art !== undefined && (s.tonweite ?? 0) > 0 && s.grad !== undefined;

// Tones as MIDI per hit in step order (slice B voices with tonweite above 0), else null
export function toeneMidi(z: SchwarmZustand, s: StimmeZustand): number[] | null {
  if (!z.tonart || !tonAktiv(s, z.tonart) || s.basis === undefined) return null;
  const out: number[] = [];
  for (let i = 0; i < N; i++) if (s.jetzt[i] && s.grad![i] !== null) out.push(gradMidi(s.grad![i] as number, s.basis, z.tonart.leiter));
  return out;
}

// The tone column of a voice follows its degrees (MIDI numbers)
function ausGrad(s: StimmeZustand, art: Tonart): void {
  if (s.basis === undefined || !s.grad) return;
  for (let i = 0; i < N; i++) s.ton[i] = s.jetzt[i] && s.grad[i] !== null ? gradMidi(s.grad[i] as number, s.basis, art.leiter) : null;
}

export function neuerSchwarm(seed: number, stimmen: StimmeEingabe[], tonartText?: string): SchwarmZustand | Abweisung {
  let tonart: Tonart | undefined;
  if (tonartText !== undefined) {
    const t = leseTonart(tonartText);
    if (!t) return ablehnen('tonart_ungueltig', `tonart ${JSON.stringify(tonartText)} is not usable: write a root and a mode like "F:minor" or "C:major"`);
    tonart = t;
  }
  if (!Array.isArray(stimmen) || stimmen.length < 1 || stimmen.length > MAX_STIMMEN) {
    return ablehnen('zu_viele_stimmen', `voices: 1 to ${MAX_STIMMEN} voices expected, got ${Array.isArray(stimmen) ? stimmen.length : 0}`);
  }
  const namen = new Set<string>();
  const aus: StimmeZustand[] = [];
  for (const e of stimmen) {
    if (namen.has(e.name)) return ablehnen('raster_ungueltig', `voice ${e.name}: name used twice, give every voice its own name`, e.name);
    namen.add(e.name);
    const heim = raster(e.heim);
    if (!heim) return ablehnen('raster_ungueltig', `voice ${e.name}: heim must be 16 characters of x and .`, e.name);
    const hits = treffer(heim);
    if (e.toene !== undefined && e.toene.length !== hits) {
      return ablehnen('raster_ungueltig', `voice ${e.name}: toene needs one tone per home hit (${hits}), got ${e.toene.length}`, e.name);
    }
    const note = e.note ?? STANDARD_NOTE;
    let k = 0;
    const ton = heim.map((b) => (b ? (e.toene ? e.toene[k++] : note) : null));
    const unruhe = Math.max(0, Math.min(3, Math.round(e.unruhe ?? 1)));
    const st: StimmeZustand = { name: e.name, strom: e.strom, heim, jetzt: [...heim], ton, heimTon: [...ton],
      dichte: e.dichte ?? hits, ferne: e.ferne ?? 3, unruhe, meidetFuehrer: e.meidet_fuehrer === true,
      tabu: [], neu: [], profil: null };
    if (tonart) {
      const tw = Math.max(0, Math.min(7, Math.round(e.tonweite ?? 0)));
      const midis = ton.map((t) => (t === null ? null : tonMidi(t)));
      const alle = !midis.some((m, i) => ton[i] !== null && m === null);
      if (tw > 0 && !alle) return ablehnen('raster_ungueltig', `voice ${e.name}: tonweite needs tones that are note names like f2 or MIDI numbers`, e.name);
      const erster = midis.find((m) => m !== null);
      if (alle && erster !== undefined && erster !== null) {
        // degree 0 = the tonic nearest to the first given tone
        let basis = erster - mod(erster - tonart.wurzel, 12);
        if (erster - basis > 6) basis += 12;
        st.basis = basis;
        st.grad = midis.map((m) => (m === null ? null : gradVon(m, basis, tonart.leiter)));
        if (tw > 0) {
          st.tonweite = tw;
          if (e.tonvorrat !== undefined) st.tonvorrat = [...e.tonvorrat];
          if (mitBassRegel(st)) { const f = ersterTreffer(heim); if (f >= 0) st.grad[f] = 0; }
          st.heimGrad = [...st.grad];
          st.tabuTon = [];
          ausGrad(st, tonart);
          st.heimTon = [...st.ton];
        } else {
          st.heimGrad = [...st.grad];
        }
      }
    }
    aus.push(st);
  }
  return { seed, generation: 1, stimmen: aus, ...(tonart ? { tonart } : {}) };
}

const kopie = (s: StimmeZustand): StimmeZustand => ({ ...s, heim: [...s.heim], jetzt: [...s.jetzt], ton: [...s.ton],
  heimTon: [...s.heimTon], tabu: s.tabu.map((z) => ({ ...z })), neu: [...s.neu], profil: s.profil ? [...s.profil] : null,
  ...(s.tonvorrat ? { tonvorrat: [...s.tonvorrat] } : {}), ...(s.grad ? { grad: [...s.grad] } : {}),
  ...(s.heimGrad ? { heimGrad: [...s.heimGrad] } : {}), ...(s.tabuTon ? { tabuTon: s.tabuTon.map((t) => ({ ...t })) } : {}) });

// Score of a candidate raster for voice `s` (schwarm.py Stimme.wert; separation weights per deviation 2 of the plan)
function wert(s: StimmeZustand, muster: boolean[], andere: StimmeZustand[], u: Umgebung): number {
  let w = 0;
  for (let i = 0; i < N; i++) {
    if (!muster[i]) continue;
    if (s.heim[i]) w += 1.2;                                                       // home
    if (u.fuehrer && s.profil) w += 2.0 * s.profil[lag(i, u.fuehrer)];             // alignment
    for (const o of andere) if (o.jetzt[i]) w -= 0.6;                              // separation: other voices
    w -= (u.weicht ? 2.0 : 0.5) * Math.min(3, u.fremd[i] ?? 0);                    // separation: foreign onsets
    if (i > 0 && muster[i - 1] && muster[(i + 1) % N]) w -= 0.4;                   // no clumps of three
  }
  return w - 0.9 * Math.abs(treffer(muster) - s.dichte);                           // density pull
}

// With `heim` (a voice farther from home than allowed): also the jumps of a stray hit straight onto an empty home step
function* zuege(m: boolean[], verboten: Set<number>, heim: boolean[] | null = null): Generator<[Zug, boolean[]]> {
  if (heim) {
    for (let i = 0; i < N; i++) {
      if (!m[i] || heim[i]) continue;
      for (let j = 0; j < N; j++) {
        if (heim[j] && !m[j] && !verboten.has(j)) { const z = [...m]; z[i] = false; z[j] = true; yield [{ art: 'schieb', von: i, nach: j }, z]; }
      }
    }
  }
  for (let i = 0; i < N; i++) {
    if (m[i]) {
      for (const d of [-2, -1, 1, 2]) {
        const j = ((i + d) % N + N) % N;
        if (!m[j] && !verboten.has(j)) { const z = [...m]; z[i] = false; z[j] = true; yield [{ art: 'schieb', von: i, nach: j }, z]; }
      }
      const z = [...m]; z[i] = false; yield [{ art: 'weg', von: i, nach: i }, z];
    } else if (!verboten.has(i)) {
      const z = [...m]; z[i] = true; yield [{ art: 'dazu', von: i, nach: i }, z];
    }
  }
}

const gleich = (a: Zug, b: Zug) => a.art === b.art && a.von === b.von && a.nach === b.nach;

// The tone of the hit nearest to step i (circular distance, tie: the earlier step); falls back to home tones, then the default
function naechsterTon(s: StimmeZustand, i: number): Ton {
  let best = -1, bd = N + 1;
  for (let j = 0; j < N; j++) {
    if (!s.jetzt[j] || s.ton[j] === null) continue;
    const d = Math.min((i - j + N) % N, (j - i + N) % N);
    if (d < bd) { bd = d; best = j; }
  }
  if (best >= 0) return s.ton[best] as Ton;
  return s.heimTon.find((t) => t !== null) ?? STANDARD_NOTE;
}

function naechsterGrad(s: StimmeZustand, i: number): number | null {
  let best = -1, bd = N + 1;
  for (let j = 0; j < N; j++) {
    if (!s.jetzt[j] || s.grad![j] === null) continue;
    const d = Math.min((i - j + N) % N, (j - i + N) % N);
    if (d < bd) { bd = d; best = j; }
  }
  if (best >= 0) return s.grad![best];
  return s.heimGrad?.find((g) => g !== null) ?? 0;
}

function wende(s: StimmeZustand, zug: Zug, z: boolean[]): void {
  if (s.grad) {   // the degrees follow the hit like the tone does
    if (zug.art === 'schieb') { s.grad[zug.nach] = s.grad[zug.von]; s.grad[zug.von] = null; }
    else if (zug.art === 'weg') s.grad[zug.von] = null;
    else s.grad[zug.nach] = naechsterGrad(s, zug.nach);
  }
  if (zug.art === 'schieb') {
    s.ton[zug.nach] = s.ton[zug.von]; s.ton[zug.von] = null;
    s.neu = s.neu.filter((x) => x !== zug.von); s.neu.push(zug.nach);
  } else if (zug.art === 'weg') {
    s.ton[zug.von] = null; s.neu = s.neu.filter((x) => x !== zug.von);
  } else {
    s.ton[zug.nach] = naechsterTon(s, zug.nach); s.neu.push(zug.nach);
  }
  s.jetzt = z;
  s.neu.sort((a, b) => a - b);
}

// ---------- tones (ton.py Tonlinie.wert / schritt) ----------

const heimGradBei = (s: StimmeZustand, i: number): number => {
  let best = -1, bd = N + 1;
  for (let j = 0; j < N; j++) {
    if (s.heimGrad![j] === null) continue;
    const d = Math.min(mod(i - j, N), mod(j - i, N));
    if (d < bd) { bd = d; best = j; }
  }
  return best >= 0 ? (s.heimGrad![best] as number) : 0;
};

function istAkkordton(d: number, s: StimmeZustand, art: Tonart, akkord?: number[]): boolean {
  if (akkord && akkord.length > 0) return akkord.includes(mod(gradMidi(d, s.basis as number, art.leiter), 12));
  return [0, 2, 4].includes(mod(d, 7));
}

function tonWert(s: StimmeZustand, ton: (number | null)[], andere: StimmeZustand[], art: Tonart, akkord?: number[]): number {
  let w = 0, vor: number | null = null, anz = 0;
  const grade = new Set<number>();
  for (let i = 0; i < N; i++) {
    const d = ton[i];
    if (!s.jetzt[i] || d === null) continue;
    anz++; grade.add(d);
    w -= 0.5 * Math.abs(d - heimGradBei(s, i));                                   // home
    const stark = i % 4 === 0 ? 1.0 : (i % 2 === 0 ? 0.6 : 0.25);
    w += stark * (istAkkordton(d, s, art, akkord) ? 0.9 : -0.3);                  // alignment
    if (vor !== null) w -= 0.3 * Math.max(0, Math.abs(d - vor) - 2);              // no wide leaps
    vor = d;
    const mein = gradMidi(d, s.basis as number, art.leiter);
    for (const o of andere) {                                                     // separation
      if (!o.grad || o.basis === undefined) continue;
      let j = -1;
      for (let k = 0; k < N; k++) { const x = mod(i - k, N); if (o.jetzt[x] && o.grad[x] !== null) { j = x; break; } }
      if (j < 0) continue;
      const iv = mod(mein - gradMidi(o.grad[j] as number, o.basis, art.leiter), 12);
      const nah = j === i ? 1.0 : 0.4;
      if ([1, 2, 6, 10, 11].includes(iv)) w -= 1.0 * nah;
      else if (iv === 0) w -= 0.2 * nah;
      else w += 0.3 * nah;
    }
  }
  if (grade.size < Math.min(3, anz) && !(s.tonvorrat && s.tonvorrat.length > 0)) w -= 0.8;   // a line, not one note
  return w;
}

// At most one tone of the voice moves by one degree
function tonSchritt(s: StimmeZustand, andere: StimmeZustand[], z: SchwarmZustand, u: Umgebung, generation: number): void {
  const art = z.tonart as Tonart;
  const rng = zufall(z.seed, generation, `${s.name}:ton`);
  const grad = s.grad as (number | null)[];
  const erster = mitBassRegel(s) ? ersterTreffer(s.jetzt) : -1;
  if (erster >= 0) grad[erster] = 0;                                              // the bass keeps its root
  const pitched = andere.filter((o) => tonAktiv(o, art) || (o.tonvorrat !== undefined && o.grad !== undefined));
  const basis = tonWert(s, grad, pitched, art, u.akkord);
  const tabu = s.tabuTon ?? [];
  const vorrat = s.tonvorrat && s.tonvorrat.length > 0 ? [...s.tonvorrat].sort((a, b) => a - b) : null;
  let beste: { p: number; i: number; alt: number; neu: number } | null = null;
  for (let i = 0; i < N; i++) {
    const d = grad[i];
    if (!s.jetzt[i] || d === null || i === erster) continue;
    let ziele: number[];
    if (vorrat) { const k = vorrat.indexOf(d); const kk = k < 0 ? 0 : k; ziele = [vorrat[kk - 1], vorrat[kk + 1]].filter((x) => x !== undefined); }
    else ziele = [d - 1, d + 1];
    for (const t of ziele) {
      if (Math.abs(t - heimGradBei(s, i)) > (s.tonweite as number) || tabu.some((x) => x.i === i && x.d === t)) continue;
      const m = [...grad]; m[i] = t;
      const gumbel = -Math.log(-Math.log(rng() + 1e-12) + 1e-12);
      const p = tonWert(s, m, pitched, art, u.akkord) - basis + 0.5 * gumbel;
      if (beste === null || p > beste.p) beste = { p, i, alt: d, neu: t };
    }
  }
  if (beste) {
    grad[beste.i] = beste.neu;
    s.tabuTon = [...tabu, { i: beste.i, d: beste.alt }].slice(-4);
  }
}

// One generation: voices in input order, each sees the others as already moved. Returns a new state.
export function schritt(z: SchwarmZustand, u: Umgebung): SchwarmZustand {
  const generation = z.generation + 1;
  const stimmen = z.stimmen.map(kopie);
  const leiseFuehrer = u.fuehrer && u.fuehrer.some(Boolean) ? u.fuehrer : null;
  for (const s of stimmen) if (s.profil === null && leiseFuehrer) s.profil = lagProfil(s.heim, leiseFuehrer);
  for (const s of stimmen) {
    s.neu = [];
    if (u.pausiert?.has(s.name)) continue;
    const andere = stimmen.filter((o) => o !== s);
    const verboten = new Set<number>();
    if (s.meidetFuehrer && u.fuehrer) u.fuehrer.forEach((b, i) => { if (b) verboten.add(i); });
    const rng = zufall(z.seed, generation, s.name);
    for (let runde = 0; runde < s.unruhe; runde++) {
      const basis = wert(s, s.jetzt, andere, u);
      let beste: { punkte: number; zug: Zug; z: boolean[] } | null = null;
      // Farther from home than allowed (the distance was just lowered): only moves toward home count, and they are never tabu
      const weg = abstand(s.jetzt, s.heim), zuWeit = weg > s.ferne;
      for (const [zug, m] of zuege(s.jetzt, verboten, zuWeit ? s.heim : null)) {
        const d = abstand(m, s.heim);
        if (d > s.ferne && d >= weg) continue;
        const rueck: Zug = { art: zug.art, von: zug.nach, nach: zug.von };
        if (!zuWeit && s.tabu.some((t) => gleich(t, zug) || gleich(t, rueck))) continue;
        let gewinn = wert(s, m, andere, u) - basis;
        for (const i of verboten) if (s.jetzt[i] && !m[i]) gewinn += 3.0;           // forced leave
        const gumbel = -Math.log(-Math.log(rng() + 1e-12) + 1e-12);
        const punkte = gewinn + TEMPERATUR * gumbel;
        if (beste === null || punkte > beste.punkte) beste = { punkte, zug, z: m };
      }
      if (!beste) break;
      s.tabu = [...s.tabu, beste.zug].slice(-4);
      wende(s, beste.zug, beste.z);
    }
    if (z.tonart && s.grad && (s.tonweite ?? 0) > 0 && s.basis !== undefined) {
      tonSchritt(s, andere, z, u, generation);
      ausGrad(s, z.tonart);
    }
  }
  return { seed: z.seed, generation, stimmen, ...(z.tonart ? { tonart: z.tonart } : {}) };
}

// The current pattern of the named voices (all without names) becomes their home
export function setzeHeim(z: SchwarmZustand, namen?: string[]): SchwarmZustand | Abweisung {
  if (namen) {
    for (const n of namen) {
      if (!z.stimmen.some((s) => s.name === n)) {
        return ablehnen('stimme_unbekannt', `no voice named ${n}; voices: ${z.stimmen.map((s) => s.name).join(', ')}`, n);
      }
    }
  }
  const stimmen = z.stimmen.map((s) => {
    const k = kopie(s);
    if (!namen || namen.includes(s.name)) {
      k.heim = [...s.jetzt]; k.heimTon = [...s.ton]; k.profil = null; k.tabu = [];
      if (s.grad) { k.heimGrad = s.grad.map((g, i) => (s.jetzt[i] ? g : null)); k.tabuTon = []; }
    }
    return k;
  });
  return { seed: z.seed, generation: z.generation, stimmen, ...(z.tonart ? { tonart: z.tonart } : {}) };
}

// Velocity of one step: ghost for a hit that arrived this generation, accent on the beat, else a light up-beat accent
function vel(s: StimmeZustand, i: number): string {
  if (s.neu.includes(i)) return '0.42';
  return i % 4 === 0 ? '0.95' : (0.70 + (i % 2 === 0 ? 0.08 : 0)).toFixed(2);
}

// ---------- the swarm on a knob: four percussion voices and the room they leave ----------

// drums-909: rim 37, closed hat 42, open hat 46, mid tom 50. Home lines with no hit on a four-on-the-floor kick
export const KNOPF_STIMMEN = (strom: number): StimmeEingabe[] => ([
  ['rim', 37, '...x.....x......'], ['hat', 42, '..x...x...x...x.'], ['open', 46, '.......x.......x'], ['tom', 50, '.....x.......x..'],
] as const).map(([name, note, heim]) => ({ name, strom, note, heim, meidet_fuehrer: true }));

// Steps that nothing else strikes: neither the leader nor another pattern
export function freieSchritte(u: Pick<Umgebung, 'fuehrer' | 'fremd'>): number {
  let n = 0;
  for (let i = 0; i < N; i++) if (!u.fuehrer?.[i] && !u.fremd[i]) n++;
  return n;
}

// Hits the whole swarm may sound in one bar: at amount zero none, else at least two and 60 percent of the free steps at most
export function budgetVon(menge: number, frei: number): number {
  return menge < 0.02 ? 0 : Math.max(2, Math.round(0.6 * Math.min(1, menge) * frei));
}

// The width knob: 0 = every voice goes home and stands still, 1 = far and lively
export function mitWeite(z: SchwarmZustand, weite: number): SchwarmZustand {
  const w = Math.max(0, Math.min(1, weite));
  const unruhe = w < 0.15 || w >= 0.7 ? 2 : 1;
  return { ...z, stimmen: z.stimmen.map((s) => ({ ...s, ferne: Math.round(w * 5), unruhe })) };
}

// Which hits may sound: per voice a mask over the 16 steps. Never on a leader step, one voice per step, `budget` in all. With two or
// more free steps only free ones; in a full bar at most two hits, on the thinnest steps. Voices take turns, in each voice the home
// hits first, then moved ones, then the ones that just arrived.
export function platzMaske(z: SchwarmZustand, u: Pick<Umgebung, 'fuehrer' | 'fremd'>, budget: number,
  stumm?: ReadonlySet<string>): Record<string, boolean[]> {
  const maske: Record<string, boolean[]> = {};
  for (const s of z.stimmen) maske[s.name] = new Array<boolean>(N).fill(false);
  const eng = freieSchritte(u) < 2;
  const rang = (s: StimmeZustand, i: number): number => (s.neu.includes(i) ? 2 : s.heim[i] ? 0 : 1);
  const listen = z.stimmen.map((s) => (stumm?.has(s.name) ? [] : s.jetzt.flatMap((b, i) =>
    (b && s.ton[i] !== null && !u.fuehrer?.[i] && (eng || !u.fremd[i]) ? [{ name: s.name, i, r: rang(s, i) }] : []))));
  for (const l of listen) l.sort((a, b) => a.r - b.r || a.i - b.i);
  const reihe = eng
    ? listen.flat().sort((a, b) => (u.fremd[a.i] ?? 0) - (u.fremd[b.i] ?? 0) || a.r - b.r)
    : Array.from({ length: N }, (_, k) => listen.flatMap((l) => (l[k] ? [l[k]] : []))).flat();
  const belegt = new Set<number>();
  let rest = eng ? Math.min(2, budget) : budget;
  for (const t of reihe) {
    if (rest <= 0) break;
    if (belegt.has(t.i)) continue;
    belegt.add(t.i); maske[t.name][t.i] = true; rest--;
  }
  return maske;
}

// Whether a pattern is one a swarm of MIDI notes rendered itself (the exact shape of renderStrom below), and not one a person wrote
const VOICE = String.raw`note\("\[(?:(?:~|\d+) ){15}(?:~|\d+)\]"\)\.velocity\("\[(?:[\d.]+ ){15}[\d.]+\]"\)`;
const SWARM_TEXT = new RegExp(`^(?:${VOICE}|stack\\(\\s*${VOICE}(?:,\\s*${VOICE})*\\s*\\))$`);
export const isSwarmText = (text: string): boolean => SWARM_TEXT.test(text.trim());
export const swarmSounds = (text: string): boolean => isSwarmText(text) && /note\("\[[^\]]*\d/.test(text);

// One Strudel pattern for a stream: its voices as note(...).velocity(...), one bar, exactly 16 tokens each
export function renderStrom(z: SchwarmZustand, strom: number, fuehrer: boolean[] | null, maske?: Record<string, boolean[]>): string {
  const teile = z.stimmen.filter((s) => s.strom === strom).map((s) => {
    const noten: string[] = [], vels: string[] = [];
    for (let i = 0; i < N; i++) {
      const klingt = s.jetzt[i] && s.ton[i] !== null && !(s.meidetFuehrer && fuehrer && fuehrer[i]) && (!maske || maske[s.name]?.[i] === true);
      noten.push(klingt ? String(s.ton[i]) : '~');
      vels.push(klingt ? vel(s, i) : '0');
    }
    return `note("[${noten.join(' ')}]").velocity("[${vels.join(' ')}]")`;
  });
  return teile.length === 1 ? teile[0] : `stack(\n  ${teile.join(',\n  ')}\n)`;
}
