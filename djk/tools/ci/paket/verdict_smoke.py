# verdict_smoke.py RESULT_DIR HOST_SHA256 VERSION: judges the "K key=value" lines of guest.log, writes smoke.json, prints the verdict.
import json, sys, re
res, hostsha, version = sys.argv[1:4]
kv = {}
for line in open(f"{res}/guest.log", errors="replace"):
    m = re.match(r"K (\w+)=(.*)$", line.rstrip("\n"))
    if m: kv[m.group(1)] = m.group(2)
def num(k):
    try: return float(kv[k])
    except Exception: return None
tools = num("mcp_tools")
depends = {d.strip().split(" ")[0] for d in kv.get("depends", "").split(",")}
CONTROLLER_DEPENDS = {"python3-numpy", "python3-pil", "fonts-dejavu-core", "fonts-dejavu-extra", "libasound2t64"}
skills = num("mcp_skills")
checks = [
    ("deb copied unchanged (sha256 host = guest)", kv.get("deb_sha256") == hostsha),
    ("apt install rc 0", kv.get("install_rc") == "0"),
    ("installed version equals the package version", kv.get("installed_version") == version),
    ("cypher-dj start rc 0", kv.get("start_rc") == "0"),
    ("web interface answers 200", kv.get("http_code") == "200"),
    ("no failed cypherdj units, at least 8 active", num("units_failed") == 0 and (num("units_active") or 0) >= 8),
    ("cypher-dj demo rc 0", kv.get("demo_rc") == "0"),
    ("cypher-dj demo, the first project after the first start, plays within 10 s", num("demo_s") is not None and num("demo_s") <= 10),
    ("demo: master max above -30 dBFS", num("master_max_db") is not None and num("master_max_db") > -30),
    ("Marschbefehl: project and eight session setups are there after the first start", kv.get("marsch_project") == "there" and num("marsch_setups") == 8),
    ("Marschbefehl: cypher-dj demo marschbefehl plays, master max above -30 dBFS",
     kv.get("marsch_demo_rc") == "0" and num("marsch_max_db") is not None and num("marsch_max_db") > -30),
    ("Marschbefehl: a session setup brings its drum kit and sounds, peak above -30 dBFS on the sink",
     (kv.get("setup_kit") or "").split("+")[0] == "marschbefehl" and num("setup_peak_db") is not None and num("setup_peak_db") > -30),
    ("Marschbefehl: a session setup leaves none of its values out", kv.get("setup_left_out") == ""),
    ("Marschbefehl: the loop set renders in the background with idle CPU time, and cypher-dj stop ends that",
     kv.get("loopset_unit") == "5 active" and (num("loopset_columns") or 0) >= 1 and kv.get("loopset_after_stop") not in (None, "active")),
    ("Marschbefehl: the whole loop set (64 cells) renders with what the package brings", kv.get("loopset_rc") == "0" and num("loopset_cells") == 64),
    ("sound: Strudel (bd*4, strom 1) peak above -40 dBFS on the sink", num("strudel_peak_db") is not None and num("strudel_peak_db") > -40),
    ("sound: RB-338 (strom 2) peak above -40 dBFS on the sink", num("rb338_peak_db") is not None and num("rb338_peak_db") > -40),
    ("sound: Baukasten instrument bass-acid (strom 5) peak above -40 dBFS on the sink", num("baukasten_peak_db") is not None and num("baukasten_peak_db") > -40),
    ("sound: silence before and after stop (all three below -60 dBFS)", all((num(k) is not None and num(k) < -60) for k in ("sound_silence_before_db", "strudel_after_peak_db", "rb338_after_peak_db", "baukasten_after_peak_db", "modular_melodie_after_peak_db"))),
    ("tour: only the expected freeze step is not 2xx", kv.get("tour_failed_steps", "x") in ("", "freeze:400")),
    ("tour: at least 13 steps ran", (num("tour_steps") or 0) >= 13),
    ("no file in /opt/cypher-dj newer than the install (after tour)", num("opt_newer") == 0),
    ("no file in /opt/cypher-dj owned by a user", num("opt_not_root") == 0),
    ("no EACCES/EROFS in the user journal", num("journal_eacces") == 0),
    ("mcp probe rc 0 with at least 100 tools", kv.get("mcp_rc") == "0" and tools is not None and tools >= 100),
    ("mcp probe lists the shipped skills (2026-07-28)", skills is not None and skills >= 2),
    ("no file in /opt/cypher-dj newer than the install (after mcp)", num("opt_newer_after_mcp") == 0),
    ("cypher-dj stop rc 0", kv.get("stop_rc") == "0"),
    ("the default output is named as a monitor on HDMI is, with a colon and brackets", kv.get("sink_description") == "Digital Stereo: HDMI [Q27X]"),
    ("headphones: a stereo default output starts without them and says so", kv.get("stereo_cue_links") == "" and (num("stereo_none_lines") or 0) >= 1),
    ("headphones: with a four channel default output cue_L and cue_R are linked to its rear pair",
     kv.get("quad_start_rc") == "0" and kv.get("quad_cue_links") == "smoke_quad:playback_RL,smoke_quad:playback_RR" and kv.get("quad_stop_rc") == "0"),
    ("stop and start again, twice: rc 0 every time", all(kv.get(k) == "0" for k in ("quad_start_rc", "quad_stop_rc", "third_start_rc", "third_stop_rc"))),
    ("the sound server of the system never crashed, the core was never killed", num("sound_server_crashes") == 0 and num("core_kills") == 0),
    ("own tracks: cypher-dj start says in one line to run cypher-dj workshop", kv.get("workshop_hint_lines") == "1"),
    ("own tracks: PREPARE answers workshop_missing with the command", kv.get("prepare_code") == "409" and kv.get("prepare_grund") == "workshop_missing"
        and kv.get("prepare_text_command") == "1"),
    ("own tracks: PREPARE NOW starts no run", kv.get("prepare_now_code") == "409"),
    ("own tracks: the doctor has its line (a NOTE, not a PROBLEM)", kv.get("doctor_workshop") == "1"),
    ("controllers: the udev rule is installed and valid", kv.get("controller_rule") == "installed" and kv.get("controller_rule_verify") == "0"),
    ("controllers: Depends names what the bridge imports and loads", CONTROLLER_DEPENDS <= depends),
    ("controllers: the bridge's modules and fonts load", kv.get("controller_libs_rc") == "0"),
    ("controllers: the bridge runs after cypher-dj start", kv.get("bridge_after_start") == "active" and (num("bridge_up_lines") or 0) >= 1),
    ("controllers: the core loaded the desk mapping on a fresh home", (num("core_mapping_lines") or 0) >= 1),
    ("controllers: the bridge's MIDI is linked to the core, and the LEDs back", num("hand_linked") == 1 and num("led_linked") == 1),
    ("controllers: the bridge is gone after cypher-dj stop", kv.get("bridge_after_stop") not in (None, "active") and num("bridge_units_after_stop") == 0),
]
out = {"version": version, "checks": [{"name": n, "pass": bool(p)} for n, p in checks], "values": kv,
       "pass": all(p for _, p in checks)}
json.dump(out, open(f"{res}/smoke.json", "w"), indent=2)
for n, p in checks: print(("PASS  " if p else "FAIL  ") + n)
print("RESULT " + ("PASS" if out["pass"] else "FAIL"))
for k in ("strudel_peak_db", "strudel_rms_db", "rb338_peak_db", "rb338_rms_db", "baukasten_peak_db", "baukasten_rms_db", "modular_melodie_peak_db", "install_s", "install_download_mib", "start_s", "demo_s", "sound_server_crashes", "core_kills", "master_max_db", "tour_steps", "tour_2xx", "tour_failed_steps", "mcp_tools", "mcp_skills", "opt_files", "opt_mb", "rt_probe",
          "seq_access_rc", "bridge_after_start", "bridge_up_lines", "core_mapping_lines", "hand_linked", "led_linked", "bridge_after_stop", "marsch_max_db", "setup_kit", "setup_left_out", "setup_peak_db", "setup_rms_db", "loopset_unit", "loopset_columns", "loopset_rc", "loopset_s", "loopset_cells"):
    print(f"  {k} = {kv.get(k)}")
