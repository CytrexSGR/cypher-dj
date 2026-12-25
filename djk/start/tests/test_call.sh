#!/usr/bin/env bash
# Prüflauf für Aufruf, Konfiguration und Riegel von djk-start/djk-stop, ohne Units, ohne PipeWire, ohne Ton.
# Alles läuft über --vorlagen-nach (füllt Drop-ins in ein Wegwerf-Verzeichnis) oder bricht vorher ab.
# Aufruf: tests/test_call.sh
# Prüfpunkte:
#   A1 jede Option ohne Wert (letztes Argument, oder gefolgt von einer Option) -> Rückgabe 2 binnen 3 s, Meldung nennt
#      die Option, kein Traceback; djk-stop --instanz ebenso. Negativ-Kontrolle: djk-stop --instanz i --still -> 0.
#   A2 Konfiguration: Befehlseinschleusung in udp_port, kaputte TOML, Port außerhalb, Wahrheitswert als Port,
#      relativer Arbeitsbestand -> Rückgabe 2, Meldung nennt Datei und Schlüssel, kein Traceback, nichts ausgeführt.
#      Negativ-Kontrolle: unveränderte config/kern.toml -> 0.
#   A3 Weitergabe: --kern-konfig mit udp_port 47170 und eigenem Arbeitsbestand -> Oberfläche bekommt --kern-port,
#      --arbeitsbestand, --leitstand-ws; Leitstand --kern-port und --kern-konfig.
#   A4 Prüfmodus: Vorgabe setzt --pruefmodus beim Kern, --ohne-pruefmodus nicht.
#   A10 Link bridge: drop-in rendered with the instance ports, named in djk-stop, not in UNITS.
#   A5 Riegel: "stumm" mitten im Namen -> 3; cypher_stumm, cypher_stumm-<i>, cypherdj-pruef-* -> 0.
# Rückgabe: 0 alle Punkte OK, 1 mindestens einer FEHL.
set -uo pipefail
HIER=$(cd "$(dirname "$0")" && pwd)
START=$(cd "$HIER/.." && pwd)
DJK=$(cd "$START/.." && pwd)
O=$(mktemp -d "${TMPDIR:-/tmp}/djk-aufruf-test.XXXX")
trap 'rm -rf "$O"' EXIT
OK=0; FEHL=0
pruef() { if [ "$1" = 0 ]; then echo "OK   $2"; OK=$((OK + 1)); else echo "FEHL $2"; FEHL=$((FEHL + 1)); fi; }
# Läuft höchstens 3 s; Rückgabe 124 heißt: hing.
lauf() { local aus=$1; shift; timeout 3 "$@" > "$aus" 2>&1; }
VN=(--instanz i --vorlagen-nach)
# Host independent: the core split always comes from an invented sysfs tree (8 cores, 16 threads like the dev box), never from the real machine.
SYS="$O/sys"; mkdir -p "$SYS"
for c in $(seq 0 15); do mkdir -p "$SYS/cpu$c/topology"; echo $((c % 8)) > "$SYS/cpu$c/topology/core_id"; echo 0 > "$SYS/cpu$c/topology/physical_package_id"; done
echo 0-15 > "$SYS/online"
export CYPHERDJ_SYSFS_CPU="$SYS"
unset CYPHERDJ_KERN_KERNE CYPHERDJ_KERN_CPUS CYPHERDJ_STEMS_CPUS CYPHERDJ_KERN_CPUS_TEILEN
export CYPHERDJ_STUDIO_CPUS="0-3 8-11"   # never read the real studio unit from a test

# A1 fehlende Werte
for opt in --instanz --master --cue --kern-konfig --leitstand-konfig --vorlagen-nach; do
  lauf "$O/a1.txt" "$START/djk-start" "$opt"; R=$?
  [ "$R" = 2 ] && grep -q -- "$opt" "$O/a1.txt" && ! grep -q Traceback "$O/a1.txt"
  pruef $? "A1 djk-start $opt (letztes): Rückgabe $R: $(head -1 "$O/a1.txt")"
done
for opt in --master --cue --kern-konfig --leitstand-konfig --vorlagen-nach; do
  # immer hinter --vorlagen-nach: dieser Punkt darf nie in den echten Start fallen
  lauf "$O/a1.txt" "$START/djk-start" "${VN[@]}" "$O/v" "$opt" --ton-frei; R=$?
  [ "$R" = 2 ] && grep -q -- "$opt" "$O/a1.txt"; pruef $? "A1 djk-start $opt --ton-frei: Rückgabe $R: $(head -1 "$O/a1.txt")"
