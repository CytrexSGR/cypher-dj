// Paket 1.13 Slice 7 (G08, AK27): reine Merge-Rechnung. Plan und Ablehnungen (D6, D7, D9, D10), Regler-Datei des Renders (D3, D6), Wiedergabe-Ausschnitt (P5),
// der neue Stand (D5) und die Veraltet-Prüfung (D12). Kein fs, kein Prozess.
import { fuehreListeAus } from './commands.ts';
import { gruppenKette, routingRegler } from './render.ts';
import { nachkommen } from './routing_rules.ts';
import { beatsAusSek, hatKarte, stempelKarte, type MitTempo } from './tempo_rechnung.ts';
import { brauchtFreeze, istWirt } from './freeze.ts';
import {
  MAX_MOD_ZIELE, MAX_SPUREN, istSendZiel, SAMPLERATE, herkunft, kanonisch, spurSicht, sucheSpur, type Gruppe, type Herkunft, type ModZiel,
  type Projekt, type Spur,
} from './model.ts';
import { FORM_NAME, FORM_NR, sendLanen } from './envelope_send.ts';
import type { Punkt } from './lane.ts';

// The pan of a track strip is a balance with 0 dB at the centre (core: balance_gain). The render holds the pan of the sources, the new track plays it
// at pan 0 and fader 0, so its clip carries no gain.
export const EPS = 1e-9;

export class MergeFehler extends Error {
  readonly grund: string;
  constructor(grund: string, text: string) { super(text); this.grund = grund; }
}
const ab = (grund: string, text: string): never => { throw new MergeFehler(grund, text); };

export interface MergePlan {
  spurIds: string[]; von: number; bis: number; ausgang: string | null; index: number; name: string; solo: boolean; ausserhalb: boolean;
  tempo: number; sicht: string;
  sends: { id: string; db: number }[];   // slice 3: the sends all sources share (the new track takes them over)
  rides: SendRide[];                     // the send lanes all sources share (envelopes folded in), for the new track
  sendMods: SendMod[];                   // the modulator targets on those sends all sources share
  // nested groups: the bounced group. The sources sit in it or in groups below it; the new track plays into it (`ausgang`), the groups strictly between
  // the sources and it sound in the render (see zwischenGruppen). Absent: all sources share one target, as always.
  unter?: string;
}

/** What the send of a source into one return does over time: its send lane and the send envelopes of its MIDI clips, as the playback folds them. */
export interface SendRide { return_id: string; punkte: Punkt[]; gesperrt?: true }
export type SendMod = { mod: string } & Omit<ModZiel, 'strang_id'>;

function sendRides(p: Projekt, s: Spur): SendRide[] {
  const retNr = new Map((p.returns ?? []).map((r) => [r.id, r.nr]));
  return sendsSortiert(s).flatMap(({ id }): SendRide[] => {
    const ziel = `send.${retNr.get(id)!}` as const, lane = s.automation?.find((l) => l.ziel === `send.${id}`);
    let punkte = lane?.punkte.map((q) => ({ ...q }));
    if (s.clips.some((c) => c.art === 'midi' && c.huellkurven?.some((h) => h.ziel === `send.${id}`))) {
      const basis = lane ? [{ ziel, punkte: lane.punkte.map((q): [number, number, number] => [q.beat, q.wert, FORM_NR[q.form ?? 'linear']]) }] : [];
      punkte = sendLanen(basis, s.clips, s, retNr).find((l) => l.ziel === ziel)!.punkte.map(([beat, wert, f]) => ({ beat, wert, form: FORM_NAME[f] }));
    }
    return punkte ? [{ return_id: id, punkte, ...(lane?.gesperrt ? { gesperrt: true as const } : {}) }] : [];
  });
}

const sendMods = (p: Projekt, id: string): SendMod[] => (p.modulatoren ?? []).flatMap((m) => m.ziele
  .filter((z) => z.strang_id === id && istSendZiel(z.ziel)).map(({ strang_id: _s, ...z }) => ({ mod: m.id, ...z })))
  .sort((a, b) => (kanonisch(a) < kanonisch(b) ? -1 : 1));

// The first modulator without room for the send targets of the new track. Moving a target off a source instead would take the source's modulation
// away without a word.
const vollerModulator = (p: Projekt, mods: SendMod[]) =>
  (p.modulatoren ?? []).find((m) => m.ziele.length + mods.filter((x) => x.mod === m.id).length > MAX_MOD_ZIELE);

