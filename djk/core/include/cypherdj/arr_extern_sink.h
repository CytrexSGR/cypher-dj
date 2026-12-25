// External instrument: the sink of the project tracks whose device is a hardware instrument on a MIDI cable (playback key geraet "ext"). One sink per device port of the core
// (pult.json device_ports), so its events leave on the same JACK port as the clock of that cable and through the same edge.
//
// The notes of a track arrive like those of every sink, at the sample they are meant to SOUND (vorhalt() = the lead of the port plus ARR_EXT_AHEAD, so the Arrangement hands them
// over that far ahead). The sink keeps them in a queue and writes each one `lead` samples before its sample (/k/ext/lead, what ALIGN measured), shifted by the track's own offset,
// so the sound of the hardware comes back on the beat. The head start above the lead is what lets an early offset and a program change work.
//
// What the sink guarantees: every note on it writes is followed by its note off. It remembers what it sounds per track (channel and transposed pitch, taken at the note on), and
// ends it when the track falls silent (mute, solo elsewhere, group mute, as rows or as automation lanes), when it leaves the playback or changes its device, at a transport stop,
// at a jump of the time axis and at the orderly end of the core.
// Two tracks on one channel and pitch share the note: the off goes out when the last one lets go. A core restart is covered by the all-off of the edge (edges.h AllAusPlan).
//
// Program change and bank go out when a track starts to be heard (a pattern switched on by a scene: about ARR_EXT_AHEAD before the bar) and before the first note of a
// channel that holds another program. Knob values (k1..k8 -> the CC numbers of the track) are sent only for knobs the project, a lane or a hand names: what nobody touched stays
// as the hardware has it. Callback thread only: no allocation, no lock, no I/O.
#pragma once

#include <atomic>
#include <cstdint>

#include "cypherdj/arrangement.h"
#include "cypherdj/generator.h"

namespace cdj {

constexpr int64_t ARR_EXT_AHEAD = 2400;   // 50 ms: the widest early offset of a track, and the head start of a program change
constexpr int ARR_EXT_QUEUE = 1024;       // events between their hand-over and their sample
constexpr int ARR_EXT_RESERVE = 256;      // of those, kept free for offs: a flood of notes can never leave one hanging

class ArrExternSenke final : public ArrSenke {
 public:
  // port: the core port 1..ERZ_MIDI_PORTS; lead, cycle start: owned by the kern
  ArrExternSenke(int port, const int64_t* lead, const int64_t* zyklus_s0, const Arrangement& arr) : port_(port), lead_(lead), s0_(zyklus_s0), arr_(arr) { vergessen(); }

  int port() const noexcept { return port_; }
  int64_t vorhalt() const noexcept override { return *lead_ + ARR_EXT_AHEAD; }
  void note(int spur, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept override;
  void alle_aus(int spur, int64_t ziel) noexcept override;
  void transport_start(int spur, int64_t ziel) noexcept override;
  void transport_abbruch(int spur) noexcept override;
  bool spur_weg(int spur, int64_t s, bool andere_spur) noexcept override;
  void block(int, int64_t, int, float*, float*) noexcept override {}   // the sound comes back on an input place, never through the track
  bool leer(int) const noexcept override { return true; }
  void auto_parameter(int spur, int param, float wert) noexcept override;
  void note_regler(int spur, int64_t ziel, int param, float wert, bool relativ) noexcept override;
  void geraet_wert(int spur, int param, float wert, int64_t ziel) noexcept override;
  void bend_rad(int spur, int64_t ziel, int wert14) noexcept override;
  void mod_rad(int spur, int64_t ziel, int wert7) noexcept override;

  // One cycle [s0, s0 + n), after the Arrangement ran: everything due leaves into `aus` (the MIDI of this cycle of the sink's port).
  void zyklus_ende(const Karte& k, int64_t s0, int n, MidiAus& aus) noexcept;
  int64_t verloren() const noexcept { return verloren_; }   // events that found no room
  bool klingt() const noexcept;                             // a note of this sink is on
  void schluss() noexcept { schluss_.store(true, std::memory_order_release); }   // any thread: the core ends, see zyklus_ende

 private:
  enum class Art : uint8_t { an, aus, alle_aus, weg, cc, bend, mod, start };
  struct Ev {
    int64_t ziel;
    int16_t spur;
    Art art;
    uint8_t a, b;
  };
  struct Stand {   // what a track sounds and was told
    bool gehoert = false;   // heard at the last look-ahead: a change to true sends program and knobs
    float lane[8] = {};     // last value a lane or a hand handed in, -1 none
    float projekt[8] = {};  // the knob value of the playback seen last, -1 none: a change of it wins over an older lane value
    int16_t soll[8] = {};   // the controller value this track asked for last, -1 none: a change of the project is sent, two tracks of one channel do not take turns
    int32_t prog = -1;      // the program it asked for last
    uint64_t an[2] = {};    // pitches (of the playback, before the transpose) this track sounds
  };
  bool schiebe(const Ev& e) noexcept;
  void verwerfe(int spur, int64_t ab) noexcept;                      // drop queued note ons of the track at or after `ab`
  void ton_aus(int spur, int ton, uint32_t t, MidiAus& aus) noexcept;
  void spur_aus(int spur, uint32_t t, MidiAus& aus) noexcept;        // every note the track sounds
  void cc_senden(int kanal, int nr, int wert, uint32_t t, MidiAus& aus) noexcept;
  void programm_senden(const ArrExtern& x, uint32_t t, MidiAus& aus) noexcept;
  void knoepfe_senden(int spur, bool alles, uint32_t t, MidiAus& aus) noexcept;   // program and named knob values of a track: all of them, or what it changed
  void vergessen() noexcept;                                         // forget what the device was told (not what sounds)

  int port_;
  const int64_t* lead_;
  const int64_t* s0_;
  const Arrangement& arr_;
  Ev q_[ARR_EXT_QUEUE] = {};
  int n_ = 0;
  Stand sp_[ARR_SPUREN];
  uint8_t zahl_[16][128] = {};   // tracks sounding this channel and transposed pitch
  struct An { uint8_t kanal = 0, ton = 0; };   // where the note on of a track's pitch went, for its off
  An wo_[ARR_SPUREN][128];
  int32_t prog_[16] = {};        // bank * 128 + program last sent per channel, -1 unknown
  int16_t cc_[16][120] = {};     // value last sent per channel and controller, -1 unknown
  int64_t letzter_s0_ = -1;
  std::atomic<bool> schluss_{false};
  int64_t verloren_ = 0;
};

}  // namespace cdj
