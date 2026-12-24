"""Tests for djk/tools/kill_test.py: comparison logic, readiness waits and driver order, all with fake sources (no instance)."""
import os
import sys

import pytest

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
import kill_test as kt  # noqa: E402


# ---------------------------------------------------------------- unit names

def test_einheit_builds_suffixed_name_and_refuses_empty_instance():
    assert kt.einheit("g", "kern") == "cypherdj-kern-g"
    assert kt.einheit("g", "wirt-arr1") == "cypherdj-wirt-arr1-g"
    for leer in ("", None, "  "):
        with pytest.raises(ValueError):
            kt.einheit(leer, "kern")
    for schlecht in ("gg", "j", "G", "../a", "g-x"):   # only one letter a..i, never anything the live units could match
        with pytest.raises(ValueError):
            kt.einheit(schlecht, "kern")


# ---------------------------------------------------------------- comparison

def test_vergleiche_equal_documents_give_no_paths():
    d = {"a": 1, "b": [1, {"c": "x"}], "z": None}
    assert kt.vergleiche(d, {"z": None, "b": [1, {"c": "x"}], "a": 1}) == []


def test_vergleiche_reports_changed_added_and_removed_paths():
    ack = {"spuren": [{"id": "s1", "fader_db": -6.5, "clips": [{"id": "c1", "start_beat": 4}]}], "tempo_bpm": 120, "weg": 1}
    platte = {"spuren": [{"id": "s1", "fader_db": 0, "clips": [{"id": "c1", "start_beat": 4}, {"id": "c2"}]}], "tempo_bpm": 120, "neu": 2}
    assert kt.vergleiche(ack, platte) == ["neu", "spuren.0.clips.1", "spuren.0.fader_db", "weg"]


def test_vergleiche_does_not_confuse_bool_with_number_or_none_with_zero():
    assert kt.vergleiche({"m": False}, {"m": 0}) == ["m"]
    assert kt.vergleiche({"m": None}, {"m": 0}) == ["m"]
    assert kt.vergleiche({"m": 1}, {"m": 1.0}) == []


def test_vergleiche_list_shortened_names_the_lost_element():
    assert kt.vergleiche({"noten": [1, 2, 3]}, {"noten": [1, 2]}) == ["noten.2"]


def test_vergleiche_ignores_only_named_fields_at_any_depth():
    assert kt.vergleiche({"wiedergabe_rev": 3, "x": 1}, {"wiedergabe_rev": 9, "x": 1}, ignoriere=("wiedergabe_rev",)) == []
    assert kt.vergleiche({"wiedergabe_rev": 3, "x": 1}, {"wiedergabe_rev": 9, "x": 2}, ignoriere=("wiedergabe_rev",)) == ["x"]
    assert kt.vergleiche({"wiedergabe_rev": 3}, {"wiedergabe_rev": 9}) == ["wiedergabe_rev"]


# ---------------------------------------------------------------- generation wait

class Uhr:
    """Fake clock: sleeping advances it, nothing ever really sleeps."""
    def __init__(self):
        self.t = 0.0
        self.schlaefe = []

    def schlaf(self, s):
        self.t += s
        self.schlaefe.append(s)

    def jetzt(self):
        return self.t


def test_warte_neue_generation_returns_when_generation_grows():
    uhr = Uhr()
    werte = iter([7, 7, 8])
    assert kt.warte_neue_generation(lambda: next(werte), 7, 5.0, uhr.schlaf) == 8


def test_warte_neue_generation_does_not_return_on_same_generation_or_none():
    uhr = Uhr()
    werte = iter([None, None, 7, 7, None, 8])   # core still restarting: nothing, then the old value, then old + 1
    assert kt.warte_neue_generation(lambda: next(werte), 7, 60.0, uhr.schlaf) == 8
    assert len(uhr.schlaefe) == 5


def test_warte_neue_generation_times_out_with_none_and_never_hangs():
    uhr = Uhr()
    assert kt.warte_neue_generation(lambda: 7, 7, 3.0, uhr.schlaf) is None
    assert 3.0 <= uhr.t < 4.0 and len(uhr.schlaefe) < 100


def test_warte_neue_generation_survives_a_source_that_raises():
    uhr = Uhr()
    def quelle():
        raise OSError("down")
    assert kt.warte_neue_generation(quelle, 7, 1.0, uhr.schlaf) is None


# ---------------------------------------------------------------- plan

def test_kill_plan_order_and_units():
    namen = [k.einheit for k in kt.KILL_PLAN]
    assert namen == ["oberflaeche", "leitstand", "kern", "wirt-arr1"]
    assert [k.nach for k in kt.KILL_PLAN] == ["noten", "clip_verschoben", "knopf", "knopf_antwort"]
    assert len(set(namen)) == 4


# ---------------------------------------------------------------- driver with fakes

