"""Test helper: a tiny JACK MIDI source (libjack via ctypes, run it under pw-jack). Connects its output port to the given
input port, then reads lines `cc <controller> <value> [<channel 1..16>]` or `note <n> <vel> [<channel>]` from stdin and emits each as
one MIDI event (channel 1 unless given) in the next process cycle. Several events on one line, separated by `;`, go out together in the
SAME process cycle, in that order (`cc 74 0 ; note 60 100`); sections separated by `|` go out in consecutive cycles (`cc 74 0 | | note 60 100`:
the note two cycles after the CC; an empty section is an empty cycle). Answers `ok` per line on stdout. Ends at EOF of stdin."""
import ctypes
import sys
import threading

lib = ctypes.CDLL("libjack.so.0")
lib.jack_client_open.restype = ctypes.c_void_p
lib.jack_client_open.argtypes = [ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p]
lib.jack_port_register.restype = ctypes.c_void_p
lib.jack_port_register.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_ulong, ctypes.c_ulong]
lib.jack_port_get_buffer.restype = ctypes.c_void_p
lib.jack_port_get_buffer.argtypes = [ctypes.c_void_p, ctypes.c_uint32]
lib.jack_midi_clear_buffer.argtypes = [ctypes.c_void_p]
lib.jack_midi_event_write.argtypes = [ctypes.c_void_p, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_size_t]
lib.jack_set_process_callback.argtypes = [ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p]
lib.jack_activate.argtypes = [ctypes.c_void_p]
lib.jack_connect.argtypes = [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_char_p]
lib.jack_port_name.restype = ctypes.c_char_p
lib.jack_port_name.argtypes = [ctypes.c_void_p]
lib.jack_client_close.argtypes = [ctypes.c_void_p]

queue, lock = [], threading.Lock()  # queue: one list of raw events per process cycle
PROCESS = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_uint32, ctypes.c_void_p)


def main(name: str, ziel: str) -> int:
    client = lib.jack_client_open(name.encode(), 0x01, None)
    if not client:
        return 2
    port = lib.jack_port_register(client, b"out", b"8 bit raw midi", 0x2, 0)  # JackPortIsOutput

    def process(nframes, _arg):
        buf = lib.jack_port_get_buffer(port, nframes)
        lib.jack_midi_clear_buffer(buf)
        with lock:
            rohe = queue.pop(0) if queue else []
        for i, r in enumerate(rohe):  # one frame apart, in arrival order
            lib.jack_midi_event_write(buf, min(i, nframes - 1), r, len(r))
        return 0

    cb = PROCESS(process)
    lib.jack_set_process_callback(client, cb, None)
    if lib.jack_activate(client) or lib.jack_connect(client, lib.jack_port_name(port), ziel.encode()):
        lib.jack_client_close(client)
        return 3
    print("ok", flush=True)
    for zeile in sys.stdin:
        zyklen = []
        for abschnitt in zeile.split("|"):
            rohe = []
            for teil in abschnitt.split(";"):
                w = teil.split()
                if not w:
                    continue
                kanal = (int(w[3]) - 1) & 0x0F if len(w) > 3 else 0
                if w[0] == "cc":
                    rohe.append(bytes([0xB0 | kanal, int(w[1]), int(w[2])]))
                elif w[0] == "note":
                    rohe.append(bytes([(0x90 if int(w[2]) else 0x80) | kanal, int(w[1]), int(w[2])]))
            zyklen.append(rohe)
        if not any(zyklen):
            continue
        with lock:  # one lock hold: a line is never split by the process callback; the sections go out in consecutive cycles
            queue.extend(zyklen)
        print("ok", flush=True)
    lib.jack_client_close(client)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
