# Settings

Generated from djk/config/einstellungen.json, do not edit.

## Places

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| orte.heim | Home folder | Folder of your own work (projects, sounds, presets, sets under werke/); an absolute path on a mounted disk. | ordner | `{HOME}/cypherdj` | `CYPHERDJ_HEIM` | studio restart |
| orte.module | Modules folder | Where saved workbench modules are kept. | ordner | `{HEIM}/werke/module` | `CYPHERDJ_MODULE` | studio restart |
| orte.sampler | Sampler folder | Where sampler instruments and cut samples are kept. | ordner | `{HEIM}/werke/sampler` | `CYPHERDJ_SAMPLER` | studio restart |
| orte.klaenge | Own sounds folder | Where your own instrument sounds (.fxp) are saved. | ordner | `{HEIM}/werke/klaenge` | `CYPHERDJ_KLAENGE` | studio restart |
| orte.loopsets | Loop sets folder | Where sets of cut loops are kept. | ordner | `{HEIM}/werke/loopsets` | `CYPHERDJ_LOOPSETS` | studio restart |
| orte.muster | Patterns folder | Where saved patterns are kept. | ordner | `{HEIM}/werke/muster` | `CYPHERDJ_MUSTER` | studio restart |
| orte.journal | Journal folder | Where the operating journal of the studio is written. | ordner | `{HEIM}/journal` | `CYPHERDJ_JOURNAL` | studio restart |
| orte.importe | Imports folder | Where imported files are copied to. | ordner | `{HEIM}/werke/importe` | `CYPHERDJ_IMPORTE` | studio restart |
| orte.mitschnitte | Recordings folder | Where recordings made from the page are saved. | ordner | `{HEIM}/werke/mitschnitte` | `CYPHERDJ_MITSCHNITTE` | studio restart |
| orte.cdj | CDJ stick registry folder | Where the registry of known USB sticks and their assignments is kept. | ordner | `{HEIM}/werke/cdj` | `CYPHERDJ_CDJ` | studio restart |
| orte.kit_ordner | Drum kits folder | Folder of the drum kits (kit.json and sounds); the core reads it too. | ordner | `{HEIM}/werke/kits` | `CYPHERDJ_KIT_ORDNER` | studio restart |
| orte.bk_ordner | Device graphs folder | Folder of the building-kit device graphs (<graph>.json and samples/); the core reads it too. | ordner | `{HEIM}/werke/geraete` | `CYPHERDJ_BK_ORDNER` | studio restart |
| orte.projekte | Projects folder | Where projects are saved. Follows the home folder, no setting of its own. | ordner | `{HEIM}/werke/projekte` | derived from orte.heim | page restart |
| orte.presets | Presets folder | Where saved presets are kept. Follows the home folder, no setting of its own. | ordner | `{HEIM}/werke/presets` | derived from orte.heim | page restart |
| orte.kollektionen | Collections of sounds folder | Where sound collections are kept. Follows the home folder, no setting of its own. | ordner | `{HEIM}/werke/sammlungen/kollektionen` | derived from orte.heim | page restart |
| orte.raster | Beat grid corrections folder | Where hand-corrected beat grids are kept. Follows the home folder, no setting of its own. | ordner | `{HEIM}/werke/korrekturen/raster` | derived from orte.heim | page restart |
| orte.hotcues | Hot cue corrections folder | Where hand-set hot cues are kept. Follows the home folder, no setting of its own. | ordner | `{HEIM}/werke/korrekturen/hotcues` | derived from orte.heim | page restart |
| orte.loops | Loops folder | Where cut loops are kept; the core reads it too. Follows the home folder, no setting of its own. | ordner | `{HEIM}/werke/loops` | derived from orte.heim | studio restart |
| orte.pruefen | Review folder | Where review files are kept. Follows the home folder, no setting of its own. | ordner | `{HEIM}/pruefen` | derived from orte.heim | page restart |
| orte.referenzen | Reference tracks folder | Where reference tracks for comparing a mix are kept. | ordner | `{HEIM}/werke/referenzen` | `CYPHERDJ_REFERENZEN` | page restart |
| orte.quellen | Library sources | The list of music folders and sample sources (quellen.toml); edited on its own page. | datei | `{HEIM}/quellen.toml` | editor /quellen | immediately |
| orte.export_genannt | Protected export folders | Folders (':' separated) with listening sheets; an export named in one of them is never tidied away. If a listed folder is missing, nothing is tidied. | text | unset | `CYPHERDJ_EXPORT_GENANNT` | page restart |
| orte.kern_arbeitsbestand | Working store folder | Folder in memory where the core keeps the material it works on. | ordner | `/dev/shm/cypherdj/material` | kern.toml: arbeitsbestand | studio restart |
| orte.kern_arr_ordner | Arrangement work folder | Work folder of the arrangement playbacks; empty means the cache folder of the instance. | ordner | unset | kern.toml: arr_ordner | studio restart |
| orte.leitstand_bestand | Leitstand track store | Track store folder of the leitstand; empty means the storage table. | ordner | unset | leitstand.toml: bestand | studio restart |
| orte.leitstand_sets | Sets folder | Folder of the sets; empty means the storage table. | ordner | unset | leitstand.toml: sets | studio restart |

