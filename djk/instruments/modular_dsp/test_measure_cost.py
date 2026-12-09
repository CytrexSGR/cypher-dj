import contextlib
import io
import itertools
import json
import unittest

import measure_cost as m


def ergebnis(p50):
    return {"graph": "g", "stimmen": 8, "block": 256, "p50_us": p50, "p99_us": p50 * 2, "p999_us": p50 * 3}


class Faelschung:
    """Fakes loadavg, the process check, the clock and the measurement."""

    def __init__(self, last, bau=False):
        self.last, self.bau, self.t = last, bau, 0.0
        self.aufrufe = []

    def einsetzen(self):
        self.alt = (m.lade_last, m.bau_laeuft, m.schlafe, m.jetzt, m.fuehre_aus)
        m.lade_last = lambda: self.last
        m.bau_laeuft = lambda: self.bau
        m.schlafe = self._schlafe
        m.jetzt = lambda: self.t
        m.fuehre_aus = self._aus

    def zurueck(self):
        m.lade_last, m.bau_laeuft, m.schlafe, m.jetzt, m.fuehre_aus = self.alt

    def _schlafe(self, s):
        self.t += s

    def _aus(self, binary, graph, stimmen, leerlauf=False):
        if leerlauf:
            self.aufrufe.append("leerlauf")
            return self.leerlauf
        self.aufrufe.append(graph)
        return ergebnis(200.0 if graph == "alt" else 300.0)

    leerlauf = {"graph": "g", "stimmen": 8, "block": 256, "p50_us": 4.0, "p99_us": 6.0, "p999_us": 9.0, "leerlauf": True,
                "schlaeft": True, "schlaf_nach_s": 3.0}


class MesseKosten(unittest.TestCase):
    def lauf(self, f, **kw):
        f.einsetzen()
        self.addCleanup(f.zurueck)
        return m.messe("bin", "neu", 8, 5, 1800, **kw)

    def test_hohe_last_ganze_wartezeit_gibt_relativ_mit_verhaeltnissen(self):
        f = Faelschung(last=5.0)
        r = self.lauf(f, vergleich="alt")
        self.assertEqual(r["modus"], "relativ")
        self.assertTrue(r["vorlaeufig"])
        self.assertAlmostEqual(r["verhaeltnis_p50"], 1.5)
        self.assertAlmostEqual(r["verhaeltnis_p99"], 1.5)
        self.assertEqual(f.aufrufe, ["alt", "neu"] * 5)  # ABABABABAB
        self.assertGreaterEqual(f.t, 1800)

    def test_niedrige_last_gibt_ruhig(self):
        f = Faelschung(last=0.5)
        r = self.lauf(f)
        self.assertEqual(r["modus"], "ruhig")
        self.assertEqual(r["neu"]["angenommen"], 5)
        self.assertEqual(r["neu"]["p50_us"], 300.0)
        self.assertTrue(all(not x["verworfen"] and x["load1_vor"] == 0.5 for x in r["laeufe"]))

    def test_last_nach_dem_lauf_darf_bis_2_5_steigen(self):
        # before 1.9 (<= 2.0), after 2.4 (<= 2.5): accepted; after 2.6: discarded
        for nach, verworfen in ((2.4, False), (2.6, True)):
            f = Faelschung(last=1.9)
            f.einsetzen()
            self.addCleanup(f.zurueck)
            aus = m.fuehre_aus

            def lauf(binary, graph, stimmen, f=f, nach=nach, aus=aus):
                f.last = nach
                return aus(binary, graph, stimmen)
            m.fuehre_aus = lauf
            r = m.messe_einmal("bin", "neu", 8, "ruhig")
            self.assertEqual(r["verworfen"], verworfen, nach)
            self.assertEqual(r["load1_vor"], 1.9)
            self.assertEqual(r["load1_nach"], nach)

    def test_uebersetzer_laeuft_verwirft_den_lauf(self):
        f = Faelschung(last=0.5, bau=True)
        r = self.lauf(f)
        self.assertEqual(f.aufrufe.count("neu"), 5)  # relativ mode ran
        self.assertEqual(r["modus"], "relativ")
        # a compiler that appears during a run discards it, then the run is repeated
        g = Faelschung(last=0.5)
        zustand = itertools.chain([False, False, True], itertools.repeat(False))  # wait check, before check: quiet; after check: compiler
        g.einsetzen()
        self.addCleanup(g.zurueck)
        m.bau_laeuft = lambda: next(zustand)
        r = m.messe("bin", "neu", 8, 2, 1800)
        self.assertEqual(r["modus"], "ruhig")
        self.assertEqual(sum(x["verworfen"] for x in r["laeufe"]), 1)
        self.assertEqual(r["neu"]["angenommen"], 2)


