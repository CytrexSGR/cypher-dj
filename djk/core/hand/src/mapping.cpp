// Hand-Weg: Mapping-Datei lesen und prüfen (INTERFACES §7.2). Nicht-Echtzeit.
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>

#include "cypherdj/member_number.h"
#include "cypherdj/pult_table.h"
#include "hand/led.h"
#include "hand/mapping.h"
#include "json_lines.h"

namespace hand {

namespace {

using json::Wert;

// Ein Fehler wird genau einmal gesetzt; Rückgabe immer false, damit `return fehl(...)` passt.
struct Pruefung {
  Fehler* f;
  bool fehl(FehlerArt art, int zeile, const std::string& text) {
    f->art = art;
    f->zeile = zeile;
    std::snprintf(f->text, sizeof f->text, "Zeile %d: %s: %s", zeile, name(art), text.c_str());
    return false;
  }
  bool nur_felder(const Wert& o, const char* const* erlaubt, int n) {
    for (const Wert::Feld& fe : o.o) {
      bool ok = false;
      for (int i = 0; i < n; i++) ok = ok || fe.name == erlaubt[i];
      if (!ok) return fehl(FehlerArt::feld_unbekannt, fe.zeile, "\"" + fe.name + "\"");
    }
    return true;
  }
  const Wert* pflicht(const Wert& o, const char* feld, Wert::Art art) {
    const Wert::Feld* fe = o.feld(feld);
    if (!fe) {
      fehl(FehlerArt::feld_fehlt, o.zeile, std::string("\"") + feld + "\"");
      return nullptr;
    }
    if (fe->wert.art != art) {
      fehl(FehlerArt::feld_typ, fe->wert.zeile, std::string("\"") + feld + "\" hat den falschen Typ");
      return nullptr;
    }
    return &fe->wert;
  }
  bool ganzzahl(const Wert& v, const char* feld, int min, int max, int* aus, FehlerArt art) {
    if (v.art != Wert::zahl || !v.ganz || v.d < min || v.d > max)
      return fehl(art, v.zeile, std::string("\"") + feld + "\" muss eine ganze Zahl von " + std::to_string(min) +
                                    " bis " + std::to_string(max) + " sein");
    *aus = static_cast<int>(v.d);
    return true;
  }
  bool text_feld(const Wert& o, const char* feld, char* aus, size_t max, bool noetig) {
    const Wert::Feld* fe = o.feld(feld);
    if (!fe) {
      if (noetig) return fehl(FehlerArt::feld_fehlt, o.zeile, std::string("\"") + feld + "\"");
      aus[0] = 0;
      return true;
    }
    if (fe->wert.art != Wert::text || fe->wert.s.size() >= max)
      return fehl(FehlerArt::feld_typ, fe->wert.zeile,
                  std::string("\"") + feld + "\" muss Text mit höchstens " + std::to_string(max - 1) + " Bytes sein");
    std::memcpy(aus, fe->wert.s.c_str(), fe->wert.s.size() + 1);
    return true;
  }
  bool nachricht(const Wert& v, Nachricht* n) {
    if (v.art != Wert::objekt) return fehl(FehlerArt::nachricht, v.zeile, "\"nachricht\" muss ein Objekt sein");
    static const char* const F[] = {"typ", "kanal", "nr"};
    if (!nur_felder(v, F, 3)) return false;
    const Wert* typ = pflicht(v, "typ", Wert::text);
    if (!typ) return false;
    if (typ->s == "cc") n->typ = NachrichtTyp::cc;
    else if (typ->s == "note") n->typ = NachrichtTyp::note;
    else return fehl(FehlerArt::nachricht, typ->zeile, "typ \"" + typ->s + "\" (erlaubt: cc, note)");
    const Wert* k = pflicht(v, "kanal", Wert::zahl);
    const Wert* nr = k ? pflicht(v, "nr", Wert::zahl) : nullptr;
    if (!k || !nr) return false;
    int kanal = 0, num = 0;
    if (!ganzzahl(*k, "kanal", 0, 16, &kanal, FehlerArt::nachricht)) return false;
    if (!ganzzahl(*nr, "nr", 0, 127, &num, FehlerArt::nachricht)) return false;
    n->kanal = static_cast<uint8_t>(kanal);
    n->nr = static_cast<uint8_t>(num);
    return true;
  }
};

// Learn page targets task 4: prefixes of the targets the page server owns (ZielArt::seite)
constexpr const char* SEITEN_PRAEFIXE[] = {"modul/", "aufnahme/"};

// Live capture K3 (§7.2): the closed list of the actions under aufnahme/. The rest of the target text must be exactly one of these; the page server runs them, the core reports them as /e/seitenziel.
constexpr const char* AUFNAHME_AKTIONEN[] = {"rec", "rec_alle", "undo", "quant_weiter", "start_weiter", "klick"};
constexpr const char* AUFNAHME_PRAEFIX = "aufnahme/";

bool aufnahme_aktion_bekannt(const char* z) {
  const size_t l = std::strlen(AUFNAHME_PRAEFIX);
  for (const char* a : AUFNAHME_AKTIONEN)
    if (std::strcmp(z + l, a) == 0) return true;
  return false;
}

// Drum rack W1-F (§7.2): strom/<1..16, no leading zero>/rack/<[a-z0-9_]+> is a page target (a knob of the selected pad of a kit stream). A pattern, not
// a list: the page server owns the names, so a new rack knob needs no core change.
bool rack_ziel(const char* z) {
  if (std::strncmp(z, "strom/", 6) != 0) return false;
  const char* n = z + 6;
  int nr = 0, stellen = 0;
  while (n[stellen] >= '0' && n[stellen] <= '9' && stellen < 3) nr = nr * 10 + (n[stellen++] - '0');
  if (stellen == 0 || n[0] == '0' || nr < 1 || nr > 16) return false;
  n += stellen;
  if (std::strncmp(n, "/rack/", 6) != 0) return false;
  n += 6;
  if (*n == 0) return false;
  for (; *n; ++n)
    if (!((*n >= 'a' && *n <= 'z') || (*n >= '0' && *n <= '9') || *n == '_')) return false;
  return true;
}

// ziel -> Eintrag-Felder; false: unbekanntes Ziel
bool ziel_aufloesen(const char* z, const stellwerk::ReglerTabelle& tab, Eintrag* e) {
  e->regler = -1;
  e->schalter = false;
  const int r = tab.suche(z);
  if (r >= 0) {
    const stellwerk::ReglerDef& d = tab.def(r);
    if (d.transport) return false;   // deck/<n>/transport ist ein Halter, kein Ziel der Hand
    e->ziel_art = ZielArt::regler;
    e->regler = static_cast<int16_t>(r);
    e->schalter = d.kurve.typ == stellwerk::KurvenTyp::schalter;
    return true;
  }
  if (std::strcmp(z, "tempo") == 0) {
    e->ziel_art = ZielArt::tempo;
    return true;
  }
  if (std::strcmp(z, "arr/start_stopp") == 0) {  // D1 K1 (§7.2): Transport des Arrangements
    e->ziel_art = ZielArt::arr;
    e->arr_aktion = ArrAktion::start_stopp;
    return true;
  }
  if (std::strncmp(z, "taste/", 6) == 0) {
    e->ziel_art = ZielArt::taste;
    return taste_aus_text(z + 6, &e->taste);
  }
  // Learn page targets task 4 (§7.2): a target under one of these prefixes belongs to the page server; the core reports it as
  // /e/seitenziel (§5.8) and runs nothing itself. The prefix alone is no target.
  for (const char* pr : SEITEN_PRAEFIXE) {
    const size_t l = std::strlen(pr);
    if (std::strncmp(z, pr, l) == 0 && z[l] != 0) {
      if (std::strcmp(pr, AUFNAHME_PRAEFIX) == 0 && !aufnahme_aktion_bekannt(z)) return false;   // K3: an unknown action under aufnahme/ is no target
      e->ziel_art = ZielArt::seite;
      return true;
    }
  }
  if (rack_ziel(z)) {   // W1-F: the rack knobs of a kit stream, run by the page server
    e->ziel_art = ZielArt::seite;
    return true;
  }
  // Control macros (§7.2): steuermakro/<1..32>, no leading zero; the targets come from the entry's "ziele"
  if (std::strncmp(z, "steuermakro/", 12) == 0) {
    const char* n = z + 12;
    int nr = 0, stellen = 0;
    while (n[stellen] >= '0' && n[stellen] <= '9' && stellen < 3) nr = nr * 10 + (n[stellen++] - '0');
    if (stellen == 0 || n[stellen] != 0 || n[0] == '0' || nr < 1 || nr > MAX_STEUERMAKROS) return false;
    e->ziel_art = ZielArt::steuermakro;
    return true;
  }
  // deck/<n>/<aktion>, n a file player of pult.json (players)
  const char* nach = nullptr;
  const int deck = std::strncmp(z, "deck/", 5) == 0 ? cdj::read_member_number(z + 5, cdj::PULT_PLAYERS, &nach) : 0;
  if (deck == 0 || *nach != '/') return false;
  e->ziel_art = ZielArt::deck;
  e->deck = static_cast<uint8_t>(deck);
  const char* a = nach + 1;
  if (deck_aktion_aus_text(a, &e->aktion)) return true;
  auto nummer = [](const char* s, int* aus) {
    if (s[0] < '1' || s[0] > '8' || s[1] != 0) return false;
    *aus = s[0] - '0';
    return true;
  };
  int k = 0;
  if (std::strncmp(a, "hotcue/", 7) == 0 && nummer(a + 7, &k)) {
    e->aktion = DeckAktion::hotcue;
    e->hotcue = static_cast<uint8_t>(k);
    return true;
  }
  if (std::strncmp(a, "hotcue_setzen/", 14) == 0 && nummer(a + 14, &k)) {
    e->aktion = DeckAktion::hotcue_setzen;
    e->hotcue = static_cast<uint8_t>(k);
    return true;
  }
  if (std::strncmp(a, "roll/", 5) == 0 && a[5]) {
    char* ende = nullptr;
    const double b = std::strtod(a + 5, &ende);
    if (*ende != 0 || !(b >= 1.0 / 32 && b <= 128.0)) return false;
    e->aktion = DeckAktion::roll;
    e->roll_beats = static_cast<float>(b);
    return true;
  }
  return false;
}

// Welche Arten ein Ziel verträgt (Festlegung dieser Scheibe, siehe Plan F2)
bool art_passt(const Eintrag& e, const stellwerk::ReglerTabelle& tab, std::string* warum) {
  switch (e.ziel_art) {
    case ZielArt::regler: {
      const stellwerk::KurvenTyp k = tab.def(e.regler).kurve.typ;
      if (e.hold) {   // on and off are the whole range: a switch, or a continuous control whose value is its position (bk rows)
        const stellwerk::ReglerDef& d = tab.def(e.regler);
        if (!e.schalter && (k != stellwerk::KurvenTyp::linear || d.min != 0.0f || d.max != 1.0f || d.db || d.ganzzahlig)) {
          *warum = "hold only at switches and continuous controls with the range 0..1";
          return false;
        }
        return true;
      }
      if (e.stufen > 0) {
        // stufen: a button cycles a continuous control through N positions. The step arithmetic works on the position
        // 0..1, so it needs a control whose value is that position: range 0..1, linear default curve (bk rows).
        const stellwerk::ReglerDef& d = tab.def(e.regler);
        if (e.art != Art::taste) {
          *warum = "stufen nur mit art taste";
          return false;
        }
        if (e.schalter) {
          *warum = "stufen nicht an Schalter-Reglern (die Taste schaltet sie um)";
          return false;
        }
        if (k != stellwerk::KurvenTyp::linear || d.min != 0.0f || d.max != 1.0f || d.db || d.ganzzahlig) {
          *warum = "stufen nur an stetigen Reglern mit dem Bereich 0..1 (Baukasten-Regler)";
          return false;
        }
        return true;
      }
      if (e.art == Art::taste && !e.schalter) {
        *warum = "taste nur an Schalter-Reglern (kill, pfl, split); an stetigen Reglern nur mit \"stufen\"";
        return false;
      }
      if (e.art == Art::relativ && k == stellwerk::KurvenTyp::schalter) {
        *warum = "relativ nicht an Schalter-Reglern";
        return false;
      }
      return true;
    }
    case ZielArt::tempo:
      if (e.art != Art::relativ) *warum = "tempo nur relativ (Encoder, §7.3 Punkt 7)";
      return e.art == Art::relativ;
    case ZielArt::deck: {
      const bool rel = e.aktion == DeckAktion::loop_laenge || e.aktion == DeckAktion::nudge;
      const Art soll = rel ? Art::relativ : Art::taste;
      if (e.art != soll) *warum = std::string(name(e.aktion)) + " nur " + name(soll);
      return e.art == soll;
    }
    case ZielArt::taste: {
      Art soll = Art::taste;
      if (e.taste == Taste::autonomie) soll = Art::absolut;
      if (e.taste == Taste::spielart || e.taste == Taste::laenge || e.taste == Taste::kiste_wahl) soll = Art::relativ;
      if (e.art != soll) *warum = std::string("taste/") + name(e.taste) + " nur " + name(soll);
      return e.art == soll;
    }
    case ZielArt::arr:   // D1 K1: arr/start_stopp ist eine Taste
      if (e.art != Art::taste) *warum = "arr/start_stopp nur taste";
      return e.art == Art::taste;
    case ZielArt::seite:   // learn page targets task 4: a knob (absolut, the CC value) or a key (taste, press and release)
      if (std::strncmp(e.ziel, AUFNAHME_PRAEFIX, std::strlen(AUFNAHME_PRAEFIX)) == 0) {   // live capture K3: a record action is a key
        if (e.art != Art::taste) *warum = "aufnahme nur taste";
        return e.art == Art::taste;
      }
      if (rack_ziel(e.ziel)) {   // W1-F: a rack knob is a knob
        if (e.art != Art::absolut) *warum = "rack nur absolut";
        return e.art == Art::absolut;
      }
      if (e.art != Art::absolut && e.art != Art::taste) *warum = "seite nur absolut oder taste";
      return e.art == Art::absolut || e.art == Art::taste;
    case ZielArt::steuermakro:   // control macros: a knob or fader (CC value -> position 0..1)
      if (e.art != Art::absolut) *warum = "steuermakro only absolut";
      return e.art == Art::absolut;
  }
  return false;
}

// ADR 043 point 6: erz/<n>/<suffix> (n 1..16, a non-empty suffix) is an alias of the page server, not a core address
bool ist_alias(const std::string& z) {
  if (z.compare(0, 4, "erz/") != 0) return false;
  size_t i = 4, n = 0;
  int nr = 0;
  while (i < z.size() && z[i] >= '0' && z[i] <= '9' && n < 3) nr = nr * 10 + (z[i++] - '0'), ++n;
  if (n == 0 || z[4] == '0' || nr < 1 || nr > 16) return false;
  return i + 1 < z.size() && z[i] == '/';
}

// Control macros (§7.2): "ziele" of a steuermakro entry -> the next free block of m. 1..8 objects {ziel, von, bis}; ziel a core control row
// (not a transport holder, not a switch, not a step list), no row twice, von and bis inside the row's min..max, von != bis.
bool ziele_lesen(Pruefung& p, const Wert& v, const stellwerk::ReglerTabelle& tab, Mapping* m, Eintrag* e) {
  const Wert* zl = p.pflicht(v, "ziele", Wert::liste);
  if (!zl) return false;
  if (zl->l.empty()) return p.fehl(FehlerArt::feld_typ, zl->zeile, "\"ziele\" needs 1 to " + std::to_string(MAX_STEUERMAKRO_ZIELE) + " targets");
  if (zl->l.size() > static_cast<size_t>(MAX_STEUERMAKRO_ZIELE))
    return p.fehl(FehlerArt::zu_viele, zl->zeile, "at most " + std::to_string(MAX_STEUERMAKRO_ZIELE) + " targets per controller macro");
  if (m->n_makros >= MAX_STEUERMAKROS)
    return p.fehl(FehlerArt::zu_viele, v.zeile, "at most " + std::to_string(MAX_STEUERMAKROS) + " controller macros per file");
  MakroZiele& b = m->makro[m->n_makros];
  b = MakroZiele{};
  for (const Wert& z : zl->l) {
    if (z.art != Wert::objekt) return p.fehl(FehlerArt::feld_typ, z.zeile, "a target must be an object");
    static const char* const ZF[] = {"ziel", "von", "bis"};
    if (!p.nur_felder(z, ZF, 3)) return false;
    const Wert* pfad = p.pflicht(z, "ziel", Wert::text);
    const Wert* von = pfad ? p.pflicht(z, "von", Wert::zahl) : nullptr;
    const Wert* bis = von ? p.pflicht(z, "bis", Wert::zahl) : nullptr;
    if (!bis) return false;
    const int r = tab.suche(pfad->s.c_str());
    if (r < 0 || tab.def(r).transport) return p.fehl(FehlerArt::unbekanntes_ziel, pfad->zeile, "\"" + pfad->s + "\"");
    const stellwerk::ReglerDef& d = tab.def(r);
    if (d.kurve.typ == stellwerk::KurvenTyp::schalter || d.kurve.typ == stellwerk::KurvenTyp::stufen)
      return p.fehl(FehlerArt::falsche_art, pfad->zeile, "controller macro only on continuous controls, not on " + pfad->s);
    if (von->d < d.min || von->d > d.max || bis->d < d.min || bis->d > d.max || von->d == bis->d)
      return p.fehl(FehlerArt::feld_typ, von->zeile,
                    "von != bis inside " + std::to_string(d.min) + " to " + std::to_string(d.max) + " required (" + pfad->s + ")");
    for (int i = 0; i < b.n; ++i)
      if (b.ziel[i].regler == r) return p.fehl(FehlerArt::doppelt, pfad->zeile, "\"" + pfad->s + "\" twice in one controller macro");
    MakroZiel& mz = b.ziel[b.n++];
    mz.regler = static_cast<int16_t>(r);
    mz.kurve.typ = stellwerk::KurvenTyp::linear;
    mz.kurve.min = static_cast<float>(von->d);
    mz.kurve.max = static_cast<float>(bis->d);
    mz.kurve.kill_unter_min = false;
  }
  e->makro = static_cast<int8_t>(m->n_makros++);
  return true;
}

bool eintrag_lesen(Pruefung& p, const Wert& v, const stellwerk::ReglerTabelle& tab, Mapping* m, Eintrag* e) {
  std::memset(e, 0, sizeof *e);
  e->regler = -1;
  e->makro = -1;
  e->faktor = 1.0f;
  e->zeile = v.zeile;
  if (v.art != Wert::objekt) return p.fehl(FehlerArt::feld_typ, v.zeile, "Eintrag muss ein Objekt sein");
  // name: free text of the page server (a controller macro's label); the core ignores it
  static const char* const F[] = {"nachricht", "ziel", "art", "kodierung", "kurve", "kill_unter_min", "quant", "stufen", "ziele", "name", "faktor", "endlos",
                                  "hold"};
  if (!p.nur_felder(v, F, 13)) return false;
  const Wert* n = p.pflicht(v, "nachricht", Wert::objekt);
  if (!n || !p.nachricht(*n, &e->nachricht)) return false;
  const Wert* ziel = p.pflicht(v, "ziel", Wert::text);
  if (!ziel) return false;
  if (ziel->s.size() >= TEXT || !ziel_aufloesen(ziel->s.c_str(), tab, e))
    return p.fehl(FehlerArt::unbekanntes_ziel, ziel->zeile, "\"" + ziel->s + "\"");
  std::memcpy(e->ziel, ziel->s.c_str(), ziel->s.size() + 1);
  const Wert* art = p.pflicht(v, "art", Wert::text);
  if (!art) return false;
  if (art->s == "absolut") e->art = Art::absolut;
  else if (art->s == "relativ") e->art = Art::relativ;
  else if (art->s == "beruehrung") e->art = Art::beruehrung;
  else if (art->s == "taste") e->art = Art::taste;
  else return p.fehl(FehlerArt::falsche_art, art->zeile, "\"" + art->s + "\" (erlaubt: absolut, relativ, beruehrung, taste)");

  // kodierung: Pflicht bei relativ, sonst verboten
  const Wert::Feld* kod = v.feld("kodierung");
  if (e->art == Art::relativ) {
    if (!kod) return p.fehl(FehlerArt::falsche_kodierung, v.zeile, "relativ braucht \"kodierung\"");
    if (kod->wert.art == Wert::text && kod->wert.s == "zweierkomplement") e->kodierung = Kodierung::zweierkomplement;
    else if (kod->wert.art == Wert::text && kod->wert.s == "versatz64") e->kodierung = Kodierung::versatz64;
    else
      return p.fehl(FehlerArt::falsche_kodierung, kod->wert.zeile,
                    "\"" + kod->wert.s + "\" (erlaubt: zweierkomplement, versatz64)");
  } else if (kod) {
    return p.fehl(FehlerArt::falsche_kodierung, kod->zeile, "\"kodierung\" nur bei art relativ");
  }

  if ((e->art == Art::absolut || e->art == Art::relativ) && e->nachricht.typ != NachrichtTyp::cc)
    return p.fehl(FehlerArt::falsche_art, art->zeile, std::string(name(e->art)) + " braucht eine cc-Nachricht");
  // stufen: 2..16 positions for a button at a continuous control; art_passt names the targets/arts that do not fit
  if (const Wert::Feld* st = v.feld("stufen")) {
    int n = 0;
    if (!p.ganzzahl(st->wert, "stufen", 2, 16, &n, FehlerArt::feld_typ)) return false;
    if (e->ziel_art != ZielArt::regler)
      return p.fehl(FehlerArt::falsche_art, st->zeile, std::string("stufen nur an Reglern (Ziel ") + e->ziel + ")");
    e->stufen = static_cast<uint8_t>(n);
  }
  // hold: a button or pad that holds a switch or a 0..1 control at 1 while it is down; read before art_passt, which lets a taste at such a control pass
  if (const Wert::Feld* h = v.feld("hold")) {
    if (h->wert.art != Wert::wahr_falsch) return p.fehl(FehlerArt::feld_typ, h->wert.zeile, "\"hold\" muss true oder false sein");
    if (h->wert.b && (e->ziel_art != ZielArt::regler || e->art != Art::taste || e->stufen > 0))
      return p.fehl(FehlerArt::falsche_art, h->zeile, std::string("\"hold\" only on a control with art taste and without stufen (target ") + e->ziel + ")");
    e->hold = h->wert.b;
  }
  // faktor: 0.25..8 for an endless encoder (art absolut or relativ at a regler); default 1
  if (const Wert::Feld* fk = v.feld("faktor")) {
    if (fk->wert.art != Wert::zahl || !(fk->wert.d >= 0.25) || !(fk->wert.d <= 8.0))
      return p.fehl(FehlerArt::feld_typ, fk->wert.zeile, "\"faktor\" muss eine Zahl von 0.25 bis 8 sein");
    if (e->ziel_art != ZielArt::regler || (e->art != Art::absolut && e->art != Art::relativ))
      return p.fehl(FehlerArt::falsche_art, fk->zeile,
                    std::string("\"faktor\" nur an Reglern mit art absolut oder relativ (Ziel ") + e->ziel + ")");
    e->faktor = static_cast<float>(fk->wert.d);
  }
  // endlos: an endless encoder that sends absolute CCs (art absolut at a regler, no switch); its CCs are read as deltas (translator.cpp)
  if (const Wert::Feld* en = v.feld("endlos")) {
    if (en->wert.art != Wert::wahr_falsch) return p.fehl(FehlerArt::feld_typ, en->wert.zeile, "\"endlos\" muss true oder false sein");
    if (en->wert.b && (e->ziel_art != ZielArt::regler || e->art != Art::absolut))
      return p.fehl(FehlerArt::falsche_art, en->zeile, std::string("\"endlos\" nur an Reglern mit art absolut (Ziel ") + e->ziel + ")");
    e->endlos = en->wert.b;
  }
  if (e->faktor != 1.0f && e->ziel_art == ZielArt::regler && e->schalter)
    return p.fehl(FehlerArt::falsche_art, v.zeile, std::string("\"faktor\" nicht an Schalter-Reglern (Ziel ") + e->ziel + ")");
  if (e->endlos && e->schalter)
    return p.fehl(FehlerArt::falsche_art, v.zeile, std::string("\"endlos\" nicht an Schalter-Reglern (Ziel ") + e->ziel + ")");
  std::string warum;
  if (!art_passt(*e, tab, &warum)) return p.fehl(FehlerArt::falsche_art, art->zeile, warum + " (Ziel " + e->ziel + ")");
  // ziele: required on steuermakro/<n>, refused on every other target
  if (e->ziel_art == ZielArt::steuermakro) {
    if (!ziele_lesen(p, v, tab, m, e)) return false;
  } else if (const Wert::Feld* zf = v.feld("ziele")) {
    return p.fehl(FehlerArt::feld_unbekannt, zf->zeile, std::string("\"ziele\" only on steuermakro/<n> (target ") + e->ziel + ")");
  }

  // kurve und kill_unter_min
  const Wert::Feld* ku = v.feld("kurve");
  const Wert::Feld* kill = v.feld("kill_unter_min");
  if (ku) {
    if (e->ziel_art != ZielArt::regler || (e->art != Art::absolut && e->art != Art::relativ))
      return p.fehl(FehlerArt::kurve, ku->zeile, "\"kurve\" nur an Reglern mit art absolut oder relativ");
    const stellwerk::ReglerDef& d = tab.def(e->regler);
    if (d.kurve.typ != stellwerk::KurvenTyp::fader_db && d.kurve.typ != stellwerk::KurvenTyp::linear)
      return p.fehl(FehlerArt::kurve, ku->zeile, std::string("keine eigene Kurve für ") + e->ziel);
    const Wert& k = ku->wert;
    if (k.art != Wert::objekt) return p.fehl(FehlerArt::kurve, k.zeile, "\"kurve\" muss ein Objekt sein");
    static const char* const K[] = {"typ", "min", "max"};
    if (!p.nur_felder(k, K, 3)) return false;
    const Wert* typ = p.pflicht(k, "typ", Wert::text);
    const Wert* mn = typ ? p.pflicht(k, "min", Wert::zahl) : nullptr;
    const Wert* mx = mn ? p.pflicht(k, "max", Wert::zahl) : nullptr;
    if (!mx) return false;
    if (typ->s == "linear") e->kurve.typ = stellwerk::KurvenTyp::linear;
    else if (typ->s == "fader_db") e->kurve.typ = stellwerk::KurvenTyp::fader_db;
    else return p.fehl(FehlerArt::kurve, typ->zeile, "typ \"" + typ->s + "\" (erlaubt: linear, fader_db)");
    if (e->kurve.typ == stellwerk::KurvenTyp::fader_db && !d.db)
      return p.fehl(FehlerArt::kurve, typ->zeile, std::string("fader_db nur an dB-Reglern, nicht an ") + e->ziel);
    if (!(mn->d < mx->d) || mn->d < d.min || mx->d > d.max)
      return p.fehl(FehlerArt::kurve, mn->zeile,
                    "min < max im Bereich " + std::to_string(d.min) + " bis " + std::to_string(d.max) + " verlangt");
    e->kurve.min = static_cast<float>(mn->d);
    e->kurve.max = static_cast<float>(mx->d);
    e->eigene_kurve = true;
  }
  if (kill) {
    if (!ku || e->kurve.typ != stellwerk::KurvenTyp::linear)
      return p.fehl(FehlerArt::kurve, kill->zeile, "\"kill_unter_min\" nur mit kurve linear");
    if (kill->wert.art != Wert::wahr_falsch)
      return p.fehl(FehlerArt::feld_typ, kill->wert.zeile, "\"kill_unter_min\" muss true oder false sein");
    e->kurve.kill_unter_min = kill->wert.b;
  }

  // quant: nur Deck-Tasten
  e->quant = Quant::sofort;
  if (const Wert::Feld* q = v.feld("quant")) {
    if (e->ziel_art != ZielArt::deck || e->art != Art::taste)
      return p.fehl(FehlerArt::quant, q->zeile, "\"quant\" nur für Deck-Tasten");
    if (q->wert.art == Wert::text && q->wert.s == "sofort") e->quant = Quant::sofort;
    else if (q->wert.art == Wert::text && q->wert.s == "beat") e->quant = Quant::beat;
    else if (q->wert.art == Wert::text && q->wert.s == "takt") e->quant = Quant::takt;
    else return p.fehl(FehlerArt::quant, q->wert.zeile, "\"" + q->wert.s + "\" (erlaubt: sofort, beat, takt)");
  }
  return true;
}

bool led_lesen(Pruefung& p, const Wert& v, Led* l) {
  std::memset(l, 0, sizeof *l);
  l->zeile = v.zeile;
  if (v.art != Wert::objekt) return p.fehl(FehlerArt::feld_typ, v.zeile, "LED muss ein Objekt sein");
  static const char* const F[] = {"name", "nachricht", "werte"};
  if (!p.nur_felder(v, F, 3)) return false;
  const Wert* nm = p.pflicht(v, "name", Wert::text);
  if (!nm) return false;
  if (nm->s.size() >= TEXT || !led_name_gueltig(nm->s.c_str()))
    return p.fehl(FehlerArt::led_name, nm->zeile, "\"" + nm->s + "\" (§7.4)");
  std::memcpy(l->name, nm->s.c_str(), nm->s.size() + 1);
  const Wert* n = p.pflicht(v, "nachricht", Wert::objekt);
  if (!n || !p.nachricht(*n, &l->nachricht)) return false;
  const Wert* w = p.pflicht(v, "werte", Wert::objekt);
  if (!w) return false;
  static const char* const W[] = {"aus", "an", "blinkt"};
  if (!p.nur_felder(*w, W, 3)) return false;
  int zahl[3];
  for (int i = 0; i < 3; i++) {
    const Wert* x = p.pflicht(*w, W[i], Wert::zahl);
    if (!x || !p.ganzzahl(*x, W[i], 0, 127, &zahl[i], FehlerArt::feld_typ)) return false;
  }
  l->aus = static_cast<uint8_t>(zahl[0]);
  l->an = static_cast<uint8_t>(zahl[1]);
  l->blinkt = static_cast<uint8_t>(zahl[2]);
  return true;
}

}  // namespace

bool lade(const char* text, const stellwerk::ReglerTabelle& tab, Mapping* m, Fehler* fehler) {
  Pruefung p{fehler};
  std::memset(m, 0, sizeof *m);
  std::memset(m->index, 0xff, sizeof m->index);   // -1
  const std::string t(text);
  Wert w;
  std::string jf;
  int jz = 0;
  if (!json::Leser(t).lies(w, jf, jz)) return p.fehl(FehlerArt::json, jz, jf);
  if (w.art != Wert::objekt) return p.fehl(FehlerArt::feld_typ, w.zeile, "Datei muss ein Objekt sein");
  static const char* const F[] = {"version", "geraet", "quelle_port", "ziel_port", "eintraege", "leds"};
  if (!p.nur_felder(w, F, 6)) return false;
  const Wert* ver = p.pflicht(w, "version", Wert::zahl);
  if (!ver) return false;
  if (!ver->ganz || ver->d != 1) return p.fehl(FehlerArt::version, ver->zeile, "nur version 1 wird gelesen");
  m->version = 1;
  if (!p.text_feld(w, "geraet", m->geraet, sizeof m->geraet, true)) return false;
  if (!p.text_feld(w, "quelle_port", m->quelle_port, sizeof m->quelle_port, true)) return false;
  if (!p.text_feld(w, "ziel_port", m->ziel_port, sizeof m->ziel_port, false)) return false;

  const Wert* ein = p.pflicht(w, "eintraege", Wert::liste);
  if (!ein) return false;
  for (const Wert& v : ein->l) {
    if (m->n_eintraege >= MAX_EINTRAEGE)
      return p.fehl(FehlerArt::zu_viele, v.zeile, "höchstens " + std::to_string(MAX_EINTRAEGE) + " Einträge");
    if (v.art == Wert::objekt) {   // ADR 043: an alias entry is skipped (the page server resolves it), the rest of the map loads
      const Wert::Feld* z = v.feld("ziel");
      if (z && z->wert.art == Wert::text && ist_alias(z->wert.s) && tab.suche(z->wert.s.c_str()) < 0) {   // a table that still has the row (simulation) keeps it
        ++m->n_alias;
        continue;
      }
    }
    Eintrag& e = m->eintrag[m->n_eintraege];
    if (!eintrag_lesen(p, v, tab, m, &e)) return false;
    int16_t& idx = m->index[static_cast<int>(e.nachricht.typ)][kanal_slot(e.nachricht.kanal)][e.nachricht.nr];
    if (idx >= 0)
      return p.fehl(FehlerArt::doppelt, v.zeile,
                    "Nachricht schon in Zeile " + std::to_string(m->eintrag[idx].zeile) + " belegt");
    idx = static_cast<int16_t>(m->n_eintraege++);
  }

  if (const Wert::Feld* leds = w.feld("leds")) {
    if (leds->wert.art != Wert::liste) return p.fehl(FehlerArt::feld_typ, leds->wert.zeile, "\"leds\" muss eine Liste sein");
    if (!leds->wert.l.empty() && !m->ziel_port[0]) return p.fehl(FehlerArt::feld_fehlt, leds->zeile, "leds brauchen \"ziel_port\"");
    for (const Wert& v : leds->wert.l) {
      if (m->n_leds >= MAX_LEDS) return p.fehl(FehlerArt::zu_viele, v.zeile, "höchstens " + std::to_string(MAX_LEDS) + " LEDs");
      Led& l = m->led[m->n_leds];
      if (!led_lesen(p, v, &l)) return false;
      for (int i = 0; i < m->n_leds; i++)
        if (std::strcmp(m->led[i].name, l.name) == 0)
          return p.fehl(FehlerArt::doppelt, v.zeile, std::string("LED ") + l.name + " schon in Zeile " + std::to_string(m->led[i].zeile));
      m->n_leds++;
    }
  }
  fehler->art = FehlerArt::datei;
  fehler->zeile = 0;
  fehler->text[0] = 0;
  return true;
}

bool lade_datei(const char* pfad, const stellwerk::ReglerTabelle& tab, Mapping* m, Fehler* fehler) {
  std::ifstream f(pfad);
  if (!f) {
    fehler->art = FehlerArt::datei;
    fehler->zeile = 0;
    std::snprintf(fehler->text, sizeof fehler->text, "Zeile 0: datei: %s nicht lesbar", pfad);
    return false;
  }
  std::stringstream s;
  s << f.rdbuf();
  return lade(s.str().c_str(), tab, m, fehler);
}

}  // namespace hand
