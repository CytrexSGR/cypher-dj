"""The socket side of the host control protocol (host_control.py): one JSON line in, one answer out. Needs no Carla."""
import json
import select
import socket
import time


class Zeilenserver:
    """Non-blocking line server for the host loop: one JSON line in, one answer out. Reads from every connection through the
    same select as accept, so a client that connects and stays silent (or aborts mid-line) never stalls the main loop and
    its heartbeat. A connection that has not completed a line within LEERLAUF seconds is dropped."""

    LEERLAUF = 2.0
    MAX_ZEILE = 32 << 20  # a Surge patch with embedded wavetables is several MiB as one JSON line

    def __init__(self, srv):
        self.srv = srv
        self.clients = {}  # conn -> [bytearray buffer, time of last data]

    def bediene(self, timeout: float, fn) -> None:
        """Wait up to timeout for socket activity and serve it. fn(line: bytes) -> dict is the answer sent back."""
        try:
            lesbar, _, _ = select.select([self.srv, *self.clients], [], [], timeout)
        except InterruptedError:
            return
        jetzt = time.monotonic()
        for c in lesbar:
            if c is self.srv:
                try:
                    conn, _ = self.srv.accept()
                except BlockingIOError:
                    continue
                conn.setblocking(False)
                self.clients[conn] = [bytearray(), jetzt]
                continue
            try:
                daten = c.recv(65536)
            except BlockingIOError:
                continue
            except OSError:
                daten = b""
            puffer = self.clients[c]
            if not daten:  # closed (possibly mid-line): drop
                self._zu(c)
                continue
            puffer[0] += daten
            puffer[1] = jetzt
            ganz = b"\n" in daten  # only the new chunk can bring the end: the buffer is not searched again for every chunk
            if ganz or len(puffer[0]) >= self.MAX_ZEILE:
                try:
                    antwort = fn(bytes(puffer[0].split(b"\n", 1)[0])) if ganz else {"ok": False, "fehler": "zeile_zu_lang"}
                except Exception as e:
                    antwort = {"ok": False, "fehler": f"{type(e).__name__}: {e}"}
                try:
                    c.settimeout(0.5)
                    c.sendall((json.dumps(antwort, ensure_ascii=False) + "\n").encode())
                except OSError:
                    pass
                self._zu(c)
        for c, (_, t) in list(self.clients.items()):
            if jetzt - t > self.LEERLAUF:
                self._zu(c)

    def _zu(self, c) -> None:
        self.clients.pop(c, None)
        try:
            c.close()
        except OSError:
            pass


def sende(sock_pfad: str, befehl: dict, timeout: float = 10.0) -> dict:
    """Client-Seite desselben Protokolls (djk-klang, tonprobe)."""
    s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    s.settimeout(timeout)
    try:
        s.connect(sock_pfad)
        s.sendall((json.dumps(befehl) + "\n").encode())
        daten = b""
        while not daten.endswith(b"\n"):
            t = s.recv(1 << 20)
            if not t:
                break
            daten += t
    finally:
        s.close()
    return json.loads(daten)