class MaxAnteil(unittest.TestCase):
    """`--max-anteil F`: exit 3 when the worst accepted p99 is above F of the block time (256 / 48000 s = 5333 us).
    The fake measures p99 = 600 us, i.e. 0.1125 of the block time."""

    def main(self, f, *args):
        f.einsetzen()
        self.addCleanup(f.zurueck)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = m.main(["--graph", "g.json", "--binary", "bin", "--wiederholungen", "2", *args])
        zeilen = [json.loads(z) for z in out.getvalue().splitlines() if z.startswith("{")]
        return code, zeilen[-1]

    def test_ueber_der_grenze_gibt_exit_3(self):
        code, summe = self.main(Faelschung(last=0.5), "--max-anteil", "0.03")
        self.assertEqual(code, 3)
        self.assertTrue(summe["ueber_grenze"])

    def test_unter_der_grenze_gibt_exit_0(self):
        code, summe = self.main(Faelschung(last=0.5), "--max-anteil", "0.2")
        self.assertEqual(code, 0)
        self.assertFalse(summe["ueber_grenze"])

    def test_ohne_option_gibt_exit_0_und_nennt_trotzdem_den_anteil(self):
        code, summe = self.main(Faelschung(last=0.5))
        self.assertEqual(code, 0)
        self.assertNotIn("ueber_grenze", summe)
        self.assertAlmostEqual(summe["anteil_p99"], 600.0 / (256 / 48000 * 1e6), places=6)

    def test_zusammenfassung_nennt_anteil_und_grenze(self):
        _, summe = self.main(Faelschung(last=0.5), "--max-anteil", "0.12")
        self.assertAlmostEqual(summe["anteil_p99"], 0.1125, places=4)
        self.assertEqual(summe["max_anteil"], 0.12)

    def test_massgebend_ist_der_schlechteste_angenommene_lauf_nicht_der_median(self):
        laeufe = [dict(ergebnis(p50), verworfen=False) for p50 in (100.0, 100.0, 1000.0)]
        z = m.zusammen(laeufe)
        self.assertEqual(z["p50_us"], 100.0)
        self.assertAlmostEqual(z["anteil_p99"], 2000.0 / (256 / 48000 * 1e6), places=6)
        # a discarded run does not count
        laeufe.append(dict(ergebnis(9000.0), verworfen=True))
        self.assertAlmostEqual(m.zusammen(laeufe)["anteil_p99"], 2000.0 / (256 / 48000 * 1e6), places=6)

    def test_ohne_angenommenen_lauf_kein_anteil_und_keine_aussage(self):
        self.assertEqual(m.zusammen([dict(ergebnis(5.0), verworfen=True)]), {"angenommen": 0})


class Leerlauf(unittest.TestCase):
    """`--leerlauf`: p99 of an idle voice (gate low past the hold time, host asleep) against the playing one, at most one tenth;
    a voice that never falls asleep misses. Playing p99 is 600 us in the fake."""

    def main(self, leerlauf, *args):
        f = Faelschung(last=0.5)
        f.leerlauf = dict(Faelschung.leerlauf, **leerlauf)
        f.einsetzen()
        self.addCleanup(f.zurueck)
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            code = m.main(["--graph", "g.json", "--binary", "bin", "--wiederholungen", "2", "--leerlauf", *args])
        zeilen = [json.loads(z) for z in out.getvalue().splitlines() if z.startswith("{")]
        return code, zeilen[-1], f

    def test_ein_zehntel_oder_weniger_besteht(self):
        code, summe, f = self.main({"p99_us": 60.0})
        self.assertEqual(code, 0)
        self.assertEqual(summe["leerlauf"]["p99_us"], 60.0)
        self.assertAlmostEqual(summe["leerlauf"]["verhaeltnis_p99"], 0.1)
        self.assertFalse(summe["leerlauf"]["zu_teuer"])
        self.assertEqual(f.aufrufe.count("leerlauf"), 1)

    def test_mehr_als_ein_zehntel_gibt_exit_4(self):
        code, summe, _ = self.main({"p99_us": 60.1})
        self.assertEqual(code, 4)
        self.assertTrue(summe["leerlauf"]["zu_teuer"])

    def test_schlaeft_nie_ein_gibt_exit_4_auch_bei_kleinem_p99(self):
        code, summe, _ = self.main({"p99_us": 1.0, "schlaeft": False})
        self.assertEqual(code, 4)
        self.assertFalse(summe["leerlauf"]["schlaeft"])

    def test_die_grenze_geht_vor_den_leerlauf(self):
        code, _, _ = self.main({"p99_us": 1000.0}, "--max-anteil", "0.03")
        self.assertEqual(code, 3)

    def test_ohne_option_wird_nicht_im_leerlauf_gemessen(self):
        f = Faelschung(last=0.5)
        f.einsetzen()
        self.addCleanup(f.zurueck)
        with contextlib.redirect_stdout(io.StringIO()):
            m.main(["--graph", "g.json", "--binary", "bin", "--wiederholungen", "2"])
        self.assertNotIn("leerlauf", f.aufrufe)


if __name__ == "__main__":
    unittest.main()
