"""What the plugin host tells about a parameter beyond name, range and unit (ADR 049): kind, stages with names, curve, group, symbol, output or input.

The host command `beschreibung` (host_control.py) answers one row per parameter, read from Carla's parameter data, ranges, scale points and info. The rows are
ADDITIVE to `info` (which stays as it was): `GET .../parameter` joins them by index. Pure functions over a Carla host object, no engine of their own, so a
recorded answer of Carla (tests/data/plugins_beschreibung/*.json) drives them in the tests.

Row fields (only where they say something):
  index        Carla's parameter index (the key of the project: regler[], lanes)
  symbol       the stable name of the parameter in the plugin (LV2 symbol; VST3 and CLAP: what Carla reports)
  typ          eingang | ausgang   (an output parameter is a meter and is no control)
  hints        names of the Carla hints that are set: boolean integer logarithmic automatable read_only scalepoints custom_text
  gruppe       the plugin's own group of the parameter (Carla groupName: LV2 port group, VST3 unit, CLAP module)
  kommentar    the plugin's own explanation
  art          schalter | liste | ganzzahl | stetig
  stufen       liste: the labels of the scale points, ascending by value
  punkte       liste: the values of the scale points, ascending (the host maps stage i of N to punkte[i], see abbildung_von)
  schritte     ganzzahl: number of integer values (2..128)
  kurve        log: the value runs exponentially over min..max (min > 0)
"""
import math

HINTS = ((0x001, "boolean"), (0x002, "integer"), (0x004, "logarithmic"), (0x020, "automatable"), (0x040, "read_only"), (0x200, "scalepoints"),
         (0x400, "custom_text"))
PARAMETER_OUTPUT = 2
GANZZAHL_MAX = 128   # more integer values than this are a continuous parameter for the hand (ADR 046: steps 2..128)
LISTE_MAX = 128


def _text(x):
    return x.decode("utf-8", "replace") if isinstance(x, bytes) else (x or "")


def beschreibe(h, i):
    """The description row of parameter `i` of plugin 0 of Carla host `h`."""
    info, data, r = h.get_parameter_info(0, i), h.get_parameter_data(0, i), h.get_parameter_ranges(0, i)
    hints = data.get("hints", 0)
    namen = [n for bit, n in HINTS if hints & bit]
    lo, hi = float(r["min"]), float(r["max"])
    z = {"index": i}
    for feld, quelle in (("symbol", "symbol"), ("gruppe", "groupName"), ("kommentar", "comment")):
        t = _text(info.get(quelle)).strip()
        if t:
            z[feld] = t
    z["typ"] = "ausgang" if data.get("type") == PARAMETER_OUTPUT else "eingang"
    if namen:
        z["hints"] = namen
    punkte = []
    for n in range(int(info.get("scalePointCount", 0) or 0)):
        p = h.get_parameter_scalepoint_info(0, i, n)
        punkte.append((float(p["value"]), _text(p.get("label")).strip()))
    punkte = sorted(punkte, key=lambda p: p[0])
    if "scalepoints" in namen and 2 <= len(punkte) <= LISTE_MAX and hi > lo and all(lo <= v <= hi for v, _ in punkte):
        z["art"] = "liste"
        z["stufen"] = [l or _zahl(v) for v, l in punkte]
        z["punkte"] = [v for v, _ in punkte]
    elif "boolean" in namen and hi > lo:
        z["art"] = "schalter"
    elif "integer" in namen and hi > lo and hi - lo + 1 <= GANZZAHL_MAX and (hi - lo).is_integer():
        z["art"] = "ganzzahl"
        z["schritte"] = int(hi - lo) + 1
    else:
        z["art"] = "stetig"
    if "logarithmic" in namen and lo > 0 and hi > lo:
        z["kurve"] = "log"
    return z


def _zahl(v):
    return str(int(v)) if float(v).is_integer() else f"{v:g}"


def beschreibung(h):
    """All rows of the plugin in `h`."""
    return [beschreibe(h, i) for i in range(h.get_parameter_count(0))]


def texte(h, indizes):
    """{index: the plugin's own text of the current value} for the given parameters (Carla get_parameter_text; '' where the plugin has none)."""
    aus = {}
    for i in indizes:
        try:
            aus[str(int(i))] = _text(h.get_parameter_text(0, int(i)))
        except Exception:
            aus[str(int(i))] = ""
    return aus


def abbildung_von(z, lo, hi, lv2=True):
    """How position 0..1 of a page maps to the plugin's value for the row `z`, when the caller asks for the description's mapping (`abbildung: 1`, ADR 049): None = the
    mapping the host always had (LV2: linear over min..max; other formats: the position unchanged), ("liste", [values]) = stage i of N sits on values[i],
    ("ganzzahl",) = the integer lo + round(x * (hi - lo)), ("log",) = exponential over min..max (LV2 only)."""
    if z.get("art") == "liste" and len(z.get("punkte", ())) >= 2:
        return ("liste", [float(v) for v in z["punkte"]])
    if z.get("art") == "ganzzahl" and hi > lo:
        return ("ganzzahl",)
    if lv2 and z.get("kurve") == "log" and lo > 0 and hi > lo:
        return ("log",)
    return None


def abbildungen(zeilen, bereiche, lv2=True):
    """{index: mapping} of the described parameters of `zeilen` (the `beschreibung` rows) over their ranges `bereiche`."""
    aus = {}
    for z in zeilen:
        abb = abbildung_von(z, *bereiche[z["index"]], lv2)
        if abb is not None:
            aus[z["index"]] = abb
    return aus


def aus_position(abb, lo, hi, x):
    """position -> value for a described parameter (`abb` is not None); the old linear mapping for abb None."""
    if abb is None:
        return lo + x * (hi - lo)
    if abb[0] == "liste":
        werte = abb[1]
        return werte[min(len(werte) - 1, max(0, int(round(x * (len(werte) - 1)))))]
    if abb[0] == "ganzzahl":
        return float(round(lo + x * (hi - lo)))
    return lo * math.pow(hi / lo, x)


def nach_position(abb, lo, hi, v):
    if abb is None:
        return 0.0 if hi == lo else min(max((v - lo) / (hi - lo), 0.0), 1.0)
    if abb[0] == "liste":
        werte = abb[1]
        n = min(range(len(werte)), key=lambda k: abs(werte[k] - v))
        return n / (len(werte) - 1)
    if abb[0] == "ganzzahl":
        return min(max((v - lo) / (hi - lo), 0.0), 1.0)
    return min(max(math.log(max(v, lo) / lo) / math.log(hi / lo), 0.0), 1.0)