// The groups strictly between the sources and the group `unter`: the chain of each source's target up to, not including, `unter`. Their fader, pan and
// mute are part of the bounced sound (the new track plays into `unter`, which then acts once). Empty when every source plays into `unter` directly.
export function zwischenGruppen(p: Projekt, ids: string[], unter: string | null | undefined): Gruppe[] {
  if (!unter) return [];
  const aus = new Map<string, Gruppe>();
  for (const id of ids) {
    const s = sucheSpur(p, id);
    if (!s?.ausgang) continue;
    for (const g of gruppenKette(p, s.ausgang.id)) { if (g.id === unter) break; aus.set(g.id, g); }
  }
  return [...aus.values()].sort((a, b) => a.nr - b.nr);
}

// The followers that move a rendered strip, and the tracks outside `ids` they listen to: the render needs those tracks (muted) or the ducking is lost
function ausloeser(p: Projekt, ids: string[], unter?: string): { folger: NonNullable<Projekt['modulatoren']>; spuren: Spur[] } {
  const ziele = new Set([...ids, ...zwischenGruppen(p, ids, unter).map((g) => g.id)]);
  const folger = (p.modulatoren ?? []).filter((m) => m.art === 'folger' && m.an !== false && !ids.includes(m.quelle!)
    && m.ziele.some((z) => ziele.has(z.strang_id)));
  return { folger, spuren: p.spuren.filter((s) => folger.some((m) => m.quelle === s.id) && !(istWirt(s) && !s.freeze)) };
}
const ohneDekodiert = (s: Spur): unknown => {
  const sicht = JSON.parse(JSON.stringify(spurSicht(s))) as { clips: Record<string, unknown>[] };
  for (const c of sicht.clips) delete c.dekodiert;
  return sicht;
};

// Alles, was den Klang der Quellen und ihren Platz bestimmt, ohne `dekodiert` (ein Dekodierzustand ändert den Klang nicht,
// sonst wäre jeder Merge "veraltet"), dazu Fader, Pan, Mute, Solo, Ziel und das Tempo (die WAV ist in Sekunden fest).
export function mergeSicht(p: Projekt, ids: string[], unter?: string): string {
  const zwischen = zwischenGruppen(p, ids, unter).map((g) => ({ id: g.id, fader_db: g.fader_db, pan: g.pan, mute: g.mute, ausgang: g.ausgang?.id ?? null }));
  const still = ausloeser(p, ids, unter);
  return kanonisch({
    ...(zwischen.length ? { zwischen } : {}),
    ...(still.spuren.length ? { ausloeser: { folger: still.folger, spuren: still.spuren.map(ohneDekodiert) } } : {}),
    tempo: p.tempo_bpm,
    ...stempelKarte(p),                                  // D5: a map set after the plan makes the stamp stale (absent without a map)
    spuren: ids.map((id) => {
      const s = sucheSpur(p, id);
      if (!s) return null;
      const mods = sendMods(p, id);
      return { sicht: ohneDekodiert(s), fader_db: s.fader_db, pan: s.pan, mute: s.mute, solo: s.solo, ausgang: s.ausgang?.id ?? null, sends: sendsSortiert(s),
        ...(mods.length ? { mods } : {}) };
    }),
  });
}

// slice 3: the sends of a track sorted by return id, so that two lists compare by content
export const sendsSortiert = (s: Spur): { id: string; db: number }[] => [...(s.sends ?? [])].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

// E2: the end of a freeze is the beat its seconds reach from its start, under a map by the map
export function liegtAusserhalb(s: Spur, von: number, bis: number, p: MitTempo): boolean {
  if (s.clips.some((c) => c.start_beat < von - EPS || c.start_beat + c.laenge_beats > bis + EPS)) return true;
  if (!s.freeze) return false;
  const f0 = s.freeze.von_beat ?? 0;
  const f1 = hatKarte(p) ? f0 + beatsAusSek(p, f0, s.freeze.frames / SAMPLERATE) : f0 + (s.freeze.frames / SAMPLERATE) * (p.tempo_bpm / 60);
  return f0 < von - EPS || f1 > bis + EPS;
}

