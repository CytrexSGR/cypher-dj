#include "cypherdj/kit.h"

#include <atomic>
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <fstream>
#include <nlohmann/json.hpp>
#include <string>
#include <unordered_map>

namespace cdj {

namespace {

bool datei_name_ok(const std::string& d) {  // nur ein Name im Kit-Ordner, Endung .f32
  if (d.size() < 5 || d.size() > 64 || d.find('/') != std::string::npos || d.find("..") != std::string::npos) return false;
  return d.compare(d.size() - 4, 4, ".f32") == 0;
}

// 8E-4d: the per-sound keys that exist only in schema 2
constexpr const char* SCHEMA2_SCHLUESSEL[] = {"halbton", "start", "ende", "attack_ms", "release_ms", "halten", "choke", "tasten"};

// Rack plan W2-B (schema 3): the keys that exist only there. The pad keys are the rows of KIT_PARAM_FELDER (kit_param.h, the one table), the
// humanize keys are KIT_HUMANIZE_FELDER (sound level and kit level), `gruppen` is kit level. `fassung_von` is NOT here: a frozen version
// keeps the schema of its source and carries the key at every schema (ADR 024 amendment, "As built (W1-C)"), so it is tolerated like any
// unknown key.
constexpr const char* SCHEMA3_KIT_SCHLUESSEL[] = {"gruppen", "humanize_ms", "humanize_vel"};

std::string zahl_text(double v) {
  char b[40];
  std::snprintf(b, sizeof b, "%g", v);
  return b;
}

float* param_feld(KitKlangParam& p, int i) {   // the float member of a KP_ZAHL row
  switch (i) {
    case KP_PAN: return &p.pan;
    case KP_CUTOFF: return &p.cutoff;
    case KP_RESONANCE: return &p.resonance;
    case KP_HCUTOFF: return &p.hcutoff;
    case KP_HRESONANCE: return &p.hresonance;
    case KP_BANDF: return &p.bandf;
    case KP_BANDQ: return &p.bandq;
    case KP_LPENV: return &p.lpenv;
    case KP_LPATTACK: return &p.lpattack;
    case KP_LPDECAY: return &p.lpdecay;
    case KP_LPSUSTAIN: return &p.lpsustain;
    case KP_LPRELEASE: return &p.lprelease;
    case KP_SHAPE: return &p.shape;
    case KP_DISTORT: return &p.distort;
    case KP_CRUSH: return &p.crush;
    case KP_COARSE: return &p.coarse;
    case KP_DECAY: return &p.decay;
    case KP_SUSTAIN: return &p.sustain;
    case KP_ROOM: return &p.room;
    case KP_DELAY: return &p.delay;
    case KP_GAIN: return &p.gain;
    case KP_ACCELERATE: return &p.accelerate;
    case KP_LOOP_BEGIN: return &p.loop_begin;
    case KP_LOOP_END: return &p.loop_end;
    case KP_NUDGE: return &p.nudge;
    default: return nullptr;
  }
}

// A number of the table row (KitParamFeld) from `v`; "" or the reason ("<key> ist keine Zahl", "<key> liegt ausserhalb <min>..<max>"), *wert on success.
std::string lese_zahl(const nlohmann::json& v, const KitParamFeld& f, double* wert) {
  if (!v.is_number()) return std::string(f.schluessel) + " ist keine Zahl";
  const double d = v.get<double>();
  if (!(d >= f.min && d <= f.max)) return std::string(f.schluessel) + " liegt ausserhalb " + zahl_text(f.min) + ".." + zahl_text(f.max);
  *wert = d;
  return "";
}

// The schema 3 keys of one sound (pad defaults, humanize). "" or the reason without the "note N (name): " prefix. `schema` is the file's.
// The checks that need the whole sound (loop needs halten, the loop fractions against the window) run here too: start, ende and halten are read.
std::string lese_klang_param(const nlohmann::json& k, int schema, KitKlang& kl) {
  for (const KitParamFeld& f : KIT_PARAM_FELDER)
    if (k.contains(f.schluessel) && schema < 3) return std::string(f.schluessel) + " gibt es erst in schema 3";
  for (const KitParamFeld& f : KIT_HUMANIZE_FELDER)
    if (k.contains(f.schluessel) && schema < 3) return std::string(f.schluessel) + " gibt es erst in schema 3";
  if (schema < 3) return "";
  KitKlangParam& p = kl.param;
  double loop_b = 0.0, loop_e = 1.0;   // the file's own values (not rounded to float) for the window check below
  for (int i = 0; i < KP_ANZAHL; ++i) {
    const KitParamFeld& f = KIT_PARAM_FELDER[i];
    if (!k.contains(f.schluessel)) continue;
    const nlohmann::json& v = k[f.schluessel];
    if (f.art == KP_SCHALTER) {
      if (!v.is_boolean()) return std::string(f.schluessel) + " ist kein bool";
      p.loop = v.get<bool>();   // the only switch row is loop
    } else if (f.art == KP_WAHL) {
      static constexpr const char* NAMEN[3] = {"12db", "ladder", "24db"};
      int idx = -1;
      if (v.is_string())
        for (int n = 0; n < 3; ++n)
          if (v.get<std::string>() == NAMEN[n]) idx = n;
      if (idx < 0) return std::string(f.schluessel) + " ist nicht \"12db\", \"ladder\" oder \"24db\"";
      p.ftype = static_cast<uint8_t>(idx);
    } else {
      double d = 0.0;
      const std::string e = lese_zahl(v, f, &d);
      if (!e.empty()) return e;
      *param_feld(p, i) = static_cast<float>(d);
      if (i == KP_LOOP_BEGIN) loop_b = d;
      if (i == KP_LOOP_END) loop_e = d;
    }
    p.gesetzt |= 1u << i;
  }
  for (const KitParamFeld& f : KIT_HUMANIZE_FELDER) {   // generator side: range checked, not stored
    double d = 0.0;
    if (k.contains(f.schluessel)) {
      const std::string e = lese_zahl(k[f.schluessel], f, &d);
      if (!e.empty()) return e;
    }
  }
  if (p.loop && (p.gesetzt & (1u << KP_LOOP)) && !kl.halten) return "loop braucht halten (ohne Halten endet die Schleife nie)";
  const uint32_t grenzen = (1u << KP_LOOP_BEGIN) | (1u << KP_LOOP_END);
  if (p.gesetzt & grenzen) {
    // fractions of the whole buffer, clamped into the pad window; a key that is not in the file takes the table default for the check only
    const double fa = static_cast<double>(kl.start) / static_cast<double>(kl.frames), fe = static_cast<double>(kl.ende) / static_cast<double>(kl.frames);
    const double b = std::clamp(loop_b, fa, fe), e = std::clamp(loop_e, fa, fe);
    if (!((e - b) * static_cast<double>(kl.frames) >= 1.0))
      return "loop_begin und loop_end liegen nach der Begrenzung auf das Pad-Fenster [" + std::to_string(kl.start) + ", " + std::to_string(kl.ende) +
             ") nicht mindestens einen Frame auseinander";
    if (p.gesetzt & (1u << KP_LOOP_BEGIN)) p.loop_begin = static_cast<float>(b);
    if (p.gesetzt & (1u << KP_LOOP_END)) p.loop_end = static_cast<float>(e);
  }
  return "";
}

// kit.json `gruppen` (schema 3, kit level) into kit.gruppen; "" or the reason. The members must be sounds of this kit (note 0..127).
std::string lese_gruppen(const nlohmann::json& g, Kit& kit) {
  if (!g.is_array()) return "gruppen ist keine Liste";
  if (g.size() > static_cast<size_t>(KIT_GRUPPEN_MAX)) return "gruppen hat mehr als " + std::to_string(KIT_GRUPPEN_MAX) + " Eintraege";
  bool belegt[KIT_NOTEN] = {};
  for (size_t i = 0; i < g.size(); ++i) {
    const nlohmann::json& e = g[i];
    const std::string vor = "gruppen[" + std::to_string(i) + "]: ";
    if (!e.is_object()) return vor + "ist kein Objekt";
    KitGruppe& z = kit.gruppen[i];
    z = KitGruppe();
    const std::string art = e.contains("art") && e["art"].is_string() ? e["art"].get<std::string>() : "";
    if (art == "rr") z.art = KG_RR;
    else if (art == "zufall") z.art = KG_ZUFALL;
    else if (art == "schichten") z.art = KG_SCHICHTEN;
    else return vor + "art fehlt oder ist nicht rr, zufall oder schichten";
    if (!e.contains("noten") || !e["noten"].is_array()) return vor + "noten fehlt oder ist keine Liste";
    const nlohmann::json& n = e["noten"];
    if (n.size() < 2 || n.size() > static_cast<size_t>(KIT_GRUPPE_NOTEN_MAX))
      return vor + "noten braucht 2 bis " + std::to_string(KIT_GRUPPE_NOTEN_MAX) + " Eintraege (hat " + std::to_string(n.size()) + ")";
    for (size_t j = 0; j < n.size(); ++j) {
      if (!n[j].is_number_integer()) return vor + "noten[" + std::to_string(j) + "] ist keine ganze Zahl";
      const int64_t note = n[j].get<int64_t>();
      if (note < 0 || note >= KIT_NOTEN) return vor + "note " + std::to_string(note) + " ausserhalb 0..127";
      if (kit.klang[note].frames <= 0) return vor + "note " + std::to_string(note) + " hat keinen Klang";
      if (belegt[note]) return vor + "note " + std::to_string(note) + " doppelt (eine Note gehoert zu hoechstens einer Gruppe)";
      belegt[note] = true;
      z.noten[j] = static_cast<int16_t>(note);
    }
    z.n_noten = static_cast<uint8_t>(n.size());
    const bool hat_schwellen = e.contains("schwellen") && !(e["schwellen"].is_array() && e["schwellen"].empty());
    if (z.art != KG_SCHICHTEN) {
      if (hat_schwellen) return vor + "schwellen gehoert nur zu schichten";
      continue;
    }
    if (!hat_schwellen || !e["schwellen"].is_array() || e["schwellen"].size() > static_cast<size_t>(KIT_SCHICHTEN_MAX - 1))
      return vor + "schwellen braucht 1 bis " + std::to_string(KIT_SCHICHTEN_MAX - 1) + " Zahlen";
    const nlohmann::json& sw = e["schwellen"];
    double davor = 0.0;
    for (size_t j = 0; j < sw.size(); ++j) {
      const double v = sw[j].is_number() ? sw[j].get<double>() : -1.0;
      if (!(v > davor && v < 1.0)) return vor + "schwellen[" + std::to_string(j) + "] ist keine Zahl oder nicht aufsteigend in (0, 1)";
      z.schwellen[j] = static_cast<float>(v);
      davor = v;
    }
    z.n_schwellen = static_cast<uint8_t>(sw.size());
    const size_t schichten = sw.size() + 1;
    if (n.size() % schichten != 0)
      return vor + "noten (" + std::to_string(n.size()) + ") nicht teilbar durch die Zahl der Schichten (" + std::to_string(schichten) + ")";
  }
  kit.n_gruppen = static_cast<int>(g.size());
  return "";
}

// Rack plan W3-A: the implicit round robin of a kit without a `gruppen` key. One `rr` group per bank "<s>" that has the sounds "<s>:0" and "<s>:1" at least
// (the variants run 0, 1, 2, ... without a gap, at most KIT_GRUPPE_NOTEN_MAX of them): the head is "<s>:0", the note a pattern means by s("hh") without `n`.
// Groups come in the order of their head note. Into kit.implizit, apart from kit.gruppen, so the schema 3 data of the file stay as read.
void implizite_gruppen(Kit& kit) {
  kit.n_implizit = 0;
  std::unordered_map<std::string, int> note_von;
  for (int n = 0; n < KIT_NOTEN; ++n)
    if (kit.klang[n].frames > 0 && !kit.klang[n].name.empty()) note_von.emplace(kit.klang[n].name, n);
  for (int n = 0; n < KIT_NOTEN && kit.n_implizit < KIT_GRUPPEN_MAX; ++n) {
    const KitKlang& kl = kit.klang[n];
    const size_t dp = kl.name.rfind(':');
    if (kl.frames <= 0 || dp == std::string::npos || kl.name.compare(dp, std::string::npos, ":0") != 0) continue;   // not a "<s>:0"
    const std::string bank = kl.name.substr(0, dp);
    KitGruppe g;
    g.art = KG_RR;
    for (int v = 0; v < KIT_GRUPPE_NOTEN_MAX; ++v) {
      const auto it = note_von.find(bank + ":" + std::to_string(v));
      if (it == note_von.end()) break;
      g.noten[g.n_noten++] = static_cast<int16_t>(it->second);
    }
    if (g.n_noten >= 2) kit.implizit[kit.n_implizit++] = g;
  }
}

std::atomic<uint64_t> g_generation{0};   // Kit::generation: the next number (loaders run in the net thread, tests in several; never in the callback)

std::unique_ptr<Kit> lade_kit_innen(const std::string& ordner, std::string* fehler, KitDatenQuelle* quelle) {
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
  if (!j.is_object() || !j.contains("schema") || (j["schema"] != 1 && j["schema"] != 2 && j["schema"] != 3)) return fail("schema ist nicht 1, 2 oder 3");
  const int schema = j["schema"] == 3 ? 3 : j["schema"] == 2 ? 2 : 1;
  const bool schema2 = schema >= 2;   // 8E-4d: the per-sound keys of schema 2 (ADR 024 amendment); schema 3 includes them
  // Rack W2-B: the kit level keys of schema 3 are refused by name below it, range checked in it (humanize is generator side, not stored)
  for (const char* key : SCHEMA3_KIT_SCHLUESSEL)
    if (j.contains(key) && schema < 3) return fail(std::string(key) + " gibt es erst in schema 3");
  for (const KitParamFeld& f : KIT_HUMANIZE_FELDER) {
    double d = 0.0;
    if (j.contains(f.schluessel)) {
      const std::string e = lese_zahl(j[f.schluessel], f, &d);
      if (!e.empty()) return fail(e);
    }
  }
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
  kit->generation = ++g_generation;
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
    if (quelle) {   // stream kit: shared buffer from the cache (gain applied and checked there), no read here
      std::string grund;
      kl.geteilt = quelle->hole(ordner + "/" + datei, datei, frames, gain_db, &grund);
      if (!kl.geteilt) return fail(grund);
    } else {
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
    }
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
      const std::string e = lese_klang_param(k, schema, kl);   // schema 3: needs start, ende and halten from above
      if (!e.empty()) return fail(wer + e);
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
      z.quelle = static_cast<int16_t>(note);
      z.folge = static_cast<float>(t - note);
    }
  }
  if (j.contains("gruppen")) {   // schema 3 only (refused above otherwise); needs every sound, so after the loop
    const std::string e = lese_gruppen(j["gruppen"], *kit);
    if (!e.empty()) return fail(e);
    kit->gruppen_explizit = 1;
  } else {
    implizite_gruppen(*kit);   // W3-A: no key, the implicit round robin of the banks (the opt-out is "gruppen": [])
  }
  return kit;
}

