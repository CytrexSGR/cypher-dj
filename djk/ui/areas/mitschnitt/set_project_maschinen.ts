// Set to project, the groove machines: every run of a machine place that overlaps the recording becomes an arrangement group
// (project/machine_arrangement.ts), built from the box that played it. A box swapped on a place while recording left its content in the journal
// (`maschine_inhalt`, machine_journal.ts); the box on the place at the stop stands in the saved live copy.
import { fuehreListeAus } from '../../project/commands.ts';
import { maschineAmPlatz } from '../../project/commands_machine.ts';
import { masterBeats } from '../../project/machine_ausrollen.ts';
import { maschineZuArrangement } from '../../project/machine_arrangement.ts';
import { machineRoom } from '../../project/machine_room.ts';
import { tracksOf } from '../../project/machine_life_project.ts';
import { laufZuAbschnitten, leseDatei, MAX_LAEUFE, type Lauf } from '../../project/machine_history.ts';
import { knopfBahnen } from '../../project/set_project_window.ts';
import type { Journal, SetDeps, SpurAntwort, Zeile } from '../../project/set_project.ts';
import type { Gruppe, Projekt, Spur } from '../../project/model.ts';
import type { PlaceNumber } from '../../project/model_types.ts';
import { rastend } from '../proj/session_helpers.ts';
import { pultPlaceIds } from '../../../contract/pult.ts';

const EPS = 1e-9;
const zahl = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/** One box of a place and the kern beats it stood there; `stand` null when nothing tells what was in it. */
interface Kiste { von: number; bis: number; stand: Projekt | null; gruppeId: string | null; ohneMischer?: boolean }

const gruppeAm = (p: Projekt, platz: number): string | null => {
  const e = (p.plaetze ?? [])[platz - 1] as { typ?: string; gruppe?: string } | undefined;
  return e?.typ === 'maschine' && e.gruppe && (p.gruppen ?? []).some((g) => g.id === e.gruppe && g.maschine) ? e.gruppe : null;
};

/** The live copy with the box of a `maschine_inhalt` line back on its place; a source for the conversion only, never stored. */
function mitKiste(live: Projekt, platz: number, z: Zeile): Projekt {
  const p = structuredClone(live);
  const id = z.gruppe_id as string;
  const gruppe = { nr: 0, farbe: '#888888', fader_db: 0, pan: 0, mute: false, solo: false, gefaltet: false, ...(z.gruppe ?? {}),
    id, name: z.name, maschine: z.maschine } as Gruppe;
  const spuren = (z.spuren as Partial<Spur>[]).map((s) => ({ art: 'instrument', farbe: '#888888', fader_db: 0, pan: 0, mute: false, solo: false,
    ...structuredClone(s), clips: [], ausgang: { art: 'gruppe', id } }) as Spur);
  const ids = new Set(spuren.map((s) => s.id));
  p.gruppen = [...(p.gruppen ?? []).filter((g) => g.id !== id), gruppe];
  p.spuren = [...p.spuren.filter((s) => !ids.has(s.id)), ...spuren];
  const plaetze = [...(p.plaetze ?? [])];
  plaetze[platz - 1] = { typ: 'maschine', gruppe: id } as never;
  p.plaetze = plaetze;
  return p;
}

/** The boxes of `platz` over the recording, oldest first. */
function kisten(live: Projekt, platz: number, journal: Journal): Kiste[] {
  const neustart = journal.zeilen.map((z) => z.art).lastIndexOf('neustart');
  const zeilen = journal.zeilen.slice(neustart + 1).filter((z) => z.art === 'maschine_inhalt' && z.platz === platz && zahl(z.beat)
    && typeof z.gruppe_id === 'string' && z.maschine && Array.isArray(z.spuren)).sort((a, b) => a.beat - b.beat);
  const aus: Kiste[] = zeilen.map((z, i) => ({ von: i === 0 ? -Infinity : zeilen[i - 1].beat, bis: z.beat as number,
    stand: mitKiste(live, platz, z), gruppeId: z.gruppe_id as string, ...(z.gruppe ? {} : { ohneMischer: true }) }));
  const jetzt = gruppeAm(live, platz);
  aus.push({ von: zeilen.length ? zeilen[zeilen.length - 1].beat : -Infinity, bis: Infinity, stand: jetzt === null ? null : live, gruppeId: jetzt });
  // the head names the box that stood there when the recording started: another one now means a swap the journal did not see
  const kopf = ((journal.kopf.maschinen ?? []) as Zeile[]).find((x) => x?.platz === platz)?.gruppe_id;
  if (typeof kopf === 'string' && aus[0].gruppeId !== kopf) aus[0].stand = null;
  return aus;
}