// 1.14 slice 4 (bounce, spec D5): `opt.min` 1 lets one source through (bounce to new track), `opt.praefix` names the new track (default 'Merge: ')
export function mergePlan(p: Projekt, a: { spur_ids?: unknown; von_beat?: unknown; bis_beat?: unknown }, quelle: Herkunft,
  opt: { min?: number; praefix?: string; unter?: string } = {}): MergePlan {
  const roh = a.spur_ids, min = opt.min ?? 2;
  if (!Array.isArray(roh) || roh.length < min || roh.length > MAX_SPUREN || roh.some((x) => typeof x !== 'string') || new Set(roh).size !== roh.length) {
    ab('argument_ungueltig', `spur_ids: ${min} or more distinct track ids expected`);
  }
  const ids = roh as string[];
  for (const k of ['von_beat', 'bis_beat'] as const) {
    if (typeof a[k] !== 'number' || !Number.isFinite(a[k] as number)) ab('argument_ungueltig', `${k}: a number is required`);
  }
  const von = a.von_beat as number, bis = a.bis_beat as number;
  const spuren = ids.map((id) => sucheSpur(p, id) ?? ab('spur_unbekannt', id));
  if (quelle === 'cypher' && spuren.some((s) => herkunft(s) === 'andreas')) {
    ab('merge_andreas_spur', 'Cypher may not merge a track of the human: it would be muted');
  }
  for (const s of spuren) {
    if (brauchtFreeze(s)) ab('merge_freeze_noetig', `${s.name} has notes that are not frozen; freeze it first (proj_freeze)`);
  }
  const ziele = new Set(spuren.map((s) => s.ausgang?.id ?? null));
  if (opt.unter !== undefined) {   // a group bounce: the sources may sit in the group or below it; the new track plays into the group
    const unten = new Set([opt.unter, ...nachkommen(p, opt.unter).gruppen]);
    if (spuren.some((s) => !s.ausgang || !unten.has(s.ausgang.id))) ab('merge_gruppen', `the tracks do not all play into group ${opt.unter}`);
    const zw = zwischenGruppen(p, ids, opt.unter);
    if (zw.some((g) => (g.inserts ?? []).length > 0)) {
      ab('merge_inserts', `a group inside group ${opt.unter} has an insert chain; remove the inserts of the inner groups and bounce again`);
    }
    if (zw.some((g) => (g.sends ?? []).length > 0)) {
      ab('merge_sends', `a group inside group ${opt.unter} has sends; remove the sends of the inner groups and bounce again`);
    }
    ziele.clear(); ziele.add(opt.unter);
  }
  if (ziele.size !== 1) {
    ab('merge_gruppen', 'the tracks feed different groups or the master; merge tracks of one group, or of the master');
  }
  if (spuren.some((s) => s.solo) && !spuren.every((s) => s.solo)) ab('merge_teil_solo', 'some of the tracks are solo; solo all of the tracks or none');
  if (p.spuren.length >= MAX_SPUREN) ab('merge_keine_spur_frei', `all ${MAX_SPUREN} tracks are used`);
  // slice 4: a merge would silently drop the chain of a source (the new track carries none), so any chain on a source is refused
  if (spuren.some((s) => (s.inserts ?? []).length > 0)) {
    ab('merge_inserts', 'a track has an insert chain; remove the inserts of the tracks (or freeze the sound some other way) and merge again');
  }
  // slice 3: the merge renders dry, the new track takes over the sends of the sources, but only if all sources have identical sends
  // (the send is post fader and linear, so (sum of source * fader) * send equals the sum of the single sends only for the same send)
  const erste = JSON.stringify(sendsSortiert(spuren[0]));
  if (spuren.some((s) => JSON.stringify(sendsSortiert(s)) !== erste)) {
    ab('merge_sends', 'the tracks have different sends; give the tracks identical sends (same returns, same levels), or none, and merge again, '
      + 'or bounce the tracks one by one');
  }
  // the rides of those sends go onto the new track; one track can hold them only when all sources do the same
  const rides = spuren.map((s) => sendRides(p, s)), mods = spuren.map((s) => sendMods(p, s.id));
  const klang = (i: number): string => kanonisch([rides[i].map((r) => [r.return_id, r.punkte.map((q) => [q.beat, q.wert, q.form ?? 'linear'])]), mods[i]]);
  if (spuren.some((_, i) => klang(i) !== klang(0))) {
    ab('merge_sends', 'the tracks ride their sends differently (send lanes, send envelopes or send modulation) and one new track cannot keep both: '
      + 'bounce the tracks one by one (Bounce to New Track with a single track)');
  }
  const voll = vollerModulator(p, mods[0]);
  if (voll) {
    ab('merge_sends', `modulator ${voll.name ?? voll.id} is full (${MAX_MOD_ZIELE} targets), so the new track cannot get the send modulation too: `
      + 'remove a target from it and try again');
  }
  return {
    spurIds: ids, von, bis, ausgang: [...ziele][0], index: Math.max(...spuren.map((s) => p.spuren.indexOf(s))) + 1,
    name: ((opt.praefix ?? 'Merge: ') + spuren.map((s) => s.name).join(' + ')).slice(0, 80), solo: spuren.every((s) => s.solo),
    ausserhalb: spuren.some((s) => liegtAusserhalb(s, von, bis, p)), tempo: p.tempo_bpm, sicht: mergeSicht(p, ids, opt.unter),
    sends: sendsSortiert(spuren[0]).map((x) => ({ ...x })),
    rides: rides[0].map((r, i) => ({ ...r, ...(rides.some((x) => x[i].gesperrt) ? { gesperrt: true as const } : {}) })), sendMods: mods[0],
    ...(opt.unter !== undefined ? { unter: opt.unter } : {}),
  };
}

