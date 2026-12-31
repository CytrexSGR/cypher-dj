# Third-party software

cypher-dj is licensed under the GNU Affero General Public License v3.0 or later (see `LICENSE`).
This file lists what it is built on. Versions are the ones the release was built and tested with.

## Included in this repository

These files are copied verbatim into `djk/third_party/`. Each one is pinned by sha256 in
`djk/third_party/herkunft.json`; `djk/third_party/pruefe_herkunft.py` checks them.

| Component | Version | License | Where |
|---|---|---|---|
| libebur128 | 1.2.6 | MIT | `djk/third_party/libebur128/` |
| nlohmann/json | 3.12.0 | MIT | `djk/third_party/nlohmann/` |
| toml++ | 3.4.0 | MIT | `djk/third_party/toml++/` |
| Bungee | git 8cb6977 | MPL-2.0 | `djk/third_party/bungee/` (keylock and warp engine, built by default; `-DCYPHERDJ_BUNGEE=OFF` builds without it) |
| Eigen (Core only, via Bungee) | git c29c800 | MPL-2.0 | `djk/third_party/bungee/submodules/eigen/` |
| PFFFT (via Bungee) | git 02fe771 | BSD-style (FFTPACK) | `djk/third_party/bungee/submodules/pffft/` |
| Ableton Link | Link-4.0-7-g13c5744 | GPL-2.0-or-later (dual licensed; proprietary licence available from Ableton) | `djk/third_party/link/` (used only by the separate program cypherdj-link in djk/link, the Link bridge; not linked into the core or the page). One local change: `openUnicastSocket` in `ableton/platforms/asio/Context.hpp` sets no `SO_REUSEADDR` (patch kept as `djk/third_party/link/cypherdj-unicast-noreuse.patch`, recorded in `herkunft.json`) |
| asio (standalone, via Ableton Link) | 1.36.0 | BSL-1.0 | `djk/third_party/link/modules/asio-standalone/asio/` |
| bs-roformer-infer (model code only) | 0.1.5 | MIT | `djk/third_party/bs_roformer/` (the BS-RoFormer network for stem separation, copied unchanged from the wheel) |

