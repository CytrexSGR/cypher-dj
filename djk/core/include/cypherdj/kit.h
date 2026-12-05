// Plan 2026-09-27 (ADR 024): Kit für den Erzeuger im Kern. Klänge als Stereo float32 verschränkt, 48 kHz, je Note
// (0..127) höchstens einer. Geladen und geprüft im Nicht-Echtzeit-Faden (Netz); der Callback liest nur.
#pragma once

#include <algorithm>
#include <cmath>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace cdj {

constexpr int KIT_NOTEN = 128;               // Noten je kit.json (0..127)
constexpr int KIT_KLAENGE = 2 * KIT_NOTEN;   // F08 (Glanz 2.4.2): kit:<a>+<b> legt b auf KIT_NOTEN + note
constexpr int64_t KIT_MAX_FRAMES = 2880000;        // 60 s bei 48 kHz je Klang (23 MB); Ladezeit-Pruefung, der Callback liest nur
constexpr int64_t KIT_MAX_BYTES = 256LL << 20;     // je Kit
constexpr double KIT_GAIN_MIN_DB = -24.0;          // kit-level key gain_db (kit.json, top level, both schemas): range, default 0
constexpr double KIT_GAIN_MAX_DB = 12.0;

struct KitKlang {
  std::string name;          // Strudel-Name "<s>:<n>", z. B. "bd:0"
  int64_t frames = 0;        // 0: Note ohne Klang
  std::vector<float> daten;  // 2 · frames Werte, L R verschränkt
  bool duck = false;         // K2: Strudel-Name bd oder bd:<n> startet den Sidechain-Duck
  // 8E-4d (schema 2, ADR 024 amendment): static sound parameters, neutral defaults (a schema 1 sound plays as before)
  double halbton = 0.0;      // semitones, -48..48 (varispeed: the rate is 2^(halbton/12))
  int64_t start = 0;         // window [start, ende) in frames; ende = frames for a loaded sound
  int64_t ende = 0;
  float attack_ms = 0.0f;    // 0..2000
  float release_ms = 0.0f;   // 0..10000
  bool halten = false;       // gate: the sound holds until the note off and releases then
  int choke = 0;             // choke group 1..255, 0: none
  int tasten_lo = -1, tasten_hi = -1;   // key-follow range [lo, hi] around the note (schema 2 "tasten"), -1: none
  int16_t quelle = -1;       // key-follow alias: index of the sound in klang[] it plays (frames stays 0), -1: own sound
  float folge = 0.0f;        // key-follow alias: semitones against the source note
};

struct Kit {
  std::string name;
  std::string ordner;
  int n = 0;                 // Zahl der belegten Noten
  KitKlang klang[KIT_KLAENGE];
  bool hat_halten = false;   // some sound holds (halten): only then the arrangement sink queues note offs
  double gain_db = 0.0;      // the kit-level key gain_db of kit.json, already applied to every sound's data by lade_kit (0: data untouched)
};

// 8E-4d: per-event overrides of the static sound parameters (live Erzeuger streams, T2); the defaults are neutral.
struct KitEvParam {
  double begin = 0.0, end = 1.0;   // fractions of the static window [start, ende)
  double halbton = 0.0;            // added to the static semitones and the key-follow
  double speed = 1.0;              // multiplies the rate; < 0 plays reversed, 0 plays nothing
  double rate_basis = 1.0;         // base rate (laenge_beats, computed by the caller from its tempo map)
  float attack_ms = -1.0f, release_ms = -1.0f;   // < 0: from the sound
  int halten = -1;                 // < 0: from the sound, else 0/1
  int cut = -1;                    // < 0: the sound's choke group, else the group (0 none)
};

constexpr double KIT_RATE_MIN = 1.0 / 16.0;   // |rate| clamp, like the sampler (INTERFACES sampler A1) and SCRUB_RATE_MAX
constexpr double KIT_RATE_MAX = 8.0;
constexpr int KIT_HALT_AUS_MIN = 240;         // with halten the release lasts at least 5 ms (no click at the note off)