/** The part of a run that one box played: its own launches, ended where the box left. */
function anteil(l: Lauf, k: Kiste): Lauf | null {
  const eintraege = l.eintraege.filter((e) => e.ab_beat >= k.von - EPS && e.ab_beat < k.bis - EPS);
  if (eintraege.length === 0) return null;
  const stopp = Math.min(l.stopp_beat ?? Infinity, k.bis);
  // replaced cells belong to the box they were replaced in (the swap itself writes one, a beat after at the latest)
  const rows = l.rows?.filter((r) => r.bis_beat > k.von + 1 && (k.bis === Infinity || r.bis_beat < k.bis));
  const { stopp_beat: _s, rows: _r, ...rest } = l;
  return { ...rest, start_beat: eintraege[0].ab_beat, eintraege, ...(stopp < Infinity ? { stopp_beat: stopp } : {}), ...(rows?.length ? { rows } : {}) };
}

/** The part of a run inside the recording. */
function zuschneiden(l: Lauf, B0: number, endBeat: number): Lauf | null {
  const e = l.eintraege.map((x, i) => ({ x, bis: i + 1 < l.eintraege.length ? l.eintraege[i + 1].ab_beat : (l.stopp_beat ?? Infinity) }));
  const drin = e.filter((s) => s.bis > B0 + EPS && s.x.ab_beat < endBeat - EPS);
  if (drin.length === 0) return null;
  const eintraege = drin.map((s) => ({ muster: s.x.muster, ab_beat: Math.max(s.x.ab_beat, B0) }));
  const letztesEnde = drin[drin.length - 1].bis;
  const stopp = Math.min(l.stopp_beat ?? Infinity, endBeat);
  // LIFE and the replaced cells carry absolute beats: they go on as they are, so the export writes what was heard and not only the stored patterns
  return { start_beat: eintraege[0].ab_beat, eintraege, fill: l.fill, ...(letztesEnde > endBeat || l.stopp_beat !== undefined ? { stopp_beat: stopp } : {}),
    ...(l.life ? { life: l.life } : {}), ...(l.rows ? { rows: l.rows } : {}) };
}

/** Where the runs come from: the run lines of the journal, the history in its end line, or (no end line) the history of the live container. */
export type LaufQuelle = 'zeilen' | 'ende' | 'historie';

