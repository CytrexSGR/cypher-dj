// ERZEUGT von djk/contract/generate_osc.py aus djk/contract/osc.json. Nicht von Hand ändern.
// Vertrag: docs/architecture/INTERFACES.md, Version 1. Prüfung: python3 djk/contract/check_osc.py
// Nur löschbare Syntax (Konstanten und Typen), damit Node sie mit Type-Stripping laden kann.

export const VERTRAG = 1 as const;

export type OscTyp = 'i' | 'h' | 'f' | 'd' | 's';
export type Richtung = 'an_kern' | 'vom_kern' | 'von_notbahn';

export const ADRESSEN = {
  '/k/hallo': { typen: ',sii', abschnitt: '4.1', richtung: 'an_kern', nurPruefmodus: false, felder: ['name', 'port', 'protokoll'], bereiche: { protokoll: [1, 1] } },
  '/k/tschuess': { typen: ',s', abschnitt: '4.1', richtung: 'an_kern', nurPruefmodus: false, felder: ['name'], bereiche: {} },
  '/k/willkommen': { typen: ',iihdds', abschnitt: '4.1', richtung: 'vom_kern', nurPruefmodus: false, felder: ['protokoll', 'generation', 'sample', 'beat', 'bpm', 'kern_version'], bereiche: {} },
  '/k/set/neu': { typen: ',hsd', abschnitt: '4.2', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'start_bpm'], bereiche: {} },
  '/k/taktart': { typen: ',hsi', abschnitt: '4.2', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'beats'], bereiche: { beats: [2, 12] } },
  '/k/tempo/rampe': { typen: ',hsddd', abschnitt: '4.2', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'ab_beat', 'ziel_bpm', 'dauer_beats'], bereiche: { ziel_bpm: [60, 200], dauer_beats: [1.0, null] } },
  '/k/storno': { typen: ',hsh', abschnitt: '4.2', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'ziel_id'], bereiche: {} },
  '/k/teil': { typen: ',hssisddfiiss', abschnitt: '4.3', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'teil', 'pfad', 'ab_beat', 'dauer_beats', 'nach', 'form', 'politik', 'gruppe', 'hoerschein'], bereiche: { teil: [0, null], dauer_beats: [0, null] } },
  '/k/abbruch': { typen: ',hsss', abschnitt: '4.3', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'teile'], bereiche: {} },
  '/k/deck/laden': { typen: ',hsisdii', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'deck', 'material_id', 'basis_bpm', 'fassung', 'mit_stems'], bereiche: { deck: [1, 4], fassung: [1, null] } },
  '/k/deck/entladen': { typen: ',hsi', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'deck'], bereiche: { deck: [1, 4] } },
  '/k/deck/start': { typen: ',hssssiddi', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'gruppe', 'hoerschein', 'deck', 'ab_beat', 'quell_beat', 'politik'], bereiche: { deck: [1, 4] } },
  '/k/deck/stopp': { typen: ',hssssidi', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'gruppe', 'hoerschein', 'deck', 'ab_beat', 'politik'], bereiche: { deck: [1, 4] } },
  '/k/deck/loop': { typen: ',hssssiddid', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'gruppe', 'hoerschein', 'deck', 'ab_beat', 'laenge_beats', 'politik', 'raster_beats'], bereiche: { deck: [1, 4], laenge_beats: [0, 128] } },
  '/k/deck/loop_laenge': { typen: ',hssssidddid', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'gruppe', 'hoerschein', 'deck', 'ab_beat', 'start_beat', 'laenge_beats', 'politik', 'raster_beats'], bereiche: { deck: [1, 4], laenge_beats: [0.03125, 128] } },
  '/k/deck/roll': { typen: ',hssssiddiid', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'gruppe', 'hoerschein', 'deck', 'ab_beat', 'laenge_beats', 'art', 'politik', 'raster_beats'], bereiche: { deck: [1, 4], laenge_beats: [0, null] } },
  '/k/deck/sprung': { typen: ',hssssiddid', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'gruppe', 'hoerschein', 'deck', 'ab_beat', 'delta_beats', 'politik', 'raster_beats'], bereiche: { deck: [1, 4] } },
  '/k/deck/hotcue': { typen: ',hssssidiid', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'plan', 'gruppe', 'hoerschein', 'deck', 'ab_beat', 'nr', 'politik', 'raster_beats'], bereiche: { deck: [1, 4], nr: [1, 8] } },
  '/k/deck/hotcue_setzen': { typen: ',hsiid', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'deck', 'nr', 'quell_beat'], bereiche: { deck: [1, 4], nr: [1, 8] } },
  '/k/deck/scrub': { typen: ',hsiid', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'deck', 'phase', 'delta_beats'], bereiche: { deck: [1, 4], phase: [0, 2] } },
  '/k/deck/raster': { typen: ',hsisdii', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'deck', 'material_id', 'basis_bpm', 'fassung', 'versatz_frames'], bereiche: { deck: [1, 4], versatz_frames: [-192000, 192000] } },
  '/k/deck/slip': { typen: ',hsii', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'deck', 'an'], bereiche: { deck: [1, 4] } },
  '/k/deck/basis_tausch': { typen: ',hsidid', abschnitt: '4.4', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'deck', 'basis_bpm', 'fassung', 'ab_beat'], bereiche: { deck: [1, 4], fassung: [1, null] } },
  '/k/hoerschein': { typen: ',hsssssddddfff', abschnitt: '4.5', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'hs_id', 'kanal', 'inhalt', 'urteil', 'bpm_messung', 'gueltig_bis_beat', 'quell_von', 'quell_bis', 'sync_ms', 'pegel_diff_db', 'lufs_kurz'], bereiche: {} },
  '/k/hoerschein/weg': { typen: ',hss', abschnitt: '4.5', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'hs_id'], bereiche: {} },
  '/k/schuss': { typen: ',hsdsiiifi', abschnitt: '4.6', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'ab_beat', 'material_id', 'fassung', 'schuss_nr', 'pad', 'pegel_db', 'politik'], bereiche: { fassung: [1, null], pad: [1, 2] } },
  '/k/hand/frei': { typen: ',hss', abschnitt: '4.3', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'pfade'], bereiche: {} },
  '/k/hand/stellung': { typen: ',hssf', abschnitt: '4.3', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'pfad', 'wert'], bereiche: { wert: [0, 1] } },
  '/k/hand/shown': { typen: ',hssf', abschnitt: '4.3', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'pfad', 'wert'], bereiche: { wert: [0, 1] } },
  '/k/ki/stopp': { typen: ',hs', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle'], bereiche: {} },
  '/k/ki/frei': { typen: ',hs', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle'], bereiche: {} },
  '/k/ki/spur': { typen: ',hss', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'kanaele'], bereiche: {} },
  '/k/ki/stufe': { typen: ',hsi', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'stufe'], bereiche: { stufe: [0, 3] } },
  '/k/vorschlag_kanal': { typen: ',hss', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'kanal'], bereiche: {} },
  '/k/led': { typen: ',hssi', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'name', 'zustand'], bereiche: {} },
  '/k/kiste': { typen: ',hs', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle'], bereiche: {} },
  '/k/mapping': { typen: ',hss', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'geraet'], bereiche: {} },
  '/k/lernen': { typen: ',hsi', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'an'], bereiche: { an: [0, 2] } },
  '/k/live/tasten': { typen: ',hsi', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'strom'], bereiche: { strom: [0, 10] } },
  '/k/live/klick': { typen: ',hsidi', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'an', 'ab_beat', 'takte'], bereiche: { an: [0, 1], ab_beat: [0, null], takte: [0, 16] } },
  '/k/live/pads': { typen: ',hsii', schwanz: 'iii', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'port', 'kanal'], bereiche: { port: [1, 8], kanal: [1, 16] } },
  '/k/latenz': { typen: ',hssi', abschnitt: '4.7', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'ziel', 'samples'], bereiche: {} },
  '/erz/strom': { typen: ',hsis', abschnitt: '4.8', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'strom', 'ziel'], bereiche: { strom: [1, 16] } },
  '/erz/fenster': { typen: ',iiiiddh', abschnitt: '4.8', richtung: 'an_kern', nurPruefmodus: false, felder: ['strom', 'sendung', 'modus', 'kappe', 'ab_beat', 'bis_beat', 't_send_us'], bereiche: { strom: [1, 16] } },
  '/erz/ev': { typen: ',iiiiddf', schwanz: 'if', abschnitt: '4.8', richtung: 'an_kern', nurPruefmodus: false, felder: ['strom', 'muster', 'ev_id', 'note', 'beat', 'dauer_beats', 'velocity'], bereiche: { strom: [1, 16], note: [0, 255], velocity: [0, 1] } },
  '/erz/cc': { typen: ',iiidf', abschnitt: '4.8', richtung: 'an_kern', nurPruefmodus: false, felder: ['strom', 'ev_id', 'cc', 'beat', 'wert'], bereiche: { strom: [1, 16], wert: [0, 1] } },
  '/erz/pad': { typen: ',iif', abschnitt: '4.8', richtung: 'an_kern', nurPruefmodus: false, felder: ['strom', 'note', 'velocity'], bereiche: { strom: [1, 16], note: [0, 255], velocity: [0, 1] } },
  '/k/loop/rec': { typen: ',hsiss', abschnitt: '4.9', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'beats', 'name', 'abgriff'], bereiche: {} },
  '/k/loop/rec_ende': { typen: ',hss', abschnitt: '4.9', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'name'], bereiche: {} },
  '/k/fx': { typen: ',hsiidddddi', abschnitt: '4.10', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'einheit', 'art', 'beats', 'wet', 'param1', 'param2', 'param3', 'an'], bereiche: { einheit: [1, 2], art: [1, 12], wet: [0, 1], param1: [0, 1], param2: [0, 1], param3: [0, 1], an: [0, 1] } },
  '/k/fx/zuweisung': { typen: ',hsisi', abschnitt: '4.10', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'einheit', 'kanal', 'an'], bereiche: { einheit: [1, 3], an: [0, 1] } },
  '/k/fx/routing': { typen: ',hsi', abschnitt: '4.10', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'routing'], bereiche: { routing: [0, 1] } },
  '/k/container/quelle': { typen: ',hsii', abschnitt: '4.10', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'container', 'art'], bereiche: { container: [1, 9], art: [0, 3] } },
  '/k/container/input': { typen: ',hsiiii', abschnitt: '4.10', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'container', 'paar', 'versatz', 'verzoegerung'], bereiche: { container: [1, 9], paar: [0, 4], versatz: [0, 48000], verzoegerung: [0, 4800] } },
  '/k/ext/clock': { typen: ',hsii', abschnitt: '4.14', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'port', 'an'], bereiche: { port: [1, 6], an: [0, 1] } },
  '/k/ext/run': { typen: ',hsii', abschnitt: '4.14', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'port', 'an'], bereiche: { port: [1, 6], an: [0, 1] } },
  '/k/ext/lead': { typen: ',hsii', abschnitt: '4.14', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'port', 'samples'], bereiche: { port: [1, 6], samples: [0, 24000] } },
  '/k/ext/probe': { typen: ',hsiiiii', abschnitt: '4.14', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'port', 'paar', 'art', 'kanal', 'ton'], bereiche: { port: [1, 6], paar: [1, 4], art: [0, 1], kanal: [1, 16], ton: [0, 127] } },
  '/k/kanal/graph': { typen: ',hsss', abschnitt: '4.10', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'kanal', 'name'], bereiche: {} },
  '/k/graph/frage': { typen: ',hs', abschnitt: '4.10', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle'], bereiche: {} },
  '/k/arr/laden': { typen: ',hsi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'nr'], bereiche: { nr: [0, null] } },
  '/k/arr/laden_ab': { typen: ',hsid', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'nr', 'ab_beat'], bereiche: { nr: [0, null], ab_beat: [0.0, null] } },
  '/k/arr/start': { typen: ',hsdi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'start_beat', 'quant'], bereiche: { start_beat: [0.0, null], quant: [0, 2] } },
  '/k/arr/stopp': { typen: ',hsi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'quant'], bereiche: { quant: [0, 2] } },
  '/k/arr/loop': { typen: ',hsidd', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'an', 'von_beat', 'bis_beat'], bereiche: { an: [0, 1], von_beat: [0.0, null] } },
  '/k/arr/metronom': { typen: ',hsifi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'an', 'pegel_db', 'ziel'], bereiche: { an: [0, 1], pegel_db: [-60, 0], ziel: [0, 1] } },
  '/k/arr/tempo_karte': { typen: ',hsi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'an'], bereiche: { an: [0, 1] } },
  '/k/arr/freeze': { typen: ',hsiddi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'von_beat', 'bis_beat', 'kennung'], bereiche: { spur: [1, 128], von_beat: [0.0, null], kennung: [0, null] } },
  '/k/arr/abgriff': { typen: ',hsiiiddi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'art', 'nr', 'punkt', 'von_beat', 'bis_beat', 'kennung'], bereiche: { art: [0, 3], nr: [1, 128], punkt: [0, 1], von_beat: [0.0, null], kennung: [0, null] } },
  '/k/arr/export_lauf': { typen: ',hssdd', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'pfad', 'von_beat', 'bis_beat'], bereiche: { von_beat: [0.0, null] } },
  '/k/arr/ins_host': { typen: ',hsii', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'h', 'gesund'], bereiche: { h: [1, 8], gesund: [0, 1] } },
  '/k/arr/ins_mess': { typen: ',hsi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'h'], bereiche: { h: [1, 8] } },
  '/k/scope/tap': { typen: ',hsiiiii', abschnitt: '4.13', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'slot', 'kind', 'nr', 'point', 'art'], bereiche: { slot: [0, 1], kind: [0, 7], nr: [0, null], point: [0, 1], art: [0, 11] } },
  '/k/arr/auto': { typen: ',hsisi', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'ziel', 'an'], bereiche: { spur: [0, 128], an: [0, 1] } },
  '/k/arr/arm': { typen: ',hsiii', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'an', 'modus'], bereiche: { spur: [0, 128], an: [0, 1], modus: [0, 2] } },
  '/k/arr/note': { typen: ',hsiii', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'ton', 'vel'], bereiche: { spur: [1, 128], ton: [0, 127], vel: [0, 127] } },
  '/k/arr/roll': { typen: ',hsiiiddf', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'ton', 'vel', 'laenge_beats', 'ab_beat', 'swing'], bereiche: { spur: [1, 128], ton: [0, 127], vel: [0, 127], swing: [0.5, 0.8] } },
  '/k/arr/stift': { typen: ',hsiiiif', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'satz', 'zeile', 'spalte', 'wert'], bereiche: { spur: [1, 128], satz: [0, 1], zeile: [0, 15], spalte: [0, 15], wert: [-1, 1] } },
  '/k/arr/zelle_start': { typen: ',hssidd', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'zelle', 'ab_beat', 'versatz_beats'], bereiche: { zelle: [1, 16] } },
  '/k/arr/zelle_stopp': { typen: ',hssd', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'ab_beat'], bereiche: {} },
  '/k/arr/zelle_verwerfen': { typen: ',hssd', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'ab_beat'], bereiche: {} },
  '/k/arr/geraet_wert': { typen: ',hssif', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'param', 'wert'], bereiche: { param: [0, 63], wert: [0, 1] } },
  '/k/arr/geraet_wert_start': { typen: ',hssifd', abschnitt: '4.11', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'param', 'wert', 'ab_beat'], bereiche: { param: [0, 63], wert: [0, 1] } },
  '/k/rec/spur': { typen: ',hsiiiii', abschnitt: '4.12', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'spur', 'scharf', 'eingang', 'modus', 'monitor'], bereiche: { spur: [1, 128], scharf: [0, 1], eingang: [0, 30], modus: [0, 3], monitor: [0, 2] } },
  '/k/rec/start': { typen: ',hsiiii', abschnitt: '4.12', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'kennung', 'nachlauf_samples', 'frist_samples', 'vorzaehler_takte'], bereiche: { kennung: [0, null], nachlauf_samples: [0, 480000], frist_samples: [0, 1440000], vorzaehler_takte: [0, 4] } },
  '/k/rec/stopp': { typen: ',hs', abschnitt: '4.12', richtung: 'an_kern', nurPruefmodus: false, felder: ['id', 'quelle'], bereiche: {} },
  '/erz/quittung': { typen: ',iiiiiiii', abschnitt: '4.8', richtung: 'vom_kern', nurPruefmodus: false, felder: ['strom', 'sendung', 'verworfen', 'verworfen_anderes_muster', 'eingefuegt', 'zu_spaet', 'ungehoert', 'voll'], bereiche: { strom: [1, 16] } },
  '/q': { typen: ',hsihds', abschnitt: '5.1', richtung: 'vom_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'status', 'ist_sample', 'ist_beat', 'grund'], bereiche: {} },
  '/q/stand': { typen: ',hsihds', abschnitt: '5.1', richtung: 'vom_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'status', 'ist_sample', 'ist_beat', 'grund'], bereiche: {} },
  '/uhr': { typen: ',hhddd', abschnitt: '5.2', richtung: 'vom_kern', nurPruefmodus: false, felder: ['sample', 'mono_ns', 'beat', 'bpm', 'bpm_pro_s'], bereiche: {} },
  '/takt': { typen: ',iihdd', abschnitt: '5.3', richtung: 'vom_kern', nurPruefmodus: false, felder: ['takt', 'phrase', 'sample', 'beat', 'bpm'], bereiche: { takt: [1, null], phrase: [1, null] } },
  '/zustand/kern': { typen: ',iihiiiiiiiih', abschnitt: '5.4', richtung: 'vom_kern', nurPruefmodus: false, felder: ['generation', 'quantum', 'sample', 'frame_luecken', 'ausgelassene_perioden', 'cb_max_us', 'cb_p99_us', 'aufwach_max_us', 'stretcher_aktiv', 'befehle_wartend', 'ki_gestoppt', 'ereignisse_verloren'], bereiche: {} },
  '/zustand/deck': { typen: ',iisdidddfiifii', abschnitt: '5.5', richtung: 'vom_kern', nurPruefmodus: false, felder: ['deck', 'status', 'material_id', 'basis_bpm', 'fassung', 'quell_beat', 'beats_bis_ende', 'faktor', 'vorlauf_ms', 'hoerweg', 'stretcher_fuell', 'versatz_intern_ms', 'keylock_unterlauf', 'keylock_aufgegeben'], bereiche: { deck: [1, 4], stretcher_fuell: [-1, null] } },
  '/zustand/komp': { typen: ',sf', abschnitt: '5.5c', richtung: 'vom_kern', nurPruefmodus: false, felder: ['kanal', 'gr_db'], bereiche: {} },
  '/zustand/mix': { typen: ',sfffff', abschnitt: '5.5d', richtung: 'vom_kern', nurPruefmodus: false, felder: ['kanal', 'gate_db', 'mb_tief_db', 'mb_mitte_db', 'mb_hoch_db', 'lim_db'], bereiche: {} },
  '/e/ins_gr': { typen: ',sf', abschnitt: '5.5f', richtung: 'vom_kern', nurPruefmodus: false, felder: ['kanal', 'gr_db'], bereiche: {} },
  '/e/stufe_pegel': { typen: ',sff', abschnitt: '5.5g', richtung: 'vom_kern', nurPruefmodus: false, felder: ['kanal', 'ein_db', 'aus_db'], bereiche: {} },
  '/e/graph_late': { typen: ',ii', abschnitt: '5.5h', richtung: 'vom_kern', nurPruefmodus: false, felder: ['strom', 'blocks'], bereiche: { strom: [1, 16] } },
  '/zustand/chain': { typen: ',siiifiif', abschnitt: '5.5i', richtung: 'vom_kern', nurPruefmodus: false, felder: ['strip', 'order', 'slot', 'on', 'mix', 'asleep', 'leaving', 'cost'], bereiche: { order: [0, 23], slot: [1, 4], on: [0, 1], mix: [0, 1], asleep: [0, 1], leaving: [0, 1] } },
  '/e/chain_overload': { typen: ',siff', abschnitt: '5.5j', richtung: 'vom_kern', nurPruefmodus: false, felder: ['strip', 'slot', 'cost', 'load'], bereiche: { slot: [1, 4] } },
  '/zustand/spektrum': { typen: ',sis', abschnitt: '5.5e', richtung: 'vom_kern', nurPruefmodus: false, felder: ['kanal', 'rahmen', 'pegel'], bereiche: {} },
  '/pegel': { typen: ',sfffffff', abschnitt: '5.6', richtung: 'vom_kern', nurPruefmodus: false, felder: ['kanal', 'spitze_db', 'echtspitze_dbtp', 'lufs_m', 'lufs_s', 'band_tief_db', 'band_mitte_db', 'band_hoch_db'], bereiche: {} },
  '/e/regler': { typen: ',sfshd', abschnitt: '5.7', richtung: 'vom_kern', nurPruefmodus: false, felder: ['pfad', 'wert', 'halter', 'sample', 'beat'], bereiche: {} },
  '/e/hand': { typen: ',sfhd', abschnitt: '5.8', richtung: 'vom_kern', nurPruefmodus: false, felder: ['pfad', 'wert', 'sample', 'beat'], bereiche: {} },
  '/e/taste': { typen: ',sihd', abschnitt: '5.8', richtung: 'vom_kern', nurPruefmodus: false, felder: ['name', 'wert', 'sample', 'beat'], bereiche: {} },
  '/e/note': { typen: ',iiihd', abschnitt: '5.8', richtung: 'vom_kern', nurPruefmodus: false, felder: ['quelle', 'ton', 'vel', 'sample', 'beat'], bereiche: { quelle: [1, 8], ton: [0, 127], vel: [0, 127] } },
  '/e/pad': { typen: ',iiiiiihd', abschnitt: '5.8', richtung: 'vom_kern', nurPruefmodus: false, felder: ['quelle', 'kanal', 'ton', 'vel', 'spur', 'ton_ziel', 'sample', 'beat'], bereiche: { quelle: [1, 8], kanal: [1, 16], ton: [0, 127], vel: [0, 127], spur: [1, 128], ton_ziel: [0, 127] } },
  '/e/seitenziel': { typen: ',siihd', abschnitt: '5.8', richtung: 'vom_kern', nurPruefmodus: false, felder: ['ziel', 'wert', 'quelle', 'sample', 'beat'], bereiche: { quelle: [0, 8] } },
  '/e/gelernt': { typen: ',hiiiii', abschnitt: '5.8', richtung: 'vom_kern', nurPruefmodus: false, felder: ['id', 'quelle', 'kanal', 'nr', 'wert', 'belegt'], bereiche: { quelle: [0, 8], kanal: [1, 16], nr: [0, 127], wert: [0, 127], belegt: [0, 1] } },
  '/e/geladen': { typen: ',isdiih', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['deck', 'material_id', 'basis_bpm', 'fassung', 'mit_stems', 'sample'], bereiche: { deck: [1, 4] } },
  '/e/halter': { typen: ',sshd', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['pfad', 'halter', 'sample', 'beat'], bereiche: {} },
  '/e/invariante': { typen: ',ssihd', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['art', 'plan', 'teil', 'sample', 'beat'], bereiche: {} },
  '/e/rueckfall': { typen: ',iidddh', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['deck', 'an', 'quell_beat_start', 'laenge_beats', 'beat', 'sample'], bereiche: { deck: [1, 4] } },
  '/e/frist': { typen: ',iddh', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['deck', 'beats_bis_ende', 'beat', 'sample'], bereiche: { deck: [1, 4] } },
  '/e/luecke': { typen: ',hii', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['sample', 'frames', 'zyklen'], bereiche: {} },
  '/e/quantum': { typen: ',iih', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['alt', 'neu', 'sample'], bereiche: {} },
  '/e/raster': { typen: ',isdfh', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['deck', 'material_id', 'quell_beat', 'versatz_ms', 'sample'], bereiche: { deck: [1, 4] } },
  '/e/hotcue': { typen: ',isidh', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['deck', 'material_id', 'nr', 'quell_beat', 'sample'], bereiche: { deck: [1, 4], nr: [1, 8] } },
  '/e/rueckweg': { typen: ',sih', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['kanal', 'lebt', 'sample'], bereiche: {} },
  '/e/ki': { typen: ',ish', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['gestoppt', 'grund', 'sample'], bereiche: {} },
  '/e/tempo': { typen: ',dddh', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['bpm', 'ab_beat', 'dauer_beats', 'sample'], bereiche: {} },
  '/e/neustart': { typen: ',ih', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['generation', 'sample'], bereiche: {} },
  '/e/protokollfehler': { typen: ',ss', abschnitt: '5.9', richtung: 'vom_kern', nurPruefmodus: false, felder: ['adresse', 'grund'], bereiche: {} },
  '/nb': { typen: ',iiih', abschnitt: '5.10', richtung: 'von_notbahn', nurPruefmodus: false, felder: ['zustand', 'takte_in_schleife', 'generation_gesehen', 'w'], bereiche: {} },
  '/e/fx': { typen: ',iidddddi', abschnitt: '5.12', richtung: 'vom_kern', nurPruefmodus: false, felder: ['einheit', 'art', 'beats', 'wet', 'param1', 'param2', 'param3', 'an'], bereiche: { einheit: [1, 2], art: [0, 12], an: [0, 1] } },
  '/e/fx/zuweisung': { typen: ',isi', abschnitt: '5.12', richtung: 'vom_kern', nurPruefmodus: false, felder: ['einheit', 'kanal', 'an'], bereiche: { einheit: [1, 3], an: [0, 1] } },
  '/e/kanal_limiter': { typen: ',ii', abschnitt: '5.12', richtung: 'vom_kern', nurPruefmodus: false, felder: ['gebaut', 'latenz_samples'], bereiche: {} },
  '/e/replay': { typen: ',ii', abschnitt: '5.12', richtung: 'vom_kern', nurPruefmodus: false, felder: ['running', 'rows'], bereiche: {} },
  '/e/fx/routing': { typen: ',i', abschnitt: '5.12', richtung: 'vom_kern', nurPruefmodus: false, felder: ['routing'], bereiche: { routing: [0, 1] } },
  '/e/container/quelle': { typen: ',ii', abschnitt: '5.12', richtung: 'vom_kern', nurPruefmodus: false, felder: ['container', 'art'], bereiche: { container: [1, 9], art: [0, 3] } },
  '/e/ext': { typen: ',iiii', abschnitt: '5.15', richtung: 'vom_kern', nurPruefmodus: false, felder: ['port', 'uhr', 'lauf', 'lead'], bereiche: { port: [1, 6], uhr: [0, 1], lauf: [0, 2], lead: [0, 24000] } },
  '/e/ext/probe': { typen: ',hiii', abschnitt: '5.15', richtung: 'vom_kern', nurPruefmodus: false, felder: ['id', 'port', 'samples', 'quantum'], bereiche: { port: [1, 6], samples: [-1, 24000] } },
  '/e/graph': { typen: ',ss', abschnitt: '5.12', richtung: 'vom_kern', nurPruefmodus: false, felder: ['kanal', 'name'], bereiche: {} },
  '/zustand/arr': { typen: ',iiidhdif', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['nr', 'status', 'loop_an', 'projekt_beat', 'ursprung_sample', 'start_beat', 'metronom_an', 'limiter_db'], bereiche: { status: [0, 3], loop_an: [0, 1], metronom_an: [0, 1], limiter_db: [-200, 0] } },
  '/zustand/arr/midi': { typen: ',iiiii', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['spur', 'gehalten', 'ein', 'aus', 'verloren'], bereiche: { spur: [1, 128] } },
  '/zustand/arr/tempo_karte': { typen: ',i', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['zustand'], bereiche: { zustand: [0, 3] } },
  '/zustand/warp': { typen: ',iiiii', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['stimmen', 'unterlauf', 'kein_platz', 'spaet', 'faeden'], bereiche: {} },
  '/zustand/mod': { typen: ',if', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['nr', 'wert'], bereiche: { nr: [1, 16], wert: [-1, 1] } },
  '/zustand/zelle': { typen: ',siiddid', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['spur', 'zelle', 'verwaist', 'ab_beat', 'versatz_beats', 'wartend', 'wartend_ab'], bereiche: { zelle: [0, 16], verwaist: [0, 1], wartend: [-1, 16] } },
  '/zustand/ins_host': { typen: ',iiiiiiiiiiiiiiiiiiiiiiiii', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['h_1', 'gesund_1', 'rundweg_1', 'h_2', 'gesund_2', 'rundweg_2', 'h_3', 'gesund_3', 'rundweg_3', 'h_4', 'gesund_4', 'rundweg_4', 'h_5', 'gesund_5', 'rundweg_5', 'h_6', 'gesund_6', 'rundweg_6', 'h_7', 'gesund_7', 'rundweg_7', 'h_8', 'gesund_8', 'rundweg_8', 'schluessel_da'], bereiche: { h_1: [1, 1], gesund_1: [0, 1], rundweg_1: [-1, 16383], h_2: [2, 2], gesund_2: [0, 1], rundweg_2: [-1, 16383], h_3: [3, 3], gesund_3: [0, 1], rundweg_3: [-1, 16383], h_4: [4, 4], gesund_4: [0, 1], rundweg_4: [-1, 16383], h_5: [5, 5], gesund_5: [0, 1], rundweg_5: [-1, 16383], h_6: [6, 6], gesund_6: [0, 1], rundweg_6: [-1, 16383], h_7: [7, 7], gesund_7: [0, 1], rundweg_7: [-1, 16383], h_8: [8, 8], gesund_8: [0, 1], rundweg_8: [-1, 16383], schluessel_da: [0, 1] } },
  '/zustand/hall_pool': { typen: ',iiii', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['an', 'faeden', 'spaet', 'zurueck'], bereiche: { an: [0, 1] } },
  '/zustand/spur_pool': { typen: ',iiiiiiiiiiiiii', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['an', 'modus', 'blocks_parallel', 'einheiten_worker', 'einheiten_caller', 'seriell_summe', 'haengt', 'spaet', 'zurueck', 'abgekoppelt', 'ausgesetzt', 'tausch_verschoben', 'bk_schlafend', 'bk_geschlafen_bloecke'], bereiche: { an: [0, 1], modus: [0, 2] } },
  '/zustand/ein': { typen: ',ihhhh', abschnitt: '5.14', richtung: 'vom_kern', nurPruefmodus: false, felder: ['verbunden', 'midi_gesehen', 'midi_verloren', 'midi_sample', 'flanke_sample'], bereiche: {} },
  '/zustand/rec': { typen: ',iiihdiii', abschnitt: '5.14', richtung: 'vom_kern', nurPruefmodus: false, felder: ['status', 'kennung', 'scharf', 'luecken', 'projekt_beat', 'ausgang_vorhalt', 'quantum', 'rec_midi_scharf'], bereiche: { status: [0, 4] } },
  '/e/aufnahme': { typen: ',iiihhii', abschnitt: '5.14', richtung: 'vom_kern', nurPruefmodus: false, felder: ['spur', 'kennung', 'status', 'frames', 'start_sample', 'luecken', 'art'], bereiche: { spur: [0, 128], status: [0, 3], art: [0, 1] } },
  '/e/freeze': { typen: ',iiih', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['spur', 'kennung', 'status', 'frames'], bereiche: { spur: [1, 128], status: [0, 2] } },
  '/e/abgriff': { typen: ',iiiih', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['art', 'nr', 'kennung', 'status', 'frames'], bereiche: { art: [0, 3], nr: [1, 128], status: [0, 2] } },
  '/e/export_lauf': { typen: ',hfiis', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['frames', 'spitze', 'luecken', 'ungesund', 'grund'], bereiche: {} },
  '/e/ins_host': { typen: ',ii', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['h', 'gesund'], bereiche: { h: [1, 8], gesund: [0, 1] } },
  '/e/ins_mess': { typen: ',iis', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['h', 'rundweg', 'grund'], bereiche: { h: [1, 8], rundweg: [-1, 16383] } },
  '/e/auto': { typen: ',isi', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['spur', 'ziel', 'zustand'], bereiche: { spur: [1, 128], zustand: [0, 1] } },
  '/e/auto_punkt': { typen: ',sdf', abschnitt: '5.13', richtung: 'vom_kern', nurPruefmodus: false, felder: ['pfad', 'projekt_beat', 'wert'], bereiche: {} },
  '/e/mitschnitt': { typen: ',siid', abschnitt: '5.11', richtung: 'vom_kern', nurPruefmodus: false, felder: ['name', 'beats', 'status', 'ab_beat'], bereiche: { status: [0, 1] } },
  '/test/hand': { typen: ',sfh', abschnitt: '19.0', richtung: 'an_kern', nurPruefmodus: true, felder: ['pfad', 'midi_roh', 'sample'], bereiche: { midi_roh: [0, 1] } },
  '/test/klick': { typen: ',hssi', abschnitt: '19.0', richtung: 'an_kern', nurPruefmodus: true, felder: ['id', 'quelle', 'kanal', 'an'], bereiche: {} },
} as const;

export type Adresse = keyof typeof ADRESSEN;

/** Werte je Adresse in Feldreihenfolge: h (int64) als bigint, i, f, d als number, s als string. */
export interface Werte {
  '/k/hallo': [name: string, port: number, protokoll: number];
  '/k/tschuess': [name: string];
  '/k/willkommen': [protokoll: number, generation: number, sample: bigint, beat: number, bpm: number, kern_version: string];
  '/k/set/neu': [id: bigint, quelle: string, start_bpm: number];
  '/k/taktart': [id: bigint, quelle: string, beats: number];
  '/k/tempo/rampe': [id: bigint, quelle: string, ab_beat: number, ziel_bpm: number, dauer_beats: number];
  '/k/storno': [id: bigint, quelle: string, ziel_id: bigint];
  '/k/teil': [id: bigint, quelle: string, plan: string, teil: number, pfad: string, ab_beat: number, dauer_beats: number, nach: number, form: number, politik: number, gruppe: string, hoerschein: string];
  '/k/abbruch': [id: bigint, quelle: string, plan: string, teile: string];
  '/k/deck/laden': [id: bigint, quelle: string, deck: number, material_id: string, basis_bpm: number, fassung: number, mit_stems: number];
  '/k/deck/entladen': [id: bigint, quelle: string, deck: number];
  '/k/deck/start': [id: bigint, quelle: string, plan: string, gruppe: string, hoerschein: string, deck: number, ab_beat: number, quell_beat: number, politik: number];
  '/k/deck/stopp': [id: bigint, quelle: string, plan: string, gruppe: string, hoerschein: string, deck: number, ab_beat: number, politik: number];
  '/k/deck/loop': [id: bigint, quelle: string, plan: string, gruppe: string, hoerschein: string, deck: number, ab_beat: number, laenge_beats: number, politik: number, raster_beats: number];
  '/k/deck/loop_laenge': [id: bigint, quelle: string, plan: string, gruppe: string, hoerschein: string, deck: number, ab_beat: number, start_beat: number, laenge_beats: number, politik: number, raster_beats: number];
  '/k/deck/roll': [id: bigint, quelle: string, plan: string, gruppe: string, hoerschein: string, deck: number, ab_beat: number, laenge_beats: number, art: number, politik: number, raster_beats: number];
  '/k/deck/sprung': [id: bigint, quelle: string, plan: string, gruppe: string, hoerschein: string, deck: number, ab_beat: number, delta_beats: number, politik: number, raster_beats: number];
  '/k/deck/hotcue': [id: bigint, quelle: string, plan: string, gruppe: string, hoerschein: string, deck: number, ab_beat: number, nr: number, politik: number, raster_beats: number];
  '/k/deck/hotcue_setzen': [id: bigint, quelle: string, deck: number, nr: number, quell_beat: number];
  '/k/deck/scrub': [id: bigint, quelle: string, deck: number, phase: number, delta_beats: number];
  '/k/deck/raster': [id: bigint, quelle: string, deck: number, material_id: string, basis_bpm: number, fassung: number, versatz_frames: number];
  '/k/deck/slip': [id: bigint, quelle: string, deck: number, an: number];
  '/k/deck/basis_tausch': [id: bigint, quelle: string, deck: number, basis_bpm: number, fassung: number, ab_beat: number];
  '/k/hoerschein': [id: bigint, quelle: string, hs_id: string, kanal: string, inhalt: string, urteil: string, bpm_messung: number, gueltig_bis_beat: number, quell_von: number, quell_bis: number, sync_ms: number, pegel_diff_db: number, lufs_kurz: number];
  '/k/hoerschein/weg': [id: bigint, quelle: string, hs_id: string];
  '/k/schuss': [id: bigint, quelle: string, ab_beat: number, material_id: string, fassung: number, schuss_nr: number, pad: number, pegel_db: number, politik: number];
  '/k/hand/frei': [id: bigint, quelle: string, pfade: string];
  '/k/hand/stellung': [id: bigint, quelle: string, pfad: string, wert: number];
  '/k/hand/shown': [id: bigint, quelle: string, pfad: string, wert: number];
  '/k/ki/stopp': [id: bigint, quelle: string];
  '/k/ki/frei': [id: bigint, quelle: string];
  '/k/ki/spur': [id: bigint, quelle: string, kanaele: string];
  '/k/ki/stufe': [id: bigint, quelle: string, stufe: number];
  '/k/vorschlag_kanal': [id: bigint, quelle: string, kanal: string];
  '/k/led': [id: bigint, quelle: string, name: string, zustand: number];
  '/k/kiste': [id: bigint, quelle: string];
  '/k/mapping': [id: bigint, quelle: string, geraet: string];
  '/k/lernen': [id: bigint, quelle: string, an: number];
  '/k/live/tasten': [id: bigint, quelle: string, strom: number];
  '/k/live/klick': [id: bigint, quelle: string, an: number, ab_beat: number, takte: number];
  '/k/live/pads': [id: bigint, quelle: string, port: number, kanal: number];
  '/k/latenz': [id: bigint, quelle: string, ziel: string, samples: number];
  '/erz/strom': [id: bigint, quelle: string, strom: number, ziel: string];
  '/erz/fenster': [strom: number, sendung: number, modus: number, kappe: number, ab_beat: number, bis_beat: number, t_send_us: bigint];
  '/erz/ev': [strom: number, muster: number, ev_id: number, note: number, beat: number, dauer_beats: number, velocity: number];
  '/erz/cc': [strom: number, ev_id: number, cc: number, beat: number, wert: number];
  '/erz/pad': [strom: number, note: number, velocity: number];
  '/k/loop/rec': [id: bigint, quelle: string, beats: number, name: string, abgriff: string];
  '/k/loop/rec_ende': [id: bigint, quelle: string, name: string];
  '/k/fx': [id: bigint, quelle: string, einheit: number, art: number, beats: number, wet: number, param1: number, param2: number, param3: number, an: number];
  '/k/fx/zuweisung': [id: bigint, quelle: string, einheit: number, kanal: string, an: number];
  '/k/fx/routing': [id: bigint, quelle: string, routing: number];
  '/k/container/quelle': [id: bigint, quelle: string, container: number, art: number];
  '/k/container/input': [id: bigint, quelle: string, container: number, paar: number, versatz: number, verzoegerung: number];
  '/k/ext/clock': [id: bigint, quelle: string, port: number, an: number];
  '/k/ext/run': [id: bigint, quelle: string, port: number, an: number];
  '/k/ext/lead': [id: bigint, quelle: string, port: number, samples: number];
  '/k/ext/probe': [id: bigint, quelle: string, port: number, paar: number, art: number, kanal: number, ton: number];
  '/k/kanal/graph': [id: bigint, quelle: string, kanal: string, name: string];
  '/k/graph/frage': [id: bigint, quelle: string];
  '/k/arr/laden': [id: bigint, quelle: string, nr: number];
  '/k/arr/laden_ab': [id: bigint, quelle: string, nr: number, ab_beat: number];
  '/k/arr/start': [id: bigint, quelle: string, start_beat: number, quant: number];
  '/k/arr/stopp': [id: bigint, quelle: string, quant: number];
  '/k/arr/loop': [id: bigint, quelle: string, an: number, von_beat: number, bis_beat: number];
  '/k/arr/metronom': [id: bigint, quelle: string, an: number, pegel_db: number, ziel: number];
  '/k/arr/tempo_karte': [id: bigint, quelle: string, an: number];
  '/k/arr/freeze': [id: bigint, quelle: string, spur: number, von_beat: number, bis_beat: number, kennung: number];
  '/k/arr/abgriff': [id: bigint, quelle: string, art: number, nr: number, punkt: number, von_beat: number, bis_beat: number, kennung: number];
  '/k/arr/export_lauf': [id: bigint, quelle: string, pfad: string, von_beat: number, bis_beat: number];
  '/k/arr/ins_host': [id: bigint, quelle: string, h: number, gesund: number];
  '/k/arr/ins_mess': [id: bigint, quelle: string, h: number];
  '/k/scope/tap': [id: bigint, quelle: string, slot: number, kind: number, nr: number, point: number, art: number];
  '/k/arr/auto': [id: bigint, quelle: string, spur: number, ziel: string, an: number];
  '/k/arr/arm': [id: bigint, quelle: string, spur: number, an: number, modus: number];
  '/k/arr/note': [id: bigint, quelle: string, spur: number, ton: number, vel: number];
  '/k/arr/roll': [id: bigint, quelle: string, spur: number, ton: number, vel: number, laenge_beats: number, ab_beat: number, swing: number];
  '/k/arr/stift': [id: bigint, quelle: string, spur: number, satz: number, zeile: number, spalte: number, wert: number];
  '/k/arr/zelle_start': [id: bigint, quelle: string, spur: string, zelle: number, ab_beat: number, versatz_beats: number];
  '/k/arr/zelle_stopp': [id: bigint, quelle: string, spur: string, ab_beat: number];
  '/k/arr/zelle_verwerfen': [id: bigint, quelle: string, spur: string, ab_beat: number];
  '/k/arr/geraet_wert': [id: bigint, quelle: string, spur: string, param: number, wert: number];
  '/k/arr/geraet_wert_start': [id: bigint, quelle: string, spur: string, param: number, wert: number, ab_beat: number];
  '/k/rec/spur': [id: bigint, quelle: string, spur: number, scharf: number, eingang: number, modus: number, monitor: number];
  '/k/rec/start': [id: bigint, quelle: string, kennung: number, nachlauf_samples: number, frist_samples: number, vorzaehler_takte: number];
  '/k/rec/stopp': [id: bigint, quelle: string];
  '/erz/quittung': [strom: number, sendung: number, verworfen: number, verworfen_anderes_muster: number, eingefuegt: number, zu_spaet: number, ungehoert: number, voll: number];
  '/q': [id: bigint, quelle: string, status: number, ist_sample: bigint, ist_beat: number, grund: string];
  '/q/stand': [id: bigint, quelle: string, status: number, ist_sample: bigint, ist_beat: number, grund: string];
  '/uhr': [sample: bigint, mono_ns: bigint, beat: number, bpm: number, bpm_pro_s: number];
  '/takt': [takt: number, phrase: number, sample: bigint, beat: number, bpm: number];
  '/zustand/kern': [generation: number, quantum: number, sample: bigint, frame_luecken: number, ausgelassene_perioden: number, cb_max_us: number, cb_p99_us: number, aufwach_max_us: number, stretcher_aktiv: number, befehle_wartend: number, ki_gestoppt: number, ereignisse_verloren: bigint];
  '/zustand/deck': [deck: number, status: number, material_id: string, basis_bpm: number, fassung: number, quell_beat: number, beats_bis_ende: number, faktor: number, vorlauf_ms: number, hoerweg: number, stretcher_fuell: number, versatz_intern_ms: number, keylock_unterlauf: number, keylock_aufgegeben: number];
  '/zustand/komp': [kanal: string, gr_db: number];
  '/zustand/mix': [kanal: string, gate_db: number, mb_tief_db: number, mb_mitte_db: number, mb_hoch_db: number, lim_db: number];
  '/e/ins_gr': [kanal: string, gr_db: number];
  '/e/stufe_pegel': [kanal: string, ein_db: number, aus_db: number];
  '/e/graph_late': [strom: number, blocks: number];
  '/zustand/chain': [strip: string, order: number, slot: number, on: number, mix: number, asleep: number, leaving: number, cost: number];
  '/e/chain_overload': [strip: string, slot: number, cost: number, load: number];
  '/zustand/spektrum': [kanal: string, rahmen: number, pegel: string];
  '/pegel': [kanal: string, spitze_db: number, echtspitze_dbtp: number, lufs_m: number, lufs_s: number, band_tief_db: number, band_mitte_db: number, band_hoch_db: number];
  '/e/regler': [pfad: string, wert: number, halter: string, sample: bigint, beat: number];
  '/e/hand': [pfad: string, wert: number, sample: bigint, beat: number];
  '/e/taste': [name: string, wert: number, sample: bigint, beat: number];
  '/e/note': [quelle: number, ton: number, vel: number, sample: bigint, beat: number];
  '/e/pad': [quelle: number, kanal: number, ton: number, vel: number, spur: number, ton_ziel: number, sample: bigint, beat: number];
  '/e/seitenziel': [ziel: string, wert: number, quelle: number, sample: bigint, beat: number];
  '/e/gelernt': [id: bigint, quelle: number, kanal: number, nr: number, wert: number, belegt: number];
  '/e/geladen': [deck: number, material_id: string, basis_bpm: number, fassung: number, mit_stems: number, sample: bigint];
  '/e/halter': [pfad: string, halter: string, sample: bigint, beat: number];
  '/e/invariante': [art: string, plan: string, teil: number, sample: bigint, beat: number];
  '/e/rueckfall': [deck: number, an: number, quell_beat_start: number, laenge_beats: number, beat: number, sample: bigint];
  '/e/frist': [deck: number, beats_bis_ende: number, beat: number, sample: bigint];
  '/e/luecke': [sample: bigint, frames: number, zyklen: number];
  '/e/quantum': [alt: number, neu: number, sample: bigint];
  '/e/raster': [deck: number, material_id: string, quell_beat: number, versatz_ms: number, sample: bigint];
  '/e/hotcue': [deck: number, material_id: string, nr: number, quell_beat: number, sample: bigint];
  '/e/rueckweg': [kanal: string, lebt: number, sample: bigint];
  '/e/ki': [gestoppt: number, grund: string, sample: bigint];
  '/e/tempo': [bpm: number, ab_beat: number, dauer_beats: number, sample: bigint];
  '/e/neustart': [generation: number, sample: bigint];
  '/e/protokollfehler': [adresse: string, grund: string];
  '/nb': [zustand: number, takte_in_schleife: number, generation_gesehen: number, w: bigint];
  '/e/fx': [einheit: number, art: number, beats: number, wet: number, param1: number, param2: number, param3: number, an: number];
  '/e/fx/zuweisung': [einheit: number, kanal: string, an: number];
  '/e/kanal_limiter': [gebaut: number, latenz_samples: number];
  '/e/replay': [running: number, rows: number];
  '/e/fx/routing': [routing: number];
  '/e/container/quelle': [container: number, art: number];
  '/e/ext': [port: number, uhr: number, lauf: number, lead: number];
  '/e/ext/probe': [id: bigint, port: number, samples: number, quantum: number];
  '/e/graph': [kanal: string, name: string];
  '/zustand/arr': [nr: number, status: number, loop_an: number, projekt_beat: number, ursprung_sample: bigint, start_beat: number, metronom_an: number, limiter_db: number];
  '/zustand/arr/midi': [spur: number, gehalten: number, ein: number, aus: number, verloren: number];
  '/zustand/arr/tempo_karte': [zustand: number];
  '/zustand/warp': [stimmen: number, unterlauf: number, kein_platz: number, spaet: number, faeden: number];
  '/zustand/mod': [nr: number, wert: number];
  '/zustand/zelle': [spur: string, zelle: number, verwaist: number, ab_beat: number, versatz_beats: number, wartend: number, wartend_ab: number];
  '/zustand/ins_host': [h_1: number, gesund_1: number, rundweg_1: number, h_2: number, gesund_2: number, rundweg_2: number, h_3: number, gesund_3: number, rundweg_3: number, h_4: number, gesund_4: number, rundweg_4: number, h_5: number, gesund_5: number, rundweg_5: number, h_6: number, gesund_6: number, rundweg_6: number, h_7: number, gesund_7: number, rundweg_7: number, h_8: number, gesund_8: number, rundweg_8: number, schluessel_da: number];
  '/zustand/hall_pool': [an: number, faeden: number, spaet: number, zurueck: number];
  '/zustand/spur_pool': [an: number, modus: number, blocks_parallel: number, einheiten_worker: number, einheiten_caller: number, seriell_summe: number, haengt: number, spaet: number, zurueck: number, abgekoppelt: number, ausgesetzt: number, tausch_verschoben: number, bk_schlafend: number, bk_geschlafen_bloecke: number];
  '/zustand/ein': [verbunden: number, midi_gesehen: bigint, midi_verloren: bigint, midi_sample: bigint, flanke_sample: bigint];
  '/zustand/rec': [status: number, kennung: number, scharf: number, luecken: bigint, projekt_beat: number, ausgang_vorhalt: number, quantum: number, rec_midi_scharf: number];
  '/e/aufnahme': [spur: number, kennung: number, status: number, frames: bigint, start_sample: bigint, luecken: number, art: number];
  '/e/freeze': [spur: number, kennung: number, status: number, frames: bigint];
  '/e/abgriff': [art: number, nr: number, kennung: number, status: number, frames: bigint];
  '/e/export_lauf': [frames: bigint, spitze: number, luecken: number, ungesund: number, grund: string];
  '/e/ins_host': [h: number, gesund: number];
  '/e/ins_mess': [h: number, rundweg: number, grund: string];
  '/e/auto': [spur: number, ziel: string, zustand: number];
  '/e/auto_punkt': [pfad: string, projekt_beat: number, wert: number];
  '/e/mitschnitt': [name: string, beats: number, status: number, ab_beat: number];
  '/test/hand': [pfad: string, midi_roh: number, sample: bigint];
  '/test/klick': [id: bigint, quelle: string, kanal: string, an: number];
}

export const QUELLE = ['andreas', 'cypher', 'leitstand', 'erzeuger', 'werkstatt', 'pruefstand'] as const;
export const MITSCHNITT_ABGRIFF = ['strom1', 'strom_summe', 'container/1', 'container/2', 'container/3', 'container/4', 'container/5', 'container/6', 'container/7', 'container/8', 'container/9', 'container/1/vor_fader', 'container/2/vor_fader', 'container/3/vor_fader', 'container/4/vor_fader', 'container/5/vor_fader', 'container/6/vor_fader', 'container/7/vor_fader', 'container/8/vor_fader', 'container/9/vor_fader', 'master'] as const;
export const POLITIK = { musik: 0, zustand: 1, raster: 2, takt: 3 } as const;
export const POLITIK_TEIL = { musik: 0, zustand: 1 } as const;
export const FORM = { linear: 0, s_kurve: 1 } as const;
export const RASTER_BEATS = [0.25, 1, 4, 16, 32] as const;
export const FX_BEATS = [0.25, 0.5, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 16] as const;
export const FX_KANAL = ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1', 'master'] as const;
export const FX_KANAL_12 = ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1', 'master'] as const;
export const FX_KANAL_3 = ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1'] as const;
export const GRAPH_KANAL = ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1', 'fx/3', 'fx/4', 'master', 'deck/1.2', 'deck/1.3', 'deck/1.4', 'deck/2.2', 'deck/2.3', 'deck/2.4', 'pad/1.2', 'pad/1.3', 'pad/1.4', 'pad/2.2', 'pad/2.3', 'pad/2.4', 'place/5.2', 'place/5.3', 'place/5.4', 'place/6.2', 'place/6.3', 'place/6.4', 'place/7.2', 'place/7.3', 'place/7.4', 'place/8.2', 'place/8.3', 'place/8.4', 'loops/1.2', 'loops/1.3', 'loops/1.4', 'master.2', 'master.3', 'master.4'] as const;
export const GRAPH_PLATZ = ['deck/1', 'deck/2', 'pad/1', 'pad/2', 'place/5', 'place/6', 'place/7', 'place/8', 'loops/1', 'fx/3', 'fx/4', 'master', 'strom/2', 'strom/3', 'strom/5', 'strom/6', 'strom/7', 'strom/9', 'strom/10', 'deck/1.2', 'deck/1.3', 'deck/1.4', 'deck/2.2', 'deck/2.3', 'deck/2.4', 'pad/1.2', 'pad/1.3', 'pad/1.4', 'pad/2.2', 'pad/2.3', 'pad/2.4', 'place/5.2', 'place/5.3', 'place/5.4', 'place/6.2', 'place/6.3', 'place/6.4', 'place/7.2', 'place/7.3', 'place/7.4', 'place/8.2', 'place/8.3', 'place/8.4', 'loops/1.2', 'loops/1.3', 'loops/1.4', 'master.2', 'master.3', 'master.4'] as const;
export const ROLL_ART = { band_schatten: 0, puffer_keylock: 1 } as const;
export const AUTO_ZIEL = ['fader', 'pan', 'mute', 'solo'] as const;
export const URTEIL = ['ok'] as const;
export const LED_ZUSTAND = { aus: 0, an: 1, blinkt: 2, blinkt_schnell: 3 } as const;
export const ERZ_PARAMETER = { begin: 0, end: 1, speed: 2, halbton: 3, cut: 4, attack: 5, release: 6, halten: 7, laenge_beats: 8, regler: 16, pan: 80, cutoff: 81, resonance: 82, hcutoff: 83, hresonance: 84, bandf: 85, bandq: 86, lpenv: 87, lpattack: 88, lpdecay: 89, lpsustain: 90, lprelease: 91, ftype: 92, shape: 93, distort: 94, crush: 95, coarse: 96, decay: 97, sustain: 98, room: 99, delay: 100, gain: 101, accelerate: 102, loop: 103, loop_begin: 104, loop_end: 105, nudge: 106, variante: 107, cc: 128 } as const;
export const ERZ_MODUS = { B: 66 } as const;
export const STATUS = { angenommen: 1, gestartet: 2, fertig: 3, verspaetet_verworfen: 4, verspaetet_ausgefuehrt: 5, abgelehnt: 6, abgebrochen: 7, storniert: 8 } as const;
export const STATUS_STAND = { wartet: 1, laeuft: 2 } as const;
export const DECK_STATUS = { leer: 0, geladen: 1, laeuft: 2, loop: 3, roll: 4, rueckfall: 5 } as const;
export const HOERWEG = { direkt: 0, stretcher: 1, puffer: 2 } as const;
export const TASTE = ['annehmen', 'verwerfen', 'cypher_vorschlag', 'cypher_hoeren', 'stopp', 'freigabe', 'urteil_gut', 'urteil_daneben', 'autonomie', 'spielart', 'laenge', 'spielart_start', 'basstausch', 'kiste_laden', 'kiste_wahl', 'tempo_basis', 'zuruf'] as const;
export const INVARIANTE_ART = ['sub_doppelt', 'master_leer', 'hoerschein'] as const;
export const PROTOKOLLFEHLER_GRUND = ['unbekannte_adresse', 'falsche_typen', 'protokoll'] as const;
export const NB_ZUSTAND = { durchreichen: 0, schleife: 1, ausgeblendet: 2, rueckgabe: 3 } as const;
export const GRUENDE = ['zu_spaet', 'regler_beim_menschen', 'regler_verplant', 'ueberlappung', 'nur_hand', 'nur_rampe', 'unbekannter_regler', 'unbekanntes_deck', 'ausserhalb_bereich', 'kein_hoerschein', 'hoerschein_anderer_kanal', 'hoerschein_anderer_inhalt', 'hoerschein_anderes_tempo', 'hoerschein_abgelaufen', 'hoerschein_anderer_abschnitt', 'ziel_ungehoert', 'keine_stems', 'hoerschein_nicht_sync', 'hoerschein_pegel', 'invariante_sub_doppelt', 'invariante_master_leer', 'deck_beruehrt', 'deck_hoerbar', 'deck_laeuft', 'nicht_geladen', 'material_fehlt', 'pruefung', 'budget_speicher', 'budget_stretcher', 'karte_voll', 'tempo_rampe', 'tempo_karte', 'ki_gestoppt', 'rechner_fehlt', 'kein_stretcher', 'autonomie', 'form', 'hand', 'abbruch', 'ki_stopp', 'unbekannte_adresse', 'falsche_typen', 'protokoll', 'grenze_sub', 'neustart', 'datei_fehlt', 'format', 'audio_fehlt', 'zu_gross', 'spur_bereich', 'reserviert', 'kein_eingang', 'aufnahme_laeuft', 'zu_viele_scharf', 'eingang_fehlt', 'kein_platz', 'warp_maschine_fehlt', 'nur_andreas', 'auto_ziel_unbekannt', 'laeuft', 'host_fehlt', 'kein_rueckweg', 'belegt', 'schreiber_ueberlauf', 'zelle_leer', 'live_ohne_container', 'dj_doppelt', 'send_ausser_modul', 'zellen_ungueltig', 'latenz', 'zu_lang'] as const;
