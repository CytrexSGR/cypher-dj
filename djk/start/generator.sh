# generator.sh: the Strudel generator start of djk-start and djk-baustein (sourced, defines one function).
#   erzeuger_starten <s>   starts generator stream s (1 drums, 2 bass, 3 melody) as a transient unit and waits until it listens.
# The caller holds the context in variables and helper functions (djk-start owns them; djk-baustein builds the same ones):
#   DJK NODE STRUDEL_ORDNER PAKETE_ENV KITS KIT KIT2 KIT3 KIT_ORDNER INSTR I SFX SLICE P_KERN P_ERZ UNITS
#   abbruch <text> <unit>, warte <seconds> <unit> <condition...>, w <text>
# One body for both callers: the unit names, ports, folders and arguments of a generator are the same whoever starts it.
erzeuger_starten() {
  local s=$1 ZIEL K N ZUSATZ ORD U P KR KITS_ECHT CODE_ECHT
    CODE_ECHT=$(readlink -f -- "$DJK")   # a studio folder behind a symbolic link: node --permission will not walk a link outside its grant
    ZIEL=""
    case $s in 1) K=$KIT; N=""; ZUSATZ="--kit-zusatz rec$SFX";; 2) K=$KIT2; N=2; ZUSATZ=""; [ "$INSTR" = 1 ] && ZIEL="--ziel midi:1:1";; 3) K=$KIT3; N=3; ZUSATZ=""; [ "$INSTR" = 1 ] && ZIEL="--ziel midi:2:1";; esac
    [ -f "$KITS/$K/kit.json" ] || abbruch "kit $K missing (djk/generator/kit_build.py)" ""
    ORD="/dev/shm/cypherdj$SFX/erzeuger$N"; U="cypherdj-erzeuger$N$SFX"; P=$(( P_ERZ + s - 1 ))
    mkdir -p "$ORD"
    KR=(); KITS_ECHT=$(readlink -f -- "$KITS") && [ "$KITS_ECHT" != "$KITS" ] && KR=(--allow-fs-read="$KITS_ECHT")   # a linked kit folder: node 22.23 follows the link, a later node may not
    systemd-run --user --quiet --collect "${SLICE[@]}" --unit="$U" ${I:+--setenv=CYPHERDJ_INSTANZ=$I} \
      -p Restart=always -p RestartSec=1 -p RestartPreventExitStatus=2 -p PartOf=cypherdj.target \
      "${PAKETE_ENV[@]}" \
      "$NODE" --permission --allow-fs-read="$CODE_ECHT" --allow-fs-read="$STRUDEL_ORDNER" \
      --allow-fs-read="$KITS" "${KR[@]}" --allow-fs-read="$ORD" --allow-fs-write="$ORD" \
      "$CODE_ECHT/generator/generator.mjs" --kern-port "$P_KERN" --abo-port "$P" ${KIT_ORDNER:+--kit-ordner "$KIT_ORDNER"} --kit "$K" $ZUSATZ $ZIEL \
      --name "erzeuger$N" --strom "$s" --muster "$ORD/strom1.js" 2>&1 | sed 's/^/    /' >&2
    UNITS+=("$U")
    warte 30 "$U" lauscht u "$P" || abbruch "$(w "erzeuger $s does not listen on udp $P")" "$U"
}
