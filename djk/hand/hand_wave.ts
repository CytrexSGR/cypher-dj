// The hand tool `wave` (design docs/wave-editor-design.md §3.3): look at audio, edit it without destroying it, and cut ranges into clips and kit pads
// (routes /wave/*, areas/wave/routes.ts). Details of every op and every refusal: AUFRUF.md, section "Wave editor".
import { langText } from './commands_help.ts';
import { type Json, http, zahl, isObj, type Werkzeug, fehlerAntwort } from './hand_core.ts';

const AKTIONEN = ['lies', 'anwenden', 'bereich_clip', 'bereich_kit', 'marker', 'scheiben', 'stotter', 'batch', 'batch_stand'] as const;
const MARKER_ARTEN = ['wort', 'silbe', 'anschlag', 'pause', 'hand'];
const SCHNITT_ARTEN = [...MARKER_ARTEN, 'raster'];
const NOTENWERTE = ['1/4', '1/8', '1/16', '1/32'];
const OPS = ['trim', 'loeschen', 'stille', 'fade', 'gain', 'normalisieren', 'umkehren', 'dehnen', 'tonhoehe', 'preverb'];

const query = (d: Record<string, string | number | undefined>): string => {
  const s = Object.entries(d).filter(([, v]) => v !== undefined).map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`).join('&');
  return s === '' ? '' : `?${s}`;
};
const mitText = (r: { code: number; j: Json }): { code: number; j: Json; text?: string } => (r.code === 200 && typeof r.j.text === 'string' ? { ...r, text: r.j.text } : r);
const bereichOk = (b: unknown): boolean => isObj(b) && Number.isInteger(b.von) && Number.isInteger(b.bis) && (b.von as number) >= 0 && (b.bis as number) > (b.von as number);

export const WERKZEUGE_WAVE: Werkzeug[] = [
  { name: 'wave', description: langText('wave',
      'WAVE: look at audio and edit it without destroying it. A source is a clip (clip_id), a file (pfad) or a sha; ranges are frames at 48 kHz. '
      + 'aktion: lies | anwenden {rev, clip_id, ops} (ops: trim, loeschen, stille, fade, gain, normalisieren, umkehren, dehnen, tonhoehe, preverb; one undo step, the original stays) | bereich_clip | bereich_kit (a range or the slices of a file become a clip or kit pads; schnitt finds words, hits or pauses itself) | marker | scheiben | stotter | batch | batch_stand. A speech file WITHOUT a transcript gets one whisper run on the GPU.',
      'WAVE: look at audio and edit it without destroying it. A source is a clip (clip_id), a file (pfad: absolute, inside home, /media or /mnt) or a decoded sha. All ranges are in frames at 48 kHz of the buffer as it is. '
    + 'lies {clip_id | pfad | sha} = frames, seconds, peak dBFS, LUFS and the edit list of the clip. '
    + 'anwenden {rev, clip_id, ops, modus?} = ops on a clip as ONE undo step; the original stays, the clip plays a rendered copy and keeps its edit list. modus anhaengen (default) adds to the list, ersetzen replaces it ([] = back to the original). '
    + 'An op is {op: trim | loeschen | stille | fade | gain | normalisieren | umkehren | dehnen | tonhoehe | preverb, ...}: trim/loeschen/stille/umkehren take bereich {von, bis}; fade {bereich, richtung ein|aus, kurve linear|equal_power|log}; gain {db, bereich?}; '
    + 'normalisieren {art spitze|lufs, ziel (dBFS peak -30..0 or LUFS), bereich?}. dehnen {faktor 0.25..4, bereich?} = time stretch without a pitch change (rubberband); tonhoehe {halbtoene -24..24, cent?, formant?, bereich?} = pitch shift without a length change; '
    + 'preverb {einsatz (frame), vorlauf_ms 50..4000, hall {groesse_ms, decay_s, mix, highcut_hz?}} = reverse reverb that swells up to the onset (the clip may move earlier: kein_platz_vorne). '
    + 'trim, loeschen, umkehren, dehnen and preverb move frames: a warped clip refuses them (warp_an). '
    + 'bereich_clip {rev, clip_id | pfad, bereich, spur_id?, start_beat?, name?} = a range as a NEW clip (same source, offset_s set, nothing rendered); a file needs spur_id and start_beat. '
    + 'bereich_kit {quelle {clip_id | pfad | sha}, scheiben [{von, bis, name?}], neu | kit, ton_ab?, ops?} = ranges as pads: neu makes a new kit, kit puts them into a COPY of that kit (from ton_ab, default behind the last pad). '
    + 'bereich_kit can find the slices itself: schnitt {art wort|silbe|anschlag|pause|raster, empfindlichkeit?, pause_ms?, schwelle_db?, raster?, transkript?, marker?} instead of scheiben. A speech file WITHOUT a transcript gets one whisper run on the GPU (a pad per word, stay:0 inside:0, one pass); transkript nein reads only a stored one. '
    + 'marker {quelle, arten?, empfindlichkeit 0..1, pause_ms, schwelle_db, einheit wort|silbe, transkript auto|nein|neu, sprache?} = markers of any audio (wort, silbe, anschlag, pause) in frames; scheiben {frames, art, marker?, raster?} = the slices they make; stotter {rev, clip_id | pfad, bereich?, wiederholungen 2..16, notenwert 1/4..1/32, rampe_db?, spur_id?, start_beat?} = repeats of a range as a rendered clip. '
    + 'A pad name is a word (stay becomes stay:0, a repeated word stay:1) and works in Strudel s("stay dont"); without name it is t01, t02. ops are applied to every slice. '
    + 'batch {quellen, ops, ziel_ordner, format?} = one op chain over many files (quellen: a list of {clip_id|pfad|sha} or {ordner, muster?}; no ranges, no trim/loeschen/stille/preverb; fade is {op fade, richtung, kurve, laenge_ms}); answers a batch id at once, batch_stand {batch} reads the progress. '
    + 'Refused: rev_veraltet (409), warp_an, alles_weg, bereich_ausserhalb (422), audio_fehlt (409: not decoded yet, try again), ueberlappung, ton_belegt, kit_voll, kit_vorhanden (409), keine_worte, keine_scheiben, zu_viele_scheiben (422), gpu_belegt (409), vox_laeuft (429: one transcript at a time), pfad_ausserhalb (403), ki_gestoppt (Stop Cypher).'),
    inputSchema: { type: 'object', required: ['aktion'], properties: {
      aktion: { type: 'string', enum: [...AKTIONEN] },
      rev: { type: 'integer', description: 'anwenden, bereich_clip: the revision of the project (proj_lage)' },
      clip_id: { type: 'string', description: 'the audio clip' },
      pfad: { type: 'string', description: 'an audio file instead of a clip (lies, bereich_clip)' },
      sha: { type: 'string', description: 'a decoded sha256 instead of a clip (lies)' },
      ops: { type: 'array', maxItems: 64, items: { type: 'object', required: ['op'], properties: { op: { type: 'string', enum: OPS } }, additionalProperties: true },
        description: 'anwenden, bereich_kit: the ops, see the description' },
      modus: { type: 'string', enum: ['anhaengen', 'ersetzen'], description: 'anwenden: add to the edit list (default) or replace it' },
      label: { type: 'string', description: 'anwenden, bereich_clip: the name of the history step' },
      quellen: { description: 'batch: a list of {clip_id}|{pfad}|{sha} or a folder {ordner, muster?}' },
      ziel_ordner: { type: 'string', description: 'batch: the folder for the results (inside home, /media or /mnt)' },
      format: { type: 'string', enum: ['wav24', 'wavf32'], description: 'batch: the output format (default wav24)' },
      batch: { type: 'string', description: 'batch_stand: the batch id' },
      bereich: { type: 'object', required: ['von', 'bis'], properties: { von: { type: 'integer', minimum: 0 }, bis: { type: 'integer', minimum: 1 } }, description: 'bereich_clip: the range in frames' },
      spur_id: { type: 'string', description: 'bereich_clip: the audio track of the new clip (default: the track of the source clip)' },
      start_beat: zahl('bereich_clip: the beat where the new clip starts (default: right behind the source clip)', { minimum: 0 }),
      name: { type: 'string', description: 'bereich_clip: the name of the new clip' },
      quelle: { type: 'object', description: 'bereich_kit: {clip_id} or {pfad} or {sha}' },
      scheiben: { type: 'array', minItems: 1, maxItems: 92, items: { type: 'object', required: ['von', 'bis'], properties: { von: { type: 'integer', minimum: 0 }, bis: { type: 'integer', minimum: 1 }, name: { type: 'string', description: 'the pad name, a word' } } },
        description: 'bereich_kit: the ranges that become pads, in note order' },
      neu: { type: 'string', description: 'bereich_kit: the name of a new kit' },
      kit: { type: 'string', description: 'bereich_kit: an existing kit; the pads go into a copy of it' },
      ton_ab: { type: 'integer', minimum: 0, maximum: 127, description: 'bereich_kit with kit: the first note of the new pads' },
      schnitt: { type: 'object', required: ['art'], additionalProperties: false, description: 'bereich_kit: find the slices instead of giving scheiben: wort (needs a transcript; made when there is none), silbe, anschlag, pause, raster (equal parts) or hand (your own marker list)',
        properties: { art: { type: 'string', enum: SCHNITT_ARTEN }, empfindlichkeit: zahl('anschlag: 0..1, higher finds more', { minimum: 0, maximum: 1 }), pause_ms: zahl('pause: shortest gap in ms (30..1000)', { minimum: 30, maximum: 1000 }),
          schwelle_db: zahl('pause: level under the loud part in dB (-60..-6)', { minimum: -60, maximum: -6 }), raster: { type: 'integer', description: 'raster: number of slices' },
          transkript: { type: 'string', enum: ['auto', 'nein', 'neu'] }, sprache: { type: 'string' }, marker: { type: 'array', maxItems: 5000, items: { type: 'object' }, description: 'markers as marker returned them (edited)' } } },
      arten: { type: 'array', items: { type: 'string', enum: MARKER_ARTEN }, description: 'marker: the kinds of markers (default wort, anschlag, pause)' },
      empfindlichkeit: zahl('marker: 0..1, higher finds more hits', { minimum: 0, maximum: 1 }),
      pause_ms: zahl('marker: shortest pause in ms (30..1000, default 120)', { minimum: 30, maximum: 1000 }),
      schwelle_db: zahl('marker: pause level under the loud part (-60..-6 dB, default -30)', { minimum: -60, maximum: -6 }),
      einheit: { type: 'string', enum: ['wort', 'silbe'], description: 'marker: cut words or also split them into syllables' },
      transkript: { type: 'string', enum: ['auto', 'nein', 'neu'], description: 'marker: auto (default) makes a transcript when there is none, nein reads a stored one only, neu runs it again' },
      sprache: { type: 'string', description: 'marker: the language of the speech (default: whisper decides)' },
      frames: { type: 'integer', minimum: 1, description: 'scheiben: the length of the audio in frames' },
      art: { type: 'string', enum: SCHNITT_ARTEN, description: 'scheiben: which markers cut (raster: equal parts)' },
      marker: { type: 'array', maxItems: 5000, items: { type: 'object' }, description: 'scheiben: the markers' },
      raster: { type: 'integer', description: 'scheiben: number of equal slices' },
      wiederholungen: { type: 'integer', minimum: 2, maximum: 16, description: 'stotter: how often the range is repeated (default 4)' },
      notenwert: { type: 'string', enum: NOTENWERTE, description: 'stotter: the length of one repeat (default 1/16)' },
      rampe_db: zahl('stotter: level change from the first to the last repeat in dB (-24..24)', { minimum: -24, maximum: 24 }) } },
    lauf: async (p) => {
      const nein = (text: string) => fehlerAntwort(400, 'argument_ungueltig', text);
      const hat = (k: string) => Object.prototype.hasOwnProperty.call(p, k) && p[k] !== undefined;
      if (!AKTIONEN.includes(p.aktion as never)) return fehlerAntwort(400, 'aktion_unbekannt', `aktion must be one of ${AKTIONEN.join(', ')}`);
      const quelle = (o: Json): Json | null => {
        const w = (['clip_id', 'pfad', 'sha'] as const).filter((k) => typeof o[k] === 'string' && o[k] !== '');
        return w.length === 1 ? { [w[0]]: o[w[0]] } : null;
      };
      if (p.aktion === 'lies') {
        const q = quelle(p);
        if (!q) return nein('give exactly one of clip_id, pfad or sha');
        return mitText(await http('GET', `/wave/lies${query(q as Record<string, string>)}`));
      }
      if (p.aktion === 'anwenden') {
        if (!Number.isInteger(p.rev)) return nein('rev must be the revision of the project (proj_lage)');
        if (typeof p.clip_id !== 'string' || p.clip_id === '') return nein('clip_id must be the id of an audio clip');
        if (!Array.isArray(p.ops)) return nein('ops must be a list of ops');
        for (const [i, o] of p.ops.entries()) if (!isObj(o) || !OPS.includes(o.op as string)) return nein(`ops[${i}].op must be one of ${OPS.join(', ')}`);
        if (hat('modus') && p.modus !== 'anhaengen' && p.modus !== 'ersetzen') return nein('modus must be anhaengen or ersetzen');
        return mitText(await http('POST', '/wave/anwenden', { rev: p.rev, clip_id: p.clip_id, ops: p.ops, ...(hat('modus') ? { modus: p.modus } : {}), ...(hat('label') ? { label: p.label } : {}) }));
      }
      if (p.aktion === 'bereich_clip') {
        if (!Number.isInteger(p.rev)) return nein('rev must be the revision of the project (proj_lage)');
        const q = quelle(p);
        if (!q || q.sha !== undefined) return nein('give exactly one of clip_id or pfad');
        if (!bereichOk(p.bereich)) return nein('bereich must be {von, bis} in whole frames, bis after von');
        return mitText(await http('POST', '/wave/bereich_clip', { rev: p.rev, ...q, bereich: p.bereich, ...(hat('spur_id') ? { spur_id: p.spur_id } : {}),
          ...(hat('start_beat') ? { start_beat: p.start_beat } : {}), ...(hat('name') ? { name: p.name } : {}), ...(hat('label') ? { label: p.label } : {}) }));
      }
      if (p.aktion === 'marker') {
        if (!isObj(p.quelle) || !quelle(p.quelle)) return nein('quelle must be {clip_id} or {pfad} or {sha}');
        if (hat('arten') && (!Array.isArray(p.arten) || p.arten.some((x) => !MARKER_ARTEN.includes(x as string)))) return nein(`arten must be a list of ${MARKER_ARTEN.join(', ')}`);
        if (hat('transkript') && !['auto', 'nein', 'neu'].includes(p.transkript as string)) return nein('transkript must be auto, nein or neu');
        if (hat('einheit') && p.einheit !== 'wort' && p.einheit !== 'silbe') return nein('einheit must be wort or silbe');
        const f = (['arten', 'empfindlichkeit', 'pause_ms', 'schwelle_db', 'einheit', 'transkript', 'sprache'] as const).filter(hat);
        return mitText(await http('POST', '/wave/marker', { quelle: p.quelle, ...Object.fromEntries(f.map((k) => [k, p[k]])) }));
      }
      if (p.aktion === 'scheiben') {
        if (!Number.isInteger(p.frames) || (p.frames as number) < 1) return nein('frames must be the length of the audio in frames');
        if (!SCHNITT_ARTEN.includes(p.art as string)) return nein(`art must be one of ${SCHNITT_ARTEN.join(', ')}`);
        if (p.art !== 'raster' && !Array.isArray(p.marker)) return nein('marker must be a list of markers');
        return mitText(await http('POST', '/wave/scheiben', { frames: p.frames, art: p.art, ...(hat('marker') ? { marker: p.marker } : {}), ...(hat('raster') ? { raster: p.raster } : {}) }));
      }
      if (p.aktion === 'stotter') {
        if (!Number.isInteger(p.rev)) return nein('rev must be the revision of the project (proj_lage)');
        const q = quelle(p);
        if (!q || q.sha !== undefined) return nein('give exactly one of clip_id or pfad');
        if (hat('bereich') && !bereichOk(p.bereich)) return nein('bereich must be {von, bis} in whole frames, bis after von');
        if (hat('notenwert') && !NOTENWERTE.includes(p.notenwert as string)) return nein(`notenwert must be one of ${NOTENWERTE.join(', ')}`);
        const f = (['bereich', 'wiederholungen', 'notenwert', 'rampe_db', 'spur_id', 'start_beat', 'name', 'label'] as const).filter(hat);
        return mitText(await http('POST', '/wave/stotter', { rev: p.rev, ...q, ...Object.fromEntries(f.map((k) => [k, p[k]])) }));
      }
      if (p.aktion === 'batch') {
        if (!Array.isArray(p.ops) || p.ops.length === 0) return nein('ops must be a non-empty list of ops');
        for (const [i, o] of p.ops.entries()) if (!isObj(o) || !OPS.includes(o.op as string)) return nein(`ops[${i}].op must be one of ${OPS.join(', ')}`);
        if (!Array.isArray(p.quellen) && !isObj(p.quellen)) return nein('quellen must be a list of {clip_id}|{pfad}|{sha} or {ordner, muster?}');
        if (typeof p.ziel_ordner !== 'string' || p.ziel_ordner === '') return nein('ziel_ordner must be a folder path');
        if (hat('format') && p.format !== 'wav24' && p.format !== 'wavf32') return nein('format must be wav24 or wavf32');
        return mitText(await http('POST', '/wave/batch', { quellen: p.quellen, ops: p.ops, ziel_ordner: p.ziel_ordner, ...(hat('format') ? { format: p.format } : {}) }));
      }
      if (p.aktion === 'batch_stand') {
        if (typeof p.batch !== 'string' || p.batch === '') return nein('batch must be the batch id');
        return mitText(await http('GET', `/wave/batch/${encodeURIComponent(p.batch)}`));
      }
      // bereich_kit
      if (!isObj(p.quelle) || !quelle(p.quelle)) return nein('quelle must be {clip_id} or {pfad} or {sha}');
      if (hat('schnitt') === hat('scheiben')) return nein('give exactly one of scheiben (the ranges) or schnitt (find them)');
      if (hat('schnitt') && (!isObj(p.schnitt) || !SCHNITT_ARTEN.includes(p.schnitt.art as string))) return nein(`schnitt.art must be one of ${SCHNITT_ARTEN.join(', ')}`);
      if (hat('scheiben') && (!Array.isArray(p.scheiben) || p.scheiben.length === 0)) return nein('scheiben must be a list of ranges {von, bis, name?}');
      for (const [i, s] of (Array.isArray(p.scheiben) ? p.scheiben : []).entries()) {
        if (!bereichOk(s)) return nein(`scheiben[${i}] must be {von, bis} in whole frames, bis after von`);
        if (isObj(s) && s.name !== undefined && typeof s.name !== 'string') return nein(`scheiben[${i}].name must be a word`);
      }
      if (hat('neu') === hat('kit')) return nein('give exactly one of neu (a new kit) or kit (an existing kit, the pads go into a copy)');
      if (hat('ton_ab') && !Number.isInteger(p.ton_ab)) return nein('ton_ab must be a MIDI note 0..127');
      if (hat('ops') && !Array.isArray(p.ops)) return nein('ops must be a list of ops');
      return mitText(await http('POST', '/wave/bereich_kit', { quelle: p.quelle, ...(hat('scheiben') ? { scheiben: p.scheiben } : { schnitt: p.schnitt }), ...(hat('neu') ? { neu: p.neu } : { kit: p.kit }),
        ...(hat('ton_ab') ? { ton_ab: p.ton_ab } : {}), ...(hat('ops') ? { ops: p.ops } : {}) }));
    } },
];
