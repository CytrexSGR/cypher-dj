// Merge, bounce and resample of the output area (POST /proj/zusammenfuehren, /proj/bounce, /proj/resample) with the core tap. Split from output.ts;
// the methods of class Ausgabe delegate here (`ag` is the instance).
import fs from 'node:fs';
import path from 'node:path';
import { json } from '../../http/transport.ts';
import { instanz, renderProgramm } from '../../paths.ts';
import { KENNUNG_MAX, MAX_SPUREN, sucheSpur, wirtSlots, type Projekt, type Spur } from '../../project/model.ts';
import type { Meta } from '../../project/history.ts';
import { aendereStand } from '../../project/state.ts';
import { dauerMs, fristMsKarte, hatKarte, renderBpm } from '../../project/tempo_rechnung.ts';
import { rendere, RenderFehler } from '../../project/render.ts';
import { type Lautheit } from '../../project/loudness.ts';
import { STILLE_DB } from './loudness_kurve.ts';
import { baueMergeProjekt, MergeFehler, mergePlan, mergeRegler, mergeWiedergabe, pruefeMergeNochGleich } from '../../project/merge.ts';
import {
  baueResampleProjekt, pruefeResampleNochGleich, ResampleFehler, resamplePlan, wirtSpurenImStrang, type ResamplePlan,
} from '../../project/resample.ts';
import { schreibeWavAusF32Stueckweise } from '../../project/recording.ts';
import { baueBounceProjekt, bouncePlan, bounceRegler, bounceWiedergabe, pruefeBounceNochGleich } from '../../project/bounce.ts';
import {
  type BounceAntwort, type ResampleAntwort, type ZusammenfuehrAntwort, abgriffAbgelehnt, belegteSpuren, fehl, ohneHardware, sha256Datei, spitzeDbVonF32,
} from './output_controls.ts';
import type { Ausgabe } from './output.ts';

