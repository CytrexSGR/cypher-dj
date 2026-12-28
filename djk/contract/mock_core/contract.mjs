// Der Vertrag (INTERFACES.md, Version 1) als Tabellen für die Kern-Attrappe.
// Adressen und Typ-Zeichenketten wörtlich aus §4, §5, §19.0 und ROADMAP Z1. Ein Test gleicht sie
// gegen den Vertragstext und gegen djk/contract/osc.json ab (tests/contract.test.mjs).

import { INSERT_REGLER_ZEILEN } from './insert_controls.mjs';
import { pultContainerPfad, pultBusPfad, pultBkN, entityAlternation, playerOfPlace, pultContainerPlayer, pultPlayerNumbers } from '../pult.ts';   // container core V1: the one table of the containers
import { reglerZeilen } from '../controls_lines.ts';

export const PROTOKOLL = 1;
export const KERN_VERSION = 'attrappe-13.1';

const f = (typen, felder, schwanz = null) => (schwanz ? { typen, felder: felder.split(' '), schwanz } : { typen, felder: felder.split(' ') });   // schwanz: the optional repeated tail (0 to n times), e.g. 'iii'
const DECK_PLAN = 'id quelle plan gruppe hoerschein deck ab_beat';

// Befehle an den Kern (§4, §19.0 /test/hand, ROADMAP Z1 /test/klick)
export const BEFEHLE = {
  '/k/hallo': f('sii', 'name port protokoll'),
  '/k/tschuess': f('s', 'name'),
  '/k/set/neu': f('hsd', 'id quelle start_bpm'),
  '/k/taktart': f('hsi', 'id quelle beats'),   // time signature phase 2 (§4.2)
  '/k/tempo/rampe': f('hsddd', 'id quelle ab_beat ziel_bpm dauer_beats'),
  '/k/storno': f('hsh', 'id quelle ziel_id'),
  '/k/teil': f('hssisddfiiss', 'id quelle plan teil pfad ab_beat dauer_beats nach form politik gruppe hoerschein'),
  '/k/abbruch': f('hsss', 'id quelle plan teile'),
  '/k/deck/laden': f('hsisdii', 'id quelle deck material_id basis_bpm fassung mit_stems'),
  '/k/deck/entladen': f('hsi', 'id quelle deck'),
  '/k/deck/start': f('hssssiddi', `${DECK_PLAN} quell_beat politik`),
  '/k/deck/stopp': f('hssssidi', `${DECK_PLAN} politik`),
  '/k/deck/loop': f('hssssiddid', `${DECK_PLAN} laenge_beats politik raster_beats`),
  '/k/deck/loop_laenge': f('hssssidddid', `${DECK_PLAN} start_beat laenge_beats politik raster_beats`),   // Loop mit festem Start (§4.4, 2026-10-21)
  '/k/deck/roll': f('hssssiddiid', `${DECK_PLAN} laenge_beats art politik raster_beats`),
  '/k/deck/sprung': f('hssssiddid', `${DECK_PLAN} delta_beats politik raster_beats`),
  '/k/deck/hotcue': f('hssssidiid', `${DECK_PLAN} nr politik raster_beats`),
  '/k/deck/hotcue_setzen': f('hsiid', 'id quelle deck nr quell_beat'),
  '/k/deck/raster': f('hsisdii', 'id quelle deck material_id basis_bpm fassung versatz_frames'),
  '/k/deck/scrub': f('hsiid', 'id quelle deck phase delta_beats'),                       // Hörbares Ziehen 2026-10-17 (§4.4)
  '/k/deck/slip': f('hsii', 'id quelle deck an'),
  '/k/deck/basis_tausch': f('hsidid', 'id quelle deck basis_bpm fassung ab_beat'),
  '/k/hoerschein': f('hsssssddddfff', 'id quelle hs_id kanal inhalt urteil bpm_messung gueltig_bis_beat quell_von quell_bis sync_ms pegel_diff_db lufs_kurz'),
  '/k/hoerschein/weg': f('hss', 'id quelle hs_id'),
  '/k/schuss': f('hsdsiiifi', 'id quelle ab_beat material_id fassung schuss_nr pad pegel_db politik'),
  '/k/ki/stopp': f('hs', 'id quelle'),
  '/k/rec/spur': f('hsiiiii', 'id quelle spur scharf eingang modus monitor'),                        // 1.8 (§4.12)
  '/k/rec/start': f('hsiiii', 'id quelle kennung nachlauf_samples frist_samples vorzaehler_takte'),
  '/k/rec/stopp': f('hs', 'id quelle'),
  '/k/ki/frei': f('hs', 'id quelle'),
  '/k/ki/spur': f('hss', 'id quelle kanaele'),
  '/k/ki/stufe': f('hsi', 'id quelle stufe'),
  '/k/vorschlag_kanal': f('hss', 'id quelle kanal'),
  '/k/led': f('hssi', 'id quelle name zustand'),
  '/k/kiste': f('hs', 'id quelle'),
  '/k/mapping': f('hss', 'id quelle geraet'),
  '/k/lernen': f('hsi', 'id quelle an'),
  '/k/live/tasten': f('hsi', 'id quelle strom'),
  '/k/live/klick': f('hsidi', 'id quelle an ab_beat takte'),   // live click and count-in apart from the production transport (§4.7, 2026-12-16)
  '/k/live/pads': f('hsii', 'id quelle port kanal', 'iii'),   // pad map of one (port, channel): triples (ton, spur, ton_ziel) in the tail (§4.7, 2026-12-16)
  '/k/latenz': f('hssi', 'id quelle ziel samples'),
  '/erz/strom': f('hsis', 'id quelle strom ziel'),
  '/erz/fenster': f('iiiiddh', 'strom sendung modus kappe ab_beat bis_beat t_send_us'),
  '/erz/ev': f('iiiiddf', 'strom muster ev_id note beat dauer_beats velocity'),
  '/erz/cc': f('iiidf', 'strom ev_id cc beat wert'),
  '/erz/pad': f('iif', 'strom note velocity'),
  '/k/fx': f('hsiidddddi', 'id quelle einheit art beats wet param1 param2 param3 an'),   // AUFTRAG 2026-09-28 (§4.10)
  '/k/fx/zuweisung': f('hsisi', 'id quelle einheit kanal an'),                          // AUFTRAG 2026-09-28 (§4.10)
  '/k/fx/routing': f('hsi', 'id quelle routing'),                                        // Ohr Task 15 (§4.10)
  '/k/container/quelle': f('hsii', 'id quelle container art'),   // container core (§4.10)
  '/k/container/input': f('hsiiii', 'id quelle container paar versatz verzoegerung'),   // audio inputs on a place (§4.10)
  '/k/ext/clock': f('hsii', 'id quelle port an'),   // external instruments on a device port (§4.14)
  '/k/ext/run': f('hsii', 'id quelle port an'),
  '/k/ext/lead': f('hsii', 'id quelle port samples'),
  '/k/ext/probe': f('hsiiiii', 'id quelle port paar art kanal ton'),
  '/k/kanal/graph': f('hsss', 'id quelle kanal name'),   // Baukasten S3c (§4.10)
  '/k/graph/frage': f('hs', 'id quelle'),   // Baukasten S16 (§4.10)
  '/k/loop/rec': f('hsiss', 'id quelle beats name abgriff'),
  '/k/loop/rec_ende': f('hss', 'id quelle name'),
  '/k/arr/laden': f('hsi', 'id quelle nr'),                                       // D1 K1 (§4.11)
  '/k/arr/laden_ab': f('hsid', 'id quelle nr ab_beat'),                          // studio jam stage 1 (§4.11)
  '/k/arr/start': f('hsdi', 'id quelle start_beat quant'),
  '/k/arr/stopp': f('hsi', 'id quelle quant'),
  '/k/arr/loop': f('hsidd', 'id quelle an von_beat bis_beat'),
  '/k/arr/metronom': f('hsifi', 'id quelle an pegel_db ziel'),
  '/k/arr/tempo_karte': f('hsi', 'id quelle an'),   // tempo map task 3 (§4.11)
  '/k/arr/freeze': f('hsiddi', 'id quelle spur von_beat bis_beat kennung'),        // Paket K3
  '/k/arr/abgriff': f('hsiiiddi', 'id quelle art nr punkt von_beat bis_beat kennung'),   // 1.10 slice 7 (T5)
  '/k/arr/ins_host': f('hsii', 'id quelle h gesund'),                                // plan 1.11 T5 (§4.11)
  '/k/arr/ins_mess': f('hsi', 'id quelle h'),                                         // plan 1.11 T5 (§4.11)
  '/k/arr/export_lauf': f('hssdd', 'id quelle pfad von_beat bis_beat'),               // plan 1.11 T12 (§4.11)
  '/k/scope/tap': f('hsiiiii', 'id quelle slot kind nr point art'),                   // live tap (§4.13); the stand-in has no scope ring and no handler for it
  '/k/hand/stellung': f('hssf', 'id quelle pfad wert'),                               // §4.3: the position a bridge gave a device control (value feedback)
  '/k/hand/shown': f('hssf', 'id quelle pfad wert'),                                  // §4.3: the position of a screen's handle
  '/k/hand/frei': f('hss', 'id quelle pfade'),                                      // §4.3: a project switch releases the human holder
  '/k/arr/auto': f('hsisi', 'id quelle spur ziel an'),                              // 1.12 Slice 3 (§4.11)
  '/k/arr/arm': f('hsiii', 'id quelle spur an modus'),                              // 1.12 Slice 3 (§4.11)
  '/k/arr/stift': f('hsiiiif', 'id quelle spur satz zeile spalte wert'),                       // Kraken patch field task 1 (§4.11)
  '/k/arr/zelle_start': f('hssidd', 'id quelle spur zelle ab_beat versatz_beats'),     // loop deck V0 (§4.11)
  '/k/arr/zelle_stopp': f('hssd', 'id quelle spur ab_beat'),                          // loop deck V0 (§4.11)
  '/k/arr/geraet_wert': f('hssif', 'id quelle spur param wert'),                      // groove machines, live knob (§4.11)
  '/k/arr/zelle_verwerfen': f('hssd', 'id quelle spur ab_beat'),                      // takes a waiting launch back (§4.11)
  '/k/arr/geraet_wert_start':f('hssifd', 'id quelle spur param wert ab_beat'),       // the knob value of a waiting start (§4.11)
  '/k/arr/note': f('hsiii', 'id quelle spur ton vel'),                              // sampler plan A1 task 7 (§4.11)
  '/k/arr/roll': f('hsiiiddf', 'id quelle spur ton vel laenge_beats ab_beat swing'), // note repeat (§4.11)
  '/test/hand': f('sfh', 'pfad midi_roh sample'),
  '/test/klick': f('hssi', 'id quelle kanal an'),
};

