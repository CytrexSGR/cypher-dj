// Recorder of /k/loop/rec (MVP 2 Scheibe 2, ADR 025, INTERFACES 4.9): copies the Strudel input into a Mitschnitt buffer from the next
// multiple of its beat count on. Container core K1: this is what is left of the loop boxes (the box header is gone). It reads the interim
// stream buffers (stream 1, or the sum of streams 1..3) in front of the mixer, or, from Mitschnitt::abgriff on, a container strip behind its fader or the master behind the limiter.
// Everything runs in the callback: no allocation, no lock, no I/O. The caller owns the Mitschnitt.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <cstring>

#include "cypherdj/loop.h"
#include "cypherdj/pult_table.h"
#include "cypherdj/clock.h"

namespace cdj {

constexpr int MITSCHNITT_SUMME_KANAELE = 3;  // summe=1: streams 1..3 (buffers 0..2) are added
constexpr int MITSCHNITT_KANAL = 0;          // stream 1 (container core K3, D-V4: the recorder reads the stream buffers of stage 1, buffer index = stream - 1)
constexpr int MITSCHNITT_SLOTS = 8;          // recordings that run at once (R-P1: one per player track); the one place this number is written

// Source of a recording (Mitschnitt::abgriff). The streams are read from the stream buffers before the mixer; the container strips (post fader, post insert,
// in front of the crossfader) and the master (behind the limiter) only exist after Mixer::verarbeite.
constexpr int8_t MITSCHNITT_STROM1 = 0, MITSCHNITT_STROM_SUMME = 1, MITSCHNITT_CONTAINER1 = 2 /* one code per place of pult.json container */, MITSCHNITT_MASTER = MITSCHNITT_CONTAINER1 + PULT_PLACES;
constexpr bool mitschnitt_nach_mixer(int8_t a) { return a >= MITSCHNITT_CONTAINER1; }

// start(): why a recording was not taken.
enum class MitschnittStart : int8_t { ok = 0, voll = 1 /* all slots busy: ueberlappung */, zu_lang = 2 /* longer than the buffer or 60 s at this tempo */ };

// Up to MITSCHNITT_SLOTS recordings run at once, each from its own source. Real-time: a fixed array of pointers, no allocation, no lock, no I/O; the caller owns the Mitschnitt buffers.
class MitschnittAufnahme {
 public:
  // Takes a free slot. Anything but ok: the caller reports it and gives m back untouched.
  MitschnittStart start(Mitschnitt* m, double beat0, const Karte& k) {
    int frei = -1;
    for (int i = 0; i < MITSCHNITT_SLOTS && frei < 0; ++i)
      if (!m_[i]) frei = i;
    if (frei < 0) return MitschnittStart::voll;
    const double ab = ab_beat(beat0, m->raster());
    const int64_t karte_ab = std::llround(k.sample_at(ab));
    if (m->offen) {   // open length: from the next bar for at most the longest whole number of bars (a loop length) that fits a cell at this tempo; rec_ende shortens it (ende())
      int b = LOOP_MAX_BEATS;
      while (b > 0 && (b % m->takt != 0 || !loop_beats_ok(b) || std::llround(k.sample_at(ab + b)) - karte_ab > LOOP_MAX_CELL_FRAMES)) --b;
      if (b == 0) return MitschnittStart::zu_lang;
      m->beats = b;
      m->frames = static_cast<int64_t>(b) * LOOP_SPB;
    }
    const double lang = static_cast<double>(m->beats);
    const int64_t gebraucht = std::llround(k.sample_at(ab + lang)) - karte_ab;   // Plan Tempo-Folge: N beats at the tempo of the recording
    // R-P3: the buffer was sized by the net at the tempo it knew; a recording that does not fit it, or that is longer than a cell (60 s), is refused, never cut
    if (gebraucht > static_cast<int64_t>(m->daten.size()) / 2 || gebraucht > LOOP_MAX_CELL_FRAMES) return MitschnittStart::zu_lang;
    m->ab_beat = ab;
    m->ab_sample = karte_ab + m->versatz;   // versatz: the window sits where the source is heard (master: behind the limiter)
    m->roh_frames = gebraucht;
    m->bpm = k.bpm_at(static_cast<double>(karte_ab));
    m->gefuellt = 0;
    m_[frei] = m;
    return MitschnittStart::ok;
  }
  // Keylock Slice 4 (F3): the start beat of a recording of `beats` beats requested at beat0: the next multiple of beats from beat0.
  static double ab_beat(double beat0, int beats) {
    const double lang = static_cast<double>(beats);
    return std::ceil(beat0 / lang - 1e-9) * lang;
  }
  // R-P3: ends the running open recording called name on the next bar line after beat0 at which the length is a valid loop length (loop_beats_ok), at the latest at
  // its full length. A recording that has not begun yet (beat0 before its start) is cancelled instead: it is returned with abgebrochen set and its slot is free. Returns the recording (now with its final beats, frames and roh_frames), or nullptr when no open recording of that name runs or its end is already fixed.
  Mitschnitt* ende(const char* name, double beat0, const Karte& k) {
    for (Mitschnitt*& slot : m_) {
      Mitschnitt* m = slot;
      if (!m || !m->offen || m->ende_gesetzt || std::strncmp(m->name, name, sizeof m->name) != 0) continue;
      if (beat0 < m->ab_beat - 1e-9) {   // the end came before the recording began: no silent one-bar loop, the recording is cancelled (the caller reports status 1)
        m->abgebrochen = true;
        slot = nullptr;
        return m;
      }
      int b = std::max(m->takt, static_cast<int>(std::ceil((beat0 - m->ab_beat) / m->takt - 1e-9)) * m->takt);   // whole bars from the start, at least one
      while (b < m->beats && !loop_beats_ok(b)) b += m->takt;
      b = std::min(b, m->beats);   // the full length start() took
      const int64_t karte_ab = m->ab_sample - m->versatz;
      const int64_t roh = std::llround(k.sample_at(m->ab_beat + b)) - karte_ab;
      if (roh < m->gefuellt) return nullptr;   // cannot happen (the end is on or after the beat of the command); never shorten below what was copied
      m->beats = b;
      m->frames = static_cast<int64_t>(b) * LOOP_SPB;
      m->roh_frames = std::min(roh, m->roh_frames);
      m->ende_gesetzt = true;
      return m;
    }
    return nullptr;
  }
  // New time axis (4.2): every running recording counts as aborted. Fills aus (MITSCHNITT_SLOTS entries) and returns how many; the caller frees them outside the callback (as /e/mitschnitt).
  int leeren(Mitschnitt** aus) {
    int n = 0;
    for (Mitschnitt*& m : m_)
      if (m) {
        aus[n++] = m;
        m = nullptr;
      }
    return n;
  }
  bool laeuft() const noexcept {
    for (const Mitschnitt* m : m_)
      if (m) return true;
    return false;
  }
  // The mixer strips the running container recordings read: bit k of hinter = strip k behind its fader, bit k of vor = strip k in front of its fader (one copy per strip and point, however many recordings read it).
  void mixer_masken(uint32_t& hinter, uint32_t& vor) const noexcept {
    hinter = 0;
    vor = 0;
    for (const Mitschnitt* m : m_)
      if (m && m->abgriff >= MITSCHNITT_CONTAINER1 && m->abgriff < MITSCHNITT_MASTER) (m->vor_fader ? vor : hinter) |= 1u << (m->abgriff - MITSCHNITT_CONTAINER1);
  }
  // Phase in front of the mixer: ein_l[k], ein_r[k] is the buffer of stream k + 1 (read only; ein_l[MITSCHNITT_KANAL] is stream 1). Only the stream sources run.
  // fertig (MITSCHNITT_SLOTS entries) gets every recording that is full or was aborted in this call; the return value counts them (the caller reports /e/mitschnitt and frees them).
  int block_vor(const Karte& k, int64_t n0, int n, const float* const* ein_l, const float* const* ein_r, Mitschnitt** fertig) {
    int nf = 0;
    for (Mitschnitt*& m : m_)
      if (m && !mitschnitt_nach_mixer(m->abgriff)) block_eine(m, k, n0, n, ein_l, ein_r, fertig, nf);
    return nf;
  }
  // Phase behind the mixer: quelle(const Mitschnitt&, const float*& l, const float*& r) gives the tap pair (a container strip before or behind its fader, or the master) of a recording.
  template <class Quelle>
  int block_nach(const Karte& k, int64_t n0, int n, Quelle&& quelle, Mitschnitt** fertig) {
    int nf = 0;
    for (Mitschnitt*& m : m_)
      if (m && mitschnitt_nach_mixer(m->abgriff)) {
        const float* l = nullptr;
        const float* r = nullptr;
        quelle(*m, l, r);
        const float* el[1] = {l};
        const float* er[1] = {r};
        block_eine(m, k, n0, n, el, er, fertig, nf);
      }
    return nf;
  }

 private:
  // Samples [n0, n0 + n) into one recording. Slot m is cleared when the recording is done or aborted (fertig[nf++] = it).
  void block_eine(Mitschnitt*& slot, const Karte& k, int64_t n0, int n, const float* const* ein_l, const float* const* ein_r, Mitschnitt** fertig, int& nf) {
    const int64_t ende = n0 + n;
    Mitschnitt& mt = *slot;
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
      fertig[nf++] = slot;
      slot = nullptr;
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
        fertig[nf++] = slot;
        slot = nullptr;
      }
    }
  }

  Mitschnitt* m_[MITSCHNITT_SLOTS] = {};
};

}  // namespace cdj