class Fake(kt.Umgebung):
    """Fake instance: records every call in order; units come back as the script says."""
    def __init__(self, uhr, verlust=None, kern_langsam=0.0, ack_fehlt=False, knopf_nach=None, aktuell_verlust=None):
        self.uhr = uhr
        self.log = []
        self.doc = {"rev": 0, "spuren": [], "noten": []}
        self.neustarts = {e: 0 for e in ("oberflaeche", "leitstand", "kern", "wirt-arr1", "notbahn")}
        self.generation = 10
        self.kern_tot_bis = None
        self.kern_langsam = kern_langsam
        self.verlust = verlust            # (nach_kill_der_einheit, pfad) removes a field from the stored document after that kill
        self.ack_fehlt = ack_fehlt
        self.platte_doc = None
        self.knoepfe = {}                 # core knob path -> acknowledged value
        self.aktuell_verlust = aktuell_verlust   # (nach_kill_der_einheit, pfad) removes a field from GET /proj/aktuell only (project.json stays whole)
        self.knopf_nach = knopf_nach      # None: refilled at once, "nie": never, float: seconds after the kill
        self.kill_zeit = None
        self.gerade_gekillt = None

    # time
    def schlaf(self, s):
        self.uhr.schlaf(s)

    def jetzt(self):
        return self.uhr.jetzt()

    # session
    def schritt(self, name):
        self.log.append(("schritt", name))
        if self.ack_fehlt:
            return kt.Ergebnis(projekt=None, knoepfe=None)
        self.doc = {**self.doc, "rev": self.doc["rev"] + 1, "letzter": name}
        if name in ("knopf", "knopf_antwort"):
            neu = {"spur/1/fader": -6.5} if name == "knopf" else {"spur/1/pan": -0.25}
            self.knoepfe.update(neu)
            return kt.Ergebnis(projekt=dict(self.doc), knoepfe=neu)
        return kt.Ergebnis(projekt=dict(self.doc), knoepfe=None)

    # units
    def restarts(self, einheit):
        return self.neustarts[einheit]

    def kill(self, einheit):
        self.log.append(("kill", einheit))
        self.neustarts[einheit] += 1
        self.kill_zeit = self.uhr.jetzt()
        self.gerade_gekillt = einheit
        if einheit == "kern":
            self.kern_tot_bis = self.uhr.jetzt() + 4.0 + self.kern_langsam
        return 4242

    def aktiv(self, einheit):
        return True

    def kern_generation(self):
        if self.kern_tot_bis is not None:
            if self.uhr.jetzt() < self.kern_tot_bis:
                return None if self.uhr.jetzt() < self.kern_tot_bis - 1 else self.generation   # restarting, then the old value
            self.generation += 1
            self.kern_tot_bis = None
            self.log.append(("generation_gesehen", self.generation))
        return self.generation

    def zustand_generation(self):
        return self.generation

    def seite_antwortet(self):
        return True

    def oeffnen(self):
        self.log.append(("oeffnen",))

    def platte(self):
        d = dict(self.doc)
        if self.verlust and self.gerade_gekillt == self.verlust[0]:
            d.pop(self.verlust[1], None)
        return d

    def aktuell(self):
        d = dict(self.doc)
        if self.aktuell_verlust and self.gerade_gekillt == self.aktuell_verlust[0]:
            d.pop(self.aktuell_verlust[1], None)
        return d

    def kern_knopf(self, pfad):
        if self.knopf_nach == "nie":
            return None
        if self.knopf_nach is not None and self.uhr.jetzt() - self.kill_zeit < self.knopf_nach:
            return None
        return self.knoepfe.get(pfad)


def test_next_kill_waits_for_core_ready_after_core_kill():
    uhr = Uhr()
    f = Fake(uhr, kern_langsam=6.0)
    code, bericht = kt.lauf(f)
    assert code == 0, bericht
    folge = [e for e in f.log if e[0] in ("kill", "generation_gesehen")]
    assert folge == [("kill", "oberflaeche"), ("kill", "leitstand"), ("kill", "kern"), ("generation_gesehen", 11), ("kill", "wirt-arr1")]
    kern = next(k for k in bericht["kills"] if k["einheit"] == "kern")
    assert kern["bereit_nach_s"] >= 10.0 and kern["restarts_vor"] == 0 and kern["restarts_nach"] == 1


def test_session_steps_run_in_order_and_each_kill_follows_its_ack():
    f = Fake(Uhr())
    kt.lauf(f)
    ereignisse = [e for e in f.log if e[0] in ("schritt", "kill")]
    i = ereignisse.index(("kill", "oberflaeche"))
    assert ereignisse[i - 1] == ("schritt", "noten")
    assert ereignisse[ereignisse.index(("kill", "leitstand")) - 1] == ("schritt", "clip_verschoben")
    assert ereignisse[ereignisse.index(("kill", "kern")) - 1] == ("schritt", "knopf")
    assert ereignisse[ereignisse.index(("kill", "wirt-arr1")) - 1] == ("schritt", "knopf_antwort")


def test_clean_run_passes_with_zero_lost_changes():
    code, bericht = kt.lauf(Fake(Uhr()))
    assert code == 0 and bericht["verloren"] is False
    assert [k["verloren"] for k in bericht["kills"]] == [False] * 4
    assert all(k["pfade_platte"] == [] and k["pfade_aktuell"] == [] for k in bericht["kills"])