## Library

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| bibliothek.bestand | Track store folder | The folder of the analysed track store; an old store next to the program is still used while it is not empty. | ordner | `{HEIM}/werke/bestand` | `CYPHERDJ_BESTAND` | studio restart |
| bibliothek.sammlungen | Collections folder | Where prepared sets and collections are saved. | ordner | `{HEIM}/werke/sets` | `CYPHERDJ_SAMMLUNGEN` | studio restart |
| bibliothek.storage_cap_gb | Track store limit (GB) | Most space the analysed track store may take; used by `python3 -m vorbereitung storage`. | zahl | `80` | `CYPHERDJ_STORAGE_CAP_GB` | immediately |
| bibliothek.storage_min_free_gb | Free space to keep (GB) | Space that stays free on the disk of the track store. | zahl | `40` | `CYPHERDJ_STORAGE_MIN_FREE_GB` | immediately |
| bibliothek.storage_eviction | Make room in the track store | Off: only a report. On: `python3 -m vorbereitung storage --apply` removes whole tracks that can be computed again, the longest unused first. | schalter | `False` | `CYPHERDJ_STORAGE_EVICTION` | immediately |
| bibliothek.inhalt | Content store folder | Where the content store (analysis results per track) lives. | ordner | `{HEIM}/inhalt` | `CYPHERDJ_INHALT` | studio restart |
| bibliothek.mediathek | Media library database | Media library database (sqlite, read only); without it the media library routes answer that it is missing. | datei | `{HOME}/.local/share/cypherdj/mediathek/mediathek.sqlite` | `CYPHERDJ_MEDIATHEK` | studio restart |
| bibliothek.analyse | Analysis store folder | Where the night analysis keeps its track cards and the analysis-only jobs write. | ordner | `{HOME}/werkstatt/cypher-dj-analyse` | `CYPHERDJ_ANALYSE` | studio restart |
| bibliothek.bibliothek_konfig | Library roots file | The file that lists the library's catalog roots. | datei | `{KONFIG}/bibliothek.json` | `CYPHERDJ_BIBLIOTHEK_KONFIG` | page restart |
| bibliothek.vorbereitung | Preparation folder | Where the preparation runs keep their work. | ordner | `{HEIM}/werke/vorbereitung` | `CYPHERDJ_VORBEREITUNG` | page restart |
| bibliothek.katalog | Catalog file | Another katalog.sqlite for the page; without it the catalog lies next to the media library database. | datei | unset | `CYPHERDJ_KATALOG` | studio restart |
| bibliothek.merkmale_cache | Features cache file | Another merkmale.sqlite (cached track features); without it the library tools choose their own place. | datei | unset | `CYPHERDJ_BIBLIOTHEK_CACHE` | studio restart |
| bibliothek.korrekturen | Corrections store folder | Store of the deck in which the one-correction of the set tool is written; an absolute path. | ordner | unset | `CYPHERDJ_KORREKTUREN` | studio restart |
| bibliothek.musik | Music folder | Root of your music collection (folder with the MP3 files), needed by the cue tool. | ordner | unset | `CYPHERDJ_MUSIK` | immediately |
| bibliothek.nml | Traktor collection file | A Traktor collection.nml for the cue tool and for structure suggestion measurements; optional. | datei | unset | `CYPHERDJ_NML` | immediately |
| bibliothek.klang_battery | Battery drum samples | Folder with the Battery drum subfolders (Kick, Snare ...), named by sound/rollen.json as a kit source. | ordner | unset | `CYPHERDJ_KLANG_BATTERY` | page restart |
| bibliothek.klang_maschine | Maschine drum samples | Folder with the Maschine drum subfolders, named by sound/rollen.json as a kit source. | ordner | unset | `CYPHERDJ_KLANG_MASCHINE` | page restart |
| bibliothek.mediathek_projekt | Media library project folder | Checkout of the media library project used for scans after adding a folder (its own venv is used). | ordner | `{HOME}/projects/cypher-mediathek` | `CYPHERDJ_MEDIATHEK_PROJEKT` | page restart |