// What one onset plays: the resolved sound (an alias points at its source), the window, the rate and the envelope in output samples.
struct KitEinsatz {
  const KitKlang* klang = nullptr;   // the sound whose data play (the source of an alias)
  int64_t a = 0, b = 0;              // window [a, b) in frames of klang
  double rate = 1.0;                 // signed, |rate| in [KIT_RATE_MIN, KIT_RATE_MAX]
  int att = 0, rel = 0;              // attack and release in output samples (48 kHz)
  bool halten = false;
  int gruppe = 0;                    // choke group, 0 none
};

// Resolves the note ton of the Kit with the event overrides ev. false: no sound (no sound on the note, empty window, speed 0).
// Inline and allocation-free: it runs in the callback (the arrangement sink is compiled without kit.cpp in many test targets).
inline bool kit_einsatz(const Kit& kit, int ton, const KitEvParam& ev, KitEinsatz* z) noexcept {
  if (ton < 0 || ton >= KIT_KLAENGE) return false;
  const KitKlang* k = &kit.klang[ton];
  double halb = ev.halbton;
  if (k->quelle >= 0 && k->quelle < KIT_KLAENGE) {
    halb += k->folge;
    k = &kit.klang[k->quelle];
  }
  if (k->frames <= 0 || k->daten.size() < static_cast<size_t>(k->frames) * 2) return false;
  const int64_t s = std::clamp<int64_t>(k->start, 0, k->frames);
  const int64_t e = k->ende > s && k->ende <= k->frames ? k->ende : k->frames;
  const double b0 = std::clamp(ev.begin, 0.0, 1.0), b1 = std::clamp(ev.end, 0.0, 1.0);
  const int64_t a = s + static_cast<int64_t>(std::floor(b0 * static_cast<double>(e - s)));
  const int64_t b = s + static_cast<int64_t>(std::floor(b1 * static_cast<double>(e - s)));
  if (b <= a) return false;
  halb += k->halbton;
  double r = ev.speed * ev.rate_basis;
  if (halb != 0.0) r *= std::exp2(halb / 12.0);
  if (!(r != 0.0) || !std::isfinite(r)) return false;   // speed 0 (or NaN) plays nothing
  const double m = std::clamp(std::fabs(r), KIT_RATE_MIN, KIT_RATE_MAX);
  z->klang = k;
  z->a = a;
  z->b = b;
  z->rate = r < 0.0 ? -m : m;
  const float att = ev.attack_ms >= 0.0f ? ev.attack_ms : k->attack_ms;
  const float rel = ev.release_ms >= 0.0f ? ev.release_ms : k->release_ms;
  z->att = static_cast<int>(std::lround(static_cast<double>(att) * 48.0));
  z->rel = static_cast<int>(std::lround(static_cast<double>(rel) * 48.0));
  z->halten = ev.halten >= 0 ? ev.halten != 0 : k->halten;
  z->gruppe = ev.cut >= 0 ? ev.cut : k->choke;
  return true;
}

// Liest <ordner>/kit.json und die .f32 daneben. Fehler: nullptr, *fehler nennt Datei und Grund.
std::unique_ptr<Kit> lade_kit(const std::string& ordner, std::string* fehler);

// MVP 2 Scheibe 3 (E2, §4.8 kit:<a>+<b>): beide Kits in EINEM Kit, damit ein Muster s("bd rec0") beide spielt:
// a auf seinen Noten, b auf KIT_NOTEN + note (F08: battery 112 + rec 38 Klänge passen nicht in 128). Fehlt
// <ordner_b>/kit.json ganz, gilt nur a. Kaputtes b: nullptr, *fehler nennt den Grund.
std::unique_ptr<Kit> lade_kits(const std::string& ordner_a, const std::string& ordner_b, std::string* fehler);

}  // namespace cdj