done
lauf "$O/a1.txt" "$START/djk-stop" --instanz; R=$?
[ "$R" = 2 ] && grep -q -- "--instanz" "$O/a1.txt"; pruef $? "A1 djk-stop --instanz (letztes): Rückgabe $R: $(head -1 "$O/a1.txt")"
# the negative control runs djk-stop for real: stub systemctl/pactl/fuser and temp shm/runtime dirs, so instance i's units and
# core state on this machine are never touched (2026-11-18: djk-stop deletes /dev/shm/cypherdj-i/* and stops cypherdj-*-i units)
mkdir -p "$O/stopbin" "$O/stopshm" "$O/stoprun"
for s in systemctl pactl fuser; do printf '#!/usr/bin/env bash\nexit 1\n' > "$O/stopbin/$s"; chmod +x "$O/stopbin/$s"; done
lauf "$O/a1.txt" env PATH="$O/stopbin:$PATH" DJK_SHM_BASIS="$O/stopshm" XDG_RUNTIME_DIR="$O/stoprun" "$START/djk-stop" --instanz i --still; R=$?
pruef $([ "$R" = 0 ]; echo $?) "A1 Negativ-Kontrolle djk-stop --instanz i --still: Rückgabe $R"

# A2 Konfiguration
kk() { sed "s|^$1 *=.*|$1 = $2|" "$DJK/config/kern.toml" > "$O/kern.toml"; }
fall() {  # $1 Name, $2 Datei-Option, $3 Schlüssel für die Meldung
  lauf "$O/a2.txt" "$START/djk-start" "${VN[@]}" "$O/v" "$2" "$O/${4:-kern}.toml"; R=$?
  [ "$R" = 2 ] && grep -q "${4:-kern}.toml" "$O/a2.txt" && grep -q -- "$3" "$O/a2.txt" && ! grep -q Traceback "$O/a2.txt" \
    && [ ! -e "$O/eingeschleust" ]
  pruef $? "A2 $1: Rückgabe $R: $(head -1 "$O/a2.txt")"
}
kk udp_port "\"V[\$(touch $O/eingeschleust)]\""; fall "Einschleusung in udp_port" --kern-konfig udp_port
sed 's|^udp_port *=.*|udp_port = |' "$DJK/config/kern.toml" > "$O/kern.toml"; fall "kaputte TOML" --kern-konfig "kern.toml"
kk udp_port 99999; fall "udp_port 99999" --kern-konfig udp_port
kk udp_port 47100.5; fall "udp_port 47100.5" --kern-konfig udp_port
kk arbeitsbestand '"material"'; fall "arbeitsbestand relativ" --kern-konfig arbeitsbestand
kk arbeitsbestand '"/dev/shm/mit leerzeichen"'; fall "arbeitsbestand mit Leerzeichen" --kern-konfig arbeitsbestand
sed 's|^ws_port *=.*|ws_port = true|' "$DJK/config/leitstand.toml" > "$O/leitstand.toml"; fall "ws_port true" --leitstand-konfig ws_port leitstand
cp "$DJK/config/kern.toml" "$O/kern.toml"
lauf "$O/a2.txt" "$START/djk-start" "${VN[@]}" "$O/v" --kern-konfig "$O/kern.toml"; R=$?
pruef $([ "$R" = 0 ]; echo $?) "A2 Negativ-Kontrolle unveränderte kern.toml: Rückgabe $R"

# A3 Weitergabe an Oberfläche und Leitstand
sed -e 's|^udp_port *=.*|udp_port = 47170|' -e 's|^arbeitsbestand *=.*|arbeitsbestand = "/dev/shm/cypherdj/material-abw"|' \
  "$DJK/config/kern.toml" > "$O/kern.toml"
rm -rf "$O/v"; lauf "$O/a3.txt" "$START/djk-start" "${VN[@]}" "$O/v" --kern-konfig "$O/kern.toml"; R=$?
OF=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
LS=$(grep '^ExecStart=/' "$O/v/cypherdj-leitstand.service.d/betrieb.conf" 2>/dev/null)
[ "$R" = 0 ] && [[ "$OF" == *"--kern-port 56170"* ]] && [[ "$OF" == *"--arbeitsbestand /dev/shm/cypherdj-i/material-abw"* ]] \
  && [[ "$OF" == *"--leitstand-ws 56200"* ]] && [[ "$LS" == *"--kern-port 56170"* ]] && [[ "$LS" == *"--kern-konfig $O/kern.toml"* ]]
pruef $? "A3 Weitergabe udp_port/arbeitsbestand: Rückgabe $R | $OF | $LS"

# A2b a home folder with an umlaut or a blank: the default config files need not exist, and an umlaut path may hold one
for h in jürgen "with blank"; do
  mkdir -p "$O/$h"; rm -rf "$O/v"; HOME="$O/$h" lauf "$O/a2b.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
  pruef $([ "$R" = 0 ]; echo $?) "A2b home '$h' without a config file: Rückgabe $R: $(head -1 "$O/a2b.txt")"
