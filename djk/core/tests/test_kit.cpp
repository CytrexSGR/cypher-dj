// Plan 2026-09-27 Task 2: Kit laden (ADR 024). Gutes Kit mit zwei Klängen; jede Prüfung einzeln verletzt.
// 8E-4d T1 (schema 2): k1 every new field read back, k2 schema 1 refuses a new key by name, k3 tasten builds aliases, k4 a tasten overlap
// is refused, k5 the window limits, k6 lade_kits moves an alias of b to 128 + n with its source. Mutation KIT_TASTEN_IGNORIERT: k3 red.
// Kit level key (wave 28 K1): k7 a kit without gain_db (and with 0) loads bit-identical, k8 gain_db scales every sound once at load,
// k9 the range -24..12 and the type are checked in both schemas, k10 lade_kits scales each kit with its own key.
#include <unistd.h>

#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "cypherdj/kit.h"
#include "check.h"

namespace fs = std::filesystem;

static void f32(const fs::path& p, std::vector<float> d) {
  std::ofstream o(p, std::ios::binary);
  o.write(reinterpret_cast<const char*>(d.data()), (std::streamsize)(d.size() * sizeof(float)));
}
static void text(const fs::path& p, const std::string& t) { std::ofstream(p) << t; }
static const cdj::KitKlang* bei(const cdj::Kit& k, int n) { return n < cdj::KIT_KLAENGE ? &k.klang[n] : nullptr; }
static std::string fehler_von(const fs::path& ordner) {
  std::string f;
  auto k = cdj::lade_kit(ordner.string(), &f);
  PRUEF(!k);
  return f;
}

