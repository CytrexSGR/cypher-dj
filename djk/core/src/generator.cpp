#include "cypherdj/generator.h"

#include <algorithm>
#include <climits>
#include <cmath>
#include <cstring>

#include <cypherdj/dsp/denormal.h>
#include "cypherdj/spielhilfe.h"

namespace cdj {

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
  if (werk_) werk_->forget(bk);
  if (n_bk_frei_ < ERZ_BK_FREI) bk_frei_[n_bk_frei_++] = bk;
  else ++bk_stand_.voll;  // darf nicht vorkommen (je Block geleert); lieber verlieren als im Callback freigeben
}

// S5r: die Regler <kanal>/bk/1..32 an den Graphen melden (die FFI glättet über 20 ms). Nur aufrufen, wo der Platz des Handles
// nachweislich FREI ist (bk_vorlauf: nach dem Abholen, nicht bei VERSPAETET), oder ohne Werk im Callback. Ohne Werte-Zeiger
// (Tests ohne Kern) keine Meldung: der Graph bleibt auf seinen Werten (K10).
void Erzeuger::bk_regler_melden(CypherBk* bk, int strom) {
  if (!bk_wert_ || !bk || strom < 0 || strom >= ERZ_STROEME) return;
  int zeile = strom;   // container core K2: the row of a stream is its own index (strom/<n>/bk/<k> -> row n - 1)
  Strom& s = st_[strom];
  bool moved = false;
  float told[cypherdj::stellwerk::BK_REGLER_N];
  for (int nr = 1; nr <= cypherdj::stellwerk::BK_REGLER_N; ++nr) {
    float w = bk_wert_[zeile][nr - 1];
    const uint64_t bit = uint64_t{1} << (nr - 1);
    if (s.halt_maske & bit) {   // a pattern holds this knob: its value plays until the Stellwerk value moves (the human), then the hold ends
      if (w == s.halt_sw[nr - 1]) w = s.halt_wert[nr - 1];
      else s.halt_maske &= ~bit;
    }
    moved |= w != s.told[nr - 1];
    told[nr - 1] = w;
    cypher_bk_regler(bk, static_cast<uint32_t>(nr), w);
  }
  // A graph parked as dearer than a block may be cheap again with other knob values: it does not wait for the next retry.
  // Until the werk has taken note, the change stays open.
  if (moved && (!werk_ || werk_->retry(strom))) std::memcpy(s.told, told, sizeof told);
}

// Instrument controls of one pattern event that plays a note, at the event's sample, before its note. Hold rule (D1): the pattern owns
// a knob while its events carry a control for it. The first event of a hold records the Stellwerk value (halt_sw; later events do not
// refresh it, so a human move is always seen by bk_regler_melden); an event that plays a note WITHOUT a control for a held knob releases
// that hold at its sample, and the Stellwerk value plays again from there (latched: sample exact, otherwise as the target).
void Erzeuger::ctl_bk(Strom& s, const ErzEv& e, int64_t versatz) {
  const int zeile = (int)(&s - st_);
  uint64_t getragen = 0;   // knobs this event carries a control for
  for (int i = 0; i < e.n_ctl; ++i) {
    const ErzCtl& c = e.ctl[i];
    if (c.art != ERZ_CTL_REGLER || c.nr < 1 || c.nr > cypherdj::stellwerk::BK_REGLER_N) continue;   // cc codes: a graph stream ignores them
    const uint64_t bit = uint64_t{1} << (c.nr - 1);
    getragen |= bit;
    // latched knob: sample exact; otherwise the value becomes the target (glide as live)
    if (cypher_bk_regler_bei(s.bk, (uint32_t)versatz, c.nr, c.wert) == -2) cypher_bk_regler(s.bk, c.nr, c.wert);
    if (!(s.halt_maske & bit)) {   // a hold starts: remember the Stellwerk value the human left the knob at
      s.halt_maske |= bit;
      s.halt_sw[c.nr - 1] = bk_wert_ ? bk_wert_[zeile][c.nr - 1] : 0.0f;
    }
    s.halt_wert[c.nr - 1] = c.wert;
  }
  if (const uint64_t frei = s.halt_maske & ~getragen) {   // held knobs this event does not carry: the pattern lets go here
    s.halt_maske &= ~frei;
    if (bk_wert_)   // without value pointer (tests without a Kern) nothing is reported, as in bk_regler_melden
      for (int nr = 1; nr <= cypherdj::stellwerk::BK_REGLER_N; ++nr)
        if (frei & (uint64_t{1} << (nr - 1))) {
          const float w = bk_wert_[zeile][nr - 1];
          if (cypher_bk_regler_bei(s.bk, (uint32_t)versatz, (uint32_t)nr, w) == -2) cypher_bk_regler(s.bk, (uint32_t)nr, w);
        }
  }
}

