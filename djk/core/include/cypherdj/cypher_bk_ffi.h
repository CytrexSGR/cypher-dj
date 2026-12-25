// C-Schnittstelle zu Baukasten-Graphen (Rust baukasten_dsp über djk/instruments/reverb_ffi, dieselbe libhall_ffi.a wie
// Hall, Komp und RB-338), für Erzeuger-Ströme mit Ziel bk:<name> (Baukasten S3a). neu übersetzt und allokiert (Netz-
// Faden) und setzt zurück (Seiten vorgewärmt); alles andere allokiert nicht. block im Callback unter
// cypherdj::dsp::DenormalSchutz aufrufen. Noten: Versatz in Samples ab dem Anfang des nächsten block (dahinter: wandert
// in den Folgeblock), höchstens 256 gemeldete Ereignisse bis zum nächsten block; am selben Sample alle_aus vor aus vor
// an (zwischen aus und an: cypher_bk_regler_bei). Rückgabe 0, -1 voll oder Zeiger null, -2 Ton über 127. vel 0..1. Kein Aufruf nebenläufig mit block. Ein Panic im
// Rust-Teil kommt nicht über die Grenze: block liefert dann Stille, setzt zurück und gibt -1.
// Effekt-Graphen (S3c, Knoten `eingang`) rechnen mit `cypher_bk_effekt` im Kanalzug; `cypher_bk_takt` setzt Beat und Tempo je Block.
#pragma once
#include <cstddef>
#include <cstdint>