int main() {
  const fs::path dir = fs::path("/dev/shm") / ("test_kit_" + std::to_string(getpid()));
  fs::create_directories(dir / "gut");
  f32(dir / "gut/bd_0.f32", {0.5f, 0.5f, 0.25f, 0.25f});
  f32(dir / "gut/hh_0.f32", {0.1f, -0.1f});
  text(dir / "gut/kit.json", R"({"schema":1,"name":"gut","klaenge":[
    {"note":0,"name":"bd:0","datei":"bd_0.f32","frames":2},
    {"note":5,"name":"hh:0","datei":"hh_0.f32","frames":1}]})");
  std::string f;
  auto k = cdj::lade_kit((dir / "gut").string(), &f);
  PRUEF(k && f.empty());
  if (k) {
    PRUEF(k->n == 2 && k->name == "gut");
    PRUEF(k->klang[0].frames == 2 && k->klang[0].daten.size() == 4 && k->klang[0].daten[2] == 0.25f);
    PRUEF(k->klang[5].frames == 1 && k->klang[5].daten[1] == -0.1f && k->klang[5].name == "hh:0");
    PRUEF(k->klang[1].frames == 0);  // Note ohne Klang
  }
  // Fehlerfälle, je ein Ordner
  auto fall = [&](const char* name, const std::string& json, bool mit_daten = true) {
    fs::create_directories(dir / name);
    if (mit_daten) f32(dir / name / "bd_0.f32", {0.5f, 0.5f, 0.25f, 0.25f});
    text(dir / name / "kit.json", json);
    const std::string t = fehler_von(dir / name);
    std::printf("%s: %s\n", name, t.c_str());
    return t;
  };
  const std::string ok1 = R"({"note":0,"name":"bd:0","datei":"bd_0.f32","frames":2})";
  PRUEF(fall("schema", R"({"schema":3,"klaenge":[)" + ok1 + "]}").find("schema") != std::string::npos);
  PRUEF(fall("leer", R"({"schema":1,"klaenge":[]})").find("keine klaenge") != std::string::npos);
  PRUEF(fall("note", R"({"schema":1,"klaenge":[{"note":128,"name":"x","datei":"bd_0.f32","frames":2}]})").find("note 128") != std::string::npos);
  PRUEF(fall("doppelt", R"({"schema":1,"klaenge":[)" + ok1 + "," + ok1 + "]}").find("doppelt") != std::string::npos);
  PRUEF(fall("pfad", R"({"schema":1,"klaenge":[{"note":0,"name":"x","datei":"../gut/bd_0.f32","frames":2}]})").find("unzulaessig") != std::string::npos);
  PRUEF(fall("groesse", R"({"schema":1,"klaenge":[{"note":0,"name":"x","datei":"bd_0.f32","frames":3}]})").find("Groesse") != std::string::npos);
  PRUEF(fall("fehlt", R"({"schema":1,"klaenge":[)" + ok1 + "]}", false).find("fehlt") != std::string::npos);
  // Load-time length limit (60 s = 2 880 000 frames per sound): 59 s loads, 61 s is refused before a byte is read
  {
    fs::create_directories(dir / "lang");
    const int64_t f59 = 59 * 48000;
    f32(dir / "lang/lang.f32", std::vector<float>((size_t)f59 * 2, 0.25f));
    text(dir / "lang/kit.json", R"({"schema":1,"name":"lang","klaenge":[{"note":0,"name":"x:0","datei":"lang.f32","frames":)" + std::to_string(f59) + "}]}");
    std::string fl;
    auto kl = cdj::lade_kit((dir / "lang").string(), &fl);
    PRUEF(kl && fl.empty() && kl->klang[0].frames == f59 && kl->klang[0].daten.size() == (size_t)f59 * 2);
    PRUEF(cdj::KIT_MAX_FRAMES == 60 * 48000);
    const int64_t f61 = 61 * 48000;
    text(dir / "lang/kit.json", R"({"schema":1,"name":"lang","klaenge":[{"note":0,"name":"x:0","datei":"lang.f32","frames":)" + std::to_string(f61) + "}]}");
    const std::string t61 = fehler_von(dir / "lang");
    PRUEF(t61.find("frames " + std::to_string(f61)) != std::string::npos);
    fs::remove(dir / "lang/lang.f32");
  }
  fs::create_directories(dir / "nan");
  f32(dir / "nan/bd_0.f32", {0.5f, NAN, 0.25f, 0.25f});
  text(dir / "nan/kit.json", R"({"schema":1,"klaenge":[)" + ok1 + "]}");
  PRUEF(fehler_von(dir / "nan").find("NaN") != std::string::npos);
  PRUEF(fehler_von(dir / "gibt_es_nicht").find("kit.json: fehlt") != std::string::npos);
  // MVP 2 Scheibe 3 (E2): zwei Kits zu einem verschmolzen (kit:<a>+<b>). "gut" hat Noten 0 und 5.
  {
    fs::create_directories(dir / "rec");
    f32(dir / "rec/rec0_0.f32", {0.75f, 0.75f, 0.5f, 0.5f, 0.25f, 0.25f});
    text(dir / "rec/kit.json", R"({"schema":1,"name":"rec","klaenge":[
      {"note":112,"name":"rec0:0","datei":"rec0_0.f32","frames":3}]})");
    std::string f2;
    auto m = cdj::lade_kits((dir / "gut").string(), (dir / "rec").string(), &f2);
    PRUEF(m && f2.empty());
    if (m) {
      PRUEF(m->n == 3 && m->name == "gut+rec");
      PRUEF(m->klang[0].frames == 2 && m->klang[5].name == "hh:0");
      PRUEF(bei(*m, 128 + 112) && bei(*m, 128 + 112)->frames == 3 && bei(*m, 128 + 112)->name == "rec0:0" && bei(*m, 128 + 112)->daten[4] == 0.25f);  // F08: Zusatz-Kit auf 128 + note
    }
    // zweites Kit fehlt ganz (erster Start, noch kein Mitschnitt übergeben): nur das erste, kein Fehler
    auto nur = cdj::lade_kits((dir / "gut").string(), (dir / "rec_fehlt").string(), &f2);
    PRUEF(nur && nur->n == 2 && nur->name == "gut");
    // F08 (Glanz 2.4.2): dieselbe Note in beiden ist kein Fehler mehr, b liegt auf 128 + note
    fs::create_directories(dir / "kollision");
    f32(dir / "kollision/x_0.f32", {0.1f, 0.1f});
    text(dir / "kollision/kit.json", R"({"schema":1,"klaenge":[{"note":5,"name":"x:0","datei":"x_0.f32","frames":1}]})");
    std::string f3;
    auto k2 = cdj::lade_kits((dir / "gut").string(), (dir / "kollision").string(), &f3);
    PRUEF(k2 && f3.empty());
    if (k2) PRUEF(k2->n == 3 && k2->klang[5].name == "hh:0" && bei(*k2, 128 + 5) && bei(*k2, 128 + 5)->name == "x:0");
    // F08 Fehlerfall am Bestand: 112 Klänge in a (wie battery) und 38 in b auf 73..110 (wie rec): 150 > 128
    auto kit_mit = [&](const std::string& name, int ab, int anzahl) {
      fs::create_directories(dir / name);
      std::string j = R"({"schema":1,"name":")" + name + R"(","klaenge":[)";
      for (int i = 0; i < anzahl; ++i) {
        const std::string d = name + std::to_string(i) + ".f32";
        f32(dir / name / d, {0.1f, 0.1f});
        j += (i ? "," : "") + std::string(R"({"note":)") + std::to_string(ab + i) + R"(,"name":")" + name +
             std::to_string(i) + R"(:0","datei":")" + d + R"(","frames":1})";
      }
      text(dir / name / "kit.json", j + "]}");
    };
    kit_mit("voll", 0, 112);
    kit_mit("zus", 73, 38);
    std::string f5;
    auto gross = cdj::lade_kits((dir / "voll").string(), (dir / "zus").string(), &f5);
    std::printf("F08: voll+zus %s %s\n", gross ? "geladen" : "abgelehnt:", f5.c_str());
    PRUEF(gross && f5.empty());
    if (gross) PRUEF(gross->n == 150 && gross->klang[73].name == "voll73:0" && bei(*gross, 128 + 73) &&
                     bei(*gross, 128 + 73)->name == "zus0:0" && bei(*gross, 128 + 110) && bei(*gross, 128 + 110)->name == "zus37:0");
    // zweites Kit vorhanden, aber kaputt → Fehler (nicht still ohne es weiter)
    std::string f4;
    PRUEF(!cdj::lade_kits((dir / "gut").string(), (dir / "schema").string(), &f4) && f4.find("schema") != std::string::npos);
  }
  // 8E-4d T1: schema 2
  {
    fs::create_directories(dir / "s2");
    f32(dir / "s2/a.f32", std::vector<float>(2 * 100, 0.5f));
    f32(dir / "s2/b.f32", std::vector<float>(2 * 50, 0.25f));
    text(dir / "s2/kit.json", R"({"schema":2,"name":"s2","klaenge":[
      {"note":0,"name":"a:0","datei":"a.f32","frames":100,"halbton":-3.5,"start":10,"ende":90,"attack_ms":5,"release_ms":20.5,"halten":true,"choke":7,"tasten":[0,12]},
      {"note":20,"name":"b:0","datei":"b.f32","frames":50}]})");
    std::string f2;
    auto k2 = cdj::lade_kit((dir / "s2").string(), &f2);
    std::printf("k1: %s\n", f2.c_str());
    PRUEF(k2 && f2.empty());   // k1
    if (k2) {
      const cdj::KitKlang& a = k2->klang[0];
      PRUEF(a.halbton == -3.5 && a.start == 10 && a.ende == 90 && a.attack_ms == 5.0f && a.release_ms == 20.5f && a.halten && a.choke == 7);
      PRUEF(a.tasten_lo == 0 && a.tasten_hi == 12 && k2->hat_halten && k2->n == 2);
      PRUEF(k2->klang[20].ende == 50 && k2->klang[20].start == 0 && !k2->klang[20].halten && k2->klang[20].quelle == -1);
      PRUEF(k2->klang[5].quelle == 0 && k2->klang[5].folge == 5.0f && k2->klang[5].frames == 0);   // k3
      PRUEF(k2->klang[12].quelle == 0 && k2->klang[12].folge == 12.0f && k2->klang[13].quelle == -1);
      cdj::KitEinsatz e;
      PRUEF(cdj::kit_einsatz(*k2, 5, cdj::KitEvParam{}, &e) && e.klang == &k2->klang[0] && e.a == 10 && e.b == 90 && e.halten && e.gruppe == 7);
      PRUEF(std::fabs(e.rate - std::exp2(1.5 / 12.0)) < 1e-12 && e.att == 240 && e.rel == 984);
      PRUEF(!cdj::kit_einsatz(*k2, 13, cdj::KitEvParam{}, &e));   // outside the range: no sound
      PRUEF(cdj::kit_einsatz(*k2, 20, cdj::KitEvParam{}, &e) && e.rate == 1.0 && e.a == 0 && e.b == 50 && !e.halten && e.gruppe == 0);
    }
    // schema 1 kits keep their meaning: no alias, no hold, the window is the whole sound
    if (k) PRUEF(!k->hat_halten && k->klang[0].ende == 2 && k->klang[1].quelle == -1);
  }
  const std::string ok2 = R"({"note":0,"name":"bd:0","datei":"bd_0.f32","frames":2)";
  {  // k2: schema 1 with a schema 2 key is refused by name
    const std::string t = fall("s1halbton", R"({"schema":1,"klaenge":[)" + ok2 + R"(,"halbton":3}]})");
    PRUEF(t.find("halbton") != std::string::npos && t.find("schema 2") != std::string::npos);
    PRUEF(fall("s1choke", R"({"schema":1,"klaenge":[)" + ok2 + R"(,"choke":1}]})").find("choke gibt es erst in schema 2") != std::string::npos);
    PRUEF(fall("s2halb", R"({"schema":2,"klaenge":[)" + ok2 + R"(,"halbton":49}]})").find("halbton") != std::string::npos);
    PRUEF(fall("s2choke", R"({"schema":2,"klaenge":[)" + ok2 + R"(,"choke":256}]})").find("choke") != std::string::npos);
    PRUEF(fall("s2tasten", R"({"schema":2,"klaenge":[)" + ok2 + R"(,"tasten":[1,5]}]})").find("tasten") != std::string::npos);
  }
  {  // k4: a tasten range over another sound's note, and two ranges that overlap
    fs::create_directories(dir / "ueber");
    f32(dir / "ueber/x.f32", std::vector<float>(16, 0.1f));
    text(dir / "ueber/kit.json", R"({"schema":2,"klaenge":[{"note":0,"name":"x:0","datei":"x.f32","frames":8,"tasten":[0,5]},
      {"note":3,"name":"y:0","datei":"x.f32","frames":8}]})");
    const std::string t1 = fehler_von(dir / "ueber");
    std::printf("k4: %s\n", t1.c_str());
    PRUEF(t1.find("tasten") != std::string::npos && t1.find("x:0") != std::string::npos && t1.find("y:0") != std::string::npos);
    text(dir / "ueber/kit.json", R"({"schema":2,"klaenge":[{"note":0,"name":"x:0","datei":"x.f32","frames":8,"tasten":[0,5]},
      {"note":9,"name":"y:0","datei":"x.f32","frames":8,"tasten":[4,9]}]})");
    const std::string t2 = fehler_von(dir / "ueber");
    std::printf("k4: %s\n", t2.c_str());
    PRUEF(t2.find("ueberlappen") != std::string::npos);
  }
  {  // k5: window limits
    fs::create_directories(dir / "fenster");
    f32(dir / "fenster/x.f32", std::vector<float>(16, 0.1f));
    text(dir / "fenster/kit.json", R"({"schema":2,"klaenge":[{"note":0,"name":"x:0","datei":"x.f32","frames":8,"ende":9}]})");
    PRUEF(fehler_von(dir / "fenster").find("ende 9 > frames 8") != std::string::npos);
    text(dir / "fenster/kit.json", R"({"schema":2,"klaenge":[{"note":0,"name":"x:0","datei":"x.f32","frames":8,"start":2,"ende":5}]})");
    PRUEF(fehler_von(dir / "fenster").find("ende - start < 4") != std::string::npos);
    text(dir / "fenster/kit.json", R"({"schema":2,"klaenge":[{"note":0,"name":"x:0","datei":"x.f32","frames":8,"start":2,"ende":6}]})");
    std::string f5;
    PRUEF(cdj::lade_kit((dir / "fenster").string(), &f5) != nullptr);
  }
  {  // k6: lade_kits moves an alias of b with its source
    std::string f6;
    auto m = cdj::lade_kits((dir / "gut").string(), (dir / "s2").string(), &f6);
    PRUEF(m && f6.empty());
    if (m) {
      PRUEF(m->klang[128 + 5].quelle == 128 && m->klang[128 + 5].folge == 5.0f && m->klang[128].frames == 100 && m->hat_halten);
      cdj::KitEinsatz e;
      PRUEF(cdj::kit_einsatz(*m, 128 + 5, cdj::KitEvParam{}, &e) && e.klang == &m->klang[128]);
      PRUEF(m->n == 4);   // 2 + 2 sounds, aliases do not count
    }
  }
  {  // k7: a kit without the key, and one with gain_db 0, load the file bytes unchanged (bit for bit)
    fs::create_directories(dir / "pegel");
    const std::vector<float> roh = {0.5f, -0.25f, 0.1f, 0.3f, 1.0f, -1.0f, 1e-7f, -3.5f};
    f32(dir / "pegel/x.f32", roh);
    const std::string klg = R"("klaenge":[{"note":3,"name":"x:0","datei":"x.f32","frames":4},{"note":4,"name":"y:0","datei":"x.f32","frames":4}])";
    text(dir / "pegel/kit.json", R"({"schema":1,"name":"p",)" + klg + "}");
    std::string f7;
    auto ohne = cdj::lade_kit((dir / "pegel").string(), &f7);
    PRUEF(ohne && f7.empty());
    text(dir / "pegel/kit.json", R"({"schema":1,"name":"p","gain_db":0,)" + klg + "}");
    auto null_db = cdj::lade_kit((dir / "pegel").string(), &f7);
    PRUEF(null_db && f7.empty());
    if (ohne && null_db) {
      PRUEF(ohne->gain_db == 0.0 && null_db->gain_db == 0.0);
      for (const auto* kit : {ohne.get(), null_db.get()})
        for (int n : {3, 4}) PRUEF(kit->klang[n].daten.size() == roh.size() && std::memcmp(kit->klang[n].daten.data(), roh.data(), roh.size() * sizeof(float)) == 0);
    }
  }
  {  // k8: gain_db multiplies every sample of every sound once, in a schema 1 and in a schema 2 kit
    const std::vector<float> roh = {0.5f, -0.25f, 0.1f, 0.3f, 1.0f, -1.0f, 1e-7f, -3.5f};
    const std::string klg = R"("klaenge":[{"note":3,"name":"x:0","datei":"x.f32","frames":4},{"note":4,"name":"y:0","datei":"x.f32","frames":4}])";
    for (int schema : {1, 2}) {
      text(dir / "pegel/kit.json", R"({"schema":)" + std::to_string(schema) + R"(,"name":"p","gain_db":-6.0,)" + klg + "}");
      std::string f8;
      auto k8 = cdj::lade_kit((dir / "pegel").string(), &f8);
      PRUEF(k8 && f8.empty());
      if (!k8) continue;
      PRUEF(k8->gain_db == -6.0);
      const float g = static_cast<float>(std::pow(10.0, -6.0 / 20.0));
      for (int n : {3, 4})
        for (size_t i = 0; i < roh.size(); ++i) PRUEF(k8->klang[n].daten[i] == roh[i] * g);
    }
    text(dir / "pegel/kit.json", R"({"schema":1,"name":"p","gain_db":12,)" + klg + "}");   // the upper edge, an integer in JSON
    std::string f8b;
    auto hoch = cdj::lade_kit((dir / "pegel").string(), &f8b);
    PRUEF(hoch && std::fabs(hoch->klang[3].daten[0] - 0.5f * 3.98107171f) < 1e-6f);
    text(dir / "pegel/kit.json", R"({"schema":1,"name":"p","gain_db":-24,)" + klg + "}");   // the lower edge
    auto tief = cdj::lade_kit((dir / "pegel").string(), &f8b);
    PRUEF(tief && std::fabs(tief->klang[3].daten[0] - 0.5f * 0.0630957344f) < 1e-7f);
  }
  {  // k9: out of range or not a number is refused by name, nothing is clamped
    const std::string klg = R"("klaenge":[{"note":3,"name":"x:0","datei":"x.f32","frames":4}])";
    for (const char* wert : {"-24.5", "12.5", "\"laut\"", "null", "true", "[1]"}) {
      text(dir / "pegel/kit.json", std::string(R"({"schema":1,"name":"p","gain_db":)") + wert + "," + klg + "}");
      const std::string t = fehler_von(dir / "pegel");
      std::printf("k9 %s: %s\n", wert, t.c_str());
      PRUEF(t.find("gain_db") != std::string::npos);
    }
  }
  {  // k10: lade_kits scales a with its key and b with its own key (the key belongs to the kit, not to the merged kit)
    fs::create_directories(dir / "kb");
    f32(dir / "kb/x.f32", {1.0f, 1.0f});
    text(dir / "kb/kit.json", R"({"schema":1,"name":"kb","gain_db":-12,"klaenge":[{"note":3,"name":"z:0","datei":"x.f32","frames":1}]})");
    text(dir / "pegel/kit.json", R"({"schema":1,"name":"p","gain_db":6,"klaenge":[{"note":3,"name":"x:0","datei":"x.f32","frames":4}]})");
    std::string f10;
    auto m = cdj::lade_kits((dir / "pegel").string(), (dir / "kb").string(), &f10);
    PRUEF(m && f10.empty());
    if (m) {
      PRUEF(std::fabs(m->klang[3].daten[0] - 0.5f * static_cast<float>(std::pow(10.0, 6.0 / 20.0))) < 1e-6f);
      PRUEF(std::fabs(m->klang[128 + 3].daten[0] - static_cast<float>(std::pow(10.0, -12.0 / 20.0))) < 1e-6f);
    }
  }
  fs::remove_all(dir);
  PRUEF_ENDE();
}
