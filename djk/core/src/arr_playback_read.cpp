// JSON readers of the playback file (feld .. lese_midi), split out of arr_playback.cpp as a pure move.
#include "arr_playback_intern.h"

namespace cdj {
namespace wiedergabe_intern {

const json& feld(const json& o, const char* name, const std::string& wo) {
  if (!o.is_object() || !o.contains(name)) format(wo + name + " fehlt");
  return o.at(name);
}
double zahl(const json& o, const char* name, const std::string& wo) {
  const json& w = feld(o, name, wo);
  if (!w.is_number()) format(wo + name + " ist keine Zahl");
  const double d = w.get<double>();
  if (!std::isfinite(d)) format(wo + name + " nicht endlich");
  return d;
}
int64_t ganz(const json& o, const char* name, const std::string& wo) {
  const json& w = feld(o, name, wo);
  if (!w.is_number_integer()) format(wo + name + " ist keine ganze Zahl");
  return w.get<int64_t>();
}
std::string text(const json& o, const char* name, const std::string& wo) {
  const json& w = feld(o, name, wo);
  if (!w.is_string()) format(wo + name + " ist kein Text");
  return w.get<std::string>();
}

// Session view S1b K2 (index 2.2): the keys `rueckwaerts`, `blende`, `scheiben`, `pitch` and `huellen` of one cell into z.karte, z.pitch and z.huellen.
// Every violation is `zellen_ungueltig` and the snapshot is not loaded. `beats` is the cell length of the entry (a one-shot carries it for the slice table
// and the envelope range although ArrZelle::beats stays 0 there). Beats become source frames linearly (frames / beats).
void zelle_erweitern(const json& zj, const std::string& wz, ArrZelle& z, double beats, bool loop, int64_t frames, int64_t modus) {
  const auto ung = [&](const std::string& m) { throw Abbruch("zellen_ungueltig", wz + m); };
  const auto flag = [&](const char* name) {
    if (!zj.contains(name)) return false;
    const json& w = zj.at(name);
    if (w.is_boolean()) return w.get<bool>();
    if (w.is_number_integer() && (w.get<int64_t>() == 0 || w.get<int64_t>() == 1)) return w.get<int64_t>() == 1;
    ung(std::string(name) + " must be 0 or 1");
    return false;
  };
  const auto zahl_in = [&](const json& w, const std::string& was) {
    if (!w.is_number() || !std::isfinite(w.get<double>())) ung(was + " is not a finite number");
    return w.get<double>();
  };
  ZellKarte& k = z.karte;
  k = ZellKarte{};
  k.frames = frames;
  k.kreis = loop;
  k.rueck = flag("rueckwaerts");
  k.blende = flag("blende");
  if (zj.contains("scheiben")) {
    const json& sj = zj.at("scheiben");
    if (!sj.is_array() || sj.empty()) ung("scheiben must be a non-empty list of [start, source slot]");
    if (sj.size() > static_cast<size_t>(ZELL_SCHEIBEN_MAX)) ung("scheiben: more than " + std::to_string(ZELL_SCHEIBEN_MAX) + " slots");
    if (!(beats > 0.0)) ung("scheiben need the cell length in beats (beats > 0)");
    const int n = static_cast<int>(sj.size());
    double letzter = -1.0;
    for (int i = 0; i < n; ++i) {
      const json& e = sj[static_cast<size_t>(i)];
      const std::string wi = "scheiben[" + std::to_string(i) + "] ";
      if (!e.is_array() || e.size() != 2) ung(wi + "is not a pair [start, source slot]");
      const double start = zahl_in(e[0], wi + "start");
      if (!e[1].is_number_integer() || e[1].get<int64_t>() < 0 || e[1].get<int64_t>() >= n) ung(wi + "source slot outside 0 to " + std::to_string(n - 1));
      if (i == 0 ? start != 0.0 : !(start > letzter)) ung(wi + (i == 0 ? "first start must be 0" : "starts must rise"));
      if (!(start < beats)) ung(wi + "start beyond the cell length");
      letzter = start;
      k.g[i] = static_cast<double>(std::llround(start * static_cast<double>(frames) / beats));
      k.s[i] = static_cast<uint8_t>(e[1].get<int64_t>());
    }
    k.g[n] = static_cast<double>(frames);
    for (int i = 0; i < n; ++i)   // every slot is a played slot and a source slot: none shorter than 2 * ARR_NAHT (it would overlap the crossfade of its neighbour)
      if (k.g[i + 1] - k.g[i] < static_cast<double>(ZELL_SLOT_MIN)) ung("scheiben[" + std::to_string(i) + "] shorter than " + std::to_string(ZELL_SLOT_MIN) + " frames");
    k.n = n;
  }
  z.pitch = 1.0;
  if (zj.contains("pitch")) {
    if (!loop || modus != 2) ung("pitch needs a loop cell with keylock (modus 2)");
    const double p = zahl_in(zj.at("pitch"), "pitch");
    if (!(p >= 0.25 - 1e-9 && p <= 4.0 + 1e-9)) ung("pitch outside 24 semitones (0.25 to 4)");
    z.pitch = p;
  }
  z.n_huellen = 0;
  if (zj.contains("huellen")) {
    const json& hj = zj.at("huellen");
    if (!hj.is_array()) ung("huellen is not a list");
    if (hj.size() > static_cast<size_t>(ZELL_HUELLEN_MAX)) ung("huellen: more than " + std::to_string(ZELL_HUELLEN_MAX) + " envelopes");
    for (size_t hi = 0; hi < hj.size(); ++hi) {
      const json& h = hj[hi];
      const std::string wh = "huellen[" + std::to_string(hi) + "] ";
      if (!h.is_object() || !h.contains("art") || !h.at("art").is_string()) ung(wh + "has no art");
      const std::string art = h.at("art").get<std::string>();
      ZellHuelle& hu = z.huellen[hi];
      hu = ZellHuelle{};
      float lo = -200.0f, hi_w = 0.0f;   // gain and sends: dB
      if (art == "gain") {
        hu.art = 2;
      } else if (art == "feld") {
        hu.art = 0;
        if (!h.contains("feld") || !h.at("feld").is_number_integer()) ung(wh + "feld is missing or not an integer");
        const int64_t f = h.at("feld").get<int64_t>();
        bool ok = f == ARR_F_FILTER;
        for (int r = 0; r < ARR_RETURNS; ++r) ok = ok || f == arr_f_send(r);
        if (!ok) ung(wh + "feld is neither the track filter nor a send");
        hu.feld = static_cast<uint8_t>(f);
        if (f == ARR_F_FILTER) { lo = -1.0f; hi_w = 1.0f; }
      } else {
        ung(wh + "art " + art + " unknown (feld or gain)");
      }
      if (!h.contains("punkte") || !h.at("punkte").is_array() || h.at("punkte").empty()) ung(wh + "needs 1 to " + std::to_string(ZELL_PUNKTE_MAX) + " points");
      const json& pj = h.at("punkte");
      if (pj.size() > static_cast<size_t>(ZELL_PUNKTE_MAX)) ung(wh + "more than " + std::to_string(ZELL_PUNKTE_MAX) + " points");
      double vorher = 0.0;
      for (size_t pi = 0; pi < pj.size(); ++pi) {
        const json& p = pj[pi];
        const std::string wp = wh + "punkte[" + std::to_string(pi) + "] ";
        if (!p.is_array() || p.size() != 3) ung(wp + "is not [beat, value, form]");
        const double b = zahl_in(p[0], wp + "beat");
        const double w = zahl_in(p[1], wp + "value");
        if (b < 0.0 || b < vorher || (beats > 0.0 && !(b < beats))) ung(wp + "beat must be rising and inside the cell");
        if (!(w >= lo && w <= hi_w)) ung(wp + "value outside " + std::to_string(lo) + " to " + std::to_string(hi_w));
        if (!p[2].is_number_integer() || p[2].get<int64_t>() < 0 || p[2].get<int64_t>() > 2) ung(wp + "form must be 0, 1 or 2");
        if (pi > 1 && b == vorher && b == hu.p[pi - 2].beat) ung(wp + "three points at one beat");
        vorher = b;
        hu.p[pi] = ArrAutoPunkt{b, static_cast<float>(w), static_cast<uint8_t>(p[2].get<int64_t>())};
      }
      hu.n = static_cast<int>(pj.size());
      for (size_t o = 0; o < hi; ++o)   // one envelope per target (index 2.1)
        if (z.huellen[o].art == hu.art && z.huellen[o].feld == hu.feld) ung(wh + "second envelope for the same target");
      ++z.n_huellen;
    }
  }
}

// D1 Spec 6.14: lexikalisch normalisiert, ohne abschließenden Schrägstrich (Symlinks löst sie nicht auf)
std::string normal(const std::string& p) {
  std::string n = std::filesystem::path(p).lexically_normal().string();
  while (n.size() > 1 && n.back() == '/') n.pop_back();
  return n;
}

// Index des ersten nicht endlichen Werts, −1: alle endlich. Bitweise (Exponent alle Einsen), damit der Vergleich ohne
// Gleitkomma-Ausnahmen und vektorisiert läuft; je 1024 Werte ein Ausstieg.
int64_t erstes_unendliches(const float* x, int64_t n) {
  for (int64_t a = 0; a < n; a += 1024) {
    const int64_t e = std::min<int64_t>(n, a + 1024);
    uint32_t schlecht = 0;
    for (int64_t i = a; i < e; ++i) {
      uint32_t u;
      std::memcpy(&u, x + i, sizeof u);
      schlecht |= static_cast<uint32_t>((u & 0x7f800000u) == 0x7f800000u);
    }
    if (schlecht)
      for (int64_t i = a; i < e; ++i)
        if (!std::isfinite(x[i])) return i;
  }
  return -1;
}

// 1.10 slice 4a/4b: the insert chain of a strip, `chain: [{art: "komp" | "eq" | "saett" | "lim" | "utility" | "bk" | "gate" | "mb" | "trans" | "bild" | "host", slot: 1..pool of the kind, an: bool, latenz: samples (host only), linear: bool (eq only)}, ...]` (at most ARR_KETTE stages,
// optional; an defaults to true). A slot belongs to one stage of the whole playback (the pool is shared): slot_belegt (ARR_INS_ALLE entries, global index) marks the used ones.
bool bk_name_ok(const std::string& n);   // defined below with the graph rules
void lese_kette(const json& o, const std::string& wo, ArrKette& k, bool* slot_belegt, ArrAudioCache& cache, ArrSnapshot& snap) {
  const bool host_da = cache.host_da();
  if (!o.contains("chain")) return;
  const json& ch = o.at("chain");
  if (!ch.is_array()) format(wo + "chain ist keine Liste");
  if (ch.size() > static_cast<size_t>(ARR_KETTE)) format(wo + "chain: kette_voll (more than " + std::to_string(ARR_KETTE) + " stages)");
  for (size_t j = 0; j < ch.size(); ++j) {
    const json& x = ch[j];
    const std::string wx = wo + "chain[" + std::to_string(j) + "].";
    const std::string art = text(x, "art", wx);
    ArrInsArt a = ArrInsArt::leer;
    int pool = 0, versatz = 0;
    if (art == "komp") { a = ArrInsArt::komp; pool = ARR_INS_KOMP; versatz = 0; }
    else if (art == "eq") { a = ArrInsArt::eq; pool = ARR_INS_EQ; versatz = ARR_INS_KOMP; }
    else if (art == "saett") { a = ArrInsArt::saett; pool = ARR_INS_SAETT; versatz = ARR_INS_KOMP + ARR_INS_EQ; }
    else if (art == "lim") { a = ArrInsArt::lim; pool = ARR_INS_LIM; versatz = INS_G_LIM0; }
    else if (art == "utility") { a = ArrInsArt::utility; pool = ARR_INS_UTIL; versatz = INS_G_UTIL0; }   // arr-fx slice 1
    else if (art == "bk") { a = ArrInsArt::bk; pool = ARR_INS_BK; versatz = INS_G_BK0; }   // arr-bk slice 3
    else if (art == "gate") { a = ArrInsArt::gate; pool = ARR_INS_GATE; versatz = INS_G_GATE0; }   // strand 1 slice 4
    else if (art == "mb") { a = ArrInsArt::mb; pool = ARR_INS_MB; versatz = INS_G_MB0; }
    else if (art == "trans") { a = ArrInsArt::trans; pool = ARR_INS_TRANS; versatz = INS_G_TRANS0; }   // strand 5 slice 3
    else if (art == "bild") { a = ArrInsArt::bild; pool = ARR_INS_BILD; versatz = INS_G_BILD0; }
    else if (art == "host") { a = ArrInsArt::host; pool = ARR_INS_HOST; versatz = INS_G_HOST0; }   // plan 1.11 T4
    else format(wx + "art " + art + " unbekannt (art_unbekannt; komp, eq, saett, lim, utility, bk, gate, mb, trans, bild, host)");
    const int64_t sl = ganz(x, "slot", wx);
    if (sl < 1 || sl > pool) format(wx + "slot außerhalb 1 bis " + std::to_string(pool) + " (" + art + (a == ArrInsArt::host ? "; ungueltig: host h is pool instance ins/host/h)" : ")"));
    if (slot_belegt[versatz + sl - 1]) format(wx + "slot " + art + "/" + std::to_string(sl) + " doppelt");
    slot_belegt[versatz + sl - 1] = true;
    bool an = true;
    if (x.contains("an")) {
      if (!x.at("an").is_boolean()) format(wx + "an ist kein Wahrheitswert");
      an = x.at("an").get<bool>();
    }
    ArrSchluessel key;
    if (x.contains("key")) {   // 1.10 slice 5: the structural sidechain key {q: "spur" | "grp" | "ret" | "pm", nr, punkt: "pre" | "post"}; a compressor, (strand 2 task 3.3) a host stage, (strand 5 slice 4) an EQ stage and (strand 13 slice 4) an mb stage have a key
      const json& kj = x.at("key");                       // which strip may listen to which source is the table of arr_schluessel_pruefe(), called once all strips are read
      const std::string wk = wx + "key.";
      if (!kj.is_object()) format(wk + "key ist kein Objekt");
      if (a != ArrInsArt::komp && a != ArrInsArt::host && a != ArrInsArt::eq && a != ArrInsArt::mb) format(wk + "only a komp, eq, mb or host stage has a sidechain key (" + art + ")");   // strand 13 slice 4: mb
      const std::string q = text(kj, "q", wk);
      int nmax = 0;
      bool dj = false, strom = false;
      if (q == "spur") { key.quelle = ARR_SCHL_SPUR; nmax = ARR_SPUREN; }
      else if (q == "grp") { key.quelle = ARR_SCHL_GRP; nmax = ARR_GRUPPEN; }
      else if (q == "ret") { key.quelle = ARR_SCHL_RET; nmax = ARR_RETURNS; }
      else if (q == "pm") key.quelle = ARR_SCHL_PM;   // refused by the table (sidechain_zyklus); the number means nothing
      else if (q == "deck" || q == "erz" || q == "pad") dj = true;   // slice 5 U2b: the DJ inputs; the generated list says which are allowed
      else if (q == "strom") dj = strom = true;   // K4 (D-V3): the stream distributors 1..16; like a DJ input (no pre and post), but every number is a key
      else format(wk + "q " + q + " unbekannt (spur, grp, ret, pm, deck, erz, pad, strom)");
      if (dj) {
        const int64_t kn = ganz(kj, "nr", wk);
        if (strom) {
          if (kn < 1 || kn > ARR_SCHLUESSEL - 4) format(wk + "nr außerhalb 1 bis " + std::to_string(ARR_SCHLUESSEL - 4) + " (strom)");
        } else if (const uint8_t ant = arr_schluessel_dj_urteil(q, kn); ant != SCHL_JA) {   // erz/2..8, pad/1..2: not available in the block; erz/4: the arrangement's own output
          format(wk + q + "/" + std::to_string(kn) + " cannot be a key (" + SCHL_GRUND[ant] + ")");
        }
        key.quelle = q == "deck" ? ARR_SCHL_DECK : ARR_SCHL_ERZ;
        key.nr = static_cast<uint8_t>(kn);
        key.punkt = ARR_SCHL_POST;   // a DJ input has no pre and post; punkt may be left out, "pre" and "post" are both accepted and mean the same
        if (kj.contains("punkt")) {
          const std::string punkt = text(kj, "punkt", wk);
          if (punkt != "pre" && punkt != "post") format(wk + "punkt " + punkt + " unbekannt (pre, post)");
        }
      } else {
        if (nmax > 0) {
          const int64_t kn = ganz(kj, "nr", wk);
          if (kn < 1 || kn > nmax) format(wk + "nr außerhalb 1 bis " + std::to_string(nmax) + " (" + q + ")");
          key.nr = static_cast<uint8_t>(kn);
        }
        const std::string punkt = text(kj, "punkt", wk);
        if (punkt != "pre" && punkt != "post") format(wk + "punkt " + punkt + " unbekannt (pre, post)");
        key.punkt = punkt == "pre" ? ARR_SCHL_PRE : ARR_SCHL_POST;
        for (const auto& z : SCHL_NUR_ZEILE)   // the generated list of sources that exist only as the row sc (today: track pre; the pair has one writer)
          if (static_cast<int>(key.quelle) - 1 == z[0] && key.punkt == z[1])
            format(wk + "punkt " + punkt + " of " + q + " is the row sc, not a key (the pair has one writer)");
      }
    }
    ArrStufe stufe{a, static_cast<uint8_t>(sl - 1), an, key};
    if (a == ArrInsArt::host) {   // plan 1.11 T4 (D4): the latency of a host stage is structure, `latenz` in samples (the round trip through the host process); a value the rings cannot hold is pdc_zu_lang
      if (!host_da) throw Abbruch("format", wx + "host_fehlt: the effect-host ports of this core are not there (a stage of art host cannot play)");
      const int64_t lz = x.contains("latenz") ? ganz(x, "latenz", wx) : 0;
      if (lz < 0 || lz > 65535) format(wx + "latenz " + std::to_string(lz) + " outside 0 to 65535 samples");
      stufe.latenz = static_cast<uint16_t>(lz);   // 8192 and more is refused by arr_pdc_rechnen (pdc_zu_lang)
    } else if (a == ArrInsArt::bk) {   // arr-bk slice 3: a Baukasten effect graph; built here (loader thread), handed to the callback inside the snapshot
      if (x.contains("latenz")) format(wx + "latenz is measured from the graph (a stage of art bk takes no latenz)");
      const std::string gr = text(x, "graph", wx);
      if (!bk_name_ok(gr)) format(wx + "graph \"" + gr + "\": name must be 1 to 32 characters of [a-z0-9_-]");
      std::snprintf(stufe.graph, sizeof stufe.graph, "%s", gr.c_str());
      std::string grund, meldung;
      int lat = 0;
      const int32_t ref = cache.bk_hole(ARR_BK_INSERT_NR + INS_G_BK0 + static_cast<int>(sl - 1), gr, &stufe.bk, &stufe.bk_gen, grund, meldung, true, INS_LAT_MAX, &lat);
      if (ref < 0 && grund == "bk_graph_fehlt") {   // the graph file is gone (a project from another machine, a graph deleted from the folder): the stage plays dry, the playback loads
        std::fprintf(stderr, "arr: %s%s; the stage passes the signal through (dry)\n", wx.c_str(), meldung.c_str());
        stufe.bk = nullptr;
        stufe.bk_gen = 0;
        lat = 0;
      } else {
        if (ref < 0) throw Abbruch(grund, wx + meldung);
        snap.bk_refs.push_back(ref);
      }
      stufe.latenz = static_cast<uint16_t>(lat);   // the delay compensation counts it like a host stage (arr_pdc.h)
    } else {
      if (x.contains("graph")) format(wx + "graph belongs to a stage of art bk (" + art + ")");
      if (x.contains("latenz")) format(wx + "latenz belongs to a stage of art host (" + art + ")");
    }
    if (x.contains("linear")) {   // strand 13 slice 5 (plan D11): a linear-phase EQ is a property of an eq stage; its latency is the engine's, the page and the delay compensation read it from here
      if (!x.at("linear").is_boolean()) format(wx + "linear ist kein Wahrheitswert");
      if (a != ArrInsArt::eq) format(wx + "linear belongs to a stage of art eq (" + art + ")");
      stufe.linear = x.at("linear").get<bool>();
      if (stufe.linear) stufe.latenz = static_cast<uint16_t>(EQ_LIN_LATENZ);
    }
    k.st[k.n++] = stufe;
  }
}

// 1.10 slice 4c T15: the rack of a strip, `rack: {slot: 1..ARR_RACKS, ziele: [{makro: 0..3, stufe: position in the chain of the strip, param: parameter index of the stage kind, von, bis}, ...]}`
// (optional; only on a strip with a chain; at most ARR_MAKRO_ZIELE targets). A rack slot belongs to one strip of the whole playback; a target (stufe, param) is driven by one macro only
// (one writer per parameter, spec D13). The stage switch (index 0) and the compressor key cannot be mapped. Every refusal names the field and the rule (reason `format`).
namespace {
int ins_param_zahl(ArrInsArt a) {
  return a == ArrInsArt::komp ? INS_KOMP_PARAM : a == ArrInsArt::eq ? INS_EQ_PARAM : a == ArrInsArt::lim ? INS_LIM_PARAM : a == ArrInsArt::host ? INS_HOST_PARAM : a == ArrInsArt::utility ? INS_UTIL_PARAM : a == ArrInsArt::bk ? INS_BK_PARAM : a == ArrInsArt::gate ? INS_GATE_PARAM : a == ArrInsArt::mb ? INS_MB_PARAM : a == ArrInsArt::trans ? INS_TRANS_PARAM : a == ArrInsArt::bild ? INS_BILD_PARAM : INS_SAETT_PARAM;
}
}  // namespace
void lese_rack(const json& o, const std::string& wo, const ArrKette& k, ArrRack& r, bool* rack_belegt, GliedRoh* roh, bool rack_spur) {
  if (!o.contains("rack")) return;
  const json& rj = o.at("rack");
  const std::string wr = wo + "rack.";
  if (!rj.is_object()) format(wr + "rack ist kein Objekt");
  if (k.n == 0 && !rack_spur) format(wr + "rack_ohne_kette (a rack maps parameters of the stages of the chain; the strip has none)");
  const int64_t sl = ganz(rj, "slot", wr);
  if (sl < 1 || sl > ARR_RACKS) format(wr + "slot außerhalb 1 bis " + std::to_string(ARR_RACKS));
  if (rack_belegt[sl - 1]) format(wr + "slot " + std::to_string(sl) + " doppelt");
  rack_belegt[sl - 1] = true;
  const json& zl = feld(rj, "ziele", wr);
  if (!zl.is_array()) format(wr + "ziele ist keine Liste");
#ifdef CYPHERDJ_MUTATION_MAKRO_LIMIT_17
  const size_t grenze = zl.size() > static_cast<size_t>(ARR_MAKRO_ZIELE) ? static_cast<size_t>(ARR_MAKRO_ZIELE) : zl.size();   // error case: the 17th and later targets are silently cut
#else
  if (zl.size() > static_cast<size_t>(ARR_MAKRO_ZIELE)) format(wr + "ziele: makro_voll (more than " + std::to_string(ARR_MAKRO_ZIELE) + " targets)");
  const size_t grenze = zl.size();
#endif
  bool belegt[ARR_KETTE][INS_PARAM_MAX] = {};
  r.slot = static_cast<int8_t>(sl - 1);
  r.n = 0;
  for (size_t j = 0; j < grenze; ++j) {
    const json& x = zl[j];
    const std::string wx = wr + "ziele[" + std::to_string(j) + "].";
    if (!x.is_object()) format(wx + "kein Objekt");
    if (x.contains("glied")) {   // a member target: remembered here, checked and filled after the members are parsed
      if (!roh) format(wx + "glied: member targets exist only on a rack track strip");
      if (x.contains("stufe")) format(wx + "glied and stufe in one target (an insert target names a stufe, a member target a glied)");
      roh->pos[roh->n++] = j;
      continue;
    }
    const int64_t mk = ganz(x, "makro", wx), st = ganz(x, "stufe", wx), pa = ganz(x, "param", wx);
    if (mk < 0 || mk >= ARR_MAKROS) format(wx + "makro außerhalb 0 bis " + std::to_string(ARR_MAKROS - 1));
    if (st < 0 || st >= k.n) format(wx + "stufe " + std::to_string(st) + " ist nicht in der Kette (" + std::to_string(k.n) + " Stufen)");
    const ArrInsArt art = k.st[st].art;
    if (pa < 0 || pa >= ins_param_zahl(art)) format(wx + "param " + std::to_string(pa) + " außerhalb der Parameter der Stufe");
    if (pa == 0) format(wx + "param 0 (an) kann nicht gemappt werden");
    if (art == ArrInsArt::komp && pa == INS_KOMP_SC) format(wx + "param 9 (sc, der Schlüssel) kann nicht gemappt werden");
    if (art == ArrInsArt::komp && (pa == INS_KOMP_GLUE || pa == INS_KOMP_AUTO)) format(wx + "param " + std::to_string(pa) + " (glue/auto, a switch) cannot be mapped");   // strand 13 slice 1
    if (art == ArrInsArt::eq && pa == INS_EQ_SC) format(wx + "param 85 (sc, der Schlüssel) kann nicht gemappt werden");   // strand 5 slice 4
    if (art == ArrInsArt::mb && pa == INS_MB_SC) format(wx + "param 33 (sc, the key) cannot be mapped");   // strand 13 slice 4
    if (belegt[st][pa]) format(wx + "ziel (stufe " + std::to_string(st) + ", param " + std::to_string(pa) + ") doppelt (ein Parameter hat eine Quelle)");
    belegt[st][pa] = true;
    ArrMakroZiel z;
    z.makro = static_cast<uint8_t>(mk);
    z.stufe = static_cast<uint8_t>(st);
    z.param = static_cast<uint8_t>(pa);
    z.von = static_cast<float>(zahl(x, "von", wx));
    z.bis = static_cast<float>(zahl(x, "bis", wx));
    if (!std::isfinite(z.von) || !std::isfinite(z.bis)) format(wx + "von/bis nicht als float darstellbar");
    r.z[r.n++] = z;
  }
}

// After the members of the rack track `sp` are parsed: the remembered member targets of `o.rack.ziele` become ArrRack::g. A target names a member index below n_glieder
// (and so below ARR_RACK_GLIEDER); a Surge member takes none (makro_ziel_wirt); the parameter index must exist for the device of the member (0..3 RB-338, 8..15 and 17..72 a Baukasten
// graph, 16 the gain of any internal member; a kit takes only 16); von/bis are 0..1 for a device parameter and a knob, -60..+12 dB for the gain; one (member, parameter) has one
// source. The count over n + ng is the limit of the whole table (checked on the list size before this runs).
void lese_glied_ziele(const json& o, const std::string& wo, const ArrSnapshot& snap, const ArrSpur& sp, const GliedRoh& roh, ArrRack& r) {
  if (roh.n == 0) return;
  const json& zl = o.at("rack").at("ziele");
  const std::string wr = wo + "rack.";
  bool belegt[ARR_RACK_GLIEDER][ARR_GLIED_PARAM_N] = {};
  r.ng = 0;
  for (int i = 0; i < roh.n; ++i) {
    const json& x = zl[roh.pos[i]];
    const std::string wx = wr + "ziele[" + std::to_string(roh.pos[i]) + "].";
    const int64_t mk = ganz(x, "makro", wx), gi = ganz(x, "glied", wx), pa = ganz(x, "param", wx);
    if (mk < 0 || mk >= ARR_MAKROS) format(wx + "makro außerhalb 0 bis " + std::to_string(ARR_MAKROS - 1));
    if (gi < 0 || gi >= sp.n_glieder || gi >= ARR_RACK_GLIEDER)
      format(wx + "glied " + std::to_string(gi) + " is not a member of the rack (" + std::to_string(sp.n_glieder) + " members)");
    const ArrGlied& g = sp.glied[gi];
    if (g.art == ArrArt::wirt) format(wx + "glied " + std::to_string(gi) + " is a Surge member: makro_ziel_wirt (a Surge member takes no macro target)");
    const ArrSpur& dev = snap.glied_spur[g.platz - ARR_SPUREN];
    const bool ist_rb = std::strcmp(dev.geraet, "rb338") == 0, ist_bk = std::strcmp(dev.geraet, "bk") == 0;
    const bool gain = pa == ARR_GLIED_PARAM_GAIN_DB;
    const bool erlaubt = gain || (ist_rb && pa >= 0 && pa < ARR_GERAET_PARAMS) || (ist_bk && arr_glied_bk_knopf(static_cast<int>(pa)) >= 0);
    if (!erlaubt)
      format(wx + "param " + std::to_string(pa) + " is not allowed for the " + (ist_rb ? "RB-338" : ist_bk ? "Baukasten" : "kit") + " member " + std::to_string(gi) +
             " (RB-338 0 to 3, Baukasten 8 to 15 and 17 to 72, gain 16)");
    if (belegt[gi][pa]) format(wx + "ziel (glied " + std::to_string(gi) + ", param " + std::to_string(pa) + ") doppelt (ein Parameter hat eine Quelle)");
    belegt[gi][pa] = true;
    ArrGliedZiel z;
    z.makro = static_cast<uint8_t>(mk);
    z.glied = static_cast<uint8_t>(gi);
    z.param = static_cast<uint8_t>(pa);
    const double von = zahl(x, "von", wx), bis = zahl(x, "bis", wx);
    if (!std::isfinite(von) || !std::isfinite(bis)) format(wx + "von/bis nicht als float darstellbar");
    const double lo = gain ? ARR_GLIED_GAIN_DB_MIN : 0.0, hi = gain ? ARR_GLIED_GAIN_DB_MAX : 1.0;
    if (von < lo || von > hi || bis < lo || bis > hi) format(wx + "von/bis outside " + (gain ? "-60 to +12 (dB)" : "0 to 1"));
    z.von = static_cast<float>(von);
    z.bis = static_cast<float>(bis);
    r.g[r.ng++] = z;
  }
}

// The `punkte` of an `auto` lane of a track or of a return or group fader lane: [[beat, wert, form], ...], the checks and the texts as they always were. The points go to the
// end of snap.auto_punkte (reserved in the prescan), the lane gets its target fields, count and pointer. `wl` is the prefix of the lane's texts, `zname` the target name.
void lese_auto_punkte(const json& l, const std::string& wl, const AutoZiel& az, const std::string& zname, bool relativ, ArrSnapshot& snap, ArrAutoLane& lane) {
  const json& pl = feld(l, "punkte", wl);
  if (!pl.is_array() || pl.empty()) format(wl + "punkte is not a non-empty list");
  const size_t p0 = snap.auto_punkte.size();
  for (size_t pi = 0; pi < pl.size(); ++pi) {
    const json& q = pl[pi];
    const std::string wq = wl + "punkte[" + std::to_string(pi) + "]";
    if (!q.is_array() || q.size() != 3) format(wq + " is not [beat, wert, form]");
    if (!q[0].is_number() || !q[1].is_number() || !q[2].is_number_integer()) format(wq + " has a non-number");
    ArrAutoPunkt x{};
    x.beat = q[0].get<double>();
    const double w = q[1].get<double>();
    const int64_t fm = q[2].get<int64_t>();
    if (!std::isfinite(x.beat) || x.beat < 0.0) format(wq + " beat negative or not finite");
    if (relativ ? !(w >= az.rel_min && w <= az.rel_max) : !(w >= az.min && w <= az.max))
      format(wq + " wert outside the " + (relativ ? "relative " : "") + "range of " + zname);
    if (fm < 0 || fm > 2) format(wq + " form outside 0 to 2");
    if (az.nur_sprung && (fm != 2 || (w != 0.0 && w != 1.0))) format(wq + " " + zname + " takes only 0 or 1 with form 2 (jump)");
    x.wert = static_cast<float>(w);
    x.form = static_cast<uint8_t>(fm);
    if (pi > 0 && x.beat < snap.auto_punkte.back().beat) format(wq + " beats fall");
    if (pi > 1 && x.beat == snap.auto_punkte[snap.auto_punkte.size() - 1].beat && x.beat == snap.auto_punkte[snap.auto_punkte.size() - 2].beat)
      format(wq + " three points at one beat");
    snap.auto_punkte.push_back(x);
  }
  lane.ziel = az.ziel;
  lane.param = az.param;
  lane.n = static_cast<int>(pl.size());
  lane.p = snap.auto_punkte.data() + p0;
  lane.relativ = relativ;
}

// The lanes of return or group i, `returns[].auto` / `gruppen[].auto` (only /3): a group takes one fader lane, a return one fader and one pan lane (8E-6, pan -1..1),
// all absolute; everything else is refused. The group texts and the return fader texts stay byte-equal to the first group and return lanes.
void lese_fader_auto(const json& r, const std::string& wr, bool gruppe, int i, ArrSnapshot& snap) {
  if (!r.contains("auto")) return;
  const json& al = r.at("auto");
  if (!al.is_array()) format(wr + "auto is not a list");
  if (gruppe && al.size() > 1) format(wr + "auto: one fader lane per group");
  if (!gruppe && al.size() > 2) format(wr + "auto: one fader and one pan lane per return");
  for (size_t li = 0; li < al.size(); ++li) {
    const json& l = al[li];
    const std::string wl = wr + "auto[" + std::to_string(li) + "].";
    if (!l.is_object()) format(wl + "not an object");
    const std::string zname = text(l, "ziel", wl);
    const bool pan = !gruppe && zname == "pan";
    if (zname != "fader" && !pan) format(wl + "ziel " + zname + (gruppe ? ": a group takes a fader lane only" : ": a return takes a fader or pan lane only"));
    if (l.contains("relativ")) {
      if (!l.at("relativ").is_boolean()) format(wl + "relativ is not a boolean");
      if (l.at("relativ").get<bool>()) format(wl + "a " + (gruppe ? "group" : "return") + " " + zname + " lane is absolute (no relative lane)");
    }
    ArrAutoLane& lane = gruppe ? snap.grp_fader[i] : pan ? snap.ret_pan[i] : snap.ret_fader[i];
    bool& da = gruppe ? snap.grp_fader_da[i] : pan ? snap.ret_pan_da[i] : snap.ret_fader_da[i];
    if (da) format(wl + "ziel " + zname + " twice on one return");   // a group never gets here twice (one lane at most)
    lese_auto_punkte(l, wl, AUTO_ZIELE[pan ? 1 : 0], zname, false, snap, lane);
    da = true;
    ++snap.n_auto_lanes;
  }
}

// 1.12 slice 6: the insert-parameter and rack-macro lanes of a strip, `chain_auto: [{stufe, param, punkte} | {makro, punkte}, ...]` (any strip with a chain, only /2). `stufe`/`param` as in a rack
// target (the position in the chain of the strip, the parameter index of the stage kind: not the stage switch 0, not the compressor key 9, and not on a host stage: its plugin keeps its own
// parameters); `makro` 0..3 drives a macro of the strip's rack (the strip must have one). `punkte` are [beat, wert, form] triples like an `auto` lane; a stage lane value is in the real unit of the
// parameter (finite; ArrInserts clamps it to the row's range), a macro lane value is 0..1. One lane per (stufe, param) and one per macro on a strip; a (stufe, param) that a rack target maps
// is refused (one writer per parameter, spec D13); at most ARR_KLANES_MAX lanes in all strips. The points go behind those of the track lanes into the reserved snapshot vector.
void lese_kette_auto(const json& o, const std::string& wo, int strip, ArrSnapshot& snap) {
  if (!o.contains("chain_auto")) return;
  const json& al = o.at("chain_auto");
  if (!al.is_array()) format(wo + "chain_auto is not a list");
  const ArrKette& k = snap.kette[strip];
  const ArrRack& rk = snap.rack[strip];
  const size_t l0 = static_cast<size_t>(snap.n_klanes);
  for (size_t li = 0; li < al.size(); ++li) {
    const json& l = al[li];
    const std::string wl = wo + "chain_auto[" + std::to_string(li) + "].";
    if (!l.is_object()) format(wl + "not an object");
    if (snap.n_klanes >= ARR_KLANES_MAX) throw Abbruch("zu_gross", "more than " + std::to_string(ARR_KLANES_MAX) + " insert and rack lanes in all strips");
    ArrKettenLane lane{};
    lane.strip = static_cast<uint8_t>(strip);
    if (l.contains("makro")) {
      if (l.contains("stufe") || l.contains("param")) format(wl + "makro and stufe/param in one lane (a stage lane names stufe and param, a macro lane makro)");
      const int64_t mk = ganz(l, "makro", wl);
      if (mk < 0 || mk >= ARR_MAKROS) format(wl + "makro outside 0 to " + std::to_string(ARR_MAKROS - 1));
      if (rk.slot < 0) format(wl + "makro: the strip has no rack");
      for (size_t q = l0; q < static_cast<size_t>(snap.n_klanes); ++q)
        if (snap.klane[q].strip == strip && snap.klane[q].makro == mk) format(wl + "makro " + std::to_string(mk) + " twice on one strip");
      lane.makro = static_cast<int8_t>(mk);
    } else {
      const int64_t st = ganz(l, "stufe", wl), pa = ganz(l, "param", wl);
      if (st < 0 || st >= k.n) format(wl + "stufe " + std::to_string(st) + " is not in the chain (" + std::to_string(k.n) + " stages)");
      const ArrInsArt art = k.st[st].art;
      if (art == ArrInsArt::host) format(wl + "a host stage has no lane parameter (the plugin keeps its parameters)");
      if (pa < 0 || pa >= ins_param_zahl(art)) format(wl + "param " + std::to_string(pa) + " outside the parameters of the stage");
      if (pa == 0) format(wl + "param 0 (an) cannot be automated");
      if (art == ArrInsArt::komp && pa == INS_KOMP_SC) format(wl + "param 9 (sc, the key) cannot be automated");
      if (art == ArrInsArt::komp && (pa == INS_KOMP_GLUE || pa == INS_KOMP_AUTO)) format(wl + "param " + std::to_string(pa) + " (glue/auto, a switch) cannot be automated");   // strand 13 slice 1
      if (art == ArrInsArt::eq && pa == INS_EQ_SC) format(wl + "param 85 (sc, the key) cannot be automated");   // strand 5 slice 4
      if (art == ArrInsArt::mb && pa == INS_MB_SC) format(wl + "param 33 (sc, the key) cannot be automated");   // strand 13 slice 4
      for (size_t q = l0; q < static_cast<size_t>(snap.n_klanes); ++q)
        if (snap.klane[q].strip == strip && snap.klane[q].makro < 0 && snap.klane[q].stufe == st && snap.klane[q].param == pa)
          format(wl + "ziel (stufe " + std::to_string(st) + ", param " + std::to_string(pa) + ") twice on one strip");
      for (int q = 0; q < rk.n; ++q)
        if (rk.z[q].stufe == st && rk.z[q].param == pa)
          format(wl + "ziel (stufe " + std::to_string(st) + ", param " + std::to_string(pa) + ") is mapped by a rack macro (one writer per parameter)");
      lane.stufe = static_cast<uint8_t>(st);
      lane.param = static_cast<uint8_t>(pa);
    }
    const json& pl = feld(l, "punkte", wl);
    if (!pl.is_array() || pl.empty()) format(wl + "punkte is not a non-empty list");
    const size_t p0 = snap.auto_punkte.size();
    for (size_t pi = 0; pi < pl.size(); ++pi) {
      const json& q = pl[pi];
      const std::string wq = wl + "punkte[" + std::to_string(pi) + "]";
      if (!q.is_array() || q.size() != 3) format(wq + " is not [beat, wert, form]");
      if (!q[0].is_number() || !q[1].is_number() || !q[2].is_number_integer()) format(wq + " has a non-number");
      ArrAutoPunkt x{};
      x.beat = q[0].get<double>();
      const double w = q[1].get<double>();
      const int64_t fm = q[2].get<int64_t>();
      if (!std::isfinite(x.beat) || x.beat < 0.0) format(wq + " beat negative or not finite");
      if (!std::isfinite(w) || (lane.makro >= 0 && (w < 0.0 || w > 1.0))) format(wq + " wert " + (lane.makro >= 0 ? "outside 0 to 1" : "not finite"));
      if (!std::isfinite(static_cast<float>(w))) format(wq + " wert not representable as a float");
      if (fm < 0 || fm > 2) format(wq + " form outside 0 to 2");
      x.wert = static_cast<float>(w);
      x.form = static_cast<uint8_t>(fm);
      if (pi > 0 && x.beat < snap.auto_punkte.back().beat) format(wq + " beats fall");
      if (pi > 1 && x.beat == snap.auto_punkte[snap.auto_punkte.size() - 1].beat && x.beat == snap.auto_punkte[snap.auto_punkte.size() - 2].beat)
        format(wq + " three points at one beat");
      snap.auto_punkte.push_back(x);
    }
    lane.n = static_cast<int>(pl.size());
    lane.p = snap.auto_punkte.data() + p0;
    snap.klane[snap.n_klanes++] = lane;
  }
}

// Strand 6 (plan 2026-11-27, formats of section 2): the top-level `mod` list, only /3 and /4. [{nr, art, form, takt | hz, phase?, glatt_ms?, saat, ziele: [{spur | ret, ziel, tiefe, uni?}]}].
// nr 1..ARR_MODS unique; art lfo or folger (slice 3: quelle 1..128 of a track in the playback, angriff_ms 0.1..500, abfall_ms 1..5000, empfindlich_db -24..24, the LFO fields refused);
// lfo: form 0..4; exactly one of takt [1/64, 256] and hz [0.01, 40]; phase [0, 1) (default 0); glatt_ms [0, 500] (default 1); saat a u32. 1..ARR_MOD_ZIELE
// targets: `spur` 1..128 of a track in the playback with ziel fader (depth -24..24 dB), pan (-1..1) or a geraet.* name of AUTO_ZIELE that the track's device carries (-1..1); `ret` 1..8 of an
// existing return, ziel fader (-24..24 dB) or pan (-1..1, 8E-6). The same target twice in one modulator is refused; several modulators on one target add up (D9). The distinct fader/pan targets of all
// modulators get the buffer indices 0..ARR_MOD_FELDER - 1 in snap.mod_feld (more: zu_gross). Fader slot = track index, a return = ARR_SPUREN + r (the slots of slot_lane in arr_auto.cpp).
// Slice 4 (task 4.1): `spur` also takes send.<r> (r a return in the playback, -24..24 dB); a chain target {kette: spur|grp|ret|pm, nr, stufe, param} or {kette, nr, makro} (pm: nr 1)
// follows the rules of lese_kette_auto: the stage in the strip's chain, not a host stage, not param 0, not the compressor key, not a parameter a rack macro maps; a macro needs the rack.
// Depth -1..1 (a stage: fraction of the row range; a macro: macro units).
// `ziele` may be empty (0..ARR_MOD_ZIELE): a modulator whose targets are all plugin.* still runs and reports (Kern::mod_zustand), the server plays its targets.
void lese_mod(const json& j, ArrSnapshot& snap) {
  const json& ml = j.at("mod");
  if (!ml.is_array()) format("mod is not a list");
  if (ml.size() > static_cast<size_t>(ARR_MODS)) throw Abbruch("zu_gross", "mod: more than " + std::to_string(ARR_MODS) + " modulators");
  bool nr_da[ARR_MODS] = {};
  for (size_t mi = 0; mi < ml.size(); ++mi) {
    const json& o = ml[mi];
    const std::string wm = "mod[" + std::to_string(mi) + "].";
    if (!o.is_object()) format(wm + "not an object");
    ArrMod md{};
    const int64_t nr = ganz(o, "nr", wm);
    if (nr < 1 || nr > ARR_MODS) format(wm + "nr outside 1 to " + std::to_string(ARR_MODS));
    if (nr_da[nr - 1]) format(wm + "nr " + std::to_string(nr) + " twice");
    nr_da[nr - 1] = true;
    md.nr = static_cast<uint8_t>(nr);
    const std::string art = text(o, "art", wm);
    if (art != "lfo" && art != "folger") format(wm + "art " + art + " unknown (lfo, folger)");
    md.art = art == "lfo" ? 0 : 1;
    // the fields of the other kind are refused, as the project model refuses them (MOD_FELDER_NUR in model.ts)
    static const char* const NUR_FOLGER[] = {"quelle", "angriff_ms", "abfall_ms", "empfindlich_db"};
    static const char* const NUR_LFO[] = {"form", "takt", "hz", "phase", "saat"};
    for (const char* k : NUR_FOLGER)
      if (md.art == 0 && o.contains(k)) format(wm + k + " belongs to art folger");
    for (const char* k : NUR_LFO)
      if (md.art == 1 && o.contains(k)) format(wm + k + " belongs to art lfo");
    if (md.art == 1) {   // slice 3 (D12): the envelope follower, source = a track of the playback
      const int64_t q = ganz(o, "quelle", wm);
      if (q < 1 || q > ARR_SPUREN) format(wm + "quelle outside 1 to " + std::to_string(ARR_SPUREN));
      if (snap.spur[q - 1].nr == 0) format(wm + "quelle " + std::to_string(q) + " is not in the playback");
      md.quelle = static_cast<int16_t>(q - 1);
      const auto bereich = [&](const char* k, double lo, double hi, float& ziel) {
        if (!o.contains(k)) return;   // absent: the default of the formats section
        const double v = zahl(o, k, wm);
        if (!(v >= lo && v <= hi)) format(wm + k + " outside " + nlohmann::json(lo).dump() + " to " + nlohmann::json(hi).dump());
        ziel = static_cast<float>(v);
      };
      bereich("angriff_ms", 0.1, 500.0, md.angriff_ms);
      bereich("abfall_ms", 1.0, 5000.0, md.abfall_ms);
      bereich("empfindlich_db", -24.0, 24.0, md.empfindlich_db);
    } else {
      const int64_t form = ganz(o, "form", wm);
      if (form < 0 || form > 4) format(wm + "form outside 0 to 4");
      md.form = static_cast<uint8_t>(form);
      const bool mit_takt = o.contains("takt"), mit_hz = o.contains("hz");
      if (mit_takt == mit_hz) format(wm + "takt or hz: exactly one of them");
      if (mit_takt) {
        md.takt = zahl(o, "takt", wm);
        if (!(md.takt >= 1.0 / 64.0 && md.takt <= 256.0)) format(wm + "takt outside 1/64 to 256");
      } else {
        md.frei = true;
        md.hz = zahl(o, "hz", wm);
        if (!(md.hz >= 0.01 && md.hz <= 40.0)) format(wm + "hz outside 0.01 to 40");
      }
      if (o.contains("phase")) {
        md.phase = zahl(o, "phase", wm);
        if (!(md.phase >= 0.0 && md.phase < 1.0)) format(wm + "phase outside [0, 1)");
      }
      const int64_t saat = ganz(o, "saat", wm);
      if (saat < 0 || saat > 0xffffffffLL) format(wm + "saat is not an unsigned 32-bit integer");
      md.saat = static_cast<uint32_t>(saat);
    }
    if (o.contains("glatt_ms")) {
      const double g = zahl(o, "glatt_ms", wm);
      if (!(g >= 0.0 && g <= 500.0)) format(wm + "glatt_ms outside 0 to 500");
      md.glatt_ms = static_cast<float>(g);
    }
    const json& zl = feld(o, "ziele", wm);
    // an empty list: every target of the modulator is a plugin.* (played by the page server from /zustand/mod); it runs and reports, it applies nothing in the core
    if (!zl.is_array() || zl.size() > static_cast<size_t>(ARR_MOD_ZIELE)) format(wm + "ziele is not a list of 0 to " + std::to_string(ARR_MOD_ZIELE) + " targets");
    for (size_t zi = 0; zi < zl.size(); ++zi) {
      const json& zo = zl[zi];
      const std::string wz = wm + "ziele[" + std::to_string(zi) + "].";
      if (!zo.is_object()) format(wz + "not an object");
      const bool mit_kette = zo.contains("kette");
      const bool mit_spur = zo.contains("spur"), mit_ret = zo.contains("ret");
      if (mit_kette ? (mit_spur || mit_ret || zo.contains("ziel")) : mit_spur == mit_ret)
        format(wz + "spur, ret or kette: exactly one of them (a chain target names no ziel)");
      const std::string zname = mit_kette ? std::string("kette") : text(zo, "ziel", wz);
      const double tiefe = zahl(zo, "tiefe", wz);
      ArrModZiel z{};
      if (zo.contains("uni")) {
        if (!zo.at("uni").is_boolean()) format(wz + "uni is not a boolean");
        z.uni = zo.at("uni").get<bool>();
      }
      if (md.art == 1) z.uni = true;   // D6: a follower is unipolar on every target (its course runs as 2 * out - 1, so the offset is tiefe * out)
      double t_min = -1.0, t_max = 1.0;
      if (mit_kette) {   // slice 4: a stage parameter or a rack macro of a strip's chain, the rules of lese_kette_auto (the chains and racks are read already)
        const std::string ka = text(zo, "kette", wz);
        const int64_t kn = ganz(zo, "nr", wz);
        int strip = -1;
        if (ka == "spur") {
          if (kn < 1 || kn > ARR_SPUREN || snap.spur[kn - 1].nr == 0) format(wz + "kette spur " + std::to_string(kn) + " is not in the playback");
          strip = static_cast<int>(kn) - 1;
        } else if (ka == "grp") {
          if (kn < 1 || kn > ARR_GRUPPEN) format(wz + "kette grp nr outside 1 to " + std::to_string(ARR_GRUPPEN));
          strip = ARR_SPUREN + static_cast<int>(kn) - 1;
        } else if (ka == "ret") {
          if (kn < 1 || kn > ARR_RETURNS || !snap.ret_da[kn - 1]) format(wz + "kette ret " + std::to_string(kn) + " is not in the playback");
          strip = ARR_KETTE_RET0 + static_cast<int>(kn) - 1;
        } else if (ka == "pm") {
          if (kn != 1) format(wz + "kette pm takes nr 1");
          strip = ARR_KETTE_PM;
        } else {
          format(wz + "kette " + ka + " unknown (spur, grp, ret, pm)");
        }
        const ArrKette& k = snap.kette[strip];
        const ArrRack& rk = snap.rack[strip];
        z.slot = static_cast<int16_t>(strip);
        if (zo.contains("makro")) {
          if (zo.contains("stufe") || zo.contains("param")) format(wz + "makro and stufe/param in one target");
          const int64_t mk = ganz(zo, "makro", wz);
          if (mk < 0 || mk >= ARR_MAKROS) format(wz + "makro outside 0 to " + std::to_string(ARR_MAKROS - 1));
          if (rk.slot < 0) format(wz + "makro: the strip has no rack");
          z.art = 4;
          z.param = static_cast<uint8_t>(mk);
        } else {
          const int64_t st = ganz(zo, "stufe", wz), pa = ganz(zo, "param", wz);
          if (st < 0 || st >= k.n) format(wz + "stufe " + std::to_string(st) + " is not in the chain (" + std::to_string(k.n) + " stages)");
          const ArrInsArt art = k.st[st].art;
          if (art == ArrInsArt::host) format(wz + "a host stage takes no modulator in the core (a plugin target is played by the server)");
          if (pa < 0 || pa >= ins_param_zahl(art)) format(wz + "param " + std::to_string(pa) + " outside the parameters of the stage");
          if (pa == 0) format(wz + "param 0 (an) cannot be modulated");
          if (art == ArrInsArt::komp && pa == 9) format(wz + "param 9 (sc, the key) cannot be modulated");
          if (art == ArrInsArt::komp && (pa == INS_KOMP_GLUE || pa == INS_KOMP_AUTO)) format(wz + "param " + std::to_string(pa) + " (glue/auto, a switch) cannot be modulated");   // strand 13 slice 1
          if (art == ArrInsArt::eq && pa == INS_EQ_SC) format(wz + "param 85 (sc, the key) cannot be modulated");   // strand 5 slice 4
          if (art == ArrInsArt::mb && pa == INS_MB_SC) format(wz + "param 33 (sc, the key) cannot be modulated");   // strand 13 slice 4
          for (int q = 0; q < rk.n; ++q)
            if (rk.z[q].stufe == st && rk.z[q].param == pa)
              format(wz + "(stufe " + std::to_string(st) + ", param " + std::to_string(pa) + ") is mapped by a rack macro (modulate the macro)");
          z.art = 3;
          z.stufe = static_cast<uint8_t>(st);
          z.param = static_cast<uint8_t>(pa);
        }
      } else if (mit_spur) {
        const int64_t sn = ganz(zo, "spur", wz);
        if (sn < 1 || sn > ARR_SPUREN) format(wz + "spur outside 1 to " + std::to_string(ARR_SPUREN));
        const ArrSpur& sp = snap.spur[sn - 1];
        if (sp.nr == 0) format(wz + "spur " + std::to_string(sn) + " is not in the playback");
        const AutoZiel* az = nullptr;
        for (const AutoZiel& a : AUTO_ZIELE)
          if (zname == a.name) az = &a;
        if (!az || !(az->ziel == ARR_AUTO_FADER || az->ziel == ARR_AUTO_PAN || az->ziel == ARR_AUTO_GERAET || az->ziel == ARR_AUTO_SEND))
          format(wz + "ziel " + zname + " is no modulator target (fader, pan, send.*, geraet.*)");
        if (az->geraet == 1 && !(sp.art == ArrArt::intern && std::strcmp(sp.geraet, "rb338") == 0)) format(wz + "ziel " + zname + " only on an RB-338 track");
        if (az->geraet == 2 && !(sp.art == ArrArt::intern && std::strcmp(sp.geraet, "bk") == 0)) format(wz + "ziel " + zname + " only on a Baukasten (bk) track");
        z.slot = static_cast<int16_t>(sn - 1);
        if (az->ziel == ARR_AUTO_GERAET) {
          z.art = 1;
          z.param = az->param;
        } else if (az->ziel == ARR_AUTO_SEND) {   // slice 4: send.<r>, r a return in the playback, depth in dB
          if (!snap.ret_da[az->param]) format(wz + "ziel " + zname + ": return " + std::to_string(az->param + 1) + " is not in the playback");
          z.art = 2;
          z.param = az->param;
          t_min = -24.0, t_max = 24.0;
        } else {
          z.art = 0;
          z.feld = az->ziel;   // ARR_AUTO_FADER 0, ARR_AUTO_PAN 1 (= the mixer field)
          if (az->ziel == ARR_AUTO_FADER) t_min = -24.0, t_max = 24.0;
        }
      } else {
        const int64_t rn = ganz(zo, "ret", wz);
        if (rn < 1 || rn > ARR_RETURNS) format(wz + "ret outside 1 to " + std::to_string(ARR_RETURNS));
        if (!snap.ret_da[rn - 1]) format(wz + "ret " + std::to_string(rn) + " is not in the playback");
        if (zname != "fader" && zname != "pan") format(wz + "ziel " + zname + ": a return takes a fader or pan modulator only");
        z.art = 0;
        z.slot = static_cast<int16_t>(ARR_SPUREN + rn - 1);
        z.feld = zname == "pan" ? ARR_AUTO_PAN : ARR_AUTO_FADER;
        if (zname == "fader") t_min = -24.0, t_max = 24.0;   // pan keeps -1..1
      }
      if (!(tiefe >= t_min && tiefe <= t_max)) format(wz + "tiefe outside the range of " + zname);
      z.tiefe = static_cast<float>(tiefe);
      for (int q = 0; q < md.n; ++q)
        if (md.z[q].art == z.art && md.z[q].slot == z.slot && (z.art == 0 ? md.z[q].feld == z.feld : md.z[q].param == z.param) && (z.art != 3 || md.z[q].stufe == z.stufe))
          format(wz + "ziel " + zname + " twice in one modulator");
      if (z.art == 0) {   // the buffer of the (slot, field) pair, shared by every modulator on it
        int b = 0;
        while (b < snap.n_mod_felder && !(snap.mod_feld[b].slot == z.slot && snap.mod_feld[b].feld == z.feld)) ++b;
        if (b == snap.n_mod_felder) {
          if (b >= ARR_MOD_FELDER) throw Abbruch("zu_gross", wz + "more than " + std::to_string(ARR_MOD_FELDER) + " distinct fader and pan targets in all modulators");
          snap.mod_feld[b].slot = z.slot;
          snap.mod_feld[b].feld = z.feld;
          ++snap.n_mod_felder;
        }
        z.puffer = static_cast<int8_t>(b);
      }
      md.z[md.n++] = z;
    }
    snap.mod[snap.n_mod++] = md;
  }
}

// S20: the graph name rule = GRAPH_NAME in ui/graphs.ts = BK_GRAPH_NAME in model.ts = kit_name_ok in net_erz.cpp
bool bk_name_ok(const std::string& n) {
  if (n.empty() || n.size() > 32) return false;
  for (char c : n)
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
  return true;
}
// k1..k64, no leading zero (k01 is not a knob)
bool bk_knopf_ok(const std::string& k) {
  if (k.size() < 2 || k.size() > 3 || k[0] != 'k') return false;
  for (size_t i = 1; i < k.size(); ++i)
    if (k[i] < '0' || k[i] > '9') return false;
  if (k[1] == '0') return false;
  const int n = std::atoi(k.c_str() + 1);
  return n >= 1 && n <= BK_KNOEPFE;
}

bool hex64(const std::string& s) {
  if (s.size() != 64) return false;
  for (char c : s)
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  return true;
}

namespace {
// Strand 7 task 1.2 (plan 2026-11-27 strang7-midi, section 3.2): the playback key `midi` of an instrument track into ArrMidiParam. wm is the field path
// of the object ("spuren[3].midi"); every refusal is `format` and names the field. Every member is optional, at least one stage (akkord, skala, arp,
// velocity, chance) must be there; unknown members are refused, inside a stage too.
void midi_nur(const json& o, const std::string& wm, std::initializer_list<const char*> erlaubt) {
  for (auto it = o.begin(); it != o.end(); ++it) {
    bool ok = false;
    for (const char* e : erlaubt) ok = ok || it.key() == e;
    if (!ok) format(wm + "." + it.key() + ": unknown member");
  }
}
const json& midi_objekt(const json& o, const char* name, const std::string& wm) {
  const json& x = o.at(name);
  if (!x.is_object()) format(wm + "." + name + ": not an object");
  return x;
}
int64_t midi_ganz(const json& o, const char* name, const std::string& wm, int64_t lo, int64_t hi) {
  const json& w = o.at(name);
  if (!w.is_number_integer()) format(wm + "." + name + ": not an integer");
  if (w.is_number_unsigned() && w.get<uint64_t>() > static_cast<uint64_t>(hi)) format(wm + "." + name + ": outside " + std::to_string(lo) + " to " + std::to_string(hi));
  const int64_t v = w.get<int64_t>();
  if (v < lo || v > hi) format(wm + "." + name + ": outside " + std::to_string(lo) + " to " + std::to_string(hi));
  return v;
}
double midi_zahl(const json& o, const char* name, const std::string& wm, double lo, double hi, const char* bereich) {
  const json& w = o.at(name);
  if (!w.is_number()) format(wm + "." + name + ": not a number");
  const double v = w.get<double>();
  if (!(v >= lo && v <= hi)) format(wm + "." + name + ": outside " + bereich);
  return v;
}
}  // namespace
void lese_midi(const json& m, const std::string& wm, ArrMidiParam& p) {
  if (!m.is_object()) format(wm + ": not an object");
  midi_nur(m, wm, {"akkord", "skala", "arp", "velocity", "chance", "saat"});
  if (!m.contains("akkord") && !m.contains("skala") && !m.contains("arp") && !m.contains("velocity") && !m.contains("chance"))
    format(wm + ": no stage (akkord, skala, arp, velocity or chance)");
  ArrMidiParam q{};
  if (m.contains("akkord")) {
    const std::string wa = wm + ".akkord";
    const json& a = m.at("akkord");
    if (!a.is_array()) format(wa + ": not a list");
    if (a.empty() || a.size() > static_cast<size_t>(MIDI_AKKORD_MAX)) format(wa + ": needs 1 to " + std::to_string(MIDI_AKKORD_MAX) + " intervals");
    for (size_t i = 0; i < a.size(); ++i) {
      const std::string wi = wa + "[" + std::to_string(i) + "]";
      if (!a[i].is_number_integer()) format(wi + ": not an integer");
      const int64_t v = a[i].get<int64_t>();
      if (v < -24 || v > 24 || v == 0) format(wi + ": must be -24 to 24 and not 0");
      for (int k = 0; k < q.akkord_n; ++k)
        if (q.akkord[k] == v) format(wi + ": interval " + std::to_string(v) + " twice");
      q.akkord[q.akkord_n++] = static_cast<int8_t>(v);
    }
  }
  if (m.contains("skala")) {
    const std::string ws = wm + ".skala";
    const json& s = midi_objekt(m, "skala", wm);
    midi_nur(s, ws, {"maske", "lane"});
    if (!s.contains("maske")) format(ws + ".maske: missing");
    q.skala_maske = static_cast<uint16_t>(midi_ganz(s, "maske", ws, 1, 4095));
    if (s.contains("lane")) {
      if (!s.at("lane").is_boolean()) format(ws + ".lane: not a boolean");
      q.skala_lane = s.at("lane").get<bool>();
    }
  }
  if (m.contains("arp")) {
    const std::string wa = wm + ".arp";
    const json& a = midi_objekt(m, "arp", wm);
    midi_nur(a, wa, {"muster", "rate", "hz", "oktaven", "gate"});
    q.arp = true;
    if (!a.contains("muster") || !a.at("muster").is_string()) format(wa + ".muster: missing or not a text");
    static const char* const MUSTER[] = {"up", "down", "updown", "downup", "played", "random", "chord"};
    const std::string mu = a.at("muster").get<std::string>();
    int mi = -1;
    for (int i = 0; i < 7; ++i)
      if (mu == MUSTER[i]) mi = i;
    if (mi < 0) format(wa + ".muster " + mu + " unknown (up, down, updown, downup, played, random, chord)");
    q.muster = static_cast<ArpMuster>(mi);
    if (a.contains("rate") == a.contains("hz")) format(wa + ": needs exactly one of rate (beats) and hz");
    if (a.contains("rate")) {
      // the sync rates 1/2, 1/4, 1/4T, 1/8, 1/8T, 1/16, 1/16T, 1/32 in beats; the value is snapped to the exact one (the page writes 2/3 as a decimal)
      static const double RATEN[] = {2.0, 1.0, 2.0 / 3.0, 0.5, 1.0 / 3.0, 0.25, 1.0 / 6.0, 0.125};
      if (!a.at("rate").is_number()) format(wa + ".rate: not a number");
      const double r = a.at("rate").get<double>();
      int ri = -1;
      for (int i = 0; i < 8; ++i)
        if (std::fabs(r - RATEN[i]) <= 1e-6) ri = i;
      if (ri < 0) format(wa + ".rate: must be one of 2, 1, 2/3, 0.5, 1/3, 0.25, 1/6, 0.125 beats");
      q.sync = true;
      q.rate_beats = RATEN[ri];
    } else {
      q.sync = false;
      q.rate_hz = midi_zahl(a, "hz", wa, 0.5, 40.0, "0.5 to 40");
    }
    if (a.contains("oktaven")) q.oktaven = static_cast<uint8_t>(midi_ganz(a, "oktaven", wa, 1, 4));
    if (a.contains("gate")) q.gate = static_cast<float>(midi_zahl(a, "gate", wa, 0.05, 1.0, "0.05 to 1"));
  }
  if (m.contains("velocity")) {
    const std::string wv = wm + ".velocity";
    const json& v = midi_objekt(m, "velocity", wm);
    midi_nur(v, wv, {"kurve", "zufall", "fest"});
    q.vel = true;
    if (v.contains("kurve")) q.vel_kurve = static_cast<float>(midi_zahl(v, "kurve", wv, -1.0, 1.0, "-1 to 1"));
    if (v.contains("zufall")) q.vel_zufall = static_cast<uint8_t>(midi_ganz(v, "zufall", wv, 0, 64));
    if (v.contains("fest")) q.vel_fest = static_cast<uint8_t>(midi_ganz(v, "fest", wv, 0, 127));
  }
  if (m.contains("chance")) q.chance = static_cast<uint8_t>(midi_ganz(m, "chance", wm, 0, 100));
  if (m.contains("saat")) q.saat = static_cast<uint32_t>(midi_ganz(m, "saat", wm, 0, 4294967295LL));
  q.an = true;
  p = q;
}

}  // namespace wiedergabe_intern
}  // namespace cdj
