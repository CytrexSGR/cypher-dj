/* The sound server goes away (PipeWire restart): JACK calls the shutdown callback and never calls process() again. The previewer must end then, so
 * the page starts a fresh one; a process that stays answers OSC and reports files as loaded while nothing can be heard. main() of previewer.c runs in
 * a child process, the JACK functions are stubs: no server, no sound. */
#define main vorhoerer_main
#include "../src/previewer.c"
#undef main
#include <assert.h>

/* ---------- JACK stubs ---------- */
static JackShutdownCallback on_shutdown_cb;
static void* on_shutdown_arg;
static void* server_goes(void* a) {
  (void)a;
  usleep(200000);
  if (on_shutdown_cb) on_shutdown_cb(on_shutdown_arg);
  return NULL;
}
void jack_on_shutdown(jack_client_t* c, JackShutdownCallback f, void* a) { (void)c; on_shutdown_cb = f; on_shutdown_arg = a; }
void* jack_port_get_buffer(jack_port_t* p, jack_nframes_t n) { (void)p; (void)n; return NULL; }
jack_nframes_t jack_last_frame_time(const jack_client_t* c) { (void)c; return 0; }
int jack_get_cycle_times(const jack_client_t* c, jack_nframes_t* f, jack_time_t* u, jack_time_t* n, float* p) { (void)c; (void)f; (void)u; (void)n; (void)p; return 1; }
jack_time_t jack_get_time(void) { return 0; }
jack_client_t* jack_client_open(const char* n, jack_options_t o, jack_status_t* s, ...) { (void)n; (void)o; (void)s; return (jack_client_t*)1; }
int jack_client_close(jack_client_t* c) { (void)c; return 0; }
char* jack_get_client_name(jack_client_t* c) { (void)c; static char name[] = "stub"; return name; }
jack_nframes_t jack_get_sample_rate(jack_client_t* c) { (void)c; return 48000; }
jack_port_t* jack_port_register(jack_client_t* c, const char* n, const char* t, unsigned long f, unsigned long b) { (void)c; (void)n; (void)t; (void)f; (void)b; return (jack_port_t*)1; }
const char* jack_port_name(const jack_port_t* p) { (void)p; return "stub:aus"; }
int jack_set_process_callback(jack_client_t* c, JackProcessCallback f, void* a) { (void)c; (void)f; (void)a; return 0; }
int jack_set_xrun_callback(jack_client_t* c, JackXRunCallback f, void* a) { (void)c; (void)f; (void)a; return 0; }
int jack_activate(jack_client_t* c) {
  (void)c;
  pthread_t t;
  pthread_create(&t, NULL, server_goes, NULL);
  return 0;
}
int jack_deactivate(jack_client_t* c) { (void)c; return 0; }
int jack_connect(jack_client_t* c, const char* a, const char* b) { (void)c; (void)a; (void)b; return 0; }

int main(void) {
  char port[16];
  snprintf(port, sizeof port, "%d", 20000 + (int)(getpid() % 20000));
  const pid_t child = fork();
  assert(child >= 0);
  if (child == 0) {
    char* argv[] = {"cypherdj-vorhoerer", "--port", port, NULL};
    _exit(vorhoerer_main(3, argv));
  }
  int status = 0;
  pid_t done = 0;
  for (int i = 0; i < 250 && done == 0; i++) {
    usleep(20000);
    done = waitpid(child, &status, WNOHANG);
  }
  if (done == 0) {
    kill(child, SIGKILL);
    waitpid(child, &status, 0);
    fprintf(stderr, "test_shutdown: FAILED, the previewer lives on after the server is gone\n");
    return 1;
  }
  assert(WIFEXITED(status) && WEXITSTATUS(status) == 1);
  printf("test_shutdown: ok\n");
  return 0;
}
