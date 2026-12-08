// The OBS actions of the live-streaming feature on top of the websocket client: status, stream, recording, scene. This file owns the mapping of OBS
// answers to the reason codes of the spec: unreachable -> obs_nicht_erreichbar, a refused login (close code 4009) -> obs_anmeldung_abgelehnt, an OBS without
// rpc version 1 -> obs_version_alt (all three come from the client), request status 500 -> obs_ausgabe_laeuft, 501 -> obs_ausgabe_laeuft_nicht,
// 600 on a scene change -> obs_szene_unbekannt. A refusal without a reason of its own stays `obs_anfrage_abgelehnt` with the status code in `detail`.
// Nothing here starts a stream or a recording by itself: the gates of the page and of the agent belong to the routes (task 21).
import path from 'node:path';
import { ObsFehler } from './client.ts';
import type { ObsClient } from './client.ts';

export interface ObsStand {
  verbunden: true;
  obsVersion: string;
  rpcVersion: number;
  stream: { aktiv: boolean; wiederverbindet: boolean; dauer_ms: number };
  aufnahme: { aktiv: boolean; pausiert: boolean; dauer_ms: number };
  szene: string | null;
  szenen: string[];
}

const istObjekt = (x: unknown): x is Record<string, unknown> => x !== null && typeof x === 'object' && !Array.isArray(x);
const wahr = (x: unknown): boolean => x === true;
const zahl = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? x : 0);

/** The reason of OBS's own status codes; other refusals and every non-refusal pass through unchanged. */
function abbilden(e: unknown, szene = false): unknown {
  if (!(e instanceof ObsFehler) || e.grund !== 'obs_anfrage_abgelehnt') return e;
  if (e.code === 500) return new ObsFehler('obs_ausgabe_laeuft', e.detail, e.code);
  if (e.code === 501) return new ObsFehler('obs_ausgabe_laeuft_nicht', e.detail, e.code);
  if (szene && e.code === 600) return new ObsFehler('obs_szene_unbekannt', e.detail, e.code);
  return e;
}

async function mit<T>(f: () => Promise<T>, szene = false): Promise<T> {
  try { return await f(); } catch (e) { throw abbilden(e, szene); }
}

/** Connection, versions, stream, recording and scenes in one read. Throws an `ObsFehler` when OBS cannot be reached or logged in to. */
export async function obsStand(c: ObsClient): Promise<ObsStand> {
  return mit(async () => {
    const info = await c.verbinde();
    const [s, a, l] = await Promise.all([
      c.anfrage<unknown>('GetStreamStatus'), c.anfrage<unknown>('GetRecordStatus'), c.anfrage<unknown>('GetSceneList'),
    ]);
    const stream = istObjekt(s) ? s : {};
    const aufnahme = istObjekt(a) ? a : {};
    const liste = istObjekt(l) ? l : {};
    const szenen = Array.isArray(liste.scenes)
      ? liste.scenes.filter(istObjekt).map((x) => x.sceneName).filter((n): n is string => typeof n === 'string')
      : [];
    return {
      verbunden: true as const,
      obsVersion: info.obsVersion,
      rpcVersion: info.rpcVersion,
      stream: { aktiv: wahr(stream.outputActive), wiederverbindet: wahr(stream.outputReconnecting), dauer_ms: zahl(stream.outputDuration) },
      aufnahme: { aktiv: wahr(aufnahme.outputActive), pausiert: wahr(aufnahme.outputPaused), dauer_ms: zahl(aufnahme.outputDuration) },
      szene: typeof liste.currentProgramSceneName === 'string' ? liste.currentProgramSceneName : null,
      szenen,
    };
  });
}

/** Start or stop the OBS stream. Already running is `obs_ausgabe_laeuft`, stopping a stopped one `obs_ausgabe_laeuft_nicht`. */
export async function obsSendung(c: ObsClient, an: boolean): Promise<{ aktiv: boolean }> {
  await mit(() => c.anfrage(an ? 'StartStream' : 'StopStream'));
  return { aktiv: an };
}

/** Start or stop the OBS recording; a stop names the file by its base name only (the folder is the owner's). */
export async function obsAufnahme(c: ObsClient, an: boolean): Promise<{ aktiv: boolean; datei?: string }> {
  const r = await mit(() => c.anfrage<unknown>(an ? 'StartRecord' : 'StopRecord'));
  if (an) return { aktiv: true };
  const pfad = istObjekt(r) && typeof r.outputPath === 'string' ? r.outputPath : '';
  return pfad === '' ? { aktiv: false } : { aktiv: false, datei: path.basename(pfad) };
}

/** Switch the program scene. An empty name never reaches OBS; a name OBS does not know is `obs_szene_unbekannt`. */
export async function obsSzene(c: ObsClient, name: string): Promise<{ szene: string }> {
  if (typeof name !== 'string' || name === '') throw new ObsFehler('obs_szene_unbekannt', 'empty scene name');
  await mit(() => c.anfrage('SetCurrentProgramScene', { sceneName: name }), true);
  return { szene: name };
}
