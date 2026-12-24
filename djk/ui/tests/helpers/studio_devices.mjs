// The devices of a full studio as the setup dialog met them on 2026-12-23 (names as the dialog showed them): the S8 with ten capture channels, a webcam, a room
// microphone, a Bluetooth headset and fourteen MIDI destinations. A mock of the detection (pwdump.ts Erkennung), no real device.
const source = (knoten, beschreibung, ports) => ({ knoten, beschreibung, zustand: 'idle', kanaele: ports.length, usb: null,
  ports: ports.map((p) => `${beschreibung}:capture_${p}`), positions: ports });

export const S8_CARD = 'Traktor Kontrol S8 Mehrkanal';
export const S8_NODE = 'alsa_input.usb-Native_Instruments_Traktor_Kontrol_S8-00.multichannel-input';
export const MASTER_SINK = 'alsa_output.usb-Native_Instruments_Traktor_Kontrol_S8-00.analog-surround-40:playback_FL';

export const AUDIO = [
  source('alsa_input.usb-046d_Logitech_Webcam_C925e-00.analog-stereo', 'Logitech Webcam C925e Analoges Stereo', ['FL', 'FR']),
  source(S8_NODE, S8_CARD, Array.from({ length: 10 }, (_, i) => `AUX${i}`)),
  source('alsa_input.usb-Razer_Inc_Razer_Seiren_V3_Mini-00.mono-fallback', 'Razer Seiren V3 Mini Mono', ['MONO']),
  source('bluez_input.00:11:22:33:44:55', 'soundcore Space 2', ['MONO']),
];

const out = (name) => ({ port: `Midi-Bridge:${name} (playback)`, alias: name });
export const MIDI_OUT = [
  { port: 'bluez_midi.server:in', alias: '' },
  ...['Akai APC20: MIDI 1', 'Launchkey Mini MK4 25: DAW In', 'Launchkey Mini MK4 25: MIDI In', 'Launchpad Mini MK3: LPMiniMK3 DA', 'Launchpad Mini MK3: LPMiniMK3 MI',
    'LC3 1: DAW In', 'LC3 1: MIDI In', 'LC3 1: To DIN Out', 'LC3 1: To DIN Out 2', 'LPD8: MIDI 1', 'Maschine Controller MK2: MIDI 1', 'Midi Through: Port-0',
    'Traktor Kontrol S8: MIDI 1'].map(out),
];
export const STUDIO = { midi: [], midi_out: MIDI_OUT, audio: AUDIO };