// Ausgaben des Kerns (§5 ohne /nb, das sendet die Notbahn; dazu /erz/quittung aus §4.8)
export const AUSGABEN = {
  '/q': f('hsihds', 'id quelle status ist_sample ist_beat grund'),
  '/q/stand': f('hsihds', 'id quelle status ist_sample ist_beat grund'),
  '/k/willkommen': f('iihdds', 'protokoll generation sample beat bpm kern_version'),
  '/uhr': f('hhddd', 'sample mono_ns beat bpm bpm_pro_s'),
  '/takt': f('iihdd', 'takt phrase sample beat bpm'),
  '/zustand/kern': f('iihiiiiiiiih', 'generation quantum sample frame_luecken ausgelassene_perioden cb_max_us cb_p99_us aufwach_max_us stretcher_aktiv befehle_wartend ki_gestoppt ereignisse_verloren'),
  '/zustand/deck': f('iisdidddfiifii', 'deck status material_id basis_bpm fassung quell_beat beats_bis_ende faktor vorlauf_ms hoerweg stretcher_fuell versatz_intern_ms keylock_unterlauf keylock_aufgegeben'),
  '/zustand/komp': f('sf', 'kanal gr_db'),   // Effekt-Sektion Schritt 2 (§5.5c), osc.json: /zustand/komp
  '/zustand/mix': f('sfffff', 'kanal gate_db mb_tief_db mb_mitte_db mb_hoch_db lim_db'),   // 1.15 A6 (§5.5d), type entry only: the Attrappe never sends it
  '/e/ins_gr': f('sf', 'kanal gr_db'),   // 1.10 slice 4a (§5.5f), type entry only: the Attrappe never sends it
  '/e/stufe_pegel': f('sff', 'kanal ein_db aus_db'),   // device faces T9 (§5.5g), type entry only: the Attrappe never sends it
  '/e/graph_late': f('ii', 'strom blocks'),   // §5.5h, type entry only: the Attrappe never sends it
  '/zustand/chain': f('siiifiif', 'strip order slot on mix asleep leaving cost'),   // effect chains (§5.5i), one message per slot
  '/e/chain_overload': f('siff', 'strip slot cost load'),   // §5.5j, type entry only: the Attrappe has no callback load and never sends it
  '/zustand/spektrum': f('sis', 'kanal rahmen pegel'),   // 1.15 A6 (§5.5e), type entry only: the sender is the real core (A7b)
  '/pegel': f('sfffffff', 'kanal spitze_db echtspitze_dbtp lufs_m lufs_s band_tief_db band_mitte_db band_hoch_db'),
  '/e/regler': f('sfshd', 'pfad wert halter sample beat'),
  '/e/hand': f('sfhd', 'pfad wert sample beat'),
  '/e/taste': f('sihd', 'name wert sample beat'),
  '/e/gelernt': f('hiiiii', 'id quelle kanal nr wert belegt'),
  '/e/note': f('iiihd', 'quelle ton vel sample beat'),   // plan 2 task 5: reported by the real core only, the stand-in emits none
  '/e/pad': f('iiiiiihd', 'quelle kanal ton vel spur ton_ziel sample beat'),   // pad hit on a mapped (port, channel, note); the stand-in emits it only for K.padTreffer (test hook), never from a MIDI port
  '/e/seitenziel': f('siihd', 'ziel wert quelle sample beat'),   // learn page targets task 1: reported by the real core only, the stand-in emits none
  '/e/geladen': f('isdiih', 'deck material_id basis_bpm fassung mit_stems sample'),
  '/e/halter': f('sshd', 'pfad halter sample beat'),
  '/e/invariante': f('ssihd', 'art plan teil sample beat'),
  '/e/rueckfall': f('iidddh', 'deck an quell_beat_start laenge_beats beat sample'),
  '/e/frist': f('iddh', 'deck beats_bis_ende beat sample'),
  '/e/luecke': f('hii', 'sample frames zyklen'),
  '/e/quantum': f('iih', 'alt neu sample'),
  '/e/raster': f('isdfh', 'deck material_id quell_beat versatz_ms sample'),
  '/e/hotcue': f('isidh', 'deck material_id nr quell_beat sample'),
  '/e/rueckweg': f('sih', 'kanal lebt sample'),
  '/e/ki': f('ish', 'gestoppt grund sample'),
  '/e/tempo': f('dddh', 'bpm ab_beat dauer_beats sample'),
  '/e/neustart': f('ih', 'generation sample'),
  '/e/protokollfehler': f('ss', 'adresse grund'),
  '/erz/quittung': f('iiiiiiii', 'strom sendung verworfen verworfen_anderes_muster eingefuegt zu_spaet ungehoert voll'),
  '/e/fx': f('iidddddi', 'einheit art beats wet param1 param2 param3 an'),   // AUFTRAG 2026-09-28 (§5.12)
  '/e/fx/zuweisung': f('isi', 'einheit kanal an'),                          // AUFTRAG 2026-09-28 (§5.12)
  '/e/fx/routing': f('i', 'routing'),                                       // Ohr Task 15 (§5.12)
  '/e/container/quelle': f('ii', 'container art'),   // container core (§5.12)
  '/e/ext': f('iiii', 'port uhr lauf lead'),   // external instruments (§5.15)
  '/e/ext/probe': f('hiii', 'id port samples quantum'),
  '/e/kanal_limiter': f('ii', 'gebaut latenz_samples'),                             // 1.15 A5c (§5.12)
  '/e/replay': f('ii', 'running rows'),   // the row replay to a new subscriber (§5.12); the mock keeps no rows and never sends it
  '/e/graph': f('ss', 'kanal name'),   // Baukasten S16 (§5.12)
  '/e/mitschnitt': f('siid', 'name beats status ab_beat'),
  '/zustand/arr': f('iiidhdif', 'nr status loop_an projekt_beat ursprung_sample start_beat metronom_an limiter_db'),   // D1 K1 (§5.13)
  '/zustand/ein': f('ihhhh', 'verbunden midi_gesehen midi_verloren midi_sample flanke_sample'),   // I08 (§5.14)
  '/zustand/rec': f('iiihdiii', 'status kennung scharf luecken projekt_beat ausgang_vorhalt quantum rec_midi_scharf'),   // 1.8 (§5.14)
  '/zustand/zelle': f('siiddid', 'spur zelle verwaist ab_beat versatz_beats wartend wartend_ab'),   // loop deck V0 (§5.13): the cell state of one loop deck track
  '/zustand/arr/tempo_karte': f('i', 'zustand'),   // tempo map task 3 (§5.13)
  '/zustand/arr/midi': f('iiiii', 'spur gehalten ein aus verloren'),   // strand 7 task 3.3 (§5.13), type entry only: the Attrappe never sends it
  '/zustand/mod': f('if', 'nr wert'),   // strand 6 D11 (§5.13), type entry only: the Attrappe has no modulators and never sends it
  '/zustand/warp': f('iiiii', 'stimmen unterlauf kein_platz spaet faeden'),   // 1.13 Slice 2 (§5.13): Zähler des Warp-Werks
  '/zustand/spur_pool': f('iiiiiiiiiiiiii', 'an modus blocks_parallel einheiten_worker einheiten_caller seriell_summe haengt spaet zurueck abgekoppelt ausgesetzt tausch_verschoben bk_schlafend bk_geschlafen_bloecke'),   // mehrkern slice 3.2 (§5.13): track phases on the Hall pool; the last three since real-time headroom task 2.2, the last two since task 3.2
  '/zustand/hall_pool': f('iiii', 'an faeden spaet zurueck'),   // mehrkern Task 5 (§5.13): Zustand des Hall-Pools
  '/e/aufnahme': f('iiihhii', 'spur kennung status frames start_sample luecken art'),
  '/e/auto_punkt': f('sdf', 'pfad projekt_beat wert'),                                                      // 1.12 Slice 3 (§5.13)
  '/e/auto': f('isi', 'spur ziel zustand'),                                                                 // 1.12 Slice 3 (§5.13)
  '/e/freeze': f('iiih', 'spur kennung status frames'),                                                    // Paket K3
  '/e/abgriff': f('iiiih', 'art nr kennung status frames'),
  '/e/ins_host': f('ii', 'h gesund'),                                                                      // plan 1.11 T5 (§5.13)
  '/e/export_lauf': f('hfiis', 'frames spitze luecken ungesund grund'),                                    // plan 1.11 T12 (§5.13)
  '/e/ins_mess': f('iis', 'h rundweg grund'),                                                              // plan 1.11 T5 (§5.13)
  '/zustand/ins_host': f('iiiiiiiiiiiiiiiiiiiiiiiii', 'h_1 gesund_1 rundweg_1 h_2 gesund_2 rundweg_2 h_3 gesund_3 rundweg_3 h_4 gesund_4 rundweg_4 h_5 gesund_5 rundweg_5 h_6 gesund_6 rundweg_6 h_7 gesund_7 rundweg_7 h_8 gesund_8 rundweg_8 schluessel_da'),   // plan 1.11 T5 (§5.13), type entry only: the sender is the real core                                                // 1.10 slice 7 (T5)
};

