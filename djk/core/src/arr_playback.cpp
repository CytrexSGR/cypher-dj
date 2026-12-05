// D1 K1: Wiedergabe lesen, prüfen, Audio laden (arr_playback.h). Muster: rendition.cpp (nlohmann, Feldprüfung mit
// Namen), loader.cpp (mmap + MAP_POPULATE + mlock, Budget vor dem Einblenden).
#include "arr_playback_intern.h"

namespace cdj {

using namespace wiedergabe_intern;

void gib_wiedergabe(ArrSnapshot* s, ArrAudioCache& cache) {
  if (!s) return;
  {   // groove machines K1: a stream a launcher voice still holds outlives the snapshot (deferred in the cache, freed by mstrom_nachholen once halter is 0)
    const std::vector<ArrMzStrom*> alle = s->mstroeme;
    for (ArrMzStrom* m : alle) cache.mstrom_uebernehmen(*s, m);
  }
  cache.entsperre(*s);
  for (ArrAudio* a : s->audios) cache.gib(a);
#ifndef CYPHERDJ_MUTATION_ARR_BK_OHNE_REF
  for (int32_t sl : s->bk_refs) cache.bk_gib(sl);
#endif
#ifndef CYPHERDJ_MUTATION_ARR_KIT_OHNE_REF
  for (int32_t sl : s->kit_refs) cache.kit_gib(sl);   // 1.9: kit references
#endif
  delete s;
}

ArrLadeErgebnis lade_wiedergabe(const std::string& ordner, int64_t nummer, ArrAudioCache& cache, bool offline) {
  ArrLadeErgebnis erg;
  const std::string pfad = wiedergabe_pfad(ordner, nummer);
  const std::string erlaubt = normal(ordner) + "/";   // Spec 6.14: Audio nur darunter (audio/<sha>.f32, freeze-*.f32)
  std::ifstream f(pfad);
  if (!f) {
    erg.grund = "datei_fehlt";
    erg.meldung = pfad + " fehlt";
    return erg;
  }
  auto snap = std::make_unique<ArrSnapshot>();
  {   // kraken patch field: the serial of this snapshot, unique per snapshot the loader builds, never 0 (a snapshot of a test keeps 0)
    static std::atomic<uint64_t> folge_zaehler{0};
    snap->folge = folge_zaehler.fetch_add(1, std::memory_order_relaxed) + 1;
  }
  std::vector<ArrAudio*> geholt;  // bei Abbruch zurückgeben
  try {
    json j;
    try {
      j = json::parse(f);
    } catch (const json::parse_error& e) {
      format(std::string("kein JSON: ") + e.what());
    }
    const std::string fmt = text(j, "format", "");
    const bool v4 = fmt == "cypherdj-arr/4";   // K5: /4 = /3 plus the track source `quelle` (read by K7), DJ outputs 1..4 = containers A..D and the live invariants (below)
    const bool v3 = fmt == "cypherdj-arr/3" || v4;   // /3 = /2 plus `returns[].auto` (the fader lane of a return); a core without it refuses the format
    const bool v2 = fmt == "cypherdj-arr/2" || v3;
    if (fmt != "cypherdj-arr/1" && !v2) format("format ist weder cypherdj-arr/1 noch cypherdj-arr/2 noch cypherdj-arr/3 noch cypherdj-arr/4");
    // Spec 3.2, 6.1: Schlüssel "nr" (Wiedergabe-Nummer der Instanz, wie S2 sie schreibt), gleich der Nummer im Dateinamen
    if (ganz(j, "nr", "") != nummer) format("nr in der Datei weicht von " + std::to_string(nummer) + " ab");
    const json& spuren = feld(j, "spuren", "");
    if (!spuren.is_array()) format("spuren ist keine Liste");
    if (spuren.size() > static_cast<size_t>(ARR_SPUREN))
      throw Abbruch("spur_bereich", "mehr als " + std::to_string(ARR_SPUREN) + " Spuren");
    snap->nr = nummer;
    // 1.10: Gruppen (nur /2). ausgang einer Gruppe: master (fehlt = master) oder eine andere Gruppe der Liste (nested groups); jede Nummer 1..ARR_GRUPPEN höchstens einmal.
    // DJ view places (decision 5): the head flag of the live container; a DJ output of a group needs it (below)
    bool live = false;
    if (j.contains("live")) {
      if (!j.at("live").is_boolean()) format("live ist kein bool");
      live = j.at("live").get<bool>();
    }
    snap->live = live;
    bool dj_da[PULT_CONTAINER + 1] = {};   // the DJ output numbers 1..4 given to a group (K5: containers A..D), each at most once
    bool gruppe_da[ARR_GRUPPEN + 1] = {};
    bool rack_belegt[ARR_RACKS] = {};      // 1.10 slice 4c: rack pool slots used by a strip
    bool ins_belegt[ARR_INS_ALLE] = {};   // 1.10 slice 4a/4b: pool slots (global index) used by a stage
    if (j.contains("gruppen")) {
      if (!v2) format("gruppen gibt es erst in cypherdj-arr/2");
      const json& gl = j.at("gruppen");
      if (!gl.is_array()) format("gruppen ist keine Liste");
      for (size_t gi = 0; gi < gl.size(); ++gi) {
        const json& g = gl[gi];
        const std::string wg = "gruppen[" + std::to_string(gi) + "].";
        const int64_t gn = ganz(g, "nr", wg);
        if (gn < 1 || gn > ARR_GRUPPEN) format(wg + "nr außerhalb 1 bis " + std::to_string(ARR_GRUPPEN));
        if (gruppe_da[gn]) format(wg + "nr doppelt");
        gruppe_da[gn] = true;
        const json& ag = feld(g, "ausgang", wg);
        const std::string g_art = text(ag, "art", wg + "ausgang.");
        if (g_art == "gruppe") {   // nested groups: the parent group; self and cycles are refused below (arr_gruppen_rechnen), a missing parent after the loop
          const int64_t pn = ganz(ag, "nr", wg + "ausgang.");
          if (pn < 1 || pn > ARR_GRUPPEN) format(wg + "ausgang.nr außerhalb 1 bis " + std::to_string(ARR_GRUPPEN));
          if (pn == gn) format(wg + "ausgang: eine Gruppe kann nicht in sich selbst ausgeben");
          snap->gruppe_ausgang[gn - 1] = static_cast<int8_t>(pn);
        } else if (g_art == "dj") {   // DJ view places (decision 5): only a group of the live container; a nested group has `gruppe` as its output, so a DJ output is always a top group
#ifndef CYPHERDJ_MUTATION_ARR_DJ_OHNE_LIVE   // error case: the head flag is not required
          if (!live) format(wg + "ausgang.art dj nur im Live-Projekt (Kopf live fehlt)");
#endif
          const int64_t dn = ganz(ag, "nr", wg + "ausgang.");
          if (dn < 1 || dn > PULT_CONTAINER) format(wg + "ausgang.nr outside 1 to " + std::to_string(PULT_CONTAINER) + " (DJ output)");
          if (dj_da[dn]) {
            const std::string m = wg + "ausgang: DJ output " + std::to_string(dn) + " doppelt";   // "doppelt" stays in the text for the old callers
            if (v4) throw Abbruch("dj_doppelt", m);   // K5 (V C9): its own reason in /4, `format` before
            format(m);
          }
          dj_da[dn] = true;
          snap->gruppe_dj[gn - 1] = static_cast<uint8_t>(dn);
        } else if (g_art != "master") {
          format(wg + "ausgang.art " + g_art + " unbekannt (master, gruppe oder dj)");
        }
        if (g.contains("auto") && !v3) format(wg + "auto exists only in cypherdj-arr/3");   // a group fader lane (read after the returns): an older loader refuses it by name
        lese_kette(g, wg, snap->kette[ARR_SPUREN + gn - 1], ins_belegt, cache, *snap);
        lese_rack(g, wg, snap->kette[ARR_SPUREN + gn - 1], snap->rack[ARR_SPUREN + gn - 1], rack_belegt);   // 1.10 slice 4c T15
      }
      for (int gi = 0; gi < ARR_GRUPPEN; ++gi)
        if (snap->gruppe_ausgang[gi] > 0 && !gruppe_da[snap->gruppe_ausgang[gi]])
          format("gruppen[nr " + std::to_string(gi + 1) + "].ausgang.nr " + std::to_string(snap->gruppe_ausgang[gi]) + " steht nicht in gruppen");
    }
    // 1.10 slice 4a T3: the chain of the production master, `pm: {chain: [...]}` (only /2), before the PM fader.
    if (j.contains("pm")) {
      if (!v2) format("pm gibt es erst in cypherdj-arr/2");
      if (!j.at("pm").is_object()) format("pm ist kein Objekt");
      lese_kette(j.at("pm"), "pm.", snap->kette[ARR_KETTE_PM], ins_belegt, cache, *snap);
      lese_rack(j.at("pm"), "pm.", snap->kette[ARR_KETTE_PM], snap->rack[ARR_KETTE_PM], rack_belegt);
    }
    // Strand 7 task 5.2: the production harmony lane (lese_harmonie, arr_playback_vorab.cpp); every refusal is `format` and names the entry.
    if (j.contains("harmonie")) lese_harmonie(j, v2, snap.get());
    if (j.contains("tempo_karte")) lese_tempo_karte(j, v2, live, snap.get());   // tempo map task 2
    // 1.10 Slice 3: returns (only /2). The core needs only WHICH returns exist; the sends are controls, not data (spec 5.1).
    // nr 1..ARR_RETURNS at most once, the output is master or (live container only) dj with nr 1..6 (returns do not feed returns or groups).
    if (j.contains("returns")) {
      if (!v2) format("returns gibt es erst in cypherdj-arr/2");
      const json& rl = j.at("returns");
      if (!rl.is_array()) format("returns ist keine Liste");
      for (size_t ri = 0; ri < rl.size(); ++ri) {
        const json& r = rl[ri];
        const std::string wr = "returns[" + std::to_string(ri) + "].";
        const int64_t rn = ganz(r, "nr", wr);
        if (rn < 1 || rn > ARR_RETURNS) format(wr + "nr außerhalb 1 bis " + std::to_string(ARR_RETURNS));
        if (snap->ret_da[rn - 1]) format(wr + "nr doppelt");
        snap->ret_da[rn - 1] = true;
        if (r.contains("pre")) {   // 1.10 slice 4a: the sends into this return are taken before the fader and pan of their source
          if (!r.at("pre").is_boolean()) format(wr + "pre ist kein Wahrheitswert");
          snap->ret_pre[rn - 1] = r.at("pre").get<bool>();
        }
        if (r.contains("auto") && !v3) format(wr + "auto exists only in cypherdj-arr/3");   // an older loader would drop the lane silently: here it is refused
        const json& ar = feld(r, "ausgang", wr);
        const std::string r_art = text(ar, "art", wr + "ausgang.");
        if (r_art == "dj") {   // loop deck channel strip KZ3: a return of the live container can sound in a DJ channel pair; several returns may name the same channel (a deck's HALL and DELAY)
          if (!live) format(wr + "ausgang.art dj only in a live project (head flag live missing)");
          const int64_t dn = ganz(ar, "nr", wr + "ausgang.");
          if (dn < 1 || dn > PULT_CONTAINER) format(wr + "ausgang.nr outside 1 to " + std::to_string(PULT_CONTAINER) + " (DJ output)");
          snap->ret_dj[rn - 1] = static_cast<uint8_t>(dn);
        } else if (r_art != "master") {
          format(wr + "ausgang: a return sends to master or dj only (not " + r_art + ")");
        }
        lese_kette(r, wr, snap->kette[ARR_KETTE_RET0 + rn - 1], ins_belegt, cache, *snap);
        lese_rack(r, wr, snap->kette[ARR_KETTE_RET0 + rn - 1], snap->rack[ARR_KETTE_RET0 + rn - 1], rack_belegt);   // 1.10 slice 4c T15
      }
    }
    // The master takes no volume curve (owner decision): no `auto` on the production master or on a `master` object. A return and a group carry a fader lane (/3).
    if (j.contains("pm") && j.at("pm").is_object() && j.at("pm").contains("auto")) format("pm.auto: the master takes no volume curve");
    if (j.contains("master") && j.at("master").is_object() && j.at("master").contains("auto")) format("master.auto: the master takes no volume curve");
    // Zählen, dann reservieren: die Zeiger in ArrSpur zeigen in die Vektoren, die danach nie wachsen
    size_t n_clips = 0, n_noten = 0, n_warps = 0, n_punkte = 0, n_lanes = 0, n_auto_p = 0, n_hk_p = 0, n_fx = 0;
    {
      const ArrZaehlung zz = zaehle_wiedergabe(j, spuren);   // the budgets (zu_gross) are checked in there
      n_clips = zz.n_clips; n_noten = zz.n_noten; n_warps = zz.n_warps; n_punkte = zz.n_punkte; n_lanes = zz.n_lanes; n_auto_p = zz.n_auto_p; n_hk_p = zz.n_hk_p; n_fx = zz.n_fx;
    }
#ifndef CYPHERDJ_MUTATION_ARR_WARP_OHNE_GESAMT   // Fehlerfall: die Gesamtgrenze der Marker aller Clips fehlt (Slice 3a, Task 15)
    if (n_punkte > static_cast<size_t>(ARR_WARP_PUNKTE_MAX))
      throw Abbruch("zu_gross", "mehr als " + std::to_string(ARR_WARP_PUNKTE_MAX) + " Warp-Marker in allen Clips");
#endif
    snap->clips.reserve(n_clips);
    snap->noten.reserve(n_noten);
    snap->noten_id.reserve(n_noten);
    snap->noten_id_index.reserve(n_noten);
    snap->fx_punkte.reserve(n_fx);   // before any push_back: ArrSpur::bend and ::pegel point into it
    snap->warps.reserve(n_warps);
    snap->warp_beat.reserve(n_punkte);
    snap->warp_frame.reserve(n_punkte);
    snap->auto_lane_liste.reserve(n_lanes);
    snap->auto_punkte.reserve(n_auto_p);
    snap->hk_punkte.reserve(n_hk_p);   // before any push_back: ArrClip::hk points into this vector
    std::map<std::string, ArrAudio*> je_sha;  // jedes Audio einmal je Schnappschuss
    int n_bk = 0;                              // S20: bk tracks of this playback (at most ARR_BK_MAX)
    int n_kit = 0;                             // 1.9: kit tracks of this playback (at most ARR_KIT_MAX)
    std::set<int> nr_gesehen;
    std::set<int> strom_gesehen;   // container core K7: the streams read by strom tracks (at most one track each)
    std::set<std::string> kennungen;   // loop deck: the track ids of this playback (unique)
    int n_maschinen = 0;               // groove machines K1: machine tracks (at most ARR_MLAUNCH_SPUREN)
    int64_t n_mz_ereignisse = 0;       // groove machines K1: events of all streams (at most ARR_MZ_WIEDERGABE_MAX)
    // 1.9 U6: the device of a track or of a rack member (the one code for both): art "intern" with geraet rb338, bk or kit, or art "wirt" with a
    // slot. glied: the object is a rack member (its device goes to snap->glied_spur, a graph instance is keyed by its member slot, a Surge slot
    // must not be used by another member or track, a rack does not nest). The checks and the texts are those of a track.
    std::set<int> wirt_slot_spur, wirt_slot_glied;   // Surge slots in use by tracks / by rack members
    auto geraet_lesen = [&](const json& s, const std::string& wo, ArrSpur& sp, int bk_nr, bool glied) {
      const std::string art = text(s, "art", wo);
      if (art == "intern") {
        sp.art = ArrArt::intern;
        const std::string g = text(s, "geraet", wo);
        if (glied && g == "rack") format(wo + "geraet rack: a rack does not nest");
        if (g != "rb338" && g != "bk" && g != "kit") format(wo + "geraet " + g + " unbekannt (rb338, bk oder kit)");
        std::snprintf(sp.geraet, sizeof sp.geraet, "%s", g.c_str());
        const bool ist_bk = g == "bk";
        const bool ist_kit = g == "kit";
        if (!ist_kit && s.contains("kit")) format(wo + "kit gibt es nur bei geraet kit");
        if (ist_kit) {   // 1.9: a kit track names a kit folder; it has no graph and no device parameter (the kit is the whole device)
          if (++n_kit > ARR_KIT_MAX) throw Abbruch("zu_gross", wo + "more than " + std::to_string(ARR_KIT_MAX) + " kit tracks");
          const std::string kn = text(s, "kit", wo);
#ifndef CYPHERDJ_MUTATION_ARR_KIT_NAME_UNGEPRUEFT
          if (!bk_name_ok(kn)) format(wo + "kit \"" + kn + "\": name must be 1 to 32 characters of [a-z0-9_-]");
#endif
          if (s.contains("parameter")) format(wo + "parameter gibt es nicht bei geraet kit");
          std::snprintf(sp.kit, sizeof sp.kit, "%s", kn.c_str());
        }
        if (ist_bk) {   // S20: a Baukasten graph; built here (loader thread), handed to the callback inside the snapshot
          if (++n_bk > ARR_BK_MAX) throw Abbruch("zu_gross", wo + "more than " + std::to_string(ARR_BK_MAX) + " bk tracks");
          const std::string gr = text(s, "graph", wo);
          if (!bk_name_ok(gr)) format(wo + "graph \"" + gr + "\": name must be 1 to 32 characters of [a-z0-9_-]");
          std::snprintf(sp.graph, sizeof sp.graph, "%s", gr.c_str());
        } else if (s.contains("graph")) {
          format(wo + "graph gibt es nur bei geraet bk");
        }
        if (s.contains("parameter")) {
          const json& p = s.at("parameter");
          if (!p.is_object()) format(wo + "parameter ist kein Objekt");
          for (auto it = p.begin(); it != p.end(); ++it) {
            if (ist_bk && !bk_knopf_ok(it.key())) format(wo + "parameter." + it.key() + ": a bk track knows k1 to k64");
            if (sp.n_param >= ARR_PARAMETER) format(wo + "mehr als " + std::to_string(ARR_PARAMETER) + " parameter");
            if (it.key().empty() || it.key().size() >= sizeof sp.param[0].name) format(wo + "parameter-Name zu lang");
            if (!it.value().is_number()) format(wo + "parameter." + it.key() + " ist keine Zahl");
            const double w = it.value().get<double>();
            if (!(w >= 0.0 && w <= 1.0)) format(wo + "parameter." + it.key() + " außerhalb 0 bis 1");
            std::snprintf(sp.param[sp.n_param].name, sizeof sp.param[0].name, "%s", it.key().c_str());
            sp.param[sp.n_param++].wert = static_cast<float>(w);
          }
        }
        if (s.contains("stifte")) {   // kraken patch field: the pins of the track, [satz, zeile, spalte, wert] sorted strictly ascending by position, at most 512, wert finite in -1..1 and not 0
          if (!ist_bk || glied) format(wo + "stifte gibt es nur bei geraet bk auf einer Spur");
          const json& l = s.at("stifte");
          if (!l.is_array()) format(wo + "stifte ist keine Liste");
          if (l.size() > 512) format(wo + "stifte: more than 512 pins");
          sp.stift_von = static_cast<int32_t>(snap->stifte.size());
          int32_t letzte = -1;
          for (size_t i = 0; i < l.size(); ++i) {
            const json& e = l[i];
            const std::string w2 = wo + "stifte[" + std::to_string(i) + "]: ";
            if (!e.is_array() || e.size() != 4) format(w2 + "expected [satz, zeile, spalte, wert]");
            for (int c = 0; c < 4; ++c)
              if (!e[c].is_number()) format(w2 + "not a number");
            const double d0 = e[0].get<double>(), d1 = e[1].get<double>(), d2 = e[2].get<double>(), wv = e[3].get<double>();
            if (d0 != std::floor(d0) || d1 != std::floor(d1) || d2 != std::floor(d2)) format(w2 + "satz, zeile and spalte must be integers");
            if (!(d0 >= 0 && d0 <= 1 && d1 >= 0 && d1 <= 15 && d2 >= 0 && d2 <= 15)) format(w2 + "satz 0 to 1, zeile and spalte 0 to 15");
            if (!(wv >= -1.0 && wv <= 1.0) || wv == 0.0) format(w2 + "wert must be in -1 to 1 and not 0");
            const int32_t pos = static_cast<int32_t>(d0) * 256 + static_cast<int32_t>(d1) * 16 + static_cast<int32_t>(d2);
            if (pos <= letzte) format(w2 + "pins must be sorted by (satz, zeile, spalte) without a repeated position");
            letzte = pos;
            snap->stifte.push_back(ArrStift{static_cast<uint8_t>(d0), static_cast<uint8_t>(d1), static_cast<uint8_t>(d2), static_cast<float>(wv)});
          }
          sp.stift_n = static_cast<int32_t>(l.size());
          sp.stifte_da = true;
        }
        std::string mod_text;
        if (s.contains("modulation")) {   // the track's own modulation matrix: a list of slots, at most 64; the engine checks the slots when it builds the graph
          if (!ist_bk || glied) format(wo + "modulation gibt es nur bei geraet bk auf einer Spur");
          const json& l = s.at("modulation");
          if (!l.is_array()) format(wo + "modulation ist keine Liste");
          if (l.size() > 64) format(wo + "modulation: more than 64 slots");
          for (size_t i = 0; i < l.size(); ++i)
            if (!l[i].is_object()) format(wo + "modulation[" + std::to_string(i) + "] ist kein Objekt");
          mod_text = l.dump();
        }
        if (ist_bk) {   // all of the track's checks passed up to here: only now build or share the instance
          std::string grund, meldung;
          int32_t slot = cache.bk_hole(bk_nr, sp.graph, &sp.bk, &sp.bk_gen, grund, meldung, false, 0, &sp.bk_latenz, s.contains("modulation") ? &mod_text : nullptr);
          if (slot < 0 && s.contains("modulation") && mod_text != "[]") {
            // The engine may refuse the graph because of the track's own list (unknown port, input not modulatable, audio-rate slot on a scene slot, voice source on a scene slot). One bad list
            // must not refuse the whole playback: when the graph file alone builds, the track plays as the file (factory behaviour) and the refusal is recorded as a warning of this track.
            std::string grund2, meldung2;
            const int32_t slot2 = cache.bk_hole(bk_nr, sp.graph, &sp.bk, &sp.bk_gen, grund2, meldung2, false, 0, &sp.bk_latenz, nullptr);
            if (slot2 >= 0) {
              erg.warnungen.push_back(ArrLadeWarnung{bk_nr, "modulation_abgelehnt", meldung});
              std::fprintf(stderr, "arr: %smodulation_abgelehnt: %s; the track plays the graph file without the list\n", wo.c_str(), meldung.c_str());
              slot = slot2;
            }
          }
          if (slot < 0) throw Abbruch(grund, wo + meldung);
          snap->bk_refs.push_back(slot);
          sp.bk_rastet = cypher_bk_rastende(sp.bk);   // sampler A2: the knobs the core evaluates at each note's own beat
        }
        if (ist_kit) {   // same rule as bk: only now take (or load) the shared Kit
          std::string grund, meldung;
          const int32_t slot = cache.kit_hole(sp.kit, &sp.kit_ptr, &sp.kit_gen, grund, meldung);
          if (slot < 0) throw Abbruch(grund, wo + meldung);
          snap->kit_refs.push_back(slot);
        }
      } else if (art == "wirt") {
        sp.art = ArrArt::wirt;
        const int64_t slot = ganz(s, "slot", wo);
        if (slot < 1 || slot > ARR_WIRT_SLOTS) throw Abbruch("spur_bereich", wo + "slot außerhalb 1 bis 2");
        sp.slot = static_cast<int>(slot);
        // a Surge slot is one host: a rack member must not share it with another member or a track (two tracks of one slot stay legal, the sink
        // knows "another track plays the slot")
#ifndef CYPHERDJ_MUTATION_ARR_RACK_SLOT_DOPPELT
        const int sl = static_cast<int>(slot);
        if (glied ? (wirt_slot_glied.count(sl) || wirt_slot_spur.count(sl)) : wirt_slot_glied.count(sl))
          format(wo + "slot " + std::to_string(slot) + " is used twice (a Surge slot belongs to one rack member or track)");
        (glied ? wirt_slot_glied : wirt_slot_spur).insert(sl);
#endif
      } else {
        format(wo + "art " + art + " unbekannt");
      }
    };
    int n_rack = 0, n_platz = 0;   // rack tracks and member slots handed out so far
    for (size_t si = 0; si < spuren.size(); ++si) {
      const json& s = spuren[si];
      const std::string wo = "spuren[" + std::to_string(si) + "].";
      const int64_t nr = ganz(s, "nr", wo);
      if (nr < 1 || nr > ARR_SPUREN)
        throw Abbruch("spur_bereich", wo + "nr " + std::to_string(nr) + " außerhalb 1 bis " + std::to_string(ARR_SPUREN));
      if (!nr_gesehen.insert(static_cast<int>(nr)).second) throw Abbruch("spur_bereich", wo + "nr doppelt");
      ArrSpur& sp = snap->spur[nr - 1];
      sp.nr = static_cast<int>(nr);
      // Groove machines K1 (contract C1): a machine track is an rb338 or bk instrument track of a /4 playback. Checked first, so that a host track with `maschine`
      // is refused as `zellen_ungueltig` (its lead `vorhalt` would be > 0) and not as an unknown art.
      const bool maschine_spur = s.contains("maschine") || s.contains("mzellen");
      if (maschine_spur) {
        const auto ung = [&](const std::string& m) { throw Abbruch("zellen_ungueltig", wo + m); };
        if (!v4) ung("maschine and mzellen exist only in cypherdj-arr/4");
        const auto sz = [&](const char* k) { return s.contains(k) && s.at(k).is_string() ? s.at(k).get<std::string>() : std::string(); };
        if (sz("art") != "intern" || (sz("geraet") != "rb338" && sz("geraet") != "bk"))
          ung("a machine track is an instrument track with geraet rb338 or bk (a host, rack, kit or audio track cannot be one)");
        if (s.contains("quelle")) ung("a machine track has no quelle");
        if (!s.contains("maschine") || !s.contains("mzellen")) ung("maschine and mzellen belong together");
        if (!s.contains("id")) ung("a machine track needs its project track id");
        if (++n_maschinen > ARR_MLAUNCH_SPUREN) ung("more than " + std::to_string(ARR_MLAUNCH_SPUREN) + " machine tracks");
        const json& mj = s.at("maschine");
        if (!mj.is_number_integer() || mj.get<int64_t>() < 1 || mj.get<int64_t>() > 4) ung("maschine outside 1 to 4");
        sp.maschine = static_cast<int8_t>(mj.get<int64_t>());
        const json& mz = s.at("mzellen");
        if (!mz.is_array() || mz.empty()) ung("mzellen must be a list of 1 to " + std::to_string(ARR_MZELLEN) + " entries");
        if (mz.size() > static_cast<size_t>(ARR_MZELLEN)) ung("mzellen: more than " + std::to_string(ARR_MZELLEN) + " entries");
      }
      if (s.contains("rack") && !v2) format(wo + "rack gibt es erst in cypherdj-arr/2");
      if (s.contains("chain") && !v2) format(wo + "chain gibt es erst in cypherdj-arr/2");   // like ausgang below
      lese_kette(s, wo, snap->kette[nr - 1], ins_belegt, cache, *snap);
      GliedRoh glied_roh;   // 1.9 U8 T9: the member targets of this strip, checked after its members are parsed
      const bool ist_rack_spur = s.contains("art") && s.at("art").is_string() && s.at("art").get<std::string>() == "intern" && s.contains("geraet") &&
                                 s.at("geraet").is_string() && s.at("geraet").get<std::string>() == "rack";
      lese_rack(s, wo, snap->kette[nr - 1], snap->rack[nr - 1], rack_belegt, ist_rack_spur ? &glied_roh : nullptr, ist_rack_spur);   // 1.10 slice 4c T15
      if (s.contains("stumm_start")) {   // initial mute: the swap starts the track muted (Arrangement::tausche, Kern ARR_LADEN)
        if (!v2) format(wo + "stumm_start gibt es erst in cypherdj-arr/2");
        if (!s.at("stumm_start").is_boolean()) format(wo + "stumm_start is not a boolean");
        sp.stumm_start = s.at("stumm_start").get<bool>();
      }
      if (s.contains("ausgang")) {   // 1.10: master (Vorgabe) oder eine Gruppe aus der Liste; nur in /2
        if (!v2) format(wo + "ausgang gibt es erst in cypherdj-arr/2");
        const json& ag = s.at("ausgang");
        const std::string a_art = text(ag, "art", wo + "ausgang.");
        if (a_art == "gruppe") {
          const int64_t gn = ganz(ag, "nr", wo + "ausgang.");
          if (gn < 1 || gn > ARR_GRUPPEN) format(wo + "ausgang.nr außerhalb 1 bis " + std::to_string(ARR_GRUPPEN));
          if (!gruppe_da[gn]) format(wo + "ausgang.nr " + std::to_string(gn) + " steht nicht in gruppen");
          sp.ausgang = static_cast<int8_t>(gn);
        } else if (a_art != "master") {
          format(wo + "ausgang.art " + a_art + " unbekannt (master oder gruppe)");
        }
      }
      const std::string art = text(s, "art", wo);
      if (s.contains("quelle")) {   // container core K7: a track that reads an Erzeuger stream. The decision key is quelle.art, the track `art` is "intern" (what M writes)
        if (!v4) format(wo + "quelle gibt es erst in cypherdj-arr/4");
        const json& q = s.at("quelle");
        if (!q.is_object()) format(wo + "quelle is not an object");
        const std::string qart = text(q, "art", wo + "quelle.");
        if (qart != "strom") format(wo + "quelle.art " + qart + " unbekannt (strom)");
        if (art != "intern") format(wo + "a track with quelle has art intern");
        const int64_t sn = ganz(q, "strom", wo + "quelle.");
        if (sn < 1 || sn > ERZ_STROEME) format(wo + "quelle.strom außerhalb 1 bis " + std::to_string(ERZ_STROEME));
        if (!strom_gesehen.insert(static_cast<int>(sn)).second) format(wo + "quelle.strom " + std::to_string(sn) + " is read by another track (one track per stream)");
        for (const char* nein : {"geraet", "clips", "noten", "graph", "kit", "parameter", "slot"})
          if (s.contains(nein)) format(wo + std::string(nein) + " gibt es nicht bei einem Track mit quelle");
        sp.art = ArrArt::strom;
        sp.strom = static_cast<int8_t>(sn);
      } else if (art == "audio") {
        sp.art = ArrArt::audio;
      } else if (art == "intern" && text(s, "geraet", wo) == "rack") {   // 1.9 U6: an instrument rack (spec E9, E10)
        if (!v2) format(wo + "geraet rack gibt es erst in cypherdj-arr/2");
        sp.art = ArrArt::rack;
        std::snprintf(sp.geraet, sizeof sp.geraet, "rack");
        if (++n_rack > ARR_RACK_MAX) throw Abbruch("zu_gross", wo + "more than " + std::to_string(ARR_RACK_MAX) + " racks");
        for (const char* nein : {"parameter", "graph", "kit"})
          if (s.contains(nein)) format(wo + nein + " gibt es nicht bei geraet rack (die Glieder tragen die Geräte)");
        const int64_t kette = ganz(s, "kette", wo);
        if (kette < 0 || kette > 127) format(wo + "kette außerhalb 0 bis 127");
        sp.kette = static_cast<int>(kette);
        const json& gl = feld(s, "glieder", wo);
        if (!gl.is_array()) format(wo + "glieder ist keine Liste");
        if (gl.empty() || gl.size() > static_cast<size_t>(ARR_RACK_GLIEDER))
          format(wo + "glieder hat " + std::to_string(gl.size()) + " Einträge, erlaubt sind 1 bis " + std::to_string(ARR_RACK_GLIEDER));
        std::set<uint64_t> glied_ids;
        for (size_t gi = 0; gi < gl.size(); ++gi) {
          const json& g = gl[gi];
          const std::string wg = wo + "glieder[" + std::to_string(gi) + "].";
          if (!g.is_object()) format(wg + "kein Objekt");
          if (n_platz >= ARR_GLIED_PLAETZE) throw Abbruch("zu_gross", wg + "more than " + std::to_string(ARR_GLIED_PLAETZE) + " rack members");
          for (const char* nein : {"noten", "clips", "auto", "bend", "pegel"})
            if (g.contains(nein)) format(wg + nein + " gibt es nicht bei einem Glied (die Noten liegen auf der Rack-Spur)");
          ArrGlied& gd = sp.glied[gi];
          const std::string gid = text(g, "id", wg);
          if (gid.empty()) format(wg + "id leer");
          gd.id = arr_id(gid);
          if (!glied_ids.insert(gd.id).second) format(wg + "id doppelt: " + gid);
          gd.platz = ARR_SPUREN + n_platz++;
          ArrSpur& dev = snap->glied_spur[gd.platz - ARR_SPUREN];
          dev.nr = gd.platz + 1;
          geraet_lesen(g, wg, dev, gd.platz + 1, true);   // the device; a graph instance is keyed by the member slot
          gd.art = dev.art;
          gd.slot = dev.slot;
          if (dev.art == ArrArt::wirt) ++snap->rack_wirt;
          // zones: inclusive ranges, absent = the whole range; gain_db absent = 0
          auto zone = [&](const char* name, int lo_min, int hi_max, uint8_t& lo, uint8_t& hi) {
            if (!g.contains(name)) return;
            const json& z = g.at(name);
            if (!z.is_array() || z.size() != 2 || !z[0].is_number_integer() || !z[1].is_number_integer())
              format(wg + name + " ist kein Paar [von, bis] ganzer Zahlen");
            const int64_t a = z[0].get<int64_t>(), b = z[1].get<int64_t>();
#ifndef CYPHERDJ_MUTATION_ARR_RACK_ZONE_UNGEPRUEFT   // error case: an inverted or out-of-range zone is taken as it is
            if (a < lo_min || b > hi_max || a > b)
              format(wg + name + " [" + std::to_string(a) + ", " + std::to_string(b) + "]: needs " + std::to_string(lo_min) + " <= von <= bis <= " +
                     std::to_string(hi_max));
#endif
            lo = static_cast<uint8_t>(a);
            hi = static_cast<uint8_t>(b);
          };
          zone("ton", 0, 127, gd.ton_lo, gd.ton_hi);
          zone("vel", 1, 127, gd.vel_lo, gd.vel_hi);
          zone("kette", 0, 127, gd.kette_lo, gd.kette_hi);
          if (g.contains("gain_db")) {
            const double gdb = zahl(g, "gain_db", wg);
            if (gdb < ARR_GLIED_GAIN_DB_MIN || gdb > ARR_GLIED_GAIN_DB_MAX) format(wg + "gain_db außerhalb −60 bis +12");
            gd.gain = static_cast<float>(std::pow(10.0, gdb / 20.0));
          }
          ++sp.n_glieder;
        }
        lese_glied_ziele(s, wo, *snap, sp, glied_roh, snap->rack[nr - 1]);   // 1.9 U8 T9: needs the members above
      } else {
        geraet_lesen(s, wo, sp, static_cast<int>(nr), false);   // intern or wirt, or the refusal of an unknown art
      }
      if (s.contains("midi")) {   // strand 7: the MIDI stage (plan 2026-11-27 strang7-midi 3.2); only instrument tracks (D9), only /2../4 (D8)
        if (!v2) format(wo + "midi exists only in cypherdj-arr/2");
        if (sp.art != ArrArt::intern && sp.art != ArrArt::rack && sp.art != ArrArt::wirt) format(wo + "midi exists only on an instrument track (intern, rack or wirt)");
        lese_midi(s.at("midi"), wo + "midi", sp.midi);
      }
      if (s.contains("zellen") && sp.art != ArrArt::audio) format(wo + "zellen exist only on an audio track");
      if (s.contains("id") && sp.art != ArrArt::audio && !maschine_spur) format(wo + "id exists only on an audio track or a machine track");
      if (s.contains("id") || s.contains("zellen")) {   // loop deck K1: the track id and the cells
        if (!v2) format(wo + "id and zellen exist only in cypherdj-arr/2");
        if (s.contains("id")) {
          const std::string kid = text(s, "id", wo);
          bool ok = !kid.empty() && kid.size() <= 32 && std::isalpha(static_cast<unsigned char>(kid[0]));
          for (const char ch : kid) ok = ok && (std::isalnum(static_cast<unsigned char>(ch)) || ch == '_' || ch == '-');
          if (!ok) format(wo + "id must match [A-Za-z][A-Za-z0-9_-]{0,31}");
          if (!kennungen.insert(kid).second) {
            if (maschine_spur) throw Abbruch("zellen_ungueltig", wo + "id doppelt: " + kid);   // a machine track id shared with another track
            format(wo + "id doppelt: " + kid);
          }
          sp.kennung = arr_id(kid);
          std::snprintf(sp.kennung_text, sizeof sp.kennung_text, "%s", kid.c_str());
        }
        if (s.contains("zellen")) {
          const json& zl = s.at("zellen");
          if (!zl.is_array()) format(wo + "zellen is not a list");
          if (zl.size() > static_cast<size_t>(ARR_ZELLEN)) format(wo + "zellen: more than " + std::to_string(ARR_ZELLEN) + " cells");
          for (size_t zi = 0; zi < zl.size(); ++zi) {
            const json& zj = zl[zi];
            const std::string wz = wo + "zellen[" + std::to_string(zi) + "].";
            if (!zj.is_object()) format(wz + "is not an object");
            const int64_t index = ganz(zj, "index", wz);
            if (index < 1 || index > ARR_ZELLEN) format(wz + "index outside 1 to " + std::to_string(ARR_ZELLEN));
            ArrZelle& z = sp.zellen[index - 1];
            if (z.art != ArrZellArt::leer) format(wz + "index twice: " + std::to_string(index));
            const std::string zart = text(zj, "art", wz);
            const double beats = zahl(zj, "beats", wz);
            const int64_t modus = ganz(zj, "modus", wz);
            if (zart == "loop") {
              if (!(beats > 0.0)) format(wz + "a loop needs beats > 0");
              if (modus != 2 && modus != 0) format(wz + "a loop needs modus 2 (keylock) or 0 (keylock off)");
            } else if (zart == "einmal") {
              if (modus != 0) format(wz + "an einmal cell needs modus 0");
            } else {
              format(wz + "art " + zart + " unknown (loop or einmal)");
            }
            const std::string sha = text(zj, "sha256", wz);
            if (!hex64(sha)) format(wz + "sha256 nicht 64 Hex-Zeichen");
            const std::string datei = normal(text(zj, "datei", wz));
            if (datei.size() <= erlaubt.size() || datei.compare(0, erlaubt.size(), erlaubt) != 0)
              format(wz + "datei liegt nicht unterhalb des Arbeitsordners " + erlaubt + ": " + datei);
            const int64_t frames = ganz(zj, "frames", wz);
            if (frames < 1 || frames > ARR_ZELLE_FRAMES_MAX) format(wz + "frames outside 1 to " + std::to_string(ARR_ZELLE_FRAMES_MAX));
            const double gain_db = zahl(zj, "gain_db", wz);
            if (gain_db < -60.0 || gain_db > 12.0) format(wz + "gain_db outside -60 to +12");
            zelle_erweitern(zj, wz, z, beats, zart == "loop", frames, modus);   // S1b K2: before cache.hole, a refused cell maps and locks nothing
            ArrAudio*& a = je_sha[sha];
            if (!a) {
              std::string grund, meldung;
              a = cache.hole(sha, datei, frames, grund, meldung);
              if (!a) throw Abbruch(grund, wz + meldung);
              geholt.push_back(a);
            } else if (a->frames != frames) {
              format(wz + "frames weicht für dasselbe sha256 ab");
            }
            z.art = zart == "loop" ? ArrZellArt::loop : ArrZellArt::einmal;
            z.audio = a;
            z.frames = frames;
            z.beats = zart == "loop" ? beats : 0.0;
            z.huell_beats = beats;
            z.gain = static_cast<float>(std::pow(10.0, gain_db / 20.0));
            z.modus = static_cast<int8_t>(modus);
            ++sp.n_zellen;
          }
        }
      }
      if (maschine_spur) {   // the streams (the entries were counted above); the bk graph of the track is loaded by now
        const json& mz = s.at("mzellen");
        sp.n_mzellen = static_cast<int>(mz.size());
        for (size_t zi = 0; zi < mz.size(); ++zi) {
          if (mz[zi].is_null()) continue;
          ArrMzStrom* m = lese_mstrom(mz[zi], wo + "mzellen[" + std::to_string(zi) + "].", std::strcmp(sp.geraet, "bk") == 0, &n_mz_ereignisse);
          try {
            snap->mstroeme.push_back(m);
          } catch (...) {
            ArrMzStrom::frei(m);
            throw;
          }
          sp.mzellen[zi] = m;
        }
      }
      if (sp.art == ArrArt::audio) {
        const json& clips = feld(s, "clips", wo);
        if (!clips.is_array()) format(wo + "clips ist keine Liste");
        const size_t c0 = snap->clips.size();
        std::set<uint64_t> ids;
        for (size_t ci = 0; ci < clips.size(); ++ci) {
          const json& c = clips[ci];
          const std::string wc = wo + "clips[" + std::to_string(ci) + "].";
          ArrClip x{};
          const std::string id = text(c, "id", wc);
          if (id.empty()) format(wc + "id leer");
          x.id = arr_id(id);
          if (!ids.insert(x.id).second) format(wc + "id doppelt: " + id);
          x.start_beat = zahl(c, "start_beat", wc);
          x.laenge_beats = zahl(c, "laenge_beats", wc);
          if (x.start_beat < 0.0) format(wc + "start_beat negativ");
          if (!(x.laenge_beats > 0.0)) format(wc + "laenge_beats nicht positiv");
          const std::string sha = text(c, "sha256", wc);
          if (!hex64(sha)) format(wc + "sha256 nicht 64 Hex-Zeichen");
          const std::string datei = normal(text(c, "datei", wc));
#ifdef CYPHERDJ_MUTATION_ARR_ORDNER_ROH
          const std::string roh = ordner + "/";   // Fehlerfall: Ordner ungeprüft angehängt (ein / am Ende lehnt alles ab)
          if (datei.compare(0, roh.size(), roh) != 0) format(wc + "datei liegt nicht im Arbeitsordner: " + datei);
#else
          if (datei.size() <= erlaubt.size() || datei.compare(0, erlaubt.size(), erlaubt) != 0)
            format(wc + "datei liegt nicht unterhalb des Arbeitsordners " + erlaubt + ": " + datei);
#endif
          const int64_t frames = ganz(c, "frames", wc);
          if (frames < 1) format(wc + "frames < 1");
          x.offset_frames = ganz(c, "offset_frames", wc);
          if (x.offset_frames < 0 || x.offset_frames >= frames) format(wc + "offset_frames außerhalb [0, frames)");
          // Spec 6.27: ein Wertebereich mit S2 (model.ts): gain_db −96..+24; Blenden ≥ 0 und zusammen höchstens
          // laenge_beats, mit S2s Toleranz 1e-9 (0,1 + 0,2 auf 0,3 Beats ist gültig)
          const double gain_db = zahl(c, "gain_db", wc);
#ifdef CYPHERDJ_MUTATION_ARR_GAIN_ALT
          if (gain_db < -200.0 || gain_db > 24.0) format(wc + "gain_db außerhalb −200 bis +24");   // Fehlerfall: alt
#else
          if (gain_db < ARR_GAIN_DB_MIN || gain_db > ARR_GAIN_DB_MAX) format(wc + "gain_db außerhalb −96 bis +24");
#endif
          x.gain = static_cast<float>(std::pow(10.0, gain_db / 20.0));
          if (c.contains("gain_hk")) {   // 1.12 slice 5 (D8): the gain envelope of this loop copy [copy beat, dB, formcode], the point checks of a lane, range -200..0
#ifndef CYPHERDJ_MUTATION_ARR_HK_OHNE_PRUEFUNG   // error case: /1 takes it, and no value is checked (a rising dB value or falling beats play)
            if (!v2) format(wc + "gain_hk exists only in cypherdj-arr/2");
#endif
            const json& hl = c.at("gain_hk");
            if (!hl.is_array() || hl.empty()) format(wc + "gain_hk is not a non-empty list");
            const size_t h0 = snap->hk_punkte.size();
            for (size_t hi = 0; hi < hl.size(); ++hi) {
              const json& q = hl[hi];
              const std::string wq = wc + "gain_hk[" + std::to_string(hi) + "]";
              if (!q.is_array() || q.size() != 3) format(wq + " is not [beat, wert, form]");
              if (!q[0].is_number() || !q[1].is_number() || !q[2].is_number_integer()) format(wq + " has a non-number");
              ArrAutoPunkt p{};
              p.beat = q[0].get<double>();
              const double w = q[1].get<double>();
              const int64_t fm = q[2].get<int64_t>();
#ifndef CYPHERDJ_MUTATION_ARR_HK_OHNE_PRUEFUNG
              if (!std::isfinite(p.beat) || p.beat < 0.0) format(wq + " beat negative or not finite");
              if (!(w >= ARR_HK_DB_MIN && w <= ARR_HK_DB_MAX)) format(wq + " wert outside -200 to 0 dB");
              if (fm < 0 || fm > 2) format(wq + " form outside 0 to 2");
              if (hi > 0 && p.beat < snap->hk_punkte.back().beat) format(wq + " beats fall");
              if (hi > 1 && p.beat == snap->hk_punkte[snap->hk_punkte.size() - 1].beat && p.beat == snap->hk_punkte[snap->hk_punkte.size() - 2].beat)
                format(wq + " three points at one beat");
#endif
              p.wert = static_cast<float>(w);
              p.form = static_cast<uint8_t>(fm);
              snap->hk_punkte.push_back(p);
            }
            x.hk = snap->hk_punkte.data() + h0;
            x.hk_n = static_cast<int>(hl.size());
          }
          x.ein_beats = zahl(c, "ein_beats", wc);
          x.aus_beats = zahl(c, "aus_beats", wc);
#ifdef CYPHERDJ_MUTATION_ARR_GAIN_ALT
          const double toleranz = 0.0;
#else
          const double toleranz = ARR_BLENDE_TOLERANZ;
#endif
          if (x.ein_beats < 0.0 || x.aus_beats < 0.0 || x.ein_beats + x.aus_beats > x.laenge_beats + toleranz)
            format(wc + "ein_beats/aus_beats negativ oder zusammen länger als der Clip");
          ArrAudio*& a = je_sha[sha];
          if (!a) {
            std::string grund, meldung;
            a = cache.hole(sha, datei, frames, grund, meldung);
            if (!a) throw Abbruch(grund, wc + meldung);
            geholt.push_back(a);
          } else if (a->frames != frames) {
            format(wc + "frames weicht für dasselbe sha256 ab");
          }
          x.audio = a;
#ifndef CYPHERDJ_MUTATION_ARR_WARP_IN_V1
          if (c.contains("warp") && !v2) format(wc + "warp gibt es erst in cypherdj-arr/2");   // auch null, wie ausgang (Fehlerfall: auch /1 nimmt einen Warp)
#endif
          if (c.contains("warp") && !c.at("warp").is_null()) {   // Paket 1.13
            const std::string ww = wc + "warp.";
            const json& wj = c.at("warp");
            if (!wj.is_object()) format(wc + "warp ist kein Objekt");
            const int64_t modus = ganz(wj, "modus", ww);
            if (modus != ARR_WARP_REPITCH && modus != ARR_WARP_BEATS && !arr_warp_werk_modus(static_cast<int32_t>(modus)))
              format(ww + "modus " + std::to_string(modus) + " ist nicht gebaut (0 repitch, 1 beats, 2 complex, 3 tones)");
            if (modus != ARR_WARP_BEATS && (wj.contains("e") || wj.contains("loop") || wj.contains("huelle")))
              format(ww + "e, loop und huelle gibt es nur bei modus 1 (beats)");
            // Paket 1.13 Slice 2: complex und tones rechnet Bungee im Warp-Werk. Ein Kern ohne Bungee lehnt sie beim Laden ab, statt still
            // RE-PITCH zu spielen (falsche Tonhöhe, im Takt): die vorige Wiedergabe spielt weiter, der Seiten-Server meldet den Grund.
#if !defined(CYPHERDJ_BUNGEE) || defined(CYPHERDJ_TEST_OHNE_MASCHINE)
#ifndef CYPHERDJ_MUTATION_ARR_WARP_MASCHINE_STILL   // Fehlerfall: der Lader nimmt den Modus ohne Maschine an und spielt ihn als RE-PITCH
            if (arr_warp_werk_modus(static_cast<int32_t>(modus)))
              throw Abbruch("warp_maschine_fehlt", ww + "modus " + std::to_string(modus) + " braucht einen Kern mit Bungee (CYPHERDJ_BUNGEE)");
#endif
#endif
            double pitch = 1.0;   // Slice 5: fehlt = 1
            if (wj.contains("pitch")) {
              pitch = zahl(wj, "pitch", ww);   // Text, null, nicht endlich: format
#ifndef CYPHERDJ_MUTATION_ARR_WARP_PITCH_OHNE_GRENZE   // Fehlerfall: jedes positive pitch gilt (Bungee bekäme ein Korn über seinem Puffer)
              if (!(pitch >= ARR_WARP_PITCH_MIN * (1.0 - 1e-9) && pitch <= ARR_WARP_PITCH_MAX * (1.0 + 1e-9)))
                format(ww + "pitch " + std::to_string(pitch) + " außerhalb " + std::to_string(ARR_WARP_PITCH_MIN) + " bis " + std::to_string(ARR_WARP_PITCH_MAX));
#else
              if (!(pitch > 0.0)) format(ww + "pitch nicht positiv");
#endif
              if (modus == ARR_WARP_REPITCH && pitch != 1.0) format(ww + "pitch bei repitch: RE-PITCH folgt dem Tempo");
              if (modus == ARR_WARP_BEATS && pitch != 1.0) format(ww + "pitch bei beats: BEATS nimmt keine Tonhöhe (D6b)");
            }
            const json& wl = feld(wj, "w", ww);
            if (!wl.is_array()) format(ww + "w ist keine Liste");
#ifdef CYPHERDJ_MUTATION_ARR_WARP_OHNE_GRENZE   // Fehlerfall: ein Marker und mehr als 4096 gelten als gültig
            if (wl.empty())
#else
            if (wl.size() < 2 || wl.size() > static_cast<size_t>(ARR_WARP_MARKER_MAX))
#endif
              format(ww + "w hat " + std::to_string(wl.size()) + " Marker, erlaubt sind 2 bis " + std::to_string(ARR_WARP_MARKER_MAX));
            const size_t p0 = snap->warp_beat.size();
            for (size_t mi = 0; mi < wl.size(); ++mi) {
              const json& m = wl[mi];
              const std::string wm = ww + "w[" + std::to_string(mi) + "]";
              if (!m.is_array() || m.size() != 2 || !m[0].is_number() || !m[1].is_number()) format(wm + " ist kein Paar [beat, frame]");
              const double b = m[0].get<double>(), fr = m[1].get<double>();
              if (!std::isfinite(b) || !std::isfinite(fr)) format(wm + " nicht endlich");
              if (std::fabs(b) > 1e6) format(wm + " beat außerhalb ±1e6");
              if (fr < 0.0 || fr > 1.1e12) format(wm + " frame außerhalb 0 bis 1,1e12");
#ifndef CYPHERDJ_MUTATION_ARR_WARP_OHNE_STEIGEND   // Fehlerfall: fallende Marker laden (W(b) wäre nicht mehr eindeutig)
              if (mi > 0 && !(b > snap->warp_beat.back())) format(wm + " beat nicht streng steigend");
              if (mi > 0 && !(fr > snap->warp_frame.back())) format(wm + " frame nicht streng steigend");
#endif
              snap->warp_beat.push_back(b);
              snap->warp_frame.push_back(fr);
            }
            ArrWarp w;
            w.modus = static_cast<int32_t>(modus);
            w.pitch = pitch;
            w.n = static_cast<int32_t>(wl.size());
            w.beat = snap->warp_beat.data() + p0;
            w.frame = snap->warp_frame.data() + p0;
            if (modus == ARR_WARP_BEATS) {   // Slice 4: Einheiten [Clip-Beat, Quell-Frame] hinter den Markern, dazu loop und huelle
              const int64_t lp = ganz(wj, "loop", ww), hu = ganz(wj, "huelle", ww);
              if (lp < 0 || lp > 2) format(ww + "loop " + std::to_string(lp) + " außerhalb 0 bis 2");
              if (hu < 0 || hu > 100) format(ww + "huelle " + std::to_string(hu) + " außerhalb 0 bis 100");
              const json& el = feld(wj, "e", ww);
              if (!el.is_array()) format(ww + "e ist keine Liste");
              if (el.empty() || el.size() > static_cast<size_t>(ARR_BEATS_EINHEITEN_MAX))
                format(ww + "e hat " + std::to_string(el.size()) + " Einheiten, erlaubt sind 1 bis " + std::to_string(ARR_BEATS_EINHEITEN_MAX));
              const size_t e0 = snap->warp_beat.size();
              for (size_t ei = 0; ei < el.size(); ++ei) {
                const json& m = el[ei];
                const std::string we = ww + "e[" + std::to_string(ei) + "]";
                if (!m.is_array() || m.size() != 2 || !m[0].is_number() || !m[1].is_number()) format(we + " ist kein Paar [beat, frame]");
                const double b = m[0].get<double>(), fr = m[1].get<double>();
                if (!std::isfinite(b) || !std::isfinite(fr)) format(we + " nicht endlich");
                if (std::fabs(b) > 1e6) format(we + " beat außerhalb ±1e6");
                if (fr < 0.0 || fr > 1.1e12) format(we + " frame außerhalb 0 bis 1,1e12");
#ifndef CYPHERDJ_MUTATION_ARR_BEATS_OHNE_STEIGEND   // Fehlerfall: fallende Einheiten laden (beats_einheit fände die falsche)
                if (ei > 0 && !(b > snap->warp_beat.back())) format(we + " beat nicht streng steigend");
                if (ei > 0 && !(fr > snap->warp_frame.back())) format(we + " frame nicht streng steigend");
#endif
                snap->warp_beat.push_back(b);
                snap->warp_frame.push_back(fr);
              }
              w.e_n = static_cast<int32_t>(el.size());
              w.e_beat = snap->warp_beat.data() + e0;
              w.e_frame = snap->warp_frame.data() + e0;
              w.loop = static_cast<int32_t>(lp);
              w.huelle = static_cast<int32_t>(hu);
            }
            snap->warps.push_back(w);
            x.warp = &snap->warps.back();
          }
          snap->clips.push_back(x);
        }
        std::sort(snap->clips.begin() + static_cast<long>(c0), snap->clips.end(),
                  [](const ArrClip& a, const ArrClip& b) { return a.start_beat < b.start_beat; });
        sp.n_clips = static_cast<int>(snap->clips.size() - c0);
        sp.clips = sp.n_clips ? snap->clips.data() + c0 : nullptr;
      } else if (sp.art != ArrArt::strom) {   // container core K7: a strom track has neither clips nor notes
        const json& noten = feld(s, "noten", wo);
        if (!noten.is_array()) format(wo + "noten ist keine Liste");
        const size_t n0 = snap->noten.size();
        for (size_t ni = 0; ni < noten.size(); ++ni) {
          const json& n = noten[ni];
          const std::string wn = wo + "noten[" + std::to_string(ni) + "].";
          ArrNote x{};
          const std::string id = text(n, "id", wn);
          if (id.empty()) format(wn + "id leer");
          x.id = arr_id(id);
          x.beat = zahl(n, "beat", wn);
          x.laenge = zahl(n, "laenge", wn);
          if (x.beat < 0.0) format(wn + "beat negativ");
          if (!(x.laenge > 0.0)) format(wn + "laenge nicht positiv");
          const int64_t ton = ganz(n, "ton", wn), vel = ganz(n, "vel", wn);
          if (ton < 0 || ton > 127) format(wn + "ton außerhalb 0 bis 127");
          if (vel < 1 || vel > 127) format(wn + "vel außerhalb 1 bis 127");
          x.ton = static_cast<uint8_t>(ton);
          x.vel = static_cast<uint8_t>(vel);
          snap->noten.push_back(x);
        }
        std::sort(snap->noten.begin() + static_cast<long>(n0), snap->noten.end(),
                  [](const ArrNote& a, const ArrNote& b) { return a.beat < b.beat || (a.beat == b.beat && a.ton < b.ton); });
        sp.n_noten = static_cast<int>(snap->noten.size() - n0);
        sp.noten = sp.n_noten ? snap->noten.data() + n0 : nullptr;
        // ID-Index: aufsteigend, je Spur eindeutig
        std::vector<std::pair<uint64_t, int32_t>> ix;
        for (int i = 0; i < sp.n_noten; ++i) ix.push_back({sp.noten[i].id, i});
        std::sort(ix.begin(), ix.end());
        for (size_t i = 1; i < ix.size(); ++i)
          if (ix[i].first == ix[i - 1].first) format(wo + "Noten-ID doppelt");
        const size_t i0 = snap->noten_id.size();
        for (const auto& [id, i] : ix) {
          snap->noten_id.push_back(id);
          snap->noten_id_index.push_back(i);
        }
        sp.noten_id = sp.n_noten ? snap->noten_id.data() + i0 : nullptr;
        sp.noten_id_index = sp.n_noten ? snap->noten_id_index.data() + i0 : nullptr;
      }
      for (const char* fx_name : {"bend", "pegel"}) {   // tracker task 16: pitch and level events of a bk track, [[beat, value, glide in beats], ...] sorted by beat, only in /2 and /3
        if (!s.contains(fx_name)) continue;
        const std::string wf = wo + fx_name;
        if (!v2) format(wf + " exists only in cypherdj-arr/2");
        if (!(sp.art == ArrArt::intern && std::strcmp(sp.geraet, "bk") == 0)) format(wf + " exists only on a bk track");
        const json& fl = s.at(fx_name);
        if (!fl.is_array()) format(wf + " is not a list");
        const bool ist_pegel = fx_name[0] == 'p';
        const size_t f0 = snap->fx_punkte.size();
        for (size_t fi = 0; fi < fl.size(); ++fi) {
          const json& q = fl[fi];
          const std::string wq = wf + "[" + std::to_string(fi) + "]";
          if (!q.is_array() || q.size() != 3) format(wq + " is not [beat, value, glide]");
          if (!q[0].is_number() || !q[1].is_number() || !q[2].is_number()) format(wq + " has a non-number");
          ArrFxPunkt x{};
          x.beat = q[0].get<double>();
          const double w = q[1].get<double>(), g = q[2].get<double>();
          if (!std::isfinite(x.beat) || x.beat < 0.0) format(wq + " beat negative or not finite");
          if (!std::isfinite(w)) format(wq + " value not finite");
          if (ist_pegel && w < 0.0) format(wq + " pegel below 0");
          if (!std::isfinite(g) || g < 0.0) format(wq + " glide negative or not finite");
          x.wert = static_cast<float>(w);
          x.gleit = static_cast<float>(g);
          if (fi > 0 && x.beat < snap->fx_punkte.back().beat) format(wq + " beats fall");
          snap->fx_punkte.push_back(x);
        }
        const int fn = static_cast<int>(fl.size());
        const ArrFxPunkt* fp = fn ? snap->fx_punkte.data() + f0 : nullptr;
        if (ist_pegel) {
          sp.n_pegel = fn;
          sp.pegel = fp;
        } else {
          sp.n_bend = fn;
          sp.bend = fp;
        }
      }
      if (s.contains("auto")) {   // Automation Slice 1: lanes of this track, only in /2; one lane per (target, parameter), see AUTO_ZIELE
        if (!v2) format(wo + "auto exists only in cypherdj-arr/2");
        const json& al = s.at("auto");
        if (!al.is_array()) format(wo + "auto is not a list");
        const size_t l0 = snap->auto_lane_liste.size();
        for (size_t li = 0; li < al.size(); ++li) {
          const json& l = al[li];
          const std::string wl = wo + "auto[" + std::to_string(li) + "].";
          const std::string zname = text(l, "ziel", wl);
          const AutoZiel* az = nullptr;
          for (const AutoZiel& z : AUTO_ZIELE)
            if (zname == z.name) az = &z;
          if (!az) format(wl + "ziel " + zname + " unknown");
          if (az->geraet == 1 && !(sp.art == ArrArt::intern && std::strcmp(sp.geraet, "rb338") == 0))   // the four parameters are the RB-338's
            format(wl + "ziel " + zname + " only on an RB-338 track");
          if (az->geraet == 2 && !(sp.art == ArrArt::intern && std::strcmp(sp.geraet, "bk") == 0))   // 1.12 slice 7: the knobs are the Baukasten device's
            format(wl + "ziel " + zname + " only on a Baukasten (bk) track");
          bool relativ = false;   // 1.12 slice 5: a summand lane of the value stack; absent or false: an absolute lane (only in /2, like `auto` itself)
          if (l.contains("relativ")) {
            if (!l.at("relativ").is_boolean()) format(wl + "relativ is not a boolean");
            relativ = l.at("relativ").get<bool>();
          }
          if (relativ && az->nur_sprung) format(wl + "ziel " + zname + " takes no relative lane");
          if (az->ziel == ARR_AUTO_SEND) {   // a send lane automates an existing return of the playback, absolute only
            if (relativ) format(wl + "ziel " + zname + " takes no relative lane");
            if (!snap->ret_da[az->param]) format(wl + "ziel " + zname + ": the playback has no return " + std::to_string(az->param + 1));
          }
          for (size_t k = l0; k < snap->auto_lane_liste.size(); ++k)
#ifdef CYPHERDJ_MUTATION_ARR_REL_OHNE_EINDEUTIG   // error case: the uniqueness check ignores the flag, an absolute and a relative lane of one target count as "twice"
            if (snap->auto_lane_liste[k].ziel == az->ziel && snap->auto_lane_liste[k].param == az->param)
#else
            if (snap->auto_lane_liste[k].ziel == az->ziel && snap->auto_lane_liste[k].param == az->param && snap->auto_lane_liste[k].relativ == relativ)
#endif
              format(wl + "ziel " + zname + (relativ ? " relative twice on one track" : " twice on one track"));
          ArrAutoLane lane{};
          lese_auto_punkte(l, wl, *az, zname, relativ, *snap, lane);
          snap->auto_lane_liste.push_back(lane);
        }
        sp.n_auto = static_cast<int>(snap->auto_lane_liste.size() - l0);
        sp.auto_lanes = sp.n_auto ? snap->auto_lane_liste.data() + l0 : nullptr;
        snap->n_auto_lanes += sp.n_auto;
      }
      if (s.contains("chain_auto") && !v2) format(wo + "chain_auto exists only in cypherdj-arr/2");
      lese_kette_auto(s, wo, nr - 1, *snap);   // 1.12 slice 6: the insert-parameter and rack-macro lanes of this track
    }
    // 1.12 slice 6: the same for groups, the returns and the PM (their chains and racks are parsed above; the points go into the vector reserved above)
    if (j.contains("gruppen"))
      for (const json& g : j.at("gruppen")) lese_kette_auto(g, "gruppen[nr " + std::to_string(g.at("nr").get<int64_t>()) + "].", ARR_SPUREN + static_cast<int>(g.at("nr").get<int64_t>()) - 1, *snap);
    if (j.contains("pm")) lese_kette_auto(j.at("pm"), "pm.", ARR_KETTE_PM, *snap);
    for (const char* liste : {"returns", "gruppen"})   // the return, then the group fader lanes (/3): the points go into the vector reserved above
      if (j.contains(liste))
        for (const json& o : j.at(liste)) lese_fader_auto(o, std::string(liste) + "[nr " + std::to_string(o.at("nr").get<int64_t>()) + "].", liste[0] == 'g', static_cast<int>(o.at("nr").get<int64_t>()) - 1, *snap);
    if (j.contains("returns"))
      for (const json& r : j.at("returns")) lese_kette_auto(r, "returns[nr " + std::to_string(r.at("nr").get<int64_t>()) + "].", ARR_KETTE_RET0 + static_cast<int>(r.at("nr").get<int64_t>()) - 1, *snap);
    if (j.contains("mod")) {   // strand 6: the modulators (the tracks and returns are known now)
      if (!v3) format("mod exists only in cypherdj-arr/3");
      lese_mod(j, *snap);
    }
    // nested groups: the level and the order of every group, a cycle is refused (the server refuses it at the command too). Before the key check: the key rules read the levels.
    if (std::string m; !arr_gruppen_rechnen(*snap, &m)) format(m);
    snap->send_maske = v4 && live;
    if (j.contains("maschine_start")) {   // machine offline render: launch runs of a module playback (INTERFACES); only the render reads them
      if (!v4 || live) format("maschine_start exists only in a cypherdj-arr/4 playback without live");
      const json& ms = j.at("maschine_start");
      if (!ms.is_object() || !ms.contains("laeufe") || !ms.contains("periode")) format("maschine_start needs laeufe and periode");
      const json& ls = ms.at("laeufe");
      const auto zahl = [&](const json& w, const char* was) {
        if (!w.is_number() || !std::isfinite(w.get<double>())) format(std::string("maschine_start: ") + was + " is not a finite number");
        return w.get<double>();
      };
      if (!ls.is_array() || ls.empty() || ls.size() > static_cast<size_t>(ARR_MSTART_MAX))
        format("maschine_start.laeufe must be a list of 1 to " + std::to_string(ARR_MSTART_MAX) + " runs");
      ArrMStart& m = snap->mstart;
      for (size_t i = 0; i < ls.size(); ++i) {
        const std::string wr = "maschine_start.laeufe[" + std::to_string(i) + "]";
        if (!ls[i].is_array() || ls[i].size() != 2) format(wr + " is not [slot, beat]");
        if (!ls[i][0].is_number_integer() || ls[i][0].get<int64_t>() < 1 || ls[i][0].get<int64_t>() > ARR_MZELLEN)
          format(wr + ": slot outside 1 to " + std::to_string(ARR_MZELLEN));
        const double b = zahl(ls[i][1], "beat");
        if (b < 0.0 || (i == 0 && b != 0.0) || (i > 0 && !(b > m.beat[i - 1]))) format(wr + ": the first beat is 0, the beats strictly increase");
        m.slot[i] = static_cast<int8_t>(ls[i][0].get<int64_t>());
        m.beat[i] = b;
      }
      const double per = zahl(ms.at("periode"), "periode");
      if (per != 0.0 && !(per > m.beat[ls.size() - 1])) format("maschine_start.periode is 0 or greater than the last beat");
      m.periode = per;
      m.n = static_cast<int>(ls.size());
    }
    if (v4 && live) {   // K5: the live invariants (spec 7). Every track and every return belongs to a container: a track reaches a top group with a DJ output (never the PM), a return leads into a DJ output.
      // (send_ausser_modul is not checked here: the sends are rows, not data, D-K3; mischen() masks them structurally.)
      for (int t = 0; t < ARR_SPUREN; ++t) {
        const ArrSpur& sp = snap->spur[t];
        if (sp.nr == 0) continue;   // a gap: the slot is not in the file
        int g = sp.ausgang;
        if (g == 0) throw Abbruch("live_ohne_container", "spuren[nr " + std::to_string(sp.nr) + "]: a track of a live project must lead into a group with a DJ output, not into the production master");
        while (snap->gruppe_ausgang[g - 1] > 0) g = snap->gruppe_ausgang[g - 1];   // arr_gruppen_rechnen has refused cycles
        if (snap->gruppe_dj[g - 1] == 0)
          throw Abbruch("live_ohne_container", "spuren[nr " + std::to_string(sp.nr) + "]: its top group " + std::to_string(g) + " has no DJ output");
      }
      for (int r = 0; r < ARR_RETURNS; ++r)
        if (snap->ret_da[r] && snap->ret_dj[r] == 0)
          throw Abbruch("live_ohne_container", "returns[nr " + std::to_string(r + 1) + "]: a return of a live project must lead into a DJ output");
    }
    // 1.10 slice 5 U2a: every structural key against the table of docs/interfaces/schluessel_regeln.json (a source computed after the consumer, a strip keyed by itself, the PM)
    if (std::string m; !arr_schluessel_pruefe(*snap, &m)) format(m);
    // 1.10 slice 5 U1: the order the tracks run in when a stage listens to the post of another track; a track keyed by itself or a cycle is refused
    if (std::string m; !arr_schluessel_rechnen(*snap, &m)) format(m);
    // Linear phase is a render-only property (owner decision 2026-12-02: 42.7 ms of delay is unacceptable live). A snapshot for real-time playback (offline false: the load thread, the real-time
    // exports, freeze and tap) drops the property here: the stage plays as the normal IIR EQ with the same bands, its latency is the normal EQ's and the FIR engines and the 16-stage limit are never
    // touched. Only the offline render (offline true) keeps `linear` and the engine latency, and the delay compensation below counts it. The decision is made here, once, never in the callback.
    if (!offline)
      for (ArrKette& kt : snap->kette)
        for (int j = 0; j < kt.n && j < ARR_KETTE; ++j)
          if (kt.st[j].art == ArrInsArt::eq && kt.st[j].linear) {
            kt.st[j].linear = false;
            kt.st[j].statisch = true;   // still a static EQ (no dynamic bands, no key), like the linear render
            kt.st[j].latenz = 0;
          }
    // strand 13 slice 5 (plan D11): at most ARR_LIN_MOTOREN linear-phase EQ stages play at once (each holds an engine of the pool, bypassed or not; the offline render only, a real-time snapshot has none left)
    {
      int n_linear = 0;
      for (const ArrKette& kt : snap->kette)
        for (int j = 0; j < kt.n && j < ARR_KETTE; ++j) n_linear += kt.st[j].art == ArrInsArt::eq && kt.st[j].linear ? 1 : 0;
      if (n_linear > ARR_LIN_MOTOREN)
        throw Abbruch("zu_gross", "zu_viele_linear: " + std::to_string(n_linear) + " linear-phase EQ stages, at most " + std::to_string(ARR_LIN_MOTOREN) + " play at once");
    }
    // 1.10 slice 4b T13: the delays that align every path at the sums (spec 2.4); the routing and all chains are known now
    if (!arr_pdc_rechnen(*snap)) throw Abbruch("zu_gross", "pdc_zu_lang: the latency of the insert chains needs a delay longer than " + std::to_string(ARR_PDC_RING - 1) + " samples");
    // 1.10 slice 5 U2b (plan E9): the delay of every key against the input of its stage, from the arrival times of the table just computed; a key that needs a longer delay than the ring holds is refused
    if (std::string m; !arr_schluessel_versatz(*snap, &m)) format(m);
  } catch (const Abbruch& a) {
    for (int32_t sl : snap->bk_refs) cache.bk_gib(sl);   // S20: graph references taken so far
#ifndef CYPHERDJ_MUTATION_ARR_KIT_FEHLER_OHNE_GIB
    for (int32_t sl : snap->kit_refs) cache.kit_gib(sl);   // 1.9: kit references taken so far
#endif
    for (ArrAudio* x : geholt) cache.gib(x);
    erg.grund = a.grund;
    erg.meldung = pfad + ": " + a.what();
    return erg;
  } catch (const std::exception& e) {
    for (int32_t sl : snap->bk_refs) cache.bk_gib(sl);   // S20: graph references taken so far
#ifndef CYPHERDJ_MUTATION_ARR_KIT_FEHLER_OHNE_GIB
    for (int32_t sl : snap->kit_refs) cache.kit_gib(sl);   // 1.9: kit references taken so far
#endif
    for (ArrAudio* x : geholt) cache.gib(x);
    erg.grund = "format";
    erg.meldung = pfad + ": " + e.what();
    return erg;
  }
  if (std::string g, m; !cache.sperre(*snap, g, m)) {   // K1-Fix 8: Kopf und Felder gesperrt und gebucht
    for (int32_t sl : snap->bk_refs) cache.bk_gib(sl);   // S20: graph references taken so far
#ifndef CYPHERDJ_MUTATION_ARR_KIT_FEHLER_OHNE_GIB
    for (int32_t sl : snap->kit_refs) cache.kit_gib(sl);   // 1.9: kit references taken so far
#endif
    for (ArrAudio* x : geholt) cache.gib(x);
    erg.grund = g;
    erg.meldung = pfad + ": " + m;
    return erg;
  }
  snap->audios = geholt;
  erg.snap = std::move(snap);
  if (!offline) {   // per-track warnings reach the page server as a file beside the playback file: wiedergabe-<nr>.warnungen.json = [{spur, grund, meldung}] (no file = none)
    const std::string wpfad = pfad.substr(0, pfad.size() >= 5 ? pfad.size() - 5 : pfad.size()) + ".warnungen.json";
    if (erg.warnungen.empty()) {
      std::remove(wpfad.c_str());
    } else {
      json w = json::array();
      for (const ArrLadeWarnung& x : erg.warnungen) w.push_back({{"spur", x.spur}, {"grund", x.grund}, {"meldung", x.meldung}});
      std::ofstream(wpfad, std::ios::trunc) << w.dump();
    }
  }
  return erg;
}

}  // namespace cdj