def test_lost_change_on_disk_after_a_kill_fails_the_run_and_names_the_path():
    code, bericht = kt.lauf(Fake(Uhr(), verlust=("leitstand", "letzter")))
    assert code == 1 and bericht["verloren"] is True
    k = next(k for k in bericht["kills"] if k["einheit"] == "leitstand")
    assert k["verloren"] is True and k["pfade_platte"] == ["letzter"]


def test_unit_that_does_not_come_back_fails_the_run():
    class Tot(Fake):
        def seite_antwortet(self):
            return self.gerade_gekillt != "oberflaeche"
    code, bericht = kt.lauf(Tot(Uhr()))
    assert code == 1
    assert bericht["kills"][0]["bereit"] is False and "30" in bericht["kills"][0]["befund"][0]


def test_missing_acknowledgement_state_is_setup_error():
    f = Fake(Uhr(), ack_fehlt=True)
    code, bericht = kt.lauf(f)
    assert code == 2
    assert not [e for e in f.log if e[0] == "kill"]   # nothing is killed without a state to compare against


def test_knob_not_refilled_fails_the_run_and_the_result_line_says_what_was_lost():
    code, bericht = kt.lauf(Fake(Uhr(), knopf_nach="nie"))
    assert code == 1 and bericht["verloren"] is True
    kern = next(k for k in bericht["kills"] if k["einheit"] == "kern")
    assert kern["verloren"] is True
    f = kern["knopf"]["felder"][0]
    assert f["pfad"] == "spur/1/fader" and f["kern_sagt"] is None and f["erwartet"] == -6.5 and kern["knopf"]["gewartet_s"] >= 20
    assert any("knob" in b.lower() for b in kern["befund"])
    assert bericht["ausgang"].startswith("changes lost") and "spur/1/fader" in bericht["ausgang"] and "-6.5" in bericht["ausgang"]
    md = kt.bericht_md(bericht)
    assert "Result: **changes lost" in md and any(z.startswith("FINDING") and "knob" in z.lower() for z in md.splitlines())


def test_aktuell_difference_alone_fails_the_run():
    # project.json is whole, only the page's answer lost a field: the verdict must still see it
    code, bericht = kt.lauf(Fake(Uhr(), aktuell_verlust=("leitstand", "letzter")))
    assert code == 1
    k = next(k for k in bericht["kills"] if k["einheit"] == "leitstand")
    assert k["pfade_platte"] == [] and k["pfade_aktuell"] == ["letzter"] and k["verloren"] is True


def test_knob_refilled_late_is_recorded_with_the_seconds():
    # refilled 7 s after the kill; the core is ready after 4 s, so the poll waits about 3 s
    code, bericht = kt.lauf(Fake(Uhr(), knopf_nach=7.0))
    kern = next(k for k in bericht["kills"] if k["einheit"] == "kern")
    assert kern["knopf"]["ok"] and kern["knopf"]["felder"][0]["kern_sagt"] == -6.5 and 2.5 <= kern["knopf"]["gewartet_s"] < 4.0
    assert not [b for b in kern["befund"] if "knob" in b.lower()]


def test_report_files_are_written(tmp_path):
    code, bericht = kt.lauf(Fake(Uhr()))
    kt.schreibe_bericht(bericht, str(tmp_path))
    assert (tmp_path / "kill_bericht.json").exists()
    assert "oberflaeche" in (tmp_path / "kill_bericht.md").read_text()


# ---------------------------------------------------------------- zustand parser

def test_lies_zustand_parses_the_djk_start_state_lines():
    text = ("cypherdj-g:\n"
            "  cypherdj-kern-g            active    pid 2604385  restarts 0\n"
            "  cypherdj-wirt-arr1-g       active    pid 12  restarts 2\n"
            "  cypherdj-notbahn-g         inactive  pid 0  restarts 0\n"
            "  ports    kern udp 54100, leitstand ws 54200, page 54300\n")
    z = kt.lies_zustand(text)
    assert z["cypherdj-kern-g"] == (True, 2604385, 0)
    assert z["cypherdj-wirt-arr1-g"] == (True, 12, 2)
    assert z["cypherdj-notbahn-g"][0] is False
    assert kt.lies_ports(text) == {"kern": 54100, "leitstand": 54200, "seite": 54300}


def test_core_reporting_its_default_instead_of_the_acknowledged_value_fails():
    class Standard(Fake):
        def kern_knopf(self, pfad):
            return 0.0 if self.knoepfe else None   # the new core reports its default: the project knobs did not come back
    code, bericht = kt.lauf(Standard(Uhr()))
    kern = next(k for k in bericht["kills"] if k["einheit"] == "kern")
    assert code == 1 and kern["knopf"]["ok"] is False and kern["knopf"]["felder"][0]["kern_sagt"] == 0.0
    assert any("core says 0.0" in b for b in kern["befund"])