done
mkdir -p "$O/jürgen/.config/cypherdj-i"; cp "$DJK/config/kern.toml" "$O/jürgen/.config/cypherdj-i/kern.toml"
rm -rf "$O/v"; HOME="$O/jürgen" lauf "$O/a2b.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
pruef $([ "$R" = 0 ]; echo $?) "A2b home with an umlaut and its own kern.toml: Rückgabe $R: $(head -1 "$O/a2b.txt")"

# A4 Prüfmodus als Vorgabe
rm -rf "$O/v"; lauf "$O/a4.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
K1=$(grep '^ExecStart=/' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null)
rm -rf "$O/v"; lauf "$O/a4b.txt" "$START/djk-start" "${VN[@]}" "$O/v" --ohne-pruefmodus; R2=$?
K2=$(grep '^ExecStart=/' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null)
[ "$R" = 0 ] && [[ "$K1" == *"--pruefmodus"* ]] && [ "$R2" = 0 ] && [ -n "$K2" ] && [[ "$K2" != *"--pruefmodus"* ]]
pruef $? "A4 Prüfmodus: Vorgabe mit ($R), --ohne-pruefmodus ohne ($R2)"

# A3b Mediathek-Pfad: CYPHERDJ_MEDIATHEK wird durchgereicht, ohne Variable fehlt die Option, Leerzeichen -> 2
rm -rf "$O/v"; CYPHERDJ_MEDIATHEK=/tmp/mt-pruef/mediathek.sqlite lauf "$O/a3b.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
OF=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
rm -rf "$O/v"; CYPHERDJ_UMGEBUNG=/nicht/da lauf "$O/a3c.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R2=$?
OF2=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
CYPHERDJ_MEDIATHEK="/tmp/mit leer/m.sqlite" lauf "$O/a3d.txt" "$START/djk-start" "${VN[@]}" "$O/v2"; R3=$?
[ "$R" = 0 ] && [[ "$OF" == *"--mediathek /tmp/mt-pruef/mediathek.sqlite"* ]] && [ "$R2" = 0 ] && [ -n "$OF2" ] && [[ "$OF2" != *"--mediathek"* ]] && [ "$R3" = 2 ]
pruef $? "A3b Mediathek-Pfad: mit Variable ($R) durchgereicht, ohne ($R2) keine Option, mit Leerzeichen ($R3, erwartet 2)"
# A3e Katalog-Pfad (Paket 1.13): CYPHERDJ_KATALOG wird als --katalog durchgereicht, ohne Variable fehlt die Option, Leerzeichen -> 2
rm -rf "$O/v"; CYPHERDJ_KATALOG=/tmp/w1-ziel/katalog.sqlite lauf "$O/a3e.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
OF=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
rm -rf "$O/v"; lauf "$O/a3f.txt" env -u CYPHERDJ_KATALOG CYPHERDJ_UMGEBUNG=/nicht/da "$START/djk-start" "${VN[@]}" "$O/v"; R2=$?
OF2=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
CYPHERDJ_KATALOG="/tmp/mit leer/k.sqlite" lauf "$O/a3g.txt" "$START/djk-start" "${VN[@]}" "$O/v2"; R3=$?
[ "$R" = 0 ] && [[ "$OF" == *"--katalog /tmp/w1-ziel/katalog.sqlite"* ]] && [ "$R2" = 0 ] && [ -n "$OF2" ] && [[ "$OF2" != *"--katalog"* ]] && [ "$R3" = 2 ]
pruef $? "A3e Katalog-Pfad: mit Variable ($R) durchgereicht, ohne ($R2) keine Option, mit Leerzeichen ($R3, erwartet 2)"
# A3h Ablage und Python (Paket 1.13 S3a): CYPHERDJ_ANALYSE wird als --analyse, CYPHERDJ_PYTHON als --python durchgereicht, ohne Variable fehlt die Option;
#     Leerzeichen -> 2; eine Prüfinstanz nimmt nur eine Ablage unter /tmp oder /dev/shm (nie die echte unter ~/werkstatt) -> 2
rm -rf "$O/v"; CYPHERDJ_ANALYSE=/tmp/w3a-ziel/analyse CYPHERDJ_PYTHON=/tmp/w3a-py/bin/python lauf "$O/a3h.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
OF=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
rm -rf "$O/v"; lauf "$O/a3i.txt" env -u CYPHERDJ_ANALYSE -u CYPHERDJ_PYTHON CYPHERDJ_UMGEBUNG=/nicht/da "$START/djk-start" "${VN[@]}" "$O/v"; R2=$?
OF2=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
CYPHERDJ_ANALYSE="/tmp/mit leer/a" lauf "$O/a3j.txt" "$START/djk-start" "${VN[@]}" "$O/v2"; R3=$?
CYPHERDJ_PYTHON="/tmp/mit leer/python" lauf "$O/a3k.txt" "$START/djk-start" "${VN[@]}" "$O/v3"; R4=$?
CYPHERDJ_ANALYSE="$HOME/werkstatt/cypher-dj-analyse" lauf "$O/a3l.txt" "$START/djk-start" "${VN[@]}" "$O/v4"; R5=$?
[ "$R" = 0 ] && [[ "$OF" == *"--analyse /tmp/w3a-ziel/analyse"* ]] && [[ "$OF" == *"--python /tmp/w3a-py/bin/python"* ]] && [ "$R2" = 0 ] && [ -n "$OF2" ] \
  && [[ "$OF2" != *"--analyse"* ]] && [[ "$OF2" != *"--python"* ]] && [ "$R3" = 2 ] && [ "$R4" = 2 ] && [ "$R5" = 2 ]
