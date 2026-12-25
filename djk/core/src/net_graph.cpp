// Baukasten S16 (INTERFACES section 4.10 /k/graph/frage, section 5.12 /e/graph): the net thread keeps a mirror of which
// graph sits on each graph-capable slot (osc.json graph_platz). The commands that change a graph (/k/kanal/graph, /erz/strom)
// are remembered as pending entries when the net thread queues them; the mirror changes only when the callback's quittung
// for that command arrives (status 1, 2, 3 or 5), so a refusal inside the callback (ki_gestoppt, ausserhalb_bereich) never
// shows. Every changed slot goes out as /e/graph; /k/graph/frage answers all slots. Net thread only, no realtime code.
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "cypherdj/chain_names.h"
#include "cypherdj/net.h"
#include "cypherdj/net_help.h"
#include "cypherdj/pult_table.h"

namespace cdj {

namespace v = cypherdj::osc;

namespace {

constexpr size_t GRAPH_WARTEND_MAX = 64;  // oldest entry is dropped beyond this

}  // namespace

bool Netz::graph_paket(const v::Adresse* a, const osc::Nachricht& m) {
  if (a->pfad != v::k_graph_frage.pfad) return false;
  namespace f = v::feld::k_graph_frage;
  const int64_t id = m.werte[f::id].h;
  const char* quelle = m.werte[f::quelle].s;
  if (!netz_hilfe::quelle_ok(quelle)) {
    quittung(id, quelle, 6, stand_sample_, stand_beat_, "ausserhalb_bereich");
    return true;
  }
  for (const auto& slot : v::werte::graph_platz) {
    const std::string name = graph_platz_name(std::string(slot));
    sende_graph(std::string(slot).c_str(), name);
  }
  quittung(id, quelle, 1, stand_sample_, stand_beat_, "");
  quittung(id, quelle, 3, stand_sample_, stand_beat_, "");
  return true;
}

uint32_t Netz::graph_kette_latenz(int strip, int slot) const {
  uint32_t summe = 0;
  for (int s = 0; s < CHAIN_SLOTS; ++s) {
    if (s == slot) continue;
    std::string name = chain_strip_path(strip);
    if (s > 0) name += PULT_CHAIN_SEPARATOR + std::to_string(s + 1);
    const auto it = graph_lat_.find(name);
    uint32_t latenz = it == graph_lat_.end() ? 0 : it->second;
    for (const GraphWartend& w : graph_wartend_)
      if (w.strom == 0 && w.kanal == name) latenz = w.latenz;   // the newest entry that waits for its quittung
    summe += latenz;
  }
  return summe;
}

void Netz::graph_vormerken(int64_t id, const char* quelle, const char* kanal, const char* name, int strom, uint32_t latenz) {
  GraphWartend w{id, quelle, kanal, name, strom, latenz};
  graph_wartend_.push_back(std::move(w));
  while (graph_wartend_.size() > GRAPH_WARTEND_MAX) graph_wartend_.pop_front();
}

void Netz::graph_quittung(const Ereignis& e) {
  for (auto it = graph_wartend_.begin(); it != graph_wartend_.end(); ++it) {
    if (it->id != e.id || it->quelle != e.quelle) continue;
    GraphWartend w = std::move(*it);
    graph_wartend_.erase(it);
    bool annehmen = e.status == 1 || e.status == 2 || e.status == 3 || e.status == 5;
    if (annehmen) graph_anwenden(w);
    return;
  }
}

void Netz::graph_anwenden(const GraphWartend& w) {
  static_assert(sizeof(graph_strom_) / sizeof(graph_strom_[0]) == PULT_STREAMS, "net.h graph_strom_: one mirror slot per stream of pult.json (strom_n)");
  std::vector<std::string> vorher;
  for (const auto& slot : v::werte::graph_platz) vorher.push_back(graph_platz_name(std::string(slot)));
  if (w.strom == 0) {  // insert slot (deck/1..4, fx/3, fx/4)
    if (w.name.empty()) graph_insert_.erase(w.kanal);
    else graph_insert_[w.kanal] = w.name;
    if (w.name.empty()) graph_lat_.erase(w.kanal);
    else graph_lat_[w.kanal] = w.latenz;
  } else if (is_stream(w.strom)) {  // stream: channel and the graph it carries ("" = none)
    graph_strom_[w.strom - 1] = GraphStrom{w.kanal, w.name};
  }
  size_t i = 0;
  for (const auto& slot : v::werte::graph_platz) {
    const std::string nach = graph_platz_name(std::string(slot));
    if (nach != vorher[i]) sende_graph(std::string(slot).c_str(), nach);
    ++i;
  }
}

std::string Netz::graph_platz_name(const std::string& kanal) const {
  if (kanal.compare(0, 6, "strom/") == 0) {  // the graph a stream carries ("" = none)
    const int n = std::atoi(kanal.c_str() + 6);
    return is_stream(n) ? graph_strom_[n - 1].name : std::string();
  }
  const auto it = graph_insert_.find(kanal);
  return it == graph_insert_.end() ? std::string() : it->second;
}

void Netz::sende_graph(const char* kanal, const std::string& name) {
  osc::Schreiber s(v::e_graph);
  s.s(kanal).s(name.c_str());
  an_alle(s);
}

}  // namespace cdj