void Erzeuger::ctl_midi(const ErzEv& e, MidiAus& m, int64_t t, uint8_t ch) {
  for (int i = 0; i < e.n_ctl; ++i) {
    const ErzCtl& c = e.ctl[i];
    if (c.art == ERZ_CTL_CC && c.nr < 128) m.schreibe(t, (uint8_t)(0xB0 | ch), c.nr, (uint8_t)std::lround(c.wert * 127.0f));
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
    bk_zur_freigabe(a.bk);  // ein noch ausklingender geht sofort
    a = BkAus{s.bk, strom - 1, 0};
    int w = 0;  // offene Noten des alten Graphen verfallen (port 0 = Graph)
    for (int i = 0; i < s.n_offen; ++i) if (s.offen[i].port != 0) s.offen[w++] = s.offen[i];
    s.n_offen = w;
    tasten_graph_weg(s);   // Task N2: the keys held on the old instance go with it (it rings out and is released)
  }
  if (s.bk != bk) s.halt_maske = 0;   // another graph: the pattern holds end
  s.bk = bk;
}

// Baukasten S3b: der neue Graph übernimmt den Strom; der alte ist schon im Ausklang-Platz oder war keiner.
void Erzeuger::bk_wechsel(Strom& s, CypherBk* bk) {
  if (s.bk != bk) { tasten_graph_weg(s); s.halt_maske = 0; }   // Task N2: the keys held on the old instance go with it; the pattern holds end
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
      g = 1.0f - (float)(p + 1) / (float)ausblende_n;
    }
    const float a = q_l[i], c = q_r[i];
    const bool ok = std::isfinite(a) && std::isfinite(c);
    l[i] += ok ? g * std::clamp(a, -8.0f, 8.0f) : 0.0f;
    r[i] += ok ? g * std::clamp(c, -8.0f, 8.0f) : 0.0f;
  }
}

// bk_addiere for a block of the werk (bk_declick.h): untouched unless a block of this slot was missing.
void Erzeuger::bk_play(int slot, const float* q_l, const float* q_r, int n, float* const* ein_l, float* const* ein_r,
                       int ausblende_ab, int ausblende_n) {
  BkFade& f = bk_fade_[slot];
  f.fade_in(q_l, q_r, n, bk_l_, bk_r_);
  bk_addiere(q_l, q_r, slot % ERZ_STROEME, n, ein_l, ein_r, ausblende_ab, ausblende_n);
  float g = 1.0f;   // of a ring-out, at the last sample
  if (ausblende_n > 0) g = std::max(0.0f, 1.0f - static_cast<float>(ausblende_ab + n) / ausblende_n);
  f.played(g * BkFade::clean(q_l[n - 1]), g * BkFade::clean(q_r[n - 1]), n);
}

// The fade-outs that run, into their streams.
void Erzeuger::bk_tails(int n, float* const* ein_l, float* const* ein_r) {
  for (int slot = 0; slot < ERZ_STROEME + ERZ_STROEME; ++slot)
    bk_fade_[slot].render_tail(ein_l[slot % ERZ_STROEME], ein_r[slot % ERZ_STROEME], n);
}

