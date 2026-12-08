// Regler überall, strand F: the Surge CC rows as the project model knows them: [row, CC number, Surge parameter name].
// The one copy for the model, the playback and the mirror; hosts/carla/surge_cc.json (the table the host maps and the field table reads)
// and core/include/cypherdj/surge_cc.h say the same, tests/surge_cc_tabelle.test.mjs compares them.
// An envelope target `geraet.cc<c>` of a MIDI clip on a Surge track is the absolute value 0..1 of CC c, sent as a 7-bit controller on channel
// 1 (sticky, last writer wins).
export const SURGE_CC_TABELLE: readonly (readonly [number, number, string])[] = [
  [0, 74, 'a_filter1_cutoff'],
  [1, 71, 'a_filter1_resonance'],
  [2, 102, 'a_filter1_envmod'],
  [3, 103, 'a_ws_drive'],
  [4, 104, 'a_osc1_param0'],
  [5, 105, 'a_osc1_param1'],
  [6, 106, 'a_osc2_param0'],
  [7, 107, 'a_fm_depth'],
  [8, 108, 'a_osc1_param5'],
  [9, 109, 'a_lfo0_rate'],
  [10, 110, 'a_lfo0_magnitude'],
  [11, 111, 'a_env2_decay'],
  [12, 112, 'a_env1_decay'],
  [13, 113, 'a_env1_release'],
  [14, 114, 'a_send_fx_1'],
  [15, 115, 'a_send_fx_2'],
  [16, 116, 'a_send_fx_3'],
  [17, 117, 'a_send_fx_4'],
  [18, 118, 'a_lowcut'],
  [19, 119, 'a_f_balance'],
  [20, 20, 'a_filter2_cutoff'],
  [21, 21, 'a_filter1_keytrack'],
  [22, 22, 'a_level_o2'],
  [23, 23, 'a_pan'],
];
export const SURGE_CC_ZIELE: readonly string[] = SURGE_CC_TABELLE.map(([, cc]) => `geraet.cc${cc}`);
const SURGE_CC = /^geraet\.cc(0|[1-9][0-9]{0,2})$/;
/** the CC number of a `geraet.cc<c>` target of the table, or null */
export const surgeCcVon = (ziel: string): number | null => {
  const m = SURGE_CC.exec(ziel);
  return m && SURGE_CC_ZIELE.includes(ziel) ? Number(m[1]) : null;
};
export const istSurgeCcZiel = (ziel: string): boolean => surgeCcVon(ziel) !== null;
/** the row of the table a CC number belongs to, or null */
export const surgeZeileVonCc = (cc: number): number | null => SURGE_CC_TABELLE.find(([, c]) => c === cc)?.[0] ?? null;
export const istSurgeGeraet = (g: unknown): boolean => {
  const d = g as { art?: unknown; name?: unknown } | null | undefined;
  return typeof d === 'object' && d !== null && d.art === 'wirt' && d.name === 'surge';
};
