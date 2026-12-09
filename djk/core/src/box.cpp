// Crate list (rollslip task 19): parse and check kiste.json in the net thread. The callback side (selection, load request) is core_box.cpp.
#include "cypherdj/box.h"

#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <memory>
#include <sstream>

#include <nlohmann/json.hpp>

#include "cypherdj/rendition.h"

namespace cdj {

namespace {

using json = nlohmann::json;

void melde_fehler(char* fehler, size_t n, const char* text, int eintrag = -1) {
  if (!fehler || n == 0) return;
  if (eintrag >= 0) std::snprintf(fehler, n, "eintraege[%d]: %s", eintrag, text);
  else std::snprintf(fehler, n, "%s", text);
}

// camelot pattern of defs.schema.json: ^(1[0-2]|[1-9])[AB]$
bool camelot_ok(const std::string& s) {
  if (s.size() < 2 || s.size() > 3) return false;
  const char buchstabe = s.back();
  if (buchstabe != 'A' && buchstabe != 'B') return false;
  const std::string zahl = s.substr(0, s.size() - 1);
  return zahl == "10" || zahl == "11" || zahl == "12" || (zahl.size() == 1 && zahl[0] >= '1' && zahl[0] <= '9');
}

bool zahl_ab(const json& o, const char* name, double min, bool min_ausschliessend) {
  if (!o.contains(name) || !o.at(name).is_number()) return false;
  const double x = o.at(name).get<double>();
  return std::isfinite(x) && (min_ausschliessend ? x > min : x >= min);
}

bool wahr_falsch(const json& o, const char* name) { return o.contains(name) && o.at(name).is_boolean(); }

// One entry against the schema; the text names the broken field.
const char* pruefe_eintrag(const json& e) {
  if (!e.is_object()) return "kein Objekt";
  if (!e.contains("material_id") || !e.at("material_id").is_string() || !material_id_gueltig(e.at("material_id").get<std::string>().c_str()))
    return "material_id";
  if (!e.contains("titel") || !e.at("titel").is_string()) return "titel";
  if (!zahl_ab(e, "quelle_bpm", 0.0, true)) return "quelle_bpm";
  if (!e.contains("fassungen") || !e.at("fassungen").is_array() || e.at("fassungen").empty()) return "fassungen";
  for (const json& f : e.at("fassungen")) {
    if (!f.is_object() || !zahl_ab(f, "basis_bpm", 0.0, true)) return "fassungen.basis_bpm";
    if (!f.contains("fassung") || !f.at("fassung").is_number_integer() || f.at("fassung").get<int64_t>() < 1) return "fassungen.fassung";
    if (!wahr_falsch(f, "stems")) return "fassungen.stems";
  }
  if (!zahl_ab(e, "dauer_beats", 0.0, false)) return "dauer_beats";
  if (!zahl_ab(e, "lufs", -1e9, false)) return "lufs";
  if (!e.contains("camelot") || !e.at("camelot").is_string() || !camelot_ok(e.at("camelot").get<std::string>())) return "camelot";
  if (!wahr_falsch(e, "tore_ok")) return "tore_ok";
  if (!wahr_falsch(e, "nur_fuer_andreas")) return "nur_fuer_andreas";
  return nullptr;
}

}  // namespace

KisteListe* KisteListe::aus_text(const std::string& text, double set_basis_bpm, char* fehler, size_t fehler_n) {
  json j = json::parse(text, nullptr, false);
  if (j.is_discarded() || !j.is_object()) {
    melde_fehler(fehler, fehler_n, "kein JSON-Objekt");
    return nullptr;
  }
  if (!j.contains("version") || !j.at("version").is_number_integer() || j.at("version").get<int64_t>() != 1) {
    melde_fehler(fehler, fehler_n, "version");
    return nullptr;
  }
  if (!j.contains("geaendert_sample") || !j.at("geaendert_sample").is_number_integer()) {
    melde_fehler(fehler, fehler_n, "geaendert_sample");
    return nullptr;
  }
  if (!j.contains("eintraege") || !j.at("eintraege").is_array()) {
    melde_fehler(fehler, fehler_n, "eintraege");
    return nullptr;
  }
  const json& liste = j.at("eintraege");
  if (liste.size() > static_cast<size_t>(KISTE_MAX)) {
    melde_fehler(fehler, fehler_n, "mehr als 256 Eintraege");
    return nullptr;
  }
  auto neu = std::make_unique<KisteListe>();
  const long basis_milli = std::lround(set_basis_bpm * 1000.0);
  int i = 0;
  for (const json& e : liste) {
    if (const char* grund = pruefe_eintrag(e)) {
      melde_fehler(fehler, fehler_n, grund, i);
      return nullptr;
    }
    const json* beste = nullptr;
    for (const json& f : e.at("fassungen"))
      if (std::lround(f.at("basis_bpm").get<double>() * 1000.0) == basis_milli &&
          (!beste || f.at("fassung").get<int64_t>() > beste->at("fassung").get<int64_t>()))
        beste = &f;
    if (beste) {
      KisteEintrag& x = neu->e_[neu->n_++];
      std::memset(&x, 0, sizeof x);
      const std::string mid = e.at("material_id").get<std::string>();
      std::memcpy(x.material_id, mid.c_str(), mid.size() + 1);
      x.basis_bpm = beste->at("basis_bpm").get<double>();
      x.fassung = static_cast<int32_t>(std::min<int64_t>(beste->at("fassung").get<int64_t>(), 2147483647));
      x.mit_stems = beste->at("stems").get<bool>() ? 1 : 0;
      x.datei_index = i;
    }
    ++i;
  }
  return neu.release();
}

KisteListe* KisteListe::aus_datei(const char* pfad, double set_basis_bpm, char* fehler, size_t fehler_n) {
  std::ifstream f(pfad, std::ios::binary);
  if (!f) {
    melde_fehler(fehler, fehler_n, "Datei nicht lesbar");
    return nullptr;
  }
  std::ostringstream s;
  s << f.rdbuf();
  return aus_text(s.str(), set_basis_bpm, fehler, fehler_n);
}

}  // namespace cdj