export const STATUS = { angenommen: 1, gestartet: 2, fertig: 3, verspaetet_verworfen: 4, verspaetet_ausgefuehrt: 5, abgelehnt: 6, abgebrochen: 7, storniert: 8 };
// 1.12 S3 (§4.11 /k/arr/auto): the overridable fields, index = field 0..3; osc.json werte.auto_ziel is the source, tests/arr_auto.test.mjs compares
export const AUTO_ZIELE = ['fader', 'pan', 'mute', 'solo'];
export const QUELLEN = ['andreas', 'cypher', 'leitstand', 'erzeuger', 'werkstatt', 'pruefstand'];

// §16.2, nur die Codes, die der Kern selbst vergibt
export const GRUENDE = new Set(['zu_spaet', 'regler_beim_menschen', 'regler_verplant', 'ueberlappung', 'nur_hand',
  'unbekannter_regler', 'unbekanntes_deck', 'ausserhalb_bereich', 'kein_hoerschein', 'hoerschein_anderer_kanal',
  'hoerschein_anderer_inhalt', 'hoerschein_anderes_tempo', 'hoerschein_abgelaufen', 'hoerschein_anderer_abschnitt',
  'ziel_ungehoert', 'keine_stems', 'invariante_sub_doppelt', 'invariante_master_leer', 'deck_beruehrt', 'deck_hoerbar',
  'deck_laeuft', 'nicht_geladen', 'material_fehlt', 'pruefung', 'budget_speicher', 'karte_voll', 'tempo_rampe', 'tempo_karte', 'ki_gestoppt',
  'kein_stretcher', 'hand', 'abbruch', 'ki_stopp', 'unbekannte_adresse', 'falsche_typen', 'protokoll',
  'form',                                                                                   // §16.2 Kern (net.cpp /k/hoerschein)
  'datei_fehlt', 'format', 'audio_fehlt', 'zu_gross', 'spur_bereich', 'reserviert',       // D1 K1 (§4.11)
  'kein_eingang', 'aufnahme_laeuft', 'zu_viele_scharf', 'eingang_fehlt', 'kein_platz',   // 1.8 (§4.12)
  'warp_maschine_fehlt',                                                                    // 1.13 Slice 2 (§4.11, §16.2)
  'nur_andreas', 'auto_ziel_unbekannt',
  'laeuft', 'host_fehlt', 'kein_rueckweg', 'belegt', 'schreiber_ueberlauf', 'zelle_leer',
  'live_ohne_container', 'dj_doppelt', 'send_ausser_modul',
  'zellen_ungueltig',
  'latenz', 'zu_lang']);   // container core V3 and session view K2 (typed only, the mock does not send them); latenz: insert latency over 128 samples (§16.2)