// Paket 1.13 Slice 7 (POST /proj/zusammenfuehren, D1 bis D13): die gewählten Spuren in EINEM Render ohne Neustart-Zustand (Regler allein aus der Datei,
// Gruppen und PM neutral), die WAV als Quelle ohne Katalog auf eine neue Spur direkt unter der tiefsten Quelle, die Quellen stumm: EIN aendereStand,
// ein Undo. Keine Sperre über die Render-Dauer (wie Export und Lautheit), kein Einfrieren (D7), nach dem Render eine frische Prüfung (D12).
export async function zusammenfuehre(ag: Ausgabe, d: Record<string, unknown>): Promise<ZusammenfuehrAntwort> {
  const quelle = ag.ctx.quelle();                                          // vor dem ersten await (Muster stems.ts:224)
  for (const k of ['von_beat', 'bis_beat']) if (typeof d[k] !== 'number') fehl('argument_ungueltig', `${k}: a number is required`);
  const ids = Array.isArray(d.spur_ids) ? d.spur_ids.filter((x): x is string => typeof x === 'string') : [];
  await ag.warteNachEigenemFreeze();                                 // 1.9 T12
  const { von, bis } = ag.pruefeBereich(d, ['spur_ids', 'von_beat', 'bis_beat'], ids);
  const o0 = ag.offen();
  const z = mergePlan(o0.projekt, d, quelle);                                // wirft MergeFehler
  ohneHardware(o0.projekt, z.spurIds);
  const belegt = new Set(belegteSpuren(o0.projekt, von, bis, ag.zugang.maschinenLauf?.()).map((s) => s.id));
  if (!z.spurIds.some((id) => belegt.has(id))) fehl('merge_leer', 'none of the tracks plays in this range');
  ag.belege({ art: 'merge' });
  let ziel: string | null = null, teil: string | null = null, regler: string | null = null;
  let wiedergabe: { nr: number; datei: string } | null = null;
  try {
    const ordner = path.join(o0.ordner, 'merge');
    fs.mkdirSync(ordner, { recursive: true });
    const kennung = ag.zugang.naechsteNummer();
    ziel = path.join(ordner, `merge-${kennung}.wav`);
    teil = `${ziel}.${process.pid}.teil`; regler = path.join(ordner, `.regler-${process.pid}.json`);
    wiedergabe = ag.zugang.schreibeWiedergabe(mergeWiedergabe(o0.projekt, z.spurIds));
    fs.writeFileSync(regler, JSON.stringify(mergeRegler(o0.projekt, z.spurIds)));
    ag.renderAbbruch = new AbortController();
    if (ag.geschlossen) ag.renderAbbruch.abort();
    const dauer = dauerMs(o0.projekt, von, bis);
    const r = await rendere({ programm: (ag.opt.render ?? (() => [renderProgramm()]))(), nr: wiedergabe.nr, von_beat: von, bis_beat: bis,
      bpm: renderBpm(o0.projekt, von), aus: teil, arbeitsordner: ag.zugang.arbeitsordner(), spurRegler: regler, ohneZustand: true,
      instanz: (ag.opt.instanz ?? instanz)(), zeitlimitMs: ag.opt.zeitlimitMs ?? Math.ceil(4 * dauer) + 60_000,
      abbruch: ag.renderAbbruch.signal, abgriff: 'produktion' });
    if (r.spitze_db <= STILLE_DB) fehl('merge_leer', 'the tracks render to silence in this range');
    fs.linkSync(teil, ziel);                                                 // nie ersetzen (P4)
    const sha256 = await sha256Datei(ziel);                                  // im Strom, der Event-Loop bleibt frei
    // frisch, danach kein await mehr bis aendereStand (Muster stems.ts:148)
    const o = ag.offen();
    if (o.slug !== o0.slug) fehl('veraltet', 'the project was closed or replaced during the merge; nothing was saved');
    const alt = pruefeMergeNochGleich(o.projekt, z);
    if (alt === 'merge_keine_spur_frei') fehl('merge_keine_spur_frei', `all ${MAX_SPUREN} tracks are used`);
    if (alt !== null) fehl('veraltet', 'the tracks changed during the merge; nothing was saved');
    if (quelle === 'cypher' && ag.ctx.kiGestoppt()) fehl('ki_gestoppt', 'Stop Cypher is set; the result was discarded');
    const neu = baueMergeProjekt(o.projekt, z, { sha256, pfad: ziel }, quelle);
    const meta: Meta = { quelle, label: `Merge ${z.name.slice('Merge: '.length)}`.slice(0, 80) };
    const w = aendereStand(o.verlauf, o.projekt, neu.projekt, meta, ag.zugang.haken());
    ag.schritte.push({ rev: w.projekt.rev, label: meta.label });          // ab hier gehört die WAV dem Projekt (nie mehr löschen)
    const behalte = ziel; ziel = null;
    await ag.zugang.uebernimm(w, meta);
    const jetzt = ag.offen();
    ag.ctx.log({ typ: 'proj_zusammenfuehren', slug: jetzt.slug, nr: wiedergabe.nr, von_beat: von, bis_beat: bis, spuren: z.spurIds.length,
      datei: behalte, regler_quelle: r.regler_quelle });
    return { rev: jetzt.projekt.rev, projekt: jetzt.projekt, spur_id: neu.spurId, quellen: z.spurIds, datei: behalte, frames: r.frames,
      lanes_verworfen: neu.lanesVerworfen,
      ...(z.ausserhalb ? { hinweis: 'quellen_laenger' as const } : {}) };
  } catch (e) {
    // the render text speaks of an export; for a merge nothing was saved yet, say so (Task 3)
    if (e instanceof RenderFehler && !ag.schritte.length) Object.assign(e, { text: `${e.text}; nothing was changed` });
    throw ag.nachFehler(e);
  } finally {
    ag.renderAbbruch = null;
    if (wiedergabe) fs.rmSync(wiedergabe.datei, { force: true });            // verdrängt sonst die geladene (BEHALTE 5)
    for (const f of [teil, regler, ziel]) if (f) fs.rmSync(f, { force: true });   // ziel nur, wenn nie gespeichert (oben auf null gesetzt)
    try { fs.rmdirSync(path.join(o0.ordner, 'merge')); } catch { /* nicht leer oder weg */ }
    ag.gib();
  }
}

