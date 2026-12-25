// Baukasten S16: the kern reports which graph sits on each graph-capable slot (INTERFACES section 4.10 /k/graph/frage,
// section 5.12 /e/graph). The net thread mirrors the graph names; the mirror changes only when the callback's quittung for
// the command arrives (status 1, 2, 3 or 5), every change goes out as /e/graph, and /k/graph/frage answers every slot.
// The commands are fed through Netz::paket, the callback's quittungen are pushed into the event ring by hand.
#include <arpa/inet.h>
#include <poll.h>
#include <sys/socket.h>
#include <unistd.h>

#include <cstring>
#include <filesystem>
#include <fstream>
#include <map>
#include <string>
#include <utility>
#include <vector>

#include "cypherdj/cypher_bk_ffi.h"
#include "cypherdj/generator.h"
#include "cypherdj/kit.h"
#include "cypherdj/mixer.h"
#include "cypherdj/net.h"
#include "cypherdj/pult_table.h"
#include "peer.h"
#include "check.h"

namespace v = cypherdj::osc;
namespace fs = std::filesystem;

namespace {

struct Msg {
  std::string adr, s0, s1;
  int64_t id = 0;
  int status = 0;
};

// Everything that arrived at the counterpart, in order, until the socket has been silent for `ms`.
std::vector<Msg> lies(Gegenstelle& g, int ms = 30) {
  std::vector<Msg> aus;
  for (;;) {
    pollfd pf{g.sock, POLLIN, 0};
    if (poll(&pf, 1, ms) <= 0) break;
    char buf[2048];
    const ssize_t n = recv(g.sock, buf, sizeof buf, 0);
    if (n <= 0) break;
    cdj::osc::Nachricht m;
    if (!cdj::osc::lesen(buf, static_cast<size_t>(n), m)) continue;
    Msg x;
    x.adr = m.adresse;
    if (x.adr == "/e/graph") {
      x.s0 = m.werte[0].s;
      x.s1 = m.werte[1].s;
    } else if (x.adr == "/zustand/chain") {
      x.s0 = m.werte[0].s;
      x.s1 = std::to_string(m.werte[1].i) + " " + std::to_string(m.werte[2].i) + " " + std::to_string(m.werte[3].i) + " " + std::to_string(m.werte[4].f) + " " +
             std::to_string(m.werte[5].i) + " " + std::to_string(m.werte[6].i) + " " + std::to_string(m.werte[7].f);
    } else if (x.adr == "/e/chain_overload") {
      x.s0 = m.werte[0].s;
      x.s1 = std::to_string(m.werte[1].i) + " " + std::to_string(m.werte[2].f) + " " + std::to_string(m.werte[3].f);
    } else if (x.adr == "/q") {
      x.id = m.werte[0].h;
      x.s0 = m.werte[1].s;
      x.status = m.werte[2].i;
      x.s1 = m.werte[5].s;
    }
    aus.push_back(x);
  }
  return aus;
}

std::vector<std::pair<std::string, std::string>> graphen_aus(const std::vector<Msg>& l) {
  std::vector<std::pair<std::string, std::string>> r;
  for (const auto& m : l)
    if (m.adr == "/e/graph") r.emplace_back(m.s0, m.s1);
  return r;
}
std::vector<std::pair<std::string, std::string>> graphen(Gegenstelle& g) { return graphen_aus(lies(g)); }

void strom(cdj::Netz& n, int64_t id, const char* ziel, int strom_nr) {
  cdj::osc::Schreiber s(v::erz_strom);
  s.h(id).s("erzeuger").i(strom_nr).s(ziel);
  n.paket(s.daten(), s.groesse());
}

void kanal_graph(cdj::Netz& n, int64_t id, const char* quelle, const char* kanal, const char* name) {
  cdj::osc::Schreiber s(v::k_kanal_graph);
  s.h(id).s(quelle).s(kanal).s(name);
  n.paket(s.daten(), s.groesse());
}

void frage(cdj::Netz& n, int64_t id, const char* quelle) {
  cdj::osc::Schreiber s(v::k_graph_frage);
  s.h(id).s(quelle);
  n.paket(s.daten(), s.groesse());
}

// The callback's quittung reaches the net thread through the event ring.
void quitt(cdj::Ereignisring* ere, cdj::Netz& n, int64_t id, const char* quelle, int status, const char* grund = "") {
  cdj::Ereignis e{};
  e.art = cdj::Ereignis::QUITTUNG;
  e.id = id;
  std::strncpy(e.quelle, quelle, sizeof e.quelle - 1);
  e.status = status;
  std::strncpy(e.grund, grund, sizeof e.grund - 1);
  ere->schiebe(e);
  n.ereignisse_senden();
}

// Take the command the net thread queued and release what it owns (the callback is not running in this test).
bool hole_und_frei(cdj::Befehlsring* bef, cdj::Befehl& b) {
  b = cdj::Befehl{};
  if (!bef->hole(b)) return false;
  if (b.zeiger) {
    if (b.art == cdj::Befehl::KANAL_GRAPH || (b.art == cdj::Befehl::ERZ_STROM && b.form < 0))
      cypher_bk_frei(static_cast<CypherBk*>(const_cast<void*>(b.zeiger)));
    else if (b.art == cdj::Befehl::ERZ_STROM)
      delete static_cast<const cdj::Kit*>(b.zeiger);
  }
  return true;
}

int64_t naechste_id = 900;
std::map<std::string, std::string> stand(cdj::Netz& n, Gegenstelle& g) {
  frage(n, naechste_id++, "andreas");
  std::map<std::string, std::string> r;
  for (const auto& p : graphen(g)) r[p.first] = p.second;
  return r;
}

using Liste = std::vector<std::pair<std::string, std::string>>;

}  // namespace