export function maschinenHaken(live: Projekt, verlaufRoh: unknown, journal: Journal, quelle: LaufQuelle):
  { starts(B0: number, endBeat: number): number[]; haken: NonNullable<SetDeps['maschinen']> } {
  let plaetze: Record<string, Lauf[]> = {};
  try { plaetze = leseDatei({ schema: 2, plaetze: verlaufRoh }, quelle === 'zeilen').plaetze; } catch { /* no history */ }
  // a history keeps the last runs of a place only; a full one may have dropped the first runs of a long recording
  const voll = new Map(quelle === 'zeilen' ? [] : Object.entries(plaetze).filter(([, ls]) => ls.length >= MAX_LAEUFE).map(([k, ls]) => [k, ls[0].start_beat]));
  // a run that starts before the one ahead of it in the list belongs to a newer core life: what came before it never played in this recording
  for (const [k, ls] of Object.entries(plaetze)) {
    let ab = 0;
    for (let i = 1; i < ls.length; i++) if (ls[i].start_beat < ls[i - 1].start_beat) ab = i;
    plaetze[k] = ls.slice(ab);
  }
  return {
    starts: (B0, endBeat) => Object.values(plaetze).flatMap((ls) => ls.flatMap((l) => zuschneiden(l, B0, endBeat)?.eintraege.map((x) => x.ab_beat) ?? [])),
    haken: (gebaut, z) => {
      let projekt = gebaut, zuGross = false;
      const hinweise: string[] = [], spuren: SpurAntwort[] = [], gruppen: { platz: number; gruppe_id: string }[] = [];
      const takt = (beat: number): number => Math.floor((beat - z.B0) / z.taktBeats + EPS) + 1;
      for (const [platzTxt, alle] of Object.entries(plaetze)) {
        const platz = Number(platzTxt) as PlaceNumber;
        if (alle.length === 0) continue;
        const erster = voll.get(platzTxt);
        if (erster !== undefined && erster > z.B0 + EPS && erster < z.endBeat) {
          hinweise.push(`machine place ${platz}: the history keeps the last ${MAX_LAEUFE} runs only; earlier runs before bar ${takt(erster)} may be missing`);
        }
        let unbekannt: { von: number; bis: number } | undefined;
        const verweigert = new Map<string, number[]>();   // reason -> the bars of the runs it hit
        for (const kiste of kisten(live, platz, journal)) {
          const laeufe = alle.flatMap((l) => { const a = anteil(l, kiste); const t = a && zuschneiden(a, z.B0, z.endBeat); return t ? [t] : []; });
          if (laeufe.length === 0) continue;
          if (kiste.stand === null) {
            const bis = Math.max(...laeufe.map((l) => l.stopp_beat ?? z.endBeat));
            unbekannt = { von: Math.min(unbekannt?.von ?? Infinity, laeufe[0].start_beat), bis: Math.max(unbekannt?.bis ?? -Infinity, bis) };
            continue;
          }
          const quelle = kiste.stand;
          const g = maschineAmPlatz(quelle, platz), m = g.maschine!;
          const sp = quelle.spuren.filter((s) => s.ausgang?.id === g.id && s.mzellen);
          let gruppeId: string | undefined;
          for (const l of laeufe) {
            const abschn = laufZuAbschnitten(l, (muster) => masterBeats(m, sp.map((s) => s.mzellen?.[muster - 1] ?? null)));
            if (abschn.length === 0) continue;
            try {
              const r = maschineZuArrangement(projekt, { maschine: m, spuren: sp, name: `Live ${pultPlaceIds[platz - 1]}`, room: machineRoom(quelle, g) }, abschn, {
                ab_beat: l.eintraege[0].ab_beat - z.B0, ...(gruppeId ? { gruppe_id: gruppeId } : {}),
                life: { tracks: tracksOf(quelle, g, sp), state: null },   // LIFE plays what the history recorded; nothing recorded = the stored patterns
                rastend: (i) => {
                  const gd = sp[i]?.geraet as { name?: string; graph?: string } | undefined;
                  return gd?.name === 'bk' && gd.graph ? new Set(rastend(gd.graph) ?? Array.from({ length: 64 }, (_, k) => k)) : new Set<number>();
                } });
              projekt = fuehreListeAus(projekt, r.befehle).projekt;
              gruppeId = (projekt.gruppen ?? []).find((x) => x.name === r.bericht.gruppe_name)?.id;
              for (const s of r.bericht.spuren) {
                const id = projekt.spuren.find((x) => x.name === s.name && x.ausgang?.id === gruppeId)?.id ?? '';
                spuren.push({ spur_id: id, name: s.name, quelle: `maschine ${platz}`, clips: s.clips });
              }
              hinweise.push(...r.bericht.hinweise.map((h) => `machine ${platz}: ${h}`));
            } catch (e) {
              const grund = (e as Error).message;
              if ((e as { grund?: unknown }).grund === 'zu_gross') zuGross = true;
              verweigert.set(grund, [...(verweigert.get(grund) ?? []), takt(l.eintraege[0].ab_beat)]);
            }
          }
          if (gruppeId === undefined) continue;
          gruppen.push({ platz, gruppe_id: gruppeId });
          if (kiste.ohneMischer) hinweise.push(`machine place ${platz}: the levels of a box that was taken off the place are not in the journal`);
          const paare = sp.flatMap((s, t) => {
            const neu = projekt.spuren.find((x) => x.ausgang?.id === gruppeId && (x.name === `T${t + 1}` || x.name === `RB${t + 1}`));
            return neu ? [{ live: s.id, neu: neu.id }] : [];
          });
          projekt = structuredClone(projekt);
          const k = knopfBahnen(projekt, paare, journal.kopf, journal.maschine ?? [], platz, z.B0, z.endBeat);
          if (k.ohne.length) hinweise.push(`machine ${platz}: rides without a lane in the arrangement: ${k.ohne.join(', ')}`);
          if (k.sperren.length) hinweise.push(`machine ${platz}: step locks of ${k.sperren.join(', ')} add onto the knob ride`);
        }
        for (const [grund, takte] of verweigert) hinweise.push(`machine ${platz}: the runs from bar ${takte.join(', ')} were not converted (${grund})`);
        if (unbekannt) {
          hinweise.push(`machine place ${platz}: the box that played in bars ${takt(unbekannt.von)} to ${Math.ceil((unbekannt.bis - z.B0) / z.taktBeats - EPS)} `
            + 'is not in the journal or the saved live copy; those runs are silent');
        }
      }
      if (quelle === 'historie') {
        const maschine = (live.plaetze ?? []).some((x) => x.typ === 'maschine') || ((journal.kopf.maschinen ?? []) as Zeile[]).length > 0;
        if (gruppen.length) {
          hinweise.push('the journal has no end line: the machine runs come from the history of the live container, check them against the recording');
        } else if (maschine) hinweise.push('the journal has no end line and no run of the history reaches into it: machine runs are missing');
      }
      return { projekt, hinweise, spuren, gruppen, ...(zuGross ? { zu_gross: true } : {}) };
    },
  };
}
