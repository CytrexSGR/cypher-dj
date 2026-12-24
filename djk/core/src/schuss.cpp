// Pad shots in the callback (rollslip task 16, spec 3.7). A shot is a short stereo piece of a version that sounds into the player source of its pad place
// (the player bound to place_of_pad(pad)) from a start sample. The net thread has read the file; the command carries the buffer. Here: the checks (range,
// late, tempo), the start at the exact sample inside the block, the I3b check for Cypher on an open pad, the 240-frame fade when a new shot
// replaces a sounding one, the receipts, and the way the buffer goes back to the net thread. No allocation, no lock, no disk.
#include <algorithm>
#include <cmath>
#include <cstring>

#include "cypherdj/core.h"
#include "cypherdj/schuss.h"

namespace cdj {

namespace sw = cypherdj::stellwerk;

namespace {

bool ist_cypher(const char* q) { return !std::strcmp(q, "cypher"); }
bool ist_andreas(const char* q) { return !std::strcmp(q, "andreas"); }

void kopiere(char* ziel, const char* quelle, size_t n) {
  size_t i = 0;
  if (quelle)
    for (; i + 1 < n && quelle[i]; ++i) ziel[i] = quelle[i];
  ziel[i] = '\0';
}

// A buffer waits here until the event ring has room for SCHUSS_FREI. (Full list: the buffer is lost; 16 waiting buffers cannot happen with 8 shots.)
void frei_merken(SchussWerk& w, SchussPuffer* p) noexcept {
  if (p && w.n_frei < SCHUSS_FREI_MAX) w.frei[w.n_frei++] = p;
}

}  // namespace

void SchussStimme::melde(const Lage& a, int64_t sample, Fertig& f) noexcept {
  f.id = a.id;
  kopiere(f.quelle, a.quelle, sizeof f.quelle);
  f.sample = sample;
  f.puffer = a.puffer;
}

int SchussStimme::starte(const Lage& neu, int64_t sample, Fertig* aus) noexcept {
  int n = 0;
  if (alt_.puffer) {   // a shot that still fades is cut: the third shot inside the fade
    melde(alt_, sample, aus[n++]);
    alt_ = Lage{};
  }
  if (jetzt_.puffer) {
    alt_ = jetzt_;
    alt_k_ = 0;
  }
  jetzt_ = neu;
  jetzt_.start = sample;
  jetzt_.pos = 0;
  return n;
}

int SchussStimme::render(int64_t s, float* l, float* r, int n, Fertig* aus) noexcept {
  int k = 0;
  if (alt_.puffer) {   // the replaced shot: linear fade g * (1 - j / 240) over frames j = 0 .. 239
    const int64_t rest = alt_.puffer->frames() - alt_.pos;
    const int zahl = static_cast<int>(std::min<int64_t>({static_cast<int64_t>(n), static_cast<int64_t>(SCHUSS_FADE - alt_k_), rest}));
    const float* d = alt_.puffer->daten.data() + 2 * alt_.pos;
    for (int i = 0; i < zahl; ++i) {
      const float g = alt_.gain * (1.0f - static_cast<float>(alt_k_ + i) / static_cast<float>(SCHUSS_FADE));
      l[i] += g * d[2 * i];
      r[i] += g * d[2 * i + 1];
    }
    alt_.pos += zahl;
    alt_k_ += zahl;
    if (alt_k_ >= SCHUSS_FADE || alt_.pos >= alt_.puffer->frames()) {
      melde(alt_, s + zahl, aus[k++]);
      alt_ = Lage{};
    }
  }
  if (jetzt_.puffer) {
    const int64_t rest = jetzt_.puffer->frames() - jetzt_.pos;
    const int zahl = static_cast<int>(std::min<int64_t>(n, rest));
    const float* d = jetzt_.puffer->daten.data() + 2 * jetzt_.pos;
    for (int i = 0; i < zahl; ++i) {
      l[i] += jetzt_.gain * d[2 * i];
      r[i] += jetzt_.gain * d[2 * i + 1];
    }
    jetzt_.pos += zahl;
    if (jetzt_.pos >= jetzt_.puffer->frames()) {
      melde(jetzt_, s + zahl, aus[k++]);
      jetzt_ = Lage{};
    }
  }
  return k;
}

int SchussStimme::kappen(int64_t sample, Fertig* aus) noexcept {
  int k = 0;
  if (jetzt_.puffer) melde(jetzt_, sample, aus[k++]);
  if (alt_.puffer) melde(alt_, sample, aus[k++]);
  jetzt_ = Lage{};
  alt_ = Lage{};
  return k;
}

// Command SCHUSS (callback thread, from the command ring). Every refusal gives the buffer back.
void Kern::schuss_einsortieren(const Befehl& c) {
  SchussWerk& w = schuss_;
  auto* puffer = const_cast<SchussPuffer*>(static_cast<const SchussPuffer*>(c.zeiger));
  const double beat0 = plan_.karte().beat_at(static_cast<double>(sample_));
  auto ab = [&](const char* grund) {
    quittung(c.id, c.quelle, 6, sample_, beat0, grund);
    frei_merken(w, puffer);
  };
  if (!puffer || puffer->frames() < 1 || puffer->frames() > SCHUSS_MAX_FRAMES) return ab("material_fehlt");
  if (c.deck < 1 || c.deck > SCHUSS_PADS || player_of_place(place_of_pad(c.deck)) == PULT_NO_PLAYER || (c.politik != 0 && c.politik != 1) || !(c.wert >= SCHUSS_DB_MIN && c.wert <= SCHUSS_DB_MAX) ||
      c.fassung < 1 || c.nr < 1 || !std::isfinite(c.ab_beat))
    return ab("ausserhalb_bereich");
  if (ist_cypher(c.quelle) && sw_->ki_gestoppt()) return ab("ki_gestoppt");
  int64_t s = std::llround(plan_.karte().sample_at(c.ab_beat));
  // the shot belongs to the version of the tempo at its start (the folder name): a clock that moved on since the net thread looked is a miss
  if (c.bpm_milli > 0 && std::llabs(std::llround(plan_.karte().bpm_at(static_cast<double>(s)) * 1000.0) - c.bpm_milli) > 1)
    return ab("material_fehlt");
  bool verspaetet = false;
  if (s < sample_) {   // late: politik 0 drops it, politik 1 starts it at the start of this block
    if (c.politik == 0) {
      quittung(c.id, c.quelle, 4, sample_, beat0, "zu_spaet");
      frei_merken(w, puffer);
      return;
    }
    s = sample_;
    verspaetet = true;
  }
  SchussAuftrag* platz = nullptr;
  for (SchussAuftrag& a : w.warte)
    if (!a.belegt) {
      platz = &a;
      break;
    }
  if (!platz) return ab("ausserhalb_bereich");   // eight shots wait already
  *platz = SchussAuftrag{};
  platz->belegt = true;
  platz->pad = c.deck - 1;
  platz->start = s;
  platz->seq = ++w.seq;
  platz->verspaetet = verspaetet;
  platz->schuss_nr = c.nr;
  platz->fassung = c.fassung;
  kopiere(platz->material_id, c.material_id, sizeof platz->material_id);
  platz->lage.puffer = puffer;
  platz->lage.gain = std::pow(10.0f, c.wert / 20.0f);
  platz->lage.id = c.id;
  kopiere(platz->lage.quelle, c.quelle, sizeof platz->lage.quelle);
  if (!verspaetet) quittung(c.id, c.quelle, 1, sample_, beat0);
}

// /k/set/neu: the time axis starts again. A waiting shot is dropped (7), a sounding one is cut (3); the buffers go back.
void Kern::schuss_set_neu() {
  SchussWerk& w = schuss_;
  const double beat0 = plan_.karte().beat_at(static_cast<double>(sample_));
  for (SchussAuftrag& a : w.warte)
    if (a.belegt) {
      quittung(a.lage.id, a.lage.quelle, 7, sample_, beat0, "abbruch");
      frei_merken(w, a.lage.puffer);
      a = SchussAuftrag{};
    }
  for (SchussStimme& st : w.stimme) {
    SchussStimme::Fertig fert[SchussStimme::FERTIG_MAX];
    const int n = st.kappen(sample_, fert);
    for (int i = 0; i < n; ++i) {
      quittung(fert[i].id, fert[i].quelle, 3, fert[i].sample, beat0);
      frei_merken(w, fert[i].puffer);
    }
  }
}

void Kern::schuesse_block(int64_t s0, int m) noexcept {
  SchussWerk& w = schuss_;
  for (int p = 0; p < SCHUSS_PADS; ++p) {
    const int player = player_of_place(place_of_pad(p + 1));   // binding: the player of this pad place (refused at intake when there is none)
    if (player == PULT_NO_PLAYER) continue;
    float* l = quell_.player_l[player - 1];
    float* r = quell_.player_r[player - 1];
    SchussStimme& st = w.stimme[p];
    auto fertig = [&](const SchussStimme::Fertig* f, int n) {
      for (int i = 0; i < n; ++i) {
        quittung(f[i].id, f[i].quelle, 3, f[i].sample, plan_.karte().beat_at(static_cast<double>(f[i].sample)));
        frei_merken(w, f[i].puffer);
      }
    };
    int off = 0;
    for (;;) {
      SchussAuftrag* nx = nullptr;   // the next shot of this pad that starts inside the block (equal samples: arrival order)
      for (SchussAuftrag& a : w.warte)
        if (a.belegt && a.pad == p && a.start < s0 + m && (!nx || a.start < nx->start || (a.start == nx->start && a.seq < nx->seq))) nx = &a;
      if (!nx && st.fertig()) break;
      const int bis = nx ? static_cast<int>(std::min<int64_t>(std::max<int64_t>(nx->start - s0, off), m)) : m;
      SchussStimme::Fertig fert[SchussStimme::FERTIG_MAX];
      if (bis > off) fertig(fert, st.render(s0 + off, l + off, r + off, bis - off, fert));
      off = bis;
      if (!nx) break;
      const int64_t start = s0 + off;
      SchussAuftrag a = *nx;
      *nx = SchussAuftrag{};
      const double beat = plan_.karte().beat_at(static_cast<double>(start));
      sw::Inhalt inhalt{};
      kopiere(inhalt.material_id, a.material_id, sizeof inhalt.material_id);
      inhalt.bpm_milli = static_cast<int32_t>(std::llround(plan_.karte().bpm_at(static_cast<double>(start)) * 1000.0));
      inhalt.fassung = a.fassung;
      inhalt.schuss_nr = a.schuss_nr;
      // I3b: every source but Andreas on an open pad needs a licence that names this very shot; a closed pad is the pre-listen
      if (!ist_andreas(a.lage.quelle) && deck_offen(player) && pruefer_i3_ && !pruefer_i3_->schuss_erlaubt(uhr_, p + 1, inhalt, start)) {
        quittung(a.lage.id, a.lage.quelle, 6, start, beat, "kein_hoerschein");
        frei_merken(w, a.lage.puffer);
        continue;
      }
      fertig(fert, st.starte(a.lage, start, fert));
      quittung(a.lage.id, a.lage.quelle, a.verspaetet ? 5 : 2, start, beat);
    }
  }
  int k = 0;   // buffers back to the net thread; what does not fit stays for the next block
  for (int i = 0; i < w.n_frei; ++i) {
    Ereignis e{};
    e.art = Ereignis::SCHUSS_FREI;
    e.status = 1;
    e.sample = s0;
    e.zeiger = w.frei[i];
    if (!ereignisse_->schiebe(e)) w.frei[k++] = w.frei[i];
  }
  w.n_frei = k;
}

}  // namespace cdj
