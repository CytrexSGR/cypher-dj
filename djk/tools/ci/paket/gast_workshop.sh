# gast_workshop.sh: the guest side of check_workshop.sh. Runs inside the VM as `tester`: installs the .deb, runs `cypher-dj workshop`
# with the wheel cache that check_workshop.sh copied in (~/wcache), starts the studio and prepares a synthesized MP3 and FLAC to READY
# through the page (prepare_proof.py). Prints "K key=value" lines; everything else is the log.
set -uo pipefail
DEB=$(ls $HOME/*.deb | head -1)
URL=http://127.0.0.1:47300
k() { echo "K $1=$2"; }

echo "== provisioning and install"
sudo apt-get update -qq >/dev/null 2>&1
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq pipewire pipewire-pulse wireplumber >/dev/null 2>&1; k provision_rc $?
sudo loginctl enable-linger tester
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y ./$(basename "$DEB") > /tmp/install.log 2>&1; k install_rc $?
sudo modprobe snd-seq; sudo usermod -aG audio,pipewire tester; sudo systemctl restart user@$(id -u)
for i in $(seq 1 30); do systemctl --user is-active pipewire.socket >/dev/null 2>&1 && break; sleep 1; done
export XDG_RUNTIME_DIR=/run/user/$(id -u)
systemctl --user start pipewire.socket pipewire-pulse.socket wireplumber 2>/dev/null; sleep 3
pactl load-module module-null-sink sink_name=smoke_stumm channels=2 channel_map=front-left,front-right >/dev/null; pactl set-default-sink smoke_stumm

echo "== cypher-dj start before the workshop, then cypher-dj workshop while it runs"
cypher-dj start > /tmp/start.log 2>&1; k start_rc $?
for i in $(seq 1 60); do curl -s --max-time 3 -o /dev/null "$URL/lage" && break; sleep 2; done
T0=$(date +%s)
CYPHERDJ_WORKSHOP_CACHE=$HOME/wcache cypher-dj workshop 2>&1 | tee /tmp/workshop.log; k workshop_rc ${PIPESTATUS[0]}
k workshop_s $(( $(date +%s) - T0 ))
k workshop_mb "$(du -sm ~/.local/share/cypherdj/workshop | cut -f1)"
CYPHERDJ_WORKSHOP_CACHE=$HOME/wcache cypher-dj workshop > /tmp/again.log 2>&1; k workshop_again_rc $?
k workshop_again_fetched "$(grep -c 'done in' /tmp/again.log)"
cypher-dj workshop --status; k workshop_status_rc $?

echo "== prepare an MP3 and a FLAC through the page, without a restart"
mkdir -p ~/Music/proof
~/.local/share/cypherdj/workshop/venv/bin/python ~/synth_track.py ~/Music/proof/loop_a.flac --bpm 125
~/.local/share/cypherdj/workshop/venv/bin/python ~/synth_track.py ~/Music/proof/loop_b.mp3 --bpm 128
python3 -I ~/prepare_proof.py ~/Music/proof --url "$URL"; k prepare_rc $?

echo "== nothing written into /opt/cypher-dj"
k opt_not_root "$(find /opt/cypher-dj ! -user root | wc -l)"
cypher-dj stop > /tmp/stop.log 2>&1; k stop_rc $?
