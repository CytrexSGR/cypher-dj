// Plan 2026-09-27 Task 2: Kit laden (ADR 024). Gutes Kit mit zwei Klängen; jede Prüfung einzeln verletzt.
// 8E-4d T1 (schema 2): k1 every new field read back, k2 schema 1 refuses a new key by name, k3 tasten builds aliases, k4 a tasten overlap
// is refused, k5 the window limits, k6 lade_kits moves an alias of b to 128 + n with its source. Mutation KIT_TASTEN_IGNORIERT: k3 red.
// Kit level key (wave 28 K1): k7 a kit without gain_db (and with 0) loads bit-identical, k8 gain_db scales every sound once at load,
// k9 the range -24..12 and the type are checked in both schemas, k10 lade_kits scales each kit with its own key.
// Rack W2-B (schema 3, plan 2026-12-16): k11 a file with every pad key loads and reads back, k12 every key outside its limits (and of the wrong
// type) is refused with its key name, k13 a schema 3 key in schema 1 or 2 is refused by name and `fassung_von` is tolerated everywhere, k14 a
// loop needs `halten`, k15 loop_begin and loop_end are clamped into the pad window, k16 groups, k17 lade_kits moves the groups of b, k18 humanize
// keys, k19 the stream loader reads schema 3 too. Mutation: a parser that reads a schema 3 key without the schema check turns k13 red.
// Rack W3-A (implicit round robin): k20 a kit without a `gruppen` key gets one rr group per bank with "<s>:0" and "<s>:1" at least (variants without a gap, at
// most 32), kept apart from `gruppen`; the opt-out `"gruppen": []` and an explicit list give none; the stream loader makes them too.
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
  PRUEF(fall("schema", R"({"schema":4,"klaenge":[)" + ok1 + "]}").find("schema ist nicht 1, 2 oder 3") != std::string::npos);   // 3 is a schema since W2-B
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

  // ---- Rack W2-B: schema 3 -------------------------------------------------------------------------------------------------------------------
  // one sound of 1000 frames (window 200..600 where a test needs one) and a second sound without keys
  fs::create_directories(dir / "s3");
  f32(dir / "s3/a.f32", std::vector<float>(2 * 1000, 0.5f));
  f32(dir / "s3/b.f32", std::vector<float>(2 * 1000, 0.25f));
  auto s3json = [&](int schema, const std::string& kopf, const std::string& klang_a, const std::string& weitere = "") {
    return std::string(R"({"schema":)") + std::to_string(schema) + R"(,"name":"s3",)" + kopf + R"("klaenge":[{"note":0,"name":"x:0","datei":"a.f32","frames":1000)" +
           (klang_a.empty() ? "" : "," + klang_a) + R"(},{"note":1,"name":"y:0","datei":"b.f32","frames":1000})" + weitere + "]}";
  };
  auto s3fehler = [&](const std::string& json) {
    text(dir / "s3/kit.json", json);
    return fehler_von(dir / "s3");
  };
  auto s3laden = [&](const std::string& json, std::string* fe = nullptr) {
    text(dir / "s3/kit.json", json);
    std::string tmp;
    return cdj::lade_kit((dir / "s3").string(), fe ? fe : &tmp);
  };
  {  // k11: every pad key at once (schema 3 also keeps the schema 2 keys), the mask has all 27 bits, every member reads back
    std::string fe;
    auto k3 = s3laden(s3json(3, R"("humanize_ms":12.5,"humanize_vel":0.25,"fassung_von":"alt","gruppen":[],)",
                             R"("halbton":2,"start":100,"ende":900,"halten":true,"humanize_ms":3,"humanize_vel":0.5,)"
                             R"("pan":0.25,"cutoff":800,"resonance":12,"hcutoff":120,"hresonance":3.5,"bandf":2500,"bandq":4,"lpenv":-2.5,)"
                             R"("lpattack":0.01,"lpdecay":0.2,"lpsustain":0.3,"lprelease":0.4,"ftype":"ladder","shape":0.6,"distort":1.5,)"
                             R"("crush":6,"coarse":8,"decay":0.35,"sustain":0.5,"room":0.2,"delay":0.1,"gain":2,"accelerate":-0.5,)"
                             R"("loop":true,"loop_begin":0.25,"loop_end":0.75,"nudge":-0.01)"), &fe);
    std::printf("k11: %s\n", fe.c_str());
    PRUEF(k3 && fe.empty());
    if (k3) {
      const cdj::KitKlangParam& p = k3->klang[0].param;
      PRUEF(p.gesetzt == (1u << cdj::KP_ANZAHL) - 1u);
      PRUEF(p.pan == 0.25f && p.cutoff == 800.0f && p.resonance == 12.0f && p.hcutoff == 120.0f && p.hresonance == 3.5f && p.bandf == 2500.0f);
      PRUEF(p.bandq == 4.0f && p.lpenv == -2.5f && p.lpattack == 0.01f && p.lpdecay == 0.2f && p.lpsustain == 0.3f && p.lprelease == 0.4f);
      PRUEF(p.ftype == 1 && p.shape == 0.6f && p.distort == 1.5f && p.crush == 6.0f && p.coarse == 8.0f && p.decay == 0.35f && p.sustain == 0.5f);
      PRUEF(p.room == 0.2f && p.delay == 0.1f && p.gain == 2.0f && p.accelerate == -0.5f && p.loop && p.loop_begin == 0.25f && p.loop_end == 0.75f);
      PRUEF(p.nudge == -0.01f);
      PRUEF(k3->klang[0].halbton == 2.0 && k3->klang[0].start == 100 && k3->klang[0].ende == 900 && k3->klang[0].halten);   // schema 2 keys still read
      PRUEF(k3->klang[1].param.gesetzt == 0 && k3->klang[1].param.pan == 0.5f);   // the other sound stays neutral
      PRUEF(k3->n_gruppen == 0 && k3->gruppen_explizit == 1);   // "gruppen": [] is the explicit opt-out
    }
    // ftype: all three strings, the index is the position
    int i = 0;
    for (const char* ft : {"12db", "ladder", "24db"}) {
      auto kf = s3laden(s3json(3, "", std::string(R"("ftype":")") + ft + "\""));
      PRUEF(kf && kf->klang[0].param.ftype == i && kf->klang[0].param.gesetzt == (1u << cdj::KP_FTYPE));
      ++i;
    }
    // a schema 3 file with no schema 3 key is just a kit: neutral, no explicit group flag
    auto leer = s3laden(s3json(3, "", ""));
    PRUEF(leer && leer->klang[0].param.gesetzt == 0 && leer->n_gruppen == 0 && leer->gruppen_explizit == 0);
  }
  {  // k12: every key outside its limits (just below the minimum, just above the maximum) and of the wrong type is refused with its key name
    for (int r = 0; r < cdj::KP_ANZAHL; ++r) {
      const cdj::KitParamFeld& fd = cdj::KIT_PARAM_FELDER[r];
      const std::string key = fd.schluessel;
      const std::string halten = (r == cdj::KP_LOOP) ? R"(,"halten":true)" : "";
      auto mit = [&](const std::string& wert) { return s3fehler(s3json(3, "", "\"" + key + "\":" + wert + halten)); };
      const auto nennt = [&](const std::string& t) { return t.find("): " + key + " ") != std::string::npos; };
      if (fd.art == cdj::KP_ZAHL) {
        char lo[48], hi[48];
        std::snprintf(lo, sizeof lo, "%.17g", fd.min - (fd.max - fd.min) * 1e-3);
        std::snprintf(hi, sizeof hi, "%.17g", fd.max + (fd.max - fd.min) * 1e-3);
        const std::string t1 = mit(lo), t2 = mit(hi);
        std::printf("k12 %s: %s | %s\n", key.c_str(), t1.c_str(), t2.c_str());
        PRUEF(nennt(t1) && t1.find("ausserhalb") != std::string::npos);
        PRUEF(nennt(t2) && t2.find("ausserhalb") != std::string::npos);
        PRUEF(nennt(mit("\"laut\"")) && nennt(mit("null")) && nennt(mit("true")) && nennt(mit("[1]")));
        // the edges themselves load (loop_begin and loop_end have their own cross check, see k15)
        if (r != cdj::KP_LOOP_BEGIN && r != cdj::KP_LOOP_END) {
          char e0[48], e1[48];
          std::snprintf(e0, sizeof e0, "%.17g", fd.min);
          std::snprintf(e1, sizeof e1, "%.17g", fd.max);
          auto k0 = s3laden(s3json(3, "", "\"" + key + "\":" + e0 + halten));
          auto k1 = s3laden(s3json(3, "", "\"" + key + "\":" + e1 + halten));
          PRUEF(k0 && k1 && k0->klang[0].param.gesetzt == (1u << r) && k1->klang[0].param.gesetzt == (1u << r));
        }
      } else if (fd.art == cdj::KP_SCHALTER) {
        PRUEF(nennt(mit("1")) && nennt(mit("0")) && nennt(mit("\"true\"")) && nennt(mit("null")));   // a bool, not a number
      } else {   // ftype
        PRUEF(nennt(mit("1")) && nennt(mit("0")) && nennt(mit("\"foo\"")) && nennt(mit("\"24DB\"")) && nennt(mit("null")));
      }
    }
    // loop_begin at its maximum equals loop_end's default: not a window any more, so refused by the loop check, not by the range
    PRUEF(s3laden(s3json(3, "", R"("loop_begin":1)")) == nullptr);
    // the wire flag is not a kit.json key
    PRUEF(s3laden(s3json(3, "", R"("variante":1)")) != nullptr);   // unknown keys stay tolerated (they are not read)
  }
  {  // k13: a schema 3 key in schema 1 and 2 is refused by name; fassung_von is tolerated at every schema
    for (int schema : {1, 2}) {
      for (int r = 0; r < cdj::KP_ANZAHL; ++r) {
        const std::string key = cdj::KIT_PARAM_FELDER[r].schluessel;
        const std::string wert = r == cdj::KP_FTYPE ? "\"24db\"" : r == cdj::KP_LOOP ? "false" : "0.5";
        const std::string t = s3fehler(s3json(schema, "", "\"" + key + "\":" + wert));
        PRUEF(t.find("): " + key + " gibt es erst in schema 3") != std::string::npos);
      }
      for (const char* key : {"humanize_ms", "humanize_vel"}) {
        PRUEF(s3fehler(s3json(schema, "", std::string("\"") + key + "\":0.1")).find(std::string("): ") + key + " gibt es erst in schema 3") != std::string::npos);
        PRUEF(s3fehler(s3json(schema, std::string("\"") + key + "\":0.1,", "")).find(std::string(key) + " gibt es erst in schema 3") != std::string::npos);
      }
      PRUEF(s3fehler(s3json(schema, R"("gruppen":[],)", "")).find("gruppen gibt es erst in schema 3") != std::string::npos);
      // the refusal names the kit file, like every other
      PRUEF(s3fehler(s3json(schema, "", R"("cutoff":800)")).find("kit.json:") != std::string::npos);
    }
    for (int schema : {1, 2, 3}) {
      std::string fe;
      auto k = s3laden(s3json(schema, R"("fassung_von":"techno",)", ""), &fe);
      PRUEF(k && fe.empty() && k->n == 2 && k->n_gruppen == 0 && k->gruppen_explizit == 0);   // a tolerated key, no schema 3 effect
    }
  }
  {  // k14: a pad with loop and no hold would never end: refused at load, with the key names; loop false needs nothing
    const std::string t = s3fehler(s3json(3, "", R"("loop":true)"));
    std::printf("k14: %s\n", t.c_str());
    PRUEF(t.find("loop") != std::string::npos && t.find("halten") != std::string::npos);
    PRUEF(s3fehler(s3json(3, "", R"("loop":true,"halten":false)")).find("halten") != std::string::npos);
    PRUEF(s3laden(s3json(3, "", R"("loop":true,"halten":true)")) != nullptr);
    auto aus = s3laden(s3json(3, "", R"("loop":false)"));
    PRUEF(aus && !aus->klang[0].param.loop && aus->klang[0].param.gesetzt == (1u << cdj::KP_LOOP));
    // loop_begin or loop_end alone do not need a hold (they only matter when a hit says loop)
    PRUEF(s3laden(s3json(3, "", R"("loop_begin":0.1,"loop_end":0.9)")) != nullptr);
  }
  {  // k15: loop_begin and loop_end are fractions of the whole buffer, clamped into the pad window [start, ende) = [200, 600) of 1000 frames
    const std::string fenster = R"("start":200,"ende":600,)";
    auto k = s3laden(s3json(3, "", fenster + R"("loop_begin":0.0,"loop_end":1.0)"));   // both outside: pulled to the window
    PRUEF(k && k->klang[0].param.loop_begin == 0.2f && k->klang[0].param.loop_end == 0.6f);
    k = s3laden(s3json(3, "", fenster + R"("loop_begin":0.3,"loop_end":0.5)"));   // inside: unchanged
    PRUEF(k && k->klang[0].param.loop_begin == 0.3f && k->klang[0].param.loop_end == 0.5f);
    k = s3laden(s3json(3, "", fenster + R"("loop_begin":0.1)"));   // only one key: the other stays unset at its default, and is not touched
    PRUEF(k && k->klang[0].param.loop_begin == 0.2f && k->klang[0].param.loop_end == 1.0f && k->klang[0].param.gesetzt == (1u << cdj::KP_LOOP_BEGIN));
    // after the clamp begin must lie before end: end entirely before the window, begin entirely behind it, an empty span
    const std::string t1 = s3fehler(s3json(3, "", fenster + R"("loop_end":0.1)"));
    const std::string t2 = s3fehler(s3json(3, "", fenster + R"("loop_begin":0.7)"));
    const std::string t3 = s3fehler(s3json(3, "", fenster + R"("loop_begin":0.4,"loop_end":0.4)"));
    const std::string t4 = s3fehler(s3json(3, "", fenster + R"("loop_begin":0.5,"loop_end":0.4)"));
    std::printf("k15: %s | %s | %s | %s\n", t1.c_str(), t2.c_str(), t3.c_str(), t4.c_str());
    for (const std::string* t : {&t1, &t2, &t3, &t4}) PRUEF(t->find("loop_begin") != std::string::npos && t->find("loop_end") != std::string::npos);
    // a window that is the whole sound: the fractions pass through
    k = s3laden(s3json(3, "", R"("loop_begin":0.125,"loop_end":0.875)"));
    PRUEF(k && k->klang[0].param.loop_begin == 0.125f && k->klang[0].param.loop_end == 0.875f);
    // less than one frame of loop is not a loop
    PRUEF(s3fehler(s3json(3, "", R"("loop_begin":0.5,"loop_end":0.5004)")).find("loop_end") != std::string::npos);
  }
  {  // k16: groups
    auto gruppen = [&](const std::string& g, std::string* fe = nullptr) {
      // five sounds on notes 0..4 (x, y, then three more) so groups have members; b.f32 is shared
      std::string j = R"({"schema":3,"name":"g","gruppen":)" + g + R"(,"klaenge":[)";
      for (int n = 0; n < 5; ++n) j += std::string(n ? "," : "") + R"({"note":)" + std::to_string(n) + R"(,"name":"h:)" + std::to_string(n) + R"(","datei":"b.f32","frames":1000})";
      return s3laden(j + "]}", fe);
    };
    std::string fe;
    auto g = gruppen(R"([{"art":"rr","noten":[0,1]},{"art":"zufall","noten":[2,3]}])", &fe);
    std::printf("k16: %s\n", fe.c_str());
    PRUEF(g && fe.empty() && g->n_gruppen == 2 && g->gruppen_explizit == 1);
    if (g) {
      PRUEF(g->gruppen[0].art == cdj::KG_RR && g->gruppen[0].n_noten == 2 && g->gruppen[0].noten[0] == 0 && g->gruppen[0].noten[1] == 1 && g->gruppen[0].n_schwellen == 0);
      PRUEF(g->gruppen[1].art == cdj::KG_ZUFALL && g->gruppen[1].n_noten == 2 && g->gruppen[1].noten[0] == 2 && g->gruppen[1].noten[1] == 3);
    }
    g = gruppen(R"([{"art":"schichten","noten":[3,1,4,0],"schwellen":[0.5]}])");   // 4 members, 2 layers of 2; the head is the first note
    PRUEF(g && g->n_gruppen == 1 && g->gruppen[0].art == cdj::KG_SCHICHTEN && g->gruppen[0].n_noten == 4 && g->gruppen[0].noten[0] == 3 && g->gruppen[0].noten[3] == 0);
    PRUEF(g && g->gruppen[0].n_schwellen == 1 && g->gruppen[0].schwellen[0] == 0.5f);
    g = gruppen(R"([{"art":"schichten","noten":[0,1,2,3,4,0],"schwellen":[0.2,0.6]}])");   // a note twice in one group is refused (below)
    PRUEF(!g);
    g = gruppen(R"([{"art":"schichten","noten":[0,1,2],"schwellen":[0.25,0.5,0.75]}])");   // 3 members cannot make 4 layers: n_noten must divide
    PRUEF(!g);
    g = gruppen(R"([{"art":"schichten","noten":[0,1,2,3],"schwellen":[0.25,0.5,0.75]}])");   // 4 layers of 1
    PRUEF(g && g->gruppen[0].n_schwellen == 3 && g->gruppen[0].schwellen[2] == 0.75f);
    // refusals, each names the group index and the cause
    auto nein = [&](const char* json, const char* was) {
      std::string f2;
      auto k = gruppen(json, &f2);
      std::printf("k16 nein %s: %s\n", was, f2.c_str());
      PRUEF(!k);
      PRUEF(f2.find("gruppen") != std::string::npos && f2.find(was) != std::string::npos);
    };
    nein(R"({"art":"rr"})", "ist keine Liste");
    nein(R"([5])", "ist kein Objekt");
    nein(R"([{"art":"rr","noten":[0]}])", "noten");                       // one member: no group
    nein(R"([{"art":"rr","noten":[]}])", "noten");
    nein(R"([{"art":"nirgends","noten":[0,1]}])", "art");
    nein(R"([{"noten":[0,1]}])", "art");
    nein(R"([{"art":"rr"}])", "noten");
    nein(R"([{"art":"rr","noten":[0,"x"]}])", "noten");
    nein(R"([{"art":"rr","noten":[0,1.5]}])", "noten");
    nein(R"([{"art":"rr","noten":[0,128]}])", "128");                     // outside this kit's notes
    nein(R"([{"art":"rr","noten":[0,-1]}])", "-1");
    nein(R"([{"art":"rr","noten":[0,7]}])", "keinen Klang");              // no sound on note 7
    nein(R"([{"art":"rr","noten":[0,1,0]}])", "doppelt");                 // twice in one group
    nein(R"([{"art":"rr","noten":[0,1]},{"art":"rr","noten":[1,2]}])", "doppelt");   // a note in two groups
    nein(R"([{"art":"rr","noten":[0,1],"schwellen":[0.5]}])", "schwellen");   // thresholds belong to layers only
    nein(R"([{"art":"schichten","noten":[0,1]}])", "schwellen");         // layers without thresholds
    nein(R"([{"art":"schichten","noten":[0,1],"schwellen":[]}])", "schwellen");
    nein(R"([{"art":"schichten","noten":[0,1,2,3],"schwellen":[0.6,0.4]}])", "schwellen");   // not ascending
    nein(R"([{"art":"schichten","noten":[0,1,2,3],"schwellen":[0.5,0.5]}])", "schwellen");   // not strictly
    nein(R"([{"art":"schichten","noten":[0,1],"schwellen":[0]}])", "schwellen");             // 0 and 1 are outside (0, 1)
    nein(R"([{"art":"schichten","noten":[0,1],"schwellen":[1]}])", "schwellen");
    nein(R"([{"art":"schichten","noten":[0,1],"schwellen":["a"]}])", "schwellen");
    nein(R"([{"art":"schichten","noten":[0,1,2],"schwellen":[0.5]}])", "teilbar");           // 3 members, 2 layers
    // 32 members is the most; 33 is refused by the limit
    for (int n : {32, 33}) {
      std::string j = R"({"schema":3,"name":"g","gruppen":[{"art":"rr","noten":[)", k2 = R"(],"klaenge":[)";
      for (int i = 0; i < n; ++i) {
        j += std::string(i ? "," : "") + std::to_string(i);
        k2 += std::string(i ? "," : "") + R"({"note":)" + std::to_string(i) + R"(,"name":"h:)" + std::to_string(i) + R"(","datei":"b.f32","frames":1000})";
      }
      std::string f2;
      auto kg = s3laden(j + "]}" + k2 + "]}", &f2);
      PRUEF((n == 32) == (kg != nullptr));
      if (n == 33) PRUEF(f2.find("noten") != std::string::npos && f2.find("32") != std::string::npos);
    }
    // a group needs the schema 3 flag only; the explicit flag follows the key, not the content
    auto leer = gruppen("[]");
    PRUEF(leer && leer->gruppen_explizit == 1 && leer->n_gruppen == 0);
  }
  {  // k17: lade_kits puts the groups of b at KIT_NOTEN and up, keeps those of a, and the explicit flag per bank
    fs::create_directories(dir / "g_a");
    fs::create_directories(dir / "g_b");
    f32(dir / "g_a/s.f32", std::vector<float>(8, 0.5f));
    f32(dir / "g_b/s.f32", std::vector<float>(8, 0.25f));
    auto kit_mit_gruppen = [&](const char* ordner, const std::string& gruppen_json) {
      text(dir / ordner / "kit.json", std::string(R"({"schema":3,"name":")") + ordner + R"(",)" + gruppen_json + R"("klaenge":[
        {"note":0,"name":"x:0","datei":"s.f32","frames":4},{"note":1,"name":"x:1","datei":"s.f32","frames":4},{"note":2,"name":"y:0","datei":"s.f32","frames":4}]})");
    };
    kit_mit_gruppen("g_a", R"("gruppen":[{"art":"rr","noten":[0,1]}],)");
    kit_mit_gruppen("g_b", R"("gruppen":[{"art":"zufall","noten":[1,2]},{"art":"rr","noten":[0,1]}],)");   // note 1 twice: refused inside b
    std::string f17;
    PRUEF(!cdj::lade_kits((dir / "g_a").string(), (dir / "g_b").string(), &f17) && f17.find("g_b") != std::string::npos);
    kit_mit_gruppen("g_b", R"("gruppen":[{"art":"zufall","noten":[1,2]}],)");
    f17.clear();
    auto m = cdj::lade_kits((dir / "g_a").string(), (dir / "g_b").string(), &f17);
    PRUEF(m && f17.empty() && m->n_gruppen == 2 && m->gruppen_explizit == 3);
    if (m) {
      PRUEF(m->gruppen[0].art == cdj::KG_RR && m->gruppen[0].noten[0] == 0 && m->gruppen[0].noten[1] == 1);
      PRUEF(m->gruppen[1].art == cdj::KG_ZUFALL && m->gruppen[1].noten[0] == cdj::KIT_NOTEN + 1 && m->gruppen[1].noten[1] == cdj::KIT_NOTEN + 2);
      PRUEF(m->klang[cdj::KIT_NOTEN + 1].frames == 4);   // the moved notes are sounds of the merged kit
    }
    // per bank: b without the key leaves its bit clear, a without the key too
    kit_mit_gruppen("g_b", "");
    m = cdj::lade_kits((dir / "g_a").string(), (dir / "g_b").string(), &f17);
    PRUEF(m && m->n_gruppen == 1 && m->gruppen_explizit == 1);
    kit_mit_gruppen("g_a", "");
    kit_mit_gruppen("g_b", R"("gruppen":[],)");
    m = cdj::lade_kits((dir / "g_a").string(), (dir / "g_b").string(), &f17);
    PRUEF(m && m->n_gruppen == 0 && m->gruppen_explizit == 2);
    // the pad parameters of b move with its sounds
    text(dir / "g_b/kit.json", R"({"schema":3,"name":"g_b","klaenge":[{"note":2,"name":"y:0","datei":"s.f32","frames":4,"pan":0.1,"cutoff":900}]})");
    m = cdj::lade_kits((dir / "g_a").string(), (dir / "g_b").string(), &f17);
    PRUEF(m && m->klang[cdj::KIT_NOTEN + 2].param.pan == 0.1f && m->klang[cdj::KIT_NOTEN + 2].param.cutoff == 900.0f &&
          m->klang[cdj::KIT_NOTEN + 2].param.gesetzt == ((1u << cdj::KP_PAN) | (1u << cdj::KP_CUTOFF)) && m->klang[2].param.gesetzt == 0);
  }
  {  // k18: the generator side humanize keys are range checked (kit level and per sound) and not used by the core
    PRUEF(s3laden(s3json(3, R"("humanize_ms":30,"humanize_vel":0.5,)", R"("humanize_ms":0,"humanize_vel":0)")) != nullptr);
    for (const char* kopf : {R"("humanize_ms":30.5,)", R"("humanize_ms":-1,)", R"("humanize_vel":0.51,)", R"("humanize_vel":-0.1,)", R"("humanize_ms":"a",)", R"("humanize_vel":null,)"}) {
      const std::string t = s3fehler(s3json(3, kopf, ""));
      PRUEF(t.find("humanize_") != std::string::npos && (t.find("ausserhalb") != std::string::npos || t.find("keine Zahl") != std::string::npos));
    }
    for (const char* ks : {R"("humanize_ms":31)", R"("humanize_vel":0.6)", R"("humanize_ms":true)"}) {
      const std::string t = s3fehler(s3json(3, "", ks));
      PRUEF(t.find("humanize_") != std::string::npos);
    }
  }
  {  // k19: the stream loader (lade_kit_strom, net thread) parses schema 3 like lade_kit; the data come from the source
    struct Quelle : cdj::KitDatenQuelle {
      std::shared_ptr<const std::vector<float>> hole(const std::string&, const std::string&, int64_t frames, double, std::string*) override {
        return std::make_shared<const std::vector<float>>(static_cast<size_t>(frames) * 2, 0.125f);
      }
    } quelle;
    text(dir / "s3/kit.json", s3json(3, R"("gruppen":[{"art":"rr","noten":[0,1]}],)", R"("pan":0.9,"gain":1.5)"));
    std::string f19;
    auto ks = cdj::lade_kit_strom((dir / "s3").string(), &f19, &quelle);
    PRUEF(ks && f19.empty() && ks->n_gruppen == 1 && ks->klang[0].param.pan == 0.9f && ks->klang[0].param.gain == 1.5f);
    PRUEF(ks && ks->klang[0].daten.empty() && ks->klang[0].geteilt);   // the data are shared, the struct is the same
    text(dir / "s3/kit.json", s3json(2, "", R"("pan":0.9)"));
    PRUEF(!cdj::lade_kit_strom((dir / "s3").string(), &f19, &quelle) && f19.find("pan gibt es erst in schema 3") != std::string::npos);
  }
  {  // k20: implicit round robin groups (W3-A)
    auto laden20 = [&](const char* ordner, const std::string& kopf, const std::vector<std::string>& namen, std::string* fe = nullptr, int schema = 1) {
      fs::create_directories(dir / ordner);
      f32(dir / ordner / "b.f32", std::vector<float>(2000, 0.25f));
      std::string j = "{\"schema\":" + std::to_string(schema) + ",\"name\":\"" + ordner + "\"," + kopf + "\"klaenge\":[";
      for (size_t n = 0; n < namen.size(); ++n)
        j += std::string(n ? "," : "") + "{\"note\":" + std::to_string(n) + ",\"name\":\"" + namen[n] + "\",\"datei\":\"b.f32\",\"frames\":1000}";
      text(dir / ordner / "kit.json", j + "]}");
      std::string f;
      auto k = cdj::lade_kit((dir / ordner).string(), &f);
      if (fe) *fe = f;
      PRUEF(k);
      return k;
    };
    // bd has one variant, hh three, sn two: two groups in the order of their heads (the notes of hh:0 and sn:0)
    auto k = laden20("i1", "", {"bd:0", "hh:0", "hh:1", "hh:2", "sn:0", "sn:1"});
    PRUEF(k && k->n_implizit == 2 && k->n_gruppen == 0 && k->gruppen_explizit == 0);
    if (k) {
      PRUEF(k->implizit[0].art == cdj::KG_RR && k->implizit[0].n_noten == 3 && k->implizit[0].noten[0] == 1 && k->implizit[0].noten[1] == 2 && k->implizit[0].noten[2] == 3);
      PRUEF(k->implizit[1].n_noten == 2 && k->implizit[1].noten[0] == 4 && k->implizit[1].noten[1] == 5);
    }
    // the variants are taken in order, not by note: hh:1 on a lower note than hh:0 is still the second member
    k = laden20("i2", "", {"hh:1", "hh:0"});
    PRUEF(k && k->n_implizit == 1 && k->implizit[0].noten[0] == 1 && k->implizit[0].noten[1] == 0);
    // a gap (x:0, x:2) or a bank without :0 is no group; a name without a colon is not a bank
    k = laden20("i3", "", {"x:0", "x:2", "y:1", "y:2", "z", "z:1"});
    PRUEF(k && k->n_implizit == 0);
    // the opt-out and an explicit list give none of their own (schema 3 only)
    k = laden20("i4", R"("gruppen":[],)", {"hh:0", "hh:1"}, nullptr, 3);
    PRUEF(k && k->n_implizit == 0 && k->gruppen_explizit == 1);
    k = laden20("i5", R"("gruppen":[{"art":"zufall","noten":[0,1]}],)", {"hh:0", "hh:1", "sn:0", "sn:1"}, nullptr, 3);
    PRUEF(k && k->n_implizit == 0 && k->n_gruppen == 1);
    // a schema 3 file without the key gets the default like a schema 1 or 2 file
    k = laden20("i6", "", {"hh:0", "hh:1"}, nullptr, 3);
    PRUEF(k && k->n_implizit == 1);
    // at most KIT_GRUPPE_NOTEN_MAX members
    std::vector<std::string> viele;
    for (int v = 0; v < 40; ++v) viele.push_back("hh:" + std::to_string(v));
    k = laden20("i7", "", viele);
    PRUEF(k && k->n_implizit == 1 && k->implizit[0].n_noten == cdj::KIT_GRUPPE_NOTEN_MAX && k->implizit[0].noten[31] == 31);
    // the stream loader makes the same groups
    struct Quelle20 : cdj::KitDatenQuelle {
      std::shared_ptr<const std::vector<float>> hole(const std::string&, const std::string&, int64_t frames, double, std::string*) override {
        return std::make_shared<const std::vector<float>>(static_cast<size_t>(frames) * 2, 0.125f);
      }
    } q20;
    std::string f20;
    auto ks = cdj::lade_kit_strom((dir / "i1").string(), &f20, &q20);
    PRUEF(ks && ks->n_implizit == 2 && ks->implizit[1].noten[0] == 4);
  }
  fs::remove_all(dir);
  PRUEF_ENDE();
}
