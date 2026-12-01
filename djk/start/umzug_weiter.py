"""umzug_weiter.py: continuation of an interrupted move, rules U1..U7 and Z1..Z5 (split from umzug.py, which must not grow)

`u` is the umzug module (passed in, not imported: umzug may run as __main__, and tests patch names on it). Every helper is
called through `u`, so a patched name is seen here exactly as before the split.
"""
from __future__ import annotations

import glob
import os
import shutil
from pathlib import Path


def setze_fort(u, b: dict, o: dict, art: str, ausfuehren: bool, g, env) -> None:
    alt, neu = o["alt"], o["neu"]
    j = u._lies_journal(art, env) or {}
    richtung, schritt = j.get("richtung"), j.get("schritt")
    b.update(aktion="fortsetzung", modus=j.get("modus"))
    a = "link" if u._link_auf(alt, neu) else "echt" if u._echt(alt) else "fehlt" if not os.path.lexists(alt) else "fremd"
    n = "echt" if u._echt(neu) else "fehlt" if not os.path.lexists(neu) else "fremd"
    link, teil = os.path.lexists(alt + u.LINK), os.path.lexists(neu + u.TEIL)
    kopien = sorted(glob.glob(glob.escape(alt + u.ALTKOPIE) + "*"))
    rueck, rueck_teil = u._echt(alt + u.ZURUECK), os.path.lexists(alt + u.ZURUECK_TEIL)
    eintraege = {"journal": f"{richtung}/{schritt}", "alt": a, "neu": n, "umzug_link": link, "umzug_teil": teil,
                 "umzug_alt": len(kopien), "umzug_zurueck": rueck, "umzug_zurueck_teil": rueck_teil}
    regel = "U7"
    if a == "link" and n == "echt" and not (link or teil or rueck or rueck_teil):
        regel = "U3"
    elif richtung == "hin" and not (rueck or rueck_teil):
        if schritt == "begonnen" and a == "echt" and n == "fehlt" and not teil:
            regel = "U1"
        elif schritt == "begonnen" and a == "echt" and n == "fehlt" and teil and not link:
            regel = "U4"
        elif schritt in ("begonnen", "kopiert", "verschoben") and a == "fehlt" and n == "echt" and link and not teil:
            regel = "U2"                                                 # "kopiert": a second crash, inside rule U6
        elif schritt in ("begonnen", "kopiert") and j.get("modus") == "kopie" and a == "echt" and n == "echt" \
                and not (link or teil):
            regel = "U5"                                                 # "begonnen": the crash came right after s3c
        elif schritt in ("kopiert", "verschoben") and a == "fehlt" and n == "echt" and kopien and not (link or teil):
            regel = "U6"                                                 # "kopiert": the crash came right after s4c
    elif richtung == "zurueck" and not (link or teil):
        if schritt in ("begonnen", "verschoben") and a == "link" and n == "fehlt" and rueck and not rueck_teil:
            regel = "Z1"
        elif schritt == "verschoben" and a == "fehlt" and n == "fehlt" and rueck and not rueck_teil:
            regel = "Z2"
        elif schritt == "begonnen" and a == "link" and n == "echt" and rueck_teil and not rueck:
            regel = "Z3"
        elif schritt == "verschoben" and a == "echt" and n == "fehlt" and not (rueck or rueck_teil):
            regel = "Z4"                                                 # the crash came right after r3: all is back
        elif schritt == "begonnen" and a == "link" and n == "echt" and rueck and not rueck_teil:
            regel = "Z5"                                                 # cross device: copied back, the home not yet set aside
    b["regel"] = regel
    if regel == "U7":
        hinweis = (f"Nothing was changed. The entries show what exists at {alt} and {neu}. By hand: make sure the data is "
                   f"complete in one of them (a real folder at the old place, or the new place with the old one as a link to "
                   f"it), remove leftover *.umzug-* entries you have checked, then delete {u._journal_pfad(art, env)}.")
        return u._ablehnen(b, "unterbrochen_unklar", 4, eintraege=eintraege, hinweis=hinweis)
    gruende = g.belegt(Path(alt))
    if gruende:
        return u._ablehnen(b, "; ".join(gruende), 3)
    if not ausfuehren:
        b["ergebnis"] = "ok"
        return
    if regel == "U1":
        if link:
            os.unlink(alt + u.LINK)
        u._starte_hin(b, o, art, True, g, env)
    elif regel == "U4":
        shutil.rmtree(neu + u.TEIL)
        u._starte_hin(b, o, art, True, g, env)
    elif regel == "U2":
        u._s4(b, o, art, env)
    elif regel == "U3":
        u._journal(art, env, schritt="fertig")
        b["ergebnis"] = "ok"
    elif regel == "U5":
        m = u.manifest(alt)
        diff = u._unterschiede(m, u.manifest(neu))
        if diff:                                                         # the old place went on after the copy: the copy is stale
            shutil.rmtree(neu)                                           # neu is only the copy here (alt is real, no link yet)
            b["verworfen"] = diff[:5]
            u._starte_hin(b, o, art, True, g, env)
        else:
            u._schreibe_manifest(art, env, m, alt)
            u._journal(art, env, schritt="kopiert")
            u._s4c(b, o, art, g, env)
    elif regel == "U6":
        u._s5c(b, o, art, g, env)
    elif regel in ("Z1", "Z2"):
        u._journal(art, env, schritt="verschoben")                         # before r2, so a second crash finds rule Z2 or Z4
        u._r2_r3(b, o, art, g, env)
    elif regel == "Z4":
        u._journal(art, env, schritt="fertig")
        b["ergebnis"] = "ok"
    elif regel == "Z5":
        diff = u.vergleiche(neu, alt + u.ZURUECK)
        if diff:                                                         # the new place went on after the copy back: copy again
            shutil.rmtree(alt + u.ZURUECK)                                 # only the copy; the data is at neu, alt links to it
            b["verworfen"] = diff[:5]
            u._setze_journal(art, env, {**j, "schritt": "fertig"})
            u._starte_zurueck(b, o, art, True, g, env)
        else:
            u._neu_beiseite(b, o, g)
            u._journal(art, env, schritt="verschoben")
            u._r2_r3(b, o, art, g, env)
    elif regel == "Z3":
        shutil.rmtree(alt + u.ZURUECK_TEIL)
        u._setze_journal(art, env, {**j, "schritt": "fertig"})             # back to "moved", then start the way back again
        u._starte_zurueck(b, o, art, True, g, env)
