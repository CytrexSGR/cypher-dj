// The two message types of the real-time core, the command (Befehl) and the event (Ereignis), with the two lock-free rings that carry them (out of core.h,
// pure move: the lines are unchanged). Part of core.h: include core.h, not this file.
#pragma once

#include <cstdint>

#include "cypherdj/arr_inserts.h"
#include "cypherdj/generator.h"
#include "cypherdj/mixer.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/spsc_ring.h"

namespace cdj {

struct Befehl {
  enum Art : int32_t {
    SET_NEU = 1, KLICK = 2, TEMPO_RAMPE = 3, STORNO = 4,
    TEIL = 5, ABBRUCH = 6, KI_STOPP = 7, KI_FREI = 8, KI_SPUR = 9, KI_STUFE = 10, HAND = 11,  // Scheibe 25
    DECK_LADEN = 12, DECK_ENTLADEN = 13, DECK_START = 14, DECK_STOPP = 15,                   // Scheibe 31
    MAPPING = 16,                                                                             // Scheibe 35: /k/mapping; S19: nr = slot (0 hand_in, 1..8 learn table of midi_ein_<nr>)
    ERZ_STROM = 17, ERZ_FENSTER = 18,  // Plan 2026-09-27 (§4.8, ADR 024): nr = strom, zeiger = Kit*/ErzFenster* (container core K1: a stream has no channel); form = -1: Baukasten-Graph, zeiger = CypherBk*
    // 19, 20, 21: free (container core K1: the loop box commands LOOP_LADEN/START/STOPP are gone with the loop boxes)
    MITSCHNITT = 22,  // MVP 2 Scheibe 2 (§4.9 /k/loop/rec): nr = beats, pfad = name, zeiger = Mitschnitt*
    DECK_LOOP = 23, DECK_SPRUNG = 24, DECK_HOTCUE = 25, DECK_HOTCUE_SETZEN = 26,  // Plan E9 (§4.4): nr = Hotcue
    FX = 27,           // AUFTRAG 2026-09-28 (§4.10): deck = einheit (1,2), nr = art, dauer_beats = beats, wert = wet,
                       // wert_beats = param1 (DSP-wirksam), raster_beats = param2, quell_beat = param3 (beide
                       // reserviert; FX nutzt sonst weder Sprung-/Loop-Raster noch Start-Quellbeat), an = Einheit ON
    FX_ZUWEISUNG = 28,  // deck = einheit (1, 2, 3; 3 = FX3, insert on fx/3), pfad = kanal, an = zugewiesen (0/1)
    DECK_RASTER = 29,   // Plan Grid (§4.4 /k/deck/raster): deck, material_id, bpm = basis_bpm, fassung, versatz_f
    // 30: free (LOOP_RASTER went with the loop boxes)
    HOERSCHEIN = 31, HOERSCHEIN_WEG = 32,  // Ohr T12 (§4.5 /k/hoerschein, /k/hoerschein/weg)
    FX_ROUTING = 33,  // Ohr T17 (§4.10 /k/fx/routing): an = routing (0 Post Fader, 1 Insert); nur Andreas' Hand
    // 34, 35: frei
    DECK_TAUSCH = 36,  // Welle 3 (ADR 028, §4.4 /k/deck/basis_tausch): deck, bpm = basis_bpm, fassung, ab_beat
    // D1 K1 (§4.11): ARR_LADEN zeiger = ArrSnapshot*, arr_nr (an = 1: pending until ab_beat, studio jam); ARR_START ab_beat = start_beat, politik = quant;
    // ARR_STOPP politik = quant; ARR_LOOP an, arr_von, arr_bis; ARR_METRONOM an, wert = pegel_db, nr = ziel
    ARR_LADEN = 37, ARR_START = 38, ARR_STOPP = 39, ARR_LOOP = 40, ARR_METRONOM = 41,
    ARR_FREEZE = 42,  // Paket K3 (§4.11 /k/arr/freeze): zeiger = ArrFreeze* (Auftrag samt Puffer, im Lade-Faden angelegt, 6.29)
    DECK_SCRUB = 43,  // Hörbares Ziehen (§4.4 /k/deck/scrub): deck, nr = phase (0 los, 1 Griff, 2 Zug), wert_beats = delta_beats
    DECK_LOOP_LAENGE = 44,  // §4.4 /k/deck/loop_laenge: Loop mit festem Start: quell_beat = start_beat, wert_beats = laenge_beats
    REC_SPUR = 45, REC_START = 46, REC_STOPP = 47,  // 1.8 (§4.12): REC_SPUR nr = spur, an = scharf, deck = eingang, form = modus (0 stereo, 1 links, 2 rechts, 3 summe), politik = monitor (0 aus, 1 auto, 2 ein), zeiger = RecSpur*; REC_START nr = kennung, fassung = nachlauf_samples, versatz_f = frist_samples (0: Vorgabe), politik = vorzaehler_takte (0..4)
    KANAL_GRAPH = 48,  // Baukasten S3c (§4.10 /k/kanal/graph): pfad = kanal (deck/1..4), zeiger = CypherBk* oder null (entfernen)
    LERNEN = 49,       // S19 (§4.7 /k/lernen): an 1 arm (knob) / 2 arm (pad or button) / 0 disarm the MIDI learn capture, id is reported back in GELERNT
    ARR_AUTO = 50,     // 1.12 S3 (§4.11 /k/arr/auto): nr = spur (1..128, 0 = all), politik = field (0 fader, 1 pan, 2 mute, 3 solo), an (1 lane plays, 0 the hand overrides)
    HAND_FREI = 52,    // §4.3 /k/hand/frei: liste = pfade (Komma-Liste, Präfix auf /, *); only andreas; releases the human holder
    ARR_ARM = 51,      // 1.12 S3 (§4.11 /k/arr/arm): nr = spur (1..128, 0 = all, only with an 0), an (1 arm, 0 disarm), politik = modus (0 touch, 1 latch, 2 write)
    ARR_ABGRIFF = 53,  // 1.10 slice 7 (§4.11 /k/arr/abgriff): zeiger = ArrAbgriff* (job with buffer, allocated in the load thread), nr = the strip number
    ARR_INS_HOST = 54, // plan 1.11 T5 (§4.11 /k/arr/ins_host): nr = host h (1..4), an = the server's health flag (0/1); applied at once, answered by event INS_HOST
    ARR_INS_MESS = 55, // plan 1.11 T5 (§4.11 /k/arr/ins_mess): nr = host h (1..4); starts the round-trip measurement, answered by event INS_MESS
    LED = 57,          // slice 35 B3 (§4.7 /k/led): pfad = led name, an = state 0 to 3; stored for hand_led (not derived by the kern)
    ARR_EXPORT_LAUF = 56,  // plan 1.11 T12 (§4.11 /k/arr/export_lauf): zeiger = ArrExportLauf* (job with its ring, owned by a writer thread of the net layer); von/bis in the job; no event comes back, the job reports through its own phase
    TASTEN_ZIEL = 59,      // Task N2 (§4.7 /k/live/tasten): nr = the stream (0 none, 2, 3, 5, 6, 7, 9, 10) that plays the keys of all midi_ein places; plain integers, applied at once in the cycle (Erzeuger::tasten_ziel)
    ARR_STIFT = 60,        // kraken patch field (§4.11 /k/arr/stift): nr = spur (1..128), form = satz (0 A, 1 B), politik = zeile (0..15), fassung = spalte (0..15), wert = pin value (-1..1); sets one pin of the matrix of a bk track through Arrangement::live_stift (callback thread, stamped with the snapshot generation), no pointer, no allocation
    ARR_ZELLE_START = 61,  // loop deck K6 (§4.11 /k/arr/zelle_start): pfad = track id text (hashed with arr_id in the kern), nr = zelle (1..8 on a loop deck track, 1..16 on a machine track), ab_beat = core beat of the effect, wert_beats = versatz_beats (position inside the cell at ab_beat), id, quelle; Arrangement::launch_start (callback thread), plain values, no pointer, no allocation
    ARR_ZELLE_STOPP = 62,  // loop deck K6 (§4.11 /k/arr/zelle_stopp): pfad = track id text, ab_beat = core beat at which the track falls silent, id, quelle; Arrangement::launch_stopp
    CONTAINER_QUELLE = 63, // container core K1 (the former place-channel command, value kept): the input selection of a container (/k/container/quelle); K8 fills it, nothing handles it before
    CONTAINER_INPUT = 80,  // audio inputs (§4.10 /k/container/input): nr = container, an = input pair (0 none), versatz_f = recording offset in samples, fassung = delay (0); applied at once in the cycle, no pointer
    // external instruments (§4.14, spec 2026-12-23 I5): nr = device port (pult.json streams.device_ports), applied at once in the cycle, no pointer
    EXT_CLOCK = 81,        // /k/ext/clock: an = MIDI clock on the cable
    EXT_RUN = 82,          // /k/ext/run: an = 1 Start on the next bar one, 0 Stop
    EXT_LEAD = 83,         // /k/ext/lead: versatz_f = samples that clock and Start leave early
    EXT_PROBE = 84,        // /k/ext/probe (ALIGN): deck = input pair, form = 0 Start / 1 note, fassung = MIDI channel, politik = note; answered by Ereignis::EXT_PROBE
    TAKTART = 64,          // time signature phase 2 (§4.2 /k/taktart): nr = beats per bar (2..12), id, quelle; applied at once in the cycle (takt_beats_), answered 1 and 3, no pointer, no allocation
    ARR_GERAET_WERT = 65,  // groove machines K4 (§4.11 /k/arr/geraet_wert): pfad = machine track id text, nr = device parameter (rb338 index 0..6, bk knob 0..63), wert = 0..1; Arrangement::geraet_wert_live (callback thread), applied at the start of the next block as the base value of the sink; no pointer, no allocation
    HAND_STELLUNG = 66,    // lc3 value feedback (§4.3 /k/hand/stellung): pfad = regulator path, wert = physical position 0..1 of its control now; queued as a Griff of art stellung (position only), no pointer, no allocation, no quittung on success; an = 1: /k/hand/shown, no device was given the position
    TEMPO_KARTE = 67,      // tempo map task 3 (§4.11 /k/arr/tempo_karte): an = 1 the playback's tempo map plays again (armed from the current project beat), an = 0 it is off; receipts 1 and 2 at once, no pointer
    ARR_GERAET_WERT_START = 78,  // §4.11 /k/arr/geraet_wert_start: ARR_GERAET_WERT for the start of the track that waits at ab_beat; Arrangement::geraet_wert_start (callback thread)
    ARR_ZELLE_VERWERFEN = 79,  // §4.11 /k/arr/zelle_verwerfen: pfad = machine track id text, ab_beat = the beat of the waiting launch to take back; Arrangement::launch_verwerfen (callback thread)
    ARR_NOTE = 58,         // sampler plan A1 task 7 (§4.11 /k/arr/note): nr = spur (1..128), politik = ton (0..127), fassung = vel (0..127, 0 = off); plays one note on a project track through Arrangement::live_note (callback thread, stamp = cycle start), no pointer, no allocation
    // rollslip task 0 (scaffold, no behaviour yet): roll and slip on a deck, pad shots, suggestion channel, crate list, plugin latency
    DECK_ROLL = 68,        // /k/deck/roll: deck, nr = art, wert_beats = laenge_beats (0 = release), politik, raster_beats, plan fields like DECK_LOOP
    DECK_SLIP = 69,        // /k/deck/slip: deck, an
    SCHUSS = 70,           // /k/schuss: material_id, fassung, nr = shot number, deck = pad, wert = pegel_db, zeiger = shot buffer
    VORSCHLAG_KANAL = 71,  // /k/vorschlag_kanal: pfad = channel, nr = pfl row index (-1 none)
    KISTE = 72,            // /k/kiste: zeiger = KisteListe* (parsed and checked in the net thread)
    LATENZ = 73,           // /k/latenz: pfad = target, nr = stream (-n for fx/<n>), versatz_f = samples
    LIVE_KLICK = 74,       // live capture K1 (§4.7 /k/live/klick): an = 0/1, ab_beat = the core beat, nr = takte (0 = continuous click, above 0 = the count-in); the net thread checked the ranges
    ERZ_PAD = 76,          // Rack W2-C (§4.8 /erz/pad): nr = strom (1..16), politik = note (0..255), wert = velocity (0..1); Erzeuger::pad (callback thread), plain values, no pointer, no allocation, no receipt (the message is not a bundle member)
    MITSCHNITT_ENDE = 77,  // R-P3 (§4.9 /k/loop/rec_ende): pfad = name of the open recording; ends it on the next bar line (MitschnittAufnahme::ende), answered by a receipt
    SCOPE_TAP = 85,        // live tap (§4.13 /k/scope/tap): nr = slot, deck = kind, fassung = nr, politik = point, form = art (stage kind); applied at once, receipts 1 and 3
    ARR_ROLL = 86,         // note repeat (§4.11 /k/arr/roll): nr = spur, politik = ton, fassung = vel, wert_beats = spacing in beats, ab_beat = grid beat of the first hit, wert = swing 0.5..0.8; vel 0 or spacing 0 ends the roll (roll_table.h); receipts 1 and 3
    LIVE_PADS = 75,        // live capture K2 (§4.7 /k/live/pads): deck = port (1..8), fassung = kanal (1..16), nr = number of triples (0..16, 0 clears the map), liste = the triples as raw bytes ton, spur, ton_ziel; checked in the net thread, again in the kern
  };
  int32_t art;
  int32_t an;          // KLICK: 0 oder 1; KI_STUFE: Stufe 0 bis 3
  int64_t id;
  double bpm;          // SET_NEU: start_bpm; HOERSCHEIN: bpm_messung
  char quelle[48];
  double ab_beat;      // TEMPO_RAMPE, TEIL; HOERSCHEIN: gueltig_bis_beat
  double ziel_bpm;     // TEMPO_RAMPE
  double dauer_beats;  // TEMPO_RAMPE, TEIL
  int64_t ziel_id;     // STORNO
  // Scheibe 25
  int64_t sample;      // HAND: Sample, an dem der Griff wirkt
  float wert;          // TEIL: nach; HAND: midi_roh 0..1
  int32_t nr;          // TEIL: teil
  int32_t form;        // TEIL
  int32_t politik;     // TEIL
  char plan[48];       // TEIL, ABBRUCH
  char pfad[48];       // TEIL, HAND: Regler-Pfad; KLICK: Kanal ("" oder "master" = Master); HOERSCHEIN: kanal
  char gruppe[48];     // TEIL
  char hoerschein[48]; // TEIL, DECK_*: hs_id; HOERSCHEIN, HOERSCHEIN_WEG: hs_id des Scheins selbst
  char liste[128];     // ABBRUCH: teile ("*" oder "0,2,5"); KI_SPUR: kanaele
  // Scheibe 31 (§4.4): DECK_LADEN nimmt basis_bpm aus bpm; START und STOPP ab_beat, politik, plan, gruppe, hoerschein
  int32_t deck;          // DECK_*: 1 bis 4
  int32_t fassung;       // DECK_LADEN; HOERSCHEIN: aus inhalt
  int32_t mit_stems;     // DECK_LADEN
  double quell_beat;     // DECK_START
  int32_t takt;          // DECK_START: 1 = bar start (/k/deck/start politik 3): the core aligns the bar phase to the playing deck
  char material_id[24];  // DECK_LADEN; HOERSCHEIN: aus inhalt
  // Plan E9 (§4.4, §16.1): DECK_LOOP laenge_beats bzw. DECK_SPRUNG delta_beats; raster_beats bei Politik 2.
  // DECK_HOTCUE_SETZEN trägt den Wert in quell_beat (NaN löscht), DECK_HOTCUE die Nummer in nr.
  double wert_beats;
  double raster_beats;
  int64_t versatz_f;     // Plan Grid: DECK_RASTER (Frames, absolut)
  // Scheibe 35: MAPPING trägt das im Netz-Faden geladene, geprüfte hand::Mapping (Besitz geht an den Kern, der es nach
  // dem Tausch als MAPPING_ALT zurückgibt)
  const void* zeiger;
  // Ohr T12 (§4.5, §16.2): HOERSCHEIN trägt die restlichen Felder, die das Stellwerk (Task 13/14) für I3a braucht.
  int32_t bpm_milli;       // HOERSCHEIN: aus inhalt (<material_id>/<bpm_milli>_r<fassung>)
  double quell_von;        // HOERSCHEIN
  double quell_bis;        // HOERSCHEIN
  char urteil[8];          // HOERSCHEIN: nur "ok" wird gesendet (§4.5)
  float sync_ms;           // HOERSCHEIN
  float pegel_diff_db;     // HOERSCHEIN
  float lufs_kurz;         // HOERSCHEIN
  int64_t arr_nr;         // D1 K1: ARR_LADEN
  double arr_von, arr_bis; // D1 K1: ARR_LOOP
};

struct Ereignis {
  enum Art : int32_t {
    UHR = 1, TAKT = 2, QUITTUNG = 3, ZYKLUS = 4, LUECKE = 5, QUANTUM = 6, NEUSTART = 7,
    REGLER = 8, HAND = 9, HALTER = 10, KI = 11, INVARIANTE = 12,  // Scheibe 25, §5.7 bis §5.9
    DECK = 13, GELADEN = 14, FRIST = 15,                           // Scheibe 31, §5.5, §5.9
    TASTE = 16,                                                    // Scheibe 35, §5.8 /e/taste: pfad = Name, status = Wert
    MAPPING_ALT = 17,                                              // Scheibe 35: getauschtes Mapping zur Freigabe im Netz-Faden (zeiger)
    PEGEL = 18,                                                    // Scheibe 35, §5.6 /pegel: pfad = Kanal, pegel[7] wie die Felder
    ERZ_ALT = 19,       // Plan 2026-09-27: abgelöstes Kit zur Freigabe im Netz-Faden (zeiger)
    ERZ_QUITTUNG = 20,  // §4.8 /erz/quittung: deck = strom, fassung = sendung, erz_zahl, zeiger = verbrauchtes ErzFenster
    // 21, 22: free (container core K1: /e/loop and the loop release event went with the loop boxes)
    MITSCHNITT = 23,    // MVP 2 Scheibe 2, §5.11 /e/mitschnitt: status, beat = ab_beat, sample = ab_sample,
                        // fassung = beats, pfad = name, zeiger = Mitschnitt* (das Netz schreibt und gibt frei)
    HOTCUE = 24,        // Plan E9, §5.9 /e/hotcue: deck, material_id, status = nr, quell_beat, sample
    FX = 25,            // AUFTRAG 2026-09-28, §5.12 /e/fx: deck = einheit (1,2), fx_art, fx_beats, fx_wet,
                        // fx_param = param1, beats_bis_ende = param2, faktor = param3 (reserviert), status = an
    FX_ZUWEISUNG = 26,  // §5.12 /e/fx/zuweisung: deck = einheit (1, 2, 3), pfad = kanal, status = zugewiesen (0/1)
    RASTER = 27,        // Plan Grid, §5.9 /e/raster: deck, material_id, quell_beat, wert = Änderung in ms, sample
    FX_ROUTING = 28,    // Ohr T17, §5.12 /e/fx/routing: status = routing (0 Post Fader, 1 Insert)
    // 29: free (/zustand/box went with the loop boxes)
    KOMP = 30,          // Effekt-Sektion 2026-10-11, §5.5c /zustand/komp: pfad = Kanal, wert = Absenkung in dB (10 Hz, nur aktive)
    ARR_ALT = 31,       // D1 K1: abgelöster oder abgelehnter ArrSnapshot zur Freigabe im Lade-Faden (zeiger)
    ARR_ZUSTAND = 32,   // D1 K1, §5.13 /zustand/arr: arr_*
    ARR_FREEZE = 33,    // Paket K3: beendeter oder abgelehnter Freeze-Auftrag (zeiger = ArrFreeze*), status 0 fertig,
                        // 1 abgebrochen, ARR_FREEZE_ABGELEHNT nur freigeben; der Lade-Faden schreibt die Datei (6.29),
                        // das Netz meldet /e/freeze
    EIN_ZUSTAND = 34,   // I08, §5.14 /zustand/ein: status = verbunden (Bit k-1: ein_k, Bit 8: midi_ein_1, Bit 9..15: midi_ein_2..8), ein_* (Zähler, Samples)
    REC_ZUSTAND = 35, REC_ALT = 36,  // 1.8 §5.14 /zustand/rec: status, id = kennung, rec_scharf, rec_luecken, arr_beat, fassung = ausgang_vorhalt, nframes = quantum; REC_ALT: zeiger = abgelöster RecSpur* zur Freigabe im Netz-Faden (fassung = 1: ein RecMidi*, 1.8 T7a)
    WARP_ZUSTAND = 37,               // 1.13 Slice 2, §5.13b /zustand/warp: warp_stimmen, warp_unterlauf, warp_kein_platz, warp_spaet, warp_faeden
    ERZ_BK_ALT = 38,                 // Baukasten S3a: abgelöster Baukasten-Graph zur Freigabe im Netz-Faden (zeiger = CypherBk*)
    GELERNT = 39,                    // S19 (§5.8 /e/gelernt): id, deck = quelle (0 hand_in, 1..8 midi_ein_1..8), fassung = kanal, teil = nr, neu = wert, status = belegt
    AUTO_ZUSTAND = 40,               // 1.12 S3 (§5.13 /e/auto): deck = spur (1..128), fassung = field (0 fader .. 3 solo), status = 1 overridden / 0 the lane plays
    AUTO_PUNKT = 41,                 // 1.12 S3 (§5.13 /e/auto_punkt): pfad = spur/<n>/<field>, beat = project beat at the grip sample, wert = hand value, sample = end of the block that sent it
    MIX_ZUSTAND = 42,                // 1.15 A6 (§5.5d /zustand/mix): pfad = channel, pegel[0..4] = gate, multiband low/mid/high, limiter reduction in dB (>= 0), 10 Hz, only where a tool runs
    HALL_ZUSTAND = 44,               // mehrkern Task 5 (§5.13 /zustand/hall_pool): hall_an, hall_faeden, hall_spaet, hall_zurueck; on change and at 2 Hz; without a HallPool an 0, faeden 0
    SPUR_ZUSTAND = 45,               // mehrkern slice 3.2 task 7 (§5.13 /zustand/spur_pool): spur_an, spur_modus, spur_blocks_parallel, spur_einheiten_worker, spur_einheiten_caller, spur_seriell, spur_haengt, spur_spaet, spur_zurueck, spur_abgekoppelt, spur_ausgesetzt, spur_tausch_verschoben, spur_bk_schlafend, spur_bk_geschlafen_bloecke (task 3.2, beat only); on change of an/modus/haengt/spaet/abgekoppelt and at 2 Hz (the running counters and zurueck only with the beat); without a pool the pool-side values are 0, but seriell still counts the serial phases of the tracks
    ARR_ABGRIFF = 46,                // 1.10 slice 7: finished or refused tap job (zeiger = ArrAbgriff*), status 0 done, 1 aborted, ARR_ABGRIFF_ABGELEHNT free only; the load thread writes the file, the net sends /e/abgriff
    INS_HOST = 47,                   // plan 1.11 T5 (/e/ins_host): deck = h, status = the stage's health after the command (edge check AND server flag, 0/1)
    INS_MESS = 48,                   // plan 1.11 T5 (/e/ins_mess): deck = h, status = round trip in samples or -1, grund = "" or laeuft, host_fehlt, kein_rueckweg
    INS_HOST_ZUSTAND = 49,           // plan 1.11 T5 (/zustand/ins_host): host_gesund[h-1], host_rundweg[h-1]; on change and at 2 Hz while the host ports exist
    STUFE_PEGEL = 50,                // device faces T9 (/e/stufe_pegel): pfad = ins/komp/<n>, ins/lim/<n> or komp/<channel>, pegel[0] = input peak, pegel[1] = output peak in dBFS since the last report (-200 for none), 20 Hz with the levels, only stages that ran in the last block; netz_loop sends it as /e/stufe_pegel ,sff (§5.5g)
    ZELLE_ZUSTAND = 51,              // loop deck K6 (§5.13 /zustand/zelle): pfad = track id, zelle_*: one deck track, on change and at 2 Hz; verloren = launcher receipts dropped so far (the net thread logs a rise)
    MIDI_ZUSTAND = 54,               // strand 7 task 3.3 (§5.13 /zustand/arr/midi ,iiiii): deck = spur (1..128), midi_zahl = gehalten, ein, aus, verloren since the playback was loaded; 2 Hz per track with an active MIDI stage, once with zeros after it goes away (53 is strand 6 MOD_ZUSTAND)
    CONTAINER_QUELLE = 52,           // container core K1 (the former place-channel event, value kept): /e/container/quelle ,ii, K8 fills it, nothing reports it before
    MOD_ZUSTAND = 53,                // strand 6 task 1.5 (§5.13 /zustand/mod ,if): deck = modulator nr (1..16), wert = output -1..1 before depth at the last sample of the previous block; 25 Hz per modulator of the snapshot, playing or stopped
    NOTE = 55,                       // plan 2 task 5 (§5.8 /e/note): deck = quelle (1..8 midi_ein_1..8), teil = ton, status = vel (0 = off),
                                     // sample = cycle start + JACK offset, beat = clock beat there
    TEMPO_KARTE_ZUSTAND = 56,        // tempo map task 3 (§5.13 /zustand/arr/tempo_karte ,i): tempo_karte_zustand 0 no map, 1 aktiv, 2 uebersteuert (the hand's ramp), 3 aus; on change and at 2 Hz
    SEITENZIEL = 66,                 // learn page targets task 1 (§5.8 /e/seitenziel): pfad = target text of the learned entry,
                                     // status = wert (taste: 1 press, 0 release),
                                     // deck = quelle (0 hand_in, 1..8 midi_ein_1..8), sample = cycle start + JACK offset, beat = clock beat there
    INS_GR = 43,                    // 1.10 S4a (/e/ins_gr): pfad = ins/komp/<n> or ins/lim/<n> (T8: the pooled limiter stages), wert = gain reduction of the pooled stage in dB (>= 0), 20 Hz with the levels, only stages that ran in the last block; netz_loop sends it as /e/ins_gr ,sf (§5.5f)
    KISTE_LADEN = 67,               // rollslip task 0 (scaffold): the crate's load request (task 19), reported to the net thread
    SCHUSS_FREI = 68,               // rollslip task 0 (scaffold): a shot buffer or a KisteListe goes back to the net thread (zeiger), task 16 and 19
    EXT = 70,                       // §5.15 /e/ext: deck = device port, status = clock on, fassung = run state (0 stopped, 1 waiting, 2 running), teil = lead; on every change
    EXT_PROBE = 71,                 // §5.15 /e/ext/probe: id, deck = device port, status = samples from the event sent to the first sound (-1 none), nframes = block size
    PAD = 69,                       // live capture K2 (§5.8 /e/pad): deck = quelle (1..8), fassung = kanal, teil = ton, status = vel (0 = off), alt = spur, neu = ton_ziel, sample = cycle start + JACK offset, beat = clock beat there
    GRAPH_LATE = 72,                // §5.5h /e/graph_late: deck = stream (1..16), status = silent blocks of its graph since the last report (not computed in time); 20 Hz, only when there were any
    CHAIN_STATE = 73,               // §5.5i /zustand/chain, one per slot: pfad = strip, status = order, deck = slot (1..), pegel[0..4] = on, mix, asleep, leaving, cost in per cent
    CHAIN_OVERLOAD = 74,            // §5.5j /e/chain_overload: pfad = strip, deck = slot (1..), pegel[0] = cost of the slot, pegel[1] = load of the callback, per cent
  };
  int32_t art;
  int32_t status;   // QUITTUNG: §5.1; KI: gestoppt 0/1
  int64_t id;       // QUITTUNG
  int64_t sample;   // UHR: Blockanfang; TAKT: Taktanfang; QUITTUNG: ist_sample; ZYKLUS, LUECKE, QUANTUM: Blockanfang
  int64_t mono_ns;  // UHR; ZYKLUS: Callback-Anfang
  int64_t takt;     // TAKT
  int64_t phrase;   // TAKT
  double beat;      // UHR, TAKT, QUITTUNG (ist_beat), REGLER, HAND, HALTER, INVARIANTE
  double bpm;       // UHR, TAKT
  double k;         // UHR: bpm_pro_s
  int32_t generation;  // UHR; NEUSTART (§5.9 /e/neustart: generation, sample = erstes Sample der Generation)
  int64_t verloren;    // UHR (Glanz 2.6): Ereignisse, die Kern::melde bisher verwarf (Ring voll); das Netz gleicht daran ab
  int32_t keylock_aus;  // UHR (Keylock Task 3): 1 = Regler keylock aus (0, die Null-Vorgabe, heißt an); das Netz meldet den
                        // Stand neuen Abonnenten (Task 3b)
  char quelle[48];  // QUITTUNG
  char grund[32];   // QUITTUNG: "" oder ein Code aus §16.2; KI: grund; INVARIANTE: art
  int32_t dauer_us, aufwach_us, nframes, wartend;  // ZYKLUS
  int64_t frame_luecken, ausgelassen;              // ZYKLUS: seit Generationsstart
  int32_t frames, zyklen;                          // LUECKE (§5.9 /e/luecke)
  int32_t alt, neu;                                // QUANTUM (§5.9 /e/quantum)
  // Scheibe 25
  char pfad[48];    // REGLER, HAND, HALTER
  char text[48];    // REGLER, HALTER: halter; INVARIANTE: plan
  float wert;       // REGLER, HAND
  int32_t teil;     // INVARIANTE
  // Scheibe 31: DECK (§5.5, status = Deck-Status, sample = Blockanfang), GELADEN und FRIST (§5.9)
  int32_t deck;
  int32_t fassung, mit_stems;
  char material_id[24];
  double basis_bpm, quell_beat, beats_bis_ende, faktor;
  float vorlauf_ms;
  int32_t hoerweg;          // DECK (§5.5): 0 direkt bzw. Varispeed, 1 Stretcher (Keylock: der Ring klingt mit)
  int32_t stretcher_fuell;  // DECK (§5.5): Arbeitsvorlauf in Blöcken (Keylock: Ring), −1 ohne Stretcher
  int32_t keylock_unterlauf, keylock_aufgegeben;  // DECK (§5.5, Keylock Task 3): Zähler des Decks seit dem Laden des Kerns
  const void* zeiger;  // MAPPING_ALT: das abgelöste hand::Mapping
  float pegel[7];      // PEGEL: spitze_db, echtspitze_dbtp, lufs_m, lufs_s, band_tief_db, band_mitte_db, band_hoch_db
  int32_t erz_zahl[6];  // ERZ_QUITTUNG: verworfen, verworfen_anderes_muster, eingefuegt, zu_spaet, ungehoert, voll
  int32_t fx_art;       // FX (Beat-FX unit): kind
  double fx_beats;      // FX: period in beats
  float fx_wet;         // FX: share 0..1
  float fx_param;       // FX (Plan 3): param 0..1
  // D1 K1, ARR_ZUSTAND (§5.13): nr, status, loop_an, projekt_beat, ursprung_sample, start_beat, metronom_an
  int64_t arr_nr, arr_ursprung;
  double arr_beat, arr_start_beat;
  int32_t arr_status, arr_loop_an, arr_metronom_an;
  float arr_limiter_db;   // ARR_ZUSTAND: Absenkung des Set-Limiters, <= 0 (1.10 Slice 2)
  // I08, EIN_ZUSTAND: MIDI-Zähler seit Kernstart, Kern-Sample des letzten MIDI-Ereignisses bzw. der letzten Flanke auf ein_1 (−1 ohne)
  int64_t ein_gesehen, ein_verloren, ein_midi_sample, ein_flanke;
  int32_t zelle_zelle, zelle_verwaist, zelle_wartend;   // loop deck K6, ZELLE_ZUSTAND (§5.13): playing cell (0 silent), orphaned 0/1, pending (-1 none, 0 stop, 1..8 start, 1..16 on a machine track)
  double zelle_ab_beat, zelle_versatz, zelle_wartend_ab;   // ZELLE_ZUSTAND: beat and offset of the playing launch, beat of the pending one (0 when none)
  int32_t warp_stimmen, warp_unterlauf, warp_kein_platz, warp_spaet, warp_faeden;   // 1.13 Slice 2, WARP_ZUSTAND (§5.13b)
  int32_t hall_an, hall_faeden, hall_spaet, hall_zurueck;   // mehrkern Task 5, HALL_ZUSTAND (§5.13)
  // mehrkern slice 3.2 task 7, SPUR_ZUSTAND (§5.13): spur_blocks_parallel, spur_einheiten_*, spur_seriell are the low 31 bits of the kern's 64-bit counters (wrap, never negative);
  // spur_haengt, spur_spaet, spur_zurueck saturate at INT32_MAX like the Hall pool's
  int32_t spur_an, spur_modus, spur_blocks_parallel, spur_einheiten_worker, spur_einheiten_caller, spur_seriell, spur_haengt, spur_spaet, spur_zurueck;
  // real-time headroom task 2.2: workers left behind at the hard limit, track blocks dropped (a silenced track per block), swaps that waited for a decoupled worker; saturate at INT32_MAX
  int32_t spur_abgekoppelt, spur_ausgesetzt, spur_tausch_verschoben;
  int32_t spur_bk_schlafend, spur_bk_geschlafen_bloecke;   // task 3.2, SPUR_ZUSTAND: instrument tracks asleep now; track blocks the sleep skipped since kern start (low 31 bits, wraps)
  int32_t host_gesund[ARR_INS_HOST], host_rundweg[ARR_INS_HOST];   // plan 1.11 T5, INS_HOST_ZUSTAND (8 hosts since strand 1 slice 5)
  int32_t host_schluessel_da;   // strand 2 task 3.3 fix B1, INS_HOST_ZUSTAND: 1 the key ports arr_inskey_<h>_L/R are registered, 0 JACK refused them
  int32_t rec_scharf;   // 1.8, REC_ZUSTAND: Zahl der scharfen Spuren (Audio)
  int32_t rec_midi_scharf;   // 1.8 T7a, REC_ZUSTAND: Zahl der MIDI-scharfen Spuren (eingang 30)
  int64_t rec_luecken;  // 1.8, REC_ZUSTAND: Lücken des laufenden Takes
  int32_t midi_zahl[4];   // strand 7 task 3.3, MIDI_ZUSTAND: gehalten, ein, aus, verloren (the three counters wrap)
  int32_t tempo_karte_zustand;   // tempo map task 3, TEMPO_KARTE_ZUSTAND: 0 no map, 1 aktiv, 2 uebersteuert, 3 aus
};

constexpr int32_t ARR_FREEZE_ABGELEHNT = 3;  // Paket K3: Ereignis ARR_FREEZE eines abgelehnten Auftrags (Quittung 6 kam schon)

using Befehlsring = SpscRing<Befehl, 256>;
using Ereignisring = SpscRing<Ereignis, 8192>;


// Live capture K2 (§4.7 /k/live/pads): the one check of a pad map, used by the net thread and again by the kern. liste holds n triples of raw bytes (ton, spur, ton_ziel).
constexpr int PAD_KARTE_MAX = 16;
// Rack W3-C: the spur of a pad map entry is a track 1..128, or PAD_SPUR_STROM + stream (129..144) for the kit of stream 1..16; a stream target takes a pad note 0..255 as ton_ziel.
constexpr int PAD_SPUR_STROM = PULT_ARR_TRACKS;
constexpr int PAD_STROM_MAX = PULT_STREAMS;

inline bool pad_karte_gueltig(int port, int kanal, int n, const char* liste) noexcept {
  if (port < 1 || port > 8 || kanal < 1 || kanal > 16 || n < 0 || n > PAD_KARTE_MAX) return false;
  bool da[128] = {};
  for (int i = 0; i < n; ++i) {
    const unsigned ton = static_cast<unsigned char>(liste[3 * i]), spur = static_cast<unsigned char>(liste[3 * i + 1]), ziel = static_cast<unsigned char>(liste[3 * i + 2]);
    const bool strom = spur > static_cast<unsigned>(PAD_SPUR_STROM);
    if (ton > 127 || spur < 1 || spur > static_cast<unsigned>(PAD_SPUR_STROM + PAD_STROM_MAX) || (!strom && ziel > 127) || da[ton]) return false;   // one ton once: a hit has one target
    da[ton] = true;
  }
  return true;
}

}  // namespace cdj
