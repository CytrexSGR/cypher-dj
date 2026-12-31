#!/usr/bin/env bash
# Installs the Hermes profile "music" for this Cypher DJ checkout.
# It puts the profile files and the ten studio skills into one folder, hands that folder to
# `hermes profile install`, and writes the path of this checkout into the profile's .env.
#
#   hermes/install.sh            install as profile "music"
#   hermes/install.sh my-name    install under another profile name
#
# A second run is an update, and Hermes replaces every skill folder whole. What the agent wrote into its installed
# skills (an edited file, a new notes file) is therefore copied to skills-local-<date>/ next to the skills first, and the
# list is printed. The installer knows what it installed from skills/.djk-installed.json, a manifest of sha256 hashes
# that it writes after each install. Without that manifest every file that differs from the new version is copied.
#
# One file per skill is the agent's own: references/own-notes.md. An update keeps it where it is: if the installed one differs from
# the shipped template, it is held back before Hermes replaces the folders and put back afterwards, and it is never copied to
# skills-local-<date>/. Only an untouched template is replaced by the new template.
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
notizen="$bau.notizen"
trap 'rc=$?; rm -rf "$bau"; if [ "$rc" -ne 0 ] && [ -d "$notizen" ]; then echo "The install stopped: your own notes are kept in $notizen" >&2; fi' EXIT
cp -r "$hier/music/." "$bau/"
mkdir -p "$bau/skills"
for s in djk-live djk-jam djk-production track-analysis djk-craft djk-measure djk-set djk-release djk-stage session-to-track; do cp -r "$skills/$s" "$bau/skills/"; done

profil="${HERMES_HOME:-$HOME/.hermes}/profiles/$name"

# The helper (node, already required) works on the ten skill folders only: what Hermes replaces whole.
# `retten` copies local changes of the installed skills aside; `merken` writes the manifest of what was installed.
helfer='
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
const [modus, live, neu, ziel] = process.argv.slice(1);
const SKILLS = ["djk-live", "djk-jam", "djk-production", "track-analysis", "djk-craft", "djk-measure", "djk-set", "djk-release", "djk-stage", "session-to-track"];
const MANIFEST = ".djk-installed.json";
const NOTIZEN = "references/own-notes.md";
const notizDatei = (s) => s + "/" + NOTIZEN;
const hash = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const dateien = (wurzel) => {
  const aus = [];
  const geh = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) geh(p);
      else if (e.isFile()) aus.push(path.relative(wurzel, p).split(path.sep).join("/"));
    }
  };
  for (const s of SKILLS) if (fs.existsSync(path.join(wurzel, s))) geh(path.join(wurzel, s));
  return aus.sort();
};
if (modus === "merken") {
  const m = { format: 1, installiert: new Date().toISOString(), behalten: SKILLS.map(notizDatei), dateien: {} };
  for (const f of dateien(neu)) m.dateien[f] = hash(path.join(neu, f));
  fs.mkdirSync(live, { recursive: true });
  fs.writeFileSync(path.join(live, MANIFEST), JSON.stringify(m, null, 1) + "\n");
} else if (modus === "halten") {
  // live = installed skills, neu = the new skills, ziel = a folder to hold the notes in
  for (const s of SKILLS) {
    const f = notizDatei(s);
    const alt = path.join(live, f);
    if (!fs.existsSync(alt)) continue;
    // Untouched means: equal to what the manifest says was installed, or without a manifest equal to the new template.
    let bekannt = null;
    try { bekannt = JSON.parse(fs.readFileSync(path.join(live, MANIFEST), "utf8")).dateien; } catch {}
    const vorlage = path.join(neu, f);
    const unberuehrt = bekannt && f in bekannt ? bekannt[f] === hash(alt) : fs.existsSync(vorlage) && hash(vorlage) === hash(alt);
    if (unberuehrt) continue; // still the template: the new template replaces it
    fs.mkdirSync(path.dirname(path.join(ziel, f)), { recursive: true });
    fs.copyFileSync(alt, path.join(ziel, f));
  }
} else if (modus === "zurueck") {
  // live = installed skills (after the install), neu = the holding folder
  for (const s of SKILLS) {
    const f = notizDatei(s);
    const gehalten = path.join(neu, f);
    if (!fs.existsSync(gehalten)) continue;
    fs.mkdirSync(path.dirname(path.join(live, f)), { recursive: true });
    fs.copyFileSync(gehalten, path.join(live, f));
    console.log("Kept your own notes: skills/" + f);
  }
} else if (modus === "retten") {
  let bekannt = null;
  try { bekannt = JSON.parse(fs.readFileSync(path.join(live, MANIFEST), "utf8")).dateien; } catch {}
  const gerettet = [];
  for (const f of dateien(live)) {
    if (SKILLS.some((s) => f === notizDatei(s))) continue; // the agent'"'"'s own notes stay in place, see "halten"
    const jetzt = hash(path.join(live, f));
    const neuer = path.join(neu, f);
    if (fs.existsSync(neuer) && hash(neuer) === jetzt) continue;
    let grund;
    if (bekannt === null) grund = "differs from the new version, no manifest";
    else if (!(f in bekannt)) grund = "not installed by the installer";
    else if (bekannt[f] !== jetzt) grund = "changed since the install";
    else continue;
    let nach = path.join(ziel, f);
    for (let n = 2; fs.existsSync(nach); n++) nach = path.join(ziel, f) + "." + n;
    fs.mkdirSync(path.dirname(nach), { recursive: true });
    fs.copyFileSync(path.join(live, f), nach);
    gerettet.push("  skills/" + f + "  (" + grund + ")");
  }
  if (gerettet.length) {
    console.log("Kept " + gerettet.length + " local file(s) of the installed skills in " + ziel + ":");
    console.log(gerettet.join("\n"));
    console.log("The install replaces them with the shipped version. Copy back what you want to keep.");
  }
}
'
if [ -d "$profil/skills" ]; then
  node --input-type=module -e "$helfer" retten "$profil/skills" "$bau/skills" "$profil/skills-local-$(date +%F)"
  # The own-notes files are held back here and put back after the install: Hermes replaces the folders whole.
  node --input-type=module -e "$helfer" halten "$profil/skills" "$bau/skills" "$notizen"
