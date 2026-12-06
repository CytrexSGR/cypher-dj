#!/usr/bin/env bash
# Studio S5: Surge XT 1.3.4 LV2 (nativ, aus proben/05) nach ~/.local/lib/cypherdj/lv2 (außerhalb des Repos, wie die Kits).
set -euo pipefail
Z="$HOME/.local/lib/cypherdj/lv2"
Q="$(cd "$(dirname "$0")/../../.." && pwd)/proben/05-plugins-instrumente/plug/Surge XT.lv2"
if [ ! -f "$Q/manifest.ttl" ]; then
  echo "install_surge.sh: no Surge XT bundle here ($Q)." >&2
  echo "This script only copies a bundle from a source checkout; the package does not ship one." >&2
  echo "Instead, put the Surge XT LV2 bundle (1.3.4 is the tested version) so that" >&2
  echo "  $Z/Surge XT.lv2/manifest.ttl" >&2
  echo "exists (see INSTALL.md, Instruments); the next 'cypher-dj start' picks it up." >&2
  exit 2
fi
mkdir -p "$Z"
rm -rf "$Z/Surge XT.lv2.neu"; cp -a "$Q" "$Z/Surge XT.lv2.neu"
rm -rf "$Z/Surge XT.lv2"; mv "$Z/Surge XT.lv2.neu" "$Z/Surge XT.lv2"
echo "Surge XT LV2 nach $Z/Surge XT.lv2 ($(du -sh "$Z/Surge XT.lv2" | cut -f1))"
