// kit.json (ADR 024): klaenge [{note, name "<s>:<n>", datei, frames}]. Strudel s und n → Note des Kits; n läuft im
// Ring der Bank wie in Strudel (hh:3 bei zwei hh-Klängen = hh:1).
// Rack W3-B, schema 3: `gruppen` (kopf: member note -> head note, the note a name without `n` plays: the core picks the member) and `humanize_ms` /
// `humanize_vel` (humanize: note -> {ms, vel}, kit level default overridden per sound; only sounds with an amount have an entry).
import fs from 'node:fs';
import { HUMANIZE_MS_MAX, HUMANIZE_VEL_MAX } from './humanize.mjs';

const betrag = (x, max) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(max, Math.max(0, x)) : null);

export function ladeKit(ordner) {
  const j = JSON.parse(fs.readFileSync(`${ordner}/kit.json`, 'utf8'));
  const note = new Map();
  const bank = new Map();
  const humanize = new Map();
  const kopf = new Map();
  for (const k of j.klaenge) {
    note.set(k.name, k.note);
    const s = k.name.split(':')[0];
    bank.set(s, (bank.get(s) ?? 0) + 1);
    const ms = betrag(k.humanize_ms, HUMANIZE_MS_MAX) ?? betrag(j.humanize_ms, HUMANIZE_MS_MAX) ?? 0;
    const vel = betrag(k.humanize_vel, HUMANIZE_VEL_MAX) ?? betrag(j.humanize_vel, HUMANIZE_VEL_MAX) ?? 0;
    if (ms > 0 || vel > 0) humanize.set(k.note, { ms, vel });
  }
  // the head of a group is noten[0]; the core refuses a bad group when it loads the kit, here a malformed entry is just skipped
  if (Array.isArray(j.gruppen)) {
    for (const g of j.gruppen) {
      if (!Array.isArray(g?.noten) || !g.noten.length || !g.noten.every(Number.isInteger)) continue;
      for (const n of g.noten) kopf.set(n, g.noten[0]);
    }
  }
  return { name: j.name, note, bank, kopf, humanize };
}

// MVP 2 Scheibe 3 (E2): Basis-Kit und Zusatz-Kit (Mitschnitte) wie der Kern mit kit:<a>+<b>. Fehlt das Zusatz-Kit,
// gilt nur das Basis-Kit. Zusatz-Kit auf 128 + note wie im Kern (F08).
const ZUSATZ_NOTE = 128;  // = KIT_NOTEN im Kern (kit.h)
export function ladeKits(ordnerBasis, ordnerZusatz) {
  const a = ladeKit(ordnerBasis);
  if (!ordnerZusatz || !fs.existsSync(`${ordnerZusatz}/kit.json`)) return a;
  const b = ladeKit(ordnerZusatz);
  for (const [n, note] of b.note) a.note.set(n, ZUSATZ_NOTE + note);
  for (const [s, anzahl] of b.bank) a.bank.set(s, (a.bank.get(s) ?? 0) + anzahl);
  for (const [m, h] of b.kopf) a.kopf.set(ZUSATZ_NOTE + m, ZUSATZ_NOTE + h);   // the groups and the humanize amounts of b sit on the notes of b
  for (const [n, h] of b.humanize) a.humanize.set(ZUSATZ_NOTE + n, h);
  return { name: `${a.name}+${b.name}`, note: a.note, bank: a.bank, kopf: a.kopf, humanize: a.humanize };
}

// Is the n of a Strudel value an explicit variant? The same rule as the wire flag 107 (kit_paare.mjs): a finite number.
const nAngegeben = (n) => n != null && n !== '' && Number.isFinite(Number(n));

// The note a Strudel name plays. With an explicit `n`: exactly that variant (the ring of the bank). Without: the head of the group that holds variant 0 (kit.json
// schema 3 `gruppen`, the core then picks the member by its group rule), or variant 0 itself when it is in no group or the kit has no groups (`"gruppen": []`).
export function noteFuer(kit, wert) {
  const s = typeof wert === 'string' ? wert : wert?.s;
  if (!s || !kit.bank.has(s)) return null;
  if (!nAngegeben(wert?.n)) {
    const n0 = kit.note.get(`${s}:0`) ?? null;
    return n0 === null ? null : (kit.kopf?.get(n0) ?? n0);
  }
  const n = Math.max(0, Math.floor(Number(wert.n)) || 0) % kit.bank.get(s);
  return kit.note.get(`${s}:${n}`) ?? null;
}

// Variants per bank of a loaded kit, for the chips of the rack ({bd: 3, hh: 2}, sorted by bank name): s("hh") plays variant 0, s("hh:1") the next.
export function varianten(kit) {
  return Object.fromEntries([...kit.bank].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}
