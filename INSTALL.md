# Installing cypher-dj

The package is built for Ubuntu 24.04 and 26.04 (x86_64); building from source is described for Ubuntu 24.04 and was run there. Steps marked **checked** were run on a fresh Ubuntu 24.04.5 VM on 22 November 2026
(sections 1, 2, 4, 5, 8 to 11 and part of 6), and the demo played (master peaks -10.9 / -6.4 dBFS). Section 3 (tests) and
section 7 (workshop) were not part of that run, and the VM had no real audio device and no Surge. The other steps were
only run on the development machine. Please report what breaks.

## From the package

On Ubuntu 24.04 and 26.04 (x86_64) the .deb is the short way (the same package for both). Download it from the [releases page](https://github.com/CytrexSGR/cypher-dj/releases), then:

```sh
sudo apt update                     # a fresh system has no package lists yet; without them the install stops at once
sudo apt install ./cypher-dj_<version>_amd64.deb
sudo usermod -aG pipewire "$USER"   # real-time limits for the audio services; log out of all sessions (or reboot) before the first start
cypher-dj start                     # real output on your default sink; prints the address and where master and headphones go
cypher-dj demo                      # opens the starter project "demo" and plays it
cypher-dj mcp                       # prints the one JSON line that registers the agent tools in an MCP client
```

On a fresh Ubuntu 24.04.5 VM (18 December 2026, 1.1.0) the download took 3 s, `apt install` 44 s, the first `cypher-dj start`
about a minute (it makes the starter sounds once) and `cypher-dj demo` 16 s. Package, dependencies and the first start took
about 2.3 GB on the system disk; plan for 3 GB free.

`cypher-dj stop` and `cypher-dj status` do what they say. Run `cypher-dj start` as your normal user, not as root.

**Without a desktop (a server, a VM over SSH).** PipeWire comes with the package, but its user services only start with a
new login: log out of every session (or reboot) after the install, otherwise `cypher-dj start` stops with
`PipeWire not reachable`. The studio runs as services of your user, so it stops when your last session ends; to keep it
running, `sudo loginctl enable-linger "$USER"`. The page answers only on the host and port it was started with: tunnel the
same port (`ssh -L 47300:127.0.0.1:47300 ...`).
If the real-time limits are missing, the start prints the fix.
A controller on such a machine needs one more group: the bridge reaches MIDI through the ALSA sequencer (`/dev/snd/seq`),
which a desktop login opens by itself. Run `sudo usermod -aG audio "$USER"`, then log out and in; until then the start
warns that the controllers wait. The Traktor S8 and the Maschine MK2 are opened as USB devices for the user at the desktop
only, so without a desktop session these two stay closed.

`cypher-dj doctor` checks the machine before you start (real-time limits, audio device, PipeWire, versions) and says
what is missing. `cypher-dj report` writes a scrubbed support file into the current folder that you can attach to an issue.

Surge XT is not part of the package. Without it the melody channel plays the Cypher Modular instrument and the bass
channel the RB-338, so the package sounds without it. If you want Surge, put the Surge XT LV2 bundle (version 1.3.4 is the one
the studio was tested with) into `~/.local/lib/cypherdj/lv2/`, so that `~/.local/lib/cypherdj/lv2/Surge XT.lv2/manifest.ttl` exists;
the next `cypher-dj start` picks it up. The `install_surge.sh` script under `/opt/cypher-dj/djk/hosts/carla/` only copies a bundle from a
source checkout; in the package it prints this same instruction instead. `cypher-dj doctor` points here too.

Coming from a 1.x package or checkout, read [Upgrading from 1.x](#upgrading-from-1x) before the first start.
Building from source stays below.

## Sound output and headphones

`cypher-dj start` plays on your system's default output. Another one can be chosen on the SETTINGS page (Audio, Audio
output), or in the first-start guide.

**Headphones** are what you pre-listen on: `PFL` on a channel, the preview in the library and the HEADPHONES key of the
listening bench. By themselves they work when the audio output has four channels: outputs 1 and 2 are the master, outputs
3 and 4 the headphones. A surround output (5.1, 7.1) is left alone: its rear outputs are speakers. A DJ controller with a built-in sound card has them only while its profile in your system's sound
settings is a four channel one (Analog Surround 4.0); in an analog stereo profile there are no outputs 3 and 4. With any
other output there are no headphones until you choose them: SETTINGS, Audio, Headphones (or the second choice on the sound step of the first-start
guide). Choose the outputs of a second sound card or a USB headphone adapter, outputs 3 and 4 of another card, or no
headphones at all (for instance when outputs 3 and 4 of your card drive the rear speakers of a surround set). A change
takes effect at the next start of the studio (APPLY NOW on the settings page).

The start says where both go; `cypher-dj doctor` shows what is really connected while the studio runs. Headphones that are
unplugged never stop the start: it prints one warning and runs without them.

Two outputs with the same device name (for instance two identical USB adapters) cannot be told apart by the studio, so
neither can be chosen as headphones; the settings page says so. As the default output the first of the two works; with
the second the start stops and says why. A device whose name contains `" \ $ % @` or `;` cannot be used.

A sound card in the **Pro Audio** profile has numbered ports instead of left, right and rear outputs. The studio cannot
use it, neither for the master nor for the headphones; choose an analog stereo or surround profile for that card in your
system's sound settings. A source checkout started with `djk-start` names the outputs itself
(`--master <sink>:playback_F --cue <sink>:playback_R`), or uses the same setting and automatic with `--cue-auto`.

## Upgrading from 1.x

2.0.0 stores projects as `cypherdj-projekt/4` and reads no older format. What 1.x saved (projects, their saved versions, the
live set and loop sets) has to be converted once. Until then such a file is refused with a sentence that names the tool, and
is left as it is.

1. Stop the studio and install 2.0.0 over 1.x (`sudo apt install ./cypher-dj_<version>_amd64.deb`).
2. Run `/opt/cypher-dj/tools/convert-1x/convert --dry-run` to see what would change, then run it again without `--dry-run`.
3. Start the studio. Every file that was changed is kept as it was in `~/cypherdj-1x-backup`; 1.x cannot read the converted
   files, so that copy is the way back (`rsync -a <backup>/run-<time>/<data folder name>/ <data folder>/`). Two data folders of
   the same name are numbered there: `0-cypherdj` is `~/cypherdj`, the one with the higher number is `~/.config/cypherdj`.

Without `--data` the tool takes `~/cypherdj` (or `CYPHERDJ_HEIM`) and, if they exist, `~/cypherdj-projekte` and
`~/.config/cypherdj`. A project that is open is left out and named, run the tool again after closing it. A project zip made
with 1.x is refused by `IMPORT PROJECT`: unpack it into an empty folder, run `convert --data <that folder>`, and zip the
content again. Controller assignments that you learned onto the two loop decks of 1.x are not converted.

In a source checkout the command is `tools/convert-1x/convert`. Rebuild the core and the previewer (section 2) and
`preset_breed` (section 6) after updating.

Also new for someone coming from 1.x: everything that plays on an arrangement track (instruments, pattern decks, groove
machines, Strudel streams, loops) is 3 dB louder against your DJ tracks, and on a Traktor Kontrol S8 the keys and switches
that used to toggle the solo of arrangement tracks no longer do.

## Upgrading a source checkout from 2.0

After updating to 2.1.0, rebuild the core (section 2), restart the studio and run `djk/start/djk-starter --nur kits --nur loops`
once for the new breaks and factory loops. Core and page server have to be updated together.

## 1. System packages (checked)

```sh
sudo apt update
sudo apt install build-essential cmake ninja-build pkg-config \
  libjack-jackd2-dev librubberband-dev libssl-dev \
  python3 python3-venv ffmpeg pipewire-jack rubberband-cli pulseaudio-utils libatomic1
```

`rubberband-cli` is the `rubberband` program that the workshop's warp calls (the core links the library `librubberband-dev`).
The export's delivery formats (WAV, FLAC, MP3) need an `ffmpeg` with libsoxr and libmp3lame; the Ubuntu package has both.
`pulseaudio-utils` provides `pactl`, which `djk-start` calls to create the silent output.

**Real-time limits.** The core locks its audio material in RAM (up to about 4 GiB) and runs with
real-time priority. Ubuntu's PipeWire package ships the limits for the group `pipewire`
(`/etc/security/limits.d/25-pw-rlimits.conf`: rtprio 95, memlock 4 GiB; the stock `pipewire-bin` package ships it, no PPA
needed). Add yourself and log in again:

```sh
sudo usermod -aG pipewire "$USER"
```

A fresh login is not enough when a user manager keeps running (lingering, or another open session): the services that
`djk-start` launches keep the old limits until you run `sudo systemctl restart user@$(id -u)` or reboot. Check what
those services will get, not your shell:

```sh
systemd-run --user --pipe --quiet bash -c 'ulimit -l; ulimit -r'    # should print 4194304 and 95
```

`djk-start` runs the same probe and warns when the values are too low.

Without it, decks refuse to load with `budget_speicher: mlock Cannot allocate memory`.

**Rust.** The core links a Rust library (Cypher Hall, Cypher Comp, the RB-338 voice, the EQ and saturation inserts and the
Cypher Modular graph engine, all under `djk/instruments/`), so the build needs `cargo` and `rustc`: `djk/core/CMakeLists.txt`
stops without `cargo`. Install it with rustup, then load it into the current shell:

```sh
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
. "$HOME/.cargo/env"
```

Do not use Ubuntu's `cargo` package (1.75): `Cargo.lock` is version 4, which needs Cargo 1.78 or newer
(`lock file version 4 requires -Znext-lockfile-bump`). The development machine uses Rust 1.93.1; rustup's stable 1.100.0
built everything on 22 November 2026. The first build downloads the crates pinned in `djk/instruments/Cargo.lock`, so it
needs network access.

`/dev/shm` must have room: the core keeps its working material there (several hundred MB per set).
On a normal desktop it is half the RAM; in Docker pass `--shm-size=4g`.

## 2. Python, then build the native parts (checked)

Create the virtual environment first: CMake remembers which `python3` it found, and the core's tests
use it to generate test material.

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install -r djk/requirements.txt
for t in core fallback previewer link; do
  cmake -S djk/$t -B djk/$t/build -G Ninja -DCMAKE_BUILD_TYPE=Release
done
ninja -C djk/core/build cypherdj-kern cypherdj-render cypherdj-setmitschnitt cypherdj-abgriff cypherdj-stimme cypherdj-mitschnitt cypherdj-noten
ninja -C djk/fallback/build
ninja -C djk/previewer/build
ninja -C djk/link/build cypherdj-link
```

That builds only the programs. The core's build folder also defines several hundred test targets; to run
the core's tests (section 3), build everything first with `ninja -C djk/core/build`.

This gives `cypherdj-kern` (the real-time core), `cypherdj-notbahn` (a fallback path that keeps audio
going if the core dies), `cypherdj-vorhoerer` (the headphone previewer), `cypherdj-noten` (the built-in note detector of the note
editor) and `cypherdj-link` (the Ableton Link bridge). The bridge is optional: `djk-start` starts it only when
`djk/link/build/cypherdj-link` exists, and without it the start prints `link not built` and the LINK button of the page shows the
bridge as not running. The Link library is a header-only copy in `djk/third_party/link/`, so the build needs no download.

## 3. Tests

`ctest --test-dir djk/core/build` runs the core's tests. Run them in a normal desktop session:
several tests (and `djk-start`) need `XDG_RUNTIME_DIR` and a running PipeWire with `pactl`
(package `pulseaudio-utils`, section 1).
A few of them call `node`, so install Node.js (section 4) before you run them.

`(cd djk/ui && npm test)` runs the web interface's tests (Node.js, section 4). Some of them
start Python helpers and the conductor: they take Python from `CYPHERDJ_PYTHON`, else from
`djk/workshop/.venv` or `.venv`, and they need `djk/conductor/node_modules` (section 4). Neither
is in git, so a second checkout made with `git worktree add` has neither. Run the tests there with
`CYPHERDJ_PYTHON` set to an existing venv's `bin/python` and with `npm ci` in `djk/conductor`,
otherwise about twenty tests fail for that reason alone (stems, warp corrections, process stack).

## 4. Node.js 22.18 or newer (checked)

The web interface, the conductor, the agent interface and the pattern channels run on Node.js with
built-in TypeScript support, so 22.18 is the minimum. Ubuntu's own package is too old; use the
packages from nodejs.org or NodeSource. `djk-start` expects `node` at `/usr/bin/node`. NodeSource, as checked:

```sh
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt install -y nodejs
```

Then install the dependencies:

```sh
(cd djk/conductor && npm ci)
(cd djk/hand && npm ci)
```

## 5. Strudel for the pattern channels (optional, checked)

```sh
sudo npm install -g pnpm@10
git clone https://codeberg.org/uzu/strudel.git ~/strudel
cd ~/strudel && git checkout 8f81463 && pnpm install
```

Use pnpm 10: pnpm 12 fails with `ERR_PNPM_IGNORED_BUILDS`. If you switch pnpm versions in the same folder, remove
`node_modules` first.

The generators read `~/strudel/packages` (override with `STRUDEL_PAKETE`; note that `djk-start` grants
Node read access to `~/strudel` only).

## 6. Instruments (optional)

Carla 2.5 and the Surge XT LV2 plugin. Carla from Ubuntu's apt (2.5.8) carried RB-338 and Cypher Modular in the
fresh-VM run (`sudo apt install carla`); Surge was not part of it. The studio looks for Surge XT as the LV2 bundle
`~/.local/lib/cypherdj/lv2/Surge XT.lv2` (in a source checkout `djk/hosts/carla/install_surge.sh` copies it there from `proben/`, which is
not in git: put the bundle there by hand). `djk/start/djk-instrumente` describes where it looks for the instruments.

The own instruments are Rust crates built as VST3 plugins (nih-plug). With the Rust toolchain from section 1:

```sh
djk/instruments/install.sh rb338       # RB-338, the 303-style bass
djk/instruments/install.sh baukasten   # Cypher Modular, the modular synth
djk/start/djk-instrumente --bass rb338 --melodie baukasten
```

Three more programs are built the same way. The package has them already; a source checkout builds them once:

```sh
djk/instruments/install.sh preset_breed   # BREED for instruments, drum kits and effects
djk/instruments/install.sh graph_render   # the colour effect of the riser sampler
djk/instruments/install.sh hall_render    # the reverb swell before a sound (wave editor, riser sampler)
```

Surge XT presets (preview on the listening bench, BREED) need Surge XT as a CLAP plugin besides the LV2 bundle: the studio
looks for `~/.local/share/cypherdj/surge-daten/usr/lib/clap/Surge XT.clap` and its factory patches in
`~/.local/share/cypherdj/surge-daten/usr/share/surge-xt/patches_factory`; `CYPHERDJ_SURGE_CLAP` and
`CYPHERDJ_SURGE_PATCHES` point elsewhere.

Cypher Modular reads its patch, a JSON graph, from `~/.config/cypherdj/baukasten-melodie.json` each time its host
starts; without that file it plays a built-in saw and ladder filter. Example graphs are in
`djk/instruments/modular_dsp/demos/`.

## 7. The workshop (optional, for preparing your own tracks)

One command, for the package and for a source checkout:

```sh
cypher-dj workshop            # in a checkout: djk/start/cypher-dj workshop
```

It sets up what `PREPARE` needs in your own folders (`~/.local/share/cypherdj/workshop`, or `CYPHERDJ_WORKSHOP`): a Python
environment with PyTorch 2.10.0 built for the CPU and pinned packages (`djk/workshop/anforderungen-cpu.txt`), the beat model
(81 MB) and the stem model for the CPU (84 MB). It needs no root, no GPU and no system PyTorch, and writes nothing into
`/opt/cypher-dj`. It downloads about 450 MB and takes about 1.3 GB of disk. It prints one line per step; run it again
after a broken connection and it continues where it stopped. `cypher-dj workshop --status` only reports. No restart is needed:
the next `PREPARE` uses it. It works with the Python of Ubuntu 24.04 (3.12) and 26.04 (3.14).

While it is missing, `cypher-dj start` says so in one line, and `PREPARE` answers with the command instead of starting.

With it, `PREPARE` finds the tempo, the beat grid, the key and the loudness of a track and renders it for the decks. Formats:
MP3, FLAC, WAV, AIFF, M4A and OGG. On a desktop CPU a 5 minute track takes about 90 s and about 150 MB of disk
in `~/cypherdj`. The key comes from cypher-dj's own detector on Essentia (four key profiles). Measured against the keys
a commercial analyser gave 736 tracks, it names 72 % of the minor keys and 20 of 24 major keys the same. The optional libKeyFinder
helper is not part of the package; without it the stated confidence is lower. A track without a steady beat (ambient, free time) is
marked `NO BEAT` and cannot go on a deck. `PREPARE NOW` and `PREPARE ALL` use the same setup. Splitting a clip into stems runs on the CPU with
htdemucs: four stems (drums, bass, other, vocals), about 30 s per minute of audio with two threads (so the real-time core
stays safe), about 1.6 GB of free main memory plus 0.2 GB per minute of audio (a 600 s range about 3.6 GB; less ends with
`zu_wenig_speicher` before the model is loaded). `MAKE STEMS` on a deck needs the GPU way below:
`cypher-dj workshop` sets up PyTorch for the CPU only.

### With an NVIDIA GPU: six stems

For a source checkout with a system PyTorch 2.10 with CUDA:

```sh
bash djk/workshop/setup.sh
```

The script keeps your torch, and torchaudio is pinned to 2.10.0 from the
PyTorch cu128 index. It installs Essentia, beat_this, soundfile, soxr and the runtime packages of the stem model
(rotary-embedding-torch, einops, beartype) into a virtual environment, then fetches the BS-RoFormer-SW weights (about
700 MB, checked by sha256; `python -m werkstatt.weights_stems --von <file>` takes a local copy instead of the network)
for stem separation in PRODUCTION. The model code itself is in `djk/third_party/bs_roformer/`.

Stem separation on a GPU needs a CUDA GPU with about 4.5 GB of free video memory (the threshold is
`CYPHERDJ_STEMS_GPU_FREI_MB`, default 4500). For machines of that setup without a free GPU, `setup.sh` also installs the
packages of `anforderungen-stems-cpu.txt` (demucs 4.0.1 and its small runtime set) and fetches the htdemucs weights (84 MB,
checked by sha256; `python -m werkstatt.weights_stems_cpu --von <file>` takes a local copy).

The workshop also installs SwiftF0 and onnxruntime (`anforderungen-noten.txt`). SwiftF0 is MIT licensed; its model (about 135 kB)
is inside the pip package, and both packages are listed in [THIRD_PARTY.md](THIRD_PARTY.md). With them the note detection
also uses a small neural network (SwiftF0) for voices above 60 Hz; without them it uses the built-in detector, which ships in the
package.

The optional lyrics transcription (the word transcript of a track) runs faster-whisper on the GPU. `setup.sh` installs its
packages from `anforderungen-worte.txt` (faster-whisper 1.2.1, ctranslate2 4.9.0, av 19.0.2, tokenizers 0.22.2, huggingface_hub
1.12.0). The model `large-v3` is never downloaded by the program: it must already be in your local Hugging Face cache, otherwise
the step reports `modell_fehlt` and does nothing.

## 8. Your paths

```sh
mkdir -p ~/.config/cypherdj
cp djk/config/umgebung.env.beispiel ~/.config/cypherdj/umgebung.env
```

Edit it: where your music is, an optional Traktor `collection.nml`, sample folders for the kits. [SETTINGS.md](SETTINGS.md) lists every setting with its default and when it takes effect.

You do not have to edit the file by hand. Once the studio runs, the **SETTINGS** button in the header of the studio page opens the settings page: it shows every setting with its source (default, file or environment), writes your changes into the same files, and says which of them wait for a restart. A fresh install opens a short guide there on the first start (your music folder, where the studio plays, your home folder). Editing `umgebung.env` by hand stays a fully supported way, and the page reads what you wrote there.

**Where your work lives.** A fresh install keeps everything you make in one visible folder, `~/cypherdj/`. The variable
`CYPHERDJ_HEIM` moves it (an absolute path; a trailing `/` is ignored). `djk-start` creates the folders that are missing
by running `djk/start/djk-umzug einrichten --still`; you can run that command yourself at any time. The layout:

```
~/cypherdj/
  werke/                    what you make
    projekte/               one folder per project (exports of a project are in its export/ folder)
    module/                 live modules, one folder per module, named <title>-<a|b>-<4 hex characters>
    sampler/                sample player data (cuts, instruments)
    presets/  klaenge/      device presets, sounds
    sammlungen/kollektionen/  your collections
    korrekturen/raster/  korrekturen/hotcues/   corrected beat grids and hot cues
    kits/  loops/  geraete/   drum kits, loops, Cypher Modular graphs
  pruefen/                  projects you moved out of the project list, see below
  quellen.toml              the list of your source folders, see section 10
  .umzug/                   journal and report of djk-umzug
```

The audio core reads a few folders at fixed places. For `kits`, `loops` and `geraete` the old place stays and becomes a
link: `~/.config/cypherdj/kits`, `~/.config/cypherdj/loops` and `~/.config/cypherdj/baukasten` lead to the folders
above, so nothing you wrote against those paths breaks. The paths of the other kinds can also be set one by one:
`CYPHERDJ_MODULE`, `CYPHERDJ_SAMPLER`, `CYPHERDJ_KLAENGE`, `CYPHERDJ_KIT_ORDNER` and `CYPHERDJ_BK_ORDNER` win over the
layout (an empty value counts as unset).

`CYPHERDJ_HEIM` can point to another disk. The commands never create that folder on a disk that is not there: when the
parent folder is missing or empty (an unmounted disk often leaves its empty mount folder behind), they refuse with
`the parent of CYPHERDJ_HEIM (...) is missing or empty: is the disk mounted?`.

**An install that already has the old folders** (`~/cypherdj-projekte` and the folders under `~/.config/cypherdj`) keeps
working as it is: a real old folder is used where it is. If you also copied a `werke/` folder from another machine, the
old folder still wins and a line in the log says so. To move to the layout above, stop everything with `djk-stop`, then:

```sh
djk/start/djk-umzug                           # table: every kind, its state, what a move would do; changes nothing
djk/start/djk-umzug presets --ausfuehren      # move one kind; the old place becomes a link
djk/start/djk-umzug zurueck presets --ausfuehren   # undo it
```

Without `--ausfuehren` nothing changes. A move is a rename when both places are on one disk, otherwise a verified copy
(every file compared by sha256) and the old folder is kept until you run `djk-umzug aufraeumen <kind> --ausfuehren`,
which deletes it only when it is still what was copied. A move is refused while a cypherdj unit runs or a process has the
folder open. It writes a journal under `.umzug/`: if a run is interrupted (power loss, kill), the next run finds the
state from the files and the journal and continues by one fixed rule, or refuses and changes nothing. Running a command
twice, or on an install that never had the old folders, does nothing. Return codes: 0 ok or nothing to do, 1 I/O error,
2 usage, 3 in use, 4 conflict, 5 verification failed, 6 home folder not ready; `djk-umzug --help` has the rest.

Two more tidying commands:

- `djk-umzug pruefen` lists which projects look like test projects (a suggestion only, it moves nothing). You write
  the names you want out of the project list into a file `{"slugs": ["name-1", "name-2"]}` and run
  `djk-umzug pruefen --liste <file> --ausfuehren`: exactly those projects move to `~/cypherdj/pruefen/` and leave a
  link, so they still open. `djk-umzug pruefen zurueck <name> --ausfuehren` (or `--alle`) brings them back.
- `djk-umzug modulnamen --ausfuehren` renames module folders that still carry a bare 16 character id to
  `<title>-<4 hex characters>`. The id inside `modul.json` stays the reference.

**Exports.** After every export, a project keeps its three newest exports; older ones move to
`<projects folder>/.papierkorb/exporte/<project>/`, nothing is deleted. The export you just wrote always stays, and
MIDI export folders do not count. A name that you wrote down in a `.md` file (a listening sheet, say) stays where it is:
`CYPHERDJ_EXPORT_GENANNT` takes the folders to search for such names, separated by `:`. If one of those folders does not
exist, nothing is tidied. `djk/start/djk-exporte` does the same for all projects at once; without `--ausfuehren` nothing
moves.

**Caches.** Two folders hold files that can be computed again: the decoded audio (capped at 5 GiB) and the waveform
cache (capped at 1 GiB). Over the cap the oldest files go first. A decoded file that any project or its history names is
never deleted, so the decode cache can stay over its cap; the log then says so once. Nothing under a project and no
source file is ever removed by a cap.

## 9. First sounds (optional)

A fresh install has no music and no kits. One command generates something to play on your machine, from this
project's own Cypher Modular graphs:

```sh
djk/start/djk-starter
```

It needs `cargo` (section 1) and writes only files that are absent; a file you edited or deleted a sound from is kept
and reported as `kept`. Steps:

- `graphen`: the example graphs go into the core's graph folder (`~/.config/cypherdj/baukasten/`, a link to
  `~/cypherdj/werke/geraete/` on a fresh install, section 8), with the eight
  generated sample files that some of them need (an orchestral hit and its layered form, a spring impulse response and five
  impulse responses of the space effects), the four Phoenix partial files of the Phoenix instrument, and the five acoustic key packs (grand piano, upright piano,
  harpsichord, pipe organ, vibraphone). The key packs are cut from the CC0 Versilian Community Sample Library: the first run downloads the
  source notes (set `CYPHERDJ_VCSL` to a local copy instead), checks them against a sha256 and builds the packs on your machine. When that
  fails, for example offline, the starter reports it, skips the acoustic keys and goes on; the next run tries again.
  The recorded rock kit (`drums-loft`) is built the same way from the CC0 recordings of Big Rusty Drums (about 47 MB of source hits; set
  `CYPHERDJ_DRUMS` to a local copy instead). It fails on its own: without it only that kit is missing.
- `kits`: the drum kits `starter` (909 style), `starter-808` and `gm` (a copy of `starter`, written only if you have
  neither `gm` nor `techno`) go into the kit folder (`~/.config/cypherdj/kits/`, a link to `~/cypherdj/werke/kits/`).
- `loops`: three loops go into `~/.config/cypherdj/loops/` (a link to `~/cypherdj/werke/loops/`), and one loop of every factory
  break (`Break <name>`; needs `ffmpeg` and `rubberband-cli` from section 1), and 21 factory loops (drum tops, percussion,
  chords, textures, bass and more) rendered from the studio's own devices.
- `demo`: a small demo project, `demo`, goes into `~/cypherdj/werke/projekte/`.
- `marschbefehl`: a drum and bass set with its own synthesised sounds (FLAC files that come with the program, decoded with
  `ffmpeg`): three kits, the project `marschbefehl` (13 minutes, 170 BPM, eighteen named sections) and eight session setups in
  `~/.config/cypherdj/aufbau/`. Open the project, or run `cypher-dj demo marschbefehl`. To play it live, open SNAP, SETUPS and load a
  `marsch-` entry: Strudel streams with their drum kit and instruments, and two groove machines (places A and D), everything
  yours to change while it plays.
  The arrangement is 576 bars long and an export takes at most 2048 beats (512 bars) at a time: set the loop bracket to bars 1 to
  512 and then to 513 to 576 and export each with LOOP on.
- `loopset`: the same material as the loop set `Marschbefehl` for the loop player, one scene row per style. It is rendered on
  your machine by `cypherdj-render` and that takes minutes, so it is not part of a run without `--nur`: `cypher-dj start` makes it in
  the background after the studio is up, with idle CPU time only, and `cypher-dj stop` ends it (the next start begins again).
  `djk-starter --nur loopset` makes it at once. Then open the loop player large, load the set `Marschbefehl` and press a scene
  row.
- `bibliothek`: the generated sounds become a library folder (section 10) and the catalog is built.

`--nur <step>` runs one step (repeatable). Return codes: 0 all done, 2 usage, 4 done with skipped steps; the missing
tool (for example no usable `cargo`) is named on stderr. If the catalog at the target was built by another program,
that step leaves it alone and says so. The demo plays in the studio; `djk/starter/render_project.ts` renders it
offline to a WAV file, which needs the `cypherdj-render` built in section 2. Surge XT factory sounds are not part of
this repository and not generated.

## 10. Your own folders (optional)

`djk-bibliothek` turns your own music and sample folders into the catalog the web interface browses, searches and
previews. It needs no database of yours; it reads the folders you name.

```sh
djk/start/djk-bibliothek dazu ~/Music/samples     # add a folder (optional: --typ track|loop|oneshot)
djk/start/djk-bibliothek dazu ~/Music/tracks
djk/start/djk-bibliothek bauen                    # scan and build the catalog
djk/start/djk-bibliothek zeige                    # folders, target, state and counts
djk/start/djk-bibliothek weg ~/Music/tracks       # remove a folder again
```

The folders are listed in `~/.config/cypherdj/bibliothek.json`, or in `~/cypherdj/quellen.toml` once that file exists
(see below). Every file with an audio extension becomes a track, a
loop or a one-shot, by three rules. A folder added with `--typ` gives all its files that type. With the default
`auto`, a `loop` or `oneshot` word in the path decides first (for a loop under two minutes, for a one-shot under 30
seconds). Otherwise length decides: a minute or more is a track, a file of at least four beats (one bar) at the BPM in its name
is a loop, everything else is a one-shot. Files that are empty, cut off, unreadable or not audio are skipped and counted
by reason; the build still succeeds.

The catalog is written as a whole new file at the path the page reads: `CYPHERDJ_KATALOG`, else `katalog.sqlite` next
to `CYPHERDJ_MEDIATHEK`, else `~/.local/share/cypherdj/mediathek/katalog.sqlite`. A catalog that another program built
is never replaced: `bauen` returns 3 and `zeige` prints `state: foreign` and `built by another program, read only`; point `CYPHERDJ_KATALOG` at another file to
build your own. Other returns: 4 a folder is missing (an unplugged drive; nothing is changed; `--ohne-fehlende` builds
without it), 5 the file system cannot take the catalog (it needs hard links, so not exFAT or FAT), 6 the scan found
nothing, or lost the rows below a folder it could not read, but your catalog has rows (nothing is replaced; `--leer-erlaubt`
replaces it on purpose), 2 usage or no tool to read the files.

`mutagen` (in `djk/requirements.txt`) is optional: it reads tags and durations. Without it the build says so, reads
durations with soundfile or ffprobe, and stores no tags. A second `bauen` with nothing changed hashes no files.

**One list for all your source folders.** `~/cypherdj/quellen.toml` is the list of the folders the studio reads
sounds and tracks from. The sample shelf, the catalog and the kit sources all read it; the older lists
(`bibliothek.json`, the shelf list `sampler/wurzeln.json`) are generated from it when you add or remove a folder in the
studio. The format:

```toml
schema = 1

[[wurzel]]
name = "Samples"                   # 1 to 40 characters, no slash, unique
art = "sample"                     # sample, oneshot, loop, track (also mix, mitschnitt, midi, spiegel, erzeugt, stimme)
pfad = "/media/you/Music/Samples"  # absolute path
wechselplatte = true               # optional: removable disk; unset means: decided by the path (/media, /run/media)
regal = true                       # optional: also list it in the sample shelf
katalog = true                     # optional, default true: build the catalog from it

[wurzel.pfade]                     # optional: a different path per machine, by host name
laptop = "/media/you/Samples"
```

A root without a path for the machine you are on (no `pfad`, and no entry for its host name under `pfade`) is listed as not
reachable and ignored, never an error. In the studio, the button SOURCES in the shelf header opens the dialog SOURCE
FOLDERS: it lists every folder with a dot for "reachable now", adds a folder (path, name, kind, removable drive) and
removes one again (the files stay where they are). It is the same list as the file. Command line:

```sh
cd djk
python3 -m quellen zeige --json                                  # the list as this machine sees it
python3 -m quellen dazu --name Samples --pfad /media/you/Music/Samples --art sample --regal
python3 -m quellen weg --name Samples
```

The tablet port of the web interface does not offer the source dialog.

**Projects collect their sources.** A project refers to its audio by content (sha256), not only by path, so it finds a
file again when it was copied. Opening a project, and adding or replacing an audio clip in it, starts a copy in the
background of every source of that project that lies on a removable disk into `<project>/audio/` (named
`<file name>-<8 characters of the sha>.<ext>`), so the project plays when the disk is unplugged. In PRODUCTION the button
COLLECT does it for every source that lies outside the project folder, and a finished export does it too. Collecting
copies: it never moves or deletes a source. Each copy is checked against the sha of the clip and removed if it
differs. It runs at the lowest priority (`nice -n 19`, `ionice -c 3`) and streams, so a large file is never held in
memory. It waits while the transport runs, a deck plays or a loop box or studio stream is live (COLLECT answers that
music is playing and does not start); a file gets one second per MB, but at least 120 seconds. A source on a disk that is
not mounted is reported as missing and tried again at the next opening.

## 11. Start

```sh
djk/start/djk-start              # silent test sink, nothing reaches your speakers
djk/start/djk-start --strudel    # with the three pattern channels
```

`djk-start` starts everything as transient systemd user units and prints the address of the web
interface. To hear it, pass your output with `--master <sink>:<port>` and `--ton-frei`; see the
comments at the top of `djk/start/djk-start`. `djk/start/djk-stop` stops everything.

If the kit `techno` is missing, `--strudel` uses the starter kit from section 9 and says so, as long as its `kit.json`
is valid. A kit you name yourself with `--strudel-kit` and that is missing stops the start with a message.

`djk/start/djk-start --strudel --bk-stroeme` adds five more pattern streams for Cypher Modular graphs (erz/5 to erz/7,
erz/9 and erz/10).

`cypher-dj start` does not pass these flags any more. It passes `--autostart-vorgaben`, and the autostart settings decide which
blocks start with the studio: `CYPHERDJ_AUTOSTART_STRUDEL`, `CYPHERDJ_AUTOSTART_BK_STROEME`, `CYPHERDJ_AUTOSTART_INSTRUMENTE`,
`CYPHERDJ_AUTOSTART_ARR1` and `CYPHERDJ_AUTOSTART_ARR2`. A setting you have not set counts as its default: the Strudel streams, the
Baukasten streams and the instruments start, the two arrangement hosts do not. Switch them on the settings page (the building blocks
section shows each switch next to its block and what the block costs) or in `umgebung.env`; see [SETTINGS.md](SETTINGS.md). Called by
hand, `djk-start` still starts only what its flags name, unless you also pass `--autostart-vorgaben`.

**Cores.** `djk-start` gives the core four physical cores (with their SMT siblings) by default and every other CPU to
stem separation; `CYPHERDJ_KERN_KERNE=<n>` changes the number (a value outside 1 to cores minus 1 is clamped, with a
note), and `CYPHERDJ_KERN_CPUS` and `CYPHERDJ_STEMS_CPUS` set the CPU lists directly. In an arrangement the return Halls
are computed on up to seven worker threads, each on its own physical core inside the core's allowed CPUs: `hall_faeden`
(0 to 7, default 7) and `hall_cpus` in `djk/config/kern.toml` control them. With `hall_faeden = 0` everything is computed in the
audio callback, with the same output. With fewer free physical cores than workers the core starts fewer workers and
prints a start line.

To let an AI agent play along, register the MCP server from `djk/hand/` with your agent, see
`djk/hand/AUFRUF.md`.

After the start, [First steps](docs/first-steps.md) walks through the demo, a first mix and a first project in about fifteen minutes.

## 12. Stage (optional)

cypher-vision is a visual stage for the studio: it draws moving pictures from what is playing, for a projector or a stream.
It is a separate program with its own repository and its own `install.sh`. cypher-dj is complete without it: it does not depend
on it and downloads nothing for it. The package only names it under `Suggests`.

Get it from [CytrexSGR/cypher-vision](https://github.com/CytrexSGR/cypher-vision) and run its `install.sh`, which puts the command
`cypher-vision` into `~/.local/bin`. The settings page of the studio then offers, under "Stage (optional)", START, a link to open
it and STOP. An agent can start it too and choose what it shows (tool `stage`, skill `djk-stage`). What it reads from the studio is
described in [Stage interface](docs/stage-interface.md).

## Controllers

Plug the controller in and open the CONTROLLERS window on the studio page. The studio start brings up the controller bridge
(the user service `cypherdj-pult`) and `cypher-dj stop` takes it away again. A controller can be plugged in before or after
the start. If you installed a `cypherdj-pult.service` of your own, the studio uses it as it is and leaves it running (a
disabled one is not started).

On Ubuntu 26.04 plug your controllers in before you play and leave them in: the sound server it ships (PipeWire 1.6.2) crashes when
a MIDI device that is in use goes away and comes back. Everything returns by itself, but the music stops for about four
seconds. PipeWire 1.6.4 has the correction; `cypher-dj doctor` says whether your version is one of these.

The first start also gives a studio that has none the mapping of the desk: it copies
`~/.config/cypherdj/controller/pult.json` and writes `controller_geraet = "pult"` into `~/.config/cypherdj/kern.toml`, so
faders, knobs and keys reach the core. A `controller_geraet` or a `pult.json` of your own stays as it is, and nothing is
written next to a unit of your own.

Without a controller you can leave the bridge off: take away the tick "with the studio" at Controller bridge in the building
blocks on the settings page, or put `CYPHERDJ_AUTOSTART_PULT=0` into `umgebung.env`. `djk/start/djk-baustein pult an`
(`/opt/cypher-dj/djk/start/djk-baustein pult an` in the package) still starts it once.

The bridge drives these by itself: Traktor Kontrol S8, Maschine MK2, Akai APC20, Novation Launchpad Mini MK3 and Launchkey
Mini MK4 25. Other class-compliant MIDI controllers (Akai LPD8, Novation Launch Control 3, ...) are learned in the
CONTROLLERS window; for a Launch Control 3 on a controller place the bridge also lights its LEDs and writes its display.

The S8 and the Maschine MK2 are opened as USB devices. The package installs a udev rule that lets the user at the desktop do
that; if one of them does not react, replug it, or log out and in. `cypher-dj doctor` says which known controllers are
plugged in and whether one is not accessible. Another program that holds the device has to be closed first.

From a source checkout the bridge runs on the system Python (`sudo apt install python3-numpy python3-pil fonts-dejavu-extra`).
Install the rule with this command and replug the controller:

```sh
sudo install -m 644 djk/config/controller/70-cypher-dj-controllers.rules /etc/udev/rules.d/ && sudo udevadm control --reload-rules
```

`djk/start/djk-start` brings the bridge up with the studio. For a studio that is already running:

```sh
djk/start/djk-baustein pult an
```

## When something goes wrong

Two commands help you find out what is wrong. They come with the package; from a source checkout run `djk/start/cypher-dj`
the same way.

`cypher-dj doctor [--instanz a..i]` checks the machine and prints one line per check: `[OK]`, `[NOTE]` or `[PROBLEM]`, and
for the last two the fix after `->`. The checks are the system session, real-time limits, `pactl`, PipeWire, the JACK API
and the output sink, then the ports, free disk space, Surge, Carla, CUDA, the catalog, the controllers and the version. It exits with 0
when no line is a `PROBLEM`, 1 otherwise, and 2 for a bad option. Run it when the start fails, when nothing is audible, or
before you report a problem. `--instanz` is only for a second test instance (a to i); leave it out normally.

`cypher-dj report [--mit-projekt] [--ohne-journal] [--instanz a..i]` writes one scrubbed `tar.gz` into the current folder
that you can attach to an issue. It holds the version, the output of `doctor`, the operating system and CPU, the last
2,000 journal lines of each cypherdj service, the errors the page reported, and the sizes of the storage folders (no file
names). Your home folder, user name and host name are replaced by `~`, `<user>` and `<host>`. Nothing is sent anywhere; you
decide whether to share the file. Journal lines can name track titles, so `--ohne-journal` leaves the journal out.
`--mit-projekt` adds the open project as `project.json`; without it no project data is included.