// Package 1.14 slice 4 (POST /proj/bounce, spec R1 to R11, D13 to D15): the structure of zusammenfuehre(). Guards in the order of R4, one render
// without the core's restart state and without the load lock, a fresh check after it, then ONE aendereStand. an_ort ends an audition before the
// render and again after uebernimm (one may have started during the render), without holding sperreLaden (D15).
export async function bounce(ag: Ausgabe, d: Record<string, unknown>): Promise<BounceAntwort> {
  const quelle = ag.ctx.quelle();                                          // before the first await
  ag.pruefeSchreiben();                                                    // ki_gestoppt
  const o0 = ag.offen();                                                   // kein_projekt
  ag.pruefeFrei();                                                         // beschaeftigt
  await ag.warteNachEigenemFreeze();
  if (ag.arr && ag.arr.status !== 0) fehl('transport_laeuft', 'stop the transport first');
  const z = bouncePlan(o0.projekt, d, quelle);                               // argument_ungueltig, export_bereich and the plan refusals (MergeFehler)
  ohneHardware(o0.projekt, z.spurIds);
  ag.pruefeBereich({ von_beat: z.von, bis_beat: z.bis }, ['von_beat', 'bis_beat'], z.spurIds);   // audio_fehlt of the sources only
  const belegt = new Set(belegteSpuren(o0.projekt, z.von, z.bis, ag.zugang.maschinenLauf?.()).map((s) => s.id));
  if (!z.spurIds.some((id) => belegt.has(id))) fehl('merge_leer', 'none of the tracks plays in this range');
  ag.belege({ art: 'bounce' });
  let ziel: string | null = null, teil: string | null = null, regler: string | null = null;
  let wiedergabe: { nr: number; datei: string } | null = null;
  const ordner = path.join(o0.ordner, 'bounce');
  try {
    if (z.art === 'an_ort') await ag.zugang.beendeVorhoeren();            // D15: the main lane is what plays afterwards
    fs.mkdirSync(ordner, { recursive: true });
    const kennung = ag.zugang.naechsteNummer();
    ziel = path.join(ordner, `bounce-${kennung}.wav`);
    teil = `${ziel}.${process.pid}.teil`; regler = path.join(ordner, `.regler-${process.pid}.json`);
    wiedergabe = ag.zugang.schreibeWiedergabe(bounceWiedergabe(o0.projekt, z));
    fs.writeFileSync(regler, JSON.stringify(bounceRegler(o0.projekt, z)));
    ag.renderAbbruch = new AbortController();
    if (ag.geschlossen) ag.renderAbbruch.abort();
    const dauer = dauerMs(o0.projekt, z.von, z.bis);
    const r = await rendere({ programm: (ag.opt.render ?? (() => [renderProgramm()]))(), nr: wiedergabe.nr, von_beat: z.von, bis_beat: z.bis,
      bpm: renderBpm(o0.projekt, z.von), aus: teil, arbeitsordner: ag.zugang.arbeitsordner(), spurRegler: regler, ohneZustand: true,
      instanz: (ag.opt.instanz ?? instanz)(), zeitlimitMs: ag.opt.zeitlimitMs ?? Math.ceil(4 * dauer) + 60_000,
      abbruch: ag.renderAbbruch.signal, abgriff: 'produktion' });
    if (r.spitze_db <= STILLE_DB) fehl('merge_leer', 'the tracks render to silence in this range');
    fs.linkSync(teil, ziel);                                                 // never replace (D14)
    const sha256 = await sha256Datei(ziel);
    // fresh, no await from here until aendereStand (R6)
    const o = ag.offen();
    if (o.slug !== o0.slug) fehl('veraltet', 'the project was closed or replaced during the bounce; nothing was saved');
    const alt = pruefeBounceNochGleich(o.projekt, z);
    if (alt === 'veraltet') fehl('veraltet', 'the tracks changed during the bounce; nothing was saved');
    if (alt !== null) fehl(alt, 'the project changed during the bounce; nothing was saved');
    if (quelle === 'cypher' && ag.ctx.kiGestoppt()) fehl('ki_gestoppt', 'Stop Cypher is set; the result was discarded');
    const neu = baueBounceProjekt(o.projekt, z, { sha256, pfad: ziel });
    const meta: Meta = { quelle, label: neu.label };
    const w = aendereStand(o.verlauf, o.projekt, neu.projekt, meta, ag.zugang.haken());
    ag.schritte.push({ rev: w.projekt.rev, label: meta.label });          // from here the WAV belongs to the project (never removed again)
    const behalte = ziel; ziel = null;
    await ag.zugang.uebernimm(w, meta);
    if (z.art === 'an_ort') await ag.zugang.beendeVorhoeren();            // D15: an audition started during the render
    const jetzt = ag.offen();
    ag.ctx.log({ typ: 'proj_bounce', art: z.art, slug: jetzt.slug, nr: wiedergabe.nr, von_beat: z.von, bis_beat: z.bis, spuren: z.spurIds.length,
      datei: behalte, regler_quelle: r.regler_quelle });
    return { art: z.art, rev: jetzt.projekt.rev, projekt: jetzt.projekt, spur_id: neu.spurId, clip_id: neu.clipId, datei: behalte, frames: r.frames,
      quellen: z.spurIds, ...(neu.takeId ? { take_id: neu.takeId } : {}),
      ...(z.art === 'neue_spur' ? { lanes_verworfen: neu.lanesVerworfen ?? 0 } : {}),
      ...(z.merge?.ausserhalb ? { hinweis: 'quellen_laenger' as const } : {}) };
  } catch (e) {
    if (e instanceof RenderFehler && !ag.schritte.length) Object.assign(e, { text: `${e.text}; nothing was changed` });
    throw ag.nachFehler(e);
  } finally {
    ag.renderAbbruch = null;
    if (wiedergabe) fs.rmSync(wiedergabe.datei, { force: true });            // would push out the loaded playback (BEHALTE 5)
    for (const f of [teil, regler, ziel]) if (f) fs.rmSync(f, { force: true });   // ziel only when never saved (set to null above)
    try { fs.rmdirSync(ordner); } catch { /* not empty or gone */ }
    ag.gib();
  }
}

