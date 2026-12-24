// The start values of the core's control table against djk/contract/start_values.tsv. The page server leaves a row out of a project open when the core never
// touched it (/e/replay names the number of remembered rows) and the project wants the value of this file; a core that started elsewhere would keep a control
// the project does not mean. Every family of the file has rows here, every one of its instances starts at the value of the file, and a family that is
// asked for with a wrong value is found (negative control). The page is held against the same file by djk/ui/tests/start_values.test.mjs.
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <fstream>
#include <map>
#include <memory>
#include <string>

#include "cypherdj/signalbox/controls.h"
#include "check.h"

namespace {

// the path with its first number as * (the instance), like family() in djk/contract/start_values.mjs
std::string familie(const std::string& p) {
  size_t a = 0;
  while (a < p.size() && !std::isdigit(static_cast<unsigned char>(p[a]))) ++a;
  size_t b = a;
  while (b < p.size() && std::isdigit(static_cast<unsigned char>(p[b]))) ++b;
  return a == b ? p : p.substr(0, a) + "*" + p.substr(b);
}

int abweichungen(const std::map<std::string, float>& soll, std::map<std::string, int>& zeilen) {
  const auto t = std::make_unique<cypherdj::stellwerk::ReglerTabelle>();
  int n = 0;
  for (int r = 0; r < t->anzahl(); ++r) {
    const auto& d = t->def(r);
    const auto it = soll.find(familie(d.pfad));
    if (it == soll.end()) continue;
    ++zeilen[it->first];
    if (d.vorgabe != it->second && ++n <= 5) std::printf("%s starts at %g, the file says %g\n", d.pfad, (double)d.vorgabe, (double)it->second);
  }
  return n;
}

}  // namespace

int main() {
  std::map<std::string, float> soll;
  std::ifstream f(std::string(CYPHERDJ_DJK) + "/contract/start_values.tsv");
  for (std::string l; std::getline(f, l);) {
    const size_t tab = l.find('\t');
    if (l.empty() || l[0] == '#' || tab == std::string::npos) continue;
    soll[l.substr(0, tab)] = std::strtof(l.c_str() + tab + 1, nullptr);
  }
  std::map<std::string, int> zeilen;
  PRUEF(abweichungen(soll, zeilen) == 0);
  int summe = 0;
  for (const auto& [k, w] : soll) {
    if (!zeilen.count(k)) std::printf("no row of the core belongs to %s\n", k.c_str());
    summe += zeilen.count(k) ? zeilen[k] : 0;
  }
  std::printf("%zu families, %d rows\n", soll.size(), summe);
  PRUEF(soll.size() > 200 && zeilen.size() == soll.size() && summe > 20000);

  soll["spur/*/send/1"] = 0.0f;   // negative control: a send starts closed (-200 dB)
  zeilen.clear();
  PRUEF(abweichungen(soll, zeilen) == 128);
  PRUEF_ENDE();
}
