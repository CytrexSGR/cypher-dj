import unittest

import measure_null as m


class VergleicheAbdruecke(unittest.TestCase):
    def test_gleiche_abdruecke_sind_gleich(self):
        text = "demo.json None 0x01\ndemo.json Some(0.5) 0x02\n"
        r = m.vergleiche_abdruecke(text, text)
        self.assertEqual((r["verglichen"], r["abweichend"], r["nur_alt"], r["nur_neu"]), (2, [], [], []))

    def test_abweichung_wird_benannt(self):
        alt = "a.json None 0x01\nb.json None 0x02\n"
        neu = "a.json None 0x01\nb.json None 0x03\n"
        r = m.vergleiche_abdruecke(alt, neu)
        self.assertEqual(r["verglichen"], 2)
        self.assertEqual(r["abweichend"], ["b.json None"])

    def test_nur_auf_einer_seite_zaehlt_nicht_als_abweichung(self):
        r = m.vergleiche_abdruecke("a 1 0x01\nalt_only 1 0x05\n", "a 1 0x01\nneu_only 1 0x06\n")
        self.assertEqual((r["verglichen"], r["abweichend"], r["nur_alt"], r["nur_neu"]), (1, [], ["alt_only 1"], ["neu_only 1"]))

    def test_name_mit_leerzeichen(self):
        r = m.vergleiche_abdruecke("synthetisch,\"rate\":7.0 form 0 0x01\n", "synthetisch,\"rate\":7.0 form 0 0x02\n")
        self.assertEqual(r["abweichend"], ['synthetisch,"rate":7.0 form 0'])


class Bestaende(unittest.TestCase):
    """The engine null proofs: one table, one test file each, named like the mode."""

    def test_beide_modi_sind_registriert(self):
        self.assertEqual(sorted(m.BESTAENDE), ["glatt-bestand", "lfo-bestand"])

    def test_jeder_modus_hat_testdatei_umgebungsvariable_und_alten_stand(self):
        for name, b in m.BESTAENDE.items():
            self.assertTrue((m.HIER / "tests" / f"{b['test']}.rs").exists(), name)
            self.assertTrue(b["env"].endswith("_AUS"), name)
            self.assertTrue(b["alt"], name)

    def test_der_alte_stand_von_glatt_liegt_vor_der_erweiterung(self):
        self.assertNotEqual(m.BESTAENDE["glatt-bestand"]["alt"], m.BESTAENDE["lfo-bestand"]["alt"])


if __name__ == "__main__":
    unittest.main()