extern "C" {
struct CypherBk;
// json nullterminiert (baukasten/2); fs > 0. Fehler: nullptr, Text nach fehler (höchstens fehler_laenge Bytes mit Null)
CypherBk* cypher_bk_neu(const char* json, double fs, char* fehler, size_t fehler_laenge);
// Wie cypher_bk_neu, mit Sample-Wurzel für sampler-Knoten (S10): wurzel = nullterminierter Ordnerpfad, die Dateien
// <wurzel>/<datei> werden hier gelesen (Netz-Faden, nie im Callback). wurzel null: wie cypher_bk_neu, ein Graph mit
// sampler-Knoten ist dann ein Fehler ("no sample root").
CypherBk* cypher_bk_neu_wurzel(const char* json, double fs, const char* wurzel, char* fehler, size_t fehler_laenge);
void cypher_bk_frei(CypherBk* h);
int32_t cypher_bk_note_an(CypherBk* h, uint32_t versatz, uint8_t ton, float vel);
int32_t cypher_bk_note_aus(CypherBk* h, uint32_t versatz, uint8_t ton);
int32_t cypher_bk_alle_aus(CypherBk* h, uint32_t versatz);
int32_t cypher_bk_block(CypherBk* h, float* aus_l, float* aus_r, size_t n);   // überschreibt; h null: Stille
// Effekt (S3c): ein_* Host-Audio, aus_* überschrieben, Ein- und Ausgang getrennt; h null: Stille
int32_t cypher_bk_effekt(CypherBk* h, const float* ein_l, const float* ein_r, float* aus_l, float* aus_r, size_t n);
int32_t cypher_bk_regler(CypherBk* h, uint32_t nr, float wert);   // nr 1..64, 0..1 (geklemmt, NaN ignoriert), 20 ms geglättet, a latched knob (see cypher_bk_rastende) sets target and applied value at once; -1 h null oder nr falsch; nicht nebenläufig mit block
void cypher_bk_takt(CypherBk* h, double beat0, double bps);   // beat0 = erstes Sample des nächsten Blocks
int32_t cypher_bk_regler_sofort(CypherBk* h, uint32_t nr, float wert);   // S20: like regler, the smoothed state jumps to the target at once; -1 h null or nr wrong; no allocation
float cypher_bk_regler_vorgabe(CypherBk* h, uint32_t nr);   // the graph's start position (`vorgabe`) of knob nr 1..64, 0.5 where the graph defines none; -1.0 for h null or nr outside; a fresh instance starts every knob there; no allocation
uint64_t cypher_bk_rastende(const CypherBk* h);   // sampler A2: latched knobs of the graph (`rastet` 1 on its `regler` nodes), bit nr-1; 0 for a graph without and for h null; no allocation
// sampler A2: set the latched knob nr 1..64 to wert (0..1, clamped, NaN ignored) at sample `versatz` of the next block, no glide. Same queue and offset rule
// as the notes (max 256 events together); at one sample after alle_aus and aus, before an. 0; -1 h null, nr outside, queue full (counted in verloren); -2 knob not latched. No allocation; not concurrent with block.
int32_t cypher_bk_regler_bei(CypherBk* h, uint32_t versatz, uint32_t nr, float wert);
// Pin matrix (`matrix` block): pin [satz 0|1][zeile 0..15][spalte 0..15] to wert (-1..1, clamped). stift: the program follows in about 5 ms; stift_sofort: the smoothed state jumps too.
// Direct setters, not queue events: effective at the next block. 0; -1 h null, index out of range or NaN; -2 graph without a matrix. No allocation; not concurrent with block.
int32_t cypher_bk_stift(CypherBk* h, uint32_t satz, uint32_t zeile, uint32_t spalte, float wert);
int32_t cypher_bk_stift_sofort(CypherBk* h, uint32_t satz, uint32_t zeile, uint32_t spalte, float wert);
int32_t cypher_bk_stifte_grund(CypherBk* h, uint32_t vorgabe, uint32_t sofort);   // all pins to the graph's own (vorgabe != 0) or to 0; sofort != 0 jumps the smoothed state; 0; -1 h null; -2 no matrix; no allocation; not concurrent with block
uint32_t cypher_bk_hat_matrix(const CypherBk* h);   // 1 when the graph has a matrix block, 0 without and for h null; no allocation
void cypher_bk_zuruecksetzen(CypherBk* h);   // S20: like after neu, knobs stay, queue emptied; h null: no effect; no allocation; not concurrent with block
// Tracker effects. bend: pitch bend of the instance to st semitones (clamped -48..48, NaN ignored) from sample `versatz` of the next block; the factor 2^(st/12) multiplies the hz the graph's `note` block writes. pegel: output level factor 0..1 (clamped, NaN ignored) on both channels after the graph. gleit = glide length in samples: 0 jumps, otherwise a linear move (bend in semitones, pegel in the factor) from the value at that sample that ends exactly gleit samples later. Same queue and offset rule as the notes; at the same sample after alle_aus and aus, before an. No knob smoothing. alle_aus (at its sample) and cypher_bk_zuruecksetzen return bend to 0 and pegel to 1 and stop glides. Return 0; -1 h null or queue full (counted in verloren). No allocation; not concurrent with block.
int32_t cypher_bk_bend_bei(CypherBk* h, uint32_t versatz, float st, uint32_t gleit);
int32_t cypher_bk_pegel_bei(CypherBk* h, uint32_t versatz, float faktor, uint32_t gleit);
// Keys: mod wheel 0..1 (CC1/127; clamped, NaN ignored) from sample `versatz` of the next block, gleit = linear glide in samples (0 jumps). The graph reads it at the `mod` output of its `note` block (0 on every voice lane while the wheel is at rest, also in graphs that do not use it). Same queue, offset and order rule as bend_bei; alle_aus (at its sample) and cypher_bk_zuruecksetzen return it to 0. Return 0; -1 h null or queue full (counted in verloren). No allocation; not concurrent with block.
int32_t cypher_bk_mod_bei(CypherBk* h, uint32_t versatz, float wert, uint32_t gleit);
uint32_t cypher_bk_hat_eingang(const CypherBk* h);            // 1 Effekt-Graph, 0 Instrument oder null
uint32_t cypher_bk_latenz(const CypherBk* h);
uint32_t cypher_bk_closes_with_input(const CypherBk* h);       // 1: switched off or taken out, the output closes with the input (a Build Up run ends); 0: tails ring out; null: 0
uint64_t cypher_bk_ruhe(const CypherBk* h);                    // 0 muss in jedem Block laufen, sonst Laenge des laengsten einzelnen Puffers in Samples (>= 1); null: 0
float cypher_bk_innere_spitze(CypherBk* h);                   // inner peak since the last call (largest |value| in the graph's audio memory and on its audio nodes; in an instrument graph also its hidden voice state: fm operator envelopes, running phoenix voices, trommeln voices; NaN/inf when non-finite); starts over; call once after each block run (insert stage sleep, instrument track sleep); null: 0; no allocation
void cypher_bk_rest_block(CypherBk* h, size_t samples);        // in place of a skipped block of an instrument at rest: a heard chaos source walks on alone (it has no closed form)
void cypher_bk_schlaf_vorbei(CypherBk* h, uint64_t samples);   // the graph slept `samples` samples: call before the block that wakes it; moves everything that counts time on (oscillator and LFO phases, drift, noise; an instrument's glides too), an effect's smoothers take their targets; O(1); null: no effect; no allocation
// Sleep inside block/effekt, two rules, one per graph (baukasten/sleep.rs): a skipped block comes out as zeros. Exact sleep
// (baukasten_dsp::ruhe::exact: filters, shapers, arithmetic, drum kit): input, output and inner peak exactly zero for 2 s, knobs on their
// targets, no event waiting, no glide, no formant ring behind a mix of 0; nothing that follows differs by a bit, whatever the block lengths.
// Voice rest (baukasten_dsp::ruhe::stimmruhe: instrument graphs): no held or releasing voice, output and inner peak below -140 dBFS for the
// hold (at least 2 s), no glide on its way; the next computed block runs the program forward first. Not bit for bit (docs: graph-sleep.md).
// slept: 1 when the last block was skipped (0 for h null). allow_sleep 0: compute every block (tests). No allocation.
uint32_t cypher_bk_slept(const CypherBk* h);
void cypher_bk_allow_sleep(CypherBk* h, uint32_t allow);
uint32_t cypher_bk_rettungen(const CypherBk* h);
uint32_t cypher_bk_verloren(const CypherBk* h);
uint32_t cypher_bk_panik(const CypherBk* h);
}
