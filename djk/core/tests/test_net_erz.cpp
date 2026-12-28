// Plan 2026-09-27 Task 5: Erzeuger-OSC im Netz (INTERFACES §4.8, ADR 024). /erz/strom kit:<name> lädt das Kit und
// reicht es als Zeiger weiter; Fehler als /q Status 6. Bundles /erz/fenster + /erz/ev werden als ein ErzFenster
// weitergereicht; Formfehler als /e/protokollfehler, nichts im Ring. ERZ_QUITTUNG wird /erz/quittung, ERZ_ALT frei.
#include <arpa/inet.h>
#include <netinet/in.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <string>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/net.h"
#include "cypherdj/signalbox/controls.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;
namespace fs = std::filesystem;

static std::vector<char> bundle(std::initializer_list<const cdj::osc::Schreiber*> msgs) {
  std::vector<char> b(16, 0);
  std::memcpy(b.data(), "#bundle", 8);
  b[15] = 1;  // Zeitmarke 1 = sofort
  for (const auto* m : msgs) {
    const uint32_t n = htonl((uint32_t)m->groesse());
    const char* p = reinterpret_cast<const char*>(&n);
    b.insert(b.end(), p, p + 4);
    b.insert(b.end(), m->daten(), m->daten() + m->groesse());
  }
  return b;
}

static void strom(cdj::Netz& n, int64_t id, const char* ziel, int strom_nr = 1) {
  cdj::osc::Schreiber s(v::erz_strom);
  s.h(id).s("erzeuger").i(strom_nr).s(ziel);
  n.paket(s.daten(), s.groesse());
}

