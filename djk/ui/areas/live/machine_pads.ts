// How the 16 pads of a hand controller are best laid out for every track of a groove machine, told from what the track plays (djk/hand_bruecke/mk2_pads.py).
//   GET /maschine/pads?platz=
//        -> {platz, key: {grundton, skala} | null (of the project), scales, names, spuren: [{spur, spur_id, key, ton, bass, voices, auto, layouts, drums, slices}]}
//        `layouts` is what the track offers, `auto` (the first) what its sound asks for: `kit` (a drum graph: one pad per drum of its note map), `slices` (a TAKT
//        voice in slice mode: one pad per slice), `keys` (a melodic voice: the scale of the studio key over the pads), `tracks` (one pad per track, as always);
//        `chords` (keys of a voice with three or more voices) and `levels` (one sound, sixteen velocities) are only offered. `ton` is the pitch the pad of this
//        track plays in `tracks`, `drums` [{ton, name}] the note map of a drum graph (else null), `slices` the slice count (0 = not sliced), `key` names track
//        and graph (a remembered layout holds only there).
import fs from 'node:fs';
import path from 'node:path';
import type { Maschine, Projekt, Spur } from '../../project/model.ts';
import { artenVon } from '../../project/machine_kind.ts';
import { TROMMEL_KARTEN, type TrommelKlang } from '../../project/trommel_map.ts';
import { graphenOrdner, ladeKategorien, pruefeKategorien } from '../../graphs.ts';
import { pfadeVon } from '../../devices_parameter.ts';
import { startwerteVon } from '../../graph_startwerte.ts';
import { SKALEN, TON_NAMEN } from '../../public/harmonie.js';
import type { Antwort } from '../proj/session.ts';
import { nurFelder, platzVon, type PlatzNr } from './machine_arg.ts';
import { klingenderWert, type WerteKarte } from './machine_values.ts';

export type PadLayout = 'tracks' | 'kit' | 'keys' | 'chords' | 'slices' | 'levels';
export interface PadSpur {
  spur: number; spur_id: string; key: string; ton: number; bass: boolean; voices: number;
  auto: PadLayout; layouts: PadLayout[]; drums: readonly TrommelKlang[] | null; slices: number;
}
export interface PadHost {
  maschineDa(p: Projekt, platz: PlatzNr): { spuren: Spur[]; m: Maschine };
  brauchLive(): { projekt: Projekt };
  werte: WerteKarte;
  bereich(): string;
  zelle(spurId: string): number;
}

const MELODIC = new Set(['bass', 'lead', 'pad', 'keys', 'textur']);
const BASS_TYPES = new Set(['rb338', 'lowline', 'rawline']);   // their pads play 36 in the track layout
const BASS_TON = 36, TON = 60, SLICE_MODE = 0.75;               // k1 of the TAKT voice: 0 one shot, 0.5 grid, 1 slice
const GRAPH_NAME = /^[a-z0-9_-]{1,64}$/;

function graphVon(name: string): { stimmen: number; grenzen: number[] } {
  for (const f of [path.join(graphenOrdner(), `${name}.json`), path.join(pfadeVon().beispiele, `${name}.json`)]) {
    try {
      const g = JSON.parse(fs.readFileSync(f, 'utf8')) as { stimmen?: unknown; knoten?: { art?: string; grenzen?: unknown }[] };
      const t = g.knoten?.find((k) => k?.art === 'takt')?.grenzen;
      return { stimmen: typeof g.stimmen === 'number' ? g.stimmen : 1, grenzen: Array.isArray(t) ? (t as number[]) : [] };
    } catch { /* next */ }
  }
  return { stimmen: 1, grenzen: [] };
}

function kategorien(): Record<string, { kategorie?: string }> {
  let repo: Record<string, { kategorie?: string }> = {};
  try { repo = pruefeKategorien(JSON.parse(fs.readFileSync(pfadeVon().kategorien, 'utf8'))).gueltig; } catch { /* the installed ones alone */ }
  return { ...repo, ...ladeKategorien() };
}

function spurSicht(h: PadHost, m: Maschine, spuren: Spur[], i: number, kat: Record<string, { kategorie?: string }>): PadSpur {
  const s = spuren[i];
  const g = (s.geraet ?? {}) as { name?: string; graph?: string };
  const graph = typeof g.graph === 'string' && GRAPH_NAME.test(g.graph) ? g.graph : '';
  const rb = artenVon(m, [s])[0] === 'rb';
  const drums = !rb && Object.hasOwn(TROMMEL_KARTEN, graph) ? TROMMEL_KARTEN[graph] : null;
  const art = kat[graph]?.kategorie ?? '';
  const takt = graph === 'takt-stimme' || graph.startsWith('tk-');
  const info = rb || !graph ? { stimmen: 1, grenzen: [] } : graphVon(graph);
  const slices = Math.max(0, info.grenzen.length - 1);
  const bass = rb || art === 'bass';
  let layouts: PadLayout[];
  if (rb) layouts = m.typ === 'rb338' && spuren.length > 1 ? ['tracks', 'keys', 'levels'] : ['keys', 'tracks', 'levels'];   // the RB-338 pair keeps its two pads
  else if (drums) layouts = ['kit', 'tracks', 'levels'];
  else if (takt) {
    const zelle = h.zelle(s.id);
    const modus = klingenderWert(h.werte, h.bereich(), s, 'k1', zelle, m.perform) ?? startwerteVon(graph)?.[0] ?? 0;
    layouts = modus >= SLICE_MODE && slices > 1 ? ['slices', 'tracks', 'levels'] : ['tracks', 'levels', 'keys'];
  } else if (MELODIC.has(art)) layouts = info.stimmen >= 3 ? ['keys', 'chords', 'tracks', 'levels'] : ['keys', 'tracks', 'levels'];
  else layouts = ['tracks', 'levels', 'keys'];
  const ton = drums ? (drums.find((d) => d.ton === BASS_TON)?.ton ?? drums[0].ton) : BASS_TYPES.has(m.typ) ? BASS_TON : TON;
  return { spur: i + 1, spur_id: s.id, key: `${s.id}/${graph || g.name || ''}`, ton, bass, voices: info.stimmen, auto: layouts[0], layouts, drums,
    slices: layouts.includes('slices') ? slices : 0 };
}

/** GET /maschine/pads */
export function padsLesen(h: PadHost, url: URL): Antwort {
  const d = Object.fromEntries([...url.searchParams].map(([k, v]) => [k, Number(v)]));
  nurFelder(d, ['platz']);
  const platz = platzVon(d), p = h.brauchLive().projekt;
  const e = h.maschineDa(p, platz), kat = kategorien();
  // the scales and note names of public/harmonie.js travel along, so the bridge keeps no list of its own
  return { code: 200, j: { platz, key: p.tonart ?? null, scales: SKALEN, names: TON_NAMEN, spuren: e.spuren.map((_, i) => spurSicht(h, e.m, e.spuren, i, kat)) } };
}
