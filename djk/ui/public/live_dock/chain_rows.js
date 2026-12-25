// Ready effect rows: whole chains for one named moment each, loaded in one step (POST /graph/chain {channel, row}; chain_rows.ts on the server).
// Data only, read by the page (the effect picker), the page server and the agent's tool `graph`. `slots` are the slots 1.. of the strip in playing
// order; a slot not named is emptied. Every knob of every device stands here by its name, in its own unit (Hz, dB, seconds, 0..1 for percent),
// by the name of the option (selectors) or true/false (switches). `hands` are the two controls that are played: [slot, knob, what it does].
// `bpm` is the tempo the row was made and measured at. New row: add it here, then run tests/chain_rows.test.mjs.

const slot = (graph, knobs, mix = 1) => ({ graph, mix, knobs });

const press = (o) => ({ Press: 0.4, Mix: 1, 'Low cut': 160, Bite: 2, Tone: 11000, Pump: 0, 'Pump rate': '1/4', Room: 0, Character: 'Tape', Drive: 12, Width: 0.5, Output: 0, ...o });
const eq = (o) => ({ 'Low cut': 20, 'Low freq': 60, 'Low width': 1.4142, 'Low gain': 0, 'Mid freq': 700, 'Mid width': 1.4142, 'Mid gain': 0, 'High freq': 5000,
  'High width': 1.4142, 'High gain': 0, 'Multi freq': 1000, 'Multi width': 1.4142, 'Multi gain': 0, 'High cut': 20000, 'EQ in': true, ...o });
const dirt = (o) => ({ Mix: 0.6, Drive: 0.35, Sustain: 0, Sag: 0, 'Octave down': 0, 'Octave up': 0, Grit: 0, Gate: false, 'Gate attack': 'Fast',
  Threshold: -50, Bass: 0, Mids: 0, 'Mids freq': 800, Treble: 0, In: 0, Out: 0, ...o });
const drive = (o) => ({ Curve: 'Tape', Drive: 8, Character: 0.2, Tone: 14000, Output: 1, Mix: 1, 'Crush rate': 48000, Input: 0, Bands: 'Full',
  'Low/Mid': 200, 'Mid/High': 2500, 'Low drive': 0, 'High drive': 0, ...o });
const tape = (o) => ({ Time: 0.75, Feedback: 0.5, Send: 0.5, Heads: '1', Tone: 2800, Spring: 0.1, Mix: 0.33, Drive: 5, Wow: 0.2, 'Low cut': 250, ...o });
const shift = (o) => ({ Time: '3/16', Feedback: 0.4, Shift: 0, Mix: 0.2, Ring: 0, 'Ring freq': 300, 'Low cut': 250, 'High cut': 5000, Drive: 4, Duck: 0.3, Split: 0, ...o });
const hall = (o) => ({ Mix: 0.2, Predelay: 30, Decay: 2, Position: 0.5, Diffusion: 0.6, 'Low Frequency': 250, 'Low Gain': -6, 'High Frequency': 4000,
  'High Gain': -4, Input: 0, Output: 0, Kill: false, ...o });
const flanger = (o) => ({ Depth: 0.5, Manual: 0.4, Rate: 0.2, Sync: false, Division: '2 bars', Feedback: 0.4, 'Feedback Inv': false, Threshold: -18,
  Release: 300, Bounce: 0, 'Low Cut': 200, Input: 0, Output: 0, Mode: 'Shallow', Retrig: false, Envelope: false, Oscillator: true, ...o });
const mangler = (o) => ({ Action: 'THRU', Size: '1/16', Pitch: 0, Decay: 0, Chance: 1, Filter: 0.5, Mix: 1, Pattern: 'OFF', 'Speed Up': 0, Lane: '1 bar',
  'Hold Half': false, 'Hold Repeat': false, 'Hold Reverse': false, 'Hold Stop': false, 'Hold Start': false, 'Hold Gate': false,
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`Step ${i + 1}`, 0])), ...o });
const build = (o) => ({ Fire: false, Bars: '8', Filter: 0.7, Riser: 0.35, Roll: '1/16', Space: 0.3, Gap: '1/4', Mix: 1, Curve: 0.5, Tone: 0, ...o });