## Audio

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| audio.master | Audio output | The output the studio master plays on (a sink name). Without a value, cypher-dj start plays on the system's default output; a direct djk-start without --master stays on the silent sink. | senke | unset | `CYPHERDJ_MASTER` | studio restart |
| audio.cue | Headphones | Where you pre-listen (PFL, library preview). Without a value, cypher-dj start takes outputs 3 and 4 of the audio output when it has them and is no surround output, else there are no headphones. off = none, a sink name = its outputs 1 and 2, <sink>:rear = its outputs 3 and 4. A direct djk-start reads it only with --cue-auto. | headphones | unset | `CYPHERDJ_CUE` | studio restart |
| audio.aufnahme_eingaenge | Recording inputs | Which inputs the studio records from (geraete.json); edited on the devices page. | text | unset | editor /geraete | immediately |
| audio.kern_start_bpm | Start tempo | Tempo in BPM the core starts with. | zahl | `128.0` | kern.toml: start_bpm | studio restart |
| audio.kern_ziel_lufs | Target loudness | Target loudness of the master in LUFS. | zahl | `-16.0` | kern.toml: ziel_lufs | studio restart |
| audio.kern_hoerbar_db | Audible threshold | Level in dB above which a channel counts as audible. | zahl | `-26.0` | kern.toml: hoerbar_db | studio restart |
| audio.kern_tief_offen_db | Low band open threshold | Level in dB at which the low band counts as open. | zahl | `-12.0` | kern.toml: tief_offen_db | studio restart |
| audio.kern_limiter_dbtp | Master limiter ceiling | True-peak ceiling of the master limiter in dBTP. | zahl | `-1.0` | kern.toml: limiter_dbtp | studio restart |
| audio.kern_filter_guete | Filter resonance | Resonance (Q) of the DJ filter, 0.5 to 4. | zahl | `0.707` | kern.toml: filter_guete | studio restart |
| audio.kern_keylock_maschine | Key lock engine | Engine of the key lock: r3, bungee or bungee_fein. | auswahl | `r3` | kern.toml: keylock_maschine | studio restart |
| audio.kern_keylock | Key lock | Time stretching keeps the pitch; off plays varispeed. | schalter | `True` | kern.toml: keylock | studio restart |
| audio.kern_kanal_limiter_vorhalt_ms | Channel limiter lookahead | Lookahead of the channel limiters in ms; 0 builds no limiters, 0.1 to 20 builds them (adds latency). | zahl | `0.0` | kern.toml: kanal_limiter_vorhalt_ms | studio restart |
| audio.kern_kanal_limiter_echtspitze | Channel limiter true peak | True-peak detection of the channel limiters (adds 12 samples of latency). | schalter | `False` | kern.toml: kanal_limiter_echtspitze | studio restart |
| audio.kern_stimme_eingang | Voice input | Input pair 1 to 4 whose voice ducks the music; 0 is off. | ganzzahl | `0` | kern.toml: stimme_eingang | studio restart |
| audio.kern_stimme_duck_db | Voice ducking | Music gain while the voice speaks, -40 to 0 dB. | zahl | `-12.0` | kern.toml: stimme_duck_db | studio restart |
| audio.kern_stimme_pegel_db | Voice gain | Gain of the voice in front of the master limiter, -40 to +12 dB. | zahl | `0.0` | kern.toml: stimme_pegel_db | studio restart |
| audio.leitstand_set_basis_bpm | Set base tempo | Base tempo in BPM of a set. | zahl | `128.0` | leitstand.toml: set_basis_bpm | studio restart |
| audio.leitstand_grenzen_tief_verriegeln | Lock low band limits | Locks the low band limits. | schalter | `False` | leitstand.toml: grenzen_tief_verriegeln | studio restart |