// Regler-Datei des Renders (--spur-regler): Quellen mit ihrem Fader, Pan und Mute, alle anderen Spuren stumm, Solo überall aus,
// Gruppen neutral (sie wirken später einmal auf der neuen Spur), kein pm/fader (D3, D6). Ausnahme verschachtelt (unter): die Gruppen zwischen den Quellen
// und der gebouncten Gruppe klingen mit Fader, Pan und Mute des Projekts, denn die neue Spur spielt erst in `unter`.
export function mergeRegler(p: Projekt, ids: string[], unter?: string): Record<string, number> {
  const r: Record<string, number> = {};
  for (let n = 1; n <= MAX_SPUREN; n++) { r[`spur/${n}/mute`] = 1; r[`spur/${n}/solo`] = 0; }
  for (const id of ids) {
    const s = sucheSpur(p, id);
    if (!s) continue;
    r[`spur/${s.nr}/fader`] = s.fader_db; r[`spur/${s.nr}/pan`] = s.pan; r[`spur/${s.nr}/mute`] = s.mute ? 1 : 0;
  }
  for (const g of p.gruppen ?? []) {
    r[`grp/${g.nr}/fader`] = 0; r[`grp/${g.nr}/pan`] = 0; r[`grp/${g.nr}/mute`] = 0; r[`grp/${g.nr}/solo`] = 0;
  }
  for (const g of zwischenGruppen(p, ids, unter)) { r[`grp/${g.nr}/fader`] = g.fader_db; r[`grp/${g.nr}/pan`] = g.pan; r[`grp/${g.nr}/mute`] = g.mute ? 1 : 0; }
  Object.assign(r, routingRegler(p, { trocken: true }));   // slice 3: dry, the Sends are not part of the render tap
  return r;
}

// Drops the modulation targets that `weg` names from a render snapshot (a modulator without targets goes): what stays live may not be baked in as well
export function ohneModZiele(q: Projekt, weg: (z: ModZiel, mod: string) => boolean): void {
  const rest = (q.modulatoren ?? []).map((m) => ({ ...m, ziele: m.ziele.filter((z) => !weg(z, m.id)) })).filter((m) => m.ziele.length > 0);
  if (rest.length > 0) q.modulatoren = rest; else delete q.modulatoren;
}

// Der Snapshot für den Render (P5): nur die gewählten Spuren, Gruppen bleiben; eine Wirt-Spur ohne Freeze rendert nicht.
export function mergeWiedergabe(p: Projekt, ids: string[], unter?: string): Projekt {
  const q = structuredClone(p);
  // the groups the result plays through again (all but those between the sources and `unter`) lose their fader lane: a lane beats the neutral grp row of
  // mergeRegler, so it would be baked into the file and then act on it a second time
  const zwischen = new Set(zwischenGruppen(p, ids, unter).map((g) => g.id));
  for (const g of q.gruppen ?? []) {
    if (zwischen.has(g.id) || !g.automation?.some((l) => l.ziel === 'fader')) continue;
    g.automation = g.automation.filter((l) => l.ziel !== 'fader');
    if (g.automation.length === 0) delete g.automation;
  }
  const still = new Set(ausloeser(p, ids, unter).spuren.map((s) => s.id));
  q.spuren = q.spuren.filter((s) => still.has(s.id) || (ids.includes(s.id) && !(istWirt(s) && !s.freeze)));
  // the render is dry (mergeRegler writes the send rows at -200) and a send lane would win over that row in the core: the snapshot has none.
  // A trigger track stays muted (mergeRegler), so no lane of it may open it.
  for (const s of q.spuren) {
    if (!s.automation) continue;
    s.automation = s.automation.filter((l) => !istSendZiel(l.ziel) && !(still.has(s.id) && ['mute', 'solo', 'fader'].includes(l.ziel)));
    if (s.automation.length === 0) delete s.automation;
  }
  return q;
}

