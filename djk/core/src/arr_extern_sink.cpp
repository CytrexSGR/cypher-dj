// External instruments: see arr_extern_sink.h. Also the two Arrangement calls the sink needs to know whether a track is heard at a beat (mute and solo, the planned ones too).
#include "cypherdj/arr_extern_sink.h"

#include <algorithm>
#include <climits>
#include <cmath>
#include <cstring>

namespace cdj {

// ---- what is heard -------------------------------------------------------------------------------------------------------

// The mute and solo steps the Stellwerk has accepted and not started yet (a scene launch sends them a bar ahead). Told every cycle by the kern; without them a note on the bar of a
// scene change would be judged by the state before it, since it leaves before the bar.
void Arrangement::ext_vorschau(int regler, double beat, float nach) noexcept {
  if (regler < 0 || regler >= cypherdj::stellwerk::MAX_REGLER || regler_spur_[regler] < 0 || n_ext_plan_ >= ARR_EXT_PLAN) return;
  const int feld = regler_feld_[regler];
  if (feld != 2 && feld != 3) return;
  ext_plan_[n_ext_plan_++] = ExtPlan{regler_spur_[regler], static_cast<int8_t>(feld), nach, beat};
}

bool Arrangement::ext_stumm(int spur, const Karte& k, int64_t s) const noexcept {
  if (!snap_ || spur < 0 || spur >= ARR_SPUREN) return true;
  const double beat = k.beat_at(static_cast<double>(s));
  const auto wert = [&](int streifen, int feld) {
    float v = 0.0f;
    // a lane has the last word, as in the mixer (only tracks have mute and solo lanes; a group has a fader lane only)
    if (streifen < ARR_SPUREN && auto_wert_bei(streifen, feld, k, s, v)) return v >= 0.5f;
    v = w_[streifen][feld].w;
    double ab = -1e18;
    for (int i = 0; i < n_ext_plan_; ++i) {
      const ExtPlan& p = ext_plan_[i];
      if (p.streifen == streifen && p.feld == feld && p.beat <= beat + 1e-6 && p.beat >= ab) {
        ab = p.beat;
        v = p.nach;
      }
    }
    return v >= 0.5f;
  };
  bool stumm = wert(spur, 2), solo = wert(spur, 3);
  int g = ziel_[spur];
  for (int i = 0; g > 0 && i < ARR_GRUPPEN; ++i, g = gziel_[g - 1]) {
    stumm = stumm || wert(ARR_SPUREN + g - 1, 2);
    solo = solo || wert(ARR_SPUREN + g - 1, 3);
  }
  if (stumm || solo) return stumm;
  for (int i = 0; i < ARR_SPUREN; ++i)
    if (snap_->spur[i].art != ArrArt::leer && wert(i, 3)) return true;
  for (int i = 0; i < ARR_GRUPPEN; ++i)
    if (wert(ARR_SPUREN + i, 3)) return true;
  return false;
}

// ---- the queue -----------------------------------------------------------------------------------------------------------

void ArrExternSenke::vergessen() noexcept {
  for (auto& p : prog_) p = -1;
  for (auto& k : cc_)
    for (auto& v : k) v = -1;
  for (Stand& s : sp_) {
    s.gehoert = false;
    s.prog = -1;
    for (float& v : s.lane) v = -1.0f;
    for (float& v : s.projekt) v = -1.0f;
    for (int16_t& v : s.soll) v = -1;
  }
}

bool ArrExternSenke::klingt() const noexcept {
  for (const Stand& s : sp_)
    if (s.an[0] | s.an[1]) return true;
  return false;
}

bool ArrExternSenke::schiebe(const Ev& e) noexcept {
  if (n_ >= ARR_EXT_QUEUE || (e.art != Art::aus && e.art != Art::alle_aus && e.art != Art::weg && n_ >= ARR_EXT_QUEUE - ARR_EXT_RESERVE)) {
    ++verloren_;
    return false;
  }
  q_[n_++] = e;
  return true;
}

void ArrExternSenke::verwerfe(int spur, int64_t ab) noexcept {
  int w = 0;
  for (int i = 0; i < n_; ++i)
    if (!(q_[i].spur == spur && q_[i].ziel >= ab && q_[i].art != Art::aus && q_[i].art != Art::alle_aus && q_[i].art != Art::weg)) q_[w++] = q_[i];
  n_ = w;
}

void ArrExternSenke::note(int spur, int64_t ziel, uint8_t ton, uint8_t vel, bool an) noexcept {
  if (spur < 0 || spur >= ARR_SPUREN || ton > 127) return;
  schiebe(Ev{ziel, static_cast<int16_t>(spur), an ? Art::an : Art::aus, ton, vel});
}

void ArrExternSenke::alle_aus(int spur, int64_t ziel) noexcept {
  if (spur < 0 || spur >= ARR_SPUREN) return;
  verwerfe(spur, ziel);
  schiebe(Ev{ziel, static_cast<int16_t>(spur), Art::alle_aus, 0, 0});
}

void ArrExternSenke::transport_start(int spur, int64_t ziel) noexcept {
  if (spur >= 0 && spur < ARR_SPUREN) schiebe(Ev{ziel, static_cast<int16_t>(spur), Art::start, 0, 0});
}

void ArrExternSenke::transport_abbruch(int spur) noexcept {
  if (spur >= 0 && spur < ARR_SPUREN) verwerfe(spur, INT64_MIN);
}

bool ArrExternSenke::spur_weg(int spur, int64_t s, bool) noexcept {
  if (spur < 0 || spur >= ARR_SPUREN) return false;
  verwerfe(spur, INT64_MIN);
  schiebe(Ev{s, static_cast<int16_t>(spur), Art::weg, 0, 0});
  return false;   // no audio to fade: no further block() for this track
}

static uint8_t sieben(float w) { return static_cast<uint8_t>(std::clamp(static_cast<int>(std::lround(std::clamp(w, 0.0f, 1.0f) * 127.0f)), 0, 127)); }

// A lane or an override value of a knob: handed in once per block with the value of now, so it leaves at once (the kern takes the lead off again).
void ArrExternSenke::auto_parameter(int spur, int param, float wert) noexcept {
  if (spur < 0 || spur >= ARR_SPUREN || param < 0 || param >= 8 || !(wert == wert) || sp_[spur].lane[param] == wert) return;
  if (schiebe(Ev{*s0_ + *lead_, static_cast<int16_t>(spur), Art::cc, static_cast<uint8_t>(param), sieben(wert)})) sp_[spur].lane[param] = wert;
}

void ArrExternSenke::note_regler(int spur, int64_t ziel, int param, float wert, bool relativ) noexcept {
  if (spur < 0 || spur >= ARR_SPUREN || param < 0 || param >= 8 || relativ || !(wert == wert)) return;
  schiebe(Ev{ziel, static_cast<int16_t>(spur), Art::cc, static_cast<uint8_t>(param), sieben(wert)});
}

void ArrExternSenke::geraet_wert(int spur, int param, float wert, int64_t ziel) noexcept {
  if (spur < 0 || spur >= ARR_SPUREN || param < 0 || param >= 8 || !(wert == wert)) return;
  if (schiebe(Ev{ziel, static_cast<int16_t>(spur), Art::cc, static_cast<uint8_t>(param), sieben(wert)})) sp_[spur].lane[param] = wert;
}

void ArrExternSenke::bend_rad(int spur, int64_t ziel, int wert14) noexcept {
  if (spur >= 0 && spur < ARR_SPUREN) schiebe(Ev{ziel, static_cast<int16_t>(spur), Art::bend, static_cast<uint8_t>(wert14 & 0x7f), static_cast<uint8_t>((wert14 >> 7) & 0x7f)});
}

void ArrExternSenke::mod_rad(int spur, int64_t ziel, int wert7) noexcept {
  if (spur >= 0 && spur < ARR_SPUREN) schiebe(Ev{ziel, static_cast<int16_t>(spur), Art::mod, static_cast<uint8_t>(wert7 & 0x7f), 0});
}

// ---- out -----------------------------------------------------------------------------------------------------------------

void ArrExternSenke::ton_aus(int spur, int ton, uint32_t t, MidiAus& aus) noexcept {
  uint64_t& m = sp_[spur].an[ton >> 6];
  if (!(m & (uint64_t{1} << (ton & 63)))) return;
  m &= ~(uint64_t{1} << (ton & 63));
  const An w = wo_[spur][ton];
  if (zahl_[w.kanal][w.ton] > 0 && --zahl_[w.kanal][w.ton] == 0) aus.schreibe(t, static_cast<uint8_t>(0x80 | w.kanal), w.ton, 0);
}

void ArrExternSenke::spur_aus(int spur, uint32_t t, MidiAus& aus) noexcept {
  for (int w = 0; w < 2; ++w)
    for (uint64_t m = sp_[spur].an[w]; m != 0; m &= m - 1) ton_aus(spur, w * 64 + __builtin_ctzll(m), t, aus);
}

void ArrExternSenke::cc_senden(int kanal, int nr, int wert, uint32_t t, MidiAus& aus) noexcept {
  if (nr < 0 || nr >= 120 || cc_[kanal][nr] == wert) return;
  cc_[kanal][nr] = static_cast<int16_t>(wert);
  aus.schreibe(t, static_cast<uint8_t>(0xB0 | kanal), static_cast<uint8_t>(nr), static_cast<uint8_t>(wert));
}

void ArrExternSenke::programm_senden(const ArrExtern& x, uint32_t t, MidiAus& aus) noexcept {
  if (x.program < 0) return;
  const int kanal = x.kanal - 1;
  const int32_t soll = (x.bank < 0 ? 0 : (x.bank + 1) * 128) + x.program;
  if (prog_[kanal] == soll) return;
  prog_[kanal] = soll;
  if (x.bank >= 0) {
    aus.schreibe(t, static_cast<uint8_t>(0xB0 | kanal), 0, static_cast<uint8_t>((x.bank >> 7) & 0x7f));
    aus.schreibe(t, static_cast<uint8_t>(0xB0 | kanal), 32, static_cast<uint8_t>(x.bank & 0x7f));
  }
  aus.schreibe(t, static_cast<uint8_t>(0xC0 | kanal), static_cast<uint8_t>(x.program), 0);   // two bytes on the wire (midi_output.h)
}

// The named knob value of the playback for knob k (0..7), -1: the project never set it.
static float benannt(const ArrSpur& q, int k) {
  const char name[] = {'k', static_cast<char>('1' + k), 0};
  for (int i = 0; i < q.n_param; ++i)
    if (std::strcmp(q.param[i].name, name) == 0) return q.param[i].wert;
  return -1.0f;
}

void ArrExternSenke::knoepfe_senden(int spur, bool alles, uint32_t t, MidiAus& aus) noexcept {
  const ArrSnapshot* snap = arr_.snapshot();
  if (!snap) return;
  const ArrSpur& x = snap->platz(spur);
  Stand& s = sp_[spur];
  const int32_t p = x.ext.program < 0 ? -1 : (x.ext.bank < 0 ? 0 : (x.ext.bank + 1) * 128) + x.ext.program;
  if (alles || p != s.prog) programm_senden(x.ext, t, aus);
  s.prog = p;
  for (int k = 0; k < 8; ++k) {
    const float projekt = benannt(x, k);
    if (projekt != s.projekt[k]) {   // the project was changed (a knob, an undo): that is the newest word, a running lane speaks again at once
      s.projekt[k] = projekt;
      if (projekt >= 0.0f) s.lane[k] = -1.0f;
    }
    const float v = s.lane[k] >= 0.0f ? s.lane[k] : projekt;
    if (v < 0.0f) continue;
    const uint8_t wert = sieben(v);
    if (alles || s.soll[k] != wert) cc_senden(x.ext.kanal - 1, x.ext.cc[k], wert, t, aus);
    s.soll[k] = wert;
  }
}

void ArrExternSenke::zyklus_ende(const Karte& k, int64_t s0, int n, MidiAus& aus) noexcept {
  if (s0 < letzter_s0_) {   // the time axis jumped (/k/set/neu): what was queued belongs to the old one, what sounds ends
    n_ = 0;
    for (int i = 0; i < ARR_SPUREN; ++i) spur_aus(i, 0, aus);
    vergessen();
  }
  letzter_s0_ = s0;
  if (schluss_.load(std::memory_order_acquire)) {   // the core is ending: off with everything that sounds, and nothing new, however often the callback still runs
    n_ = 0;
    for (int i = 0; i < ARR_SPUREN; ++i) spur_aus(i, 0, aus);
    return;
  }
  const ArrSnapshot* snap = arr_.snapshot();
  const int64_t lead = *lead_;
  const auto mein = [&](int spur) -> const ArrSpur* {
    if (!snap) return nullptr;
    const ArrSpur& x = snap->platz(spur);
    return x.ext.an && x.ext.port == port_ ? &x : nullptr;
  };

  // 1) tracks: one that falls silent ends its notes `lead` early (so the sound ends with the mute), one that starts to be heard sends program and knobs ahead of its notes
  for (int i = 0; i < ARR_SPUREN; ++i) {
    const ArrSpur* x = mein(i);
    if (!x) {   // not (or no longer) a track of this cable: whatever it still sounds here ends, whoever gets its offs now
      if ((sp_[i].an[0] | sp_[i].an[1]) != 0) spur_aus(i, 0, aus);
      sp_[i].gehoert = false;
      continue;
    }
    const int64_t jetzt = s0 + n + lead - x->ext.versatz;
    if ((sp_[i].an[0] | sp_[i].an[1]) != 0 && arr_.ext_stumm(i, k, jetzt)) spur_aus(i, 0, aus);
    const bool gehoert = !arr_.ext_stumm(i, k, jetzt + ARR_EXT_AHEAD);
    if (gehoert) knoepfe_senden(i, !sp_[i].gehoert, 0, aus);   // all on the way in, afterwards only what the project or a lane changed
    sp_[i].gehoert = gehoert;
  }

  // 2) the queue: what is due in this cycle, in the order of its send sample (stable: offs queued before ons stay before them)
  struct Faellig { int64_t t; int i; };
  Faellig f[ARR_EXT_QUEUE];
  int nf = 0;
  for (int i = 0; i < n_; ++i) {
    const Ev& e = q_[i];
    const ArrSpur* x = mein(e.spur);
    int64_t t = e.ziel - lead + (x ? x->ext.versatz : 0);
    if (t < s0 && e.ziel >= s0 && e.ziel < s0 + n) t = e.ziel;   // a key played now: it keeps its place in the cycle
    if (t < s0 + n) f[nf++] = Faellig{std::max(t, s0), i};
  }
  for (int i = 1; i < nf; ++i)
    for (int j = i; j > 0 && f[j].t < f[j - 1].t; --j) std::swap(f[j], f[j - 1]);
  for (int j = 0; j < nf; ++j) {
    Ev& e = q_[f[j].i];
    const uint32_t t = static_cast<uint32_t>(f[j].t - s0);
    const ArrSpur* x = mein(e.spur);
    switch (e.art) {
      case Art::aus: ton_aus(e.spur, e.a, t, aus); break;
      case Art::weg: spur_aus(e.spur, t, aus); break;
      case Art::alle_aus:
        spur_aus(e.spur, t, aus);
        if (x) aus.schreibe(t, static_cast<uint8_t>(0xB0 | (x->ext.kanal - 1)), 123, 0);
        break;
      case Art::an: {
        if (!x || arr_.ext_stumm(e.spur, k, e.ziel)) break;
        ton_aus(e.spur, e.a, t, aus);   // the same pitch of this track again: ends first
        const uint8_t kanal = static_cast<uint8_t>(x->ext.kanal - 1);
        const uint8_t ton = static_cast<uint8_t>(std::clamp(e.a + x->ext.transpose, 0, 127));
        if (zahl_[kanal][ton] > 0) aus.schreibe(t, static_cast<uint8_t>(0x80 | kanal), ton, 0);
        aus.schreibe(t, static_cast<uint8_t>(0x90 | kanal), ton, std::clamp<uint8_t>(e.b, 1, 127));
        ++zahl_[kanal][ton];
        sp_[e.spur].an[e.a >> 6] |= uint64_t{1} << (e.a & 63);
        wo_[e.spur][e.a] = An{kanal, ton};
        break;
      }
      case Art::cc:
        if (x) cc_senden(x->ext.kanal - 1, x->ext.cc[e.a], e.b, t, aus);
        break;
      case Art::bend:
        if (x) aus.schreibe(t, static_cast<uint8_t>(0xE0 | (x->ext.kanal - 1)), e.a, e.b);
        break;
      case Art::mod:
        if (x) aus.schreibe(t, static_cast<uint8_t>(0xB0 | (x->ext.kanal - 1)), 1, e.a);
        break;
      case Art::start:   // the transport starts: the knobs are told again, the values of the lanes of the run before are gone. The program is not repeated: it
        if (!x) break;   // would arrive with the first note, and an instrument that loads a sound then swallows the downbeat
        for (int c = 0; c < 8; ++c)
          if (x->ext.cc[c] >= 0) cc_[x->ext.kanal - 1][x->ext.cc[c]] = -1;
        for (float& v : sp_[e.spur].lane) v = -1.0f;
        if (!arr_.ext_stumm(e.spur, k, e.ziel)) knoepfe_senden(e.spur, true, t, aus);
        break;
    }
    e.spur = -1;   // done
  }
  int w = 0;
  for (int i = 0; i < n_; ++i)
    if (q_[i].spur >= 0) q_[w++] = q_[i];
  n_ = w;
}

}  // namespace cdj
