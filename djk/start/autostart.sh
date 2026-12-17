# autostart.sh: the autostart settings of djk-start (sourced, defines one function).
#   autostart_aufloesen   reads CYPHERDJ_AUTOSTART_STRUDEL, CYPHERDJ_AUTOSTART_BK_STROEME, CYPHERDJ_AUTOSTART_INSTRUMENTE,
#                         CYPHERDJ_AUTOSTART_ARR1, CYPHERDJ_AUTOSTART_ARR2 (names built as CYPHERDJ_AUTOSTART_$1 below; 1 = start, anything else = not) and
#   switches on STRUDEL, BK_STROEME, INSTR, ARR1, ARR2 of the caller. It only ever switches ON: a flag given on the command line wins over a 0.
# An entry that is not set (neither in the environment nor in the umgebung file) counts as 0, as before these settings existed, unless
# AUTOSTART_VORGABEN=1 (djk-start --autostart-vorgaben, which the cypher-dj wrapper passes): then it counts as its default 1, 1, 1, 0, 0.
# The instruments and the bk streams need the strudel block (they are the generators' targets): without it they are skipped, never an error.
_autostart_an() {  # $1 name, $2 default
  local var=CYPHERDJ_AUTOSTART_$1 v
  if [ -z "${!var+x}" ]; then
    [ "${AUTOSTART_VORGABEN:-0}" = 1 ] && v=$2 || v=0
  else
    v=${!var}
  fi
  [ "$v" = 1 ]
}
autostart_aufloesen() {
  _autostart_an STRUDEL 1 && STRUDEL=1
  _autostart_an BK_STROEME 1 && [ "$STRUDEL" = 1 ] && BK_STROEME=1
  _autostart_an INSTRUMENTE 1 && [ "$STRUDEL" = 1 ] && INSTR=1
  _autostart_an ARR1 0 && ARR1=1
  _autostart_an ARR2 0 && ARR2=1
  # --autostart-vorgaben with the instruments off by the settings: djk-start then ignores --melodie/--bass (the wrapper passes them blindly)
  AUTOSTART_INSTR_AUS=0; [ "${AUTOSTART_VORGABEN:-0}" = 1 ] && [ "$INSTR" != 1 ] && AUTOSTART_INSTR_AUS=1
  return 0
}
