# controller.sh: the controller bridge (djk/hand_bruecke) with the studio, shared by djk-start, djk-stop and djk-baustein (sourced, defines
# variables and functions only). The bridge belongs to the studio: a test instance never owns the desk.
#   An INSTALLED unit file cypherdj-pult.service (somebody's own setup) stays as it is: it is started when it is not active, never restarted,
#   and djk-stop leaves it running. Without one, the start runs a TRANSIENT unit of that name from djk/units/cypherdj-pult.service, which
#   djk-stop takes away again.
#   controller_seed_mapping <instance>  djk-start, before the core starts: the desk mapping of a studio that has none; needs DJK
#   controller_bring_up <instance>   djk-start: studio only, one status line, never a failure. Not started when CYPHERDJ_AUTOSTART_PULT
#                                    is set and not 1, or when the installed unit is disabled or masked (djk-baustein pult an still does)
#   controller_start [--dry-run]     rc 0 the bridge runs, 1 it did not come up; needs DJK, HIER and SLICE (placement.sh)
#   controller_transient             the loaded unit is the transient one
#   controller_active                the unit is active
CONTROLLER_UNIT=cypherdj-pult.service

_controller_file() { systemctl --user show -p FragmentPath --value "$CONTROLLER_UNIT" 2>/dev/null; }
controller_transient() { case "$(_controller_file)" in */systemd/transient/*) return 0;; esac; return 1; }
controller_installed() { case "$(_controller_file)" in ""|*/systemd/transient/*) return 1;; esac; return 0; }
controller_active() { [ "$(systemctl --user is-active "$CONTROLLER_UNIT" 2>/dev/null)" = active ]; }

# The core loads ~/.config/cypherdj/controller/<controller_geraet>.json and nothing else: without a mapping there the MIDI of the bridge
# reaches nobody. A studio gets the shipped desk mapping once, while controller/pult.json does not exist. From then on the file and the
# setting are the user's: an own controller_geraet (the empty one too) stays, and a removed line is not written again. Nothing for a test
# instance, and nothing next to an installed unit (somebody's own setup). Return 0 done or nothing to do, 1 it could not be written.
# A copy that exists gets factory entries added since (controller_new_entries), with an installed unit too.
controller_new_entries() {
  python3 -I - "$DJK/config/controller/pult.json" "$HOME/.config/cypherdj/controller" <<'PY'
import json, os, shutil, sys
source, folder = sys.argv[1:3]
# The record must not end in .json: the page reads every *.json of this folder as a controller mapping.
target, record = os.path.join(folder, "pult.json"), os.path.join(folder, "pult.offered.state")
MOST_ENTRIES, MOST_LEDS = 512, 128  # MAX_EINTRAEGE, MAX_LEDS in core/hand/include/hand/mapping.h: past them the core refuses the whole map
key = lambda e: json.dumps(e["nachricht"], sort_keys=True)
lamp = lambda l: "led:" + l["name"]


def write(path, value, **form):
    with open(path + ".new", "w", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, **form)
    os.replace(path + ".new", path)


try:
    with open(source, encoding="utf-8") as f:
        shipped = json.load(f)
    with open(target, encoding="utf-8") as f:
        mine = json.load(f)
    if not isinstance(mine, dict) or mine.get("geraet") != "pult" or not isinstance(mine.get("eintraege"), list):
        sys.exit(0)  # somebody's own file
    factory, lamps = shipped["eintraege"], shipped.get("leds", [])
    try:
        with open(record, encoding="utf-8") as f:
            offered = set(json.load(f))
    except (FileNotFoundError, ValueError, TypeError):
        offered = None  # no record, or a broken one: the first merge of this copy
    used = {key(e) for e in mine["eintraege"]}
    new = [e for e in factory if key(e) not in used and key(e) not in (offered or ())]
    if offered is None:  # a target he put on a control of his own choice has moved: it does not come back on the old one
        pairs = {(key(e), e.get("ziel")) for e in factory}
        moved = {e.get("ziel") for e in mine["eintraege"] if (key(e), e.get("ziel")) not in pairs} - {None}
        new = [e for e in new if e.get("ziel") not in moved]
    room = max(0, MOST_ENTRIES - len(mine["eintraege"]))
    new, left = new[:room], new[room:]
    own = mine.get("leds", [])
    names, sent = {l["name"] for l in own}, {key(l) for l in own}
    lit = [l for l in lamps if l["name"] not in names and key(l) not in sent and lamp(l) not in (offered or ())]
    lit = lit[:max(0, MOST_LEDS - len(own))]
    if new or lit:  # his entries stay as they are; only controls his file does not use get one
        shutil.copyfile(target, target + ".bak")
        mine["eintraege"] += new
        if lit:
            mine["leds"] = own + lit
            mine.setdefault("ziel_port", shipped.get("ziel_port", ""))
        write(target, mine, indent=1)
    seen = {key(e) for e in factory} | {lamp(l) for l in lamps}
    write(record, sorted(((offered or set()) | seen) - {key(e) for e in left}))
except (OSError, ValueError, KeyError, TypeError, AttributeError) as e:
    sys.exit(f"  warning    new controller entries not added ({e}), your mapping stays as it is")
if new or lit:
    print(f"  mapping    {len(new) + len(lit)} new factory entries added to {target} (before: pult.json.bak)")
if left:
    print(f"  warning    {len(left)} new factory controller entries do not fit: your mapping is at the limit of {MOST_ENTRIES}", file=sys.stderr)
PY
}

controller_seed_mapping() {  # $1 instance letter, empty for the studio
  [ -z "${1:-}" ] || return 0
  if [ -e "$HOME/.config/cypherdj/controller/pult.json" ]; then controller_new_entries; return; fi
  controller_installed && return 0
  python3 -I - "$DJK/config/controller/pult.json" "$HOME/.config/cypherdj" <<'PY'
import os, shutil, sys, tomllib
source, folder = sys.argv[1:3]
target, config = os.path.join(folder, "controller", "pult.json"), os.path.join(folder, "kern.toml")
if os.path.lexists(target):
    sys.exit(0)
try:
    try:
        with open(config, "rb") as f:
            text = f.read().decode()
    except FileNotFoundError:
        text = None
    named = text is not None and "controller_geraet" in tomllib.loads(text)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    if not named:  # the file is flat (the core refuses unknown keys, tables too), so a line at the end is a top-level key
        line = 'controller_geraet = "pult"   # mapping controller/pult.json (the controller bridge); "" = no controller\n'
        with open(config, "a", encoding="utf-8") as f:
            f.write("version = 1\n" + line if text is None else ("" if text.endswith("\n") or not text else "\n") + line)
    shutil.copyfile(source, target + ".new")
    os.replace(target + ".new", target)
except (OSError, ValueError) as e:
    sys.exit(f"  warning    no controller mapping written ({e}), the core runs without the controllers")
print(f"  mapping    installed for the controllers: {target}" + ("" if named else f' (controller_geraet = "pult" in {config})'))
PY
  [ $? = 0 ] && controller_new_entries  # records what this copy was offered
}

# why the studio start leaves the bridge alone, empty when it brings it up
_controller_off() {
  local state
  if [ -n "${CYPHERDJ_AUTOSTART_PULT+x}" ] && [ "$CYPHERDJ_AUTOSTART_PULT" != 1 ]; then
    echo "setting CYPHERDJ_AUTOSTART_PULT=$CYPHERDJ_AUTOSTART_PULT"
    return 0
  fi
  controller_installed || return 0
  state=$(systemctl --user is-enabled "$CONTROLLER_UNIT" 2>/dev/null)
  case "$state" in disabled|masked|masked-runtime) echo "$CONTROLLER_UNIT is $state";; esac
  return 0
}

# The bridge opens no port to wait for: it counts as up when it is still active after a moment (a missing library or font ends it at once).
_controller_stays() {
  local k
  for k in $(seq 1 15); do
    sleep 0.1
    controller_active || return 1
  done
  return 0
}

controller_start() {
  local dry=0 args cmd
  [ "${1:-}" = --dry-run ] && dry=1
  controller_active && return 0
  if controller_installed; then
    cmd=(systemctl --user start "$CONTROLLER_UNIT")
  else
    mapfile -t args < <(python3 "$HIER/unit.py" --unit "$DJK/units/$CONTROLLER_UNIT" --djk "$DJK")
    [ "${#args[@]}" -gt 2 ] || return 1
    cmd=(systemd-run --user --quiet --collect "${SLICE[@]}" --unit="${CONTROLLER_UNIT%.service}" "${args[@]}")
    # a leftover transient unit that is not active (restart pause, failed) would refuse the new one
    [ "$dry" = 1 ] || { systemctl --user stop "$CONTROLLER_UNIT" 2>/dev/null; systemctl --user reset-failed "$CONTROLLER_UNIT" 2>/dev/null; }
  fi
  if [ "$dry" = 1 ]; then echo "${cmd[*]}"; return 0; fi
  if "${cmd[@]}" >/dev/null 2>&1 && _controller_stays; then return 0; fi
  # do not leave a transient unit restarting in a loop; an installed one is not ours to touch
  if controller_transient; then systemctl --user stop "$CONTROLLER_UNIT" 2>/dev/null; systemctl --user reset-failed "$CONTROLLER_UNIT" 2>/dev/null; fi
  return 1
}

controller_bring_up() {  # $1 instance letter, empty for the studio
  local off seq
  [ -z "${1:-}" ] || return 0
  off=$(_controller_off)
  if [ -n "$off" ] && ! controller_active; then
    echo "  controllers off     ($off; once: djk-baustein pult an)"
    return 0
  fi
  if controller_start; then
    # a bridge without the ALSA sequencer stays up and waits (device_access.py): 'ready' would not be true. CYPHERDJ_SEQ_NODE: tests.
    seq=${CYPHERDJ_SEQ_NODE:-/dev/snd/seq}
    if [ ! -r "$seq" ] || [ ! -w "$seq" ]; then
      echo "  warning    controllers wait: this user cannot open $seq (without a desktop session join the group audio: sudo usermod -aG audio \"\$USER\", then log in again)"
      return 0
    fi
    echo "  controllers ready   (${CONTROLLER_UNIT%.service}: S8, MK2, APC20 and Novation feedback; plug them in at any time)"
  else
    echo "  warning    controller bridge did not start, the controllers stay dark (journalctl --user -u ${CONTROLLER_UNIT%.service})"
  fi
  return 0
}
