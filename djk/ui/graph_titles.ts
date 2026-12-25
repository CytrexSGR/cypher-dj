// The title of a device graph: the one source of the name a person reads (GET /graphen `titel`; the page, the controller screens and the agent
// hand all take it from here). In order: the display name kategorien.json or the sample store gives it (`anzeige`), a generated copy named
// from its own data, the `title` of its panel file, else the file name, which is the name the user gave a graph he saved himself.
import fs from 'node:fs';
import path from 'node:path';
import { shortTitle, TITLE_MAX } from './public/device_names.js';

// generated copies carry the panel title of the graph they were made from (sampler/space_ir.ts, sampler/slots.ts)
const SPACE_COPY = /^space-[0-9a-f]{6}$/;
const SLOT_BANK = /^amiga-([0-9a-f]{6})$/;
type Panel = { title?: unknown; sections?: { controls?: { type?: unknown; text?: unknown }[] }[] };
// a device picked in a sound round: `<base graph>-<structure hash>` (project/sound_graphs.ts geraetName)
const PICKED = /^(.+)-([0-9a-f]{6})$/;

/** The title of a picked device: the title of the graph it was made from and the hash that tells the picks apart. */
export function pickedTitle(name: string, folder: string): string | null {
  const m = PICKED.exec(name);
  if (!m) return null;
  const base = panelName(m[1], folder) ?? m[1];
  return `${base.slice(0, TITLE_MAX - m[2].length - 3).trimEnd()} · ${m[2]}`;
}

/** The name the panel of a graph gives it (<folder>/panels/<name>.json), or null without a panel that names it. */
export function panelName(name: string, folder: string): string | null {
  let p: Panel;
  try { p = JSON.parse(fs.readFileSync(path.join(folder, 'panels', `${name}.json`), 'utf8')) as Panel; } catch { return null; }
  const bank = SLOT_BANK.exec(name);
  if (bank) return `Amiga bank ${bank[1]}`;
  if (SPACE_COPY.test(name) && Array.isArray(p?.sections)) {
    const label = p.sections.flatMap((s) => s.controls ?? []).find((c) => c.type === 'label')?.text;
    const file = typeof label === 'string' ? label.replace(/^Room:\s*/, '').trim() : '';
    if (file) return `Cypher Space IR · ${file}`.slice(0, TITLE_MAX).trim();
  }
  if (typeof p?.title !== 'string' || !p.title.trim()) return null;
  // older picked devices carry their file name as panel title
  return (p.title === name.slice(0, TITLE_MAX) ? pickedTitle(name, folder) : null) ?? p.title.trim().slice(0, TITLE_MAX).trim();
}

/** Gives every graph of a list its title. No two share one, with or without the word "Cypher" and in any case: a graph shown under its file
 *  name keeps it (the user chose it), every further holder of a taken name is numbered. */
export function assignTitles(graphs: { name: string; anzeige?: string; titel?: string }[], folder: string): void {
  for (const g of graphs) g.titel = g.anzeige ?? panelName(g.name, folder) ?? g.name;
  const taken = new Set<string>();
  const key = (t: string): string => shortTitle(t).toLowerCase();
  for (const g of [...graphs].sort((a, b) => Number(b.titel === b.name) - Number(a.titel === a.name))) {
    let title = g.titel!;
    for (let n = 2; taken.has(key(title)); n++) title = `${g.titel!.slice(0, TITLE_MAX - String(n).length - 3).trimEnd()} (${n})`;
    g.titel = title;
    taken.add(key(title));
  }
}
