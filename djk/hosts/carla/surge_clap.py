"""Offline CLAP host for Surge XT (presets with a Surge state): loads the plugin, loads a patch (clap.state), plays notes with
sample offsets under a transport with tempo and returns the two channels of the first output port. No JACK, no audio device, no
window, standard library only (ctypes; ABI as in clap 1.2). Surge reads its data folder and writes its user folder below $HOME,
so the caller sets a private HOME before the plugin is loaded (surge_render.py)."""
import ctypes as C
from array import array

u32, u16, i32, i16, i64, u64, f64, b = C.c_uint32, C.c_uint16, C.c_int32, C.c_int16, C.c_int64, C.c_uint64, C.c_double, C.c_bool
P, S = C.c_void_p, C.c_char_p
FN = C.CFUNCTYPE

SETTLE_FRAMES = 12000   # processed after a state load before anything is played: Surge applies parts of a patch in the audio callback


class Ver(C.Structure): _fields_ = [("major", u32), ("minor", u32), ("revision", u32)]


class Entry(C.Structure):
    _fields_ = [("v", Ver), ("init", FN(b, S)), ("deinit", FN(None)), ("get_factory", FN(P, S))]


class Desc(C.Structure):
    _fields_ = [("v", Ver), ("id", S), ("name", S), ("vendor", S), ("url", S), ("manual", S), ("support", S),
                ("version", S), ("description", S), ("features", P)]


class Factory(C.Structure):
    _fields_ = [("count", FN(u32, P)), ("desc", FN(C.POINTER(Desc), P, u32)), ("create", FN(P, P, P, S))]


class Host(C.Structure):
    _fields_ = [("v", Ver), ("data", P), ("name", S), ("vendor", S), ("url", S), ("version", S),
                ("get_extension", FN(P, P, S)), ("request_restart", FN(None, P)), ("request_process", FN(None, P)),
                ("request_callback", FN(None, P))]


class ThreadCheck(C.Structure): _fields_ = [("main", FN(b, P)), ("audio", FN(b, P))]


class Plugin(C.Structure):
    _fields_ = [("desc", P), ("data", P), ("init", FN(b, P)), ("destroy", FN(None, P)), ("activate", FN(b, P, f64, u32, u32)),
                ("deactivate", FN(None, P)), ("start", FN(b, P)), ("stop", FN(None, P)), ("reset", FN(None, P)),
                ("process", FN(i32, P, P)), ("get_extension", FN(P, P, S)), ("on_main_thread", FN(None, P))]


class AudioBuffer(C.Structure):
    _fields_ = [("data32", C.POINTER(C.POINTER(C.c_float))), ("data64", P), ("channels", u32), ("latency", u32), ("constant_mask", u64)]


class Header(C.Structure): _fields_ = [("size", u32), ("time", u32), ("space", u16), ("type", u16), ("flags", u32)]


class NoteEvent(C.Structure):
    _fields_ = [("h", Header), ("note_id", i32), ("port", i16), ("channel", i16), ("key", i16), ("velocity", f64)]


class Transport(C.Structure):
    _fields_ = [("h", Header), ("flags", u32), ("pos_beats", i64), ("pos_seconds", i64), ("tempo", f64), ("tempo_inc", f64),
                ("loop_start_b", i64), ("loop_end_b", i64), ("loop_start_s", i64), ("loop_end_s", i64), ("bar_start", i64),
                ("bar_number", i32), ("tsig_num", u16), ("tsig_denom", u16)]


class InEvents(C.Structure): _fields_ = [("ctx", P), ("size", FN(u32, P)), ("get", FN(P, P, u32))]


class OutEvents(C.Structure): _fields_ = [("ctx", P), ("try_push", FN(b, P, P))]


class Process(C.Structure):
    _fields_ = [("steady_time", i64), ("frames", u32), ("transport", C.POINTER(Transport)), ("audio_in", C.POINTER(AudioBuffer)),
                ("audio_out", C.POINTER(AudioBuffer)), ("n_in", u32), ("n_out", u32), ("in_events", C.POINTER(InEvents)),
                ("out_events", C.POINTER(OutEvents))]


class PortInfo(C.Structure):
    _fields_ = [("id", u32), ("name", C.c_char * 256), ("flags", u32), ("channels", u32), ("port_type", S), ("in_place_pair", u32)]


class AudioPorts(C.Structure): _fields_ = [("count", FN(u32, P, b)), ("get", FN(b, P, u32, b, C.POINTER(PortInfo)))]


class IStream(C.Structure): _fields_ = [("ctx", P), ("read", FN(i64, P, P, u64))]


class OStream(C.Structure): _fields_ = [("ctx", P), ("write", FN(i64, P, P, u64))]


class State(C.Structure): _fields_ = [("save", FN(b, P, P)), ("load", FN(b, P, C.POINTER(IStream)))]


