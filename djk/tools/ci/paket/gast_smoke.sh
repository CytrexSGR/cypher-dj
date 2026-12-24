# gast_smoke.sh: the guest side of check_deb.sh. Runs inside the VM as `tester`, prints "K key=value" lines for the machine-readable
# result (judged by verdict_smoke.py on the host), everything else is the log.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
DEB=$(ls $HOME/*.deb | head -1)
URL=http://127.0.0.1:47300
. "$HIER/gast_lib.sh"
k() { echo "K $1=$2"; }
rxb() { awk 'NR>2 && $1!="lo:" {s+=$2} END{print s}' /proc/net/dev; }
k deb_sha256 "$(sha256sum "$DEB" | cut -d' ' -f1)"

echo "== provisioning (as the 0.3 acceptance: only pipewire, pipewire-pulse, wireplumber; the package pulls the rest)"
sudo apt-get update -qq >/dev/null 2>&1
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq pipewire pipewire-pulse wireplumber >/dev/null 2>&1; k provision_rc $?
sudo loginctl enable-linger tester
for c in gcc g++ cc cargo cmake rustc make node pactl; do command -v $c >/dev/null && echo "before install: $c present" || echo "before install: $c absent"; done

echo "== install"
R0=$(rxb); T0=$(date +%s)
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y ./$(basename "$DEB") > /tmp/install.log 2>&1; k install_rc $?
k install_s $(( $(date +%s) - T0 )); k install_download_mib $(( ($(rxb) - R0) / 1048576 ))
touch /tmp/stamp; sleep 1
tail -3 /tmp/install.log
k installed_version "$(dpkg-query -W -f='${Version}' cypher-dj)"
k opt_files "$(find /opt/cypher-dj | wc -l)"; k opt_mb "$(du -sm /opt/cypher-dj | cut -f1)"

echo "== controllers: what the package installs (no controller is plugged into this VM)"
RULE=/usr/lib/udev/rules.d/70-cypher-dj-controllers.rules
if [ -f $RULE ]; then k controller_rule installed; udevadm verify $RULE; k controller_rule_verify $?; else k controller_rule missing; fi
k depends "$(dpkg-query -W -f='${Depends}' cypher-dj)"
# the modules of the bridge that load Pillow, numpy and the fonts at import (they open no device)
python3 -I -B -c 'import sys; sys.path.insert(0, "/opt/cypher-dj/djk/hand_bruecke"); import mk2, s8_display'; k controller_libs_rc $?

echo "== compilers made unusable (a package must not need one)"
for f in gcc g++ cpp cc c++ ld as x86_64-linux-gnu-gcc x86_64-linux-gnu-g++ x86_64-linux-gnu-cpp x86_64-linux-gnu-ld x86_64-linux-gnu-as; do
  p=$(command -v $f) && sudo chmod a-x "$(readlink -f "$p")"; done
for c in gcc g++ cc ld as; do command -v $c >/dev/null && ! $c --version >/dev/null 2>&1 && echo "$c: not executable"; done

echo "== real-time fix and dummy sink"
# The controller bridge needs the ALSA sequencer. A desktop session gets it through its seat; this SSH session has none, so it joins audio.
sudo modprobe snd-seq; sudo usermod -aG audio tester
sudo usermod -aG pipewire tester; sudo systemctl restart user@$(id -u)
for i in $(seq 1 30); do systemctl --user is-active pipewire.socket >/dev/null 2>&1 && break; sleep 1; done
export XDG_RUNTIME_DIR=/run/user/$(id -u)
systemctl --user start pipewire.socket pipewire-pulse.socket wireplumber 2>/dev/null; sleep 3
# named as a monitor on HDMI is: with its own name in brackets
pactl load-module module-null-sink sink_name=smoke_stumm channels=2 channel_map=front-left,front-right "sink_properties='node.description=\"Digital Stereo: HDMI [Q27X]\"'" >/dev/null; pactl set-default-sink smoke_stumm
k sink_description "$(LC_ALL=C.UTF-8 pactl list sinks | sed -n 's/^\tDescription: //p' | grep -F Q27X)"
k rt_probe "$(systemd-run --user --pipe bash -c 'echo memlock=$(ulimit -l) rtprio=$(ulimit -r)' 2>/dev/null)"
systemd-run --user --pipe --quiet bash -c 'test -r /dev/snd/seq && test -w /dev/snd/seq'; k seq_access_rc $?

echo "== cypher-dj start"
T0=$(date +%s); cypher-dj start > /tmp/start.log 2>&1; rc=$?; k start_rc $rc; k start_s $(( $(date +%s) - T0 ))
k start_second_try "$(grep -c 'trying once more' /tmp/start.log)"; [ $rc = 0 ] && ! grep -q 'trying once more' /tmp/start.log || tail -40 /tmp/start.log
for i in $(seq 1 60); do curl -s --max-time 3 -o /dev/null "$URL/lage" && break; sleep 2; done
k http_code "$(curl -s -o /dev/null -w '%{http_code}' $URL/)"
k units_active "$(systemctl --user list-units 'cypherdj-*' --no-legend --state=active | wc -l)"
k units_failed "$(systemctl --user list-units 'cypherdj-*' --no-legend --state=failed | wc -l)"
k start_warn_lines "$(grep -ci warn /tmp/start.log)"
# the default output here is a stereo sink: no headphones, and the start says so
k stereo_cue_links "$(cue_links)"
k stereo_none_lines "$(grep -c '^  headphones none' /tmp/start.log)"
sleep 3
k bridge_after_start "$(systemctl --user is-active cypherdj-pult.service)"
k bridge_up_lines "$(journalctl --user -u cypherdj-pult --no-pager 2>/dev/null | grep -c 'cypherdj-pult up')"
journalctl --user -u cypherdj-pult --no-pager -o cat 2>/dev/null | tail -20
# the core loaded the desk mapping of this fresh home and the bridge's MIDI reaches it (this VM's PipeWire names the ports its own way)
k core_mapping_lines "$(journalctl --user -u cypherdj-kern --no-pager -o cat 2>/dev/null | grep -c 'Mapping .*/controller/pult.json: Gerät pult')"
k hand_linked "$(pw-link -l 2>/dev/null | grep -A4 -x 'cypherdj-kern:hand_in' | grep -c 'cypherdj-pult:')"
k led_linked "$(pw-link -l 2>/dev/null | grep -A4 -x 'cypherdj-kern:hand_led' | grep -c 'cypherdj-pult:')"

echo "== cypher-dj demo, master level"
T0=$SECONDS; cypher-dj demo > /tmp/demo.log 2>&1; rc=$?; k demo_rc $rc; k demo_s $((SECONDS - T0)); [ $rc = 0 ] || tail -5 /tmp/demo.log
# a fixed window that starts once the transport reports running (gast_lib.sh); the same code read -11.8 and -24.4 dBFS with a window right after `demo`
k master_max_db "$(demo_pegel)"

echo "== Marschbefehl, the drum and bass set that comes with the package: the project plays; its loop set renders in the background"
k marsch_project "$([ -f ~/cypherdj/werke/projekte/marschbefehl/project.json ] && echo there)"
k marsch_setups "$(ls ~/.config/cypherdj/aufbau/marsch-*.json 2>/dev/null | wc -l)"
k loopset_unit "$(systemctl --user show -p CPUSchedulingPolicy --value cypherdj-starter-rest.service) $(systemctl --user is-active cypherdj-starter-rest.service)"
cypher-dj demo marschbefehl > /tmp/marsch.log 2>&1; rc=$?; k marsch_demo_rc $rc; [ $rc = 0 ] || tail -5 /tmp/marsch.log
k marsch_max_db "$(demo_pegel)"

echo "== preparing own tracks: the package ships no workshop, every way in says so and starts nothing"
k workshop_hint_lines "$(grep -c 'run  cypher-dj workshop  once' /tmp/start.log)"
k prepare_code "$(curl -s --max-time 40 -o /tmp/prep.json -w '%{http_code}' -X POST -H content-type:application/json -H x-djk-quelle:andreas \
  -d '{"material_id":"0000000000000000"}' $URL/mediathek/vorbereiten)"
cat /tmp/prep.json; echo
k prepare_grund "$(python3 -I -c 'import json; print(json.load(open("/tmp/prep.json")).get("grund", ""))')"
k prepare_text_command "$(grep -c 'cypher-dj workshop' /tmp/prep.json)"
k prepare_now_code "$(curl -s --max-time 40 -o /dev/null -w '%{http_code}' -X POST -H content-type:application/json -H x-djk-quelle:andreas \
  -d '{"jetzt":true}' $URL/vorbereitung/start)"
k doctor_workshop "$(cypher-dj doctor | grep -c '^\[NOTE\] preparing your own tracks is not set up')"

echo "== sounds on the null sink, measured with parec (live project: the strudel module sits in container C = pad/1)"
T=$(cat "$HOME/.config/cypherdj/hand.token" 2>/dev/null)
H1=(-H content-type:application/json -H x-djk-quelle:cypher ${T:+-H "authorization: Bearer $T"})
SINKMON="$(pactl get-default-sink).monitor"
mess() {   # mess <label>: 3 s of the sink monitor through parec, prints "peak rms" in dBFS (FL and FR together)
  local f=/tmp/m-$1.raw; timeout 6 parec -d "$SINKMON" --rate=48000 --format=s16le --channels=2 --channel-map=front-left,front-right > $f 2>/dev/null &
  local p=$!; sleep 4; kill $p 2>/dev/null; wait $p 2>/dev/null
  python3 -I - $f <<'PY'
import sys, numpy as np
d = np.fromfile(sys.argv[1], dtype="<i2").reshape(-1, 2).astype(float) / 32768
d = d[-48000 * 3:]
print("%.1f %.1f" % (20 * np.log10(max(abs(d).max(), 1e-9)), 20 * np.log10(max(np.sqrt((d ** 2).mean()), 1e-9))))
PY
}
strudel() { python3 -I -c 'import json,sys; print(json.dumps({"text": sys.argv[2], "strom": int(sys.argv[1])}))' "$1" "$2" | curl -s "${H1[@]}" -X POST $URL/strudel -d @- >> /tmp/sound.log; echo >> /tmp/sound.log; }
# a transport started by the demo belongs to Andreas: stop it the way a click on the page does, then open the live project
curl -s -o /dev/null -X POST -H content-type:application/json -H x-djk-quelle:andreas -d '{"aktion":"stopp"}' $URL/proj/transport; sleep 1
curl -s "${H1[@]}" -X POST $URL/live/oeffnen -d '{}' >> /tmp/sound.log; echo >> /tmp/sound.log
curl -s -H content-type:application/json -H x-djk-quelle:andreas -X POST $URL/regler -d '{"pfad":"pad/1/fader","nach":-6,"ab":"jetzt"}' >> /tmp/sound.log; echo >> /tmp/sound.log
sleep 2
k sound_silence_before_db "$(mess before | cut -d' ' -f1)"
sound() {   # sound <key> <strom> <pattern>: play, measure, stop, wait for the tail, measure again
  strudel "$2" "$3"; sleep 6
  read pk rms <<<"$(mess $1)"; k ${1}_peak_db "$pk"; k ${1}_rms_db "$rms"
  strudel "$2" silence; sleep 8
  read pk rms <<<"$(mess ${1}_after)"; k ${1}_after_peak_db "$pk"
}
sound strudel 1 's("bd*4")'
sound rb338 2 'note("c2 c2 eb2 g2")'
curl -s "${H1[@]}" -X POST $URL/graph -d '{"kanal":"erz/5","name":"bass-acid"}' >> /tmp/sound.log; echo >> /tmp/sound.log
sound baukasten 5 'note("c2 c2 eb2 g2")'
sound modular_melodie 3 'note("c4 e4 g4 b4")'    # informational: the Cypher Modular on the melody channel is quiet by design
cat /tmp/sound.log

echo "== tour.sh"
bash ~/tour.sh $URL > /tmp/tour.log 2>&1; k tour_rc $?
cat /tmp/tour.log
k tour_steps "$(grep -cE '^[a-z_]+ +[0-9]{3} ' /tmp/tour.log)"
k tour_2xx "$(grep -cE '^[a-z_]+ +2[0-9]{2} ' /tmp/tour.log)"
k tour_failed_steps "$(grep -E '^[a-z_]+ +[0-9]{3} ' /tmp/tour.log | grep -vE '^[a-z_]+ +2[0-9]{2} ' | awk '{print $1":"$2}' | paste -sd, -)"

echo "== no writes into /opt/cypher-dj, no permission errors"
k opt_newer "$(find /opt/cypher-dj -newer /tmp/stamp | wc -l)"
k opt_not_root "$(find /opt/cypher-dj ! -user root | wc -l)"
k journal_eacces "$(journalctl --user --no-pager 2>/dev/null | grep -ciE 'EACCES|EROFS|Permission denied|Read-only file system')"

echo "== cypher-dj mcp + probe"
cypher-dj mcp | tee /tmp/mcp.json; node=$(python3 -I -c 'import json;print(json.load(open("/tmp/mcp.json"))["cypher-dj"]["command"])'); hand=$(python3 -I -c 'import json;print(json.load(open("/tmp/mcp.json"))["cypher-dj"]["args"][0])')
$node ~/mcp_probe.mjs "$node" "$hand" > /tmp/probe.log 2>&1; k mcp_rc $?; cat /tmp/probe.log
k mcp_tools "$(sed -n 's/^tools: //p' /tmp/probe.log)"
k mcp_skills "$(sed -n 's/^skills: //p' /tmp/probe.log)"
k opt_newer_after_mcp "$(find /opt/cypher-dj -newer /tmp/stamp | wc -l)"

echo "== a session setup of that set: it brings its own drum kit, instruments and machines, and sounds"
curl -s "${H1[@]}" -X POST $URL/live/oeffnen -d '{}' > /dev/null
curl -s "${H1[@]}" -X POST $URL/aufbau -d '{"aktion":"laden","name":"marsch-4-jungle"}' > /tmp/setup.json; cat /tmp/setup.json; echo
k setup_kit "$(python3 -I -c 'import json; print(json.load(open("/tmp/setup.json")).get("kits", {}).get("1", ""))')"
k setup_left_out "$(python3 -I -c 'import json; print(",".join(x["ziel"] + ":" + x["grund"] for x in json.load(open("/tmp/setup.json")).get("ausgelassen", [])))')"
sleep 8; read pk rms <<<"$(mess setup)"; k setup_peak_db "$pk"; k setup_rms_db "$rms"
# the node of the package runs the renderer: this VM has no other one
k loopset_columns "$(journalctl --user -u cypherdj-starter-rest --no-pager -o cat 2>/dev/null | grep -c '^rendering loop set column')"
journalctl --user -u cypherdj-starter-rest --no-pager -o cat 2>/dev/null | tail -5

echo "== stop"
cypher-dj stop > /tmp/stop.log 2>&1; k stop_rc $?
k loopset_after_stop "$(systemctl --user is-active cypherdj-starter-rest.service)"
k bridge_after_stop "$(systemctl --user is-active cypherdj-pult.service)"
k bridge_units_after_stop "$(systemctl --user list-units --all 'cypherdj-pult*' --no-legend | wc -l)"

echo "== headphones: a four channel default output (as a DJ controller) gets the cue on outputs 3 and 4"
pactl load-module module-null-sink sink_name=smoke_quad channels=4 channel_map=front-left,front-right,rear-left,rear-right >/dev/null; pactl set-default-sink smoke_quad
cypher-dj start > /tmp/start4.log 2>&1; rc=$?; k quad_start_rc $rc; [ $rc = 0 ] || tail -12 /tmp/start4.log
sleep 2
k quad_cue_links "$(cue_links)"
grep -E 'headphones|output ' /tmp/start4.log
cypher-dj doctor 2>/dev/null | grep ' outputs: '
cypher-dj stop > /tmp/stop4.log 2>&1; k quad_stop_rc $?
# a third start: the controller bridge comes and goes with every one of them, and PipeWire 1.6.2 (26.04) crashed over that until the bridge took its cables off first
cypher-dj start > /tmp/start5.log 2>&1; rc=$?; k third_start_rc $rc; [ $rc = 0 ] || tail -12 /tmp/start5.log
sleep 3; cypher-dj stop > /tmp/stop5.log 2>&1; k third_stop_rc $?
k sound_server_crashes "$(journalctl --user -u pipewire -u pipewire-pulse -u wireplumber --no-pager -o cat 2>/dev/null | grep -cE 'status=11/SEGV|status=6/ABRT|core-dump')"
k core_kills "$(journalctl --user -u cypherdj-kern --no-pager -o cat 2>/dev/null | grep -c 'code=killed')"
# when and how, and what this check was doing then (the headings above carry the time)
journalctl --user -u cypherdj-kern --no-pager -o short-precise 2>/dev/null | grep -B8 'code=killed' | cut -c1-240 | tail -40

echo "== the loop set of Marschbefehl renders to its end with what the package brings (this VM has no node of its own)"
t0=$SECONDS; timeout 1800 /opt/cypher-dj/djk/start/djk-starter --nur loopset > /tmp/loopset.log 2>&1; k loopset_rc $?
k loopset_s $((SECONDS - t0)); tail -2 /tmp/loopset.log
k loopset_cells "$(python3 -I -c 'import json, os; d = os.path.expanduser("~/cypherdj/werke/loopsets/Marschbefehl"); print(sum(os.path.isfile(os.path.join(d, z["datei"])) for s in json.load(open(d + "/set.json"))["spuren"] for z in s["zellen"] if z))' 2>/dev/null)"