pruef $? "A3h Ablage/Python: mit Variablen ($R) durchgereicht, ohne ($R2) keine Option, mit Leerzeichen ($R3, $R4) und echte Ablage in der Prüfinstanz ($R5) erwartet 2"

# A3m Bestand für Eins-Korrekturen (Paket 1.13 S3b): CYPHERDJ_KORREKTUREN wird als --korrekturen durchgereicht, ohne Variable fehlt die Option; Leerzeichen -> 2;
#     eine Prüfinstanz nimmt nur einen Bestand unter /tmp oder /dev/shm (nie ~/cypher-dj/bestand) -> 2
rm -rf "$O/v"; CYPHERDJ_KORREKTUREN=/tmp/w3b-ziel/bestand lauf "$O/a3m.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
OF=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
rm -rf "$O/v"; lauf "$O/a3n.txt" env -u CYPHERDJ_KORREKTUREN CYPHERDJ_UMGEBUNG=/nicht/da "$START/djk-start" "${VN[@]}" "$O/v"; R2=$?
OF2=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
CYPHERDJ_KORREKTUREN="/tmp/mit leer/b" lauf "$O/a3o.txt" "$START/djk-start" "${VN[@]}" "$O/v2"; R3=$?
CYPHERDJ_KORREKTUREN="$HOME/cypher-dj/bestand" lauf "$O/a3p.txt" "$START/djk-start" "${VN[@]}" "$O/v4"; R4=$?
[ "$R" = 0 ] && [[ "$OF" == *"--korrekturen /tmp/w3b-ziel/bestand"* ]] && [ "$R2" = 0 ] && [ -n "$OF2" ] && [[ "$OF2" != *"--korrekturen"* ]] && [ "$R3" = 2 ] && [ "$R4" = 2 ]
pruef $? "A3m Bestand für Korrekturen: mit Variable ($R) durchgereicht, ohne ($R2) keine Option, mit Leerzeichen ($R3) und echter Bestand in der Prüfinstanz ($R4) erwartet 2"
# A5 Riegel
for z in "alsa_output.stummschalter_echt:playback_F" "echt_stumm:playback_F" "cypher_stumm_echt:playback_F"; do
  rm -rf "$O/v"; lauf "$O/a5.txt" "$START/djk-start" "${VN[@]}" "$O/v" --master "$z" --ohne-cue; R=$?
  [ "$R" = 3 ] && [ ! -e "$O/v" ]; pruef $? "A5 Riegel $z: Rückgabe $R"
done
for z in "cypher_stumm:playback_F" "cypher_stumm-i:playback_F" "cypherdj-pruef-i-start:playback_F"; do
  rm -rf "$O/v"; lauf "$O/a5.txt" "$START/djk-start" "${VN[@]}" "$O/v" --master "$z" --ohne-cue; R=$?
  pruef $([ "$R" = 0 ]; echo $?) "A5 Negativ-Kontrolle Riegel $z: Rückgabe $R"
done

# A6 --arr1 (Paket 1.18): der Produktions-Wirt startet über djk-start; die Option ist bekannt (Vorlagen-Modus nimmt sie an), steht in --help und im
#    Aufruf, und die Zeile mit djk-instrumente --arr1 steht im Startweg. Negativ-Kontrolle: eine unbekannte Option bleibt Rückgabe 2.
rm -rf "$O/v"; lauf "$O/a6.txt" "$START/djk-start" "${VN[@]}" "$O/v" --arr1; R=$?
pruef $([ "$R" = 0 ]; echo $?) "A6 djk-start --arr1 (Vorlagen-Modus): Rückgabe $R"
lauf "$O/a6.txt" "$START/djk-start" --help; R=$?
[ "$R" = 0 ] && grep -q -- "^  --arr1 " "$O/a6.txt"; pruef $? "A6 --help beschreibt --arr1: Rückgabe $R"
grep -q 'djk-instrumente" --instanz "$I" --arr1' "$START/djk-start"; pruef $? "A6 der Startweg ruft djk-instrumente --arr1"
lauf "$O/a6.txt" "$START/djk-start" "${VN[@]}" "$O/v" --arr2; R=$?
pruef $([ "$R" = 0 ]; echo $?) "A6 djk-start --arr2 (Vorlagen-Modus, 1.9): Rückgabe $R"
rm -rf "$O/v"; lauf "$O/a6.txt" "$START/djk-start" "${VN[@]}" "$O/v" --arr1 --arr2; R=$?
pruef $([ "$R" = 0 ]; echo $?) "A6 djk-start --arr1 --arr2 zusammen: Rückgabe $R"
lauf "$O/a6.txt" "$START/djk-start" --help; R=$?
[ "$R" = 0 ] && grep -q -- "^  --arr2 " "$O/a6.txt"; pruef $? "A6 --help beschreibt --arr2: Rückgabe $R"
grep -q 'djk-instrumente" --instanz "$I" --arr2' "$START/djk-start"; pruef $? "A6 der Startweg ruft djk-instrumente --arr2"
lauf "$O/a6.txt" "$START/djk-start" "${VN[@]}" "$O/v" --arr3; R=$?
[ "$R" = 2 ]; pruef $? "A6 Negativ-Kontrolle --arr3: Rückgabe $R"

