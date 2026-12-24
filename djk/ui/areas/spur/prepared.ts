// Prepared automation tracks, the three extra bodies of POST /spur: {prepare: true, spur} checks a track like a probe and stores it under its name,
// {start: name, ab?, anker_takt?, probe?} plays it (default: the next phrase), {discard: name} removes it. One JSON file per track, so they outlive
// a restart of the page server (folder next to the stored session setups).
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Oberflaeche } from '../../server.ts';
import { SPUR_NAME, type Spur } from '../../track.ts';
import { aufbauOrdnerVorgabe } from '../../paths.ts';
import { schreibeAtomar } from '../../atomar.ts';

const folder = (o: Oberflaeche): string => o.opt.preparedDir ?? path.join(aufbauOrdnerVorgabe(), 'spuren');
const file = (o: Oberflaeche, name: string): string => path.join(folder(o), `${name}.json`);

export function preparedList(this: Oberflaeche): Spur[] {
  let namen: string[];
  try { namen = fs.readdirSync(folder(this)); } catch { return []; }
  return namen.filter((n) => n.endsWith('.json') && SPUR_NAME.test(n.slice(0, -5))).sort().flatMap((n) => {
    const s = read(this, n.slice(0, -5));
    return s ? [s] : [];
  });
}

function read(o: Oberflaeche, name: string): Spur | null {
  try {
    const s = JSON.parse(fs.readFileSync(file(o, name), 'utf8')) as Spur;
    return s && s.name === name && Array.isArray(s.fahrten) ? s : null;
  } catch { return null; }
}

export async function preparedPost(this: Oberflaeche, d: Record<string, unknown>, a: http.ServerResponse): Promise<void> {
  const name = d.start ?? d.discard ?? (d.spur as { name?: unknown } | null | undefined)?.name;
  if (typeof name !== 'string' || !SPUR_NAME.test(name)) return this.json(a, 400, { fehler: 'name', text: 'name: [a-z0-9_-]{1,32}' });
  const fehlt = () => this.json(a, 404, { fehler: 'not_prepared', text: `no track is prepared under ${name}`, prepared: preparedList.call(this).map((s) => s.name) });
  if (d.discard !== undefined) {
    if (!fs.existsSync(file(this, name))) return fehlt();
    fs.rmSync(file(this, name));
    this.opt.log?.({ typ: 'spur_discard', name });
    return this.json(a, 200, { ok: true, discarded: name });
  }
  if (d.start !== undefined) {
    const spur = read(this, name);
    if (!spur) return fehlt();
    const wann = d.anker_takt !== undefined ? { anker_takt: d.anker_takt, ...(d.ab !== undefined ? { ab: d.ab } : {}) } : { ab: d.ab ?? 'phrase' };
    return this.spurStart({ spur, ...wann, ...(d.probe !== undefined ? { probe: d.probe } : {}) }, a, { musterGeprueft: true });
  }
  // prepare: every check of a start (probe, from the next bar), nothing sent; a running track of that name does not stand in the way
  const fang = this.innenAntwort();
  await this.spurStart({ spur: d.spur, probe: true }, fang as unknown as http.ServerResponse, { vorbereiten: true });
  const j = fang.j();
  if (fang.code !== 200) return this.json(a, fang.code, j);
  const s = d.spur as Spur;
  fs.mkdirSync(folder(this), { recursive: true });
  schreibeAtomar(file(this, name), JSON.stringify({ name, fahrten: s.fahrten, ...(s.schleife_takte !== undefined ? { schleife_takte: s.schleife_takte } : {}) }), { endung: 'neu' });
  this.opt.log?.({ typ: 'spur_prepare', name, fahrten: s.fahrten.length });
  const { probe, anker_beat, anker_takt, takte_bis_anker, ende_beat, muster, replaced, machine_starts, ...pruefung } = j;
  this.json(a, 200, { ...pruefung, ok: true, prepared: name, fahrten: s.fahrten.length });
}
