// Emulated keylock load for the cost benches: `count` Bungee stretchers that are filled and read like the decks and boxes of the
// instrument (one ring read of `block` frames per stretcher and cycle). Header only; the block size is a constructor argument
// so that no bench has to share a static helper with this file.
#pragma once

#include <cmath>
#include <cstdint>
#include <memory>
#include <vector>

#include "cypherdj/stretcher.h"
#include "cypherdj/core.h"

namespace cdj_cost {

// The band of an emulated keylock source: one tone, basis 128 bpm.
struct StretchLoadSource : cdj::DehnerQuelle {
  float hz;
  explicit StretchLoadSource(float h) : hz(h) {}
  void band(int64_t ab, int n, float* l, float* r) const noexcept override {
    for (int i = 0; i < n; ++i) l[i] = r[i] = 0.2f * std::sin(6.2831853f * hz * static_cast<float>((ab + i) % 480000) / 48000.0f);
  }
  double basis_bpm() const noexcept override { return 128.0; }
};

// `count` emulated Bungee stretchers (the six of the original load stood for 4 decks and 2 boxes).
struct StretchLoad {
  std::vector<std::unique_ptr<cdj::DehnerBasis>> d;
  std::vector<StretchLoadSource> q;
  std::vector<float> l, r;
  int64_t s = 0;
  int count_ = 0;
  int block_ = 0;
  int empty_ = 0;
  explicit StretchLoad(int count, int block)
      : l(static_cast<size_t>(block)), r(static_cast<size_t>(block)), count_(count), block_(block) {
    for (int i = 0; i < count; ++i) q.emplace_back(180.0f + 40.0f * static_cast<float>(i));
  }
  // Builds the stretchers and starts them at s_h; false when one cannot be built (built without Bungee).
  bool setup(const cdj::Karte& k, int64_t s_h) {
    cdj::DehnerOptionen o;
    o.maschine = cdj::DehnerMaschine::Bungee;
    o.bungee_fein = false;
    for (int i = 0; i < count_; ++i) {
      d.push_back(cdj::dehner_neu(i + 1, o));
      if (!d.back()) return false;
    }
    s = s_h;
    for (int i = 0; i < count_; ++i) {
      cdj::AnsatzAuftrag a;
      a.quelle = &q[static_cast<size_t>(i)];
      a.s_h = s_h;
      a.anker = {k.beat_at(static_cast<double>(s_h)), 0.0};
      a.karte = k;
      a.generation = 1;
      d[static_cast<size_t>(i)]->ansetzen(a);
      cdj::KartenStand ks;
      ks.karte = k;
      ks.anker = a.anker;
      ks.generation = 1;
      d[static_cast<size_t>(i)]->karte_veroeffentlichen(ks);
      d[static_cast<size_t>(i)]->ring().setze_epoche(d[static_cast<size_t>(i)]->epoche());
    }
    return true;
  }
  // One cycle: fill, then take `block` frames from every ring (like the callback of a source); false when at least one ring returned fewer.
  bool cycle() {
    empty_ = 0;
    for (auto& x : d) {
      x->fuelle_synchron();
      if (s >= 0 && x->ring().lies_bis(s, block_, l.data(), r.data()) != block_) ++empty_;
    }
    s += block_;
    return empty_ == 0;
  }
  // Number of stretchers whose ring returned fewer than `block` frames in the last cycle().
  int empty_rings() const { return empty_; }
};

}  // namespace cdj_cost
