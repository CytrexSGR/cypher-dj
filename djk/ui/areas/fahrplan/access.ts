// What the visible plan needs from the page server: the core clock and the track routes, always as the AI's requests, so that a block is an
// automation track of hers (Stop Cypher, AUTO and every track rule hold for it).
import type http from 'node:http';
import path from 'node:path';
import type { Oberflaeche } from '../../server.ts';
import { aufbauOrdnerVorgabe } from '../../paths.ts';
import { preparedList } from '../spur/prepared.ts';
import type { FahrplanOptionen } from './area.ts';

export function fahrplanZugang(this: Oberflaeche): FahrplanOptionen {
  // one internal request of the AI's: the status and the body the route would have answered
  const alsKi = (f: (a: http.ServerResponse) => Promise<void>): Promise<{ code: number; j: Record<string, unknown> }> => this.qs.run('cypher', async () => {
    const fang = this.innenAntwort();
    await f(fang as unknown as http.ServerResponse);
    return { code: fang.code, j: fang.j() };
  });
  const grund = (j: Record<string, unknown>): string => String(j.text ?? j.fehler ?? 'refused');
  return {
    datei: () => this.opt.fahrplanDatei ?? path.join(aufbauOrdnerVorgabe(), 'fahrplan.json'),
    uhr: () => this.kern.uhr as unknown as { beat: number } | null,
    proTakt: () => this.proTakt(),
    lebt: () => !this.gestoppt,
    spur: {
      pruefe: async (fahrten) => {
        const r = await alsKi((a) => this.spurStart({ spur: { name: 'fp-check', fahrten }, probe: true }, a, { vorbereiten: true }));
        return r.code === 200 ? null : grund(r.j);
      },
      vorbereitet: (name) => preparedList.call(this).find((s) => s.name === name)?.fahrten ?? null,
      starte: async (name, fahrten, takt) => {
        const r = await alsKi((a) => this.spurStart({ spur: { name, fahrten }, anker_takt: takt }, a, { musterGeprueft: true }));
        if (r.code !== 200) return { ok: false, grund: grund(r.j) };
        const nein = (r.j.abgelehnt ?? []) as { pfad: string; grund: string }[];
        return { ok: true, ...(nein.length ? { teils: nein.map((x) => `${x.pfad}: ${x.grund}`).join('; ') } : {}) };
      },
      stoppe: async (name) => (await alsKi((a) => this.spurStopp({ name }, a))).code === 200,
    },
  };
}
