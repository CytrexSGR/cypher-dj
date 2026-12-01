// SLICE TO TRACK in a production project (card t_8ec3d888 point 4c): POST /sampler/scheiben_spur {id, scheiben?, banken?, kit?, name?, start_beat?}.
// The slices of the cut become the pads of a new kit (sampler/kit.ts legeKit, the path of TO KIT) and the kit becomes a new instrument track with one MIDI
// clip that plays the pads in the original order (command scheiben_spur, project/commands_scheiben.ts): one history step. The kit stays out of the
// project when the project refuses: the folder this request made is removed again. A Bereich of its own, so that the route lists of the other
// sampler Bereiche stay as their tests pin them. Tempo: a cut made at `bpm` plays its slices at their own length, so the hits (and the clip) are placed at
// slice start x project_bpm / cut_bpm: every slice starts at the time it had in the source. The kit pads do not stretch; the answer says so (`tempo`). `scheiben` are 0-based indices as in POST /sampler/kit, absent = every slice.
import fs from 'node:fs';
import path from 'node:path';
import type http from 'node:http';
import type { Bereich, BereichKontext, Route } from '../../http/router.ts';
import { json } from '../../http/transport.ts';
import { kitsOrdnerVorgabe } from '../../paths.ts';
import type { Projekt } from '../../project/model.ts';
import { legeKit } from '../../sampler/kit.ts';
import { liesSchnitt, SchnittFehler, type Ordner } from '../../sampler/schnitt.ts';
import { alsAntwort, leseKoerper } from '../proj/area.ts';
import { ProjFehler, type Antwort } from '../proj/session.ts';
import type { SamplerOptionen } from './area.ts';

type Quelle = 'andreas' | 'cypher';
const NAME_MAX = 80;   // the longest track name and history label of the project

const arg = (text: string): ProjFehler => new ProjFehler(400, 'argument_ungueltig', { text });
const nurSchluessel = (d: Record<string, unknown>, ...erlaubt: string[]): void => {
  for (const k of Object.keys(d)) if (!erlaubt.includes(k)) throw new ProjFehler(400, 'argument_unbekannt', { text: `${k}: the request has no field of that name`, detail: k });
};

export function scheibenSpurBereich(ctx: BereichKontext, opt: SamplerOptionen): Bereich {
  const ordner = (): Ordner => ({ ordner: opt.ordner, loops: opt.loops, module: opt.module });
  const offen = (): NonNullable<ReturnType<typeof opt.zugang.offen>> => {
    const o = opt.zugang.offen();
    if (!o) throw new ProjFehler(409, 'kein_projekt');
    if (o.projekt.werkbank || o.projekt.live) throw new ProjFehler(409, 'nur_produktion', { text: 'the open project is not a production project (slice to track on a module is the aktion spur or kit)' });
    return o;
  };

  const schreibe = async (d: Record<string, unknown>, quelle: Quelle): Promise<Antwort> => {
    nurSchluessel(d, 'id', 'scheiben', 'banken', 'kit', 'name', 'start_beat');
    if (typeof d.id !== 'string' || d.id === '') throw arg('id: the id of a cut expected');
    if (d.name !== undefined && (typeof d.name !== 'string' || d.name.trim() === '' || d.name.length > NAME_MAX)) throw arg(`name: text of 1..${NAME_MAX} characters expected`);
    if (d.start_beat !== undefined && (typeof d.start_beat !== 'number' || !Number.isFinite(d.start_beat) || d.start_beat < 0)) throw arg('start_beat: a beat from 0 expected');
    if (quelle === 'cypher' && ctx.kiGestoppt()) throw new ProjFehler(409, 'ki_gestoppt');
    offen();                                                             // before anything is written
    const s = liesSchnitt(d.id, ordner());
    if (!s) throw new SchnittFehler(404, 'schnitt_unbekannt', `cut ${d.id} does not exist`);
    const scheiben = d.scheiben !== undefined ? d.scheiben as number[] : Array.from({ length: s.grenzen.length - 1 }, (_, i) => i);
    const k = legeKit({ id: d.id, scheiben, ...(d.banken !== undefined ? { banken: d.banken as string[] } : {}), ...(d.kit !== undefined ? { kit: d.kit as string } : {}) }, ordner());
    const weg = (): void => { try { fs.rmSync(path.join(kitsOrdnerVorgabe(), k.kit), { recursive: true, force: true }); } catch { /* the refusal of the project is the error to report */ } };
    try {
      const o = offen();                                                 // the project may have changed while the kit was written
      const name = (d.name as string | undefined) ?? s.name;
      const faktor = o.projekt.tempo_bpm / s.bpm;
      const skal = (x: number): number => Math.round(x * faktor * 1e6) / 1e6;
      const noten = faktor === 1 ? k.muster.noten : k.muster.noten.map((n) => ({ ...n, beat: skal(n.beat) }));
      const befehl = { befehl: 'scheiben_spur', name, kit: k.kit, laenge_beats: faktor === 1 ? s.beats : skal(s.beats), ...(d.start_beat === undefined ? {} : { start_beat: d.start_beat }), noten };
      const tempo = { quelle_bpm: s.bpm, projekt_bpm: o.projekt.tempo_bpm, faktor, gestreckt: false,
        ...(faktor === 1 ? {} : { text: `The slices were cut at ${s.bpm} BPM and the project runs at ${o.projekt.tempo_bpm} BPM: the hits sit at slice start x ${Math.round(faktor * 1e4) / 1e4}, the slices keep their pitch and length (no stretch)` }) };
      const a = await opt.sitzung.aendern({ rev: o.projekt.rev, label: `Slice ${name}`.slice(0, NAME_MAX), befehle: [befehl] }, quelle);
      if (a.code !== 200) { weg(); return a; }
      const j = a.j as { rev: number; projekt: Projekt };
      const spur = [...j.projekt.spuren].reverse().find((x) => x.geraet?.art === 'intern' && x.geraet.name === 'kit' && x.geraet.kit === k.kit);
      return { code: 200, j: { rev: j.rev, projekt: j.projekt, spur_id: spur?.id ?? null, clip_id: spur?.clips[0]?.id ?? null, schnitt_id: s.id, kit: k.kit, klaenge: k.klaenge, tempo } };
    } catch (e) { weg(); throw e; }
  };

  const antworte = async (r: http.ServerResponse, f: () => Promise<Antwort>): Promise<void> => {
    let x: Antwort;
    try { x = await f(); } catch (e) { x = e instanceof SchnittFehler ? { code: e.code, j: { fehler: e.grund, text: e.text } } : alsAntwort(e, ctx); }
    json(r, x.code, x.j);
  };
  const routen = (): Route[] => [
    { methode: 'POST', pfad: '/sampler/scheiben_spur', schutz: 'fremdePost', handler: async (q, r) => {
      const quelle = ctx.quelle();                                       // read at the start of the request
      await antworte(r, async () => schreibe(await leseKoerper(q), quelle));
    } },
  ];
  return { name: 'sampler-scheiben-spur', routen };
}