# ---------------------------------------------------------------- recording part (--aufnahme)

class FakeRec(Fake):
    """Fake instance with a recording: the page server kill falls into REC, the core keeps writing until the test stops it at the end."""
    def __init__(self, uhr, laufdatei_gefunden=True, laufdatei_entfernt=True, take_dauer_s=60.0, gelistet=True, endet_bei_kern=False, **kw):
        super().__init__(uhr, **kw)
        self.o = dict(laufdatei_gefunden=laufdatei_gefunden, laufdatei_entfernt=laufdatei_entfernt, take_dauer_s=take_dauer_s, gelistet=gelistet)
        self.endet_bei_kern = endet_bei_kern
        self.beendet = False

    def laufdatei_da(self):
        self.log.append(("laufdatei_da",))
        return self.o["laufdatei_gefunden"]

    def waise_messen(self, label):
        self.log.append(("waise_messen", label))
        waechst = not self.beendet and not (self.endet_bei_kern and self.neustarts["kern"] > 0)
        return {"label": label, "f32_bytes": 1000, "waechst": waechst, "status": "laeuft", "laufdatei_da": True, "gerettet_saetze": 0}

    def aufnahme_beenden(self):
        self.log.append(("aufnahme_beenden",))
        self.beendet = True

    def aufnahme_nach_oeffnen(self):
        self.log.append(("aufnahme_nach_oeffnen",))
        return {"laufdatei_entfernt": self.o["laufdatei_entfernt"], "take_dauer_s": self.o["take_dauer_s"],
                "als_wiederhergestellt_gelistet": self.o["gelistet"]}


def test_aufnahme_step_kills_page_server_during_rec():
    f = FakeRec(Uhr())
    code, bericht = kt.lauf(f, aufnahme=True)
    assert code == 0, bericht
    folge = [e for e in f.log if e[0] in ("schritt", "kill", "aufnahme_beenden", "oeffnen", "laufdatei_da", "aufnahme_nach_oeffnen")]
    i_rec = folge.index(("schritt", "aufnahme"))
    i_kill = folge.index(("kill", "oberflaeche"))
    assert folge.index(("schritt", "noten")) < i_rec < i_kill          # REC starts after the notes ack, the kill falls into it
    assert ("schritt", "clip_verschoben") not in folge[:i_kill]
    # the restarted page server meets a core that still writes: nothing stops the take before the reopen, nor during the other kills
    assert folge.index(("laufdatei_da",)) < folge.index(("oeffnen",), i_kill)
    assert folge.index(("aufnahme_beenden",)) > folge.index(("kill", "wirt-arr1"))   # only at the very end of the run
    assert folge.index(("oeffnen",), folge.index(("aufnahme_beenden",))) < folge.index(("aufnahme_nach_oeffnen",))
    a = bericht["aufnahme"]
    assert a["laufdatei_gefunden"] and a["laufdatei_entfernt"] and a["als_wiederhergestellt_gelistet"]
    assert a["take_dauer_s"] >= a["verstrichen_s"] > 0
    assert all(w["waechst"] for w in a["waise"]) and a["waise_beendet_durch"].startswith("nothing")   # reported, not papered over
    assert [k["einheit"] for k in bericht["kills"]] == ["oberflaeche", "leitstand", "kern", "wirt-arr1"]   # the four plain kills, same order


def test_report_names_what_ended_the_orphan_take():
    f = FakeRec(Uhr(), endet_bei_kern=True)
    code, bericht = kt.lauf(f, aufnahme=True)
    assert code == 0
    assert "core kill" in bericht["aufnahme"]["waise_beendet_durch"]
    assert "what ended the orphan take: after the core kill" in kt.bericht_md(bericht)


def test_aborted_run_does_not_leave_the_take_running():
    class Tot(FakeRec):
        def seite_antwortet(self):
            return self.gerade_gekillt != "leitstand"
    f = Tot(Uhr())
    code, bericht = kt.lauf(f, aufnahme=True)
    assert code == 1 and f.beendet


def test_report_fails_when_run_file_missing_after_rec_kill():
    f = FakeRec(Uhr(), laufdatei_gefunden=False)
    code, bericht = kt.lauf(f, aufnahme=True)
    assert code == 1
    assert bericht["aufnahme"]["laufdatei_gefunden"] is False
    assert any("run file" in b for b in bericht["befunde"])
    assert "recording" in bericht["ausgang"]


def test_report_fails_when_take_shorter_than_elapsed():
    f = FakeRec(Uhr(), take_dauer_s=1.0)
    code, bericht = kt.lauf(f, aufnahme=True)
    assert code == 1
    assert bericht["aufnahme"]["take_dauer_s"] < bericht["aufnahme"]["verstrichen_s"]
    assert any("shorter" in b for b in bericht["befunde"])
    # a take that is not listed as recovered and a run file that stays are failures as well
    for kw in ({"gelistet": False}, {"laufdatei_entfernt": False}):
        code, _ = kt.lauf(FakeRec(Uhr(), **kw), aufnahme=True)
        assert code == 1, kw