// §1.5 channels (container core): the four containers are the channel strips, then the four buses. Player N (deck/1..4, stem/* and the
// player state) sounds through container N. DECKS, ERZ and PADS are gone; istDeck and deckNr mean "path of a player".
// Player n sounds through the place bound to it (pult.json binding); place numbers and player numbers are kept apart below.
export const BUSSE = [...pultBusPfad];
export const SPIELKANAELE = [...pultContainerPfad];     // channels that can become "hörbar", order A..D
export const KANALZUG_KANAELE = [...SPIELKANAELE, ...BUSSE];
export const containerVonPlayer = (n) => pultContainerPfad[pultContainerPlayer.indexOf(n)];   // strip of the place bound to player n, undefined when none
export const placeOfStrip = (k) => pultContainerPfad.indexOf(k) + 1;   // place number of a strip path, 0 when k is no place strip
export const playerVonContainer = (k) => playerOfPlace(placeOfStrip(k)) ?? 0;   // player bound to the place of strip k, 0 when none

// The rows come from the one shared module (controls_lines.ts, expanded here in the order of this table); 'linear' is 'lin' in the stand-in. The insert
// rows are generated from docs/interfaces/insert_module.json (insert_controls.mjs); the namenslisten checker compares the table with the core table.
export const REGLER = new Map();
for (const { pfad, kanal, einheit, min, max, vorgabe, nurHand } of reglerZeilen('attrappe', INSERT_REGLER_ZEILEN)) {
  REGLER.set(pfad, { einheit: einheit === 'linear' ? 'lin' : einheit, min, max, vorgabe, nurHand, kanal });
}
// §1.5 (container core): 64 graph knobs <container>/bk/<1..64> on the four containers (effect graph on the strip)
export const BK_REGLER_N = pultBkN;   // knobs per strip: <k>/bk/1..64
export const BK_KANAELE = [...pultContainerPfad];
export { BK_SEND_KANAELE, PLUG_HOSTS, PLUG_KNOEPFE, PLUGI_HOSTS } from '../controls_lines.ts';   // S14 send graph channels; plug rows plug/<h>/k<m>

export const kanalVon = (pfad) => REGLER.get(pfad)?.kanal ?? null;
const PLAYER_PATH = new RegExp(`^(?:${entityAlternation('player')})$`);
export const istDeck = (k) => typeof k === 'string' && PLAYER_PATH.test(k);
export const deckNr = (k) => Number(k.split('/')[1]);

// §7.4 LED-Namen
export const LEDS = new Set(['vorschlag', 'plan_laeuft', 'rueckfall', 'notbahn', 'ki_gestoppt',
  'autonomie_0', 'autonomie_1', 'autonomie_2', 'autonomie_3',
  ...pultPlayerNumbers.flatMap((n) => ['halter_andreas', 'halter_cypher', 'hoerschein_ok', 'hoerschein_rot', 'frist', 'loop', 'roll'].map((x) => `deck${n}_${x}`))]);

export const ID_MUSTER = /^[a-z0-9_-]{1,24}$/;