class Clap:
    def __init__(self, path: str, rate: int = 48000, block: int = 512):
        self.rate, self.block, self.want_callback = rate, block, False
        self.lib = C.CDLL(path)
        entry = Entry.in_dll(self.lib, "clap_entry")
        if not entry.init(path.encode()):
            raise RuntimeError("clap_entry.init failed")
        fac = C.cast(entry.get_factory(b"clap.plugin-factory"), C.POINTER(Factory)).contents
        d = fac.desc(C.addressof(fac), 0).contents
        yes = FN(b, P)(lambda h: True)
        self.tc = ThreadCheck(yes, yes)
        ext = FN(P, P, S)(lambda h, i: C.addressof(self.tc) if i == b"clap.thread-check" else None)
        nothing = FN(None, P)(lambda h: None)

        def callback(h):
            self.want_callback = True
        self.keep = [yes, ext, nothing, FN(None, P)(callback)]
        self.host = Host(Ver(1, 2, 0), None, b"cypherdj-render", b"cypherdj", b"", b"1", ext, nothing, nothing, self.keep[3])
        self.ptr = fac.create(C.addressof(fac), C.addressof(self.host), d.id)
        self.p = C.cast(self.ptr, C.POINTER(Plugin)).contents
        if not self.p.init(self.ptr):
            raise RuntimeError("plugin init failed")
        ports = C.cast(self.p.get_extension(self.ptr, b"clap.audio-ports"), C.POINTER(AudioPorts)).contents
        self.state = C.cast(self.p.get_extension(self.ptr, b"clap.state"), C.POINTER(State)).contents
        self.bufs = {}
        for is_in in (True, False):
            lst = []
            for i in range(ports.count(self.ptr, is_in)):
                info = PortInfo()
                ports.get(self.ptr, i, is_in, C.byref(info))
                data = [(C.c_float * block)() for _ in range(info.channels)]
                chans = (C.POINTER(C.c_float) * info.channels)(*[C.cast(x, C.POINTER(C.c_float)) for x in data])
                lst.append((data, chans, AudioBuffer(chans, None, info.channels, 0, 0)))
            self.bufs[is_in] = (lst, (AudioBuffer * len(lst))(*[x[2] for x in lst]) if lst else None)
        if not self.p.activate(self.ptr, rate, 1, block):
            raise RuntimeError("activate failed")
        if not self.p.start(self.ptr):
            raise RuntimeError("start_processing failed")
        self.events = []
        self.size_fn = FN(u32, P)(lambda ctx: len(self.events))
        self.get_fn = FN(P, P, u32)(lambda ctx, i: C.addressof(self.events[i]))
        self.push_fn = FN(b, P, P)(lambda ctx, e: True)
        self.ine = InEvents(None, self.size_fn, self.get_fn)
        self.oute = OutEvents(None, self.push_fn)
        self.pos = 0

    def _main(self):
        if self.want_callback:
            self.want_callback = False
            self.p.on_main_thread(self.ptr)

    def load(self, patch: bytes, tempo: float = 120.0) -> None:
        """A fresh start with this Surge patch (the bytes inside a .fxp): voices and tails of before are gone, the song position is 0."""
        self.p.reset(self.ptr)
        src, at = bytes(patch), [0]

        def read(ctx, buf, size):
            n = min(size, len(src) - at[0])
            if n:
                C.memmove(buf, src[at[0]:at[0] + n], n)
                at[0] += n
            return n
        fn = FN(i64, P, P, u64)(read)
        stream = IStream(None, fn)
        ok = self.state.load(self.ptr, C.byref(stream))
        self._main()
        if not ok:
            raise RuntimeError("Surge refused the patch")
        self.pos = 0
        self.process(SETTLE_FRAMES, tempo=tempo)
        self.pos = 0

    def save(self) -> bytes:
        """The patch as Surge would save it now (the bytes inside a .fxp), in this plugin's patch revision."""
        out = bytearray()

        def write(ctx, buf, size):
            out.extend(C.string_at(buf, size))
            return size
        fn = FN(i64, P, P, u64)(write)
        stream = OStream(None, fn)
        ok = self.state.save(self.ptr, C.addressof(stream))
        self._main()
        if not ok:
            raise RuntimeError("Surge did not hand out its patch")
        return bytes(out)

    def process(self, frames: int, notes=(), tempo: float = 120.0):
        """notes: (sample offset from the start of this call, 'on'|'off', key, velocity 0..1). Returns (left, right) as array('f')."""
        out = (array("f", bytes(4 * frames)), array("f", bytes(4 * frames)))
        notes = sorted(notes, key=lambda n: (n[0], n[1] != "off"))
        start, k = 0, 0
        ins, outs = self.bufs[True], self.bufs[False]
        while start < frames:
            n = min(self.block, frames - start)
            self.events = []
            while k < len(notes) and notes[k][0] < start + n:
                at, kind, key, vel = notes[k]
                self.events.append(NoteEvent(Header(C.sizeof(NoteEvent), max(0, at - start), 0, 0 if kind == "on" else 1, 0), -1, 0, 0, key, vel))
                k += 1
            seconds = self.pos / self.rate
            beats = seconds * tempo / 60.0
            tr = Transport(Header(C.sizeof(Transport), 0, 0, 9, 0), 1 | 2 | 4 | 8 | 16, int(beats * 2 ** 31), int(seconds * 2 ** 31),
                           tempo, 0.0, 0, 0, 0, 0, int(int(beats // 4) * 4 * 2 ** 31), int(beats // 4), 4, 4)
            pr = Process(self.pos, n, C.pointer(tr), C.cast(ins[1], C.POINTER(AudioBuffer)) if ins[1] is not None else None,
                         C.cast(outs[1], C.POINTER(AudioBuffer)), len(ins[0]), len(outs[0]), C.pointer(self.ine), C.pointer(self.oute))
            self.p.process(self.ptr, C.addressof(pr))
            self._main()
            data = outs[0][0][0]
            for c in range(2):
                buf = data[min(c, len(data) - 1)]
                out[c][start:start + n] = array("f", C.string_at(C.addressof(buf), 4 * n))
            start += n
            self.pos += n
        return out