int main() {
  const fs::path dir = fs::path("/dev/shm") / ("test_netz_graph_" + std::to_string(getpid()));
  fs::create_directories(dir / "gut");
  {
    const float d[4] = {0.5f, 0.5f, 0.25f, 0.25f};
    std::ofstream(dir / "gut/bd_0.f32", std::ios::binary).write(reinterpret_cast<const char*>(d), sizeof d);
    std::ofstream(dir / "gut/kit.json") << R"({"schema":1,"name":"gut","klaenge":[{"note":0,"name":"bd:0","datei":"bd_0.f32","frames":2}]})";
  }
  fs::create_directories(dir / "bk");
  std::ofstream(dir / "bk/saege.json") << R"({"format":"baukasten/2","name":"t","stimmen":1,"knoten":[{"id":"n","art":"note"},{"id":"s","art":"saege"},{"id":"o","art":"ausgang"}],"kanten":[{"von":"n.hz","nach":"s.hz"},{"von":"s.aus","nach":"o.x"}]})";
  fs::copy_file(dir / "bk/saege.json", dir / "bk/saege2.json");
  // an effect graph (node eingang, latency 0): the S3c example
  fs::copy_file(fs::path(CYPHERDJ_DJK) / "instruments/modular_dsp/demos/fx-echo-achtel.json", dir / "bk/eff.json",
                fs::copy_options::overwrite_existing);

  auto* bef = new cdj::Befehlsring();
  auto* ere = new cdj::Ereignisring();
  cdj::Befehl b;
  {
    cdj::Netz netz(0, false, bef, ere);
    netz.setze_kit_ordner(dir.string());
    netz.setze_bk_ordner((dir / "bk").string());
    Gegenstelle g;
    {
      cdj::osc::Schreiber s(v::k_hallo);
      s.s("x").i(g.port).i(1);
      netz.paket(s.daten(), s.groesse());
      PRUEF(g.warte("/k/willkommen", 200));
      lies(g);
    }

    // 1. frage on a fresh kern: one /e/graph per slot in graph_platz order, all empty, then quittung 1 and 3
    {
      frage(netz, 7, "andreas");
      const auto l = lies(g);
      const Liste gr = graphen_aus(l);
      // one slot per place, per stream send, the master and per instrument stream, then slots 2.. of every effect chain (pult.json)
      const size_t slots = v::werte::graph_platz.size();
      PRUEF(slots == static_cast<size_t>(cdj::PULT_PLACES + cdj::PULT_STREAM_SENDS + 1 + cdj::PULT_INSTRUMENT_STREAMS_N +
                                         (cdj::PULT_PLACES + 1) * (cdj::PULT_CHAIN_SLOTS - 1)));
      PRUEF(gr.size() == slots);
      for (size_t i = 0; i < gr.size() && i < v::werte::graph_platz.size(); ++i)
        PRUEF(gr[i].first == v::werte::graph_platz[i] && gr[i].second.empty());
      int q1 = 0, q3 = 0;
      bool graph_vor_q = true, q1_vor_q3 = false;
      size_t graphen_gesehen = 0;
      for (const auto& m : l) {
        if (m.adr == "/e/graph") ++graphen_gesehen;
        if (m.adr == "/q" && m.id == 7 && m.s0 == "andreas") {
          graph_vor_q = graph_vor_q && graphen_gesehen == slots;
          if (m.status == 1) ++q1;
          if (m.status == 3) { ++q3; q1_vor_q3 = q1 == 1; }
        }
      }
      PRUEF(q1 == 1 && q3 == 1 && q1_vor_q3 && graph_vor_q);
    }

    // 2. pending until the quittung: nothing before it, exactly one /e/graph at quittung 1, none at quittung 3
    strom(netz, 101, "bk:saege", 3);
    PRUEF(hole_und_frei(bef, b) && b.art == cdj::Befehl::ERZ_STROM && b.id == 101);
    PRUEF(graphen(g).empty());
    PRUEF(netz.graph_wartend() == 1);
    quitt(ere, netz, 101, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/3", "saege"}}));
    quitt(ere, netz, 101, "erzeuger", 3);
    PRUEF(graphen(g).empty());
    PRUEF(netz.graph_wartend() == 0);

    // 3. THE drift case: the erzeuger re-announces stream 3 as a kit target; the graph is gone in the kern
    strom(netz, 102, "kit:gut", 3);
    PRUEF(hole_und_frei(bef, b) && b.id == 102);
    quitt(ere, netz, 102, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/3", ""}}));
    PRUEF(stand(netz, g)["strom/3"] == "");

    // 4. negative control, harmless re-announce: another stream's kit target leaves strom/3 alone
    strom(netz, 103, "bk:saege", 3);
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 103, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/3", "saege"}}));
    strom(netz, 104, "kit:gut", 1);
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 104, "erzeuger", 1);
    PRUEF(graphen(g).empty());
    PRUEF(stand(netz, g)["strom/3"] == "saege");

    // 5. re-announce as a midi target: the slot of that stream empties (strom/5 is another stream and reports nothing)
    strom(netz, 105, "midi:1:1", 3);
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 105, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/3", ""}}));

    // 6. container core K1: every stream owns its slot, no channel is shared any more
    strom(netz, 106, "bk:saege", 2);
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 106, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/2", "saege"}}));
    strom(netz, 150, "bk:saege2", 5);   // another stream with another graph: strom/2 keeps its own
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 150, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/5", "saege2"}}));
    PRUEF(stand(netz, g)["strom/2"] == "saege");
    strom(netz, 108, "kit:gut", 2);   // stream 2 leaves its graph: strom/5 stays
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 108, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/2", ""}}));
    PRUEF(stand(netz, g)["strom/5"] == "saege2");
    strom(netz, 151, "midi:1:1", 5);
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 151, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/5", ""}}));

    // 7. effect graph on a deck and a send return: refused in the callback changes nothing, accepted does
    kanal_graph(netz, 110, "cypher", "deck/1", "eff");
    PRUEF(hole_und_frei(bef, b) && b.art == cdj::Befehl::KANAL_GRAPH && b.id == 110);
    quitt(ere, netz, 110, "cypher", 6, "ki_gestoppt");
    PRUEF(graphen(g).empty());
    PRUEF(stand(netz, g)["deck/1"] == "");
    kanal_graph(netz, 111, "andreas", "deck/1", "eff");
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 111, "andreas", 1);
    quitt(ere, netz, 111, "andreas", 2);
    quitt(ere, netz, 111, "andreas", 3);
    PRUEF((graphen(g) == Liste{{"deck/1", "eff"}}));
    kanal_graph(netz, 112, "andreas", "deck/1", "");
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 112, "andreas", 1);
    PRUEF((graphen(g) == Liste{{"deck/1", ""}}));
    kanal_graph(netz, 113, "andreas", "fx/3", "eff");
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 113, "andreas", 1);
    PRUEF((graphen(g) == Liste{{"fx/3", "eff"}}));
    kanal_graph(netz, 114, "andreas", "fx/3", "");
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 114, "andreas", 1);
    PRUEF((graphen(g) == Liste{{"fx/3", ""}}));

    // 8. id collision guard: the same id from another quelle must not apply the entry
    strom(netz, 120, "bk:saege", 2);
    PRUEF(hole_und_frei(bef, b));
    quitt(ere, netz, 120, "andreas", 1);
    PRUEF(graphen(g).empty());
    quitt(ere, netz, 120, "erzeuger", 1);
    PRUEF((graphen(g) == Liste{{"strom/2", "saege"}}));

    // 9. a refusal answered by the net thread enqueues nothing: a forged quittung for it changes nothing
    strom(netz, 130, "bk:fehlt", 3);
    {
      const auto l = lies(g);
      bool q6 = false;
      for (const auto& m : l) q6 = q6 || (m.adr == "/q" && m.id == 130 && m.status == 6 && m.s1 == "pruefung");
      PRUEF(q6);
    }
    PRUEF(!hole_und_frei(bef, b));
    PRUEF(netz.graph_wartend() == 0);
    quitt(ere, netz, 130, "erzeuger", 1);
    PRUEF(graphen(g).empty());

    // 10. bound: 70 pending loads on deck/2, the queue keeps the newest 64; the evicted first one no longer applies
    for (int i = 0; i < 70; ++i) {
      kanal_graph(netz, 200 + i, "andreas", "deck/2", "eff");
      PRUEF(hole_und_frei(bef, b));
    }
    lies(g);
    PRUEF(netz.graph_wartend() == 64);
    quitt(ere, netz, 200, "andreas", 1);   // evicted: nothing to apply
    PRUEF(graphen(g).empty());
    PRUEF(netz.graph_wartend() == 64);
    quitt(ere, netz, 269, "andreas", 1);   // newest: applies
    PRUEF((graphen(g) == Liste{{"deck/2", "eff"}}));
    PRUEF(netz.graph_wartend() == 63);

    // 11. bad quelle on frage: quittung 6 ausserhalb_bereich and no /e/graph
    frage(netz, 140, "x");
    {
      const auto l = lies(g);
      PRUEF(graphen_aus(l).empty());
      bool q6 = false;
      for (const auto& m : l) q6 = q6 || (m.adr == "/q" && m.id == 140 && m.status == 6 && m.s1 == "ausserhalb_bereich");
      PRUEF(q6);
    }

    // 13. effect chains: the latencies of the slots of one chain add up (waiting entries count too), another strip has its own sum, the master takes none
    {
      const auto lim = [&](const char* name, double ms) {
        std::ofstream(dir / "bk" / (std::string(name) + ".json"))
            << R"({"format":"baukasten/2","name":"lim","stimmen":1,"knoten":[{"id":"e","art":"eingang"},{"id":"d","art":"limiter","decke":0,"vorlauf":)" << ms
            << R"(,"release":100},{"id":"o","art":"ausgang"}],"kanten":[{"von":"e.l","nach":"d.l"},{"von":"e.r","nach":"d.r"},{"von":"d.l","nach":"o.l"},{"von":"d.r","nach":"o.r"}]})";
      };
      lim("lim47", 1.0);
      lim("lim95", 2.0);
      lies(g);
      const auto grund = [&](int64_t id, const char* slot, const char* name) {   // "" = taken into the queue
        kanal_graph(netz, id, "andreas", slot, name);
        std::string r;
        for (const auto& m : lies(g))
          if (m.adr == "/q" && m.id == id && m.status == 6) r = m.s1;
        cdj::Befehl x;
        PRUEF(hole_und_frei(bef, x) == r.empty());
        return r;
      };
      PRUEF(grund(300, "deck/1", "lim47") == "");
      PRUEF(grund(301, "deck/1.2", "lim95") == "latenz");   // 47 (waiting) + 95 > 128
      PRUEF(grund(302, "deck/1.2", "lim47") == "");         // 94
      PRUEF(grund(303, "deck/1.3", "lim47") == "latenz");   // 141
      PRUEF(grund(304, "deck/2.2", "lim95") == "");         // another strip
      PRUEF(grund(305, "master.2", "lim47") == "latenz");
      PRUEF(grund(306, "master.2", "eff") == "");
      for (const int64_t id : {300, 302, 304, 306}) quitt(ere, netz, id, "andreas", 1);
      lies(g);
      PRUEF(grund(307, "deck/1.3", "lim47") == "latenz");   // applied entries count the same
      PRUEF(grund(308, "deck/1", "lim47") == "");           // replacing a slot does not count its own old graph
      PRUEF(grund(309, "deck/1", "") == "");
      PRUEF(grund(310, "deck/1.3", "lim47") == "");         // the empty entry of deck/1 waits: 47 + 47
      for (const int64_t id : {308, 309, 310}) quitt(ere, netz, id, "andreas", 1);
      lies(g);
    }

    // 14. /zustand/chain and /e/chain_overload as the callback reports them
    {
      const std::string strip = cdj::PULT_CONTAINER_PFAD[0];
      cdj::Ereignis e{};
      e.art = cdj::Ereignis::CHAIN_STATE;
      std::strncpy(e.pfad, strip.c_str(), sizeof e.pfad - 1);
      e.status = 6;
      e.deck = 2;
      e.pegel[0] = 1.0f;
      e.pegel[1] = 0.5f;
      e.pegel[3] = 1.0f;
      e.pegel[4] = 2.5f;
      ere->schiebe(e);
      e = cdj::Ereignis{};
      e.art = cdj::Ereignis::CHAIN_OVERLOAD;
      std::strncpy(e.pfad, "master", sizeof e.pfad - 1);
      e.deck = 3;
      e.pegel[0] = 12.5f;
      e.pegel[1] = 91.0f;
      ere->schiebe(e);
      netz.ereignisse_senden();
      const auto l = lies(g);
      PRUEF(l.size() == 2);
      if (l.size() == 2) {
        PRUEF(l[0].adr == "/zustand/chain" && l[0].s0 == strip && l[0].s1 == "6 2 1 0.500000 0 1 2.500000");
        PRUEF(l[1].adr == "/e/chain_overload" && l[1].s0 == "master" && l[1].s1 == "3 12.500000 91.000000");
      }
    }

    // 12. the slot table equals the contract: the graph_kanal entries plus strom/<n> for the instrument streams of pult.json
    {
      const auto in_platz = [](const std::string& k) {
        for (const auto& p : v::werte::graph_platz)
          if (p == k) return true;
        return false;
      };
      PRUEF(v::werte::graph_platz.size() == v::werte::graph_kanal.size() + cdj::PULT_INSTRUMENT_STREAMS_N);
      for (const auto& k : v::werte::graph_kanal) PRUEF(in_platz(std::string(k)));
      for (int n = 1; n <= cdj::PULT_STREAMS; ++n) {
        bool soll = false;
        for (const int strom_nr : cdj::PULT_INSTRUMENT_STREAMS) soll = soll || strom_nr == n;
        const std::string name = "strom/" + std::to_string(n);
        if (in_platz(name) != soll) {
          std::fprintf(stderr, "slot table: %s expected %d\n", name.c_str(), soll);
          PRUEF(false);
        }
      }
    }
  }
  delete bef;
  delete ere;
  fs::remove_all(dir);
  PRUEF_ENDE();
}