Generated with Faust 2.70.3 and included as C++ in `djk/core/include/cypherdj/gen/`: the reverb
(`zita_rev1_stereo` from Faust's `reverbs.lib`, STK-4.3 license, MIT-style).
Sources in `djk/core/gen/*.dsp`, rebuild with `djk/core/gen/generate.sh`.

Re-implemented from a third-party table: the routings of the 32 DX7 algorithms of the `fm` block of Cypher Modular come from the
table `plaits/dsp/fm/algorithms.cc` of Plaits (Mutable Instruments), which is MIT licensed. The table was replayed through its
bus semantics and written out as data, in `djk/instruments/modular_dsp/src/fm/algorithmen.rs`; none of the Plaits source files is
copied into this repository. The licence is the one named in the comments of that file; the upstream licence file is not part of
this repository.

## Linked or loaded at build or run time (not included, install them yourself)

| Component | Tested with | License | How cypher-dj uses it |
|---|---|---|---|
| Rubber Band Library | 3.3.0 | GPL-2.0-or-later (commercial license available from its authors) | linked into the real-time core: keylock for decks and loop boxes (R3 engine, default) |
| JACK API (via PipeWire) | 1.9.21 | LGPL-2.1-or-later | audio I/O of core, fallback path and previewer |
| OpenSSL | 3.0 | Apache-2.0 | sha256 in the loader |
| Strudel | 1.2.6 | AGPL-3.0-or-later | pattern engine of the generators, loaded as modules |
| Essentia | 2.1-beta6 | AGPL-3.0 | key and energy analysis in the workshop |
| Model Context Protocol server package (`@modelcontextprotocol/server`) | 2.4.0 | Apache-2.0 | agent interface ("the hand"); the SDK package `@modelcontextprotocol/sdk` 1.30.0 (MIT) is used only for its tests |
| ajv (npm) | 8.20.0 | MIT | JSON schema checks of the contract between the conductor and its clients |
| smol-toml (npm) | 1.9.0 | BSD-3-Clause | reads the TOML configuration of the conductor |
| ws (npm) | 8.21.3 | MIT | WebSocket connections of the conductor (`djk/conductor`) |
| Node.js | 22 | MIT | web interface, generators, agent interface |
| Python, NumPy, SciPy, scikit-learn, soundfile, jsonschema | 3.12 | various permissive | workshop and analysis |
| pandas, joblib (Python) | 3.0 and 1.5 or newer | BSD-3-Clause | key and energy analysis |
| referencing, pytest (Python) | 0.37 and 8.4 or newer | MIT | schema loading and the Python tests |
| Pillow (Python) | 10.2 or newer | MIT-CMU | the screens of the Traktor Kontrol S8 and the Maschine MK2 |
| mutagen (Python, optional) | 1.47 or newer | **GPL-2.0-or-later** | tags and durations of your own files in `djk-bibliothek`; without it the catalog has no tags |
| beat_this (Python) | 1.1.0 | MIT | beat and downbeat tracking in the workshop |
| soxr (Python) | 1.1.0 | LGPL-2.1-or-later | resampling in the workshop |
| swift-f0, onnxruntime (Python, optional) | 0.3.0, 1.32.0 | MIT | the neural pitch path of the note editor (model inside the swift-f0 package) |
| faster-whisper, ctranslate2, av, tokenizers, huggingface_hub (Python, optional) | 1.2.1, 4.9.0, 19.0.2, 0.22.2, 1.12.0 | MIT, MIT, BSD-3-Clause, Apache-2.0, Apache-2.0 | lyrics transcription in the workshop. The model `large-v3` is not part of this repository and is never downloaded by cypher-dj: you put it into your Hugging Face cache and check its terms there |
| realfft (Rust crate) | 3.5.0 | MIT | FFT for the band engine of the EQ, the Hall and Cypher Modular blocks (`djk/instruments/`) |
| rustfft (Rust crate, via realfft) | 6.4.1 | MIT OR Apache-2.0 | the FFT behind realfft |
| nih-plug (Rust crate, with its VST3 bindings) | git de421011 | ISC; the VST3 bindings are GPL-3.0 | VST3 wrappers of the own instruments in `djk/instruments/` (EQ, Hall, Comp, Saturation, RB-338, Labor, Cypher Modular), which are GPL-3.0-or-later for that reason |
| serde, serde_json (Rust crates) | 1.0.229, 1.0.152 | MIT OR Apache-2.0 | graph and preset files of Cypher Modular |
| libc (Rust crate) | 0.2.190 | MIT OR Apache-2.0 | memory-mapped sample packs of Cypher Modular |

## Separate programs (own processes, talked to over JACK, MIDI or OSC)

| Component | License | Role |
|---|---|---|
| Carla | GPL-2.0-or-later | plugin host for instruments |
| Surge XT (LV2) | GPL-3.0-or-later | synthesizer |
| PipeWire | MIT | audio server |
| ffmpeg | LGPL-2.1-or-later or GPL-2.0-or-later, depending on the build | live encoder of the stream to Icecast and Shoutcast servers (MP3, AAC, Ogg Opus); called as a program, not linked, not shipped |
| Icecast 2 | GPL-2.0 | loopback test server of the streaming feature, fetched into a test cache only; never a dependency of the product and not shipped |
| OBS Studio and obs-websocket (protocol v5) | GPL-2.0-or-later | external application that is remote-controlled for picture platforms; not shipped, the protocol is implemented from its public document |

libshout (LGPL-2.0) is read as a reference for the Shoutcast v1 source handshake only; no code of it is copied or linked.

## Fetched by `cypher-dj workshop` (not included)

The command that sets up preparing your own tracks downloads these into your own folders; nothing of it is in the package.

| Component | License | Fetched from |
|---|---|---|
| PyTorch 2.10.0, torchaudio 2.10.0 (CPU builds) | BSD-3-Clause | download.pytorch.org |
| beat_this 1.1.0, Essentia, soundfile 0.14.0, soxr 1.1.0, rotary-embedding-torch 0.9.1, einops 0.8.2, NumPy, SciPy, jsonschema, referencing | as listed above (NumPy and SciPy: BSD-3-Clause) | pypi.org, versions in `djk/workshop/anforderungen.txt` and `anforderungen-cpu.txt` |
| filelock, typing_extensions, setuptools, sympy, mpmath, networkx, Jinja2, MarkupSafe, fsspec, cffi, pycparser, six, PyYAML, attrs, jsonschema-specifications, rpds-py | permissive or PSF licenses, see each package | pypi.org, pinned in `anforderungen-cpu.txt` |
| Demucs 4.0.1 and its runtime packages | see "Stem separation" below | pypi.org, `anforderungen-stems-cpu.txt` |
| The beat model (`beat_this-final0.ckpt`, 81 MB) | the beat_this project is MIT licensed; a separate licence for the weights is not stated here, check their terms before commercial use | the authors' server (cloud.cp.jku.at), checked by sha256 |
| The stem model for the CPU (`htdemucs-955717e8.th`, 84 MB) | see "Stem separation" below | dl.fbaipublicfiles.com, checked by sha256 |

## Stem separation (PRODUCTION, optional; GPU, or CPU without one)

| Component | License | Note |
|---|---|---|
| BS-RoFormer-SW weights (`BS-Rofo-SW-Fixed.ckpt`) | **not stated** | splits an audio clip into drums, bass, other and vocals, which are always placed, and guitar and piano, which are placed only when they are audible (otherwise their signal stays in other). The weights (about 700 MB) are not in this repository: `python -m werkstatt.weights_stems` fetches them from the Hugging Face repository `enerjazzer/BS-ROFO-SW-Fixed` and checks their sha256. That repository does not state a license for them. Check their terms before any commercial use |
| rotary-embedding-torch 0.9.1, einops 0.8.2, beartype 0.23.1 | MIT | runtime packages of the model, installed into the workshop's virtual environment |
| PyTorch, torchaudio | BSD-3-Clause | runtime for the model |
| Demucs 4.0.1 (htdemucs) | MIT (code) | the CPU path without a GPU: splits an audio clip into drums, bass, other and vocals. The pretrained weights (`htdemucs-955717e8.th`, 84 MB) are not in this repository: `python -m werkstatt.weights_stems_cpu` fetches them from the Demucs release and checks their sha256. Check their terms before commercial use |
| dora-search 0.1.13, julius 0.2.8, openunmix 1.3.0, omegaconf 2.4.0, retrying 1.4.2, submitit 1.5.4, treetable 0.2.6, cloudpickle 3.1.2, antlr4-python3-runtime 4.13.2 | see each package | runtime packages of Demucs (`anforderungen-stems-cpu.txt`), installed into the workshop's virtual environment |

## Optional analysis tools (not required to play)

| Component | Code license | Note |
|---|---|---|
| all-in-one (allin1) | MIT | structure analysis experiment. Pulls in madmom, whose bundled model files are licensed CC BY-NC-SA 4.0 (non-commercial) |
| Demucs 4.0.1 | MIT | the CPU path of stem separation (see above); a test load profile (`djk/testbench/load/demucs_load.py`) also uses it as a generic CPU load |

## Not included, on purpose

No music, no samples, no stems and no recordings of other people are part of this repository.
Bring your own audio. Sample-kit paths are configured on your machine (`djk/config/umgebung.env.beispiel`).

The one set that comes with the program, "Marschbefehl", was made for it: its drums and breaks are computed, its voice is a
synthetic one designed from a text description, with no recording of a person behind it. Its sound files
(`djk/starter/marschbefehl/sounds/`) are part of this repository like its code.

The three drum kits of the TAKT-16 (`djk/starter/takt/`) are rendered from this repository's own instruments and presets by
`djk/starter/bar_render.py`; no recording and no sample from elsewhere is in them.

The drum breaks in `djk/starter/takt/breaks/` are computed by `djk/starter/break_render.py` (synthesised drums, own rhythms); no
recording, no sample pack and no pattern copied from a record is in them.

## Sounds you generate

The kits, loops and the demo that `djk-starter` renders on your machine come from this project's own graphs and code.
They are yours; the authors dedicate any rights they might hold in them to the public domain (CC0 1.0). Surge XT factory
sounds are not part of this repository; they come with your Surge XT installation.

## Sample packs built on your machine

| Component | License | Note |
|---|---|---|
| Versilian Community Sample Library (VCSL, Versilian Studios) | CC0 1.0 Universal | the five acoustic key packs (grand piano, upright piano, harpsichord, pipe organ, vibraphone) are cut from it. They are not stored in this repository: `djk-starter` downloads the source notes, resamples and levels them on your machine and checks a sha256 per pack (`djk/instruments/modular_dsp/vcsl/SOURCES.md` names every source file). The result is CC0 as well |
| Big Rusty Drums (Karoryfer Samples) | CC0 1.0 Universal | the recorded drum kit `drums-loft` is cut from it. It is not stored in this repository: `djk-starter` downloads the source hits, mixes, trims and levels them on your machine and checks a sha256 per file and for the pack (`djk/instruments/modular_dsp/drums-loft/SOURCES.md`, `packs.json`). The result is CC0 as well |

The four Phoenix factory sounds that `djk-starter` installs are analyses of renders of this project's own instruments, so they fall under the paragraph above.