def test_plain_run_without_flag_has_no_recording_fields():
    f = FakeRec(Uhr())
    code, bericht = kt.lauf(f)
    assert code == 0
    assert "aufnahme" not in bericht
    assert ("schritt", "aufnahme") not in f.log
    assert not any(e[0] in ("aufnahme_beenden", "laufdatei_da", "aufnahme_nach_oeffnen", "waise_messen") for e in f.log)
    assert "Recording part" not in kt.bericht_md(bericht)


# ---------------------------------------------------------------- summary lines

def test_summary_lines_one_per_kill_and_pass():
    rep = {"kills": [{"kill": "page server", "einheit": "oberflaeche", "bereit": True, "bereit_nach_s": 1.69, "verloren": False},
                     {"kill": "core", "einheit": "kern", "bereit": True, "bereit_nach_s": 0.44, "verloren": False}],
           "verloren": False, "befunde": [], "ausgang": "no acknowledged change lost"}
    assert kt.summary_lines(rep) == ["KILL page server unit=oberflaeche ready=yes ready_s=1.69 lost=no",
                                     "KILL core unit=kern ready=yes ready_s=0.44 lost=no", "KILL RESULT PASS"]


def test_summary_lines_fail_on_lost_unknown_or_finding():
    base = {"kill": "core", "einheit": "kern", "bereit": True, "bereit_nach_s": 0.44, "verloren": False}
    unknown = {"kills": [dict(base, verloren=None)], "verloren": None, "befunde": [], "ausgang": "x"}
    assert kt.summary_lines(unknown) == ["KILL core unit=kern ready=yes ready_s=0.44 lost=unknown", "KILL RESULT FAIL x"]
    finding = {"kills": [base], "verloren": False, "befunde": ["late"], "ausgang": "y"}
    assert kt.summary_lines(finding)[-1] == "KILL RESULT FAIL y"
    not_ready = {"kills": [dict(base, bereit=False)], "verloren": False, "befunde": [], "ausgang": "z"}
    assert kt.summary_lines(not_ready) == ["KILL core unit=kern ready=no ready_s=0.44 lost=no", "KILL RESULT FAIL z"]


# ---------------------------------------------------------------- the instrument host to kill (--host)

def test_plan_for_the_default_host_is_the_unchanged_kill_plan():
    assert kt.plan_for("arr1") == kt.KILL_PLAN
    assert kt.KILL_PLAN[-1].einheit == "wirt-arr1" and kt.KILL_PLAN[-1].probe == ""


def test_plan_for_a_shipped_host_replaces_only_the_fourth_kill():
    for host in ("bass", "melodie"):
        plan = kt.plan_for(host)
        assert [k.einheit for k in plan] == ["oberflaeche", "leitstand", "kern", f"wirt-{host}"]
        assert plan[:3] == kt.KILL_PLAN[:3]
        assert plan[3].name == "instrument host" and plan[3].nach == "knopf_antwort" and plan[3].probe == "host"
        assert kt.einheit("a", plan[3].einheit) == f"cypherdj-wirt-{host}-a"
    for schlecht in ("surge", "arr2", "", "bass-a", None):
        with pytest.raises(ValueError):
            kt.plan_for(schlecht)


def test_units_observed_follow_the_plan():
    assert kt.all_units(kt.KILL_PLAN) == kt.ALLE_EINHEITEN == ("kern", "notbahn", "leitstand", "oberflaeche", "wirt-arr1")
    assert kt.all_units(kt.plan_for("bass")) == ("kern", "notbahn", "leitstand", "oberflaeche", "wirt-bass")


def test_option_host_defaults_to_arr1_and_takes_only_known_hosts(capsys):
    assert kt.parse_args(["--instanz", "a"]).host == "arr1"
    assert kt.parse_args(["--instanz", "a", "--host", "bass", "--summary"]).host == "bass"
    assert kt.parse_args(["--instanz", "a", "--host", "melodie"]).host == "melodie"
    for schlecht in (["--host", "surge"], ["--host"], ["--host", "wirt-bass"]):
        with pytest.raises(SystemExit) as e:
            kt.parse_args(["--instanz", "a", *schlecht])
        assert e.value.code == 2
    capsys.readouterr()


PW_LINK = ("cypherdj-kern-a:midi_aus_1\n"
           "  |-> cypherdj-wirt-bass-a:events-in\n"
           "cypherdj-kern-a:midi_aus_2\n"
           "cypherdj-wirt-bass-a:events-in\n"
           "  |<- cypherdj-kern-a:midi_aus_1\n"
           "cypherdj-wirt-bass-a:audio-out1\n"
           "  |-> cypherdj-kern-a:rueck_erz_2_L\n"
           "cypherdj-wirt-bass-a:audio-out2\n"
           "  |-> cypherdj-kern-a:rueck_erz_2_R\n"
           "Midi Through:Midi Through Port-0\n")