# A7 --kit-ordner (package 1.9 T2.0): the option is known (Vorlagen mode accepts it), is in --help, an existing directory is accepted, a file or a missing
#    path is return 2 with a message naming the option, and the start path hands CYPHERDJ_KIT_ORDNER to the units (systemd-run --setenv on the starte line).
#    Negative control: without --kit-ordner the same call stays return 0 and the start path still sets CYPHERDJ_INSTANZ.
mkdir -p "$O/kitsd"; : > "$O/keinordner"
rm -rf "$O/v"; lauf "$O/a7.txt" "$START/djk-start" "${VN[@]}" "$O/v" --kit-ordner "$O/kitsd"; R=$?
pruef $([ "$R" = 0 ]; echo $?) "A7 djk-start --kit-ordner DIR (Vorlagen-Modus): Rückgabe $R"
lauf "$O/a7.txt" "$START/djk-start" --help; R=$?
[ "$R" = 0 ] && grep -q -- "^  --kit-ordner " "$O/a7.txt"; pruef $? "A7 --help beschreibt --kit-ordner: Rückgabe $R"
grep -E '^ *systemd-run .*--setenv=CYPHERDJ_KIT_ORDNER=\$KIT_ORDNER' "$START/djk-start" | grep -q 'CYPHERDJ_INSTANZ=\$I'; pruef $? "A7 die starte-Zeile gibt CYPHERDJ_KIT_ORDNER neben CYPHERDJ_INSTANZ weiter"
for z in "$O/keinordner" "$O/gibtsnicht"; do
  lauf "$O/a7.txt" "$START/djk-start" "${VN[@]}" "$O/v" --kit-ordner "$z"; R=$?
  [ "$R" = 2 ] && grep -q -- "--kit-ordner" "$O/a7.txt" && ! grep -q Traceback "$O/a7.txt"; pruef $? "A7 --kit-ordner $(basename "$z") (kein Ordner): Rückgabe $R: $(head -1 "$O/a7.txt")"
done
lauf "$O/a7.txt" "$START/djk-start" --kit-ordner; R=$?
[ "$R" = 2 ] && grep -q -- "--kit-ordner" "$O/a7.txt"; pruef $? "A7 --kit-ordner (letztes, ohne Wert): Rückgabe $R"
rm -rf "$O/v"; lauf "$O/a7.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
pruef $([ "$R" = 0 ]; echo $?) "A7 Negativ-Kontrolle ohne --kit-ordner: Rückgabe $R"