// 1.10 slice 7 (T6, POST /proj/resample, spec 5.7, plan D6 to D10): a strip (track, group, return or the production master) played once in real
// time through the core tap /k/arr/abgriff, its file made a WAV, the WAV a new audio track: ONE undo step "Resample <name>". The run is a sibling
// of the freeze (belege, sperreLaden, beendeVorhoeren, tempoAnMaster, wait for the end event with the freeze's deadline and silence handling).
// Checks in the order ki_gestoppt, kein_projekt, beschaeftigt (also a recording), the plan (arguments, strip, range, free track slot), the
// core state; Surge tracks that sound in the range are not frozen but need their host (D10, before the run). A silent file is refused
// resample_leer and both files are removed. After the run the tempo and the strip must be unchanged (veraltet).
export async function resample(ag: Ausgabe, d: Record<string, unknown>): Promise<ResampleAntwort> {
  const quelle = ag.ctx.quelle();                                          // before the first await
  ag.pruefeSchreiben();
  const o0 = ag.offen();
  ag.pruefeFrei();
  const z = resamplePlan(o0.projekt, d, ag.songBereich());                 // wirft ResampleFehler
  await ag.warteNachEigenemFreeze();                                       // 1.9 T12 as in the freeze, export and bounce (Audit U06)
  if (ag.arr === null) fehl('kein_kernstand', 'the core has not reported its arrangement state yet');
  if (ag.arr.status !== 0) fehl('transport_laeuft', 'stop the transport first');
  ag.pruefeKarteAktiv();
  ag.belege({ art: 'resample', strang_id: z.strangId });
  let ziel: string | null = null;
  const ordner = path.join(o0.ordner, 'resample');
  try {
    ag.pruefeWirt([...new Set(wirtSpurenImStrang(o0.projekt, z).flatMap(wirtSlots))].sort());
    const spiegel = await ag.zugang.wirtSpiegel?.();                       // O28 as in the freeze: the host plays the project's parameter map
    if (spiegel && spiegel.length > 0) {
      fehl('wirt_spiegel_fehler', `the Surge host did not take the parameter map (${spiegel.join('; ')}); the resampled sound would differ from the project`);
    }
    const frei = ag.zugang.sperreLaden();                                  // 409 beschaeftigt while a project is being opened or created
    try {
      await ag.zugang.beendeVorhoeren();
      await ag.zugang.tempoAnMaster(z.von);                    // the WAV is fixed in seconds: master = project tempo, under a map its tempo at the start
      const t = await tappe(ag, z);
      const quellDatei = path.join(ag.zugang.arbeitsordner(), t.datei);
      const spitze = await spitzeDbVonF32(quellDatei);
      if (spitze <= STILLE_DB) {
        fehl('resample_leer', `${z.name} is silent in beat ${z.von} to ${z.bis} (muted, empty or its Surge host is not playing); no track was made`);
      }
      ziel = path.join(ordner, `resample-${t.kennung}.wav`);
      const w = await schreibeWavAusF32Stueckweise(quellDatei, ziel);        // D9: the path of the 1.8 take; the clip source is the WAV with its sha256
      // fresh, no await from here until aendereStand
      const o = ag.offen();
      if (o.slug !== o0.slug) fehl('veraltet', 'the project was closed or replaced during the resample; nothing was saved');
      const alt = pruefeResampleNochGleich(o.projekt, z);
      if (alt === 'merge_keine_spur_frei') fehl('merge_keine_spur_frei', `all ${MAX_SPUREN} tracks are used`);
      if (alt !== null) fehl('veraltet', 'the tempo or the strip changed during the resample; nothing was saved');
      if (quelle === 'cypher' && ag.ctx.kiGestoppt()) fehl('ki_gestoppt', 'Stop Cypher is set; the result was discarded');
      const neu = baueResampleProjekt(o.projekt, z, { sha256: w.sha256, pfad: ziel }, quelle);
      const meta: Meta = { quelle, label: `Resample ${z.name}`.slice(0, 80) };
      const wirkung = aendereStand(o.verlauf, o.projekt, neu.projekt, meta, ag.zugang.haken());
      ag.schritte.push({ rev: wirkung.projekt.rev, label: meta.label });   // from here the WAV belongs to the project (never removed again)
      const behalte = ziel; ziel = null;
      await ag.zugang.uebernimm(wirkung, meta);
      const jetzt = ag.offen();
      const spur = sucheSpur(jetzt.projekt, neu.spurId);
      ag.ctx.log({ typ: 'proj_resample', slug: jetzt.slug, strang_id: z.strangId, punkt: z.punkt, von_beat: z.von, bis_beat: z.bis, datei: behalte,
        frames: w.frames, spitze_db: spitze });
      return { rev: jetzt.projekt.rev, spur_id: neu.spurId, clip_id: spur?.clips[0]?.id ?? '', datei: behalte, frames: w.frames, quelle: z.strangId,
        punkt: z.punkt, von_beat: z.von, bis_beat: z.bis };
    } finally { frei(); }
  } catch (e) { throw ag.nachFehler(e); } finally {
    verwirfAbgriffDatei(ag);
    if (ziel) fs.rmSync(ziel, { force: true });                              // only when never saved (set to null above)
    try { fs.rmdirSync(ordner); } catch { /* not empty or gone */ }
    ag.gib();
  }
}