def test_read_links_reads_both_directions_of_pw_link_l():
    k = kt.read_links(PW_LINK)
    assert ("cypherdj-kern-a:midi_aus_1", "cypherdj-wirt-bass-a:events-in") in k
    assert ("cypherdj-wirt-bass-a:audio-out2", "cypherdj-kern-a:rueck_erz_2_R") in k
    assert len(k) == 3   # the MIDI edge is listed from both of its ends and counts once
    assert kt.read_links("") == set()


def test_host_links_names_the_three_edges_of_the_host_group():
    assert kt.host_links("a", "bass") == [("cypherdj-kern-a:midi_aus_1", "cypherdj-wirt-bass-a:events-in"),
                                           ("cypherdj-wirt-bass-a:audio-out1", "cypherdj-kern-a:rueck_erz_2_L"),
                                           ("cypherdj-wirt-bass-a:audio-out2", "cypherdj-kern-a:rueck_erz_2_R")]
    assert kt.host_links("c", "melodie")[0] == ("cypherdj-kern-c:midi_aus_2", "cypherdj-wirt-melodie-c:events-in")
    assert kt.host_links("c", "melodie")[2][1] == "cypherdj-kern-c:rueck_erz_3_R"
    with pytest.raises(ValueError):
        kt.host_links("a", "arr1")


def test_missing_links_lists_what_pw_link_does_not_show():
    assert kt.missing_links(PW_LINK, "a", "bass") == []
    ohne = PW_LINK.replace("  |-> cypherdj-kern-a:rueck_erz_2_R\n", "")
    assert kt.missing_links(ohne, "a", "bass") == ["cypherdj-wirt-bass-a:audio-out2 -> cypherdj-kern-a:rueck_erz_2_R"]
    assert len(kt.missing_links("", "a", "bass")) == 3


GUT = {"pid": 200, "bereit": True, "answers": True, "params": ["cutoff", "res"], "missing_links": []}
BASIS = dict(GUT, pid=100)


def test_host_back_problems_is_empty_only_when_every_part_of_the_probe_holds():
    assert kt.host_back_problems(BASIS, GUT) == []
    assert any("pid 100" in g for g in kt.host_back_problems(BASIS, dict(GUT, pid=100)))                     # stale status file of the killed process
    assert any("status file" in g for g in kt.host_back_problems(BASIS, dict(GUT, pid=None)))
    assert any("bereit" in g for g in kt.host_back_problems(BASIS, dict(GUT, bereit=False)))
    assert any("socket" in g for g in kt.host_back_problems(BASIS, dict(GUT, answers=False, params=None)))
    assert any("parameter" in g for g in kt.host_back_problems(BASIS, dict(GUT, params=["cutoff"])))
    assert any("rueck_erz_2_R" in g for g in kt.host_back_problems(BASIS, dict(GUT, missing_links=["w:audio-out2 -> cypherdj-kern-a:rueck_erz_2_R"])))
    # a host that answers without a parameter list before (not a VST3 host) is judged on the answer alone
    assert kt.host_back_problems(dict(BASIS, params=None), dict(GUT, params=None)) == []


def test_baseline_problems_names_why_the_host_cannot_be_killed_meaningfully():
    assert kt.baseline_problems(BASIS) == []
    assert kt.baseline_problems(dict(BASIS, pid=None))
    assert kt.baseline_problems(dict(BASIS, bereit=False))
    assert kt.baseline_problems(dict(BASIS, answers=False))
    assert any("rueck_erz_2_L" in g for g in kt.baseline_problems(dict(BASIS, missing_links=["x -> y:rueck_erz_2_L"])))


class FakeWirt(Fake):
    """Fake instance whose fourth kill hits a shipped host (wirt-bass): the status file of the killed process stays for `stale_s`
    after the kill (as on the real machine: instrument_host.py writes it only when the new process is ready)."""
    HOST = "wirt-bass"

    def __init__(self, uhr, stale_s=0.0, answers=True, params_after=("cutoff", "res"), missing_links_after=(), bad_baseline=False, stale_pid_only=False, **kw):
        super().__init__(uhr, **kw)
        self.neustarts[self.HOST] = 0
        self.stale_s = stale_s
        self.answers = answers
        self.params_after = list(params_after)
        self.missing_links_after = list(missing_links_after)
        self.bad_baseline = bad_baseline
        self.stale_pid_only = stale_pid_only   # during stale_s everything looks fine except that the status file still names the killed process
        self.host_kill_zeit = None

    def kill(self, einheit):
        if einheit == self.HOST:
            self.host_kill_zeit = self.uhr.jetzt()
        return super().kill(einheit)

    def host_state(self, einheit):
        self.log.append(("host_state", einheit))
        assert einheit == self.HOST
        if self.host_kill_zeit is None:
            return dict(BASIS, answers=not self.bad_baseline, params=None if self.bad_baseline else ["cutoff", "res"])
        if self.uhr.jetzt() - self.host_kill_zeit < self.stale_s:
            if self.stale_pid_only:
                return dict(BASIS)
            return {"pid": 100, "bereit": True, "answers": False, "params": None, "missing_links": ["not linked"]}
        return {"pid": 200, "bereit": True, "answers": self.answers, "params": self.params_after if self.answers else None,
                "missing_links": self.missing_links_after}