## Performance

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| leistung.quantum | Audio block size | Block size in samples (JACK quantum) of the audio core, fallback, plugin hosts, instruments and previewer; all of them must use the same one. 256 is 5.3 ms at 48 kHz; if a full set with all effects leaves gaps, 512 (10.7 ms) gives the core more time. | auswahl | `256` | `CYPHERDJ_QUANTUM` | studio restart |
| leistung.kern_kerne | Cores for the audio core | Physical cores (with their SMT siblings) the audio core may use; all other cores go to the stem separation. Clamped to 1 .. cores-1. Has no effect while the core CPU list (CYPHERDJ_KERN_CPUS) is set: that list takes precedence. | ganzzahl | `4` | `CYPHERDJ_KERN_KERNE` | studio restart |
| leistung.kern_cpus | Core CPU list | Explicit CPU list for the audio core; wins over the core count (setting leistung.kern_kerne, CYPHERDJ_KERN_KERNE): while it is set, changing the core count changes nothing. | text | unset | `CYPHERDJ_KERN_CPUS` | studio restart |
| leistung.stems_cpus | Stems CPU list | Explicit CPU list for the stem separation; wins over the automatic choice. | text | unset | `CYPHERDJ_STEMS_CPUS` | studio restart |
| leistung.stems_cpu_threads | Stem separation threads on CPU | Threads of a CPU stem run: a whole number from 1, or max (all cores of its mask, up to 8). | text | `2` | `CYPHERDJ_STEMS_CPU_THREADS` | page restart |
| leistung.stems_gpu_frei | GPU memory needed for stems | Free GPU memory in MB a stem run needs before it starts. | ganzzahl | `4500` | `CYPHERDJ_STEMS_GPU_FREI_MB` | immediately |
| leistung.stems_speicher_frei | Main memory override for stems | Main memory in MB a stem run may still use; overrides the measured value. | ganzzahl | unset | `CYPHERDJ_STEMS_SPEICHER_FREI_MB` | immediately |
| leistung.worte_gpu_frei | GPU memory needed for word detection | Free GPU memory in MB the word detection needs before it starts. | ganzzahl | `5000` | `CYPHERDJ_WORTE_GPU_FREI_MB` | immediately |
| leistung.insert_ruhe | Insert stage sleep | Idle insert stages of the arrangement cost nothing; set 0 to turn the sleep off. | schalter | `True` | `CYPHERDJ_INSERT_RUHE` | studio restart |
| leistung.spur_ruhe | Instrument track sleep | Idle instrument tracks sleep during playback; set 0 to turn the sleep off. | schalter | `True` | `CYPHERDJ_SPUR_RUHE` | studio restart |
| leistung.chain_pool | Effect chains on several cores | Effect chains of several channels compute at the same time; set 0 to compute them one after the other. | schalter | `True` | `CYPHERDJ_CHAIN_POOL` | studio restart |
| leistung.kern_speicher_budget_mib | Locked memory budget | Locked memory the core may use, in MiB. | ganzzahl | `3800` | kern.toml: speicher_budget_mib | studio restart |
| leistung.kern_max_stretcher | Time stretchers | Largest number of time stretchers the core builds. | ganzzahl | `4` | kern.toml: max_stretcher | studio restart |
| leistung.kern_stretcher_threads | Stretcher threads | Worker threads of the time stretchers. | ganzzahl | `2` | kern.toml: stretcher_threads | studio restart |
| leistung.kern_arr_budget_mib | Arrangement memory budget | Part of the locked memory for arrangement audio in MiB, at most the memory budget. | ganzzahl | `1024` | kern.toml: arr_budget_mib | studio restart |
| leistung.kern_warp_faeden | Warp threads | Worker threads of the warp engine, 1 to 8. | ganzzahl | `4` | kern.toml: warp_faeden | studio restart |
| leistung.kern_graph_faeden | Device graph threads | Worker threads that compute the device graphs one block ahead. auto takes the physical CPU cores of the core process, 2 to 4; 0 computes in the callback. | auswahl | `auto` | kern.toml: graph_faeden | studio restart |
| leistung.kern_hall_faeden | Reverb threads | Worker threads of the reverb pool, 0 to 7; 0 computes the reverbs in the callback. | ganzzahl | `7` | kern.toml: hall_faeden | studio restart |
| leistung.kern_hall_cpus | Reverb CPU list | CPU ids of the reverb workers, comma separated; empty picks them automatically. | text | unset | kern.toml: hall_cpus | studio restart |
| leistung.kern_spur_pool | Track pool | Whether tracks compute on the reverb pool: aus, an or auto. | auswahl | `an` | kern.toml: spur_pool | studio restart |
| leistung.leitstand_zug_vorlauf_takte | Move lead time | Bars of lead time for a planned move. | ganzzahl | `12` | leitstand.toml: zug_vorlauf_takte | studio restart |
| leistung.leitstand_antwort_frist_takte | Answer deadline | Bars the leitstand waits for an answer. | ganzzahl | `4` | leitstand.toml: antwort_frist_takte | studio restart |
| leistung.leitstand_nachrender_ruhe_takte | Re-render quiet time | Bars of quiet before a re-render starts. | ganzzahl | `16` | leitstand.toml: nachrender_ruhe_takte | studio restart |
| leistung.leitstand_journal | Journal detail | voll journals every message, schlank leaves out what carries no news. | auswahl | `voll` | leitstand.toml: journal | studio restart |

