// Encoder profiles of the live-streaming feature: format, bitrate, sample rate, stream gain and ceiling.
// A profile is the unit that shares one encoder process: targets with equal profiles share it, at most MAX_PROFILE distinct ones run at once.

export type Format = 'mp3' | 'aac' | 'opus';
export interface Profil { format: Format; kbit: number; rate: 48000 | 44100; gain_db: number; decke_db: number }

export const PROFIL_VORGABE: Profil = { format: 'mp3', kbit: 192, rate: 48000, gain_db: 0, decke_db: -1 };
export const MAX_PROFILE = 2;

const MP3_KBIT = [96, 112, 128, 160, 192, 224, 256, 320];
const FORMATE: readonly Format[] = ['mp3', 'aac', 'opus'];
const GAIN = { min: -12, max: 6 };
const DECKE = { min: -6, max: 0 };

type Pruefung = { ok: true; profil: Profil } | { ok: false; grund: 'ziel_ungueltig'; detail: string };
const nein = (detail: string): Pruefung => ({ ok: false, grund: 'ziel_ungueltig', detail });
const zahl = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Validate a profile. Missing fields take the defaults, unknown fields are dropped; the detail of a refusal names the field. */
export function pruefeProfil(roh: unknown): Pruefung {
  if (roh === null || typeof roh !== 'object' || Array.isArray(roh)) return nein('profil must be an object');
  const r = roh as Record<string, unknown>;
  const v = <K extends keyof Profil>(k: K): unknown => (r[k] === undefined ? PROFIL_VORGABE[k] : r[k]);
  const format = v('format');
  if (!FORMATE.includes(format as Format)) return nein('format must be mp3, aac or opus');
  const kbit = v('kbit');
  if (!zahl(kbit) || !Number.isInteger(kbit)) return nein('kbit must be an integer');
  if (format === 'mp3' ? !MP3_KBIT.includes(kbit) : format === 'aac' ? kbit < 64 || kbit > 320 : kbit < 64 || kbit > 192) {
    return nein(`kbit ${kbit} is outside the range of ${format as string}`);
  }
  const rate = v('rate');
  if (rate !== 48000 && rate !== 44100) return nein('rate must be 48000 or 44100');
  if (format === 'opus' && rate !== 48000) return nein('rate must be 48000 for opus');
  const gain = v('gain_db');
  if (!zahl(gain) || gain < GAIN.min || gain > GAIN.max) return nein(`gain_db must be a number from ${GAIN.min} to ${GAIN.max}`);
  const decke = v('decke_db');
  if (!zahl(decke) || decke < DECKE.min || decke > DECKE.max) return nein(`decke_db must be a number from ${DECKE.min} to ${DECKE.max}`);
  // "+ 0" turns a negative zero into 0, so equal profiles give equal keys.
  return { ok: true, profil: { format: format as Format, kbit, rate, gain_db: gain + 0, decke_db: decke + 0 } };
}

/** The identity of a profile: equal keys share one encoder. Gain and ceiling are part of it because they change the signal. */
export function profilSchluessel(p: Profil): string {
  return `${p.format}-${p.kbit}k-${p.rate}-g${p.gain_db + 0}-c${p.decke_db + 0}`;
}

/** Refuse more than MAX_PROFILE distinct profiles; on success the distinct profiles in first-seen order. */
export function pruefeProfilZahl(
  profile: Profil[],
): { ok: true; profile: Profil[] } | { ok: false; grund: 'sendung_zu_viele_profile'; detail: string } {
  const verschieden = new Map<string, Profil>();
  for (const p of profile) if (!verschieden.has(profilSchluessel(p))) verschieden.set(profilSchluessel(p), p);
  if (verschieden.size > MAX_PROFILE) {
    const namen = [...verschieden.keys()].join(', ');
    return { ok: false, grund: 'sendung_zu_viele_profile', detail: `${verschieden.size} distinct profiles (at most ${MAX_PROFILE}): ${namen}` };
  }
  return { ok: true, profile: [...verschieden.values()] };
}

export function contentType(format: Format): 'audio/mpeg' | 'audio/aacp' | 'audio/ogg' {
  return format === 'mp3' ? 'audio/mpeg' : format === 'aac' ? 'audio/aacp' : 'audio/ogg';
}
