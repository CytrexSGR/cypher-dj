"""Test helper: a private Surge XT host as instrument_host.py builds it (same engine options, same Steuerung with the CC table), that reads back what
Carla itself holds. Run under pw-jack: `carla_innenwerte.py <client name> <lv2 path>`. Prints `ok` when the engine runs and the CC table is
mapped, then answers every stdin line `dump` with one JSON line {"intern": {name: value}, "param": {index: value}}: the seven internal Carla
parameters (active, dry/wet, volume, balance left/right, panning, control channel) and the current value of every Surge parameter of
surge_bereiche.json. A CC that Carla treats as its own (volume, balance, ...) moves an internal value, a mapped CC moves exactly one `param`."""
import json
import os
import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, "/usr/share/carla")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import select  # noqa: E402

from carla_backend import (BINARY_NATIVE, ENGINE_OPTION_OSC_ENABLED, ENGINE_OPTION_PATH_BINARIES, ENGINE_OPTION_PATH_RESOURCES,  # noqa: E402
                           ENGINE_OPTION_PLUGIN_PATH, ENGINE_OPTION_PREFER_PLUGIN_BRIDGES, ENGINE_OPTION_PROCESS_MODE,
                           ENGINE_OPTION_TRANSPORT_MODE, ENGINE_PROCESS_MODE_CONTINUOUS_RACK, ENGINE_TRANSPORT_MODE_INTERNAL,
                           PARAMETER_ACTIVE, PARAMETER_BALANCE_LEFT, PARAMETER_BALANCE_RIGHT, PARAMETER_CTRL_CHANNEL, PARAMETER_DRYWET,
                           PARAMETER_PANNING, PARAMETER_VOLUME, PLUGIN_LV2, PLUGIN_OPTION_SEND_ALL_SOUND_OFF, CarlaHostDLL)
from host_control import Steuerung  # noqa: E402

SURGE = "https://surge-synthesizer.github.io/lv2/surge-xt"
INTERN = {"active": PARAMETER_ACTIVE, "drywet": PARAMETER_DRYWET, "volume": PARAMETER_VOLUME, "balance_left": PARAMETER_BALANCE_LEFT,
          "balance_right": PARAMETER_BALANCE_RIGHT, "panning": PARAMETER_PANNING, "ctrl_channel": PARAMETER_CTRL_CHANNEL}


def main(name: str, lv2_pfad: str) -> int:
    bereiche = json.loads((Path(__file__).resolve().parent.parent / "surge_bereiche.json").read_text())["parameter"]
    host = CarlaHostDLL("/usr/lib/carla/libcarla_standalone2.so", False)
    host.set_engine_option(ENGINE_OPTION_PATH_BINARIES, 0, "/usr/lib/carla")
    host.set_engine_option(ENGINE_OPTION_PATH_RESOURCES, 0, "/usr/share/carla/resources")
    host.set_engine_option(ENGINE_OPTION_PROCESS_MODE, ENGINE_PROCESS_MODE_CONTINUOUS_RACK, "")
    host.set_engine_option(ENGINE_OPTION_PREFER_PLUGIN_BRIDGES, 0, "")
    host.set_engine_option(ENGINE_OPTION_TRANSPORT_MODE, ENGINE_TRANSPORT_MODE_INTERNAL, "")
    host.set_engine_option(ENGINE_OPTION_OSC_ENABLED, 0, "")
    host.set_engine_option(ENGINE_OPTION_PLUGIN_PATH, PLUGIN_LV2, lv2_pfad)
    if not host.engine_init("JACK", name):
        print("engine_init: " + str(host.get_last_error()), file=sys.stderr)
        return 2
    if not host.add_plugin(BINARY_NATIVE, PLUGIN_LV2, "", "", SURGE, 0, None, PLUGIN_OPTION_SEND_ALL_SOUND_OFF):
        print("add_plugin: " + str(host.get_last_error()), file=sys.stderr)
        host.engine_close()
        return 2
    host.set_active(0, True)
    with tempfile.TemporaryDirectory() as arbeit:
        st = Steuerung(host, arbeit, None, bereiche)
        if not st.cc_zuordnung:
            print("no CC mapping: " + "; ".join(st.cc_fehler), file=sys.stderr)
            host.engine_close()
            return 2
        print("ok", flush=True)
        try:
            while True:
                host.engine_idle()
                if select.select([sys.stdin], [], [], 0.02)[0]:
                    zeile = sys.stdin.readline()
                    if not zeile:
                        break
                    if zeile.strip() == "dump":
                        print(json.dumps({"intern": {n: host.get_internal_parameter_value(0, i) for n, i in INTERN.items()},
                                          "param": {str(b["index"]): host.get_current_parameter_value(0, b["index"]) for b in bereiche.values()}}),
                              flush=True)
        finally:
            host.engine_close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
