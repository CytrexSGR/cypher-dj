// Settings plan T4: konfig_pruefen() checks a kern.toml the way the start does (0 accepted, 1 with the parser's reason), and
// `cypherdj-kern --konfig-pruefen <file>` does that and exits before any stack, instance or audio setup.
#include <sys/wait.h>
#include <unistd.h>

#include <cstdlib>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <string>

#include "cypherdj/config.h"
#include "check.h"

static std::string schreibe(const std::string& ordner, const std::string& name, const std::string& text) {
  const std::string p = ordner + "/" + name;
  std::ofstream(p) << text;
  return p;
}

// runs the built kern with the check flag; returns the exit code (stderr goes to `fehler_datei`)
static int lauf(const std::string& datei, const std::string& fehler_datei) {
  const std::string befehl = "env -u CYPHERDJ_INSTANZ '" CYPHERDJ_KERN_EXE "' --konfig-pruefen '" + datei + "' 2>'" + fehler_datei +
                             "' >/dev/null";
  const int st = std::system(befehl.c_str());
  return WIFEXITED(st) ? WEXITSTATUS(st) : -1;
}

static std::string lies(const std::string& p) {
  std::ifstream f(p);
  return std::string(std::istreambuf_iterator<char>(f), std::istreambuf_iterator<char>());
}

int main() {
  char vorlage[] = "/tmp/konfig_pruefen_XXXXXX";
  const std::string d = mkdtemp(vorlage);
  std::string grund;

  const std::string gut = schreibe(d, "gut.toml", "version = 1\nstart_bpm = 130.0\n");
  PRUEF(cdj::konfig_pruefen(gut, grund) == 0);
  PRUEF(grund.empty());

  // cross-field rule: the arrangement budget may not exceed the memory budget
  const std::string kreuz = schreibe(d, "kreuz.toml", "version = 1\narr_budget_mib = 4000\nspeicher_budget_mib = 3800\n");
  PRUEF(cdj::konfig_pruefen(kreuz, grund) == 1);
  PRUEF(grund.find("arr_budget_mib") != std::string::npos);

  const std::string unbekannt = schreibe(d, "unbekannt.toml", "version = 1\nnicht_da = 1\n");
  PRUEF(cdj::konfig_pruefen(unbekannt, grund) == 1);
  PRUEF(grund.find("nicht_da") != std::string::npos);

  PRUEF(cdj::konfig_pruefen(d + "/gibt_es_nicht.toml", grund) == 1);
  PRUEF(grund.find("nicht lesbar") != std::string::npos);

  // the built kern: exit 0/1, reason on stderr, nothing else started (no PipeWire needed)
  const std::string err = d + "/err.txt";
  PRUEF(lauf(gut, err) == 0);
  PRUEF(lauf(kreuz, err) == 1);
  PRUEF(lies(err).find("arr_budget_mib") != std::string::npos);
  PRUEF(lauf(d + "/gibt_es_nicht.toml", err) == 1);

  std::filesystem::remove_all(d);
  PRUEF_ENDE();
}