int main() {
  const fs::path dir = fs::path("/dev/shm") / ("test_netz_erz_" + std::to_string(getpid()));
  fs::create_directories(dir / "gut");
  {
    const float d[4] = {0.5f, 0.5f, 0.25f, 0.25f};
    std::ofstream(dir / "gut/bd_0.f32", std::ios::binary).write(reinterpret_cast<const char*>(d), sizeof d);
    std::ofstream(dir / "gut/kit.json") << R"({"schema":1,"name":"gut","klaenge":[{"note":0,"name":"bd:0","datei":"bd_0.f32","frames":2}]})";
  }
  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  cdj::Befehl b;
  {
    cdj::Netz netz(0, false, bef, ere);
    netz.setze_kit_ordner(dir.string());
    Gegenstelle g;
    {
      cdj::osc::Schreiber s(v::k_hallo);
      s.s("x").i(g.port).i(1);
      netz.paket(s.daten(), s.groesse());
      PRUEF(g.warte("/k/willkommen", 200));
    }
    // 1. gutes Kit
    strom(netz, 51, "kit:gut");
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_STROM && b.id == 51 && b.nr == 1 && !std::strcmp(b.pfad, ""));
    if (b.zeiger) {
      const auto* k = static_cast<const cdj::Kit*>(b.zeiger);
      PRUEF(k->n == 1 && k->klang[0].frames == 2);
      delete k;
    }
    // 2. Kit fehlt → pruefung; 3. midi: noch nicht gebaut; 4. Kanal deck/1; 5. Name mit Pfad
    strom(netz, 52, "kit:fehlt");
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 52 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "pruefung"));
    // Studio S5.1 T2: midi:<port>:<kanal> wird angenommen (kein /q vom Netz; Quittung 1/3 kommt vom Kern): ein
    // ERZ_STROM-Befehl mit form = Port, politik = Kanal, ohne Kit; midi:5:1 (Port ausserhalb) → Status 6, kein Befehl.
    strom(netz, 53, "midi:1:1");
    {
      cdj::Befehl mb{};
      PRUEF(bef->hole(mb) && mb.art == cdj::Befehl::ERZ_STROM && mb.id == 53 && mb.form == 1 && mb.politik == 1 &&
            mb.zeiger == nullptr);
      PRUEF(!bef->hole(mb));
    }
    strom(netz, 57, "midi:5:1");
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 57 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
    {
      cdj::Befehl mb{};
      PRUEF(!bef->hole(mb));
    }
    // Review-Kern m3 (container core K1: by stream): stream 8 was the cue-only preview input, it stays outside the range → status 6, no command
    strom(netz, 61, "kit:gut", 8);
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 61 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
    strom(netz, 62, "midi:1:1", 8);
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 62 && g.m.werte[2].i == 6);
    {
      cdj::Befehl mb{};
      PRUEF(!bef->hole(mb));
    }
    strom(netz, 63, "kit:gut", 7);   // negative control: stream 7 is still accepted
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_STROM && b.id == 63);
    if (b.zeiger) delete static_cast<const cdj::Kit*>(b.zeiger);
    strom(netz, 54, "kit:gut", 11);   // container core K1: stream 11 is outside the range
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 54 && g.m.werte[2].i == 6);
    strom(netz, 55, "kit:../gut");
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 55 && g.m.werte[2].i == 6);
    PRUEF(!bef->hole(b));
    // Baukasten S3a: bk:<name> lädt <bk_ordner>/<name>.json, übersetzt im Netz-Faden; ERZ_STROM mit form = -1 und
    // zeiger = CypherBk*. Fehlt die Datei oder ist der Graph falsch → pruefung; Name mit Pfad → ausserhalb_bereich.
    {
      fs::create_directories(dir / "bk");
      std::ofstream(dir / "bk/saege.json") << R"({"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"o.x"}]})";
      std::ofstream(dir / "bk/kaputt.json") << R"({"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"x","art":"gibtsnicht"}],"kanten":[]})";
      netz.setze_bk_ordner((dir / "bk").string());
      strom(netz, 71, "bk:saege");
      cdj::Befehl bb{};
      PRUEF(bef->hole(bb) && bb.art == cdj::Befehl::ERZ_STROM && bb.id == 71 && bb.form == -1 && bb.zeiger != nullptr);
      if (bb.zeiger) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(bb.zeiger)));
      strom(netz, 72, "bk:fehlt");
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 72 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "pruefung"));
      strom(netz, 73, "bk:kaputt");
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 73 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "pruefung"));
      strom(netz, 74, "bk:../saege");
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 74 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      PRUEF(!bef->hole(bb));   // keiner der Fehlerfälle reiht einen Befehl ein
      // ERZ_BK_ALT: der Netz-Faden gibt den Graphen frei (Weg wie ERZ_ALT in Fall 10, über den Ring; im normalen Bau nur
      // „kein Absturz“, das Leck sähe der Sanitizer-Bau)
      char f[64] = {};
      cdj::Ereignis x{};
      x.art = cdj::Ereignis::ERZ_BK_ALT;
      x.zeiger = cypher_bk_neu(R"({"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"o","art":"ausgang"}],"kanten":[]})", 48000.0, f, sizeof f);
      PRUEF(x.zeiger != nullptr);
      PRUEF(ere->schiebe(x));
      netz.ereignisse_senden();
    }

    // Baukasten S3c: /k/kanal/graph ,hsss lädt <bk_ordner>/<name>.json im Netz-Faden und prüft: ein Effekt-Graph (eingang,
    // Latenz 0) wird als KANAL_GRAPH mit zeiger eingereiht; ein Instrument → kein_eingang, Latenz > 128 oder auf master > 0 → latenz,
    // leerer Name → eingereiht mit zeiger null (entfernen), Kanal außerhalb deck/1..4, fx/3, fx/4 → ausserhalb_bereich.
    {
      const fs::path beispiele = fs::path(CYPHERDJ_DJK) / "instruments/modular_dsp/demos";
      fs::copy_file(beispiele / "fx-echo-achtel.json", dir / "bk/fx-echo-achtel.json", fs::copy_options::overwrite_existing);
      fs::copy_file(beispiele / "juno-pad.json", dir / "bk/juno-pad.json", fs::copy_options::overwrite_existing);
      // the latency of a limiter graph is its look-ahead (vorlauf ms at 48 kHz, minus one sample): 1 ms is 47 samples, 5 ms is 239
      for (const auto& [name, vorlauf] : {std::pair<const char*, const char*>{"fx-lat-klein", "1.0"}, {"fx-lat-gross", "5.0"}})
        std::ofstream(dir / "bk" / (std::string(name) + ".json")) << R"({"format":"baukasten/2","name":")" << name << R"(","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"lim","art":"limiter","decke":-1,"vorlauf":)" << vorlauf << R"(,"release":50},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"lim.l"},{"von":"e.r","nach":"lim.r"},{"von":"lim.l","nach":"o.l"},{"von":"lim.r","nach":"o.r"}]})";
      const auto graph = [&](int64_t id, const char* quelle, const char* kanal, const char* name) {
        cdj::osc::Schreiber s(v::k_kanal_graph);
        s.h(id).s(quelle).s(kanal).s(name);
        netz.paket(s.daten(), s.groesse());
      };
      cdj::Befehl kb{};
      graph(81, "andreas", "deck/2", "fx-echo-achtel");   // (1) Effekt-Graph: eingereiht
      PRUEF(bef->hole(kb) && kb.art == cdj::Befehl::KANAL_GRAPH && kb.id == 81 && kb.zeiger != nullptr &&
            !std::strcmp(kb.pfad, "deck/2") && !std::strcmp(kb.quelle, "andreas"));
      if (kb.zeiger) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(kb.zeiger)));
      graph(82, "andreas", "deck/2", "juno-pad");         // (2) Instrument: kein_eingang
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 82 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "kein_eingang"));
      // (3) latency rule (coordinator 2026-12-05): a strip or send insert takes up to LATENZ_KANAL_INSERT_MAX samples, uncompensated;
      // master takes none; above the bound every place refuses with the reason "latenz" (not "pruefung").
      graph(83, "andreas", "deck/2", "fx-lat-gross");     // 239 samples on a strip: latenz
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 83 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "latenz"));
      graph(95, "andreas", "master", "fx-lat-gross");     // above the bound on master: latenz
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 95 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "latenz"));
      graph(96, "andreas", "master", "fx-lat-klein");     // inside the bound but on master: latenz (the sum stays sample exact)
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 96 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "latenz"));
      PRUEF(!bef->hole(kb));
      for (const char* k : {"deck/1", "deck/2", "pad/1", "pad/2", "fx/3", "fx/4"}) {   // inside the bound on a strip or send: queued
        kb = cdj::Befehl{};
        graph(97, "andreas", k, "fx-lat-klein");
        PRUEF(bef->hole(kb) && kb.art == cdj::Befehl::KANAL_GRAPH && kb.id == 97 && kb.zeiger != nullptr && !std::strcmp(kb.pfad, k));
        if (kb.zeiger) PRUEF(cypher_bk_latenz(static_cast<CypherBk*>(const_cast<void*>(kb.zeiger))) > 0);
        if (kb.zeiger) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(kb.zeiger)));
      }
      graph(98, "andreas", "master", "fx-echo-achtel");   // latency 0 on master: still accepted
      PRUEF(bef->hole(kb) && kb.art == cdj::Befehl::KANAL_GRAPH && kb.id == 98 && kb.zeiger != nullptr && !std::strcmp(kb.pfad, "master"));
      if (kb.zeiger) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(kb.zeiger)));
      kb = cdj::Befehl{};
      graph(84, "cypher", "deck/1", "");                  // (4) leerer Name (und cypher darf): eingereiht, zeiger null
      PRUEF(bef->hole(kb) && kb.art == cdj::Befehl::KANAL_GRAPH && kb.id == 84 && kb.zeiger == nullptr &&
            !std::strcmp(kb.pfad, "deck/1") && !std::strcmp(kb.quelle, "cypher"));
      graph(85, "andreas", "deck/5", "fx-echo-achtel");   // (5) Kanal außerhalb: ausserhalb_bereich
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 85 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      graph(86, "andreas", "deck/1", "fehlt");            // Datei fehlt: pruefung
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 86 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "pruefung"));
      graph(87, "andreas", "deck/1", "../juno-pad");      // Name mit Pfad: ausserhalb_bereich
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 87 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      PRUEF(!bef->hole(kb));   // keiner der Fehlerfälle reiht einen Befehl ein
      // S6: send returns fx/3, fx/4 take effect graphs; fx/2 (hall) and fx/5 are outside the range
      graph(88, "andreas", "fx/3", "fx-echo-achtel");     // accepted: queued with the channel name fx/3
      PRUEF(bef->hole(kb) && kb.art == cdj::Befehl::KANAL_GRAPH && kb.id == 88 && kb.zeiger != nullptr &&
            !std::strcmp(kb.pfad, "fx/3") && !std::strcmp(kb.quelle, "andreas"));
      if (kb.zeiger) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(kb.zeiger)));
      graph(89, "andreas", "fx/5", "fx-echo-achtel");     // outside
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 89 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      graph(90, "andreas", "fx/2", "fx-echo-achtel");     // fx/2 is the hall, not a graph slot
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 90 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      graph(91, "andreas", "fx/4", "juno-pad");           // an instrument on a send: kein_eingang
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 91 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "kein_eingang"));
      PRUEF(!bef->hole(kb));
      // remix targets: the containers take an effect insert; the old erz channels and the buses do not
      for (const char* k : {"pad/1", "pad/2", "deck/1", "deck/2"}) {
        kb = cdj::Befehl{};
        graph(92, "andreas", k, "fx-echo-achtel");
        PRUEF(bef->hole(kb) && kb.art == cdj::Befehl::KANAL_GRAPH && kb.id == 92 && kb.zeiger != nullptr && !std::strcmp(kb.pfad, k));
        if (kb.zeiger) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(kb.zeiger)));
      }
      graph(93, "andreas", "erz/1", "fx-echo-achtel");
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 93 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      graph(94, "andreas", "bus/1", "fx-echo-achtel");
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 94 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      PRUEF(!bef->hole(kb));
    }

    // S10 (C8, D13): a sampler graph plays as an instrument stream (bk:<name> on an erz channel). lade_bk passes the
    // sample root <bk_ordner>/samples to the translation; a name with a path part or a missing sample is refused with
    // "pruefung" (the reason goes to stderr only), and as a deck insert the graph is refused for lack of an eingang.
    {
      fs::create_directories(dir / "bk/samples");
      float probe[64];
      for (int i = 0; i < 64; ++i) probe[i] = 0.25f * std::sin(0.3f * static_cast<float>(i / 2));
      // samples/y.f32 exists only inside the root; bk/x.f32 exists next to it so that ../x.f32 fails by rule, not by absence
      for (const fs::path& p : {dir / "bk/samples/y.f32", dir / "bk/x.f32"}) {
        std::ofstream o(p, std::ios::binary);
        o.write(reinterpret_cast<const char*>(probe), sizeof probe);
      }
      const auto sampler_json = [](const char* datei) {
        return std::string(R"({"format":"baukasten/2","name":"s","stimmen":2,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"sampler","datei":")") + datei +
               R"("},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"n.trig","nach":"s.trig"},{"von":"s.l","nach":"o.l"},{"von":"s.r","nach":"o.r"}]})";
      };
      std::ofstream(dir / "bk/sampler.json") << sampler_json("y.f32");
      std::ofstream(dir / "bk/sampler-pfad.json") << sampler_json("../x.f32");
      std::ofstream(dir / "bk/sampler-fehlt.json") << sampler_json("nope.f32");
      cdj::Befehl sb{};
      strom(netz, 75, "bk:sampler");
      PRUEF(bef->hole(sb) && sb.art == cdj::Befehl::ERZ_STROM && sb.id == 75 && sb.form == -1 && sb.zeiger != nullptr);
      if (sb.zeiger) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(sb.zeiger)));
      strom(netz, 76, "bk:sampler-pfad");
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 76 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "pruefung"));
      strom(netz, 77, "bk:sampler-fehlt");
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 77 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "pruefung"));
      PRUEF(!bef->hole(sb));   // neither failure queues a command
      cdj::osc::Schreiber ks(v::k_kanal_graph);
      ks.h(78).s("andreas").s("deck/2").s("sampler");
      netz.paket(ks.daten(), ks.groesse());
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 78 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "kein_eingang"));
      PRUEF(!bef->hole(sb));
    }

    // Container core K1: /k/kanal/graph takes exactly the contract's graph_kanal channels; the old erz/<n> channel names are gone.
    // (The control table against the contract is back in K9; test_regler_gegen_vertrag is red until then.)
    {
      cypherdj::stellwerk::ReglerTabelle tab;
      int angenommen = 0;
      int64_t id = 900;
      for (int k = 0; k < tab.kanaele(); k++) {
        const char* kanal = tab.kanal_name(k);
        bool soll = false;
        for (const auto& n : v::werte::graph_kanal) soll = soll || n == kanal;
        cdj::osc::Schreiber s(v::k_kanal_graph);
        s.h(id++).s("andreas").s(kanal).s("fx-echo-achtel");
        netz.paket(s.daten(), s.groesse());
        cdj::Befehl pb{};
        const bool nimmt = bef->hole(pb);
        if (nimmt) {
          PRUEF(pb.art == cdj::Befehl::KANAL_GRAPH && pb.zeiger);
          if (pb.zeiger) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(pb.zeiger)));
        } else {
          PRUEF(g.warte("/q", 200) && g.m.werte[2].i == 6);
        }
        if (nimmt != soll) std::fprintf(stderr, "graph acceptance differs from graph_kanal at %s (accepted %d, expected %d)\n", kanal, nimmt, soll);
        PRUEF(nimmt == soll);
        angenommen += nimmt;
      }
      PRUEF(angenommen >= 1);   // positive control: some table channels do take a graph
    }

    // MVP 2 Scheibe 3 (E2): kit:<a>+<b> verschmilzt; b fehlt → nur a; zwei '+' oder leerer Teil → ausserhalb_bereich
    fs::create_directories(dir / "rec");
    {
      const float d[2] = {0.75f, 0.75f};
      std::ofstream(dir / "rec/rec0_0.f32", std::ios::binary).write(reinterpret_cast<const char*>(d), sizeof d);
      std::ofstream(dir / "rec/kit.json") << R"({"schema":1,"name":"rec","klaenge":[{"note":112,"name":"rec0:0","datei":"rec0_0.f32","frames":1}]})";
    }
    b = cdj::Befehl{};
    strom(netz, 56, "kit:gut+rec");
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_STROM && b.id == 56 && b.zeiger);
    if (b.zeiger) {
      const auto* k = static_cast<const cdj::Kit*>(b.zeiger);
      PRUEF(k->n == 2 && k->klang[0].frames == 2 && k->klang[cdj::KIT_NOTEN + 112].frames == 1 && k->name == "gut+rec");
      delete k;
    }
    b = cdj::Befehl{};
    strom(netz, 57, "kit:gut+nochnicht");
    PRUEF(bef->hole(b) && b.id == 57 && b.zeiger);
    if (b.zeiger) {
      PRUEF(static_cast<const cdj::Kit*>(b.zeiger)->n == 1);
      delete static_cast<const cdj::Kit*>(b.zeiger);
    }
    strom(netz, 58, "kit:gut+rec+rec");
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 58 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
    strom(netz, 59, "kit:gut+");
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 59 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
    b = cdj::Befehl{};
    PRUEF(!bef->hole(b));
    // 6. gutes Bundle: Fenster [4, 12) mit zwei Ereignissen
    cdj::osc::Schreiber f(v::erz_fenster);
    f.i(1).i(9).i(66).i(0).d(4.0).d(12.0).h(0);
    cdj::osc::Schreiber e1(v::erz_ev);
    e1.i(1).i(3).i(1).i(0).d(8.0).d(0.25).f(1.0f);
    cdj::osc::Schreiber e2(v::erz_ev);
    e2.i(1).i(3).i(2).i(0).d(8.5).d(0.25).f(0.5f);
    const auto gut = bundle({&f, &e1, &e2});
    netz.paket(gut.data(), gut.size());
    PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
    if (b.zeiger) {
      const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
      PRUEF(fe->strom == 1 && fe->sendung == 9 && fe->n == 2 && fe->ev[1].beat == 8.5 && fe->ev[1].velocity == 0.5f);
      PRUEF(fe->kappe == 0);   // the 4th field is 0 as before (an old erzeuger): no cut
      delete fe;
    }
    {  // Bug t_bffc3708 (stille): the 4th field of the window head (kappe) arrives in ErzFenster::kappe; any value but 0 counts as 1
      for (const int wert : {1, 7}) {
        cdj::osc::Schreiber fk(v::erz_fenster);
        fk.i(1).i(10).i(66).i(wert).d(4.0).d(12.0).h(0);
        const auto leer = bundle({&fk});
        netz.paket(leer.data(), leer.size());
        PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
        if (b.zeiger) {
          const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
          PRUEF(fe->sendung == 10 && fe->n == 0 && fe->kappe == 1);
          delete fe;
        }
      }
    }
    // 7. Ereignis außerhalb des Fensters → protokoll, nichts im Ring
    cdj::osc::Schreiber e3(v::erz_ev);
    e3.i(1).i(3).i(3).i(0).d(12.0).d(0.25).f(1.0f);
    const auto draussen = bundle({&f, &e3});
    netz.paket(draussen.data(), draussen.size());
    PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "protokoll"));
    PRUEF(!bef->hole(b));
    // 8. /erz/ev ohne Bundle → protokoll
    netz.paket(e1.daten(), e1.groesse());
    PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(0), "/erz/ev") && !std::strcmp(g.s(1), "protokoll"));
    // 9. Bundle, das mit /erz/ev beginnt → unbekannte_adresse
    const auto verkehrt = bundle({&e1});
    netz.paket(verkehrt.data(), verkehrt.size());
    PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "unbekannte_adresse"));
    PRUEF(!bef->hole(b));
    // 11. Scheibe 3: Parameter-Schwanz (nr, wert). begin/end kommen an, ohne Schwanz gelten 0 und 1,
    //     eine unbekannte nr wird überlesen, zehn Paare (27 Werte) passen.
    {
      cdj::osc::Schreiber p1("/erz/ev", "iiiiddfifif");
      p1.i(1).i(3).i(4).i(0).d(8.0).d(0.25).f(1.0f).i(0).f(0.5f).i(1).f(0.75f);
      cdj::osc::Schreiber p2("/erz/ev", "iiiiddfif");
      p2.i(1).i(3).i(5).i(0).d(9.0).d(0.25).f(1.0f).i(9).f(3.0f);   // 8E-4d: 7 is halten now, 9 stays unknown
      const std::string t3 = std::string("iiiiddf") + "ifififififififififif";  // zehn Paare
      cdj::osc::Schreiber p3("/erz/ev", t3.c_str());
      p3.i(1).i(3).i(6).i(0).d(10.0).d(0.25).f(1.0f);
      for (int k = 0; k < 9; ++k) p3.i(9).f(1.0f);
      p3.i(0).f(0.25f);
      PRUEF(p1.ok() && p2.ok() && p3.ok());
      const auto mit = bundle({&f, &e1, &p1, &p2, &p3});
      netz.paket(mit.data(), mit.size());
      b = cdj::Befehl{};  // kein alter Zeiger aus Fall 6, falls hole() scheitert
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
        PRUEF(fe->n == 4);
        PRUEF(fe->ev[0].begin == 0.0f && fe->ev[0].end == 1.0f);
        PRUEF(fe->ev[1].begin == 0.5f && fe->ev[1].end == 0.75f);
        PRUEF(fe->ev[2].begin == 0.0f && fe->ev[2].end == 1.0f);
        PRUEF(fe->ev[3].begin == 0.25f && fe->ev[3].end == 1.0f);
        delete fe;
      }
    }
    // 12. halber Schwanz (nr ohne wert) → falsche_typen, nichts im Ring
    {
      cdj::osc::Schreiber h("/erz/ev", "iiiiddfi");
      h.i(1).i(3).i(7).i(0).d(8.0).d(0.25).f(1.0f).i(0);
      const auto halb = bundle({&f, &h});
      netz.paket(halb.data(), halb.size());
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "falsche_typen"));
      PRUEF(!bef->hole(b));
    }
    // 13. begin nicht endlich → protokoll
    {
      cdj::osc::Schreiber n("/erz/ev", "iiiiddfif");
      n.i(1).i(3).i(8).i(0).d(8.0).d(0.25).f(1.0f).i(0).f(std::nanf(""));
      const auto nan = bundle({&f, &n});
      netz.paket(nan.data(), nan.size());
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "protokoll"));
      PRUEF(!bef->hole(b));
    }
    // 14. (Abschluss-Review Scheibe 3 Fund 7) unbekannte nr mit NaN wird überlesen; begin = +Inf gilt (der Kern klemmt
    //     beim Spielen), nur NaN bei einem bekannten Parameter ist ein Formfehler.
    {
      cdj::osc::Schreiber u("/erz/ev", "iiiiddfifif");
      u.i(1).i(3).i(9).i(0).d(8.0).d(0.25).f(1.0f).i(9).f(std::nanf("")).i(0).f(INFINITY);
      const auto paket_u = bundle({&f, &u});
      netz.paket(paket_u.data(), paket_u.size());
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
        PRUEF(fe->n == 1 && std::isinf(fe->ev[0].begin));
        delete fe;
      }
    }
    // 14b. 8E-4d: the kit codes 2 to 8 arrive (±Inf clamped), NaN on any of them is a format error, code 9 is still skipped
    {
      cdj::osc::Schreiber k("/erz/ev", "iiiiddfififififififif");
      k.i(1).i(3).i(11).i(0).d(8.0).d(0.25).f(1.0f).i(2).f(-2.0f).i(3).f(12.0f).i(4).f(3.0f).i(5).f(0.01f).i(6).f(INFINITY).i(7).f(1.0f)
          .i(8).f(2.0f);
      const auto paket_k = bundle({&f, &k});
      netz.paket(paket_k.data(), paket_k.size());
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
        PRUEF(fe->n == 1);
        if (fe->n == 1) {
          const cdj::ErzEv& e = fe->ev[0];
          PRUEF(e.speed == -2.0f && e.halbton == 12.0f && e.cut == 3 && e.attack == 0.01f && e.release == 10.0f && e.halten == 1 &&
                e.laenge_beats == 2.0f);
          PRUEF(e.begin == 0.0f && e.end == 1.0f);
        }
        delete fe;
      }
      for (int code = 2; code <= 8; ++code) {
        cdj::osc::Schreiber nn("/erz/ev", "iiiiddfif");
        nn.i(1).i(3).i(12).i(0).d(8.0).d(0.25).f(1.0f).i(code).f(std::nanf(""));
        const auto paket_n = bundle({&f, &nn});
        netz.paket(paket_n.data(), paket_n.size());
        PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "protokoll"));
        PRUEF(!bef->hole(b));
      }
      cdj::osc::Schreiber neun("/erz/ev", "iiiiddfif");
      neun.i(1).i(3).i(13).i(0).d(8.0).d(0.25).f(1.0f).i(9).f(std::nanf(""));
      const auto paket_9 = bundle({&f, &neun});
      netz.paket(paket_9.data(), paket_9.size());
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
        PRUEF(fe->n == 1 && fe->ev[0].speed == 1.0f && fe->ev[0].cut == -1 && fe->ev[0].halten == -1);
        delete fe;
      }
    }
    // 14c. instrument controls (tail codes 16..79 knob 1..64, 128..255 CC 0..127): value clamped to 0..1, at most 4 per event
    //      (a fifth is ignored), NaN a format error, other codes skipped
    {
      const auto sende = [&](int32_t evid, std::initializer_list<std::pair<int, float>> paare) {
        std::string typen = "iiiiddf";
        for (size_t i = 0; i < paare.size(); ++i) typen += "if";
        cdj::osc::Schreiber c("/erz/ev", typen.c_str());
        c.i(1).i(3).i(evid).i(0).d(8.0).d(0.25).f(1.0f);
        for (const auto& pr : paare) c.i(pr.first).f(pr.second);
        const auto paket_c = bundle({&f, &c});
        netz.paket(paket_c.data(), paket_c.size());
      };
      sende(20, {{16, 0.25f}, {79, 1.5f}, {128, 0.5f}, {255, -2.0f}, {17, 0.7f}});   // the fifth (knob 2) is ignored
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
        PRUEF(fe->n == 1 && fe->ev[0].n_ctl == 4);
        if (fe->n == 1 && fe->ev[0].n_ctl == 4) {
          const cdj::ErzEv& e = fe->ev[0];
          PRUEF(e.ctl[0].art == cdj::ERZ_CTL_REGLER && e.ctl[0].nr == 1 && e.ctl[0].wert == 0.25f);
          PRUEF(e.ctl[1].art == cdj::ERZ_CTL_REGLER && e.ctl[1].nr == 64 && e.ctl[1].wert == 1.0f);   // clamped
          PRUEF(e.ctl[2].art == cdj::ERZ_CTL_CC && e.ctl[2].nr == 0 && e.ctl[2].wert == 0.5f);
          PRUEF(e.ctl[3].art == cdj::ERZ_CTL_CC && e.ctl[3].nr == 127 && e.ctl[3].wert == 0.0f);      // clamped
        }
        delete fe;
      }
      sende(21, {{15, 0.5f}, {80, 0.5f}, {127, 0.5f}, {256, 0.5f}});   // unknown codes: skipped, the event stays valid, no control
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
        PRUEF(fe->n == 1 && fe->ev[0].n_ctl == 0);
        delete fe;
      }
      for (int code : {16, 79, 128, 255}) {   // NaN on a known control code is a format error like the kit codes
        sende(22, {{code, std::nanf("")}});
        PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "protokoll"));
        PRUEF(!bef->hole(b));
      }
    }
    // 15. F08 (Glanz 2.4.2): Noten bis 255 (Zusatz-Kit auf 128 + note), 256 ist ein Formfehler
    {
      cdj::osc::Schreiber hoch(v::erz_ev);
      hoch.i(1).i(3).i(10).i(255).d(8.0).d(0.25).f(1.0f);
      const auto paket_h = bundle({&f, &hoch});
      netz.paket(paket_h.data(), paket_h.size());
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        PRUEF(static_cast<const cdj::ErzFenster*>(b.zeiger)->ev[0].note == 255);
        delete static_cast<const cdj::ErzFenster*>(b.zeiger);
      }
      cdj::osc::Schreiber zu(v::erz_ev);
      zu.i(1).i(3).i(11).i(256).d(8.0).d(0.25).f(1.0f);
      const auto paket_z = bundle({&f, &zu});
      netz.paket(paket_z.data(), paket_z.size());
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "protokoll"));
      b = cdj::Befehl{};
      PRUEF(!bef->hole(b));
    }
    {  // Rollslip Task 9: /erz/cc lives in the window bundle next to /erz/ev; alone it is a protocol error (Audit F02: it must never crash the core)
      auto cc = [](int strom_nr, int ev_id, int nr, double beat, float wert) {
        cdj::osc::Schreiber c(v::erz_cc);
        c.i(strom_nr).i(ev_id).i(nr).d(beat).f(wert);
        return c;
      };
      const auto c1 = cc(1, 1, 74, 8.0, 0.5f);
      const auto c2 = cc(1, 2, 1, 4.0, 1.0f);
      const auto gemischt = bundle({&f, &e1, &c1, &e2, &c2});   // any order after the head
      netz.paket(gemischt.data(), gemischt.size());
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
        PRUEF(fe->n == 2 && fe->n_cc == 2);
        PRUEF(fe->cc[0].beat == 8.0 && fe->cc[0].cc == 74 && fe->cc[0].wert == 0.5f);
        PRUEF(fe->cc[1].beat == 4.0 && fe->cc[1].cc == 1 && fe->cc[1].wert == 1.0f);   // arrival order kept (the core sorts on insert)
        delete fe;
      }
      const auto nur_cc = bundle({&f, &c1});   // a window with only a CC: n 0, n_cc 1
      netz.paket(nur_cc.data(), nur_cc.size());
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        const auto* fe = static_cast<const cdj::ErzFenster*>(b.zeiger);
        PRUEF(fe->n == 0 && fe->n_cc == 1);
        delete fe;
      }
      netz.paket(c1.daten(), c1.groesse());   // alone: protokoll, nothing in the ring, the net thread keeps working
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(0), "/erz/cc") && !std::strcmp(g.s(1), "protokoll"));
      b = cdj::Befehl{};
      PRUEF(!bef->hole(b));
      const auto zuerst = bundle({&c1});   // a bundle that starts with /erz/cc: no window head
      netz.paket(zuerst.data(), zuerst.size());
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "unbekannte_adresse"));
      PRUEF(!bef->hole(b));
      struct Schlecht { const char* was; cdj::osc::Schreiber c; };
      const Schlecht schlecht[] = {
          {"cc 128", cc(1, 3, 128, 8.0, 0.5f)},
          {"cc -1", cc(1, 3, -1, 8.0, 0.5f)},
          {"wert 1.5", cc(1, 3, 7, 8.0, 1.5f)},
          {"wert -0.5", cc(1, 3, 7, 8.0, -0.5f)},
          {"wert NaN", cc(1, 3, 7, 8.0, std::nanf(""))},
          {"wert inf", cc(1, 3, 7, 8.0, HUGE_VALF)},
          {"beat NaN", cc(1, 3, 7, std::nan(""), 0.5f)},
          {"beat behind the window", cc(1, 3, 7, 3.0, 0.5f)},
          {"beat at the window end", cc(1, 3, 7, 12.0, 0.5f)},
          {"other stream", cc(2, 3, 7, 8.0, 0.5f)},
      };
      for (const auto& x : schlecht) {
        const auto paket = bundle({&f, &c1, &x.c});
        netz.paket(paket.data(), paket.size());
        const bool gemeldet = g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "protokoll");
        if (!gemeldet) std::printf("erz/cc: %s was not refused as protokoll\n", x.was);
        PRUEF(gemeldet);
        b = cdj::Befehl{};
        PRUEF(!bef->hole(b));
      }
      cdj::osc::Schreiber falsch("/erz/cc", "iiidd");   // wrong types
      falsch.i(1).i(3).i(7).d(8.0).d(0.5);
      const auto p_falsch = bundle({&f, &falsch});
      netz.paket(p_falsch.data(), p_falsch.size());
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "falsche_typen"));
      PRUEF(!bef->hole(b));
      std::vector<cdj::osc::Schreiber> viele;   // ERZ_FENSTER_CC fit, one more does not
      for (int i = 0; i <= cdj::ERZ_FENSTER_CC; ++i) viele.push_back(cc(1, 100 + i, 7, 4.0 + 0.1 * i, 0.5f));
      std::vector<char> voll(16, 0);
      std::memcpy(voll.data(), "#bundle", 8);
      voll[15] = 1;
      auto haenge = [&](const cdj::osc::Schreiber& m) {
        const uint32_t len = htonl((uint32_t)m.groesse());
        const char* lp = reinterpret_cast<const char*>(&len);
        voll.insert(voll.end(), lp, lp + 4);
        voll.insert(voll.end(), m.daten(), m.daten() + m.groesse());
      };
      haenge(f);
      for (int i = 0; i < cdj::ERZ_FENSTER_CC; ++i) haenge(viele[i]);
      netz.paket(voll.data(), voll.size());
      b = cdj::Befehl{};
      PRUEF(bef->hole(b) && b.art == cdj::Befehl::ERZ_FENSTER && b.zeiger);
      if (b.zeiger) {
        PRUEF(static_cast<const cdj::ErzFenster*>(b.zeiger)->n_cc == cdj::ERZ_FENSTER_CC);
        delete static_cast<const cdj::ErzFenster*>(b.zeiger);
      }
      haenge(viele[cdj::ERZ_FENSTER_CC]);
      netz.paket(voll.data(), voll.size());
      PRUEF(g.warte("/e/protokollfehler", 200) && !std::strcmp(g.s(1), "protokoll"));
      b = cdj::Befehl{};
      PRUEF(!bef->hole(b));
    }
    // 10. Quittung und Freigaben aus dem Callback
    cdj::Ereignis q{};
    q.art = cdj::Ereignis::ERZ_QUITTUNG;
    q.deck = 1;
    q.fassung = 9;
    q.erz_zahl[0] = 2; q.erz_zahl[1] = 1; q.erz_zahl[2] = 3; q.erz_zahl[3] = 4; q.erz_zahl[4] = 0; q.erz_zahl[5] = 7;
    q.zeiger = new cdj::ErzFenster();
    ere->schiebe(q);
    cdj::Ereignis a{};
    a.art = cdj::Ereignis::ERZ_ALT;
    a.zeiger = new cdj::Kit();
    ere->schiebe(a);
    netz.ereignisse_senden();  // gibt beide frei (ASan-Bau: kein Leck)
    PRUEF(g.warte("/erz/quittung", 200) && g.m.werte[0].i == 1 && g.m.werte[1].i == 9 && g.m.werte[2].i == 2 &&
          g.m.werte[3].i == 1 && g.m.werte[4].i == 3 && g.m.werte[5].i == 4 && g.m.werte[6].i == 0 && g.m.werte[7].i == 7);
  }

  // S12 task 1: `bk:` with an empty name takes an instrument graph off a stream again. The net thread remembers, per
  // stream, the last ACCEPTED non-graph target (kit or midi) with its kanal and replays it through the normal path.
  {
    auto frei = [](cdj::Befehl& x) {  // graph (form < 0) or kit (form 0); midi has no pointer
      if (!x.zeiger) return;
      if (x.form < 0) cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(x.zeiger)));
      else delete static_cast<const cdj::Kit*>(x.zeiger);
      x.zeiger = nullptr;
    };
    fs::copy_file(dir / "bk/saege.json", dir / "bk/welle.json", fs::copy_options::overwrite_existing);
    // 5. fresh kern: nothing stored, `bk:` is refused as ever (ausserhalb_bereich, no new reason)
    {
      cdj::Netz netz(0, false, bef, ere);
      netz.setze_kit_ordner(dir.string());
      netz.setze_bk_ordner((dir / "bk").string());
      Gegenstelle g;
      cdj::osc::Schreiber h(v::k_hallo);
      h.s("x").i(g.port).i(1);
      netz.paket(h.daten(), h.groesse());
      PRUEF(g.warte("/k/willkommen", 200));
      cdj::Befehl x{};
      strom(netz, 801, "bk:", 5);   // bk_leer_ohne_vorher
      PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 801 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
      PRUEF(!bef->hole(x));
    }
    cdj::Netz netz(0, false, bef, ere);
    netz.setze_kit_ordner(dir.string());
    netz.setze_bk_ordner((dir / "bk").string());
    Gegenstelle g;
    {
      cdj::osc::Schreiber h(v::k_hallo);
      h.s("x").i(g.port).i(1);
      netz.paket(h.daten(), h.groesse());
      PRUEF(g.warte("/k/willkommen", 200));
    }
    cdj::Befehl x{};
    // 1. bk_leer_stellt_vorher_her: midi:2:1 -> graph -> `bk:` gives midi:2:1 back, no graph on the stream
    strom(netz, 810, "midi:2:1", 3);
    PRUEF(bef->hole(x) && x.id == 810 && x.form == 2 && x.politik == 1 && x.zeiger == nullptr);
    strom(netz, 811, "bk:saege", 3);
    PRUEF(bef->hole(x) && x.id == 811 && x.form == -1 && x.zeiger != nullptr);
    frei(x);
    strom(netz, 812, "bk:", 3);
    PRUEF(bef->hole(x) && x.art == cdj::Befehl::ERZ_STROM && x.id == 812 && x.nr == 3 && x.form == 2 && x.politik == 1 &&
          x.zeiger == nullptr && !std::strcmp(x.pfad, "") && !std::strcmp(x.quelle, "erzeuger"));
    PRUEF(!bef->hole(x));
    // per stream: stream 5 never had a target, so `bk:` there stays refused even though stream 3 has one
    strom(netz, 813, "bk:", 5);
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 813 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "ausserhalb_bereich"));
    PRUEF(!bef->hole(x));
    // 2. bk_leer_kit: the first target is a kit; the kit comes back as a fresh object (pointer non-null, graph off)
    strom(netz, 820, "kit:gut", 2);
    PRUEF(bef->hole(x) && x.form == 0 && x.zeiger != nullptr);
    frei(x);
    strom(netz, 821, "bk:welle", 2);
    PRUEF(bef->hole(x) && x.form == -1);
    frei(x);
    strom(netz, 822, "bk:", 2);
    PRUEF(bef->hole(x) && x.id == 822 && x.form == 0 && x.zeiger != nullptr && !std::strcmp(x.pfad, ""));
    if (x.zeiger) PRUEF(static_cast<const cdj::Kit*>(x.zeiger)->n == 1);
    frei(x);
    // 4. bk_ueber_bk: midi:1:1, bk:saege, bk:welle, bk: -> midi 1:1 (a graph never becomes the stored target)
    strom(netz, 830, "midi:1:1", 3);
    PRUEF(bef->hole(x) && x.form == 1);
    strom(netz, 831, "bk:saege", 3);
    PRUEF(bef->hole(x) && x.form == -1);
    frei(x);
    strom(netz, 832, "bk:welle", 3);
    PRUEF(bef->hole(x) && x.form == -1);
    frei(x);
    strom(netz, 833, "bk:", 3);
    PRUEF(bef->hole(x) && x.id == 833 && x.form == 1 && x.politik == 1 && x.zeiger == nullptr);
    // a refused target (midi:5:1) and a failing graph are not stored: the stored one stays midi:1:1
    strom(netz, 834, "midi:5:1", 3);
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 834 && g.m.werte[2].i == 6);
    strom(netz, 835, "bk:kaputt", 3);
    PRUEF(g.warte("/q", 200) && g.m.werte[0].h == 835 && g.m.werte[2].i == 6 && !std::strcmp(g.s(5), "pruefung"));
    PRUEF(!bef->hole(x));
    strom(netz, 836, "bk:", 3);
    PRUEF(bef->hole(x) && x.id == 836 && x.form == 1 && x.politik == 1);
    // the newest accepted non-graph target wins
    strom(netz, 837, "midi:3:7", 3);
    PRUEF(bef->hole(x) && x.form == 3 && x.politik == 7);
    strom(netz, 838, "bk:saege", 3);
    PRUEF(bef->hole(x) && x.form == -1);
    frei(x);
    strom(netz, 839, "bk:", 3);
    PRUEF(bef->hole(x) && x.form == 3 && x.politik == 7);
    // 3. bk_leer_stream: the stored target belongs to the stream, not to a channel. First target on stream 6, remove for stream 6 replays it
    strom(netz, 840, "midi:1:2", 6);
    PRUEF(bef->hole(x) && x.form == 1 && x.politik == 2 && x.nr == 6);
    strom(netz, 841, "bk:saege", 6);
    PRUEF(bef->hole(x) && x.form == -1 && x.nr == 6);
    frei(x);
    strom(netz, 842, "bk:", 6);
    PRUEF(bef->hole(x) && x.id == 842 && x.nr == 6 && x.form == 1 && x.politik == 2);
    PRUEF(!bef->hole(x));
  }
  delete bef;
  delete ere;
  fs::remove_all(dir);
  PRUEF_ENDE();
}
