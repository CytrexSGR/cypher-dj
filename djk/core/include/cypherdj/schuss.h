// Pad shots (rollslip task 16, spec 3.7): a short stereo piece of a version that sounds into the player source of pad/1 or pad/2.
// The net thread reads the file into a SchussPuffer (the core must not touch the disk), the command carries the pointer, the callback only reads
// it and hands it back with Ereignis::SCHUSS_FREI (status 1) when the shot is over, was refused or was dropped. No allocation, no lock in here.
#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

#include "cypherdj/pult_table.h"

namespace cdj {

constexpr int SCHUSS_PADS = PULT_PAD_PLACES_N;   // the pad places (kind pad); pad q sounds in the player of place_of_pad(q) (binding)
constexpr int SCHUSS_FADE = 240;                  // frames in which a shot fades out when a new one replaces it on its pad
constexpr int SCHUSS_WARTE = 8;                   // shots that wait for their start sample (all pads)
constexpr int SCHUSS_FREI_MAX = 16;               // buffers that wait for room in the event ring
constexpr int64_t SCHUSS_MAX_FRAMES = 48000 * 60; // spec 3.7: at most 60 s
constexpr float SCHUSS_DB_MIN = -60.0f, SCHUSS_DB_MAX = 6.0f;

// One shot: interleaved stereo float32 (L R L R ...). Allocated and freed by the net thread, read-only for the callback.
struct SchussPuffer {
  std::vector<float> daten;
  int64_t frames() const { return static_cast<int64_t>(daten.size() / 2); }
};

// Net thread: reads `pfad` (stereo float32, size a multiple of 8 bytes, 1 to SCHUSS_MAX_FRAMES frames). nullptr when it is missing or malformed.
SchussPuffer* schuss_lesen(const char* pfad);

// One voice per pad. The current shot plays with its gain; the shot it replaced fades out linearly over SCHUSS_FADE frames next to it.
class SchussStimme {
 public:
  struct Lage {
    SchussPuffer* puffer = nullptr;
    int64_t pos = 0;      // next frame to read
    int64_t start = 0;    // sample the shot started at
    float gain = 0.0f;
    int64_t id = 0;
    char quelle[48] = {};
  };
  // A shot that has ended (played out, faded out or cut): the caller sends receipt 3 at `sample` and returns the buffer.
  struct Fertig {
    int64_t id = 0;
    char quelle[48] = {};
    int64_t sample = 0;
    SchussPuffer* puffer = nullptr;
  };
  static constexpr int FERTIG_MAX = 2;

  // Starts `neu` at `sample`: the current shot becomes the fading one; a shot that was still fading is cut (reported in aus[0], returns 1).
  int starte(const Lage& neu, int64_t sample, Fertig* aus) noexcept;
  // Adds n frames to l and r; the first frame is sample `s`. Ends are reported in aus (at most FERTIG_MAX), returned is their number.
  int render(int64_t s, float* l, float* r, int n, Fertig* aus) noexcept;
  // Cuts everything at `sample` (new time axis): both shots are reported in aus, returns their number.
  int kappen(int64_t sample, Fertig* aus) noexcept;
  bool fertig() const noexcept { return !jetzt_.puffer && !alt_.puffer; }
  bool spielt() const noexcept { return jetzt_.puffer != nullptr; }

 private:
  static void melde(const Lage& a, int64_t sample, Fertig& f) noexcept;
  Lage jetzt_, alt_;
  int alt_k_ = 0;   // frames of the fade that are done
};

// A shot that waits for its start sample.
struct SchussAuftrag {
  bool belegt = false;
  int pad = 0;          // 0-based
  int64_t start = 0;    // sample
  int64_t seq = 0;      // arrival order, for equal samples
  SchussStimme::Lage lage;
  bool verspaetet = false;   // politik 1 and late: receipt 5 instead of 2
  int32_t schuss_nr = 0, fassung = 0;
  char material_id[24] = {};
};

struct SchussWerk {
  SchussStimme stimme[SCHUSS_PADS];
  SchussAuftrag warte[SCHUSS_WARTE];
  SchussPuffer* frei[SCHUSS_FREI_MAX] = {};   // buffers whose SCHUSS_FREI did not fit into the event ring yet
  int n_frei = 0;
  int64_t seq = 0;
};

}  // namespace cdj
