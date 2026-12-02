"""The workshop tests never touch the real content store: `korrektur_anhaengen` writes the correction overlay through, so the whole session
gets its own content folder."""
import os
import tempfile

import pytest


@pytest.fixture(autouse=True, scope="session")
def _inhalt_nur_temporaer():
    vorher = os.environ.get("CYPHERDJ_INHALT")
    with tempfile.TemporaryDirectory(prefix="cypherdj-inhalt-test-") as d:
        os.environ["CYPHERDJ_INHALT"] = d
        yield d
    if vorher is None:
        os.environ.pop("CYPHERDJ_INHALT", None)
    else:
        os.environ["CYPHERDJ_INHALT"] = vorher
