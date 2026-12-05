// Track structure on the deck (task 3): pure mapping of the stored `abschnitte` layer onto a loaded deck, and the suggested cues.
// Store quarters are source beats of the audio; the audio of quarter q is frame `esf + q * fpb` and deck beat `q - v / fpb`
// (the deck's beat counting includes the grid offset v, see the plan "Coordinates").
import type { Hotcue } from './deck_operation.ts';

export const FARBE: Record<string, string> = { intro: '#58d66b', aufbau: '#e0a33e', drop: '#ff5a1f', break: '#3b8cff', outro: '#2fd6c3', 'mix in': '#f5e05a' };

export type Eintrag = Record<string, unknown>;
export type Karte = { esf: number; fpb: number; v: number; eins: number };
export type AbschnittSicht = { name: string; farbe?: string; von_frame: number; bis_frame: number; von_quell_beat: number; bis_quell_beat: number;
  takt: number; takte: number; grad: string };
export type Vorschlag = { rang: number; name: string; farbe: string; frame: number; quell_beat: number; takt: number; da: boolean };

const RANG: Record<string, number> = { initial: 0, erkannt: 1, justiert: 2, bestaetigt: 3 };
const DROP_MIN_VIERTEL = 32;   // a break is suggested from 8 bars on
const r3 = (x: number): number => Math.round(x * 1000) / 1000;
const zahl = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : NaN);
const takt = (quellBeat: number, eins: number): number => Math.floor((quellBeat - eins) / 4) + 1;

type Lauf = { name: string; von: number; bis: number; grad: string };

// adjacent entries of one name read as one section (the producer merges its own, a correction by hand may leave neighbours of one name)
function laeufe(eintraege: Eintrag[]): Lauf[] {
  const aus: Lauf[] = [];
  for (const x of eintraege) {
    const von = zahl(x.von_viertel), bis = zahl(x.bis_viertel);
    if (typeof x.name !== 'string' || !(bis > von)) continue;
    const grad = typeof x.grad === 'string' && x.grad in RANG ? x.grad : 'erkannt';
    const l = aus[aus.length - 1];
    if (l && l.name === x.name && l.bis === von) { l.bis = bis; if (RANG[grad] < RANG[l.grad]) l.grad = grad; }
    else aus.push({ name: x.name, von, bis, grad });
  }
  return aus;
}

export function abschnittSicht(eintraege: Eintrag[], k: Karte): AbschnittSicht[] {
  return laeufe(eintraege).map((l) => {
    const vq = r3(l.von - k.v / k.fpb), bq = r3(l.bis - k.v / k.fpb);
    const farbe = FARBE[l.name];
    return { name: l.name, ...(farbe ? { farbe } : {}), von_frame: Math.round(k.esf + l.von * k.fpb), bis_frame: Math.round(k.esf + l.bis * k.fpb),
      von_quell_beat: vq, bis_quell_beat: bq, takt: takt(vq, k.eins), takte: Math.round((l.bis - l.von) / 4), grad: l.grad };
  });
}

// mix in (the first bar of the first full run, `voll` or `drop`, when that is not the first section of the track), the first drop, the outro, then the other
// drops and every break of 8 bars or more in time order; `voll` and `unbekannt` give no suggestion of their own
export function vorschlaege(eintraege: Eintrag[], k: Karte, hotcues: Record<string, Hotcue | null> | undefined): Vorschlag[] {
  const l = laeufe(eintraege);
  const stellen: { name: string; q: number }[] = [];
  const voll = l.findIndex((x) => x.name === 'voll' || x.name === 'drop');
  if (voll > 0 && l[voll].name === 'voll') stellen.push({ name: 'mix in', q: l[voll].von });
  const drops = l.filter((x) => x.name === 'drop'), outro = l.find((x) => x.name === 'outro');
  if (drops[0]) stellen.push({ name: 'drop', q: drops[0].von });
  if (outro) stellen.push({ name: 'outro', q: outro.von });
  for (const x of l) {
    if (x === drops[0]) continue;
    if (x.name === 'drop' || (x.name === 'break' && x.bis - x.von >= DROP_MIN_VIERTEL)) stellen.push({ name: x.name, q: x.von });
  }
  const gesetzt = Object.values(hotcues ?? {}).map((h) => zahl(h?.quell_beat)).filter(Number.isFinite);
  return stellen.map((s, i) => {
    const qb = Math.round(s.q - k.v / k.fpb);
    return { rang: i + 1, name: s.name, farbe: FARBE[s.name], frame: Math.round(k.esf + s.q * k.fpb), quell_beat: qb, takt: takt(qb, k.eins),
      da: gesetzt.some((g) => Math.abs(g - qb) <= 1 + 1e-9) };
  });
}

// The take-over (task 6): the suggestions that are not there yet go into the free pads. The most important ones win when pads run short;
// the chosen ones take the free slots in time order among themselves. `belegt` holds the pad numbers (1..8) that are set.
export function uebernahme(vorschlaege: Vorschlag[], belegt: Set<number>): { setzen: { nr: number; vorschlag: Vorschlag }[]; offen: Vorschlag[]; schon_da: number } {
  const frei: number[] = [];
  for (let nr = 1; nr <= 8; nr++) if (!belegt.has(nr)) frei.push(nr);
  const neu = vorschlaege.filter((v) => !v.da).sort((a, b) => a.rang - b.rang);
  const gewaehlt = neu.slice(0, frei.length).sort((a, b) => a.quell_beat - b.quell_beat || a.rang - b.rang);
  return { setzen: gewaehlt.map((vorschlag, i) => ({ nr: frei[i], vorschlag })), offen: neu.slice(frei.length), schon_da: vorschlaege.length - neu.length };
}

// The section a deck stands in (task 7, for `lage`): `sicht` is `abschnittSicht` of the deck (deck beats, adjacent equal names already one section).
// null before the first and after the last section. `takt` counts from the section's first bar, `bis_wechsel_takte` is the number of bars left
// (the current one included) until the next section starts, `danach` names that section (absent in the last one).
export type LageAbschnitt = { name: string; takt: number; von_takten: number; bis_wechsel_takte: number; danach?: string };
export function lageAbschnitt(sicht: AbschnittSicht[], quellBeat: number): LageAbschnitt | null {
  const i = sicht.findIndex((s) => quellBeat >= s.von_quell_beat && quellBeat < s.bis_quell_beat);
  if (i < 0) return null;
  const s = sicht[i], n = sicht[i + 1];
  return { name: s.name, takt: Math.floor((quellBeat - s.von_quell_beat) / 4) + 1, von_takten: s.takte,
    bis_wechsel_takte: Math.max(1, Math.ceil((s.bis_quell_beat - quellBeat) / 4 - 1e-9)), ...(n ? { danach: n.name } : {}) };
}