export const CHAIN_ROWS = [
  { id: 'schranz-press', title: 'Schranz press', for: 'kick', bpm: 150, moment: 'the kick has to hit harder for the next 32 bars',
    hands: [[1, 'Press', 'more weight and grit'], [1, 'Drive', 'push the fold harder']],
    slots: [slot('fx-press', press({ Press: 0.45, 'Low cut': 150, Bite: 3, Tone: 9000, Character: 'Fold', Drive: 14, Width: 0, Output: -3 })),
      slot('fx-eq-para', eq({ 'Low cut': 28, 'Low gain': 1.5, 'Mid freq': 350, 'Mid gain': -3, 'High freq': 4000, 'High gain': 1.5 }))] },
  { id: 'rumble-cellar', title: 'Rumble cellar', for: 'kick', bpm: 140, moment: 'the kick needs a floor under it',
    hands: [[1, 'Rumble', 'how much floor, up to two thirds'], [1, 'Tail', 'tight to long, useful from 0.3 to 0.8 s']],
    slots: [slot('fx-rumble', { Rumble: 0.45, Tone: 110, Rhythm: '3 x 16th', Tail: 0.6, Room: 0.6, Dirt: 8, Duck: 0.9, 'Duck time': 200, Focus: 180, 'Low cut': 35, Dry: 0.9 }),
      slot('fx-roehre', { Drive: 4, Bias: -1.5 })] },
  { id: 'hypnotic-drift', title: 'Hypnotic drift', for: 'percussion', bpm: 135, moment: 'eight minutes of one loop, it has to move by itself',
    hands: [[1, 'Feedback', 'from a gentle swirl to a hollow tube'], [2, 'Mix', 'the echoes step forward and back']],
    slots: [slot('fx-phaser-klassik', { Depth: 0.5, Source: 'Oscillator', Manual: 0.5, Rate: 0.1, Sync: '4 bars', Retrig: false, Threshold: -18, Release: 300,
      Feedback: 0.35, Age: 0.2, Mode: 'Shallow', Input: 0, Output: -2.7 }),
      slot('fx-shift-echo', shift({ Feedback: 0.45, Shift: 0.02, Mix: 0.2 }))] },
  { id: 'warehouse-wall', title: 'Warehouse wall', for: 'percussion', bpm: 140, moment: 'the percussion moves into a big concrete room',
    hands: [[2, 'Mix', 'walk into the room and out again'], [2, 'Decay', 'the size of the wall behind it']],
    slots: [slot('fx-roehre', { Drive: 6, Bias: -1.5 }),
      slot('fx-hall-stereoraum', hall({ Mix: 0.22, Decay: 2.2, Position: 0.6, Diffusion: 0.7, 'Low Gain': -8, Output: 2.7 }))] },
  { id: 'bass-lid', title: 'Bass lid', for: 'bass', bpm: 140, moment: 'the bass waits under a lid until the drop',
    hands: [[2, 'Cutoff', 'open the lid into the drop'], [1, 'Drive', 'dirt on top']],
    slots: [slot('fx-zerrstufe', dirt({ Mix: 0.35, Drive: 0.35, Out: -2.5 })), slot('fx-filter-regler', { Cutoff: 300, Resonance: 0.3 })] },
  { id: 'techstep-grind', title: 'Techstep grind', for: 'bass', bpm: 170, moment: 'drum and bass: the reese has to chew',
    hands: [[1, 'Manual', 'move the comb through the reese'], [2, 'Drive', 'how hard it bites, 5 dB louder at two thirds']],
    slots: [slot('fx-flanger-klassik', flanger({ Depth: 0.2, Sync: true, Feedback: 0.55, 'Feedback Inv': true, 'Low Cut': 180, Mode: 'Deep' })),
      slot('fx-drive', drive({ Curve: 'Tube', Drive: 14, Character: 0.25, Tone: 9000, Output: 0.65, Bands: 'Three bands', 'Low/Mid': 140, 'Low drive': -10, 'High drive': -3 }))] },
  { id: 'acid-story', title: 'Acid story', for: 'acid', bpm: 135, moment: 'one figure, the filter tells the story',
    hands: [[1, 'Cutoff', 'the story: closed, opening, closed'], [1, 'Resonance', 'from hum to whistle']],
    slots: [slot('fx-diode-acid', { Cutoff: 900, Resonance: 0.65, Drive: 8 }), slot('fx-tape-dub', tape({ Feedback: 0.4, Send: 0.25, Mix: 0.3, Tone: 3000, Wow: 0.15 }))] },
  { id: 'acid-peak', title: 'Acid peak', for: 'acid', bpm: 140, moment: 'the last 32 bars before the break, the line starts to scream',
    hands: [[1, 'Drive', 'towards the scream'], [2, 'Feedback', 'the line starts to stack']],
    slots: [slot('fx-zerrstufe', dirt({ Mix: 0.7, Drive: 0.55, Sustain: 0.2, Mids: 4, 'Mids freq': 1200, Out: -4 })),
      slot('fx-shift-echo', shift({ Feedback: 0.35, Mix: 0.15, 'Low cut': 400 }))] },
  { id: 'dub-desk', title: 'Dub desk', for: 'chord', bpm: 130, moment: 'a chord stab thrown into the distance',
    hands: [[2, 'Send', 'open to the middle on the hit you want thrown, then close'], [1, 'Cutoff', 'near and far']],
    slots: [slot('fx-filter-regler', { Cutoff: 2500, Resonance: 0.25 }),
      slot('fx-tape-dub', tape({ Feedback: 0.7, Send: 0, Heads: '1+3', Tone: 2200, Spring: 0.15, Wow: 0.25 })),
      slot('fx-federtank', { Mix: 0.15, Decay: 2.2, Tension: 0.5, Springs: 2, Damp: 4000 })] },
  { id: 'deep-pulse', title: 'Deep pulse', for: 'chord', bpm: 132, moment: 'a held chord that has to breathe with the kick',
    hands: [[1, 'Cutoff', 'the chord comes forward'], [3, 'Depth', 'how deep it ducks']],
    slots: [slot('fx-filter-regler', { Cutoff: 1800, Resonance: 0.4 }),
      slot('fx-hall-stereoraum', hall({ Mix: 0.18, Decay: 3, Predelay: 40 })),
      slot('fx-pump', { Depth: 0.6, Rate: '1/4', Curve: 0.5, Hold: 0.05, Offset: 0, Band: 'All', Crossover: 200, Mix: 1, Output: 3.5 })] },
  { id: 'frozen-last-word', title: 'Frozen last word', for: 'voice', bpm: 135, moment: 'everything stops and the last word stays',
    hands: [[1, 'Freeze', 'on right after the word, off to let go'], [1, 'Mix', 'up with the freeze, down on the drop']],
    slots: [slot('fx-grain-cloud', { Freeze: false, Mix: 0, 'Grain size': 250, Position: 0.2, Spray: 0.02, Pitch: 'Unison', Space: 0.35, Density: 14, Reverse: 0,
      Stereo: 0.6, Feedback: 0, Smear: 0.2, Tone: 5000, Fade: 0.6 }),
      slot('fx-eq-para', eq({ 'Low cut': 120, 'High freq': 4000, 'High gain': 1 }))] },
  { id: 'megaphone-throw', title: 'Megaphone throw', for: 'voice', bpm: 140, moment: 'a shout through a megaphone, the last word goes into the echo',
    hands: [[3, 'Send', 'open on the word you want to repeat'], [3, 'Feedback', 'how long it keeps shouting']],
    slots: [slot('fx-eq-para', eq({ 'Low cut': 300, 'Mid freq': 1600, 'Mid gain': 0, 'High cut': 5500 })),
      slot('fx-roehre', { Drive: 8, Bias: -1.2 }),
      slot('fx-tape-dub', tape({ Time: 1, Send: 0, Mix: 0.35, 'Low cut': 350 }))] },
  { id: 'half-time-drop', title: 'Half-time drop', for: 'loop player', bpm: 170, moment: 'the loop falls to half speed for eight bars',
    hands: [[1, 'Hold Half', 'on for the fall, off to snap back'], [2, 'High cut', 'take the top off while it is slow']],
    slots: [slot('fx-mangler', mangler({ Size: '1/8' })), slot('fx-eq-para', eq({}))] },
  { id: 'eight-bar-lift', title: 'Eight bar lift', for: 'loop player', bpm: 140, moment: 'build the loop up for eight bars and let it fall',
    hands: [[1, 'Fire', 'hold from the bar line, the drop comes by itself'], [1, 'Riser', 'how loud the rise is']],
    slots: [slot('fx-build-up', build({})), slot('fx-press', press({ Press: 0.2, Mix: 0.5 }))] },
  { id: 'radio-break', title: 'Radio break', for: 'track', bpm: 135, moment: 'the track shrinks into a small radio, both chips off on the drop',
    hands: [[1, 'Low cut', 'thinner, then let the bass back'], [1, 'High cut', 'duller and further away']],
    slots: [slot('fx-eq-para', eq({ 'Low cut': 300, 'Mid freq': 1200, 'Mid gain': 8, 'Multi freq': 1200, 'Multi width': 0.67, 'Multi gain': 8, 'High cut': 4000 })),
      slot('fx-roehre', { Drive: 20, Bias: -1.5 })] },
  { id: 'echo-out', title: 'Echo out', for: 'track', bpm: 135, moment: 'leave a track: lows out, the last bar hangs in the echo',
    hands: [[1, 'Low cut', 'take the lows out for the mix'], [2, 'Send', 'open on the last bar, then stop the deck']],
    slots: [slot('fx-eq-para', eq({})), slot('fx-tape-dub', tape({ Time: 1, Feedback: 0.82, Send: 0, Mix: 0.4, 'Low cut': 300 }))] },
  { id: 'break-wash', title: 'Break wash', for: 'master break', bpm: 135, moment: 'a 32 bar break: into a wide room, build, gap, drop',
    hands: [[2, 'Fire', 'hold from the first bar of the break, the drop comes by itself'], [1, 'Mix', 'up through the break, back down on the drop']],
    slots: [slot('fx-fdn', { Mix: 0.06, Decay: 5, Size: 1.5, Damp: 6000, Mod: 0.3, Predelay: 40 }),
      slot('fx-build-up', build({ Bars: '32', Filter: 0.6, Riser: 0.3, Roll: 'Off', Space: 0.2, Gap: '1/2' }))] },
  { id: 'tunnel-break', title: 'Tunnel break', for: 'master break', bpm: 140, moment: 'a break as a tunnel, one sweep by hand',
    hands: [[1, 'Manual', 'one slow sweep over the whole break'], [1, 'Feedback', 'narrower tunnel towards the drop']],
    slots: [slot('fx-flanger-klassik', flanger({ Manual: 0.2, Feedback: 0.45, Oscillator: false, Output: 1.5 })),
      slot('fx-shift-echo', shift({ Time: '3/8', Feedback: 0.3, Mix: 0.1, 'Low cut': 500 }))] },
];

