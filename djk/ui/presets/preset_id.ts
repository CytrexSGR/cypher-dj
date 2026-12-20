// Register id of a preset, "<herkunft>:<geraet>/<slug>" (presets/DECISIONS.md P-R2), e.g. werk:komp/drum-bus.
// Its own file with no imports (package 1.16 rest, T1.0): project/model.ts must stay free of file access and imports only this
// regex; presets/model.ts imports vocabulary.ts, which imports node:fs. Re-exported from presets/model.ts and presets/register.ts.
export const PRESET_ID = /^(werk|nutzer):[a-z0-9-]+\/[a-z0-9][a-z0-9-]{0,47}$/;
// A place in the listening bench: a register id, or a draft the bench holds before it is kept ("entwurf:baukasten/<slug>", presets/hoerbank_entwuerfe.ts).
// A draft is no register entry: it lives in a hidden folder next to the user presets and is not listed, searched or applied until a "behalten" promotes it.
export const BANK_ID = /^(werk|nutzer|entwurf):[a-z0-9-]+\/[a-z0-9][a-z0-9-]{0,47}$/;
