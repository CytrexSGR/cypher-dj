// The hand tool `vox` (plan P3-vox, task 2): word transcripts of a vocal file and loops made from its takes (routes /vox/*, areas/sampler/vox_routes.ts).
import { type Json, http, zahl, isObj, type Werkzeug, fehlerAntwort } from './hand_core.ts';
import { langText } from './commands_help.ts';

const AKTIONEN = ['transkript', 'regionen', 'woerter', 'loop'] as const;
const BEATS = [4, 8, 16, 32];

const query = (d: Record<string, string | number | undefined>): string => {
  const s = Object.entries(d).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  return s === '' ? '' : `?${s}`;
};
// the answer of every route has a short English `text`: that is what the agent reads; the JSON stays in the structured part of the result
const mitText = (r: { code: number; j: Json }): { code: number; j: Json; text?: string } => (r.code === 200 && typeof r.j.text === 'string' ? { ...r, text: r.j.text } : r);

export const WERKZEUGE_VOX: Werkzeug[] = [
  { name: 'vox', description: langText('vox',
      'VOX: the words of a vocal file and loops made from its takes. Works on an absolute audio file path (a vocals stem, a recording) inside the folders the page may read. aktion transkript {pfad, sprache?, neu?} = transcribe the file with whisper (large-v3, local GPU, region by region; takes about 20 s for 6 minutes of vocals, at most 4 min) and store the transcript by the sha256 of the file; the second call for the same file answers from the cache (aus_cache true) unless neu is true. aktion: transkript | regionen | woerter | loop.',
      'VOX: the words of a vocal file and loops made from its takes. Works on an absolute audio file path (a vocals stem, a recording) inside the folders the page may read. '
    + 'aktion transkript {pfad, sprache?, neu?} = transcribe the file with whisper (large-v3, local GPU, region by region; takes about 20 s for 6 minutes of vocals, at most 4 min) and store the transcript by the sha256 of the file; '
    + 'the second call for the same file answers from the cache (aus_cache true) unless neu is true; sprache auto (default) or a code such as en, de. Answers one line (file, seconds, language, words, doubtful words, regions, model, time, cache) and the first 10 regions. '
    + 'Words with a low confidence at a low level are marked "?" (doubtful: whisper invents text in breaths and noise; the word and loop cuts ignore them). '
    + 'regionen {pfad or sha, von_s?, bis_s?, suche?, max?} = the speech regions of the transcript, one line each: #7  91.45-96.70  5.25s  -14dB  "hold me through the night" (default 30 lines, max 200; suche filters by text, von_s and bis_s by time). '
    + 'woerter {pfad or sha, von_s, bis_s} = the words of a window of at most 120 s, at most 200 lines like 91.45-91.80  hold  0.99 (start-end in seconds, word, confidence). '
    + 'loop {pfad, name, beats, takes, spitze_db?, schneiden?} = build a library loop of beats (4, 8, 16 or 32) at 128 BPM from takes of the file: every take is {region} (the region with a 30 ms lead-in and a 250 ms tail, clipped at the next region) '
    + 'or {von_s, bis_s} (seconds of the file), placed at the bar takt (from 1, as many bars as beats / 4), optionally stretched by dehnen (0.5..2; without it a take keeps its own tempo). '
    + 'Each take is faded for 10 ms at both ends and set to spitze_db (default -3 dBFS peak); a take that runs past the loop end is cut there; overlapping takes are summed (answered as ueberlappung, frames). The loop gets the words with their times in loop frames (worte.json). '
    + 'name: a-z, 0-9, _ and -, 1 to 32 characters; an existing name is refused. schneiden (wort, pause or raster) cuts the new loop at once with the sampler and answers the cut id (schnitt) and the slice count; a refused cut leaves the loop and says why (schnitt_fehler). '
    + 'The loop is then in the library: sampler neu {quelle {art loop, ref name}} or a module slot can load it. '
    + 'Refused: pfad_ausserhalb (403), pfad_fehlt (404), transkript_fehlt (404: regionen, woerter and loop need transkript first), modell_fehlt and paket_fehlt (503, nothing is downloaded), keine_gpu and gpu_belegt (409, no waiting), '
    + 'vox_laeuft (429, one transcript at a time), zeitlimit (504), loop_vorhanden (409), take_ungueltig (400), argument_ungueltig (400, also locally without a request), ki_gestoppt (Stop Cypher).'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...AKTIONEN] },
      pfad: { type: 'string', description: 'absolute path of the audio file (home, /media/<user> or /mnt); regionen and woerter may name sha instead' },
      sha: { type: 'string', description: 'regionen, woerter: the sha256 of the file (from the transkript answer) instead of pfad' },
      sprache: { type: 'string', description: 'transkript: auto (default) or a language code such as en or de' },
      neu: { type: 'boolean', description: 'transkript: run again although a transcript is stored' },
      von_s: zahl('regionen, woerter: window start in seconds of the file; loop take: start of the take'),
      bis_s: zahl('regionen, woerter: window end in seconds (woerter: at most 120 s after von_s); loop take: end of the take'),
      suche: { type: 'string', description: 'regionen: only regions whose text contains this (case ignored)' },
      max: { type: 'integer', minimum: 1, maximum: 200, description: 'regionen: at most this many lines (default 30)' },
      name: { type: 'string', description: 'loop: the name of the new library loop (a-z, 0-9, _, -; 1 to 32 characters)' },
      beats: { type: 'integer', enum: BEATS, description: 'loop: length of the loop in beats (4 = one bar)' },
      takes: { type: 'array', minItems: 1, maxItems: 16, description: 'loop: the takes, each {region} or {von_s, bis_s}, plus takt (from 1) and dehnen? (0.5..2)',
        items: { type: 'object', required: ['takt'], properties: { region: { type: 'integer', minimum: 0, description: 'region number from regionen' }, von_s: zahl('take start in seconds of the file'), bis_s: zahl('take end in seconds'),
          takt: { type: 'integer', minimum: 1, description: 'the bar of the loop where the take starts' }, dehnen: zahl('stretch factor 0.5..2 (default 1 = the take keeps its tempo)', { minimum: 0.5, maximum: 2 }) } } },
      spitze_db: zahl('loop: peak level of every take in dBFS (default -3)', { minimum: -30, maximum: 0 }),
      schneiden: { type: 'string', enum: ['wort', 'pause', 'raster'], description: 'loop: cut the new loop at once with this method' } } },
    lauf: async (p) => {
      const nein = (text: string) => fehlerAntwort(400, 'argument_ungueltig', text);
      const hat = (k: string) => Object.prototype.hasOwnProperty.call(p, k) && p[k] !== undefined;
      const sek = (k: string) => typeof p[k] === 'number' && Number.isFinite(p[k]) && (p[k] as number) >= 0;
      if (!AKTIONEN.includes(p.aktion as never)) return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${AKTIONEN.join(', ')}`);
      const ziel = () => (typeof p.pfad === 'string' && p.pfad !== '' ? { pfad: p.pfad } : typeof p.sha === 'string' && p.sha !== '' ? { sha: p.sha } : null);
      if (p.aktion === 'transkript') {
        if (typeof p.pfad !== 'string' || p.pfad === '') return nein('pfad must be the absolute path of an audio file');
        if (hat('sprache') && typeof p.sprache !== 'string') return nein('sprache must be a string: auto or a language code such as en or de');
        if (hat('neu') && typeof p.neu !== 'boolean') return nein('neu must be true or false');
        return mitText(await http('POST', '/vox/transkript', { pfad: p.pfad, ...(hat('sprache') ? { sprache: p.sprache } : {}), ...(hat('neu') ? { neu: p.neu } : {}) }));
      }
      if (p.aktion === 'regionen' || p.aktion === 'woerter') {
        const z = ziel();
        if (!z) return nein('pfad (the absolute path of the audio file) or sha (its sha256) is needed');
        if (hat('von_s') && !sek('von_s')) return nein('von_s must be seconds from 0');
        if (hat('bis_s') && !sek('bis_s')) return nein('bis_s must be seconds from 0');
        if (p.aktion === 'woerter') {
          if (!hat('von_s') || !hat('bis_s')) return nein('woerter needs von_s and bis_s (a window of at most 120 s)');
          if ((p.bis_s as number) <= (p.von_s as number)) return nein('bis_s must be after von_s');
          if ((p.bis_s as number) - (p.von_s as number) > 120) return nein('the window von_s..bis_s may be at most 120 s long');
          return mitText(await http('GET', `/vox/woerter${query({ ...z, von_s: p.von_s as number, bis_s: p.bis_s as number })}`));
        }
        if (hat('von_s') !== hat('bis_s')) return nein('von_s and bis_s are given together (or both left out)');
        if (hat('suche') && typeof p.suche !== 'string') return nein('suche must be a string');
        if (hat('max') && (!Number.isInteger(p.max) || (p.max as number) < 1 || (p.max as number) > 200)) return nein('max must be a whole number from 1 to 200');
        return mitText(await http('GET', `/vox/regionen${query({ ...z, von_s: p.von_s as number | undefined, bis_s: p.bis_s as number | undefined, suche: p.suche as string | undefined, max: p.max as number | undefined })}`));
      }
      // loop
      if (typeof p.pfad !== 'string' || p.pfad === '') return nein('pfad must be the absolute path of the audio file');
      if (typeof p.name !== 'string' || !/^[a-z0-9_-]{1,32}$/.test(p.name)) return nein('name must be 1 to 32 characters of a-z, 0-9, _ and -');
      if (!BEATS.includes(p.beats as number)) return nein(`beats must be one of ${BEATS.join(', ')}`);
      if (!Array.isArray(p.takes) || p.takes.length === 0 || p.takes.length > 16) return nein('takes must be a list of 1 to 16 takes');
      for (const [i, x] of p.takes.entries()) {
        if (!isObj(x)) return nein(`takes[${i}] must be an object {region} or {von_s, bis_s}, plus takt`);
        if (!Number.isInteger(x.takt) || (x.takt as number) < 1 || ((x.takt as number) - 1) * 4 >= (p.beats as number)) return nein(`takes[${i}].takt must be a bar from 1 to ${(p.beats as number) / 4}`);
        if (x.region !== undefined) { if (!Number.isInteger(x.region) || (x.region as number) < 0 || x.von_s !== undefined || x.bis_s !== undefined) return nein(`takes[${i}]: region (a whole number from 0) excludes von_s and bis_s`); }
        else if (typeof x.von_s !== 'number' || typeof x.bis_s !== 'number' || x.von_s < 0 || x.bis_s <= x.von_s) return nein(`takes[${i}] needs region, or von_s and bis_s (seconds, bis_s after von_s)`);
        if (x.dehnen !== undefined && (typeof x.dehnen !== 'number' || x.dehnen < 0.5 || x.dehnen > 2)) return nein(`takes[${i}].dehnen must be a factor from 0.5 to 2`);
      }
      if (hat('spitze_db') && (typeof p.spitze_db !== 'number' || p.spitze_db > 0 || p.spitze_db < -30)) return nein('spitze_db must be a level from -30 to 0 dBFS');
      if (hat('schneiden') && !['wort', 'pause', 'raster'].includes(p.schneiden as string)) return nein('schneiden must be wort, pause or raster');
      return mitText(await http('POST', '/vox/loop', { pfad: p.pfad, name: p.name, beats: p.beats, takes: p.takes, ...(hat('spitze_db') ? { spitze_db: p.spitze_db } : {}), ...(hat('schneiden') ? { schneiden: p.schneiden } : {}) }));
    } },
];
