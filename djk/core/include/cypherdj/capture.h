// Recorder of /k/loop/rec (MVP 2 Scheibe 2, ADR 025, INTERFACES 4.9): copies the Strudel input into a Mitschnitt buffer from the next
// multiple of its beat count on. Container core K1: this is what is left of the loop boxes (the box header is gone). It reads the interim
// stream buffers (stream 1, or the sum of streams 1..3) in front of the mixer, or, from Mitschnitt::abgriff on, a container strip behind its fader or the master behind the limiter.
// Everything runs in the callback: no allocation, no lock, no I/O. The caller owns the Mitschnitt.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>

#include "cypherdj/loop.h"
#include "cypherdj/clock.h"

namespace cdj {

constexpr int MITSCHNITT_SUMME_KANAELE = 3;  // summe=1: streams 1..3 (buffers 0..2) are added
constexpr int MITSCHNITT_KANAL = 0;          // stream 1 (container core K3, D-V4: the recorder reads the stream buffers of stage 1, buffer index = stream - 1)

// Source of a recording (Mitschnitt::abgriff). The streams are read from the stream buffers before the mixer; the container strips (post fader, post insert,
// in front of the crossfader) and the master (behind the limiter) only exist after Mixer::verarbeite.
constexpr int8_t MITSCHNITT_STROM1 = 0, MITSCHNITT_STROM_SUMME = 1, MITSCHNITT_CONTAINER1 = 2 /* ..5 = container/4 */, MITSCHNITT_MASTER = 6;
constexpr bool mitschnitt_nach_mixer(int8_t a) { return a >= MITSCHNITT_CONTAINER1; }

class MitschnittAufnahme {
 public:
  // false: one is already running (the caller reports ueberlappung and gives m back untouched).
  bool start(Mitschnitt* m, double beat0, const Karte& k) {
    if (m_) return false;
    const double lang = static_cast<double>(m->beats);
    m->ab_beat = ab_beat(beat0, m->beats);
    const int64_t karte_ab = std::llround(k.sample_at(m->ab_beat));
    m->ab_sample = karte_ab + m->versatz;   // versatz: the window sits where the source is heard (master: behind the limiter)
    // Plan Tempo-Folge: N beats at the tempo of the recording; never more than the buffer holds
    m->roh_frames = std::min<int64_t>(std::llround(k.sample_at(m->ab_beat + lang)) - karte_ab, static_cast<int64_t>(m->daten.size()) / 2);
    m->bpm = k.bpm_at(static_cast<double>(karte_ab));
    m->gefuellt = 0;
    m_ = m;
    return true;
  }
  // Keylock Slice 4 (F3): the start beat of a recording of `beats` beats requested at beat0: the next multiple of beats from beat0.
  static double ab_beat(double beat0, int beats) {
    const double lang = static_cast<double>(beats);
    return std::ceil(beat0 / lang - 1e-9) * lang;
  }
  // New time axis (4.2): a running recording counts as aborted. The caller frees it outside the callback (as /e/mitschnitt).
  [[nodiscard]] Mitschnitt* leeren() {
    Mitschnitt* m = m_;
    m_ = nullptr;
    return m;
  }
  bool laeuft() const noexcept { return m_ != nullptr; }
  // Mixer index 0..3 of a running container recording, else -1 (the mixer copies that strip for the recorder).
  int mixer_kanal() const noexcept {
    return m_ && m_->abgriff >= MITSCHNITT_CONTAINER1 && m_->abgriff < MITSCHNITT_MASTER ? m_->abgriff - MITSCHNITT_CONTAINER1 : -1;
  }
  // Samples [n0, n0 + n). Called twice per sub-block: nach_mixer false in front of the mixer, true behind it. A call whose phase does not belong to the source does nothing.
  // Phase before: ein_l[k], ein_r[k] is the buffer of stream k + 1 (read only; ein_l[MITSCHNITT_KANAL] is stream 1). Phase behind: ein_l[0], ein_r[0] is the tap pair (a container strip or the master).
  // fertig is set to the recording as soon as its buffer is full or it was aborted (the caller reports /e/mitschnitt and frees it).
  void block(const Karte& k, int64_t n0, int n, const float* const* ein_l, const float* const* ein_r, Mitschnitt** fertig, bool nach_mixer) {
    if (!m_ || mitschnitt_nach_mixer(m_->abgriff) != nach_mixer) return;
    const int64_t ende = n0 + n;
    Mitschnitt& mt = *m_;
    const int64_t ab = mt.ab_sample;
    const int64_t vs = mt.versatz;   // the beat map is asked at t - versatz
    // MVP 2 Scheibe 3 (E4, Review Scheibe 2 Fund 2) and Plan Tempo-Folge: the tempo of the recording must stay fixed. Before the start the
    // same map (ab_beat at the same sample), to the end the same tempo without a ramp; otherwise the file would be shifted or distorted
    // and still count as done. Only the part of the block that falls into the recording is checked (Code-Review F1).
    const int64_t p0 = std::max(n0, ab), p1 = std::min(ende, ab + mt.roh_frames) - 1;
    const bool tempo_fest = p1 < p0 || (k.k_at(static_cast<double>(p0 - vs)) == 0.0 && std::fabs(k.bpm_at(static_cast<double>(p0 - vs)) - mt.bpm) < 1e-9 &&
                                        k.k_at(static_cast<double>(p1 - vs)) == 0.0 && std::fabs(k.bpm_at(static_cast<double>(p1 - vs)) - mt.bpm) < 1e-9);
    if (!tempo_fest || (mt.gefuellt == 0 && std::llround(k.sample_at(mt.ab_beat)) + vs != ab)) {
      mt.abgebrochen = true;
      if (fertig) *fertig = m_;
      m_ = nullptr;
      return;
    }
    if (ab < ende) {
      const int64_t von = std::max(n0, ab);
      // bis never beyond the end of the buffer: von + rest is the guard against a failure case like the mutation above
      const int64_t bis = std::min({ende, ab + mt.roh_frames, von + (mt.roh_frames - mt.gefuellt)});
      if (bis > von) {
        const float* el = ein_l[MITSCHNITT_KANAL];
        const float* er = ein_r[MITSCHNITT_KANAL];
        for (int64_t t = von; t < bis; ++t) {
          const int64_t p = mt.gefuellt + (t - von);
          float l = el[t - n0], r = er[t - n0];
          if (mt.abgriff == MITSCHNITT_STROM_SUMME) {  // erz/1+2+3, float: no clamp, the file is f32
            for (int c = 1; c < MITSCHNITT_SUMME_KANAELE; ++c) {
              l += ein_l[MITSCHNITT_KANAL + c][t - n0];
              r += ein_r[MITSCHNITT_KANAL + c][t - n0];
            }
          }
          mt.daten[static_cast<size_t>(2 * p)] = l;
          mt.daten[static_cast<size_t>(2 * p + 1)] = r;
        }
        mt.gefuellt += bis - von;
      }
      if (mt.gefuellt >= mt.roh_frames) {
        if (fertig) *fertig = m_;
        m_ = nullptr;
      }
    }
  }

 private:
  Mitschnitt* m_ = nullptr;
};

}  // namespace cdj