PLAN_BASS = kt.plan_for("bass")


def test_host_variant_kills_the_shipped_host_after_the_second_knob_and_never_the_surge_host():
    f = FakeWirt(Uhr())
    code, bericht = kt.lauf(f, plan=PLAN_BASS)
    assert code == 0, bericht
    kills = [e for e in f.log if e[0] == "kill"]
    assert kills == [("kill", "oberflaeche"), ("kill", "leitstand"), ("kill", "kern"), ("kill", "wirt-bass")]
    ereignisse = [e for e in f.log if e[0] in ("schritt", "kill")]
    assert ereignisse[ereignisse.index(("kill", "wirt-bass")) - 1] == ("schritt", "knopf_antwort")
    assert [k["einheit"] for k in bericht["kills"]] == ["oberflaeche", "leitstand", "kern", "wirt-bass"]
    assert set(bericht["kills"][3]["restarts_alle_vor"]) == {"kern", "notbahn", "leitstand", "oberflaeche", "wirt-bass"}
    # the surge track stays in the project the other kills compare against: the project is the same in both variants
    assert ("schritt", "spur_surge") in f.log


def test_host_variant_reads_the_host_before_the_kill_and_only_for_the_host_kill():
    f = FakeWirt(Uhr())
    kt.lauf(f, plan=PLAN_BASS)
    i_kill = f.log.index(("kill", "wirt-bass"))
    assert ("host_state", "wirt-bass") in f.log[:i_kill]            # the state before the kill is the reference of the probe
    assert ("host_state", "wirt-bass") in f.log[i_kill:]
    assert not [e for e in f.log[:f.log.index(("kill", "kern"))] if e[0] == "host_state"]


def test_default_path_never_asks_the_probe():
    f = FakeWirt(Uhr())
    f.neustarts["wirt-arr1"] = 0
    code, bericht = kt.lauf(f)
    assert code == 0 and not [e for e in f.log if e[0] == "host_state"]
    assert "host_probe" not in bericht["kills"][3] and bericht["kills"][3]["einheit"] == "wirt-arr1"


def test_host_variant_summary_has_four_lines_with_the_host_unit():
    code, bericht = kt.lauf(FakeWirt(Uhr()), plan=PLAN_BASS)
    z = kt.summary_lines(bericht)
    assert len(z) == 5 and z[-1] == "KILL RESULT PASS"
    assert z[3].startswith("KILL instrument host unit=wirt-bass ready=yes ready_s=") and z[3].endswith("lost=no")


def test_host_probe_waits_for_the_new_process_not_for_the_stale_status_file():
    f = FakeWirt(Uhr(), stale_s=6.0)
    code, bericht = kt.lauf(f, plan=PLAN_BASS)
    assert code == 0, bericht
    assert bericht["kills"][3]["bereit_nach_s"] >= 6.0
    assert bericht["kills"][3]["host_probe"]["after"]["pid"] == 200


def test_host_probe_does_not_accept_a_status_file_that_only_differs_by_the_old_pid():
    code, bericht = kt.lauf(FakeWirt(Uhr(), stale_s=6.0, stale_pid_only=True), plan=PLAN_BASS)
    assert code == 0 and bericht["kills"][3]["bereit_nach_s"] >= 6.0
    code, bericht = kt.lauf(FakeWirt(Uhr(), stale_s=9999.0, stale_pid_only=True), plan=PLAN_BASS)   # never replaced: not ready, the finding names the pid
    assert code == 1 and any("still names the killed process" in b for b in bericht["kills"][3]["befund"])


def test_host_that_never_answers_again_fails_with_the_reason():
    code, bericht = kt.lauf(FakeWirt(Uhr(), answers=False), plan=PLAN_BASS)
    assert code == 1
    k = bericht["kills"][3]
    assert k["bereit"] is False and any("socket" in b for b in k["befund"])
    z = kt.summary_lines(bericht)
    assert z[3].startswith("KILL instrument host unit=wirt-bass ready=no") and z[-1].startswith("KILL RESULT FAIL")


def test_host_that_comes_back_without_its_links_or_with_fewer_parameters_fails():
    code, bericht = kt.lauf(FakeWirt(Uhr(), missing_links_after=["cypherdj-kern-a:midi_aus_1 -> cypherdj-wirt-bass-a:events-in"]), plan=PLAN_BASS)
    assert code == 1 and any("midi_aus_1" in b for b in bericht["kills"][3]["befund"])
    code, bericht = kt.lauf(FakeWirt(Uhr(), params_after=("cutoff",)), plan=PLAN_BASS)
    assert code == 1 and any("parameter" in b for b in bericht["kills"][3]["befund"])


def test_lost_project_change_after_the_host_kill_still_fails_the_run():
    code, bericht = kt.lauf(FakeWirt(Uhr(), verlust=("wirt-bass", "letzter")), plan=PLAN_BASS)
    assert code == 1 and bericht["kills"][3]["verloren"] is True and bericht["kills"][3]["pfade_platte"] == ["letzter"]


