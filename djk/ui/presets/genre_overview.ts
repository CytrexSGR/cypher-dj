// "What do I have for <genre>?" (POST /presets/suche {genre: [g], by_role: true}, hand tool presets_suchen): the generated genre stock
// (genre_stock.json, djk/tools/genre_cards.py: graphs, factory presets, kits, cards, mix target, gaps) with the user's own presets, the
// installed kits and the listening verdicts on top. The entries passed in are the ones the lists show: a discarded preset is not among them.
// Order inside a role: kept by ear, then not yet judged, then to be reworked; within that the genre's listed sounds take turns (the user's
// presets of a sound before the factory ones), then the other sounds of the role.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Eintrag } from './register.ts';
import type { HoerbankUrteile, Urteil } from './hoerbank_urteile.ts';

export const STOCK_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'genre_stock.json');
export const PER_ROLE = 4;
export const KITS_SHOWN = 20;

interface Role { role: string; sounds: string[]; graphs: { strong: string[]; usable: string[] }; able: string[]; presets: string[]; untagged: string[] }
interface Genre {
  label: string; cards: string[]; patterns: Record<string, number>; phrase_bpm: number | null; mix: { target: string; own: boolean };
  kits: { name: string; graph: string; fit: string }[]; effects: Record<string, string[]>; judgement: string[]; no_graph: string[]; gaps: string[]; roles: Role[];
}
export interface Stock { roles: Record<string, string[]>; genres: Record<string, Genre> }

let cache: Stock | undefined;
export const readStock = (): Stock => (cache ??= JSON.parse(fs.readFileSync(STOCK_FILE, 'utf8')) as Stock);

export interface PresetRef { id: string; name: string; sound: string; ear?: Urteil }
const soundOf = (e: Eintrag): string => `${e.art}.${e.unterart}`;
const turns = <T>(queues: T[][]): T[] => {
  const out: T[] = [];
  for (let n = 0; queues.some((q) => n < q.length); n++) for (const q of queues) if (n < q.length) out.push(q[n]);
  return out;
};

/** The factory kits of the stock with the installed ones around them: a kit carries no genre tag, so one named after the genre comes first and
 *  the others follow by name, at most KITS_SHOWN installed ones in all (`more_kits` counts the rest). */
function kitList(genre: string, factory: Genre['kits'], installed: readonly { name: string }[]): { kits: { name: string; fit: string }[]; more_kits?: number } {
  const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const shipped = new Set(factory.map((k) => k.name));
  const names = [...new Set(installed.map((k) => k.name))].filter((n) => !shipped.has(n)).sort((a, b) => a.localeCompare(b, 'en'));
  const named = names.filter((n) => plain(n) === plain(genre));
  const rest = names.filter((n) => !named.includes(n));
  const shown = rest.slice(0, Math.max(0, KITS_SHOWN - named.length));
  const kits = [...named.map((name) => ({ name, fit: 'named' })), ...factory.map((k) => ({ name: k.name, fit: k.fit })), ...shown.map((name) => ({ name, fit: 'none' }))];
  return { kits, ...(rest.length > shown.length ? { more_kits: rest.length - shown.length } : {}) };
}

export function genreOverview(genre: string, entries: readonly Eintrag[], verdicts: HoerbankUrteile, installed: readonly { name: string }[] = [],
  perRole = PER_ROLE, stock = readStock()) {
  const g = stock.genres[genre];
  const byId = new Map(entries.map((e) => [e.id, e]));
  const own = entries.filter((e) => e.herkunft === 'nutzer' && e.familie === 'instrument' && e.genre.includes(genre)).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  const verdictOf = (e: Eintrag): Urteil | undefined => verdicts.aktuell(e.id, e.klang)?.urteil;

  const roles = [];
  const covered = new Set<string>();   // the sounds some preset tagged for the genre delivers, the user's included
  for (const [role, members] of Object.entries(stock.roles)) {
    const r = g.roles.find((x) => x.role === role);
    if (!r && !own.some((e) => members.includes(soundOf(e)))) continue;
    const listed = r?.sounds ?? [];
    const factory = (r?.presets ?? []).map((id) => byId.get(id)).filter((e): e is Eintrag => e !== undefined);
    const queue = (sound: string): Eintrag[] => [...own.filter((e) => soundOf(e) === sound), ...factory.filter((e) => soundOf(e) === sound)];
    const others = members.filter((m) => !listed.includes(m));
    const ranked = (['behalten', undefined, 'ueberarbeiten'] as const).flatMap((group) => {
      const inGroup = (sound: string): Eintrag[] => queue(sound).filter((e) => verdictOf(e) === group);
      return [...turns(listed.map(inGroup)), ...turns(others.map(inGroup))];
    });
    for (const e of ranked) covered.add(soundOf(e));
    const presets: PresetRef[] = ranked.slice(0, perRole).map((e) => {
      const ear = verdictOf(e);
      return { id: e.id, name: e.name, sound: soundOf(e), ...(ear ? { ear } : {}) };
    });
    roles.push({
      role, sounds: listed, graphs: r?.graphs ?? { strong: [], usable: [] }, ...(r?.able.length ? { able: r.able } : {}),
      presets, total: ranked.length, ...(ranked.length === 0 && r?.untagged.length ? { untagged: r.untagged.filter((id) => byId.has(id)) } : {}),
    });
  }
  const missing: [string, string[]][] = [
    ['roles without a preset tagged for it', roles.filter((r) => r.total === 0).map((r) => r.role)],
    ['no graph can make', g.no_graph],
    ['sounds without a preset tagged for this genre', g.roles.flatMap((r) => r.sounds).filter((s) => !covered.has(s))],
  ];
  return {
    genre, label: g.label, cards: g.cards, patterns: g.patterns, phrase_bpm: g.phrase_bpm, mix: g.mix,
    ...kitList(genre, g.kits, installed), roles,
    effects: Object.fromEntries(Object.entries(g.effects).map(([art, ids]) => [art, ids.length])),
    gaps: [...missing.filter(([, names]) => names.length).map(([what, names]) => `${what}: ${names.join(', ')}`), ...g.gaps],
  };
}
