"""Raster-Werkzeuge: beat_this setzt die Karte, Essentia ist Zweitwerkzeug (AGPL-3.0, nur
Pruefmittel, ARCHITECTURE §8.2). Beide bekommen fertig dekodierte Mono-Signale."""
from pathlib import Path
import numpy as np

from .table import ablage  # noqa: F401  (registers the storage table package)

SR_BEAT_THIS = 22050
SR_ESSENTIA = 44100
GEWICHTE = Path(__file__).resolve().parent.parent / "gewichte" / "beat_this-final0.ckpt"

_modelle = {}


def gewichte_vorgabe():
    """The beat model: next to the workshop code, else in the user's workshop (`cypher-dj workshop`)."""
    from ablage import workshop
    return workshop.weights(GEWICHTE.name, GEWICHTE)


def beat_this(x, gewichte=None, geraet="cpu"):
    """(schlaege_s, downbeats_s) aus Mono-Signal bei 22 050 Hz. Fehlt die Gewichtsdatei, bricht
    das ab: beat_this wuerde sonst still aus dem Netz nachladen (inference.py `load_checkpoint`)."""
    gewichte = gewichte_vorgabe() if gewichte is None else Path(gewichte)
    if not gewichte.is_file():
        raise FileNotFoundError(f"beat model weights are missing: {gewichte} (run once: cypher-dj workshop; in a source checkout: "
                                "python -m werkstatt.weights)")
    from beat_this.inference import Audio2Beats
    schluessel = (str(gewichte), geraet)
    if schluessel not in _modelle:
        _modelle[schluessel] = Audio2Beats(checkpoint_path=str(gewichte), device=geraet)
    b, d = _modelle[schluessel](np.asarray(x, dtype=np.float32), SR_BEAT_THIS)
    return np.asarray(b, dtype=float), np.asarray(d, dtype=float)


def essentia_schlaege(x):
    """(ticks_s, bpm, konfidenz) aus Mono-Signal bei 44 100 Hz, RhythmExtractor2013 multifeature."""
    import essentia.standard as es
    bpm, ticks, konfidenz, _, _ = es.RhythmExtractor2013(method="multifeature")(np.asarray(x, dtype=np.float32))
    return np.asarray(ticks, dtype=float), float(bpm), float(konfidenz)