// The tap run in the core (/k/arr/abgriff, T5): sends, waits for /e/abgriff with the deadline and silence handling of the freeze, checks the file size.
async function tappe(ag: Ausgabe, z: ResamplePlan): Promise<{ datei: string; kennung: number; frames: number }> {
  const o = ag.offen();
  if (ag.arr === null || ag.arr.nr !== o.projekt.wiedergabe_rev) {
    fehl('nicht_geladen', `the core plays arrangement ${ag.arr?.nr ?? '-'}, the project is at ${o.projekt.wiedergabe_rev}`);
  }
  if (ag.arr.status !== 0) fehl('transport_laeuft', 'stop the transport first');
  ag.pruefeKarteAktiv();                                                   // again right before the send: the ramp to the start tempo ran in between
  const kennung = ag.zugang.naechsteNummer();                              // one counter of the instance (spec 6.25), never twice
  if (!Number.isInteger(kennung) || kennung < 0 || kennung > KENNUNG_MAX) fehl('zu_gross', `file ids of this instance are used up (${kennung})`);
  const fristMs = Math.ceil(hatKarte(o.projekt) ? fristMsKarte(o.projekt, z.von, z.bis, 4) : (z.bis - z.von + 4) * 60_000 / o.projekt.tempo_bpm)
    + (ag.opt.zugabeMs ?? 5000);
  const ende = ag.warteAuf(`a:${z.art}:${z.nr}:${kennung}`, fristMs);      // before sending: /e/abgriff must not pass by
  let id = -1;
  try {
    id = ag.ctx.sende('/k/arr/abgriff', { quelle: ag.ctx.quelle(), art: z.art, nr: z.nr, punkt: z.punkt === 'pre' ? 0 : 1, von_beat: z.von,
      bis_beat: z.bis, kennung });
    ag.abbruch.set(id, '');
    // 4 s: the default 400 ms reported a loaded core as not answering. The stop of the server (schliesse) ends this wait too, as it does for the freeze:
    // a stop that came before the core's receipt used to be held for the whole 4 s and then answered kein_kernstand
    const q = await ag.bisSchluss(ag.ctx.warteQuittung(id, undefined, false, 4000));
    if (q === 'geschlossen') fehl('resample_fehler', 'the server is shutting down; the resample was abandoned and nothing was saved');
    if (q === null) fehl('kein_kernstand', 'no answer from the core to /k/arr/abgriff');
    if (q.status === 6 || q.status === 7) abgriffAbgelehnt(q.grund, hatKarte(ag.offen().projekt));
    const e = await ende.versprechen;
    if (e.art === 'neustart') fehl('resample_fehler', 'the core restarted during the resample; nothing was saved');
    if (e.art === 'geschlossen') fehl('resample_fehler', 'the server is shutting down; the resample was abandoned and nothing was saved');
    if (e.art === 'stille') fehl('resample_fehler', `no message from the core for ${ag.opt.stilleMs ?? 2000} ms (core lost?); nothing was saved`);
    if (e.art === 'frist') fehl('resample_fehler', `no /e/abgriff within ${fristMs} ms; nothing was saved`);
    if (e.art !== 'e_abgriff') return fehl('resample_fehler', 'unexpected end of the resample; nothing was saved');
    if (e.status !== 0) {
      const g = ag.abbruch.get(id) ?? '';
      if (g) abgriffAbgelehnt(g, hatKarte(ag.offen().projekt));
      fehl('resample_fehler', e.status === 1 ? 'the core aborted the resample; nothing was saved' : 'the core did not write the tap file; nothing was saved');
    }
    const datei = `abgriff-${z.art}-${z.nr}-${kennung}.f32`;
    ag.abgriffDatei = datei;                                               // /e/abgriff 0: the core wrote it for this run
    let groesse = -1;
    try { groesse = (await fs.promises.stat(path.join(ag.zugang.arbeitsordner(), datei))).size; } catch { /* missing */ }
    if (!Number.isInteger(e.frames) || e.frames < 1 || groesse !== e.frames * 8) {
      fehl('resample_fehler', `the tap file has ${groesse} bytes, expected ${e.frames} frames x 8; nothing was saved`);
    }
    return { datei, kennung, frames: e.frames };
  } finally {
    ende.weg();
    ag.abbruch.delete(id);
  }
}

// the tap file of this run is only the way to the WAV: removed in every outcome, but only one this run wrote (/e/abgriff 0)
function verwirfAbgriffDatei(ag: Ausgabe): void {
  const name = ag.abgriffDatei;
  ag.abgriffDatei = null;
  if (name === null) return;
  try { fs.rmSync(path.join(ag.zugang.arbeitsordner(), name), { force: true }); } catch (e) {
    ag.ctx.log({ typ: 'proj_resample_waise', datei: name, fehler: (e as Error).message });
  }
}