# A7 Core allocation (cores.py): on an invented sysfs tree (8 cores, 16 threads like the dev box) the kern process gets 4 physical cores with siblings
#    (CPUAffinity 0-3 8-11), the page gets the rest as CYPHERDJ_STEMS_CPUS (4-7,12-15), the start line "Cores:" names both.
#    CYPHERDJ_KERN_KERNE=2 changes both; an explicit CYPHERDJ_KERN_CPUS wins (stems = the rest); an explicit CYPHERDJ_STEMS_CPUS wins for the stems;
#    a core count outside the range is clamped (with a note); a core count that is no number, and a CPU that does not exist -> return 2, nothing filled.
kerne_lauf() { rm -rf "$O/v"; env -u CYPHERDJ_KERN_CPUS -u CYPHERDJ_STEMS_CPUS -u CYPHERDJ_KERN_KERNE CYPHERDJ_UMGEBUNG=/nicht/da CYPHERDJ_SYSFS_CPU="$SYS" "$@" > "$O/a7.txt" 2>&1; }
kerne_lauf timeout 3 "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
AFF=$(grep '^CPUAffinity=' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null); STE=$(grep '^Environment=CYPHERDJ_STEMS_CPUS=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"0-3 8-11\"" ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=4-7,12-15" ] && grep -q "^Cores: kern process 4 physical cores (CPUs 0-3 8-11), stems CPUs 4-7,12-15$" "$O/a7.txt"
pruef $? "A7 default 4 cores: $AFF, $STE (return $R)"
kerne_lauf env CYPHERDJ_KERN_KERNE=2 timeout 3 "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
AFF=$(grep '^CPUAffinity=' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null); STE=$(grep '^Environment=CYPHERDJ_STEMS_CPUS=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"0-1 8-9\"" ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=2-7,10-15" ]
pruef $? "A7 CYPHERDJ_KERN_KERNE=2: $AFF, $STE (return $R)"
kerne_lauf env CYPHERDJ_KERN_CPUS="0 1 8 9" timeout 3 "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
AFF=$(grep '^CPUAffinity=' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null); STE=$(grep '^Environment=CYPHERDJ_STEMS_CPUS=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"0-1 8-9\"" ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=2-7,10-15" ] && grep -q "^Cores: kern process CYPHERDJ_KERN_CPUS (CPUs 0-1 8-9)" "$O/a7.txt"
pruef $? "A7 explicit CYPHERDJ_KERN_CPUS wins: $AFF, $STE (return $R)"
kerne_lauf env CYPHERDJ_STEMS_CPUS="6-7" timeout 3 "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
AFF=$(grep '^CPUAffinity=' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null); STE=$(grep '^Environment=CYPHERDJ_STEMS_CPUS=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"0-3 8-11\"" ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=6-7" ]
pruef $? "A7 explicit CYPHERDJ_STEMS_CPUS wins for the stems: $STE (return $R)"
kerne_lauf env CYPHERDJ_KERN_KERNE=8 timeout 3 "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
AFF=$(grep '^CPUAffinity=' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null); STE=$(grep '^Environment=CYPHERDJ_STEMS_CPUS=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"0-6 8-14\"" ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=7,15" ] && grep -q "note: CYPHERDJ_KERN_KERNE = 8 is outside 1 to 7.*using 7" "$O/a7.txt"
pruef $? "A7 core count 8 is clamped: $AFF, $STE (return $R)"
kerne_lauf env CYPHERDJ_KERN_KERNE=vier timeout 3 "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
[ "$R" = 2 ] && grep -q "whole number" "$O/a7.txt" && [ ! -e "$O/v/cypherdj-kern.service.d/betrieb.conf" ]
pruef $? "A7 negative control core count 'vier': return $R, nothing filled"
kerne_lauf env CYPHERDJ_KERN_CPUS="0 99" timeout 3 "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
[ "$R" = 2 ] && grep -q "not online" "$O/a7.txt"; pruef $? "A7 negative control CPU 99: return $R"


# A7 test instance off the studio CPUs (plan 2026-12-06 task 1.2): with --instanz the kern CPUs are cores the studio does not use. The studio set comes from
#    CYPHERDJ_STUDIO_CPUS (test seam; the real script reads the CPUAffinity of the loaded cypherdj-kern.service). The cases above run in production mode
#    (no --instanz) and pin that nothing changed there; the start line names the cores of an instance. Negative controls: overlap refused, shared on request.
inst_lauf() { rm -rf "$O/v"; env -u CYPHERDJ_KERN_CPUS -u CYPHERDJ_STEMS_CPUS -u CYPHERDJ_KERN_KERNE -u CYPHERDJ_KERN_CPUS_TEILEN CYPHERDJ_UMGEBUNG=/nicht/da CYPHERDJ_SYSFS_CPU="$SYS" "$@" > "$O/a7.txt" 2>&1; }
affin() { grep '^CPUAffinity=' "$O/v/cypherdj-kern.service.d/betrieb.conf" 2>/dev/null; }
stems() { grep '^Environment=CYPHERDJ_STEMS_CPUS=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null; }
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-3 8-11" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin); STE=$(stems)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"4-7 12-15\"" ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=4-7,12-15" ] && grep -q "^Cores: test instance, kern CPUs 4-7 12-15 (outside the studio CPUs 0-3 8-11), stems CPUs 4-7,12-15$" "$O/a7.txt"
pruef $? "A7 instance with the studio on 0-3 8-11 gets 4-7 12-15: $AFF, $STE (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"4-7 12-15\"" ] && grep -q "outside the studio CPUs 0-3 8-11)" "$O/a7.txt"
pruef $? "A7 instance with no studio unit loaded (empty set) uses the production plan as the studio set: $AFF (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-1 8-9" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"4-7 12-15\"" ]; pruef $? "A7 instance with a smaller studio set (0-1 8-9) takes the last 4 free cores: $AFF (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-1 8-9" CYPHERDJ_KERN_KERNE=2 timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"6-7 14-15\"" ]; pruef $? "A7 instance, 2 cores: the last 2 free cores: $AFF (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-5 8-13" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"6-7 14-15\"" ] && grep -q "note: .*only 2 physical core" "$O/a7.txt"
pruef $? "A7 instance with only 2 free cores uses them and prints a note: $AFF (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-7 8-15" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"0-3 8-11\"" ] && grep -q "no core outside the studio CPUs" "$O/a7.txt"
pruef $? "A7 instance with no free core keeps the plain choice and prints a note: $AFF (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-3 8-11" CYPHERDJ_KERN_CPUS="2 3 4 5" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
[ "$R" = 2 ] && grep -q "overlaps the studio CPUs (2-3)" "$O/a7.txt" && grep -q "CYPHERDJ_KERN_CPUS_TEILEN=1" "$O/a7.txt" && ! grep -q Traceback "$O/a7.txt" && [ ! -e "$O/v/cypherdj-kern.service.d/betrieb.conf" ]
pruef $? "A7 negative control: explicit kern list overlapping the studio: return $R, nothing filled: $(head -1 "$O/a7.txt")"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-3 8-11" CYPHERDJ_KERN_CPUS="2 3 4 5" CYPHERDJ_KERN_CPUS_TEILEN=1 timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=2-5" ]; pruef $? "A7 overlap with CYPHERDJ_KERN_CPUS_TEILEN=1 is accepted: $AFF (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-3 8-11" CYPHERDJ_KERN_CPUS="4-5 12-13" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"4-5 12-13\"" ]; pruef $? "A7 explicit kern list outside the studio is accepted: $AFF (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-3;touch x" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
[ "$R" = 2 ] && grep -q "malformed" "$O/a7.txt"; pruef $? "A7 negative control malformed studio list: return $R"
# stems CPUs of an instance (plan 2026-12-06 follow-up): online minus the studio set minus its kern; empty -> the stems share the instance's own kern CPUs with a note (8abc93584)
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-1 8-9" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
AFF=$(affin); STE=$(stems)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"4-7 12-15\"" ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=2-3,10-11" ] && grep -q "stems CPUs 2-3,10-11$" "$O/a7.txt" && ! grep -q "for the stems" "$O/a7.txt"
pruef $? "A7 instance stems CPUs exclude the studio set (0-1 8-9): $AFF, $STE (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-3 8-11" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
STE=$(stems)
[ "$R" = 0 ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=4-7,12-15" ] && grep -q "note: test instance: no CPU outside the studio CPUs (0-3,8-11) and the kern CPUs is left for the stems, they share the kern CPUs 4-7,12-15 of this instance" "$O/a7.txt"
pruef $? "A7 instance with no CPU left for the stems shares its own kern CPUs and prints a note: $STE (return $R)"
inst_lauf env CYPHERDJ_STUDIO_CPUS="0-1 8-9" CYPHERDJ_STEMS_CPUS="0-1" timeout 3 "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
STE=$(stems)
[ "$R" = 0 ] && [ "$STE" = "Environment=CYPHERDJ_STEMS_CPUS=0-1" ]; pruef $? "A7 instance: an explicit CYPHERDJ_STEMS_CPUS still wins: $STE (return $R)"
# production mode ignores the studio set and the share flag (byte for byte as before)
kerne_lauf env CYPHERDJ_STUDIO_CPUS="4-7" CYPHERDJ_KERN_CPUS_TEILEN=1 timeout 3 "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
AFF=$(affin)
[ "$R" = 0 ] && [ "$AFF" = "CPUAffinity=\"0-3 8-11\"" ] && grep -q "^Cores: kern process 4 physical cores (CPUs 0-3 8-11), stems CPUs 4-7,12-15$" "$O/a7.txt"
pruef $? "A7 production mode is unchanged by the studio set: $AFF (return $R)"

# A8 --journal (lean operating journal): a test instance passes no --journal to the leitstand (mode voll), --journal voll|schlank is handed on, another
#    value and a missing value are return 2 naming the option, --help lists it. The production default (no --instanz passes schlank) is pinned in the
#    script text by djk/conductor/tests/journal_start.test.ts: a real production render is not run from here.
rm -rf "$O/v"; lauf "$O/a8.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
LS=$(grep '^ExecStart=/' "$O/v/cypherdj-leitstand.service.d/betrieb.conf" 2>/dev/null)
[ "$R" = 0 ] && [ -n "$LS" ] && [[ "$LS" != *"--journal"* ]]; pruef $? "A8 test instance without --journal: leitstand gets no --journal ($R): $LS"
for m in schlank voll; do
  rm -rf "$O/v"; lauf "$O/a8.txt" "$START/djk-start" "${VN[@]}" "$O/v" --journal "$m"; R=$?
  LS=$(grep '^ExecStart=/' "$O/v/cypherdj-leitstand.service.d/betrieb.conf" 2>/dev/null)
  [ "$R" = 0 ] && [[ "$LS" == *"--journal $m"* ]]; pruef $? "A8 --journal $m is handed to the leitstand ($R): $LS"
done
rm -rf "$O/v"; lauf "$O/a8.txt" "$START/djk-start" "${VN[@]}" "$O/v" --journal halb; R=$?
[ "$R" = 2 ] && grep -q -- "--journal" "$O/a8.txt" && grep -q "voll or schlank" "$O/a8.txt" && [ ! -e "$O/v/cypherdj-leitstand.service.d/betrieb.conf" ]
pruef $? "A8 --journal halb: return $R, message names the option and the values, nothing filled"
rm -rf "$O/v"; lauf "$O/a8.txt" "$START/djk-start" "${VN[@]}" "$O/v" --journal; R=$?
[ "$R" = 2 ] && grep -q -- "--journal" "$O/a8.txt"; pruef $? "A8 --journal without a value: return $R"
lauf "$O/a8.txt" "$START/djk-start" --help; R=$?
[ "$R" = 0 ] && grep -q -- "^  --journal " "$O/a8.txt"; pruef $? "A8 --help describes --journal: return $R"

# A9 --tempo (W28 S7): not given, the page server gets no --tempo; --tempo 132.5 is handed to it; a number outside 60 to 200 and text are return 2 naming the option
rm -rf "$O/v"; lauf "$O/a9.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
OF=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
[ "$R" = 0 ] && [ -n "$OF" ] && [[ "$OF" != *"--tempo"* ]]; pruef $? "A9 without --tempo: the page server gets none ($R): $OF"
rm -rf "$O/v"; lauf "$O/a9.txt" "$START/djk-start" "${VN[@]}" "$O/v" --tempo 132.5; R=$?
OF=$(grep '^ExecStart=' "$O/v/cypherdj-oberflaeche.service" 2>/dev/null)
[ "$R" = 0 ] && [[ "$OF" == *"--tempo 132.5"* ]]; pruef $? "A9 --tempo 132.5 is handed to the page server ($R): $OF"
for v in 59 201 schnell 1e2; do
  rm -rf "$O/v"; lauf "$O/a9.txt" "$START/djk-start" "${VN[@]}" "$O/v" --tempo "$v"; R=$?
  [ "$R" = 2 ] && grep -q -- "--tempo" "$O/a9.txt" && [ ! -e "$O/v/cypherdj-oberflaeche.service" ]; pruef $? "A9 --tempo $v: return $R, message names the option, nothing filled"
done
rm -rf "$O/v"; lauf "$O/a9.txt" "$START/djk-start" "${VN[@]}" "$O/v" --tempo; R=$?
[ "$R" = 2 ] && grep -q -- "--tempo" "$O/a9.txt"; pruef $? "A9 --tempo without a value: return $R"
lauf "$O/a9.txt" "$START/djk-start" --help; R=$?
[ "$R" = 0 ] && grep -q -- "^  --tempo " "$O/a9.txt"; pruef $? "A9 --help describes --tempo: return $R"

# A10 Link bridge (Link and clock task 4): the template mode renders cypherdj-link.service.d/betrieb.conf with the instance's ports (instance i: offset
#     9000, so kern 56100 and bridge 56175) and an --ausgang-us value (0 here, nothing is measured in this mode); both unit-name lists of djk-stop and the
#     list of still-loaded units name the bridge, and it is not in UNITS (a static check of the script text: this test loads no unit).
rm -rf "$O/v"; lauf "$O/a10.txt" "$START/djk-start" "${VN[@]}" "$O/v"; R=$?
LK=$(grep '^ExecStart=%h' "$O/v/cypherdj-link.service.d/betrieb.conf" 2>/dev/null)
[ "$R" = 0 ] && [[ "$LK" == *"cypherdj-link --kern-port 56100 --port 56175 --ausgang-us 0" ]]
pruef $? "A10 template mode renders the link drop-in with the instance ports ($R): $LK"
rm -rf "$O/v"; lauf "$O/a10.txt" "$START/djk-start" --vorlagen-nach "$O/v"; R=$?
LK=$(grep '^ExecStart=%h' "$O/v/cypherdj-link.service.d/betrieb.conf" 2>/dev/null)
[ "$R" = 0 ] && [[ "$LK" == *"cypherdj-link --kern-port 47100 --port 47175 --ausgang-us 0" ]]
pruef $? "A10 production template keeps the base ports ($R): $LK"
[ "$(grep -c '^for n in .* erzeuger-bk link oberflaeche ' "$START/djk-stop")" = 1 ] && [ "$(grep -c '^    for n in .* erzeuger-bk link oberflaeche ' "$START/djk-stop")" = 1 ]
pruef $? "A10 both unit-name lists of djk-stop name link before oberflaeche"
grep -q '"cypherdj-link\$SFX.service"' "$START/djk-stop"; pruef $? "A10 djk-stop checks the bridge in the still-loaded list"
! grep -E '^UNITS=.*(U_LINK|cypherdj-link)' "$START/djk-start" >/dev/null && ! grep -E '^ *UNITS\+=\(.*U_LINK' "$START/djk-start" >/dev/null
pruef $? "A10 the bridge is not in UNITS (it never aborts a start)"

echo "ERGEBNIS $OK OK, $FEHL FEHL"
[ "$FEHL" = 0 ]