## Programs

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| programme.surge_werk | Surge factory patches folder | Folder of the Surge XT factory patches that Surge tracks can name. | ordner | `{HOME}/.local/share/cypherdj/surge-daten/usr/share/surge-xt/patches_factory` | `CYPHERDJ_SURGE_PATCHES` | page restart |
| programme.surge_clap | Surge XT CLAP plugin | The Surge XT CLAP file the listening bench and the previews render Surge presets with, offline. | datei | `{HOME}/.local/share/cypherdj/surge-daten/usr/lib/clap/Surge XT.clap` | `CYPHERDJ_SURGE_CLAP` | page restart |
| programme.plugin_index | Plugin index file | The index of scanned plugins. | datei | `{HOME}/.local/state/cypherdj/plugins/index.json` | `CYPHERDJ_PLUGIN_INDEX` | page restart |
| programme.python | Python for the workshop | Python interpreter (numpy, torchaudio) for workshop jobs; without it the workshop venv is used. | programm | unset | `CYPHERDJ_PYTHON` | studio restart |
| programme.workshop | Workshop folder | Where `cypher-dj workshop` puts the Python environment and the model weights for preparing your own tracks. | ordner | `{HOME}/.local/share/cypherdj/workshop` | `CYPHERDJ_WORKSHOP` | immediately |
| programme.workshop_cache | Workshop download cache | A folder that keeps the wheels and models `cypher-dj workshop` downloads, so the next setup does not fetch them again (the release check on the build machine). | ordner | unset | `CYPHERDJ_WORKSHOP_CACHE` | immediately |
| programme.ffmpeg | ffmpeg program | The encoder program for broadcast and export; an empty value counts as unset. | programm | `ffmpeg` | `CYPHERDJ_FFMPEG` | page restart |
| programme.pactl | pactl program | The PulseAudio-compatible control program; an empty value counts as unset. | programm | `pactl` | `CYPHERDJ_PACTL` | page restart |
| programme.pwcat | pw-cat program | The PipeWire player; an empty value counts as unset. | programm | `pw-cat` | `CYPHERDJ_PWCAT` | page restart |
| programme.rubberband | rubberband program | The time-stretch program the wave editor calls. | programm | `rubberband` | `CYPHERDJ_RUBBERBAND` | page restart |
| programme.hall_render | hall_render program | The reverb render program; without it the installed one is used, else the cargo build of the checkout. | programm | unset | `CYPHERDJ_HALL_RENDER` | page restart |
| programme.graph_render | graph_render program | The effect graph render program of the riser sampler; without it the installed one is used, else the cargo build of the checkout. | programm | unset | `CYPHERDJ_GRAPH_RENDER` | page restart |
| programme.preset_breed | preset_breed program | The program that crosses kept presets for the BREED key; without it the installed one is used, else the cargo build of the checkout. | programm | unset | `CYPHERDJ_PRESET_BREED` | page restart |
| programme.node | Node program | Node binary used for the agent hand server; without it the one next to the install, else /usr/bin/node. | programm | unset | `CYPHERDJ_NODE` | studio restart |
| programme.strudel | Strudel folder | Folder that holds the Strudel packages/ folder; it must exist. Without it the one next to the install or ~/strudel is used. | ordner | unset | `CYPHERDJ_STRUDEL` | studio restart |
| programme.vst3_pfade | Extra VST3 folders | Further folders with your own VST3 bundles, ':' separated, added after ~/.local/lib/cypherdj/vst3. | text | unset | `CYPHERDJ_VST3_PFADE` | studio restart |
| programme.harmonie_python | Chord detector Python | Interpreter of the chord detector; without it CYPHERDJ_PYTHON, then the workshop venv. | programm | unset | `CYPHERDJ_HARMONIE_PYTHON` | immediately |
| programme.mik_python | Key detector Python | Interpreter of the key analysis environment; default is the key_energy venv under ~/cypher-dj/cues. | programm | `{HOME}/cypher-dj/cues/venv-mik/bin/python` | `CYPHERDJ_MIK_PYTHON` | immediately |
| programme.mik | Key detector folder | Folder of the key analysis environment; its bin/python is used when no interpreter is named. | ordner | unset | `CYPHERDJ_MIK` | immediately |
| programme.plugin_pfade | Plugin folders | The folders scanned for plugins; edited on its own page. | text | unset | editor /plugins/pfade | immediately |
| programme.carla_discovery | Carla discovery program | Program that probes plugins during a scan; without it the system carla-discovery-native is used. | programm | unset | `DJK_CARLA_DISCOVERY` | immediately |
| programme.strudel_pakete | Strudel packages folder | The packages folder of a Strudel checkout that the generators read. It wins over CYPHERDJ_STRUDEL; without it the folder is taken from there, else from the bundled copy, else ~/strudel/packages. | ordner | unset | `STRUDEL_PAKETE` | studio restart |
| programme.werkstatt_comfy_musik_url | Music server address | Address of the image and music server of the workshop, for example http://host:8288. Empty keeps the default of the music skill. Read from werkstatt.toml by the workshop tools when they run. | text | unset | werkstatt.toml: comfy_musik_url | immediately |
| programme.werkstatt_bestand | Workshop library folder | Library store folder of the workshop. Empty means the storage table. Read from werkstatt.toml by the workshop tools when they run. | ordner | unset | werkstatt.toml: bestand | immediately |
| programme.werkstatt_threads | Analysis threads | Number of threads of the workshop analysis. Read from werkstatt.toml by the workshop tools when they run. | ganzzahl | `4` | werkstatt.toml: threads | immediately |
| programme.werkstatt_luft_db | Air band level (dB) | Air band level in dB of the workshop rendering. Read from werkstatt.toml by the workshop tools when they run. | zahl | `-12.0` | werkstatt.toml: luft_db | immediately |
| programme.werkstatt_tor_raster_ms | Gate grid (ms) | Grid of the gate effect in milliseconds. Read from werkstatt.toml by the workshop tools when they run. | zahl | `8.0` | werkstatt.toml: tor_raster_ms | immediately |
| programme.werkstatt_tor_klarheit | Gate clarity | Clarity amount of the gate effect, 0 to 1. Read from werkstatt.toml by the workshop tools when they run. | zahl | `0.1` | werkstatt.toml: tor_klarheit | immediately |
| programme.werkstatt_tor_streckfaktor | Gate stretch factor | Stretch factor of the gate effect, 0 to 1. Read from werkstatt.toml by the workshop tools when they run. | zahl | `0.2` | werkstatt.toml: tor_streckfaktor | immediately |
| programme.werkstatt_tor_headroom_dbtp | Gate headroom (dBTP) | True-peak headroom of the gate effect in dBTP (at most 0). Read from werkstatt.toml by the workshop tools when they run. | zahl | `-1.0` | werkstatt.toml: tor_headroom_dbtp | immediately |
| programme.werkstatt_stimmung_max_cent | Tuning limit (cent) | Largest tuning correction in cent the workshop applies to a sound. Read from werkstatt.toml by the workshop tools when they run. | zahl | `35.0` | werkstatt.toml: stimmung_max_cent | immediately |

