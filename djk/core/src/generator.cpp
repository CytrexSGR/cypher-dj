#include "cypherdj/generator.h"

#include <algorithm>
#include <climits>
#include <cmath>
#include <cstring>

#include <cypherdj/dsp/denormal.h>
#include "cypherdj/spielhilfe.h"

namespace cdj {

const Kit* Erzeuger::setze_strom(int strom, const Kit* kit) {
  if (strom < 1 || strom > ERZ_STROEME) return kit;
  Strom& s = st_[strom - 1];
  const Kit* alt = s.kit;
  if (alt && alt != kit)
    for (Stimme& v : sti_)
      if (v.klang >= &alt->klang[0] && v.klang < &alt->klang[0] + KIT_KLAENGE) {
#ifdef CYPHERDJ_MUTATION_KIT_TAUSCH_HART
        v.klang = nullptr;  // Fehlerfall der Abnahme: Stimmen des alten Kits enden hart
#else
        ausklingen(v);  // F11 (Glanz 2.4.1): Kopie, das alte Kit darf sofort zur Freigabe
#endif
      }
  s.kit = kit;
  s.gesetzt = true;
  return alt == kit ? nullptr : alt;
}

void Erzeuger::setze_midi(int strom, int port, int midi_kanal) {
  if (strom < 1 || strom > ERZ_STROEME) return;
  Strom& s = st_[strom - 1];
  for (int i = 0; i < s.n_offen; ++i) s.offen[i].aus = INT64_MIN;  // sofort aus, auf ihrem alten Port/Kanal
  const int neu_port = (port >= 1 && port <= ERZ_MIDI_PORTS) ? port : 0;
  const int neu_kanal = std::clamp(midi_kanal, 1, 16);
  // Task N2: keys held on the old port/channel are closed there (taste_port/taste_kanal keep the old place until tasten_midi_zu sent the offs)
  if (s.taste_port > 0 && (s.taste[0] | s.taste[1]) && (neu_port != s.midi_port || neu_kanal != s.midi_kanal)) s.taste_zu = true;
  s.midi_port = neu_port;
  s.midi_kanal = neu_kanal;
}

void Erzeuger::bk_takt(CypherBk* bk, const Karte& k, int64_t s) noexcept {
  cypher_bk_takt(bk, k.beat_at(static_cast<double>(s)), k.bpm_at(static_cast<double>(s)) / 60.0 / RATE);
}

void Erzeuger::bk_zur_freigabe(CypherBk* bk) {
  if (!bk) return;
  if (n_bk_frei_ < ERZ_BK_FREI) bk_frei_[n_bk_frei_++] = bk;
  else ++bk_stand_.voll;  // darf nicht vorkommen (je Block geleert); lieber verlieren als im Callback freigeben
}

// S5r: die Regler <kanal>/bk/1..32 an den Graphen melden (die FFI glättet über 20 ms). Nur aufrufen, wo der Platz des Handles
// nachweislich FREI ist (bk_vorlauf: nach dem Abholen, nicht bei VERSPAETET), oder ohne Werk im Callback. Ohne Werte-Zeiger
// (Tests ohne Kern) keine Meldung: der Graph bleibt auf seinen Werten (K10).
void Erzeuger::bk_regler_melden(CypherBk* bk, int strom) {
#ifdef CYPHERDJ_MUTATION_BK_REGLER_NICHT_GEMELDET  // Fehlerfall S5r: der Kern meldet die Regler nie an den Graphen
  (void)bk; (void)strom;
  return;
#endif
  if (!bk_wert_ || !bk || strom < 0 || strom >= ERZ_STROEME) return;
  int zeile = strom;   // container core K2: the row of a stream is its own index (strom/<n>/bk/<k> -> row n - 1)
#ifdef CYPHERDJ_MUTATION_BK_REGLER_FALSCHER_STROM  // failure case S5r: the row of the neighbouring stream
  zeile = (zeile + 1) % ERZ_STROEME;
#endif
  for (int nr = 1; nr <= cypherdj::stellwerk::BK_REGLER_N; ++nr) {
#ifdef CYPHERDJ_MUTATION_BK_REGLER_TAUSCH_05  // Fehlerfall S5r (D5): nur gemeldet, wenn sich der Wert ändert; ein getauschter Graph bleibt auf 0,5
    static float zuletzt[ERZ_STROEME][cypherdj::stellwerk::BK_REGLER_N];
    if (bk_wert_[zeile][nr - 1] == zuletzt[zeile][nr - 1]) continue;
    zuletzt[zeile][nr - 1] = bk_wert_[zeile][nr - 1];
#endif
    cypher_bk_regler(bk, static_cast<uint32_t>(nr), bk_wert_[zeile][nr - 1]);
  }
}

void Erzeuger::setze_bk(int strom, CypherBk* bk) {
  if (strom < 1 || strom > ERZ_STROEME) { bk_zur_freigabe(bk); return; }
  Strom& s = st_[strom - 1];
  if (bk) s.gesetzt = true;
  if (werk_) {  // Baukasten S3b (D6): nur vormerken; der Wechsel geschieht in block(), wenn die Plätze frei sind
    if (s.bk_neu_gesetzt && s.bk_neu != bk && s.bk_neu != s.bk) bk_zur_freigabe(s.bk_neu);  // gehörte nie einem Platz (m5)
    if (bk == s.bk) { s.bk_neu = nullptr; s.bk_neu_gesetzt = false; return; }  // derselbe Graph: nichts wartet mehr
    s.bk_neu = bk;
    s.bk_neu_gesetzt = true;
    return;
  }
  if (s.bk && s.bk != bk) {
    BkAus& a = bk_aus_[strom - 1];
#ifndef CYPHERDJ_MUTATION_BK_ZWEITER_WECHSEL_LECK
    bk_zur_freigabe(a.bk);  // ein noch ausklingender geht sofort
#endif
#ifdef CYPHERDJ_MUTATION_BK_HART
    bk_zur_freigabe(s.bk);  // Fehlerfall Baukasten S3a: der alte Graph endet hart statt auszuklingen
#elif defined(CYPHERDJ_MUTATION_BK_ALLE_AUS)
    cypher_bk_alle_aus(s.bk, 0);  // Fehlerfall Baukasten S3a: alle_aus setzt gate 0 am Sample 0 (Abbruch in einem Sample)
    a = BkAus{s.bk, strom - 1, 0};
#else
    a = BkAus{s.bk, strom - 1, 0};
#endif
    int w = 0;  // offene Noten des alten Graphen verfallen (port 0 = Graph)
    for (int i = 0; i < s.n_offen; ++i) if (s.offen[i].port != 0) s.offen[w++] = s.offen[i];
    s.n_offen = w;
    tasten_graph_weg(s);   // Task N2: the keys held on the old instance go with it (it rings out and is released)
  }
  s.bk = bk;
}

// Baukasten S3b: der neue Graph übernimmt den Strom; der alte ist schon im Ausklang-Platz oder war keiner.
void Erzeuger::bk_wechsel(Strom& s, CypherBk* bk) {
  if (s.bk != bk) tasten_graph_weg(s);   // Task N2: the keys held on the old instance go with it
  s.bk = bk;
  if (bk) s.gesetzt = true;  // as S3a setze_bk
  s.bk_neu = nullptr;
  s.bk_neu_gesetzt = false;
}

int Erzeuger::bk_frei(CypherBk** aus, int max) {
  const int n = std::min(n_bk_frei_, max);
  for (int i = 0; i < n; ++i) aus[i] = bk_frei_[i];
  for (int i = n; i < n_bk_frei_; ++i) bk_frei_[i - n] = bk_frei_[i];
  n_bk_frei_ -= n;
  return n;
}

// Addiert q_l/q_r (bk_l_/bk_r_ oder ein Platz des Graph-Werks) in den Eingang von kanal: NaN/Inf als 0, Klemme ±8 (wie die Rückwege). Ab Sample ausblende_ab
// linear über ausblende_n Samples (Ausklang) und danach nichts; ausblende_n 0 = ohne Ausblende.
void Erzeuger::bk_addiere(const float* q_l, const float* q_r, int strom, int n, float* const* ein_l, float* const* ein_r,
                          int ausblende_ab, int ausblende_n) {
  float* l = ein_l[strom];
  float* r = ein_r[strom];
  if (!l || !r) return;   // a stream without an output buffer (interim: streams 11..16) is computed but not mixed
  for (int i = 0; i < n; ++i) {
    float g = 1.0f;
    if (ausblende_n > 0) {
      const int p = ausblende_ab + i;
      if (p >= ausblende_n) break;
#ifdef CYPHERDJ_MUTATION_BK_FADE_KONSTANT
      g = 1.0f;  // Fehlerfall Baukasten S3a: der Ausklang bricht am Ende ab statt linear zu fallen
#else
      g = 1.0f - (float)(p + 1) / (float)ausblende_n;
#endif
    }
    const float a = q_l[i], c = q_r[i];
#ifdef CYPHERDJ_MUTATION_BK_OHNE_KLEMME
    l[i] += g * a;  // Fehlerfall Baukasten S3a: Zahlenvergiftung und Überpegel erreichen den Mixer
    r[i] += g * c;
#else
    const bool ok = std::isfinite(a) && std::isfinite(c);
    l[i] += ok ? g * std::clamp(a, -8.0f, 8.0f) : 0.0f;
    r[i] += ok ? g * std::clamp(c, -8.0f, 8.0f) : 0.0f;
#endif
  }
}

void Erzeuger::noten_aus(Strom& s, int64_t bis, MidiAus* midi, int64_t n0, int64_t zyklus_n0, OffsWahl wahl) {
  int w = 0;
  for (int i = 0; i < s.n_offen; ++i) {
    const Strom::Offen& o = s.offen[i];
    // D8: nur die gewählte Art; MIDI-Offs gehen nur mit Puffer hinaus und bleiben sonst stehen (B1)
    const bool faellig = o.aus < bis && (o.port == 0 ? wahl != OffsWahl::OHNE_GRAPH : (wahl != OffsWahl::NUR_GRAPH && midi));
    if (faellig) {
      if (taste_haelt(s, o)) continue;   // Task N2: a key holds this pitch on this sink: its release sends the off, this one is dropped
      if (o.port == 0) {
#ifdef CYPHERDJ_MUTATION_BK_OFF_BLOCKANFANG
        if (cypher_bk_note_aus(s.bk, 0, o.note) != 0) ++bk_stand_.verloren;  // Fehlerfall Baukasten S3a: Off am Blockanfang
#else
        if (cypher_bk_note_aus(s.bk, (uint32_t)(std::max(o.aus, n0) - n0), o.note) != 0) ++bk_stand_.verloren;
#endif
      }
      else midi[o.port - 1].schreibe(std::max(o.aus, n0) - zyklus_n0, (uint8_t)(0x80 | o.kanal), o.note, 0);
    } else {
      s.offen[w++] = o;
    }
  }
  s.n_offen = w;
}

void Erzeuger::kappe_anwenden(Strom& s, const Karte& k, int64_t vor) {
  const int64_t ks = std::llround(k.sample_at(s.kappe_beat));
  for (int i = 0; i < s.n_offen; ++i) {
    Strom::Offen& o = s.offen[i];
    const int64_t t = std::max(o.port == 0 ? ks : ks - vor, o.an + 1);  // nie vor dem eigenen On (gleiche Regel wie aus >= on + 1)
    if (o.aus > t) o.aus = t;
  }
  s.kappe = false;
}

ErzZaehler Erzeuger::fenster(const ErzFenster& f, double jetzt_beat) {
  ErzZaehler z;
  if (f.strom < 1 || f.strom > ERZ_STROEME) return z;
  Strom& s = st_[f.strom - 1];
  // Glanz 2.7: für MIDI-Ströme ist bis gesendet_bis schon hinaus (Sample + Vorhalt des letzten block(), auch nach einem
  // Quantum-Wechsel exakt); dort darf ein Fenster nichts mehr ersetzen oder einfügen (Doppelnote, Prüfung R2/R3).
#ifdef CYPHERDJ_MUTATION_MIDI_FENSTER_OHNE_SCHUTZ
  const double jetzt_s = jetzt_beat;  // Fehlerfall Prüfung R2/R3: schon gesendete MIDI-Noten kommen doppelt
#else
  // Baukasten S3b (D8b): ein Graph-Strom mit Werk hat das Fenster des nächsten Blocks schon vergeben
  const double jetzt_s = (s.midi_port > 0 || (s.bk && werk_)) ? std::max(jetzt_beat, s.gesendet_bis) : jetzt_beat;
#endif
  const double lo = std::max(f.ab_beat, jetzt_s);
#ifndef CYPHERDJ_MUTATION_ERZ_KAPPE_IGNORIERT  // Fehlerfall Bug t_bffc3708: die Kappe wird nie vorgemerkt, stille lässt gehaltene Noten klingen
  if (f.kappe != 0) { s.kappe = true; s.kappe_beat = lo; }
#ifndef CYPHERDJ_MUTATION_ERZ_KAPPE_NICHT_AUFGEHOBEN  // Fehlerfall Review Minor 1: stille, dann ein Muster mit Noten im selben Takt schneidet trotzdem
  // Ein späteres Fenster ohne kappe, das an oder vor dem vorgemerkten Schnitt beginnt, ist das neue Muster desselben Takts (stille, dann Noten):
  // der Schnitt gilt nicht mehr, die gehaltene Note klingt bis zu ihrem Ende. Die regulären Taktfenster beginnen hinter dem Schnitt.
  else if (s.kappe && f.ab_beat <= s.kappe_beat) s.kappe = false;
#endif
#endif
  int w = 0;  // 1. noch nicht gespielte Ereignisse in [lo, bis) fallen weg
  for (int i = 0; i < s.n; ++i) {
    const ErzEv& e = s.ev[i];
    if (e.beat >= lo && e.beat < f.bis_beat) {
      ++z.verworfen;
      bool gleiches = false;
      for (int j = 0; j < f.n && !gleiches; ++j) gleiches = f.ev[j].muster == e.muster;
      if (!gleiches) ++z.verworfen_anderes_muster;
    } else {
      s.ev[w++] = e;
    }
  }
  s.n = w;
  for (int j = 0; j < f.n; ++j) {  // 2. einsetzen, sortiert; Vergangenes und Überlauf werden nicht gespielt
    const ErzEv& e = f.ev[j];
    if (e.beat < lo || s.n >= ERZ_SCHLANGE) {
      ++z.zu_spaet;
      continue;
    }
    int p = s.n;
    while (p > 0 && s.ev[p - 1].beat > e.beat) {
      s.ev[p] = s.ev[p - 1];
      --p;
    }
    s.ev[p] = e;
    ++s.n;
    ++z.eingefuegt;
  }
  return z;
}

// Glanz 2.5.1 (F46, F50): Gain am Frame p. Ohne Rampe genau v.g, damit bleibt d · g bitgleich zu früher.
float Erzeuger::huelle(const Stimme& v, int64_t p) {
#ifdef CYPHERDJ_MUTATION_ERZ_OHNE_RAMPE
  (void)p;
  return v.g;  // Fehlerfall der Abnahme: keine Rampe an begin/end
#else
  float g = v.g;
  const int64_t k = p - v.start, j = v.ende - 1 - p;
  if (k < v.ein) g *= (float)(k + 1) / (float)(v.ein + 1);
  if (j < v.aus) g *= (float)(j + 1) / (float)(v.aus + 1);
  return g;
#endif
}

// 8E-4d: the F46/F50 ramps on the general path, by output sample t since the onset (the fast path keeps huelle by frame)
float Erzeuger::klick(const Stimme& v, int64_t t) {
#ifdef CYPHERDJ_MUTATION_ERZ_OHNE_RAMPE
  (void)t;
  return v.g;
#else
  float g = v.g;
  const int64_t j = v.les.laenge - 1 - t;
  if (t < v.ein) g *= (float)(t + 1) / (float)(v.ein + 1);
  if (j < v.aus) g *= (float)(j + 1) / (float)(v.aus + 1);
  return g;
#endif
}

// 8E-4d: one output sample of the general path: KitLeser (rate, window, envelope, hold) times velocity and the click ramps
bool Erzeuger::schritt(Stimme& v, float& l, float& r) {
  const int64_t t = v.les.t;
  float sl, sr;
  if (!v.les.schritt(sl, sr)) return false;
  const float g = klick(v, t);
  l = sl * g;
  r = sr * g;
  return true;
}

void Erzeuger::spiele(Stimme& v, int von, int bis, float* const* ein_l, float* const* ein_r) {
  if (!v.klang) return;
  float* l = ein_l[v.strom];
  float* r = ein_r[v.strom];
  if (!l || !r) { v.pos = v.ende; v.klang = nullptr; return; }   // no output buffer: the voice ends silently
  if (!v.les.schnell) {   // 8E-4d: pitch, envelope or hold
    for (int t = von; t < bis; ++t) {
      float sl, sr;
      if (!schritt(v, sl, sr)) { v.klang = nullptr; return; }
      l[t] += sl;
      r[t] += sr;
    }
    return;
  }
  const float* d = v.klang->daten.data();
  const int64_t ende = v.ende;
  for (int t = von; t < bis && v.pos < ende; ++t, ++v.pos) {
    const float g = huelle(v, v.pos);
    l[t] += d[2 * v.pos] * g;
    r[t] += d[2 * v.pos + 1] * g;
  }
  if (v.pos >= ende) v.klang = nullptr;
}

// F16/F11: Stimme endet jetzt, ihr Rest klingt aus einer Kopie über ERZ_AUSKLANG Frames aus (linear, erstes Sample
// ERZ_AUSKLANG/(ERZ_AUSKLANG+1)). Platz: ein freier (es gibt ERZ_AUSKLAENGE = 2 · ERZ_STIMMEN), als letzter Riegel bei Überlauf der mit dem kürzesten Rest. Läuft im Callback: nur feste
// Felder, keine Allokation (Erhebung-Prototyp: Schwanz-Kopie 5 us beim Kit-Tausch).
void Erzeuger::ausklingen(Stimme& v) {
  if (v.klang && !v.les.schnell) {   // 8E-4d: 240 OUTPUT samples, stepped on a copy of the voice (the old Kit is not read afterwards)
    Ausklang* a = &ak_[0];
    for (Ausklang& x : ak_) {
      if (x.pos >= x.n) { a = &x; break; }
      if (x.n - x.pos < a->n - a->pos) a = &x;
    }
    Stimme c = v;
    int i = 0;
    for (float sl, sr; i < ERZ_AUSKLANG && schritt(c, sl, sr); ++i) {
      const float g = (float)(ERZ_AUSKLANG - i) / (float)(ERZ_AUSKLANG + 1);
      a->d[2 * i] = sl * g;
      a->d[2 * i + 1] = sr * g;
    }
    a->strom = v.strom;
    a->n = i;
    a->pos = 0;
  } else if (v.klang && v.pos < v.ende) {
    Ausklang* a = &ak_[0];
#ifndef CYPHERDJ_MUTATION_ERZ_AUSKLANG_PLATZ0  // Fehlerfall der Abnahme: jeder Ausklang auf Platz 0 überschreibt den vorigen
    for (Ausklang& x : ak_) {
      if (x.pos >= x.n) { a = &x; break; }
      if (x.n - x.pos < a->n - a->pos) a = &x;
    }
#endif
    const float* d = v.klang->daten.data();
    const int n = (int)std::min<int64_t>(ERZ_AUSKLANG, v.ende - v.pos);
    for (int i = 0; i < n; ++i) {
      const float g = huelle(v, v.pos + i) * (float)(ERZ_AUSKLANG - i) / (float)(ERZ_AUSKLANG + 1);
      a->d[2 * i] = d[2 * (v.pos + i)] * g;
      a->d[2 * i + 1] = d[2 * (v.pos + i) + 1] * g;
    }
    a->strom = v.strom;
    a->n = n;
    a->pos = 0;
  }
  v.klang = nullptr;
}

void Erzeuger::block(const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r, MidiAus* midi,
                     int64_t zyklus_n0, ErzAusloeser* ausl) {
  if (ausl) ausl->n = 0;
  for (Ausklang& a : ak_) {  // F16/F11: zuerst die Ausklänge; ein in diesem Block belegter beginnt im nächsten
    if (a.pos >= a.n) continue;
    float* l = ein_l[a.strom];
    float* r = ein_r[a.strom];
    if (!l || !r) { a.pos = a.n; continue; }
    for (int t = 0; t < n && a.pos < a.n; ++t, ++a.pos) {
      l[t] += a.d[2 * a.pos];
      r[t] += a.d[2 * a.pos + 1];
    }
  }
  for (int i = 0; i < ERZ_STROEME; ++i) {  // Baukasten S3a: abgelöste Graphen klingen ERZ_AUSKLANG Frames linear aus
    BkAus& a = bk_aus_[i];
    if (!a.bk) continue;
    if (werk_) { bk_ausklang_werk(i, k, n0, n, ein_l, ein_r); continue; }  // S3b: aus dem Ausklang-Platz
    {
      cypherdj::dsp::DenormalSchutz schutz;
      bk_takt(a.bk, k, n0);   // wave 26 C1
      if (cypher_bk_block(a.bk, bk_l_, bk_r_, (size_t)n) != 0) ++bk_stand_.panik;
      bk_addiere(bk_l_, bk_r_, a.strom, n, ein_l, ein_r, a.pos, ERZ_AUSKLANG);
    }
    a.pos += n;
    if (a.pos >= ERZ_AUSKLANG) { bk_zur_freigabe(a.bk); a = BkAus{}; }
  }
  for (Stimme& v : sti_) spiele(v, 0, n, ein_l, ein_r);  // was schon klingt: der ganze Block
  for (int si = 0; si < ERZ_STROEME; ++si) {
    Strom& s = st_[si];
    if (s.taste_zu) tasten_midi_zu(s, midi, n0, zyklus_n0);   // Task N2: keys held on a MIDI place the stream has left (also while it is a graph stream now)
    // Baukasten S3b: ein Strom ohne Graph übernimmt einen wartenden sofort, wenn seine Plätze frei sind (sonst nach dem Ausklang)
    if (werk_ && s.bk_neu_gesetzt && !s.bk && !bk_aus_[si].bk && werk_->frei(si) && werk_->frei(ERZ_STROEME + si))
      bk_wechsel(s, s.bk_neu);
    if (werk_ && s.bk) {  // Baukasten S3b: Graph-Strom mit Werk, die Ereignisse entnimmt bk_noten fensterweise (Review F2 N6)
      if (midi) noten_aus(s, n0 + n, midi, n0, zyklus_n0, OffsWahl::OHNE_GRAPH);  // offene MIDI-Noten eines früheren MIDI-Stroms
      bk_vorlauf(s, si, k, n0, n, ein_l, ein_r);
      continue;
    }
#ifdef CYPHERDJ_MUTATION_MIDI_OHNE_VORHALT
    const int64_t vor = 0;  // Fehlerfall F19: MIDI am Sample des Beats, kommt 545 Samples hinter dem Kit an
#else
    const int64_t vor = s.midi_port > 0 ? midi_vorhalt_ : 0;  // Glanz 2.7 (F19): Wirt-Rundweg vorhalten
#endif
    tasten_spielen(s, n0, n0 + n, midi, zyklus_n0);   // Task N2: live keys of this block (graph without Werk and MIDI; with Werk bk_noten does it)
    int gespielt = 0;
    while (gespielt < s.n) {
      const ErzEv& e = s.ev[gespielt];
      const int64_t smp = std::llround(k.sample_at(e.beat)) - vor;  // Kit-Ströme: vor = 0, Einsatz, von und Duck unverändert
      if (smp >= n0 + n) break;
      ++gespielt;
      if (s.kappe && e.beat >= s.kappe_beat) kappe_anwenden(s, k, vor);   // Bug t_bffc3708: ab hier beginnt, was nach der Kappe neu gesetzt wurde
#ifdef CYPHERDJ_MUTATION_BK_KIT_SPIELT
      if (s.bk && false) {  // Fehlerfall Baukasten S3a: der Graph-Zweig greift nicht, das Kit spielt
#else
      if (s.bk) {  // Baukasten S3a: Note an den Graphen am Sample des Beats, ohne Vorhalt; Off nach dauer
#endif
        if (!s.gesetzt || e.note < 0 || e.note > 127) continue;
#ifdef CYPHERDJ_MUTATION_BK_VORHALT
        const int64_t on = std::max(smp - 545, n0);  // Fehlerfall Baukasten S3a: Vorhalt wie beim MIDI-Strom
#else
        const int64_t on = std::max(smp, n0);
#endif
        const uint8_t note = (uint8_t)e.note;
        bool abgeloest = false;
        for (int i = 0; i < s.n_offen; ++i)  // dieselbe Note klingt noch: erst aus (am selben Sample vor dem An)
          if (s.offen[i].port == 0 && s.offen[i].note == note) {
            if (cypher_bk_note_aus(s.bk, (uint32_t)(on - n0), note) != 0) ++bk_stand_.verloren;
            s.offen[i] = s.offen[--s.n_offen];
            abgeloest = true;
            break;
          }
        if (!abgeloest && s.taste_port == 0 && taste_gehalten(s, note))   // Task N2: a key holds the pitch: end it first, as above
          if (cypher_bk_note_aus(s.bk, (uint32_t)(on - n0), note) != 0) ++bk_stand_.verloren;
        if (cypher_bk_note_an(s.bk, (uint32_t)(on - n0), note, e.velocity) != 0) ++bk_stand_.verloren;
        const int64_t aus = std::max<int64_t>(std::llround(k.sample_at(e.beat + (e.dauer > 0.0 ? e.dauer : 0.25))), on + 1);
        if (s.n_offen < ERZ_OFFEN) s.offen[s.n_offen++] = Strom::Offen{aus, note, 0, 0, on};
        else if (cypher_bk_note_aus(s.bk, (uint32_t)(on - n0 + 1), note) != 0) ++bk_stand_.verloren;  // kein Platz: gleich wieder aus statt hängen
        continue;
      }
      if (s.midi_port > 0) {  // Studio S5: MIDI-Strom — Note-On am Sample (Glanz 2.7: minus Vorhalt), Off nach dauer
        if (!midi || !s.gesetzt || e.note > 127) continue;  // F08: Noten ab 128 gibt es nur im Kit
        MidiAus& m = midi[s.midi_port - 1];
        const int64_t t = std::max(smp, n0) - zyklus_n0;
        const uint8_t note = (uint8_t)(e.note & 0x7f), ch = (uint8_t)(s.midi_kanal - 1);
        const uint8_t vel = (uint8_t)std::clamp((int)std::lround(e.velocity * 127.0f), 1, 127);
        bool abgeloest = false;
        for (int i = 0; i < s.n_offen; ++i)  // dieselbe Note klingt noch: erst aus, sonst beendet ihr Off die neue
          if (s.offen[i].note == note && s.offen[i].port == s.midi_port && s.offen[i].kanal == ch) {
            m.schreibe(t, (uint8_t)(0x80 | ch), note, 0);
            s.offen[i] = s.offen[--s.n_offen];
            abgeloest = true;
            break;
          }
        if (!abgeloest && s.taste_port == s.midi_port && s.taste_kanal == ch && taste_gehalten(s, note))   // Task N2: a key holds the pitch: end it first
          m.schreibe(t, (uint8_t)(0x80 | ch), note, 0);
        m.schreibe(t, (uint8_t)(0x90 | ch), note, vel);
        // Prüfung R3: Off mindestens ein Sample nach dem tatsächlichen On (max(smp, n0)). Wächst das Quantum, gehen Noten
        // zwischen alter und neuer Grenze am Blockanfang hinaus; ihr Off läge sonst auf demselben Sample (Länge 0 am Wirt).
#ifdef CYPHERDJ_MUTATION_MIDI_OFF_AM_ON
        const int64_t on_smp = smp;  // Fehlerfall R3: On und Off am selben Sample
#else
        const int64_t on_smp = std::max(smp, n0);
#endif
        const int64_t aus = std::max<int64_t>(std::llround(k.sample_at(e.beat + (e.dauer > 0.0 ? e.dauer : 0.25))) - vor, on_smp + 1);
        if (s.n_offen < ERZ_OFFEN) s.offen[s.n_offen++] = Strom::Offen{aus, note, (uint8_t)s.midi_port, ch, on_smp};
        else m.schreibe(t, (uint8_t)(0x80 | ch), note, 0);  // kein Platz: sofort aus statt hängen
        continue;
      }
      if (!s.kit || !s.gesetzt) continue;  // Strom ohne Kit: das Ereignis verfällt still
      // 8E-4d: the note resolves through kit_einsatz (key-follow alias, static window and parameters, the tail of this event)
      KitEvParam ep;
      ep.begin = e.begin;
      ep.end = e.end;
#ifdef CYPHERDJ_MUTATION_ERZ_BEGIN_IGNORIERT
      ep.begin = 0.0;  // Fehlerfall am Ziel: Ausschnitt ignoriert
      ep.end = 1.0;
#endif
#ifndef CYPHERDJ_MUTATION_ERZ_SPEED_IGNORIERT
      ep.speed = e.speed;
#endif
      ep.halbton = e.halbton;
      ep.cut = e.cut;
      ep.halten = e.halten;
      ep.attack_ms = e.attack >= 0.0f ? e.attack * 1000.0f : -1.0f;
      ep.release_ms = e.release >= 0.0f ? e.release * 1000.0f : -1.0f;
      KitEinsatz ez;
      if (!kit_einsatz(*s.kit, e.note & (KIT_KLAENGE - 1), ep, &ez)) continue;   // Note ohne Klang, leerer Ausschnitt oder speed 0
      if (e.laenge_beats > 0.0f) {   // D5/D9: the window plays in laenge_beats beats of the tempo map at the onset (sign and semitones stay)
        const double dauer_s = k.sample_at(e.beat + (double)e.laenge_beats) - k.sample_at(e.beat);
        if (dauer_s > 0.0) {
          const double r = ez.rate * (double)(ez.b - ez.a) / dauer_s;
          const double m = std::clamp(std::fabs(r), KIT_RATE_MIN, KIT_RATE_MAX);
          ez.rate = r < 0.0 ? -m : m;
        }
      }
      const KitKlang& kl = *ez.klang;
#ifdef CYPHERDJ_MUTATION_ERZ_BLOCKANFANG
      const int von = 0;  // Fehlerfall der Abnahme: Einsatz am Blockanfang statt am Sample
#else
      const int von = smp < n0 ? 0 : static_cast<int>(smp - n0);
#endif
      // Scheibe 3 (§4.8 begin/end): Ausschnitt [floor(begin · frames), floor(end · frames)) (kit_einsatz: of the static window)
      const int64_t start = ez.a, ende = ez.b;
      KitLeser les;
      if (!les.starte(ez)) continue;
      if (ausl && kl.duck && ausl->n < ErzAusloeser::MAX) {  // K2 Task 1.2: der Klang steht fest und wird gespielt
#ifdef CYPHERDJ_MUTATION_DUCK_BLOCKANFANG
        ausl->sample[ausl->n++] = n0;  // Fehlerfall der Abnahme: Auslöser am Blockanfang statt am Sample
#else
        ausl->sample[ausl->n++] = smp < n0 ? n0 : smp;
#endif
      }
      if (ez.gruppe > 0)   // D7 choke (Strudel cut): every voice of THIS stream in the same group fades out (5 ms, ausklingen)
        for (Stimme& x : sti_)
#ifdef CYPHERDJ_MUTATION_ERZ_CHOKE_FREMDER_STROM
          if (x.klang && x.gruppe == ez.gruppe) ausklingen(x);   // error case: the choke reaches other streams
#else
          if (x.klang && x.strom == si && x.gruppe == ez.gruppe) ausklingen(x);
#endif
      Stimme* vp = nullptr;
#ifndef CYPHERDJ_MUTATION_ERZ_OHNE_FREIE  // Fehlerfall der Abnahme: die älteste wird geraubt, auch wenn Stimmen frei sind
      for (Stimme& x : sti_)  // F16 (Glanz 2.5.2): zuerst eine freie Stimme
        if (!x.klang) { vp = &x; break; }
#endif
      if (!vp) {  // alle belegt: die älteste klingt aus, statt hart zu enden
        vp = &sti_[0];
        for (Stimme& x : sti_)
#ifdef CYPHERDJ_MUTATION_ERZ_RAUB_JUENGSTE  // Fehlerfall der Abnahme: die jüngste Stimme wird geraubt
          if (x.nr > vp->nr) vp = &x;
#else
          if (x.nr < vp->nr) vp = &x;
#endif
        ausklingen(*vp);
      }
      Stimme& v = *vp;
      const float* kd = kl.daten.data();
      const auto laut = [kd](int64_t f) { return std::max(std::fabs(kd[2 * f]), std::fabs(kd[2 * f + 1])) > ERZ_KANTE; };
      const int64_t len = ende - start;
      v = Stimme{};
      v.klang = &kl; v.strom = si; v.pos = start; v.start = start; v.ende = ende; v.g = e.velocity; v.nr = ++gezaehlt_;
      v.les = les;
      v.gruppe = ez.gruppe;
      if (v.les.schnell) {
        // F46: Einblende nur bei begin > 0 und lauter Kante (Anschläge am Klanganfang bleiben hart)
        v.ein = (start > 0 && laut(start)) ? (int)std::min<int64_t>(ERZ_EIN, len / 4) : 0;
        // F46 + F50 Kernseite: Ende des gespielten Bereichs, auch das Dateiende eines Mitschnitts
        v.aus = laut(ende - 1) ? (int)std::min<int64_t>(ERZ_AUS, len / 4) : 0;
      } else {   // 8E-4d: the same rule by output sample: the first and the last frame the voice plays
        const int64_t erst = les.rate > 0.0 ? start : ende - 1, letzt = les.rate > 0.0 ? ende - 1 : start;
        v.ein = ((les.rate < 0.0 || start > 0) && laut(erst)) ? (int)std::min<int64_t>(ERZ_EIN, les.laenge / 4) : 0;
        v.aus = laut(letzt) ? (int)std::min<int64_t>(ERZ_AUS, les.laenge / 4) : 0;
        if (les.halten) {   // the hold ends at dauer (D6): release from that output sample on
          const int64_t los = std::llround(k.sample_at(e.beat + (e.dauer > 0.0 ? e.dauer : 0.25))) - (smp < n0 ? n0 : smp);
          v.les.loslassen_bei(los);
        }
      }
      spiele(v, von, n, ein_l, ein_r);
    }
    if (s.kappe && std::llround(k.sample_at(s.kappe_beat)) - vor < n0 + n) kappe_anwenden(s, k, vor);   // die Kappe liegt in diesem Block, kein späteres Ereignis folgt
    // Prüfung R3: MIDI ist jetzt hinaus für alle Beats mit llround(sample_at(beat)) − vor < n0 + n, also
    // sample_at(beat) < n0 + n + vor − 0,5 (llround rundet die Hälfte nach oben)
    if (s.midi_port > 0) s.gesendet_bis = std::max(s.gesendet_bis, k.beat_at((double)(n0 + n + vor) - 0.5));
    if (gespielt > 0) {
      std::memmove(s.ev, s.ev + gespielt, sizeof(ErzEv) * (size_t)(s.n - gespielt));
      s.n -= gespielt;
    }
    if (werk_) {  // Baukasten S3b: Kit/MIDI-Strom (ein Graph-Strom kam oben nicht hierher)
      if (midi) noten_aus(s, n0 + n, midi, n0, zyklus_n0, OffsWahl::OHNE_GRAPH);
      continue;
    }
    if (midi || s.bk) noten_aus(s, n0 + n, midi, n0, zyklus_n0, OffsWahl::ALLE);  // Studio S5: Offs, die in diesem Block fällig sind
    if (s.bk) {  // Baukasten S3a: Graph rechnen, Noten dieses Blocks sind gemeldet
      cypherdj::dsp::DenormalSchutz schutz;
      bk_regler_melden(s.bk, si);  // S5r K5
      bk_takt(s.bk, k, n0);        // wave 26 C1: beat and tempo of this block
      if (cypher_bk_block(s.bk, bk_l_, bk_r_, (size_t)n) != 0) ++bk_stand_.panik;
      bk_addiere(bk_l_, bk_r_, si, n, ein_l, ein_r, 0, 0);
    }
  }
}

// Baukasten S3b: Graph-Ereignisse mit Sample < bis an den Graphen, am Sample des Beats ohne Vorhalt (wie S3a), Versatz relativ
// zu von; was vor von liegt (verspätet eingetroffen oder nach einem verspäteten Block liegen geblieben), am Fensteranfang.
// Nur auf freiem Platz: der Callback ist dann der einzige, der das Handle anfasst.
void Erzeuger::bk_noten(Strom& s, const Karte& k, int64_t von, int64_t bis) {
  tasten_spielen(s, von, bis, nullptr, 0);   // Task N2: live keys, in the same window and with the same on = max(sample, von) as the events below
  int gespielt = 0;
  while (gespielt < s.n) {
    const ErzEv& e = s.ev[gespielt];
    const int64_t smp = std::llround(k.sample_at(e.beat));
    if (smp >= bis) break;
    ++gespielt;
    if (s.kappe && e.beat >= s.kappe_beat) kappe_anwenden(s, k, 0);   // Bug t_bffc3708
    if (!s.bk || e.note < 0 || e.note > 127) continue;
    const int64_t on = std::max(smp, von);
    const uint8_t note = (uint8_t)e.note;
    bool abgeloest = false;
    for (int i = 0; i < s.n_offen; ++i)  // dieselbe Note klingt noch: erst aus (am selben Sample vor dem An)
      if (s.offen[i].port == 0 && s.offen[i].note == note) {
        if (cypher_bk_note_aus(s.bk, (uint32_t)(on - von), note) != 0) ++bk_stand_.verloren;
        s.offen[i] = s.offen[--s.n_offen];
        abgeloest = true;
        break;
      }
    if (!abgeloest && s.taste_port == 0 && taste_gehalten(s, note))   // Task N2: a key holds the pitch: end it first, as above
      if (cypher_bk_note_aus(s.bk, (uint32_t)(on - von), note) != 0) ++bk_stand_.verloren;
    if (cypher_bk_note_an(s.bk, (uint32_t)(on - von), note, e.velocity) != 0) ++bk_stand_.verloren;
    const int64_t aus = std::max<int64_t>(std::llround(k.sample_at(e.beat + (e.dauer > 0.0 ? e.dauer : 0.25))), on + 1);
    if (s.n_offen < ERZ_OFFEN) s.offen[s.n_offen++] = Strom::Offen{aus, note, 0, 0, on};
    else if (cypher_bk_note_aus(s.bk, (uint32_t)(on - von + 1), note) != 0) ++bk_stand_.verloren;  // kein Platz: gleich wieder aus
  }
  if (gespielt > 0) {
    std::memmove(s.ev, s.ev + gespielt, sizeof(ErzEv) * (size_t)(s.n - gespielt));
    s.n -= gespielt;
  }
  if (s.kappe && std::llround(k.sample_at(s.kappe_beat)) < bis) kappe_anwenden(s, k, 0);   // Bug t_bffc3708
  noten_aus(s, bis, nullptr, von, 0, OffsWahl::NUR_GRAPH);
  // D8b: bis hierher ist vergeben; fenster() ersetzt davor nichts mehr (sonst klänge eine Note doppelt)
  s.gesendet_bis = std::max(s.gesendet_bis, k.beat_at((double)bis - 0.5));
}

// Baukasten S3b: abgelöster Graph des Stroms a im Ausklang-Platz ERZ_STROEME + a. Er bekommt keine Noten mehr, spielt seinen
// vorgerechneten Block mit der Rampe ab pos und rechnet den nächsten voraus, solange die Rampe nicht zu Ende ist.
void Erzeuger::bk_ausklang_werk(int a, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r) {
  BkAus& x = bk_aus_[a];
  const int p = ERZ_STROEME + a;
  const Abholung h = werk_->abholen(p, n0, n);
  if (h == Abholung::VERSPAETET) { ++bk_stand_.verspaetet; return; }  // Stille, der Faden besitzt den Graphen noch
  if (h != Abholung::GUELTIG) { bk_takt(x.bk, k, n0); werk_->anlauf(p, x.bk, n); }   // verworfen oder leer: selbst rechnen (wave 26 C1: with the tempo of this block)
#ifndef CYPHERDJ_MUTATION_BK_WERK_AUSKLANG_STUMM  // Fehlerfall: der Ausklang-Platz rechnet, aber sein Block wird nie gemischt
  bk_addiere(werk_->l(p), werk_->r(p), x.strom, n, ein_l, ein_r, x.pos, ERZ_AUSKLANG);
#endif
  x.pos += n;
  if (x.pos >= ERZ_AUSKLANG) { bk_zur_freigabe(x.bk); x = BkAus{}; return; }
  bk_takt(x.bk, k, n0 + n);   // wave 26 C1: the thread computes the next block, the handle is still ours until auftrag
  werk_->auftrag(p, x.bk, n0 + n, n);
}

// Baukasten S3b: Graph-Strom mit Werk, Platz a (D1, D4, D5). Abholen, was ein Faden für diesen Block gerechnet hat (sonst
// selbst rechnen), dann ggf. wechseln, dann Noten für den nächsten Block und Auftrag.
void Erzeuger::bk_vorlauf(Strom& s, int a, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r) {
  const Abholung h = werk_->abholen(a, n0, n);
  if (h == Abholung::VERSPAETET) {  // D4: Stille, Platz bleibt beim Faden, Noten bleiben liegen, kein Auftrag
    ++bk_stand_.verspaetet;
#ifdef CYPHERDJ_MUTATION_BK_REGLER_TROTZ_BESETZT  // Fehlerfall S5r: Regler an ein Handle, an dem ein Faden rechnet
    bk_regler_melden(s.bk, a);
#endif
#ifdef CYPHERDJ_MUTATION_BK_WERK_SPAET_VERBRAUCHT  // Fehlerfall: die Ereignisse des übersprungenen Fensters gehen verloren
    int g = 0;
    while (g < s.n && std::llround(k.sample_at(s.ev[g].beat)) < n0 + 2 * n) ++g;
    std::memmove(s.ev, s.ev + g, sizeof(ErzEv) * (size_t)(s.n - g));
    s.n -= g;
#endif
#ifdef CYPHERDJ_MUTATION_BK_WERK_NOTEN_TROTZ_BESETZT  // Fehlerfall: Noten an ein Handle, an dem ein Faden rechnet
    bk_noten(s, k, n0 + n, n0 + 2 * n);
#endif
#ifdef CYPHERDJ_MUTATION_BK_WERK_WECHSEL_SOFORT  // Fehlerfall: der Wechsel wartet nicht auf den Platz, der alte geht frei
    if (s.bk_neu_gesetzt) { bk_zur_freigabe(s.bk); bk_wechsel(s, s.bk_neu); }
#endif
    return;
  }
  // S5r K12: ab hier ist der Platz a frei (VERSPAETET kehrte oben zurück), vor anlauf, bk_noten und auftrag
  bk_regler_melden(s.bk, a);
  // D6: wechseln, wenn ein neuer wartet und der Ausklang-Platz frei ist (der aktive ist es nach dem Abholen)
  const bool wechsle = s.bk_neu_gesetzt && !bk_aus_[a].bk && werk_->frei(ERZ_STROEME + a);
  if (h != Abholung::GUELTIG) {  // D5 Anlauf: dieses Fenster selbst; wartet ein Wechsel, bekommt der alte keine Noten (m11)
    if (!s.bk_neu_gesetzt) bk_noten(s, k, n0, n0 + n);
    bk_takt(s.bk, k, n0);   // wave 26 C1: the block the callback computes itself
    werk_->anlauf(a, s.bk, n);
  }
#ifdef CYPHERDJ_MUTATION_BK_WERK_RAMPE_SPAET  // Fehlerfall: der alte spielt den Wechselblock voll, die Rampe beginnt erst danach
  const int rampe = 0;
  bk_addiere(werk_->l(a), werk_->r(a), a, n, ein_l, ein_r, 0, 0);
#else
  const int rampe = n;
  bk_addiere(werk_->l(a), werk_->r(a), a, n, ein_l, ein_r, 0, wechsle ? ERZ_AUSKLANG : 0);
#endif
  if (wechsle) {  // der alte klingt im Ausklang-Platz weiter, seine offenen Noten verfallen (wie S3a)
    int w = 0;
    for (int i = 0; i < s.n_offen; ++i) if (s.offen[i].port != 0) s.offen[w++] = s.offen[i];
    s.n_offen = w;
    if (rampe >= ERZ_AUSKLANG) bk_zur_freigabe(s.bk);
    else {
      bk_aus_[a] = BkAus{s.bk, a, rampe};
      bk_takt(s.bk, k, n0 + n);   // wave 26 C1
      werk_->auftrag(ERZ_STROEME + a, s.bk, n0 + n, n);
    }
    bk_wechsel(s, s.bk_neu);
    if (!s.bk) return;  // Graph ab: der Strom spielt ab dem nächsten Block Kit oder MIDI
    bk_regler_melden(s.bk, a);  // S5r D5: der neue Graph bekommt die Werte, bevor er Noten und Auftrag bekommt
  }
  if (s.bk_neu_gesetzt) return;  // ein Wechsel wartet (Ausklang-Platz besetzt): keine Noten an den alten (m11)
  bk_noten(s, k, n0 + n, n0 + 2 * n);
  bk_takt(s.bk, k, n0 + n);   // wave 26 C1: the beat of the first sample of the lead block
  werk_->auftrag(a, s.bk, n0 + n, n);
}

// Task N2: the keys held on the old graph instance of s go with it (the instance rings out and is released, as the pattern notes of it do).
void Erzeuger::tasten_graph_weg(Strom& s) {
  if (s.bend_port == 0) s.bend_wert = BEND_MITTE;   // the wheel of the old instance goes with it (a new instance starts at the centre)
  if (s.mod_port == 0) s.mod_wert = 0;               // the mod wheel too (a new instance starts at rest)
  if (s.taste_port != 0) return;   // keys held on a MIDI place stay: tasten_midi_zu closes them there
  s.taste[0] = s.taste[1] = 0;
  s.taste_zu = false;
}

void Erzeuger::tasten_ziel(int strom) {
  if (strom < 0 || strom > ERZ_STROEME) strom = 0;
  if (strom == tz_) return;
  bend_neu_ = -1;   // a wheel value that has not been handed over belongs to the old target; its stream gives the centre back (tasten_spielen)
  mod_neu_ = -1;    // the same for the mod wheel (rest back)
  tasten_alle_aus();
  tz_ = strom;
}

void Erzeuger::taste(int note, int vel, bool an, int64_t sample) {
  if (tz_ == 0) return;
  const uint8_t n = static_cast<uint8_t>(note & 0x7f);
  if (an) tz_aus_[n >> 6] &= ~(uint64_t{1} << (n & 63));   // an off waiting for room is older than this on: it must not close the new press (the on retriggers)
  if (n_tev_ < ERZ_TASTEN_EV) {
    tev_[n_tev_++] = TastenEv{sample, n, static_cast<uint8_t>(std::clamp(vel, 1, 127)), an};
  } else if (!an) {
    tz_aus_[n >> 6] |= uint64_t{1} << (n & 63);   // an off is never dropped: it is applied when the queue has run empty
  } else {
    ++tz_verloren_;
  }
}

void Erzeuger::bend(int wert14, int64_t sample) {
  if (tz_ == 0) return;
  bend_neu_ = std::clamp(wert14, 0, 16383);
  bend_smp_ = sample;
}

void Erzeuger::mod(int wert7, int64_t sample) {
  if (tz_ == 0) return;
  mod_neu_ = std::clamp(wert7, 0, 127);
  mod_smp_ = sample;
}

void Erzeuger::tasten_alle_aus() {
  n_tev_ = 0;
  tz_aus_[0] = tz_aus_[1] = 0;
  for (Strom& s : st_)
    if (s.taste[0] | s.taste[1]) s.taste_zu = true;
}

int Erzeuger::tasten_offen() const {
  int n = 0;
  for (const Strom& s : st_) n += __builtin_popcountll(s.taste[0]) + __builtin_popcountll(s.taste[1]);
  return n;
}

// Task N2: close the keys held on a MIDI place (per-note offs on the port and channel they were played on, at the start of the block). Waits while there is no MIDI buffer.
void Erzeuger::tasten_midi_zu(Strom& s, MidiAus* midi, int64_t n0, int64_t zyklus_n0) {
  if (s.taste_port == 0 || !midi) return;   // graph keys are closed by tasten_spielen at the place of the graph
  MidiAus& mp = midi[s.taste_port - 1];
  for (int b = 0; b < 2; ++b)
    for (uint64_t bits = s.taste[b]; bits != 0; bits &= bits - 1) {
      if (mp.n >= ERZ_MIDI_EV) return;   // buffer full: the keys not yet written stay held and taste_zu stays set, the next cycle retries
      mp.schreibe(n0 - zyklus_n0, static_cast<uint8_t>(0x80 | s.taste_kanal), static_cast<uint8_t>(b * 64 + __builtin_ctzll(bits)), 0);
      s.taste[b] &= ~(uint64_t{1} << __builtin_ctzll(bits));
    }
  s.taste_zu = false;
}

void Erzeuger::tasten_spielen(Strom& s, int64_t von, int64_t bis, MidiAus* midi, int64_t zyklus_n0) {
  if (s.taste_zu && s.taste_port == 0) {
    if (s.bk)
      for (int b = 0; b < 2; ++b)
        for (uint64_t bits = s.taste[b]; bits != 0; bits &= bits - 1)
          if (cypher_bk_note_aus(s.bk, 0, static_cast<uint8_t>(b * 64 + __builtin_ctzll(bits))) != 0) ++bk_stand_.verloren;
    s.taste[0] = s.taste[1] = 0;
    s.taste_zu = false;
  }
  const bool ist_ziel = tz_ != 0 && &s == &st_[tz_ - 1];
  {  // pitch wheel: a stream that is not the target (any more) or has left the place the wheel went to gives the centre back there; MIDI waits for its buffer
    const bool bk0 = s.bk != nullptr;
    const uint8_t port0 = bk0 ? 0 : static_cast<uint8_t>(s.midi_port);
    const uint8_t ch0 = bk0 ? 0 : static_cast<uint8_t>(s.midi_kanal - 1);
    if (s.bend_wert != BEND_MITTE && (!ist_ziel || s.bend_port != port0 || s.bend_kanal != ch0)) {
      if (s.bend_port == 0) {
        if (s.bk) cypher_bk_bend_bei(s.bk, 0, 0.0f, 0);
        s.bend_wert = BEND_MITTE;
      } else if (midi && midi[s.bend_port - 1].n < ERZ_MIDI_EV) {
        midi[s.bend_port - 1].schreibe(von - zyklus_n0, static_cast<uint8_t>(0xE0 | s.bend_kanal), 0x00, 0x40);
        s.bend_wert = BEND_MITTE;
      }
    }
  }
  {  // mod wheel: the same give-back to rest, for a stream that is not the target (any more) or left its place
    const bool bk0 = s.bk != nullptr;
    const uint8_t port0 = bk0 ? 0 : static_cast<uint8_t>(s.midi_port);
    const uint8_t ch0 = bk0 ? 0 : static_cast<uint8_t>(s.midi_kanal - 1);
    if (s.mod_wert != 0 && (!ist_ziel || s.mod_port != port0 || s.mod_kanal != ch0)) {
      if (s.mod_port == 0) {
        if (s.bk) cypher_bk_mod_bei(s.bk, 0, 0.0f, 0);
        s.mod_wert = 0;
      } else if (midi && midi[s.mod_port - 1].n < ERZ_MIDI_EV) {
        midi[s.mod_port - 1].schreibe(von - zyklus_n0, static_cast<uint8_t>(0xB0 | s.mod_kanal), 1, 0);
        s.mod_wert = 0;
      }
    }
  }
  if (!ist_ziel) return;
  const bool bk = s.bk != nullptr;
  const uint8_t port = bk ? 0 : static_cast<uint8_t>(s.midi_port);
  const uint8_t ch = bk ? 0 : static_cast<uint8_t>(s.midi_kanal - 1);
  const bool senke = bk ? true : (port > 0 && s.gesetzt);
  if (bend_neu_ >= 0 && !senke) bend_neu_ = -1;   // a kit stream (or one without a sink) has no pitch wheel
  if (mod_neu_ >= 0 && !senke) mod_neu_ = -1;     // and no mod wheel
  if (bk ? false : (port > 0 && !midi)) return;   // MIDI waits for its buffer, like the offs of a MIDI stream
  if ((s.taste[0] | s.taste[1]) && (s.taste_port != port || s.taste_kanal != ch)) return;   // keys of another place are still being closed
  if (bend_neu_ >= 0 && bend_smp_ < bis) {
    // the wheel of this cycle: first in the call (offset 0 keeps the offsets of the graph events non-decreasing), nothing when the value in force is the same
    if (bend_neu_ == s.bend_wert) {
      bend_neu_ = -1;
    } else if (bk) {
      if (cypher_bk_bend_bei(s.bk, 0, bend_halbtoene(bend_neu_), static_cast<uint32_t>(BEND_GLEIT)) != 0) ++bk_stand_.verloren;
      s.bend_wert = bend_neu_;
      s.bend_port = 0;
      s.bend_kanal = 0;
      bend_neu_ = -1;
    } else if (midi && midi[port - 1].n < ERZ_MIDI_EV) {
      midi[port - 1].schreibe(von - zyklus_n0, static_cast<uint8_t>(0xE0 | ch), static_cast<uint8_t>(bend_neu_ & 0x7f), static_cast<uint8_t>((bend_neu_ >> 7) & 0x7f));
      s.bend_wert = bend_neu_;
      s.bend_port = port;
      s.bend_kanal = ch;
      bend_neu_ = -1;
    }
  }
  if (mod_neu_ >= 0 && mod_smp_ < bis) {
    // the mod wheel of this cycle, right after the pitch wheel: offset 0, nothing when the value in force is the same
    if (mod_neu_ == s.mod_wert) {
      mod_neu_ = -1;
    } else if (bk) {
      if (cypher_bk_mod_bei(s.bk, 0, mod_wert(mod_neu_), static_cast<uint32_t>(MOD_GLEIT)) != 0) ++bk_stand_.verloren;
      s.mod_wert = mod_neu_;
      s.mod_port = 0;
      s.mod_kanal = 0;
      mod_neu_ = -1;
    } else if (midi && midi[port - 1].n < ERZ_MIDI_EV) {
      midi[port - 1].schreibe(von - zyklus_n0, static_cast<uint8_t>(0xB0 | ch), 1, static_cast<uint8_t>(mod_neu_));
      s.mod_wert = mod_neu_;
      s.mod_port = port;
      s.mod_kanal = ch;
      mod_neu_ = -1;
    }
  }
  // true when the off was handed over (the graph took it, or the MIDI buffer had room); false keeps the key held and the caller retries
  auto aus = [&](uint8_t note, int64_t t) -> bool {
    if (bk) return cypher_bk_note_aus(s.bk, static_cast<uint32_t>(t - von), note) == 0;
    if (midi[port - 1].n >= ERZ_MIDI_EV) return false;
    midi[port - 1].schreibe(t - zyklus_n0, static_cast<uint8_t>(0x80 | ch), note, 0);
    return true;
  };
  auto muster_klingt = [&](uint8_t note) {   // a pattern note of this pitch on this sink is still scheduled
    for (int i = 0; i < s.n_offen; ++i)
      if (s.offen[i].note == note && s.offen[i].port == port && (port == 0 || s.offen[i].kanal == ch)) return true;
    return false;
  };
  // Graph sink: the events of this call get non-decreasing offsets, and an off of a note this call started lands strictly after that on (the graph runs an off before an on of the
  // same sample, so an off at the offset of its own on would end nothing and the voice would hang with the held bit already cleared). MIDI keeps the order of the buffer.
  int64_t letzt = von;
  int64_t an_t[128];
  uint64_t an_hat[2] = {0, 0};
  auto druecken = [&](const TastenEv& e, int64_t t) {
    const uint64_t m = uint64_t{1} << (e.note & 63);
    uint64_t& w = s.taste[e.note >> 6];
    if (bk) {
      t = std::max(t, letzt);
      if (!e.an && (an_hat[e.note >> 6] & m)) t = std::max(t, an_t[e.note & 127] + 1);
      letzt = t;
    }
    if (e.an) {
      if (!senke) return;
      if ((w & m) || muster_klingt(e.note)) aus(e.note, t);   // end the sounding voice at the new onset (retrigger), as the patterns do
      an_hat[e.note >> 6] |= m;
      an_t[e.note & 127] = t;
      if (!(s.taste[0] | s.taste[1])) { s.taste_port = port; s.taste_kanal = ch; }
      w |= m;
      if (bk) { if (cypher_bk_note_an(s.bk, static_cast<uint32_t>(t - von), e.note, static_cast<float>(e.vel) / 127.0f) != 0) ++bk_stand_.verloren; }
      else midi[port - 1].schreibe(t - zyklus_n0, static_cast<uint8_t>(0x90 | ch), e.note, e.vel);
    } else if (w & m) {
      if (!muster_klingt(e.note) && !aus(e.note, t)) {   // a pattern note still scheduled on the pitch ends it with its own off
        tz_aus_[e.note >> 6] |= m;   // not handed over: the key stays held, the off is retried when the queue is empty
        return;
      }
      w &= ~m;
      an_hat[e.note >> 6] &= ~m;
    }
  };
  int i = 0;
  for (; i < n_tev_ && tev_[i].smp < bis; ++i) druecken(tev_[i], std::max(tev_[i].smp, von));
  if (i > 0) {
    std::memmove(tev_, tev_ + i, sizeof(TastenEv) * static_cast<size_t>(n_tev_ - i));
    n_tev_ -= i;
  }
  if (n_tev_ == 0 && (tz_aus_[0] | tz_aus_[1])) {   // offs that did not fit the queue or could not be handed over
    const uint64_t offen[2] = {tz_aus_[0], tz_aus_[1]};
    tz_aus_[0] = tz_aus_[1] = 0;   // druecken sets a bit again when an off still cannot be handed over
    for (int b = 0; b < 2; ++b)
      for (uint64_t bits = offen[b]; bits != 0; bits &= bits - 1) druecken(TastenEv{von, static_cast<uint8_t>(b * 64 + __builtin_ctzll(bits)), 0, false}, von);
  }
}

void Erzeuger::leeren() {
  for (Strom& s : st_) {
    s.n = 0;
#ifndef CYPHERDJ_MUTATION_LEEREN_OHNE_GESENDET  // Fehlerfall Re-Prüfung N1: MIDI schweigt nach /k/set/neu
    s.gesendet_bis = -HUGE_VAL;  // Prüfung R3: Beats der alten Zeitachse gelten nicht mehr
#endif
    for (int i = 0; i < s.n_offen; ++i) s.offen[i].aus = INT64_MIN;  // Offs gehen im nächsten block() hinaus
  }
  // Task N2: the stamps of the keys waiting for their sample belong to the old axis: they play at the start of the next block. Held keys stay held (the hands did not move).
  for (int i = 0; i < n_tev_; ++i) tev_[i].smp = INT64_MIN;
}

int Erzeuger::stimmen() const {
  int n = 0;
  for (const Stimme& v : sti_) n += v.klang != nullptr;
  return n;
}

int Erzeuger::ausklaenge() const {
  int n = 0;
  for (const Ausklang& a : ak_) n += a.pos < a.n;
  return n;
}

}  // namespace cdj