def test_host_that_is_not_usable_before_the_kill_is_a_setup_problem_and_is_not_killed():
    f = FakeWirt(Uhr(), bad_baseline=True)
    code, bericht = kt.lauf(f, plan=PLAN_BASS)
    assert code == 2 and ("kill", "wirt-bass") not in f.log
    assert "wirt-bass" in bericht["ausgang"] and len(bericht["kills"]) == 3


def test_report_names_what_the_host_probe_saw():
    code, bericht = kt.lauf(FakeWirt(Uhr()), plan=PLAN_BASS)
    md = kt.bericht_md(bericht)
    assert "host probe" in md and "pid 100 -> 200" in md


# ---------------------------------------------------------------- precheck of the instance for a shipped host

class StubUmg:
    """The part of EchteUmgebung that vorpruefung() reads."""
    i = "a"
    djk = "/nonexistent"

    def __init__(self, wirt_aktiv, basis=BASIS):
        self.uhr = Uhr()
        self.wirt_aktiv = wirt_aktiv
        self.basis = basis

    def _zustand_text(self):
        return "".join(f"  cypherdj-{u}-a  active  pid 5  restarts 0\n" for u in ("kern", "notbahn", "leitstand", "oberflaeche"))

    def aktiv(self, einheit):
        return self.wirt_aktiv.get(einheit, False)

    def seite_antwortet(self): return True
    def kern_generation(self): return 5
    def schlaf(self, s): self.uhr.schlaf(s)
    def jetzt(self): return self.uhr.jetzt()
    def host_state(self, einheit): return self.basis


def test_precheck_for_a_shipped_host_never_starts_the_surge_host(monkeypatch):
    def nie(*a, **k):
        raise AssertionError("the precheck must not start anything for a shipped host")
    monkeypatch.setattr(kt.subprocess, "run", nie)
    kt.vorpruefung(StubUmg({"wirt-bass": True}), "bass")


def test_precheck_for_a_shipped_host_refuses_a_host_that_is_not_running_or_not_usable(monkeypatch):
    monkeypatch.setattr(kt.subprocess, "run", lambda *a, **k: (_ for _ in ()).throw(AssertionError("nothing may be started")))
    with pytest.raises(kt.Einrichtungsfehler, match="cypherdj-wirt-bass-a is not active"):
        kt.vorpruefung(StubUmg({}), "bass")
    with pytest.raises(kt.Einrichtungsfehler, match="wirt-bass"):
        kt.vorpruefung(StubUmg({"wirt-bass": True}, basis=dict(BASIS, answers=False)), "bass")


def test_precheck_for_the_default_host_still_starts_the_surge_host_when_needed(monkeypatch):
    umg = StubUmg({})
    aufrufe = []

    def run(cmd, **k):
        aufrufe.append(cmd)
        umg.wirt_aktiv["wirt-arr1"] = True
        return None
    monkeypatch.setattr(kt.subprocess, "run", run)
    kt.vorpruefung(umg)
    assert len(aufrufe) == 1 and aufrufe[0][-1] == "--arr1" and "--instanz" in aufrufe[0]


# ---------------------------------------------------------------- the host socket question (real unix socket, fake host)

def _host_server(pfad, antwort_bytes):
    """A one-shot fake host: reads one line, answers `antwort_bytes`, closes (as Zeilenserver does). Returns the received line holder."""
    import socket
    import threading
    srv = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    srv.bind(pfad)
    srv.listen(1)
    erhalten = []

    def lauf():
        c, _ = srv.accept()
        erhalten.append(c.recv(4096))
        c.sendall(antwort_bytes)
        c.close()
        srv.close()
    t = threading.Thread(target=lauf, daemon=True)
    t.start()
    return erhalten, t


def test_host_ask_sends_the_params_line_and_reads_the_sorted_names(tmp_path):
    sock = str(tmp_path / "w.sock")
    erhalten, t = _host_server(sock, b'{"ok": true, "params": {"res": 0.1, "cutoff": 0.5}}\n')
    assert kt.EchteUmgebung._host_ask(sock) == (True, ["cutoff", "res"])
    t.join(2)
    assert erhalten == [b'{"befehl":"params"}\n']


def test_host_ask_counts_a_refusal_as_an_answer_without_names(tmp_path):
    sock = str(tmp_path / "w.sock")
    _, t = _host_server(sock, b'{"ok": false, "fehler": "params: unknown"}\n')
    assert kt.EchteUmgebung._host_ask(sock) == (True, None)
    t.join(2)


def test_host_ask_without_a_host_or_with_garbage_is_no_answer(tmp_path):
    assert kt.EchteUmgebung._host_ask(str(tmp_path / "gone.sock")) == (False, None)
    sock = str(tmp_path / "w.sock")
    _, t = _host_server(sock, b"not json\n")
    assert kt.EchteUmgebung._host_ask(sock) == (False, None)
    t.join(2)
