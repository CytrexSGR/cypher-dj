// Groove machines K1: the loader reads the machine tracks of a /4 playback (`maschine`, `mzellen`, contract C1) into pass streams in the snapshot's
// locked pages. Reads the shared fixture djk/contract/maschine_strom_beispiel.json (the page server's translator test reads the same file).
// Every refusal is `zellen_ungueltig` with a positive control; a stream a launcher voice holds survives the free of its snapshot.
#include <atomic>
#include <cstdint>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>

#include <nlohmann/json.hpp>

#include "arr_file.h"
#include "cypherdj/arr_playback.h"
#include "check.h"

using json = nlohmann::json;

// saw x gate x knob 1 (the graph of test_arr_bk_lader): stands in for the graph `takt-stimme` of the fixture's bk track
static const char* G_T =
    R"({"format":"baukasten/2","name":"t","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"v","art":"mul"},{"id":"k","art":"regler","nr":1,"min":0,"max":1},{"id":"vk","art":"mul"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"v.a"},{"von":"n.gate","nach":"v.b"},{"von":"v.aus","nach":"vk.a"},{"von":"k.aus","nach":"vk.b"},{"von":"vk.aus","nach":"o.x"}]})";

namespace {

// every field of a loaded stream against the JSON entry it came from
void gleich(const cdj::ArrMzStrom& s, const json& j) {
  PRUEF(s.pass_beats == j.at("pass_beats").get<double>());
  const json kit = j.contains("regler") ? j.at("regler") : json::array();
  PRUEF(s.n_kit == static_cast<int>(kit.size()));
  for (int i = 0; i < s.n_kit && i < static_cast<int>(kit.size()); ++i) {
    PRUEF(s.kit[i].p == kit[i][0].get<int>());
    PRUEF(s.kit[i].w == static_cast<float>(kit[i][1].get<double>()));
  }
  const auto pass = [&](const cdj::ArrMzPass& p, const json& pj) {
    int v = 0;
    for (const char* name : {"n", "f", "l"}) {
      const cdj::ArrMzListe& l = p.liste[v];
      if (!pj.contains(name)) {
        PRUEF(l.n == -1);   // an absent variant is -1, never a copy of n
      } else {
        const json& lj = pj.at(name);
        PRUEF(l.n == static_cast<int>(lj.size()));
        for (int i = 0; i < l.n && i < static_cast<int>(lj.size()); ++i) {
          const cdj::ArrMzEreignis& e = s.ereignisse[l.von + i];
          const json& ej = lj[static_cast<size_t>(i)];
          PRUEF(e.beat == ej[0].get<double>() && e.ton == ej[1].get<int>() && e.vel == ej[2].get<int>() && e.art == ej[3].get<int>());
          const int nr = ej.size() == 5 ? static_cast<int>(ej[4].size()) : 0;
          PRUEF(e.n_regler == nr);
          for (int r = 0; r < nr; ++r) {
            const cdj::ArrMzRegler& g = s.regler[e.regler_von + r];
            PRUEF(g.k == ej[4][static_cast<size_t>(r)][0].get<int>() && g.w == static_cast<float>(ej[4][static_cast<size_t>(r)][1].get<double>()) &&
                  g.rel == ej[4][static_cast<size_t>(r)][2].get<int>());
          }
        }
      }
      ++v;
    }
  };
  pass(s.einlauf, j.at("einlauf"));
  PRUEF(s.n_schleife == static_cast<int>(j.at("schleife").size()));
  for (int i = 0; i < s.n_schleife && i < static_cast<int>(j.at("schleife").size()); ++i) pass(s.schleife[i], j.at("schleife")[static_cast<size_t>(i)]);
}

std::string lies(const std::string& pfad) {
  std::ifstream f(pfad);
  return std::string(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
}

}  // namespace

int main() {
  const std::string djk = CYPHERDJ_DJK;
  const json fixture = json::parse(lies(djk + "/contract/maschine_strom_beispiel.json"));
  arrdatei::Ordner o("test_arr_mzellen_lader");
  const std::string bk = o.pfad + "/bk";
  std::filesystem::create_directories(bk);
  std::ofstream(bk + "/takt-stimme.json") << G_T;
  cdj::SpeicherKonto konto(200LL << 20);
  cdj::ArrAudioCache cache(&konto, 100LL << 20, false);
  cache.setze_bk_ordner(bk);
  int64_t nr = 0;

  // a playback of the fixture's head with the given tracks (JSON array). The fixture is a minimal playback: the loader's live invariant (a live track leads into a group with a
  // DJ output) is added here, as the page server writes it: group 1 on DJ output 1, every track without an `ausgang` into group 1.
  const auto schreibe = [&](json spuren) {
    ++nr;
    for (json& s : spuren)
      if (!s.contains("ausgang")) s["ausgang"] = {{"art", "gruppe"}, {"nr", 1}};
    json j = {{"format", fixture.at("format")}, {"nr", nr}, {"live", fixture.at("live")}, {"spuren", spuren},
              {"gruppen", json::array({{{"nr", 1}, {"ausgang", {{"art", "dj"}, {"nr", 1}}}}})}};
    o.roh(nr, j.dump());
  };
  // "" = loaded (and released at once), otherwise the refusal reason; nothing stays booked either way
  const auto grund = [&](const json& spuren, std::string* meldung = nullptr) {
    schreibe(spuren);
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
    if (meldung) *meldung = e.meldung;
    const std::string g = e.snap ? "" : e.grund;
    if (e.snap) cdj::gib_wiedergabe(e.snap.release(), cache);
    PRUEF(cache.eintraege() == 0 && konto.gesperrt() == 0 && cache.mstrom_aufgeschoben() == 0);
    return g;
  };

  {  // 0: the limits are the contract's numbers
    PRUEF(cdj::ARR_MZELLEN == 16 && cdj::ARR_MZ_SCHLEIFE_MAX == 64 && cdj::ARR_MZ_LISTE_MAX == 2048 && cdj::ARR_MZ_STROM_MAX == 16384);
    PRUEF(cdj::ARR_MZ_REGLER_JE == 16 && cdj::ARR_MZ_WIEDERGABE_MAX == 262144 && cdj::ARR_MLAUNCH_SPUREN == 64);
  }
  {  // 1: the fixture loads; every field of the streams of m1 (rb338) and m2 (bk)
    schreibe(fixture.at("spuren"));
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
    PRUEF(e.snap && e.grund.empty());
    if (e.snap) {
      const cdj::ArrSpur& m1 = e.snap->spur[0];
      PRUEF(m1.maschine == 1 && m1.kennung == cdj::arr_id("m1") && std::string(m1.kennung_text) == "m1" && std::string(m1.geraet) == "rb338");
      PRUEF(m1.n_mzellen == 3 && m1.mzellen[0] && m1.mzellen[1] == nullptr && m1.mzellen[2]);
      for (int i = 3; i < cdj::ARR_MZELLEN; ++i) PRUEF(m1.mzellen[i] == nullptr);
      const json& a = fixture.at("spuren")[0].at("mzellen")[0];
      const json& b = fixture.at("spuren")[0].at("mzellen")[2];
      if (m1.mzellen[0]) {
        const cdj::ArrMzStrom& A = *m1.mzellen[0];
        gleich(A, a);
        // spot checks against the written fixture, not only against the loop above
        PRUEF(A.pass_beats == 4.0 && A.n_kit == 2 && A.kit[0].p == 2 && A.kit[0].w == 0.4f && A.kit[1].p == 5 && A.kit[1].w == 0.3f);
        PRUEF(A.n_schleife == 1 && A.einlauf.liste[0].n == 32 && A.einlauf.liste[1].n == -1 && A.einlauf.liste[2].n == -1);
        PRUEF(A.n_ereignisse == 64 && A.n_regler == 0);
        const cdj::ArrMzEreignis* ev = A.ereignisse + A.einlauf.liste[0].von;
        PRUEF(ev[0].beat == 0.0 && ev[0].ton == 36 && ev[0].vel == 127 && ev[0].art == 1);
        PRUEF(ev[31].beat == 4.0 && ev[31].ton == 48 && ev[31].vel == 0 && ev[31].art == 2);   // the late off at the pass length (slide over the seam)
        PRUEF(ev[30].beat == 4.0 && ev[30].art == 0);                                            // an off at P
        int n = 0;
        PRUEF(A.hole(A.einlauf, cdj::ARR_MZ_FILL, &n) == A.ereignisse + A.einlauf.liste[0].von && n == 32);   // an absent f is the normal list
      }
      if (m1.mzellen[2]) {
        const cdj::ArrMzStrom& B = *m1.mzellen[2];
        gleich(B, b);
        PRUEF(B.n_kit == 0 && B.n_schleife == 4 && B.einlauf.liste[0].n == 8);
        PRUEF(B.schleife[1].liste[0].n == 8 && B.schleife[1].liste[1].n == 10 && B.schleife[1].liste[2].n == 2);
        PRUEF(B.schleife[0].liste[1].n == -1 && B.schleife[3].liste[2].n == -1);
        int n = 0;
        const cdj::ArrMzEreignis* f = B.hole(B.schleife[1], cdj::ARR_MZ_FILL, &n);
        PRUEF(n == 10 && f[4].beat == 1.75 && f[4].ton == 48 && f[4].vel == 127 && f[4].art == 1);
        const cdj::ArrMzEreignis* l = B.hole(B.schleife[1], cdj::ARR_MZ_LST, &n);
        PRUEF(n == 2 && l[1].beat == 1.0 && l[1].art == 0);
        PRUEF(B.hole(B.schleife[1], cdj::ARR_MZ_NORMAL, &n) == B.ereignisse + B.schleife[1].liste[0].von && n == 8);
      }
      const cdj::ArrSpur& m2 = e.snap->spur[1];
      PRUEF(m2.maschine == 2 && m2.kennung == cdj::arr_id("m2") && std::string(m2.geraet) == "bk" && std::string(m2.graph) == "takt-stimme" && m2.bk != nullptr);
      PRUEF(m2.n_mzellen == 1 && m2.mzellen[0]);
      if (m2.mzellen[0]) {
        const cdj::ArrMzStrom& C = *m2.mzellen[0];
        gleich(C, fixture.at("spuren")[1].at("mzellen")[0]);
        PRUEF(C.n_regler == 1);
        const cdj::ArrMzEreignis& x = C.ereignisse[C.schleife[1].liste[0].von];   // the knob triple [3, 0.75, 0] on the first note of schleife[1]
        PRUEF(x.n_regler == 1 && C.regler[x.regler_von].k == 3 && C.regler[x.regler_von].w == 0.75f && C.regler[x.regler_von].rel == 0);
      }
      PRUEF(e.snap->mstroeme.size() == 3);   // A, B, C: an empty slot holds no stream
      // booked and locked with the snapshot: the account holds at least the pages of the three streams
      int64_t seiten = 0;
      for (const cdj::ArrMzStrom* m : e.snap->mstroeme) seiten += static_cast<int64_t>(cdj::arr_seiten(m->bytes));
      PRUEF(e.snap->gesperrt_bytes == konto.gesperrt() && konto.gesperrt() >= seiten);
      PRUEF(e.snap->spur[2].maschine == 0 && e.snap->spur[2].mzellen[0] == nullptr);   // a track without the keys is no machine track
    }
    cdj::gib_wiedergabe(e.snap.release(), cache);
    PRUEF(konto.gesperrt() == 0 && cache.mstrom_aufgeschoben() == 0);
  }
  {  // 2: every case of the fixture's `faelle` is refused zellen_ungueltig; the fixture itself is the positive control
    PRUEF(grund(fixture.at("spuren")).empty());
    PRUEF(fixture.at("faelle").size() >= 8);
    for (const json& f : fixture.at("faelle")) {
      std::string meldung;
      const std::string g = grund(json::array({f.at("spur")}), &meldung);
      if (g != f.at("grund").get<std::string>()) std::fprintf(stderr, "fall %s: Grund '%s', erwartet '%s' (%s)\n", f.at("name").get<std::string>().c_str(), g.c_str(), f.at("grund").get<std::string>().c_str(), meldung.c_str());
      PRUEF(g == f.at("grund").get<std::string>());
      PRUEF(f.at("grund").get<std::string>() == "zellen_ungueltig");
    }
  }
  {  // 3: further refusals of the same rule set, each beside its positive control
    const json basis = fixture.at("spuren")[0];   // m1, rb338
    const auto mit = [&](const json& patch) {
      json s = basis;
      for (auto& [k, v] : patch.items()) {
        if (v.is_null()) s.erase(k); else s[k] = v;
      }
      s["nr"] = 3;
      return json::array({s});
    };
    const auto strom = [&](const json& patch) {   // stream B with a patch, as the one cell of a track
      json st = basis.at("mzellen")[2];
      for (auto& [k, v] : patch.items()) {
        if (v.is_null()) st.erase(k); else st[k] = v;
      }
      return mit({{"mzellen", json::array({st})}});
    };
    const json ereignis = [] { return json::array({json::array({0, 36, 100, 1}), json::array({1, 36, 0, 0})}); }();
    const auto mit_liste = [&](const json& l) { return strom({{"einlauf", {{"n", l}}}}); };
    PRUEF(grund(mit_liste(ereignis)).empty());
    PRUEF(grund(mit({{"maschine", 0}})) == "zellen_ungueltig");
    PRUEF(grund(mit({{"maschine", cdj::PULT_MACHINE_PLACES + 1}})) == "zellen_ungueltig");   // the loop player place takes no machine
    PRUEF(grund(mit({{"maschine", cdj::PULT_MACHINE_PLACES}})).empty());
    PRUEF(grund(mit({{"id", nullptr}})) == "zellen_ungueltig");
    PRUEF(grund(mit({{"mzellen", json::array()}})) == "zellen_ungueltig");
    PRUEF(grund(mit({{"mzellen", json::object()}})) == "zellen_ungueltig");
    PRUEF(grund(mit({{"mzellen", json::array({nullptr})}})).empty());                                    // an all-empty machine track is fine
    PRUEF(grund(mit({{"geraet", "kit"}})) == "zellen_ungueltig");
    PRUEF(grund(strom({{"pass_beats", 0.1}})) == "zellen_ungueltig");
    PRUEF(grund(strom({{"pass_beats", 0.125}, {"einlauf", {{"n", json::array()}}}, {"schleife", json::array({{{"n", json::array()}}})}})).empty());   // the smallest pass, empty
    PRUEF(grund(strom({{"pass_beats", 256.5}})) == "zellen_ungueltig");
    PRUEF(grund(strom({{"pass_beats", 256}})).empty());
    PRUEF(grund(strom({{"by_beat", 1}})).empty());   // LIFE: the passes count by the song position
    PRUEF(grund(strom({{"by_beat", 2}})) == "zellen_ungueltig");
    PRUEF(grund(strom({{"schleife", json::array()}})) == "zellen_ungueltig");
    PRUEF(grund(strom({{"einlauf", nullptr}})) == "zellen_ungueltig");
    PRUEF(grund(strom({{"regler", json::array({json::array({8, 0.5})})}})) == "zellen_ungueltig");        // rb338 has parameters 0..7
    PRUEF(grund(strom({{"regler", json::array({json::array({7, 0.5})})}})) != "zellen_ungueltig");        // tune in a kit loads (found live 2026-12-22)
    PRUEF(grund(strom({{"regler", json::array({json::array({6, 0.5})})}})).empty());
    PRUEF(grund(strom({{"regler", json::array({json::array({0, 1.5})})}})) == "zellen_ungueltig");
    {
      json viele = json::array();
      for (int i = 0; i < 65; ++i) viele.push_back(json::array({i % 7, 0.5}));
      PRUEF(grund(strom({{"regler", viele}})) == "zellen_ungueltig");
      viele.erase(viele.begin());
      PRUEF(grund(strom({{"regler", viele}})).empty());
    }
    {
      json sl = json::array();
      for (int i = 0; i < 65; ++i) sl.push_back({{"n", ereignis}});
      PRUEF(grund(strom({{"schleife", sl}})) == "zellen_ungueltig");
      sl.erase(sl.begin());
      PRUEF(grund(strom({{"schleife", sl}})).empty());                                                   // 64 passes
    }
    // events
    PRUEF(grund(mit_liste(json::array({json::array({0, 36, 0, 1})}))) == "zellen_ungueltig");            // vel 0 on a note on
    PRUEF(grund(mit_liste(json::array({json::array({0, 36, 100, 0})}))) == "zellen_ungueltig");          // vel 100 on an off
    PRUEF(grund(mit_liste(json::array({json::array({0, 128, 100, 1})}))) == "zellen_ungueltig");         // ton 128
    PRUEF(grund(mit_liste(json::array({json::array({0, 36, 100, 3})}))) == "zellen_ungueltig");          // art 3
    PRUEF(grund(mit_liste(json::array({json::array({4, 36, 100, 1})}))) == "zellen_ungueltig");          // a note on at P
    PRUEF(grund(mit_liste(json::array({json::array({4, 36, 0, 0})}))).empty());                          // an off at P
    PRUEF(grund(mit_liste(json::array({json::array({4.01, 36, 0, 0})}))) == "zellen_ungueltig");
    PRUEF(grund(mit_liste(json::array({json::array({-0.125, 36, 100, 1})}))) == "zellen_ungueltig");
    PRUEF(grund(mit_liste(json::array({json::array({0, 36, 0, 2})}))) == "zellen_ungueltig");            // a late off at 0
    PRUEF(grund(mit_liste(json::array({json::array({4, 36, 0, 2})}))).empty());                          // a late off at P
    PRUEF(grund(mit_liste(json::array({json::array({1, 36, 0, 0}), json::array({0, 36, 100, 1})}))) == "zellen_ungueltig");   // unsorted
    PRUEF(grund(mit_liste(json::array({json::array({1, 36, 100, 1}), json::array({1, 36, 0, 0})}))) == "zellen_ungueltig");   // at equal beat the off comes first
    PRUEF(grund(mit_liste(json::array({json::array({1, 36, 0, 0}), json::array({1, 36, 100, 1}), json::array({1, 36, 0, 2})}))).empty());
    PRUEF(grund(mit_liste(json::array({json::array({0, 36, 100, 1, json::array({json::array({1, 0.5, 0})})})}))) == "zellen_ungueltig");   // knobs on rb338
    PRUEF(grund(mit_liste(json::array({json::array({0, 36, 100, 1, json::array()})}))) == "zellen_ungueltig");
    PRUEF(grund(mit_liste(json::array({json::array({0, 36, 100})}))) == "zellen_ungueltig");              // three fields
    // the list caps, with the exact limit as the positive control
    // at equal beat the off must precede the on: build on, then off a thousandth later
    const auto dicht = [&](int n) {
      json l = json::array();
      for (int i = 0; i < n / 2; ++i) {
        l.push_back(json::array({i * 0.01, 60, 100, 1}));
        l.push_back(json::array({i * 0.01 + 0.005, 60, 0, 0}));
      }
      return l;
    };
    const json lang256 = [&] { json s = basis.at("mzellen")[2]; s["pass_beats"] = 256; return s; }();
    const auto gross = [&](int n_liste, int n_listen) {   // a stream of n_listen lists of n_liste events (pass 256 beats)
      json st = lang256;
      json sl = json::array();
      for (int i = 0; i < n_listen; ++i) sl.push_back({{"n", dicht(n_liste)}});
      st["einlauf"] = {{"n", json::array()}};
      st["schleife"] = sl;
      return st;
    };
    const auto zelle1 = [&](const json& st) { json s = basis; s["nr"] = 3; s["mzellen"] = json::array({st}); return json::array({s}); };
    PRUEF(grund(zelle1(gross(2048, 1))).empty());
    PRUEF(grund(zelle1(gross(2050, 1))) == "zellen_ungueltig");
    PRUEF(grund(zelle1(gross(2048, 8))).empty());                                                       // 16384 in one stream
    PRUEF(grund(zelle1(gross(2048, 9))) == "zellen_ungueltig");
    // an absent variant counts 0: 8 lists of 2048, plus fill lists that are written count; the same number without them passes
    // playback cap: 16 streams of 16384 = 262144 pass, one event more does not
    {
      json spuren = json::array();
      for (int t = 0; t < 16; ++t) {
        json s = basis;
        s["nr"] = t + 1;
        s["id"] = "g" + std::to_string(t);
        s["maschine"] = 1 + t % 4;
        s["mzellen"] = json::array({gross(2048, 8)});
        spuren.push_back(s);
      }
      PRUEF(grund(spuren).empty());
      json mehr = basis;   // one more stream of a few events: 262144 + n
      mehr["nr"] = 17;
      mehr["id"] = "g16";
      spuren.push_back(mehr);
      PRUEF(grund(spuren) == "zellen_ungueltig");
    }
    // machine tracks per playback: 64 pass, 65 do not
    {
      json spuren = json::array();
      for (int t = 0; t < 65; ++t) {
        json s = basis;
        s["nr"] = t + 1;
        s["id"] = "t" + std::to_string(t);
        s["maschine"] = 1 + t % 4;
        spuren.push_back(s);
        if (t == 63) PRUEF(grund(spuren).empty());
      }
      PRUEF(grund(spuren) == "zellen_ungueltig");
    }
    // the same id on two machine tracks is refused zellen_ungueltig (two audio tracks: format)
    {
      json a = basis, b = basis;
      a["nr"] = 1;
      b["nr"] = 2;
      b["maschine"] = 2;
      PRUEF(grund(json::array({a, b})) == "zellen_ungueltig");
      b["id"] = "m9";
      PRUEF(grund(json::array({a, b})).empty());
    }
    // a machine track in an older format
    {
      schreibe(json::array({basis}));
      std::string t = lies(o.pfad + "/wiedergabe-" + std::to_string(nr) + ".json");
      t.replace(t.find("cypherdj-arr/4"), 14, "cypherdj-arr/3");
      o.roh(nr, t);
      cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
      PRUEF(!e.snap);
    }
    // a bk track takes knob triples; an out-of-range knob or value is refused
    {
      const json bk_spur = fixture.at("spuren")[1];
      const auto bk_mit = [&](const json& knob) {
        json s = bk_spur;
        s["nr"] = 4;
        s["mzellen"][0]["einlauf"]["n"][0] = json::array({0, 36, 100, 1, knob});
        return json::array({s});
      };
      PRUEF(grund(bk_mit(json::array({json::array({63, -0.5, 1})}))).empty());
      PRUEF(grund(bk_mit(json::array({json::array({64, 0.5, 0})}))) == "zellen_ungueltig");
      PRUEF(grund(bk_mit(json::array({json::array({3, -0.5, 0})}))) == "zellen_ungueltig");              // absolute w is 0..1
      PRUEF(grund(bk_mit(json::array({json::array({3, 1.5, 1})}))) == "zellen_ungueltig");               // a summand is -1..1
      PRUEF(grund(bk_mit(json::array({json::array({3, 0.5, 2})}))) == "zellen_ungueltig");
      json siebzehn = json::array();
      for (int k = 0; k < 17; ++k) siebzehn.push_back(json::array({k, 0.5, 0}));
      PRUEF(grund(bk_mit(siebzehn)) == "zellen_ungueltig");
      siebzehn.erase(siebzehn.begin());
      PRUEF(grund(bk_mit(siebzehn)).empty());
      std::string meldung;
      grund(bk_mit(siebzehn.at(0)), &meldung);   // not a list of triples: the text names track, cell, pass, list, index
      PRUEF(meldung.find("spuren[0].mzellen[0].einlauf.n[0]") != std::string::npos);
    }
  }
  {  // 4: a stream held by a launcher voice survives the free of its snapshot and is freed after the release
    schreibe(fixture.at("spuren"));
    cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, cache);
    PRUEF(e.snap != nullptr);
    if (e.snap) {
      cdj::ArrMzStrom* B = e.snap->spur[0].mzellen[2];
      PRUEF(B != nullptr);
      const int64_t seiten_b = static_cast<int64_t>(cdj::arr_seiten(B->bytes));
      std::atomic_ref<int32_t>(B->halter).store(1, std::memory_order_seq_cst);   // a launcher voice holds it
      cdj::gib_wiedergabe(e.snap.release(), cache);
      PRUEF(cache.mstrom_aufgeschoben() == 1);                  // only the held one is deferred
      PRUEF(konto.gesperrt() == seiten_b);                      // and it stays booked; everything else was given back
      PRUEF(B->pass_beats == 4.0 && B->n_schleife == 4 && B->schleife[1].liste[1].n == 10);   // still readable, unchanged
      PRUEF(B->ereignisse[B->schleife[1].liste[1].von + 4].ton == 48);
      PRUEF(cache.mstrom_nachholen() == 0 && cache.mstrom_aufgeschoben() == 1 && konto.gesperrt() == seiten_b);   // held: stays
      std::atomic_ref<int32_t>(B->halter).store(0, std::memory_order_seq_cst);   // the voice reaches its pass start
      PRUEF(cache.mstrom_nachholen() == 1);
      PRUEF(cache.mstrom_aufgeschoben() == 0 && konto.gesperrt() == 0);
      PRUEF(cache.mstrom_nachholen() == 0);
    }
  }
  {  // 5: a cache that dies with a held stream frees it (the render and the end of the core)
    cdj::SpeicherKonto k2(100LL << 20);
    {
      cdj::ArrAudioCache c2(&k2, 50LL << 20, false);
      c2.setze_bk_ordner(bk);
      cdj::ArrLadeErgebnis e = cdj::lade_wiedergabe(o.pfad, nr, c2);
      PRUEF(e.snap != nullptr);
      if (e.snap) {
        std::atomic_ref<int32_t>(e.snap->spur[0].mzellen[0]->halter).store(2, std::memory_order_seq_cst);
        cdj::gib_wiedergabe(e.snap.release(), c2);
        PRUEF(c2.mstrom_aufgeschoben() == 1 && k2.gesperrt() > 0);
      }
    }
    PRUEF(k2.gesperrt() == 0);
  }
  PRUEF_ENDE();
}
