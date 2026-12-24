// MVP 2 (Spec docs/specs/2026-09-27-djk-mvp2-loops-design.md, ADR 025): Loop für die Loop-Boxen des Kerns. Ein Loop
// ist genau beats Beats bei 128 BPM (MVP 2 Scheibe 3: vorher takte Takte) (Set-Basis), Stereo float32 verschränkt, 48 kHz. Geladen und geprüft im
// Nicht-Echtzeit-Faden (Netz); der Callback liest nur.
#pragma once

#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <string>
#include <vector>

namespace cdj {

constexpr double LOOP_BPM = 128.0;
constexpr int64_t LOOP_SPB = 22500;                                 // Samples je Beat bei 128 BPM
constexpr int LOOP_MAX_BEATS = 64;   // 16 bars (R-P3); was 32
constexpr int64_t LOOP_MAX_FRAMES = LOOP_MAX_BEATS * LOOP_SPB;  // 1 440 000 (30 s at 128 BPM)
constexpr double LOOP_MIN_BPM = 60.0;  // langsamstes Tempo der Karte (§4.2): so lang kann ein Mitschnitt je Beat werden
constexpr int64_t LOOP_MAX_CELL_FRAMES = 60 * 48000;  // a cell of the loop deck holds at most 60 s (page server LOOP_MAX_FRAMES, ui/project/model_types.ts): a recording at the running tempo must fit it
inline int64_t mitschnitt_max_frames(int beats) { return (int64_t)beats * 48000; }  // beats · 60 s / 60 BPM · 48 kHz

// A REC or loop length is a whole number of beats: every bar length 1..12 and the doubled and tripled bars up to the 32-beat
// buffer, then 40, 48, 56 and 64 (R-P3, up to 16 bars). Time signature phase 2: 3/4, 5/4, 7/4 ... need 3, 5, 7 ...; the old set was {1, 2, 4, 8, 16, 32}.
inline bool loop_beats_ok(int b) {
  return (b >= 1 && b <= 12) || b == 14 || b == 16 || b == 18 || b == 20 || b == 22 || b == 24 || b == 28 || b == 32 || b == 40 || b == 48 || b == 56 || b == 64;
}
// Buffer for a recording of `beats` beats at the tempo the net knows (R-P3): the frames of that tempo plus 5 % for a tempo that moved before the core took the command. The core refuses a
// recording that does not fit (zu_lang) instead of cutting it. bpm <= 0 (tempo not known yet): the slowest tempo of the map.
inline int64_t mitschnitt_frames_bei(int beats, double bpm) {
  if (!(bpm >= LOOP_MIN_BPM)) bpm = LOOP_MIN_BPM;
  return static_cast<int64_t>(std::ceil(static_cast<double>(beats) * 60.0 / bpm * 48000.0 * 1.05)) + 1;
}
inline bool loop_takte_ok(int t) { return t == 1 || t == 2 || t == 4 || t == 8; }  // nur für alte loop.json

inline bool loop_name_ok(const char* s) {  // [a-z0-9_-]{1,32}
  const size_t n = std::strlen(s);
  if (n == 0 || n > 32) return false;
  for (size_t i = 0; i < n; ++i) {
    const char c = s[i];
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
  }
  return true;
}

struct Loop {
  std::string name;
  int beats = 0;
  int64_t frames = 0;        // beats · LOOP_SPB
  std::vector<float> daten;  // 2 · frames Werte, L R verschränkt
  int64_t versatz = 0;       // Plan Grid: Raster im Loop um so viele Frames später (loop.json versatz_frames, |v| < frames)
  // Keylock (Plan 2026-09-30): Tempo, bei dem daten beats Beats lang ist. 128 = gewöhnlicher Loop (frames = beats ·
  // LOOP_SPB). Eine Keylock-Variante hat dieselben beats, frames = llround(frames_orig · 128 / bpm) und bpm = T_r.
  double bpm = LOOP_BPM;
};

// Liest <ordner>/loop.json und <ordner>/loop.f32. Fehler: nullptr, *fehler nennt Datei und Grund.
std::unique_ptr<Loop> lade_loop(const std::string& ordner, std::string* fehler);

// MVP 2 Scheibe 2 (ADR 025 Folgeplan, §4.9 /k/loop/rec, §5.11 /e/mitschnitt): ein laufender Mitschnitt. Das Netz legt
// ihn mit daten.resize(2 · frames) an, bevor es /k/loop/rec einreiht; MitschnittAufnahme::block() (Echtzeit) füllt daten von
// gefuellt an weiter, ohne Allokation. name ist der Ordnername (nicht geprüft: das prüft loop_name_ok beim Einreihen).
struct Mitschnitt {
  char name[48] = {};
  int beats = 0;
  int64_t frames = 0;        // beats · LOOP_SPB (Länge der geschriebenen Datei, Set-Basis 128 BPM)
  int64_t roh_frames = 0;     // Plan Tempo-Folge: beim Tempo der Aufnahme zu kopierende Frames (bei 128 BPM = frames)
  double bpm = 0.0;           // Tempo der Aufnahme (fest; ändert es sich, bricht der Mitschnitt ab)
  double ab_beat = 0.0;       // nächstes Vielfaches von beats Beats ab dem Beat von /k/loop/rec
  int64_t ab_sample = 0;      // llround(sample_at(ab_beat)) + versatz: first frame of the window in kern samples
  int64_t gefuellt = 0;       // Frames schon kopiert (0 bis frames)
  bool abgebrochen = false;   // MVP 2 Scheibe 3 (E4): Tempo änderte sich vor dem Einsatz; /e/mitschnitt Status 1
  bool vor_fader = false;     // R-P2: a container strip is read in front of its fader (behind inserts, EQ, kill and filter) instead of behind it; never set for the master and the streams
  bool offen = false;         // R-P3: open length, beats 0 in /k/loop/rec: starts on the next bar, ends on the bar line of /k/loop/rec_ende or after LOOP_MAX_BEATS; beats and frames are then final
  bool ende_gesetzt = false;  // the end of an open recording is fixed (rec_ende came)
  int takt = 4;               // beats per bar of an open recording (/k/taktart), set by the core before start()
  int raster() const { return offen ? takt : beats; }   // the start is the next multiple of this many beats
  int8_t abgriff = 0;         // source of the recording: MITSCHNITT_STROM1 .. MITSCHNITT_MASTER (capture.h); MITSCHNITT_STROM_SUMME = erz/1+2+3 summed before trim (float, no clamp; level set by the cell's gain_db)
  int32_t versatz = 0;        // samples the window starts after the beat map (the master is heard limiter_vorhalt + kanal_latenz late); set by the core before start(), not by the caller
  bool umgerechnet = false;   // Keylock Slice 4: daten sind schon auf frames Frames bei 128 BPM gebracht (R3, Tonhöhe erhalten)
  std::vector<float> daten;   // mindestens 2 · roh_frames Werte (das Netz legt 2 · mitschnitt_frames_bei(beats, Tempo) an, nicht mehr für 60 BPM), L R verschränkt
};

// Plan Tempo-Folge: tastet n_ein Stereo-Frames (L R verschränkt) auf n_aus um, Anfang auf Anfang, mit Umlauf (der
// Mitschnitt ist ein Loop). Fenster-Sinc (Hann, 16 Nulldurchgänge je Seite) aus einer Tabelle, beim Verkürzen mit
// Tiefpass. Alloziert die Tabelle: nicht im Callback.
void umtasten(const float* ein, int64_t n_ein, float* aus, int64_t n_aus);

// Schreibt <ordner>/<name>/loop.json + loop.f32 aus einem fertigen Mitschnitt (Keylock Slice 4: daten = frames Frames bei
// 128 BPM; bei roh_frames != frames muss umgerechnet gesetzt sein, sonst Fehler): erst nach <ordner>/.<name>.neu/, dann
// umbenennen (wie loop_build.py), damit ein Leser nie einen halben Ordner sieht. Nicht im Callback (Datei-I/O).
// false und *fehler gesetzt: <ordner>/<name> gibt es schon, oder ein Schreibfehler; die Neu-Datei bleibt dann nicht
// liegen.
bool schreibe_loop(const std::string& ordner, const Mitschnitt& m, std::string* fehler);

}  // namespace cdj
