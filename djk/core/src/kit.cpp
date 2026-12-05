#include "cypherdj/kit.h"

#include <cmath>
#include <fstream>
#include <nlohmann/json.hpp>

namespace cdj {

namespace {

bool datei_name_ok(const std::string& d) {  // nur ein Name im Kit-Ordner, Endung .f32
  if (d.size() < 5 || d.size() > 64 || d.find('/') != std::string::npos || d.find("..") != std::string::npos) return false;
  return d.compare(d.size() - 4, 4, ".f32") == 0;
}

// 8E-4d: the per-sound keys that exist only in schema 2
constexpr const char* SCHEMA2_SCHLUESSEL[] = {"halbton", "start", "ende", "attack_ms", "release_ms", "halten", "choke", "tasten"};

}  // namespace

std::unique_ptr<Kit> lade_kit(const std::string& ordner, std::string* fehler) {
  auto fail = [&](const std::string& t) {
    if (fehler) *fehler = ordner + "/kit.json: " + t;
    return std::unique_ptr<Kit>();
  };
  std::ifstream in(ordner + "/kit.json");
  if (!in) return fail("fehlt");
  nlohmann::json j;
  try {
    in >> j;
  } catch (const std::exception& e) {
    return fail(std::string("unlesbar: ") + e.what());
  }
  if (!j.is_object() || !j.contains("schema") || (j["schema"] != 1 && j["schema"] != 2)) return fail("schema ist nicht 1 oder 2");
  const bool schema2 = j["schema"] == 2;   // 8E-4d: the per-sound keys of schema 2 (ADR 024 amendment)
  // Kit level key gain_db (both schemas, optional, -24..12 dB, default 0): applied to every sound once, below, while the data are read
  // (non-realtime; the callback and the bit-for-bit path of the arrangement sink never see it). 0 and absent leave the bytes untouched.
  double gain_db = 0.0;
  if (j.contains("gain_db")) {
    if (!j["gain_db"].is_number() || !(j["gain_db"].get<double>() >= KIT_GAIN_MIN_DB && j["gain_db"].get<double>() <= KIT_GAIN_MAX_DB))
      return fail("gain_db is outside -24..12 or not a number");
    gain_db = j["gain_db"].get<double>();
  }
  const float gain = gain_db == 0.0 ? 1.0f : static_cast<float>(std::pow(10.0, gain_db / 20.0));
  if (!j.contains("klaenge") || !j["klaenge"].is_array()) return fail("klaenge fehlt");
  auto kit = std::make_unique<Kit>();
  kit->name = j.value("name", std::string());
  kit->ordner = ordner;
  kit->gain_db = gain_db;
  int64_t bytes = 0;
  for (const auto& k : j["klaenge"]) {
    if (!k.is_object() || !k.contains("note") || !k["note"].is_number_integer()) return fail("klang ohne ganze note");
    const int note = k["note"].get<int>();
    if (note < 0 || note >= KIT_NOTEN) return fail("note " + std::to_string(note) + " ausserhalb 0..127");
    KitKlang& kl = kit->klang[note];
    if (kl.frames > 0) return fail("note " + std::to_string(note) + " doppelt");
    const std::string datei = k.value("datei", std::string());
    if (!datei_name_ok(datei)) return fail("datei \"" + datei + "\" unzulaessig");
    const int64_t frames = k.value("frames", (int64_t)0);
    if (frames <= 0 || frames > KIT_MAX_FRAMES) return fail(datei + ": frames " + std::to_string(frames));
    bytes += frames * 8;
    if (bytes > KIT_MAX_BYTES) return fail("groesser als " + std::to_string(KIT_MAX_BYTES >> 20) + " MiB");
    std::ifstream f(ordner + "/" + datei, std::ios::binary | std::ios::ate);
    if (!f) return fail(datei + " fehlt");
    if ((int64_t)f.tellg() != frames * 8) return fail(datei + ": Groesse passt nicht zu frames");
    f.seekg(0);
    kl.daten.resize((size_t)frames * 2);
    f.read(reinterpret_cast<char*>(kl.daten.data()), (std::streamsize)(frames * 8));
    for (float x : kl.daten)
      if (!std::isfinite(x)) return fail(datei + ": NaN oder Inf");
    if (gain != 1.0f)
      for (float& x : kl.daten) x *= gain;
    kl.name = k.value("name", datei);
    {   // K2 Task 1.1: Duck-Auslöser aus dem Namen, einmal beim Laden (im Callback kein Stringvergleich)
      const std::string& nm = kl.name;
      const size_t dp = nm.find(':');
      kl.duck = nm.compare(0, dp == std::string::npos ? nm.size() : dp, "bd") == 0;
    }
    kl.frames = frames;
    kl.ende = frames;
    {   // 8E-4d: the static sound parameters; in schema 1 every one of them is refused by name
      const std::string wer = "note " + std::to_string(note) + " (" + kl.name + "): ";
      for (const char* key : SCHEMA2_SCHLUESSEL)
        if (k.contains(key) && !schema2) return fail(wer + key + " gibt es erst in schema 2");
      if (k.contains("halbton")) {
        if (!k["halbton"].is_number() || !(k["halbton"].get<double>() >= -48.0 && k["halbton"].get<double>() <= 48.0))
          return fail(wer + "halbton ausserhalb -48..48");
        kl.halbton = k["halbton"].get<double>();
      }
      if (k.contains("start")) {
        if (!k["start"].is_number_integer() || k["start"].get<int64_t>() < 0) return fail(wer + "start ist keine ganze Zahl >= 0");
        kl.start = k["start"].get<int64_t>();
      }
      if (k.contains("ende")) {
        if (!k["ende"].is_number_integer()) return fail(wer + "ende ist keine ganze Zahl");
        kl.ende = k["ende"].get<int64_t>();
      }
      if (kl.ende > frames) return fail(wer + "ende " + std::to_string(kl.ende) + " > frames " + std::to_string(frames));
      if ((k.contains("start") || k.contains("ende")) && kl.ende - kl.start < 4) return fail(wer + "ende - start < 4 (start " + std::to_string(kl.start) + ", ende " + std::to_string(kl.ende) + ")");
      auto ms = [&](const char* key, double max, float* ziel) {
        if (!k.contains(key)) return true;
        if (!k[key].is_number() || !(k[key].get<double>() >= 0.0 && k[key].get<double>() <= max)) return false;
        *ziel = static_cast<float>(k[key].get<double>());
        return true;
      };
      if (!ms("attack_ms", 2000.0, &kl.attack_ms)) return fail(wer + "attack_ms ausserhalb 0..2000");
      if (!ms("release_ms", 10000.0, &kl.release_ms)) return fail(wer + "release_ms ausserhalb 0..10000");
      if (k.contains("halten")) {
        if (!k["halten"].is_boolean()) return fail(wer + "halten ist kein bool");
        kl.halten = k["halten"].get<bool>();
        kit->hat_halten = kit->hat_halten || kl.halten;
      }
      if (k.contains("choke")) {
        if (!k["choke"].is_number_integer() || k["choke"].get<int64_t>() < 0 || k["choke"].get<int64_t>() > 255) return fail(wer + "choke ausserhalb 0..255");
        kl.choke = k["choke"].get<int>();
      }
      if (k.contains("tasten")) {
        const auto& t = k["tasten"];
        if (!t.is_array() || t.size() != 2 || !t[0].is_number_integer() || !t[1].is_number_integer()) return fail(wer + "tasten ist nicht [lo, hi]");
        const int64_t lo = t[0].get<int64_t>(), hi = t[1].get<int64_t>();
        if (!(lo >= 0 && lo <= note && note <= hi && hi < KIT_NOTEN)) return fail(wer + "tasten [" + std::to_string(lo) + ", " + std::to_string(hi) + "] enthaelt die note nicht oder liegt ausserhalb 0..127");
        kl.tasten_lo = static_cast<int>(lo);
        kl.tasten_hi = static_cast<int>(hi);
      }
    }
    ++kit->n;
  }
  if (kit->n == 0) return fail("keine klaenge");
  // 8E-4d key-follow: every note of a tasten range other than the sound's own note becomes an alias of the sound, at (n - note) semitones.
  // A range that covers another sound's note or overlaps another range is refused, not resolved by priority.
  for (int note = 0; note < KIT_NOTEN; ++note) {
    const KitKlang& q = kit->klang[note];
    if (q.frames <= 0 || q.tasten_lo < 0) continue;
    for (int t = q.tasten_lo; t <= q.tasten_hi; ++t) {
      if (t == note) continue;
      KitKlang& z = kit->klang[t];
      if (z.frames > 0) return fail("tasten von " + q.name + " (note " + std::to_string(note) + ") decken note " + std::to_string(t) + " von " + z.name + " ab");
      if (z.quelle >= 0)
        return fail("tasten von " + q.name + " (note " + std::to_string(note) + ") und " + kit->klang[z.quelle].name + " (note " + std::to_string(z.quelle) + ") ueberlappen auf note " + std::to_string(t));
#ifndef CYPHERDJ_MUTATION_KIT_TASTEN_IGNORIERT
      z.quelle = static_cast<int16_t>(note);
      z.folge = static_cast<float>(t - note);
#endif
    }
  }
  return kit;
}

std::unique_ptr<Kit> lade_kits(const std::string& ordner_a, const std::string& ordner_b, std::string* fehler) {
  std::unique_ptr<Kit> a = lade_kit(ordner_a, fehler);
  if (!a) return a;
  std::ifstream probe(ordner_b + "/kit.json");
  if (!probe) return a;  // b gibt es noch nicht
  std::unique_ptr<Kit> b = lade_kit(ordner_b, fehler);
  if (!b) return b;
  for (int n = 0; n < KIT_NOTEN; ++n) {  // F08: b auf KIT_NOTEN + n, eine Kollision ist ausgeschlossen
    if (b->klang[n].quelle >= 0) {   // 8E-4d: a key-follow alias of b moves with its source
      a->klang[KIT_NOTEN + n] = std::move(b->klang[n]);
      a->klang[KIT_NOTEN + n].quelle = static_cast<int16_t>(a->klang[KIT_NOTEN + n].quelle + KIT_NOTEN);
      continue;
    }
    if (b->klang[n].frames <= 0) continue;
    a->klang[KIT_NOTEN + n] = std::move(b->klang[n]);
    ++a->n;
  }
  a->hat_halten = a->hat_halten || b->hat_halten;
  a->name += "+" + b->name;
  return a;
}

}  // namespace cdj
