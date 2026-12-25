#!/usr/bin/env python3
"""Start of the voice player cypherdj-stimme: a clip left waiting by an earlier player is not played by the new one.

Call: test_voice_start.py <cypherdj-stimme>. Runs on test instance i with no JACK server named; the folder is tidied before JACK is opened,
and a player that does reach a server is ended as soon as the folder has been looked at.
"""
import os
import subprocess
import sys
import time

FOLDER = "/dev/shm/cypherdj-i/stimme"


def main():
    os.makedirs(FOLDER, mode=0o700, exist_ok=True)
    waiting = os.path.join(FOLDER, "1.f32")
    played = os.path.join(FOLDER, "0.f32.gespielt")
    for path in (waiting, played):
        with open(path, "wb") as f:
            f.write(bytes(8 * 480))
    env = dict(os.environ, CYPHERDJ_INSTANZ="i", JACK_DEFAULT_SERVER="test-none", PIPEWIRE_REMOTE="test-none")
    player = subprocess.Popen([sys.argv[1], "--eingang", "4", "--ohne-verbinden"], env=env)
    try:
        end = time.monotonic() + 10
        while time.monotonic() < end and player.poll() is None and os.path.exists(waiting):
            time.sleep(0.02)
        left = [p for p in (waiting, played) if os.path.exists(p)]
    finally:
        if player.poll() is None:
            player.kill()
        player.wait()
    for path in (waiting, played):
        if os.path.exists(path):
            os.unlink(path)
    assert not left, f"left for the new player: {left}"


if __name__ == "__main__":
    main()