export const chainRowById = (id) => CHAIN_ROWS.find((r) => r.id === id) ?? null;

const SHORT = { 'fx-press': 'press', 'fx-eq-para': 'EQ', 'fx-rumble': 'rumble', 'fx-roehre': 'tube', 'fx-phaser-klassik': 'phaser', 'fx-shift-echo': 'shift echo',
  'fx-drive': 'drive', 'fx-hall-stereoraum': 'room', 'fx-zerrstufe': 'fuzz', 'fx-filter-regler': 'filter', 'fx-flanger-klassik': 'flanger',
  'fx-diode-acid': 'acid filter', 'fx-tape-dub': 'tape echo', 'fx-federtank': 'spring', 'fx-pump': 'pump', 'fx-grain-cloud': 'grain freeze',
  'fx-mangler': 'mangler', 'fx-build-up': 'build up', 'fx-fdn': 'hall' };
/** The one line of a row in the picker: title, what it is for, the devices in playing order and the two played knobs. */
export const chainRowLine = (row) => `${row.title} · ${row.for} · ${row.slots.map((s) => SHORT[s.graph] ?? s.graph.replace(/^fx-/, '')).join(', ')}`
  + ` · hands: ${row.hands.map((h) => h[1]).join(', ')}`;
/** What the two hands of a loaded row do, with the slot of each knob. */
export const chainRowHands = (row) => `${row.title}: ${row.hands.map(([s, knob, does]) => `${knob} (${s}) ${does}`).join(' · ')}`;
