# s8_picture.py: helpers for the S8 screen tests: every text drawn on a screen with the box it covers, so a test can say that
# nothing leaves the screen and no word lies over another. No device, no network.
import pytest

SIZE = (480, 272)


def spy_texts(monkeypatch):
    """Record (text, box) of every text drawn on a screen-sized picture from now on."""
    draw = pytest.importorskip("PIL.ImageDraw")
    seen = []
    real = draw.ImageDraw.text

    def spy(self, xy, text, *a, **k):
        if self.im.size == SIZE and str(text):
            font = k.get("font", a[1] if len(a) > 1 else None)
            seen.append((str(text), self.textbbox(xy, str(text), font=font, anchor=k.get("anchor"))))
        return real(self, xy, text, *a, **k)

    monkeypatch.setattr(draw.ImageDraw, "text", spy)
    return seen


def assert_clean(seen, what=""):
    """Every text lies on the screen and no two texts share a pixel."""
    w, h = SIZE
    for text, (x0, y0, x1, y1) in seen:
        assert x0 >= 0 and y0 >= 0 and x1 <= w and y1 <= h, f"{what}: {text!r} leaves the screen at {(x0, y0, x1, y1)}"
    for i, (a, p) in enumerate(seen):
        for b, q in seen[i + 1:]:
            apart = p[2] <= q[0] or q[2] <= p[0] or p[3] <= q[1] or q[3] <= p[1]
            assert apart, f"{what}: {a!r} {p} lies over {b!r} {q}"
