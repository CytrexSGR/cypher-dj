#!/usr/bin/env bash
# fremd_pruefen.sh <PIONEER-folder>
# Runs both foreign readers (rekordcrate and the Kaitai parser, see tests/fremd.mjs) over rekordbox/export.pdb, rekordbox/exportExt.pdb and every
# USBANLZ/**/ANLZ0000.* file of a stick folder. Exit 0 only if every file parses with both readers.
# Exit 1: a file did not parse; 2: usage error; 3: a reader is not installed (CYPHERDJ_REKORDCRATE, CYPHERDJ_KAITAI), nothing was checked.
# Test tool: runs on the runner image and on a machine that has both readers; it reads the folder and writes nothing there.
set -u
HIER=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
KAITAI_LESEN="$HIER/../tests/fremd/kaitai_read.py"
[ "$#" -eq 1 ] && [ -d "$1" ] || { echo "usage: fremd_pruefen.sh <PIONEER-folder>" >&2; exit 2; }
ORDNER=${1%/}
RC=${CYPHERDJ_REKORDCRATE:-}
KA=${CYPHERDJ_KAITAI:-}
[ -n "$RC" ] && [ -x "$RC" ] || { echo "fremd_pruefen: rekordcrate is not installed (CYPHERDJ_REKORDCRATE)" >&2; exit 3; }
[ -n "$KA" ] && [ -f "$KA/rekordbox_pdb.py" ] && [ -f "$KA/rekordbox_anlz.py" ] \
  || { echo "fremd_pruefen: the Kaitai parsers are not installed (CYPHERDJ_KAITAI)" >&2; exit 3; }

FEHLER=$(mktemp)
trap 'rm -f "$FEHLER"' EXIT
geprueft=0
schlecht=0
pruefe() { # art file
  local art=$1 datei=$2 sub=dump-pdb rel=${2#"$ORDNER"/}
  [ "$art" = anlz ] && sub=dump-anlz
  geprueft=$((geprueft + 1))
  if ! "$RC" "$sub" --format json "$datei" >/dev/null 2>"$FEHLER"; then
    echo "FAIL rekordcrate $rel: $(head -n 1 "$FEHLER")"; schlecht=$((schlecht + 1))
  fi
  if ! python3 -I "$KAITAI_LESEN" "$art" "$datei" >/dev/null 2>"$FEHLER"; then
    echo "FAIL kaitai $rel: $(head -n 1 "$FEHLER")"; schlecht=$((schlecht + 1))
  fi
}

for pdb in "$ORDNER/rekordbox/export.pdb" "$ORDNER/rekordbox/exportExt.pdb"; do
  if [ -f "$pdb" ]; then pruefe pdb "$pdb"; else echo "FAIL missing ${pdb#"$ORDNER"/}"; schlecht=$((schlecht + 1)); fi
done
while IFS= read -r -d '' anlz; do pruefe anlz "$anlz"; done < <(find "$ORDNER/USBANLZ" -type f -name 'ANLZ0000.*' -print0 2>/dev/null | sort -z)

echo "fremd_pruefen: $geprueft files, $schlecht failures"
[ "$schlecht" -eq 0 ]
