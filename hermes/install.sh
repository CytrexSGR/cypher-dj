#!/usr/bin/env bash
# Installs the Hermes profile "music" for this Cypher DJ checkout.
# It puts the profile files and the six studio skills into one folder, hands that folder to
# `hermes profile install`, and writes the path of this checkout into the profile's .env.
#
#   hermes/install.sh            install as profile "music"
#   hermes/install.sh my-name    install under another profile name
set -euo pipefail

name="${1:-music}"
hier="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

command -v hermes >/dev/null || { echo "hermes not found: install Hermes Agent first" >&2; exit 1; }
command -v node >/dev/null || { echo "node not found: the studio's MCP server needs Node.js" >&2; exit 1; }

# The checkout root is the first folder above this script that holds the MCP server.
wurzel="$hier"
while [ "$wurzel" != "/" ] && [ ! -f "$wurzel/djk/hand/hand.ts" ]; do wurzel="$(dirname "$wurzel")"; done
[ -f "$wurzel/djk/hand/hand.ts" ] || { echo "djk/hand/hand.ts not found above $hier" >&2; exit 1; }

skills="$hier/../skills"
[ -d "$skills/djk-live" ] || { echo "skills folder not found next to $hier" >&2; exit 1; }

bau="$(mktemp -d)"
trap 'rm -rf "$bau"' EXIT
cp -r "$hier/music/." "$bau/"
mkdir -p "$bau/skills"
for s in djk-live djk-jam djk-production track-analysis djk-craft djk-measure; do cp -r "$skills/$s" "$bau/skills/"; done

profil="${HERMES_HOME:-$HOME/.hermes}/profiles/$name"
# A second run is an update: the config of an installed profile (your model, your settings) stays yours.
alt_config=""
if [ -f "$profil/distribution.yaml" ] && [ -f "$profil/config.yaml" ]; then
  alt_config="$bau.config"
  cp -p "$profil/config.yaml" "$alt_config"
fi

hermes profile install "$bau" --name "$name" --force -y

if [ -n "$alt_config" ]; then
  mv "$alt_config" "$profil/config.yaml"
  echo "Kept the existing config.yaml of '$name' (model and settings)."
fi
env_datei="$profil/.env"
# The .env may hold API keys: the new file is private before anything is written into it.
touch "$env_datei"
(umask 077; grep -v '^CYPHER_DJ_HOME=' "$env_datei" > "$env_datei.neu" || true)
echo "CYPHER_DJ_HOME=$wurzel" >> "$env_datei.neu"
chmod 600 "$env_datei.neu"
mv "$env_datei.neu" "$env_datei"

echo
echo "Profile '$name' is installed and points at $wurzel."
[ -d "$wurzel/djk/hand/node_modules" ] || echo "Note: djk/hand has no node_modules yet. Run (cd $wurzel/djk/hand && npm ci) first, see INSTALL.md."
echo "Next: choose a model with   hermes -p $name setup"
echo "Then start the studio and   hermes -p $name chat"