void Erzeuger::noten_aus(Strom& s,int64_t bis, MidiAus* midi, int64_t n0, int64_t zyklus_n0, OffsWahl wahl) {
  int w = 0;
  for (int i = 0; i < s.n_offen; ++i) {
    const Strom::Offen& o = s.offen[i];
    // D8: nur die gewählte Art; MIDI-Offs gehen nur mit Puffer hinaus und bleiben sonst stehen (B1)
    const bool faellig = o.aus < bis && (o.port == 0 ? wahl != OffsWahl::OHNE_GRAPH : (wahl != OffsWahl::NUR_GRAPH && midi));
    if (faellig) {
      if (taste_haelt(s, o)) continue;   // Task N2: a key holds this pitch on this sink: its release sends the off, this one is dropped
      if (o.port == 0) {
        if (cypher_bk_note_aus(s.bk, (uint32_t)(std::max(o.aus, n0) - n0), o.note) != 0) ++bk_stand_.verloren;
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
  // Baukasten S3b (D8b): ein Graph-Strom mit Werk hat das Fenster des nächsten Blocks schon vergeben
  const double jetzt_s = (s.midi_port > 0 || (s.bk && werk_)) ? std::max(jetzt_beat, s.gesendet_bis) : jetzt_beat;
  const double lo = std::max(f.ab_beat, jetzt_s);
  if (f.kappe != 0) { s.kappe = true; s.kappe_beat = lo; }
  // Ein späteres Fenster ohne kappe, das an oder vor dem vorgemerkten Schnitt beginnt, ist das neue Muster desselben Takts (stille, dann Noten):
  // der Schnitt gilt nicht mehr, die gehaltene Note klingt bis zu ihrem Ende. Die regulären Taktfenster beginnen hinter dem Schnitt.
  else if (s.kappe && f.ab_beat <= s.kappe_beat) s.kappe = false;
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
    if (e.beat < lo) {
      ++z.zu_spaet;
      continue;
    }
    if (s.n >= ERZ_SCHLANGE) {
      ++z.voll;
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
  cc_einsetzen(s, f, lo, z);  // Rollslip Task 9: the CCs of the window replace the stream's CCs in [lo, bis) the same way
  return z;
}

// Glanz 2.5.1 (F46, F50): Gain am Frame p. Ohne Rampe genau v.g, damit bleibt d · g bitgleich zu früher.
float Erzeuger::huelle(const Stimme& v, int64_t p) {
  float g = v.g;
  const int64_t k = p - v.start, j = v.ende - 1 - p;
  if (k < v.ein) g *= (float)(k + 1) / (float)(v.ein + 1);
  if (j < v.aus) g *= (float)(j + 1) / (float)(v.aus + 1);
  return g;
}

// 8E-4d: the F46/F50 ramps on the general path, by output sample t since the onset (the fast path keeps huelle by frame)
float Erzeuger::klick(const Stimme& v, int64_t t) {
  float g = v.g;
  const int64_t j = v.les.laenge - 1 - t;
  if (t < v.ein) g *= (float)(t + 1) / (float)(v.ein + 1);
  if (j < v.aus) g *= (float)(j + 1) / (float)(v.aus + 1);
  return g;
}

// 8E-4d: one output sample of the general path: KitLeser (rate, window, envelope, hold) times velocity and the click ramps
bool Erzeuger::schritt(Stimme& v, float& l, float& r) {
  const int64_t t = v.les.t;
  float sl, sr;
  if (!v.les.schritt(sl, sr)) return false;
  const float g = klick(v, t);
  l = sl * g;
  r = sr * g;
  v.kw.schritt(l, r);   // Rack W2-C: the sound path of the pad/hit (neutral: untouched)
  return true;
}

void Erzeuger::spiele(Stimme& v, int von, int bis, float* const* ein_l, float* const* ein_r) {
  if (!v.klang) return;
  float* l = ein_l[v.strom];
  float* r = ein_r[v.strom];
  if (!l || !r) { v.pos = v.ende; v.klang = nullptr; return; }   // no output buffer: the voice ends silently
  if (v.wart > 0) {   // Rack W2-C: a positive nudge moved the onset behind this block (or part of it): the voice is silent until then
    const int64_t w = std::min<int64_t>(v.wart, bis - von);
    v.wart -= w;
    von += static_cast<int>(w);
    if (von >= bis) return;
  }
  // W2-G: the send share of the voice (the output after the sound path times the pad/hit send level), added next to the stream output
  float* sl_[ERZ_SENDS] = {}; float* sr_[ERZ_SENDS] = {};
  const float pegel[ERZ_SENDS] = {v.kw.send_room, v.kw.send_delay};
  bool sendet = false;
  if (snd_)
    for (int q = 0; q < ERZ_SENDS; ++q)
      if (pegel[q] > 0.0f && snd_->l[q][v.strom] && snd_->r[q][v.strom]) {
        sl_[q] = snd_->l[q][v.strom];
        sr_[q] = snd_->r[q][v.strom];
        snd_->da[q][v.strom] = true;
        sendet = true;
      }
  if (!v.les.schnell) {   // 8E-4d: pitch, envelope or hold
    for (int t = von; t < bis; ++t) {
      float sl, sr;
      if (!schritt(v, sl, sr)) { v.klang = nullptr; return; }
      l[t] += sl;
      r[t] += sr;
      if (sendet)
        for (int q = 0; q < ERZ_SENDS; ++q)
          if (sl_[q]) { sl_[q][t] += sl * pegel[q]; sr_[q][t] += sr * pegel[q]; }
    }
    return;
  }
  const float* d = v.klang->ptr();
  const int64_t ende = v.ende;
  for (int t = von; t < bis && v.pos < ende; ++t, ++v.pos) {
    const float g = huelle(v, v.pos);
    const float sl = d[2 * v.pos] * g, sr = d[2 * v.pos + 1] * g;
    l[t] += sl;
    r[t] += sr;
    if (sendet)
      for (int q = 0; q < ERZ_SENDS; ++q)
        if (sl_[q]) { sl_[q][t] += sl * pegel[q]; sr_[q][t] += sr * pegel[q]; }
  }
  if (v.pos >= ende) v.klang = nullptr;
}

// F16/F11: Stimme endet jetzt, ihr Rest klingt aus einer Kopie über ERZ_AUSKLANG Frames aus (linear, erstes Sample
// ERZ_AUSKLANG/(ERZ_AUSKLANG+1)). Platz: ein freier (es gibt ERZ_AUSKLAENGE = 2 · ERZ_STIMMEN), als letzter Riegel bei Überlauf der mit dem kürzesten Rest. Läuft im Callback: nur feste
// Felder, keine Allokation (Erhebung-Prototyp: Schwanz-Kopie 5 us beim Kit-Tausch).
void Erzeuger::ausklingen(Stimme& v) {
  if (v.klang && v.wart > 0) {   // Rack W2-C: a voice that has not sounded yet (waiting for its nudged onset) has nothing to fade: it is dropped
    v.klang = nullptr;
    return;
  }
  if (v.klang && !v.les.schnell) {   // 8E-4d: 240 OUTPUT samples, stepped on a copy of the voice (the old Kit is not read afterwards)
    Ausklang* a = &ak_[0];
    for (Ausklang& x : ak_) {
      if (x.pos >= x.n) { a = &x; break; }
      if (x.n - x.pos < a->n - a->pos) a = &x;
    }
    Stimme c = v;
    cypherdj::dsp::DenormalSchutz schutz;   // the filter states of the sound path step here too (also from leeren/setze_strom, outside block())
    int i = 0;
    for (float sl, sr; i < ERZ_AUSKLANG && schritt(c, sl, sr); ++i) {
      const float g = (float)(ERZ_AUSKLANG - i) / (float)(ERZ_AUSKLANG + 1);
      a->d[2 * i] = sl * g;
      a->d[2 * i + 1] = sr * g;
    }
    a->strom = v.strom;
    a->room = v.kw.send_room;
    a->delay = v.kw.send_delay;
    a->n = i;
    a->pos = 0;
  } else if (v.klang && v.pos < v.ende) {
    Ausklang* a = &ak_[0];
    for (Ausklang& x : ak_) {
      if (x.pos >= x.n) { a = &x; break; }
      if (x.n - x.pos < a->n - a->pos) a = &x;
    }
    const float* d = v.klang->ptr();
    const int n = (int)std::min<int64_t>(ERZ_AUSKLANG, v.ende - v.pos);
    for (int i = 0; i < n; ++i) {
      const float g = huelle(v, v.pos + i) * (float)(ERZ_AUSKLANG - i) / (float)(ERZ_AUSKLANG + 1);
      a->d[2 * i] = d[2 * (v.pos + i)] * g;
      a->d[2 * i + 1] = d[2 * (v.pos + i) + 1] * g;
    }
    a->strom = v.strom;
    a->room = v.kw.send_room;
    a->delay = v.kw.send_delay;
    a->n = n;
    a->pos = 0;
  }
  v.klang = nullptr;
}

void Erzeuger::block(const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r, MidiAus* midi,
                     int64_t zyklus_n0, ErzAusloeser* ausl, ErzSend* snd) {
  if (ausl) ausl->n = 0;
  snd_ = snd;   // W2-G
  const int64_t behind = zyklus_n0 + cycle_frames_ - (n0 + n);
  const bool part = cycle_frames_ <= MIX_BLOCK && n < cycle_frames_ && behind >= 0 && behind <= cycle_frames_ - n;
  rest_ = part ? static_cast<int>(behind) : 0;
  ahead_ = !part ? n : rest_ == 0 ? cycle_frames_ : 0;
  for (Ausklang& a : ak_) {  // F16/F11: zuerst die Ausklänge; ein in diesem Block belegter beginnt im nächsten
    if (a.pos >= a.n) continue;
    float* l = ein_l[a.strom];
    float* r = ein_r[a.strom];
    if (!l || !r) { a.pos = a.n; continue; }
    const float pegel[ERZ_SENDS] = {a.room, a.delay};
    for (int q = 0; q < ERZ_SENDS; ++q) {   // W2-G: the tail feeds the sends of its voice (positions are not consumed here)
      if (!snd_ || pegel[q] <= 0.0f || !snd_->l[q][a.strom] || !snd_->r[q][a.strom]) continue;
      snd_->da[q][a.strom] = true;
      for (int t = 0, p = a.pos; t < n && p < a.n; ++t, ++p) {
        snd_->l[q][a.strom][t] += a.d[2 * p] * pegel[q];
        snd_->r[q][a.strom][t] += a.d[2 * p + 1] * pegel[q];
      }
    }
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
  {
    cypherdj::dsp::DenormalSchutz schutz;   // Rack W2-C: the filter states of the sound path never reach the denormal range
    for (Stimme& v : sti_) {   // the duck trigger of a voice that waited for its nudged onset: reported in the block it starts in
      if (!v.duck_aus || !v.klang) continue;
      if (v.wart < n) {
        if (ausl && ausl->n < ErzAusloeser::MAX) ausl->sample[ausl->n++] = n0 + v.wart;
        v.duck_aus = false;
      }
    }
    for (Stimme& v : sti_) spiele(v, 0, n, ein_l, ein_r);  // was schon klingt: der ganze Block
  }
  int graphen[ERZ_STROEME];   // graph streams of the werk
  int n_graphen = 0;
  for (int si = 0; si < ERZ_STROEME; ++si) {
    Strom& s = st_[si];
    if (s.taste_zu) tasten_midi_zu(s, midi, n0, zyklus_n0);   // Task N2: keys held on a MIDI place the stream has left (also while it is a graph stream now)
    // Baukasten S3b: ein Strom ohne Graph übernimmt einen wartenden sofort, wenn seine Plätze frei sind (sonst nach dem Ausklang)
    if (werk_ && s.bk_neu_gesetzt && !s.bk && !bk_aus_[si].bk && werk_->frei(si) && werk_->frei(ERZ_STROEME + si))
      bk_wechsel(s, s.bk_neu);
    cc_block(s, k, n0, n, midi, zyklus_n0);   // Rollslip Task 9: CCs due in this block, before the notes of the same sample
    if (werk_ && s.bk) {  // Baukasten S3b: Graph-Strom mit Werk, die Ereignisse entnimmt bk_noten fensterweise (Review F2 N6)
      if (midi) noten_aus(s, n0 + n, midi, n0, zyklus_n0, OffsWahl::OHNE_GRAPH);  // offene MIDI-Noten eines früheren MIDI-Stroms
      graphen[n_graphen++] = si;   // after the loop, in one ordered pass (bk_vorlauf_alle)
      continue;
    }
    const int64_t vor = vorhalt(s);  // Glanz 2.7 (F19): Wirt-Rundweg vorhalten, plus the declared latency of the host (task 11)
    if (s.bk) bk_regler_melden(s.bk, si);  // D2: before the events of this block (as bk_vorlauf does), so a latched knob changes at its event's sample, not at block start
    tasten_spielen(s, n0, n0 + n, midi, zyklus_n0);   // Task N2: live keys of this block (graph without Werk and MIDI; with Werk bk_noten does it)
    if (n_pad_ > 0 && s.kit && s.gesetzt && !s.bk && s.midi_port == 0) {   // Rack W2-C: pad hits (/erz/pad, keys) of this stream, before its pattern events
      cypherdj::dsp::DenormalSchutz schutz;
      pad_spielen(s, si, k, n0, n, ein_l, ein_r, ausl);
    }
    int gespielt = 0;
    while (gespielt < s.n) {
      ErzEv& e = s.ev[gespielt];
      const int64_t smp = std::llround(k.sample_at(e.beat)) - vor;  // Kit-Ströme: vor = 0, Einsatz, von und Duck unverändert
      if (smp >= n0 + n) break;
      ++gespielt;
      if (s.kappe && e.beat >= s.kappe_beat) kappe_anwenden(s, k, vor);   // Bug t_bffc3708: ab hier beginnt, was nach der Kappe neu gesetzt wurde
      if (s.bk) {  // Baukasten S3a: Note an den Graphen am Sample des Beats, ohne Vorhalt; Off nach dauer
        if (!s.gesetzt || e.note < 0 || e.note > 127) continue;
        const int64_t on = std::max(smp, n0);
        const uint8_t note = (uint8_t)e.note;
        ctl_bk(s, e, on - n0);   // instrument controls at the event's sample, before its note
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
        // Instrument controls (CC) one quantum BEFORE the note-on (strand H: Surge hears a CC of the same JACK quantum as the note-on partly one quantum
        // late, about 7.5 ms; one quantum ahead it is exact). The look-ahead below sends it from the cycle before; if that was not possible (the event
        // reached the stream only now, or the note is in the first quantum of the window) it goes out now, as early as possible: at max(smp - n, n0),
        // never before the cycle start, so with less than a quantum of lead it is still ahead of the note but not a full quantum.
        if (!e.ctl_vorab) ctl_midi(e, m, std::max(smp - n, n0) - zyklus_n0, ch);
        // every Off of this stream that is due at or before this On goes out first (the output sorts stably by offset): a mono patch needs the gap of back-to-back notes
        noten_aus(s, std::max(smp, n0) + 1, midi, n0, zyklus_n0, OffsWahl::OHNE_GRAPH);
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
        const int64_t on_smp = std::max(smp, n0);
        const int64_t aus = std::max<int64_t>(std::llround(k.sample_at(e.beat + (e.dauer > 0.0 ? e.dauer : 0.25))) - vor, on_smp + 1);
        if (s.n_offen < ERZ_OFFEN) s.offen[s.n_offen++] = Strom::Offen{aus, note, (uint8_t)s.midi_port, ch, on_smp};
        else m.schreibe(t, (uint8_t)(0x80 | ch), note, 0);  // kein Platz: sofort aus statt hängen
        continue;
      }
      if (!s.kit || !s.gesetzt) continue;  // Strom ohne Kit: das Ereignis verfällt still
      {
        cypherdj::dsp::DenormalSchutz schutz;
        kit_start(s, si, e, k, smp, n0, n, ein_l, ein_r, ausl);   // rack W1-A: generator_kit.cpp (a note without a sound, an empty window or speed 0 starts nothing)
      }
    }
    if (midi && s.midi_port > 0 && s.gesetzt) {   // look-ahead of the controls: events whose note-on falls in the NEXT cycle get their CC now, one quantum ahead of the note
      MidiAus& m = midi[s.midi_port - 1];
      const uint8_t ch = (uint8_t)(s.midi_kanal - 1);
      for (int i = gespielt; i < s.n; ++i) {
        ErzEv& e = s.ev[i];
        const int64_t smp = std::llround(k.sample_at(e.beat)) - vor;
        if (smp >= n0 + 2 * n) break;   // events are sorted by beat
        if (e.ctl_vorab || e.n_ctl == 0 || e.note > 127) continue;
        ctl_midi(e, m, std::max(smp - n, n0) - zyklus_n0, ch);
        e.ctl_vorab = true;
      }
      // Limit: a window that replaces the event before it plays leaves the CC it announced behind (sticky, the next note's CC or lane overwrites it).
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
      bk_takt(s.bk, k, n0);        // wave 26 C1: beat and tempo of this block
      if (cypher_bk_block(s.bk, bk_l_, bk_r_, (size_t)n) != 0) ++bk_stand_.panik;
      bk_addiere(bk_l_, bk_r_, si, n, ein_l, ein_r, 0, 0);
    }
  }
  if (n_graphen > 0) bk_vorlauf_alle(graphen, n_graphen, k, n0, n, ein_l, ein_r);
  if (werk_) bk_tails(n, ein_l, ein_r);
  {  // Rack W2-C: a pad hit that was due and found no kit stream (the stream changed its place after the hit was queued) is dropped
    int w = 0;
    for (int i = 0; i < n_pad_; ++i)
      if (pad_ev_[i].smp >= n0 + n) pad_ev_[w++] = pad_ev_[i];
    n_pad_ = w;
  }
  retire_pruefen(n);   // rack W1-A: kits retired by a swap that no voice reads any more go back (alt_frei)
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
    ctl_bk(s, e, on - von);   // instrument controls at the event's sample, before its note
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
  const bool darf = !x.late && werk_->waits_for_callback(p, n0, n, rest_) && werk_->reserve(p, x.bk);
  const Abholung h = werk_->abholen(p, n0, n, rest_);
  const auto end = [&] {   // the ring-out is over; a block of which more parts were to come frees its slot
    werk_->release(p);
    bk_zur_freigabe(x.bk);
    x = BkAus{};
  };
  if (h == Abholung::VERSPAETET) {
    ++bk_stand_.verspaetet;
    bk_fade_[p].missing();
    if (werk_->cancel(p)) end();   // no thread has started it: the ring-out ends here
    else x.late = true;   // Stille, der Faden besitzt den Graphen noch
    return;
  }
  if (x.late) { end(); return; }   // it was silent already: released without another block
  if (h != Abholung::GUELTIG) {   // verworfen oder leer: selbst rechnen, if the callback has the time, else the ring-out ends here
    if (!darf) { bk_fade_[p].missing(); end(); return; }
    bk_takt(x.bk, k, n0);   // wave 26 C1: with the tempo of this block
    werk_->anlauf(p, x.bk, n);
  }
  bk_play(p, werk_->l(p), werk_->r(p), n, ein_l, ein_r, x.pos, ERZ_AUSKLANG);
  x.pos += n;
  if (x.pos >= ERZ_AUSKLANG) { end(); return; }
  if (ahead_ == 0) return;
  bk_takt(x.bk, k, n0 + n);   // wave 26 C1: the thread computes the next block, the handle is still ours until auftrag
  werk_->auftrag(p, x.bk, n0 + n, ahead_);
}

// All graph streams of the werk, the one that has been silent most lately first. A stream without a finished block (first
// block of a new graph, or a thread was late) asks for the callback's time in that order. Those the callback computes come
// last, so no thread waits for the callback for the jobs of the others; the jobs of the others wake the threads together, so
// they choose among all of them. No allocation.
void Erzeuger::bk_vorlauf_alle(int* stroeme, int anzahl, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r) {
  for (int i = 1; i < anzahl; ++i) {   // stable insertion sort, the most owed first
    const int si = stroeme[i];
    int j = i;
    for (; j > 0 && werk_->owed(stroeme[j - 1]) < werk_->owed(si); --j) stroeme[j] = stroeme[j - 1];
    stroeme[j] = si;
  }
  bool darf[ERZ_STROEME];
  for (int i = 0; i < anzahl; ++i)
    darf[i] = werk_->waits_for_callback(stroeme[i], n0, n, rest_) && werk_->reserve(stroeme[i], st_[stroeme[i]].bk);
  werk_->hold_jobs();
  for (const bool rechnet : {false, true}) {
    if (rechnet) werk_->post_jobs();
    for (int i = 0; i < anzahl; ++i)
      if (darf[i] == rechnet) bk_vorlauf(st_[stroeme[i]], stroeme[i], k, n0, n, ein_l, ein_r, rechnet);
  }
}

// Baukasten S3b: Graph-Strom mit Werk, Platz a (D1, D4, D5). Abholen, was ein Faden für diesen Block gerechnet hat (sonst
// selbst rechnen, if darf), dann ggf. wechseln, dann Noten für den nächsten Block und Auftrag.
void Erzeuger::bk_vorlauf(Strom& s, int a, const Karte& k, int64_t n0, int n, float* const* ein_l, float* const* ein_r, bool darf) {
  Abholung h = werk_->abholen(a, n0, n, rest_);
  // A graph that is leaving need not be computed any more: a job no thread has started is taken back, the swap does not wait.
  if (h == Abholung::VERSPAETET && s.bk_neu_gesetzt && ahead_ > 0 && werk_->cancel(a)) h = Abholung::VERWORFEN;
  if (h == Abholung::VERSPAETET) {  // D4: Stille, Noten bleiben liegen
    ++bk_stand_.verspaetet;
    ++bk_silent_[a];
    bk_fade_[a].missing();
    // A job no thread has started was for a block that is over now: hand it out again for the next one, so that what a
    // thread computes is heard. Its notes are in the handle already, those of this window stay queued. A job a thread has
    // started stays with the thread; so does a waiting one while parts of the cycle follow, which may still compute it.
    if (ahead_ > 0 && werk_->cancel(a)) {
      bk_regler_melden(s.bk, a);
      bk_takt(s.bk, k, n0 + n);
      werk_->auftrag(a, s.bk, n0 + n, ahead_);
    }
    return;
  }
  // S5r K12: ab hier ist der Platz a frei (VERSPAETET kehrte oben zurück), vor anlauf, bk_noten und auftrag
  bk_regler_melden(s.bk, a);
  // D6: wechseln, wenn ein neuer wartet und der Ausklang-Platz frei ist (der aktive ist es nach dem Abholen)
  const bool wechsle = s.bk_neu_gesetzt && ahead_ > 0 && !bk_aus_[a].bk && werk_->frei(ERZ_STROEME + a);   // in the last part of a cycle
  bool da = h == Abholung::GUELTIG;
  if (!da && darf) {  // D5 Anlauf: dieses Fenster selbst; wartet ein Wechsel, bekommt der alte keine Noten (m11)
    if (!s.bk_neu_gesetzt) bk_noten(s, k, n0, n0 + n);
    bk_takt(s.bk, k, n0);   // wave 26 C1: the block the callback computes itself
    werk_->anlauf(a, s.bk, n);
    da = true;
  }
  // No time for it: silent, the notes of this window go to the start of the next job. An empty slot is a graph that has just
  // been loaded and is not counted.
  if (!da && h != Abholung::LEER) ++bk_silent_[a];
  if (!da && (h != Abholung::LEER || bk_fade_[a].sounding())) bk_fade_[a].missing();
  const int rampe = da ? n : ERZ_AUSKLANG;   // a graph that is silent already needs no ramp
  if (da) bk_play(a, werk_->l(a), werk_->r(a), n, ein_l, ein_r, 0, wechsle ? ERZ_AUSKLANG : 0);
  if (wechsle) {  // der alte klingt im Ausklang-Platz weiter, seine offenen Noten verfallen (wie S3a)
    int w = 0;
    for (int i = 0; i < s.n_offen; ++i) if (s.offen[i].port != 0) s.offen[w++] = s.offen[i];
    s.n_offen = w;
    if (rampe >= ERZ_AUSKLANG) {
      bk_zur_freigabe(s.bk);
      BkFade& f = bk_fade_[a];   // the old graph is done (a fade-out that runs goes on); the new one starts as itself
      f.last_l = f.last_r = 0.0f;
      f.in = ERZ_DECLICK;
      f.muted = false;
    }
    else {
      bk_fade_[ERZ_STROEME + a] = bk_fade_[a];   // the declick state leaves with the graph
      bk_fade_[a] = BkFade{};
      bk_aus_[a] = BkAus{s.bk, a, rampe};
      if (ahead_ > 0) {
        bk_takt(s.bk, k, n0 + n);   // wave 26 C1
        werk_->auftrag(ERZ_STROEME + a, s.bk, n0 + n, ahead_);
      }
    }
    bk_wechsel(s, s.bk_neu);
    if (!s.bk) return;  // Graph ab: der Strom spielt ab dem nächsten Block Kit oder MIDI
    bk_regler_melden(s.bk, a);  // S5r D5: der neue Graph bekommt die Werte, bevor er Noten und Auftrag bekommt
  }
  if (s.bk_neu_gesetzt) return;  // ein Wechsel wartet (Ausklang-Platz besetzt): keine Noten an den alten (m11)
  if (ahead_ == 0) return;   // the rest of this cycle comes first
  bk_noten(s, k, n0 + n, n0 + n + ahead_);
  bk_takt(s.bk, k, n0 + n);   // wave 26 C1: the beat of the first sample of the lead block
  werk_->auftrag(a, s.bk, n0 + n, ahead_);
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
  if (!s.bk && s.midi_port == 0 && s.kit && s.gesetzt) {   // Rack W2-C: a kit stream plays a key as a pad hit (velocity vel / 127, at the key's sample); the key-off is ignored
    bend_neu_ = -1;   // no pitch wheel, no mod wheel
    mod_neu_ = -1;
    const int si = static_cast<int>(&s - st_);
    int i = 0;
    for (; i < n_tev_ && tev_[i].smp < bis; ++i)
      if (tev_[i].an) pad_einreihen(si, tev_[i].note, static_cast<float>(tev_[i].vel) / 127.0f, std::max(tev_[i].smp, von));
    if (i > 0) {
      std::memmove(tev_, tev_ + i, sizeof(TastenEv) * static_cast<size_t>(n_tev_ - i));
      n_tev_ -= i;
    }
    tz_aus_[0] = tz_aus_[1] = 0;
    return;
  }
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
    s.n_cc = 0;
    s.gesendet_bis = -HUGE_VAL;  // Prüfung R3: Beats der alten Zeitachse gelten nicht mehr
    for (int i = 0; i < s.n_offen; ++i) s.offen[i].aus = INT64_MIN;  // Offs gehen im nächsten block() hinaus
  }
  // Task N2: the stamps of the keys waiting for their sample belong to the old axis: they play at the start of the next block. Held keys stay held (the hands did not move).
  for (int i = 0; i < n_tev_; ++i) tev_[i].smp = INT64_MIN;
  for (int i = 0; i < n_pad_; ++i) pad_ev_[i].smp = PAD_SOFORT;   // Rack W2-C: the same for pad hits waiting for their sample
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
