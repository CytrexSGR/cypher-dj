// Baukasten S20: the dispatcher of the internal tracks (arr_intern_sink.h).
#include "cypherdj/arr_intern_sink.h"

#include <cstring>

#include "cypherdj/arr_playback.h"

namespace cdj {

ArrSenke* ArrInternSenke::innen(int spur) const noexcept {
  const ArrSnapshot* s = arr_.snapshot();
  if (!s || spur < 0 || spur >= ARR_SENKEN_PLAETZE) return nullptr;
  const ArrSpur& x = s->platz(spur);
  if (x.art != ArrArt::intern) return nullptr;
  if (std::strcmp(x.geraet, "bk") == 0) return bk_;
  return std::strcmp(x.geraet, "kit") == 0 ? kit_ : rb_;
}

ArrSenke* ArrInternSenke::ziel(int spur) const noexcept {
  if (ArrSenke* s = innen(spur)) return s;
  return spur >= 0 && spur < ARR_SENKEN_PLAETZE ? zuletzt_[spur] : nullptr;
}

void ArrInternSenke::note(int spur, int64_t z, uint8_t ton, uint8_t vel, bool an) noexcept {
  if (ArrSenke* s = ziel(spur)) s->note(spur, z, ton, vel, an);
}

void ArrInternSenke::alle_aus(int spur, int64_t z) noexcept {
  if (ArrSenke* s = ziel(spur)) s->alle_aus(spur, z);
}

void ArrInternSenke::transport_start(int spur, int64_t z) noexcept {
  if (ArrSenke* s = innen(spur)) s->transport_start(spur, z);
}

bool ArrInternSenke::spur_weg(int spur, int64_t s, bool andere_spur) noexcept {
  ArrSenke* a = ziel(spur);
  if (!a) return false;
  // the sink this track last played on fades it out; zuletzt_ stays until the block runs (it clears it)
  if (spur >= 0 && spur < ARR_SENKEN_PLAETZE && zuletzt_[spur]) a = zuletzt_[spur];
  return a->spur_weg(spur, s, andere_spur);
}

void ArrInternSenke::auto_parameter(int spur, int param, float wert) noexcept {
#ifdef CYPHERDJ_MUTATION_ARR_INTERN_OHNE_AUTO
  (void)spur; (void)param; (void)wert;   // error case: the dispatcher drops the lane values (the base class ignores them)
#else
  if (ArrSenke* s = innen(spur)) s->auto_parameter(spur, param, wert);
#endif
}

void ArrInternSenke::auto_parameter_summand(int spur, int param, float delta) noexcept {
  if (ArrSenke* s = innen(spur)) s->auto_parameter_summand(spur, param, delta);
}

void ArrInternSenke::stift(int spur, int satz, int zeile, int spalte, float wert, uint64_t gen) noexcept {
  if (ArrSenke* s = ziel(spur)) s->stift(spur, satz, zeile, spalte, wert, gen);
}

void ArrInternSenke::mod_summand(int spur, int param, float delta) noexcept {
  if (ArrSenke* s = ziel(spur)) s->mod_summand(spur, param, delta);
}

void ArrInternSenke::note_regler(int spur, int64_t z, int param, float wert, bool relativ) noexcept {
  if (ArrSenke* s = ziel(spur)) s->note_regler(spur, z, param, wert, relativ);   // the same sink as the note that follows
}

void ArrInternSenke::geraet_wert(int spur, int param, float wert, int64_t z) noexcept {
  if (ArrSenke* s = innen(spur)) s->geraet_wert(spur, param, wert, z);
}

void ArrInternSenke::fx(int spur, int64_t z, bool pegel, float wert, int64_t gleit_samples) noexcept {
  if (ArrSenke* s = ziel(spur)) s->fx(spur, z, pegel, wert, gleit_samples);
}

void ArrInternSenke::bend_rad(int spur, int64_t z, int wert14) noexcept {
  if (ArrSenke* s = ziel(spur)) s->bend_rad(spur, z, wert14);
}

void ArrInternSenke::mod_rad(int spur, int64_t z, int wert7) noexcept {
  if (ArrSenke* s = ziel(spur)) s->mod_rad(spur, z, wert7);
}

void ArrInternSenke::block(int spur, int64_t s0, int m, float* l, float* r) noexcept { block_(spur, s0, m, l, r, nullptr); }

void ArrInternSenke::block_bahn(int spur, int64_t s0, int m, float* l, float* r, ArrArbeit& a) noexcept {
  block_(spur, s0, m, l, r, &a);
}

// A track is in a device-change transition only when zuletzt_ is set AND differs from the sink the snapshot gives it: block() sets
// zuletzt_ to the current sink in every block, so "zuletzt_ empty" would be false for every track that ever played.
// Card t_7458afe1: a transition is lane work like any other block of the track. block_() touches zuletzt_[spur], the old sink's slot of this track (spur_weg
// and its fade block, both per track in rb338, bk and kit) and the new sink's slot; the scratch comes from the lane. In the serial remainder a project open that put
// Baukasten tracks where rb338 or kit tracks were computed all of them on the callback in one block.
bool ArrInternSenke::parallel_faehig(int spur) const noexcept {
  ArrSenke* cur = innen(spur);
  if (!cur) return false;
#ifdef CYPHERDJ_MUTATION_INTERN_WECHSEL_SERIELL
  const ArrSenke* z = zuletzt_[spur];
  if (z && z != cur) return false;   // error case: the old rule, a device change runs in the serial remainder
#endif
  return cur->parallel_faehig(spur);
}

void ArrInternSenke::block_(int spur, int64_t s0, int m, float* l, float* r, ArrArbeit* a) noexcept {
  if (spur < 0 || spur >= ARR_SENKEN_PLAETZE) return;
  ArrSenke* cur = innen(spur);
  ArrSenke*& z = zuletzt_[spur];
  auto rufe = [&](ArrSenke* s) {
    if (a)
      s->block_bahn(spur, s0, m, l, r, *a);
    else
      s->block(spur, s0, m, l, r);
  };
  // The arrangement sees one sink for every internal track, so it calls no spur_weg when the device of a track changes (rb338 <-> bk)
  // or when the track leaves after a swap; the dispatcher does it: the old sink fades the track out in this block.
#ifndef CYPHERDJ_MUTATION_ARR_INTERN_OHNE_WECHSEL
  if (z && z != cur) {
    if (z->spur_weg(spur, s0, false)) rufe(z);
    z = nullptr;
  }
#endif
  if (cur) {
    z = cur;
    rufe(cur);
  }
}

}  // namespace cdj