## Controllers

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| controller.kern_controller_geraet | Controller mapping | Name of the controller mapping file (controller/<name>.json) the core loads; empty means no controller. A studio with no desk mapping of its own gets pult at its first start. | text | unset | kern.toml: controller_geraet | studio restart |
| controller.leitstand_autonomie_start | Autonomy at start | Autonomy level 0 to 3 the leitstand starts with. | ganzzahl | `1` | leitstand.toml: autonomie_start | studio restart |

## Broadcast

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| sendung.ziele | Broadcast targets | Broadcast targets and their secrets; managed on its own page. | text | unset | editor /sendung | immediately |
| sendung.obs_ws_port | OBS WebSocket port | Port of the OBS WebSocket server that the broadcast control talks to on this machine. | ganzzahl | `4455` | `OBS_WS_PORT` | studio restart |

## Access

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| zugriff.hand_schluessel_datei | Agent key file | File with the agent key the hand tool uses; by default the user's hand.token for the production page. | datei | `{KONFIG}/hand.token` | `DJK_HAND_SCHLUESSEL_DATEI` | immediately |
| zugriff.hand_skille | Agent skills folder | Folder of skill folders the hand tool offers; without it the public skills next to the program. | ordner | unset | `DJK_HAND_SKILLE` | immediately |
| zugriff.hand_skille_nur | Limit agent skills | Comma list of skill names the hand tool offers; without it all of them. | text | unset | `DJK_HAND_SKILLE_NUR` | immediately |
| zugriff.hand_antwort_max | Agent answer size limit | Largest answer of a hand tool in characters. | ganzzahl | `80000` | `DJK_HAND_ANTWORT_MAX` | immediately |
| zugriff.ohr_schluessel_datei | Listening service key file | File with the key for the external listening service. | datei | `{HOME}/.config/cypher/keys/openrouter.key` | `DJK_OHR_SCHLUESSEL_DATEI` | immediately |
| zugriff.ohr_url | Listening service address | Address of the external listening service. | text | `https://openrouter.ai/api/v1/chat/completions` | `DJK_OHR_URL` | immediately |
| zugriff.ohr_modell | Listening service model | Model the listening service uses. | text | `openai/gpt-6.3-astra` | `DJK_OHR_MODELL` | immediately |
| zugriff.ohr_usd_je_minute | Listening cost estimate | Estimated cost in USD per minute of audio when the service reports none. | zahl | `0.15` | `DJK_OHR_USD_JE_MINUTE` | immediately |
| zugriff.kopplung | Tablet pairing | Pairing of tablets and the list of paired devices; managed on its own page. | text | unset | editor /kopplung | immediately |
| zugriff.hand | Agent keys | Agent keys, the agent brake and the agent log; managed on its own page. | text | unset | editor /hand | immediately |
| zugriff.kern_udp_port | Core UDP port | UDP port of the audio core (the instance offset is added). | ganzzahl | `47100` | kern.toml: udp_port | studio restart |
| zugriff.kern_hand_osc | Hand over OSC | Lets the agent hand play over OSC (/test/hand) without the test mode. | schalter | `False` | kern.toml: hand_osc | studio restart |
| zugriff.leitstand_ws_port | Leitstand websocket port | WebSocket port of the leitstand (the instance offset is added). | ganzzahl | `47200` | leitstand.toml: ws_port | studio restart |
| zugriff.leitstand_abo_port | Leitstand subscription port | UDP port on which the leitstand subscribes to the core. | ganzzahl | `47110` | leitstand.toml: abo_port | studio restart |
| zugriff.leitstand_rechner_socket | Calculator socket | Socket file of the calculator service. | datei | `$XDG_RUNTIME_DIR/cypherdj/rechner.sock` | leitstand.toml: rechner_socket | studio restart |

