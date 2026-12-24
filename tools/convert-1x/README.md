# Convert data of cypher-dj 1.x

cypher-dj 2.0 reads project format `cypherdj-projekt/4` only, so projects, saved versions, the live set and loop sets of
1.x have to be converted once.

1. Stop the studio (`cypher-dj stop`).
2. Run `/opt/cypher-dj/tools/convert-1x/convert --dry-run` to see what would change, then run it again without
   `--dry-run`; from a source checkout the command is `tools/convert-1x/convert`.
3. Start the studio again; every file that was changed is kept as it was in `~/cypherdj-1x-backup`, which is the way back.

A project zip made with 1.x is converted the same way: unpack it into an empty folder, run
`convert --data <that folder>`, and zip the content of the folder again.

The tool does not touch controller assignments or anything outside the data folders.
