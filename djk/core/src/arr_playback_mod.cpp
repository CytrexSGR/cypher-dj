// Reader of the modulators of the playback file (`mod`), split out of arr_playback_read.cpp as a pure move.
#include "arr_playback_intern.h"

namespace cdj {
namespace wiedergabe_intern {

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
        if (az->geraet == 3) format(wz + "ziel " + zname + " takes no modulator (a Surge CC is absolute)");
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

}  // namespace wiedergabe_intern
}  // namespace cdj