## Building blocks

| id | title | help | type | default | stored in | takes effect |
|---|---|---|---|---|---|---|
| bausteine.autostart_strudel | Start Strudel streams with the studio | Whether djk-start starts the strudel streams block when the studio starts; unset means off for a direct djk-start. | schalter | `True` | `CYPHERDJ_AUTOSTART_STRUDEL` | studio restart |
| bausteine.autostart_bk_stroeme | Start Device graph streams with the studio | Whether djk-start starts the device graph streams block when the studio starts; unset means off for a direct djk-start. | schalter | `True` | `CYPHERDJ_AUTOSTART_BK_STROEME` | studio restart |
| bausteine.autostart_instrumente | Start Instrument hosts with the studio | Whether djk-start starts the instrument hosts block when the studio starts; unset means off for a direct djk-start. | schalter | `True` | `CYPHERDJ_AUTOSTART_INSTRUMENTE` | studio restart |
| bausteine.autostart_arr1 | Start Arrangement host 1 with the studio | Whether djk-start starts the arrangement host 1 block when the studio starts; unset means off for a direct djk-start. | schalter | `False` | `CYPHERDJ_AUTOSTART_ARR1` | studio restart |
| bausteine.autostart_arr2 | Start Arrangement host 2 with the studio | Whether djk-start starts the arrangement host 2 block when the studio starts; unset means off for a direct djk-start. | schalter | `False` | `CYPHERDJ_AUTOSTART_ARR2` | studio restart |
| bausteine.autostart_pult_studio | Start Controller bridge with the studio | Whether djk-start brings up the controller bridge when the studio starts; unset means on. Off leaves it down until djk-baustein pult an. | schalter | `True` | `CYPHERDJ_AUTOSTART_PULT` | studio restart |
| bausteine.autostart_pult | Start the controller bridge at login | Whether the controller bridge unit is enabled so that it starts at login. | schalter | unset | unit cypherdj-pult.service | immediately |

## Internal settings

161 internal settings (test, build and diagnosis switches) are not listed here; see djk/config/einstellungen.json.