fi
# A second run is an update: the config of an installed profile (your model, your settings) stays yours.
alt_config=""
if [ -f "$profil/distribution.yaml" ] && [ -f "$profil/config.yaml" ]; then
  alt_config="$bau.config"
  cp -p "$profil/config.yaml" "$alt_config"
fi

hermes profile install "$bau" --name "$name" --force -y
if [ -d "$notizen" ]; then
  node --input-type=module -e "$helfer" zurueck "$profil/skills" "$notizen"
  rm -rf "$notizen"
fi
node --input-type=module -e "$helfer" merken "$profil/skills" "$bau/skills"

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
# Hermes keeps the tool list of the studio in a file and shows it to the model without asking the studio again: after an update a new
# tool would stay unknown. The entry is taken out here, the next start of the profile reads the list anew.
node --input-type=module -e '
import fs from "node:fs";
const f = process.argv[1];
try {
  const all = JSON.parse(fs.readFileSync(f, "utf8"));
  if ("djk-hand" in all) { delete all["djk-hand"]; fs.writeFileSync(f, JSON.stringify(all)); }
} catch { /* no list yet, or one Hermes writes anew by itself */ }
' "$profil/cache/mcp_schema_cache.json"

echo
echo "Profile '$name' is installed and points at $wurzel."
[ -d "$wurzel/djk/hand/node_modules" ] || echo "Note: djk/hand has no node_modules yet. Run (cd $wurzel/djk/hand && npm ci) first, see INSTALL.md."
echo "Next: choose a model with   hermes -p $name setup"
echo "Then start the studio and   hermes -p $name chat"
echo "Does Hermes run as a service (hermes gateway)? Restart it once after an update: it holds the old tools in memory."
