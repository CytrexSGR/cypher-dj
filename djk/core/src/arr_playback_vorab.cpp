// Checks done before the track loop of lade_wiedergabe, moved out of arr_playback.cpp without a change of logic: the harmony lane and the counting of the
// playback file's lists (the budgets are checked and the snapshot vectors reserved from these numbers, so that the pointers into them stay valid).
#include "arr_playback_intern.h"

namespace cdj {
namespace wiedergabe_intern {

// Strand 7 task 5.2: the production harmony lane, `harmonie: [[beat, maske], ...]` (only /2..): beats finite, >= 0, strictly ascending; masks integers 1..4095;
// 1..ARR_HARMONIE_MAX entries. Every refusal is `format` and names the entry.
void lese_harmonie(const json& j, bool v2, ArrSnapshot* snap) {
  if (!v2) format("harmonie exists only in cypherdj-arr/2");
  const json& hl = j.at("harmonie");
  if (!hl.is_array()) format("harmonie: not a list");
  if (hl.empty()) format("harmonie: empty list (the key is absent without a lane)");
  if (hl.size() > static_cast<size_t>(ARR_HARMONIE_MAX)) format("harmonie: more than " + std::to_string(ARR_HARMONIE_MAX) + " entries");
  for (size_t hi = 0; hi < hl.size(); ++hi) {
    const json& e = hl[hi];
    const std::string wh = "harmonie[" + std::to_string(hi) + "]";
    if (!e.is_array() || e.size() != 2) format(wh + ": [beat, maske] expected");
    if (!e[0].is_number()) format(wh + ".beat: not a number");
    const double b = e[0].get<double>();
    if (!std::isfinite(b) || b < 0.0) format(wh + ".beat: finite and >= 0 expected");
    if (hi > 0 && !(b > snap->harmonie_beat[hi - 1])) format(wh + ".beat: beats strictly ascending expected");
    if (!e[1].is_number_integer()) format(wh + ".maske: not an integer");
    if (e[1].is_number_unsigned() ? (e[1].get<uint64_t>() < 1u || e[1].get<uint64_t>() > 4095u) : (e[1].get<int64_t>() < 1 || e[1].get<int64_t>() > 4095))
      format(wh + ".maske: outside 1 to 4095");
    snap->harmonie_beat[hi] = b;
    snap->harmonie_maske[hi] = static_cast<uint16_t>(e[1].get<int64_t>());
  }
  snap->n_harmonie = static_cast<int>(hl.size());
}

// Tempo map task 2: the head key `tempo_karte: {"basis_bpm": B, "punkte": [[beat, bpm, rampe_beats?], ...]}` (/2.., not the live container). basis_bpm and every bpm 60..200;
// 1..ARR_TEMPO_KARTE_MAX entries, beats finite, >= 0, strictly ascending; rampe_beats >= 1 (absent: 1, a step); a ramp ends at or before the next entry's beat. Every refusal is
// `format` and names the member (`tempo_karte.punkte[3].bpm`).
void lese_tempo_karte(const json& j, bool v2, bool live, ArrSnapshot* snap) {
  if (!v2) format("tempo_karte exists only in cypherdj-arr/2 and later");
  if (live) format("tempo_karte: not in the live container");
  const json& t = j.at("tempo_karte");
  if (!t.is_object()) format("tempo_karte: not an object");
  if (!t.contains("basis_bpm") || !t.at("basis_bpm").is_number()) format("tempo_karte.basis_bpm: a number expected");
  const double basis = t.at("basis_bpm").get<double>();
  if (!(basis >= 60.0 && basis <= 200.0)) format("tempo_karte.basis_bpm: 60 to 200 expected");
  if (!t.contains("punkte") || !t.at("punkte").is_array()) format("tempo_karte.punkte: a list expected");
  const json& pl = t.at("punkte");
  if (pl.empty()) format("tempo_karte.punkte: empty list (the key is absent without a map)");
  if (pl.size() > static_cast<size_t>(ARR_TEMPO_KARTE_MAX)) format("tempo_karte.punkte: more than " + std::to_string(ARR_TEMPO_KARTE_MAX) + " entries");
  for (size_t i = 0; i < pl.size(); ++i) {
    const json& e = pl[i];
    const std::string w = "tempo_karte.punkte[" + std::to_string(i) + "]";
    if (!e.is_array() || e.size() < 2 || e.size() > 3) format(w + ": [beat, bpm, rampe_beats?] expected");
    if (!e[0].is_number()) format(w + ".beat: not a number");
    const double b = e[0].get<double>();
    if (!std::isfinite(b) || b < 0.0) format(w + ".beat: finite and >= 0 expected");
    if (i > 0 && !(b > snap->tempo_beat[i - 1])) format(w + ".beat: beats strictly ascending expected");
    if (i > 0 && snap->tempo_beat[i - 1] + snap->tempo_rampe[i - 1] > b)
      format("tempo_karte.punkte[" + std::to_string(i - 1) + "].rampe_beats: the ramp reaches into the next entry");
    if (!e[1].is_number()) format(w + ".bpm: not a number");
    const double bpm = e[1].get<double>();
    if (!(bpm >= 60.0 && bpm <= 200.0)) format(w + ".bpm: 60 to 200 expected");
    double rampe = 1.0;
    if (e.size() == 3) {
      if (!e[2].is_number()) format(w + ".rampe_beats: not a number");
      rampe = e[2].get<double>();
      if (!std::isfinite(rampe) || rampe < 1.0) format(w + ".rampe_beats: 1 or more expected");
    }
    snap->tempo_beat[i] = b;
    snap->tempo_bpm[i] = bpm;
    snap->tempo_rampe[i] = rampe;
  }
  snap->tempo_basis = basis;
  snap->n_tempo = static_cast<int>(pl.size());
}

// Counts clips, notes, warps, points, lanes and events of all strips of the file and throws zu_gross for every budget but the warp marker budget (that check
// stays at the call site, where its mutation switch is).
ArrZaehlung zaehle_wiedergabe(const json& j, const json& spuren) {
  size_t n_clips = 0, n_noten = 0, n_warps = 0, n_punkte = 0, n_lanes = 0, n_auto_p = 0, n_hk_p = 0, n_fx = 0;
  for (const json& s : spuren) {
    if (s.contains("clips") && s.at("clips").is_array()) {
      n_clips += s.at("clips").size();
      for (const json& c : s.at("clips")) {   // Paket 1.13: Warps und Marker zählen, bevor reserviert wird (die Zeiger bleiben gültig)
        if (c.is_object() && c.contains("gain_hk") && c.at("gain_hk").is_array()) n_hk_p += c.at("gain_hk").size();   // 1.12 slice 5: the hk points, own vector
        if (c.is_object() && c.contains("warp") && c.at("warp").is_object() && c.at("warp").contains("w") && c.at("warp").at("w").is_array()) {
          ++n_warps;
          n_punkte += c.at("warp").at("w").size();
          if (c.at("warp").contains("e") && c.at("warp").at("e").is_array()) n_punkte += c.at("warp").at("e").size();   // Slice 4: die Einheiten liegen hinter den Markern
        }
      }
    }
    if (s.contains("noten") && s.at("noten").is_array()) n_noten += s.at("noten").size();
    for (const char* fx_name : {"bend", "pegel"})   // tracker task 16: the events of both lists share one budget (the checks follow in the track loop)
      if (s.contains(fx_name) && s.at(fx_name).is_array()) n_fx += s.at(fx_name).size();
    if (s.contains("auto") && s.at("auto").is_array()) {   // Automation Slice 1: count lanes and points (the checks follow in the track loop)
      n_lanes += s.at("auto").size();
      for (const json& l : s.at("auto")) {
        if (!(l.is_object() && l.contains("punkte") && l.at("punkte").is_array())) continue;
        if (l.at("punkte").size() > static_cast<size_t>(ARR_AUTO_LANE_PUNKTE_MAX))
          throw Abbruch("zu_gross", "more than " + std::to_string(ARR_AUTO_LANE_PUNKTE_MAX) + " points in one automation lane");
        n_auto_p += l.at("punkte").size();
      }
    }
  }
  // 1.12 slice 6: the points of the insert and rack lanes (chain_auto of every strip) share the vector and the budget
  auto zaehle_kette_auto = [&](const json& o) {
    if (!(o.is_object() && o.contains("chain_auto") && o.at("chain_auto").is_array())) return;
    for (const json& l : o.at("chain_auto")) {
      if (!(l.is_object() && l.contains("punkte") && l.at("punkte").is_array())) continue;
      if (l.at("punkte").size() > static_cast<size_t>(ARR_AUTO_LANE_PUNKTE_MAX))
        throw Abbruch("zu_gross", "more than " + std::to_string(ARR_AUTO_LANE_PUNKTE_MAX) + " points in one automation lane");
      n_auto_p += l.at("punkte").size();
    }
  };
  for (const char* liste : {"returns", "gruppen"})   // the points of the return and group fader lanes (/3) share the vector and the budget: counted BEFORE the reserve (lanes point in)
    if (j.contains(liste) && j.at(liste).is_array())
      for (const json& r : j.at(liste)) {
        if (!(r.is_object() && r.contains("auto") && r.at("auto").is_array())) continue;
        for (const json& l : r.at("auto")) {
          if (!(l.is_object() && l.contains("punkte") && l.at("punkte").is_array())) continue;
          if (l.at("punkte").size() > static_cast<size_t>(ARR_AUTO_LANE_PUNKTE_MAX))
            throw Abbruch("zu_gross", "more than " + std::to_string(ARR_AUTO_LANE_PUNKTE_MAX) + " points in one automation lane");
          n_auto_p += l.at("punkte").size();
        }
      }
  for (const json& s : spuren) zaehle_kette_auto(s);
  if (j.contains("gruppen") && j.at("gruppen").is_array()) for (const json& g : j.at("gruppen")) zaehle_kette_auto(g);
  if (j.contains("returns") && j.at("returns").is_array()) for (const json& r : j.at("returns")) zaehle_kette_auto(r);
  if (j.contains("pm")) zaehle_kette_auto(j.at("pm"));
  if (n_auto_p > static_cast<size_t>(ARR_AUTO_PUNKTE_MAX))
    throw Abbruch("zu_gross", "more than " + std::to_string(ARR_AUTO_PUNKTE_MAX) + " automation points in all lanes");
  // 1.12 slice 5: the gain envelopes count against the same budget as the lanes (one number for the server's roll-out, D7)
  if (n_auto_p + n_hk_p > static_cast<size_t>(ARR_AUTO_PUNKTE_MAX))
    throw Abbruch("zu_gross", "more than " + std::to_string(ARR_AUTO_PUNKTE_MAX) + " automation and gain envelope points in all");
  if (n_clips > static_cast<size_t>(ARR_CLIPS_MAX)) throw Abbruch("zu_gross", "mehr als 4096 Clips");
  if (n_noten > static_cast<size_t>(ARR_NOTEN_MAX)) throw Abbruch("zu_gross", "mehr als 65536 Noten");
  if (n_fx > static_cast<size_t>(ARR_FX_PUNKTE_MAX)) throw Abbruch("zu_gross", "mehr als " + std::to_string(ARR_FX_PUNKTE_MAX) + " bend/pegel");
  ArrZaehlung z;
  z.n_clips = n_clips; z.n_noten = n_noten; z.n_warps = n_warps; z.n_punkte = n_punkte; z.n_lanes = n_lanes; z.n_auto_p = n_auto_p; z.n_hk_p = n_hk_p; z.n_fx = n_fx;
  return z;
}

}  // namespace wiedergabe_intern
}  // namespace cdj
