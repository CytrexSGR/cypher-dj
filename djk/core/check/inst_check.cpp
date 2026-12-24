// Fake instrument "cypherdj-pruef-inst" (plan 2026-12-23 inputs and instruments, slices 3 and 4): a JACK client with a MIDI input and an audio output that
// behaves like a drum machine synced by MIDI clock. After Start it clicks on every 24th tick (the beats), after a note on once, each click <delay> frames
// after the event; Stop ends it. It logs every MIDI byte and every click with its JACK frame time, and the onsets on its tap input (the studio's master,
// connected with --tap), so sync and ALIGN can be checked end to end. Measurement only.
//   cypherdj-pruef-inst <delay frames> [--tap <jack port>] [--seconds S]
// stdout: "ready <midi port> <audio port> <tap port>", then "midi <frame> <status hex>" (every byte but the clock), "tick <frame> <n>" for the beat ticks,
// "click <frame>", "tap <frame> <peak>". Runs S seconds (default 60) or until stdin closes.
#include <jack/jack.h>
#include <jack/midiport.h>
#include <jack/ringbuffer.h>

#include <atomic>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <poll.h>
#include <unistd.h>

namespace {
struct Line { char kind; int value; uint64_t frame; float peak; };
jack_client_t* g_c = nullptr;
jack_port_t *g_midi = nullptr, *g_out = nullptr, *g_tap = nullptr;
jack_ringbuffer_t* g_log = nullptr;
int g_delay = 0;
constexpr int PENDING = 64, CLICK = 32;
uint64_t g_due[PENDING];   // frames at which a click starts (process thread)
int g_n_due = 0, g_left = 0;
bool g_running = false;
uint64_t g_ticks = 0, g_quiet_until = 0;
std::atomic<int> g_lost{0};

void log_line(char kind, int value, uint64_t frame, float peak = 0.0f) {
  const Line l{kind, value, frame, peak};
  if (jack_ringbuffer_write_space(g_log) < sizeof l) g_lost.fetch_add(1);
  else jack_ringbuffer_write(g_log, reinterpret_cast<const char*>(&l), sizeof l);
}

int process(jack_nframes_t n, void*) {
  const uint64_t start = jack_last_frame_time(g_c);
  void* in = jack_port_get_buffer(g_midi, n);
  float* out = static_cast<float*>(jack_port_get_buffer(g_out, n));
  const float* tap = static_cast<const float*>(jack_port_get_buffer(g_tap, n));
  const uint32_t events = jack_midi_get_event_count(in);
  for (uint32_t i = 0; i < events; ++i) {
    jack_midi_event_t e;
    if (jack_midi_event_get(&e, in, i) != 0 || e.size < 1) continue;
    const uint64_t at = start + e.time;
    const unsigned char s = e.buffer[0];
    bool click = false;
    if (s == 0xF8) {
      if (g_running && g_ticks % 24 == 0) { click = true; log_line('t', static_cast<int>(g_ticks), at); }
      ++g_ticks;
    } else {
      log_line('m', s, at);
      if (s == 0xFA) { g_running = true; g_ticks = 0; }
      else if (s == 0xFC) g_running = false;
      else if ((s & 0xF0) == 0x90 && e.size >= 3 && e.buffer[2] > 0) click = true;
    }
    if (click && g_n_due < PENDING) g_due[g_n_due++] = at + static_cast<uint64_t>(g_delay);
  }
  std::memset(out, 0, n * sizeof(float));
  for (jack_nframes_t t = 0; t < n; ++t) {
    for (int d = 0; d < g_n_due; ++d)
      if (g_due[d] == start + t) { g_left = CLICK; log_line('c', 0, start + t); g_due[d] = g_due[--g_n_due]; --d; }
    if (g_left > 0) { out[t] = 0.8f; --g_left; }
    const float v = std::fabs(tap[t]);
    if (v > 0.05f && start + t >= g_quiet_until) { log_line('a', 0, start + t, v); g_quiet_until = start + t + 4800; }   // one line per onset
  }
  return 0;
}

void drain() {
  Line l;
  while (jack_ringbuffer_read_space(g_log) >= sizeof l) {
    jack_ringbuffer_read(g_log, reinterpret_cast<char*>(&l), sizeof l);
    const unsigned long long f = l.frame;
    if (l.kind == 'm') std::printf("midi %llu %02x\n", f, l.value);
    else if (l.kind == 't') std::printf("tick %llu %d\n", f, l.value);
    else if (l.kind == 'c') std::printf("click %llu\n", f);
    else std::printf("tap %llu %.3f\n", f, l.peak);
  }
  std::fflush(stdout);
}
}  // namespace

int main(int argc, char** argv) {
  if (argc < 2) { std::fprintf(stderr, "usage: cypherdj-pruef-inst <delay frames> [--tap <jack port>] [--seconds S]\n"); return 2; }
  g_delay = std::atoi(argv[1]);
  const char* tap = nullptr;
  double seconds = 60.0;
  for (int i = 2; i + 1 < argc; i += 2) {
    if (!std::strcmp(argv[i], "--tap")) tap = argv[i + 1];
    else if (!std::strcmp(argv[i], "--seconds")) seconds = std::atof(argv[i + 1]);
  }
  g_c = jack_client_open("cypherdj-pruef-inst", JackNullOption, nullptr);
  if (!g_c) { std::fprintf(stderr, "no JACK server\n"); return 2; }
  g_log = jack_ringbuffer_create(1 << 20);
  g_midi = jack_port_register(g_c, "midi_in", JACK_DEFAULT_MIDI_TYPE, JackPortIsInput, 0);
  g_out = jack_port_register(g_c, "out", JACK_DEFAULT_AUDIO_TYPE, JackPortIsOutput, 0);
  g_tap = jack_port_register(g_c, "tap", JACK_DEFAULT_AUDIO_TYPE, JackPortIsInput, 0);
  jack_set_process_callback(g_c, process, nullptr);
  if (jack_activate(g_c) != 0) { std::fprintf(stderr, "jack_activate failed\n"); return 2; }
  if (tap && jack_connect(g_c, tap, jack_port_name(g_tap)) != 0) std::fprintf(stderr, "cannot connect the tap to %s\n", tap);
  std::printf("ready %s %s %s\n", jack_port_name(g_midi), jack_port_name(g_out), jack_port_name(g_tap));
  std::fflush(stdout);
  const int rounds = static_cast<int>(seconds * 10);
  for (int r = 0; r < rounds; ++r) {
    pollfd p{0, POLLIN, 0};
    if (poll(&p, 1, 100) > 0) { char b[64]; if (read(0, b, sizeof b) <= 0) break; }
    drain();
  }
  jack_deactivate(g_c);
  drain();
  if (g_lost.load()) std::printf("lost %d\n", g_lost.load());
  jack_client_close(g_c);
  return 0;
}