// D5: eine Kopie, jeder Befehl einzeln über fuehreListeAus (Muster project/stems.ts); die Quell-Spuren werden stumm.
export function baueMergeProjekt(p0: Projekt, z: MergePlan, datei: { sha256: string; pfad: string }, quelle: Herkunft):
  { projekt: Projekt; spurId: string; lanesVerworfen: number } {
  const lauf = (p: Projekt, b: unknown): Projekt => fuehreListeAus(p, [b], { quelle, karteStempeln: p0 }).projekt;
  let p = lauf(p0, { befehl: 'spur_neu', art: 'audio', name: z.name });
  const id = p.spuren[p.spuren.length - 1].id;                                   // spur_neu hängt hinten an
  p = lauf(p, { befehl: 'spur_verschieben', spur_id: id, index: z.index });
  if (z.ausgang !== null) p = lauf(p, { befehl: 'ziel_setzen', strang_id: id, ausgang: { art: 'gruppe', id: z.ausgang } });
  if (z.solo) p = lauf(p, { befehl: 'spur_aendern', spur_id: id, solo: true });
  p = lauf(p, { befehl: 'clip_neu', spur_id: id, art: 'audio', start_beat: z.von, laenge_beats: z.bis - z.von,
    sha256: datei.sha256, pfad_hinweis: datei.pfad, name: z.name });
  for (const x of z.sends) p = lauf(p, { befehl: 'send_setzen', strang_id: id, return_id: x.id, db: x.db });   // same undo step
  for (const r of z.rides) {
    p = lauf(p, { befehl: 'auto_neu', spur_id: id, ziel: `send.${r.return_id}`, punkte: r.punkte });
    if (r.gesperrt) p = lauf(p, { befehl: 'auto_aendern', lane_id: sucheSpur(p, id)!.automation!.at(-1)!.id, gesperrt: true });
  }
  if (z.sendMods.length) {
    p = { ...p, modulatoren: p.modulatoren!.map((m) => {
      const neu = z.sendMods.filter((x) => x.mod === m.id).map(({ mod: _m, ...x }) => ({ strang_id: id, ...x }));
      return neu.length ? { ...m, ziele: [...m.ziele, ...neu] } : m;
    }) };
  }
  for (const q of z.spurIds) p = lauf(p, { befehl: 'spur_aendern', spur_id: q, mute: true });
  // slice 2 (E10): a muted source drops its mute and solo lanes (mute wins over solo in the kern: a mute lane would make the muted source audible next
  // to the merged audio, a solo lane would silence the other tracks); fader, pan and geraet.* stay. Locked lanes go too (merge is a deliberate command,
  // Undo restores them). Directly on the fresh copy, not via auto_loeschen, which refuses locked lanes. An emptied list loses its key.
  let lanesVerworfen = 0;
  for (const q of z.spurIds) {
    const s = sucheSpur(p, q);
    if (!s?.automation) continue;
    const rest = s.automation.filter((l) => l.ziel !== 'mute' && l.ziel !== 'solo');
    lanesVerworfen += s.automation.length - rest.length;
    if (rest.length > 0) s.automation = rest; else delete s.automation;
  }
  return { projekt: p, spurId: id, lanesVerworfen };
}

// D12: null = die Quellen sind noch die vom Start; sonst der Grund
export function pruefeMergeNochGleich(p: Projekt, z: MergePlan): 'veraltet' | 'merge_keine_spur_frei' | null {
  if (mergeSicht(p, z.spurIds, z.unter) !== z.sicht || vollerModulator(p, z.sendMods)) return 'veraltet';
  if (p.spuren.length >= MAX_SPUREN) return 'merge_keine_spur_frei';
  return null;
}
