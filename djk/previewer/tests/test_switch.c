/* /v/switch of the previewer: the running loop moves to another section of the same length at the same place inside the loop, crossfaded,
 * without a step in the signal; a loop wrap inside that fade stays closed. The callback and the OSC reader of previewer.c are driven directly,
 * the JACK functions are stubs: no server, no sound. */
#define main vorhoerer_main
#include "../src/previewer.c"
#undef main
#include <assert.h>

/* ---------- JACK stubs ---------- */
static float port_buffer[2][4096];
void* jack_port_get_buffer(jack_port_t* p, jack_nframes_t n) { (void)n; return port_buffer[p == aus[0] ? 0 : 1]; }
jack_nframes_t jack_last_frame_time(const jack_client_t* c) { (void)c; return 0; }
int jack_get_cycle_times(const jack_client_t* c, jack_nframes_t* f, jack_time_t* u, jack_time_t* n, float* p) { (void)c; (void)f; (void)u; (void)n; (void)p; return 1; }
jack_time_t jack_get_time(void) { return 0; }
jack_client_t* jack_client_open(const char* n, jack_options_t o, jack_status_t* s, ...) { (void)n; (void)o; (void)s; return NULL; }
int jack_client_close(jack_client_t* c) { (void)c; return 0; }
char* jack_get_client_name(jack_client_t* c) { (void)c; return NULL; }
jack_nframes_t jack_get_sample_rate(jack_client_t* c) { (void)c; return 48000; }
jack_port_t* jack_port_register(jack_client_t* c, const char* n, const char* t, unsigned long f, unsigned long b) { (void)c; (void)n; (void)t; (void)f; (void)b; return NULL; }
const char* jack_port_name(const jack_port_t* p) { (void)p; return ""; }
int jack_set_process_callback(jack_client_t* c, JackProcessCallback f, void* a) { (void)c; (void)f; (void)a; return 0; }
int jack_set_xrun_callback(jack_client_t* c, JackXRunCallback f, void* a) { (void)c; (void)f; (void)a; return 0; }
void jack_on_shutdown(jack_client_t* c, JackShutdownCallback f, void* a) { (void)c; (void)f; (void)a; }
int jack_activate(jack_client_t* c) { (void)c; return 0; }
int jack_deactivate(jack_client_t* c) { (void)c; return 0; }
int jack_connect(jack_client_t* c, const char* a, const char* b) { (void)c; (void)a; (void)b; return 0; }

/* ---------- a file of two sections, each followed by a guard that continues it ---------- */
#define LOOP 4800
#define GUARD 2048
#define B_START (LOOP + GUARD)
#define FRAMES (2 * B_START)
static float samples[2 * FRAMES];
/* section A: a slow ramp up from +0.2; section B: a slow ramp up from -0.6. Both loop with a period of LOOP frames. */
static float a_value(uint64_t i) { return 0.2f + 0.2f * (float)(i % LOOP) / LOOP; }
static float b_value(uint64_t i) { return -0.6f + 0.2f * (float)(i % LOOP) / LOOP; }

static float out[8 * LOOP];
static int n_out;
static void run_cycles(int cycles) {
  for (int z = 0; z < cycles; z++) {
    assert(process(256, NULL) == 0);
    memcpy(out + n_out, port_buffer[0], 256 * sizeof(float));
    n_out += 256;
  }
}

static void send_two(const char* address, double a, double b) {
  v_osc_puffer p;
  v_osc_neu(&p, address, ",dd");
  v_anh_d(&p, a);
  v_anh_d(&p, b);
  struct sockaddr_in from = {0};
  empfangen(-1, p.b, p.n, &from);
}

int main(void) {
  rate = 48000;
  aus[0] = (jack_port_t*)1;
  aus[1] = (jack_port_t*)2;
  for (uint64_t i = 0; i < FRAMES; i++) samples[2 * i] = samples[2 * i + 1] = i < B_START ? a_value(i) : b_value(i - B_START);
  static spur track;
  track.d = samples;
  track.n = FRAMES;
  akt = &track;
  send_two("/v/loop", 0.0, LOOP / 48000.0);
  senden(B_PLAY, 0, 0);
  run_cycles(4); /* 1024 frames of A */
  assert(spielt && pos == 1024 && fabsf(out[1023] - a_value(1023)) < 1e-6f);

  /* switch to B: same place in the loop, a fade of SWITCH_BLEND samples, then exactly B */
  send_two("/v/switch", B_START / 48000.0, (B_START + LOOP) / 48000.0);
  run_cycles(4);
  assert(la == B_START && lb == B_START + LOOP && pos == B_START + 2048);
  for (int i = 1024; i < 1024 + SWITCH_BLEND; i++) {
    const float g = (float)(i - 1024 + 1) / (SWITCH_BLEND + 1); /* weight of the new side */
    assert(fabsf(out[i] - (a_value(i) * (1.0f - g) + b_value(i) * g)) < 1e-5f);
  }
  for (int i = 1024 + SWITCH_BLEND; i < 2048; i++) assert(fabsf(out[i] - b_value(i)) < 1e-6f);

  /* switch back shortly before the end of the loop: the wrap falls inside the fade and must not break it */
  run_cycles(10); /* frame 4608 of the loop, 192 before its end */
  assert(pos == B_START + 4608);
  send_two("/v/switch", 0.0, LOOP / 48000.0);
  run_cycles(4);
  assert(la == 0 && lb == LOOP && pos == 4608 + 1024 - LOOP);
  for (int i = 4608; i < 4608 + SWITCH_BLEND; i++) {
    const float g = (float)(i - 4608 + 1) / (SWITCH_BLEND + 1);
    const uint64_t in = (uint64_t)i % LOOP;
    /* the old side reads on into its guard (its own start), the new side wraps: both stay continuous */
    assert(fabsf(out[i] - (b_value(in) * (1.0f - g) + a_value(in) * g)) < 1e-5f);
  }

  /* nowhere in all of it is there a step beyond the test signal's own loop jump (0.2) and the slope of a fade: the switches add none */
  for (int i = 1; i < n_out; i++) {
    const float d = fabsf(out[i] - out[i - 1]);
    assert(d < (i % LOOP == 0 ? 0.21f : 0.005f));
  }

  /* a section outside the file is ignored */
  send_two("/v/switch", 0.0, (FRAMES + 100) / 48000.0);
  run_cycles(1);
  assert(la == 0 && lb == LOOP);
  printf("switch: ok\n");
  return 0;
}
