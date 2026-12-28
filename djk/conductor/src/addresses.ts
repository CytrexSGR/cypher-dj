// OSC-Nachrichten nach Adresse bauen und lesen. Typ-Zeichenketten und Feldnamen kommen allein aus
// djk/contract/osc_addresses.ts (erzeugt von Scheibe 02 aus osc.json, INTERFACES §19.0); dieser Leitstand
// hält keine eigene Adresstabelle.
import { ADRESSEN as VERTRAG } from '../../contract/osc_addresses.ts';
import { kodiere, lies, type OscNachricht } from './osc.ts';

// schwanz: the repeating group after the fixed fields (contract `schwanz`, e.g. 'iii' of /k/live/pads); absent for addresses without one
export interface Adresse { typen: string; felder: readonly string[]; schwanz?: string }

// typen ohne führendes Komma, wie osc.ts sie schreibt und liest
export const ADRESSEN: Record<string, Adresse> = Object.fromEntries(
  Object.entries(VERTRAG).map(([pfad, a]) => [pfad, 'schwanz' in a && a.schwanz ? { typen: a.typen.slice(1), felder: a.felder, schwanz: a.schwanz as string } : { typen: a.typen.slice(1), felder: a.felder }]),
);

// the key `schwanz` of an address with a repeating group carries the flat list of its values (baue)
export type Felder = Record<string, number | string | readonly number[]>;

export interface Dekodiert { adresse: string; felder: Felder }

// int64 → number; wirft, wenn der Wert nicht verlustfrei passt (mono_ns liegt bei 1,7e14, Luft bis 9e15).
function alsZahl(v: bigint, adresse: string, feld: string): number {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new Error(`${adresse}.${feld}: ${v} passt nicht verlustfrei in number`);
  return n;
}

export function dekodiere(n: OscNachricht): Dekodiert {
  const a = ADRESSEN[n.adresse];
  if (!a) throw new Error(`unbekannte Adresse ${n.adresse}`);
  // /erz/quittung got `voll` appended: a core built before that sends one value less, which reads as voll = 0
  const olderReceipt = n.adresse === '/erz/quittung' && n.typen === a.typen.slice(0, -1);
  if (a.typen !== n.typen && !olderReceipt) throw new Error(`${n.adresse}: Typen ,${n.typen} statt ,${a.typen}`);
  const felder: Felder = {};
  a.felder.forEach((f, i) => {
    const v = olderReceipt && i === n.werte.length ? 0 : n.werte[i];
    felder[f] = typeof v === 'bigint' ? alsZahl(v, n.adresse, f) : v;
  });
  return { adresse: n.adresse, felder };
}

export function liesUndDekodiere(buf: Buffer): Dekodiert {
  return dekodiere(lies(buf));
}

export function baue(adresse: string, felder: Felder): Buffer {
  const a = ADRESSEN[adresse];
  if (!a) throw new Error(`unbekannte Adresse ${adresse}`);
  const werte = a.felder.map((f) => {
    if (!(f in felder)) throw new Error(`${adresse}: Feld ${f} fehlt`);
    const v = felder[f];
    if (typeof v !== 'number' && typeof v !== 'string') throw new Error(`${adresse}: Feld ${f} ist keine Zahl und keine Zeichenkette`);
    return v;
  });
  if (!a.schwanz) return kodiere(adresse, a.typen, werte);
  // the repeating group: `schwanz` is the flat list; its length must be a whole number of groups (0 groups clears, e.g. an empty pad map)
  const flach = felder.schwanz ?? [];
  if (typeof flach === 'number' || typeof flach === 'string') throw new Error(`${adresse}: schwanz muss eine Zahlenliste sein`);
  if (flach.length % a.schwanz.length !== 0) throw new Error(`${adresse}: schwanz hat ${flach.length} Werte, erwartet ein Vielfaches von ${a.schwanz.length}`);
  const gruppen = flach.length / a.schwanz.length;
  return kodiere(adresse, a.typen + a.schwanz.repeat(gruppen), [...werte, ...flach]);
}