std::unique_ptr<Kit> lade_kits_innen(const std::string& ordner_a, const std::string& ordner_b, std::string* fehler, KitDatenQuelle* quelle) {
  std::unique_ptr<Kit> a = lade_kit_innen(ordner_a, fehler, quelle);
  if (!a) return a;
  std::ifstream probe(ordner_b + "/kit.json");
  if (!probe) return a;  // b gibt es noch nicht
  std::unique_ptr<Kit> b = lade_kit_innen(ordner_b, fehler, quelle);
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
  if (a->n_gruppen + b->n_gruppen > KIT_GRUPPEN_MAX) {   // cannot happen (a kit folder has 128 notes, a group two at least), kept as a guard
    if (fehler) *fehler = ordner_b + "/kit.json: gruppen von a und b zusammen mehr als " + std::to_string(KIT_GRUPPEN_MAX);
    return nullptr;
  }
  for (int i = 0; i < b->n_gruppen; ++i) {   // the groups of b sit on the notes of b, which moved to KIT_NOTEN + note
    KitGruppe g = b->gruppen[i];
    for (int m = 0; m < g.n_noten; ++m) g.noten[m] = static_cast<int16_t>(g.noten[m] + KIT_NOTEN);
    a->gruppen[a->n_gruppen++] = g;
  }
  a->gruppen_explizit = static_cast<uint8_t>((a->gruppen_explizit & 1) | ((b->gruppen_explizit & 1) << 1));
  for (int i = 0; i < b->n_implizit && a->n_implizit < KIT_GRUPPEN_MAX; ++i) {   // the implicit groups of b move with its notes (a kit half has at most 64: they fit)
    KitGruppe g = b->implizit[i];
    for (int m = 0; m < g.n_noten; ++m) g.noten[m] = static_cast<int16_t>(g.noten[m] + KIT_NOTEN);
    a->implizit[a->n_implizit++] = g;
  }
  a->name += "+" + b->name;
  a->generation = ++g_generation;
  return a;
}

}  // namespace

std::unique_ptr<Kit> lade_kit(const std::string& ordner, std::string* fehler) { return lade_kit_innen(ordner, fehler, nullptr); }

std::unique_ptr<Kit> lade_kit_strom(const std::string& ordner, std::string* fehler, KitDatenQuelle* quelle) {
  return lade_kit_innen(ordner, fehler, quelle);
}

std::unique_ptr<Kit> lade_kits(const std::string& ordner_a, const std::string& ordner_b, std::string* fehler) {
  return lade_kits_innen(ordner_a, ordner_b, fehler, nullptr);
}

std::unique_ptr<Kit> lade_kits_strom(const std::string& ordner_a, const std::string& ordner_b, std::string* fehler, KitDatenQuelle* quelle) {
  return lade_kits_innen(ordner_a, ordner_b, fehler, quelle);
}

}  // namespace cdj
