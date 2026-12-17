#!/usr/bin/env python3
"""Write patches/klang-patches.json: the factory presets that fill the genre x role matrix of the starter set
(five genre families x drum kit, bass, lead, chord and stab, pad, fx, percussion) and the presets of the acoustic key
graphs (demos/vcsl-*.json, CC0 samples). build_factory_presets.py turns the entries into factory presets.

Every entry sits on an existing graph (demos, recipes, drum machines); the table says the knob positions in physical units,
this script converts them to knob travel with the graph's own ranges. Where a preset follows a recipe card, `quelle` names it.
Usage: build_sound_presets.py [output file]"""
import json
import math
import os
import sys

HIER = os.path.dirname(os.path.abspath(__file__))
VOKABULAR = json.load(open(os.path.join(HIER, '..', '..', 'ui', 'presets', 'vokabular.json')))['inhalt']
GEGENSAETZE = VOKABULAR['gegensaetze']
DATUM = '2026-11-30'
BEURTEILT = '2026-12-16'
MESSUNG = f'measured by render ({DATUM}); auditioned and kept by the owner {BEURTEILT} (Hoerbank)'
# presets the owner marked for rework in the Hoerbank
UEBERARBEITEN = {('percussion-tom', 'Tom Soft Low')}
MESSUNG_UEBERARBEITEN = f'measured by render ({DATUM}); auditioned by the owner {BEURTEILT} (Hoerbank: marked for rework)'


def lade_graph(name):
    for ordner in ('demos', os.path.join('demos', 'recipes')):
        p = os.path.join(HIER, ordner, name + '.json')
        if os.path.exists(p):
            return json.load(open(p))
    raise SystemExit(f'graph {name} not found')


def knopf(g, nr):
    for k in g['knoten']:
        if k['art'] == 'regler' and int(k['nr']) == nr:
            return k
    raise SystemExit(f'{g["name"]}: no knob {nr}')


def travel(r, wert):
    """Inverse of the knob curve: the travel 0..1 that gives `wert` (centre value `mitte` at 0.5, linear or log halves)."""
    lo, hi, log = float(r['min']), float(r['max']), bool(r.get('log'))
    if not lo <= wert <= hi:
        raise SystemExit(f'{wert} outside {lo}..{hi}')

    def teil(von, bis, v):
        return math.log(v / von) / math.log(bis / von) if log else (v - von) / (bis - von)

    if r.get('mitte') is None:
        return teil(lo, hi, wert)
    m = float(r['mitte'])
    return 0.5 * teil(lo, m, wert) if wert <= m else 0.5 + 0.5 * teil(m, hi, wert)


def knobs_von(g, werte):
    """`werte`: {knob number: physical value}, or {knob number: ('t', travel)}; knobs not named stay at their start value."""
    aus = {}
    for nr in sorted(map(int, g['regler_namen'])):
        r = knopf(g, nr)
        w = werte.get(nr)
        if w is None:
            aus[str(nr)] = float(r.get('vorgabe', 0.5))
        elif isinstance(w, tuple):
            aus[str(nr)] = round(float(w[1]), 4)
        else:
            aus[str(nr)] = round(travel(r, float(w)), 4)
    return aus


EINTRAEGE = []


def preset(graph, name, werte, art, unter, charakter, genre, einsatz, energie, text, notiz, stifte=None):
    g = lade_graph(graph)
    assert len(text) <= 160, (name, len(text))
    assert 1 <= len(genre) <= 3 and set(genre) <= set(VOKABULAR['genre']), (name, genre)
    assert set(charakter) <= set(VOKABULAR['charakter']), (name, charakter)
    assert all(not ({a, b} <= set(charakter)) for a, b in GEGENSAETZE), (name, charakter)
    assert set(einsatz) <= set(VOKABULAR['einsatz']) and 1 <= energie <= 5, name
    e = {'graph': graph, 'name': name, 'knobs': knobs_von(g, werte),
         'beschreibung': {'art': art, 'unterart': unter, 'charakter': charakter, 'genre': genre, 'einsatz': einsatz,
                          'energie': energie, 'text': text},
         'notiz': f'{notiz}; {MESSUNG_UEBERARBEITEN if (graph, name) in UEBERARBEITEN else MESSUNG}.',
         'datum': DATUM}
    if stifte:
        e['stifte'] = stifte
    EINTRAEGE.append(e)


VCSL_ZEILE = {
    'vcsl-grand-piano': 'VCSL (CC0) Steinway B sustains, close microphone, velocity layers 2 and 4 (split at 64): JHPiano_Sus_Close_<note>_<vl2|vl4>_rr1.wav for C2 E2 G#2 C3 E3 G#3 C4 E4 G#4 C5 E5 G#5 C6',
    'vcsl-upright-piano': 'VCSL (CC0) Knight upright sustains, velocity layer 1: Player_vl1_rr1_<note>.wav for A1 C#2 F2 A2 C#3 F3 A3 C#4 F4 A4 C#5 F5 A5',
    'vcsl-harpsichord': 'VCSL (CC0) English harpsichord, normal sustains: ZuckermannKitHarpsi_Normal_Sus_<note>_rr1.wav for C2 E2 G#2 C3 E3 G#3 C4 E4 G#4 C5',
    'vcsl-pipe-organ': "VCSL (CC0) Renaissance organ 8': RenOrgan_8foot_Room_<note>_rr1.wav for C1 E1 G#1 C2 E2 G#2 C3 E3 G#3 C4 E4 G#4 C5 E5",
    'vcsl-vibraphone': 'VCSL (CC0) vibraphone, soft mallets, velocity layers 1 and 2 (split at 64): Vibes_soft_<note>_<v1|v2>_rr1_Main.wav for F2 A2 C3 E3 G3 B3 D4 F4 A4 C5 E5',
}


def vcsl(graph, name, release, tone, unter, charakter, genre, einsatz, energie, text):
    preset(graph, name, {1: release, 2: tone}, 'keys', unter, charakter, genre, einsatz, energie, text,
           VCSL_ZEILE[graph] + '; packs and file list in vcsl/SOURCES.md')


def acoustic():
    vcsl('vcsl-grand-piano', 'Grand Piano Concert', 0.5, 18000, 'piano', ['warm', 'clean', 'smooth'], ['downtempo', 'ambient', 'dnb'],
         ['intro', 'breakdown'], 2, 'Concert grand from CC0 recordings: thirteen notes in two velocity layers, natural release, full tone; for slow chords and breakdowns.')
    vcsl('vcsl-grand-piano', 'Grand Piano House Stab', 0.12, 9000, 'piano', ['bright', 'punchy', 'tight'], ['house', 'deep_house', 'garage'],
         ['drop'], 3, 'Grand piano with a short release and a rounded top: minor seventh chord stabs for house and garage.')
    vcsl('vcsl-upright-piano', 'Upright Piano Felt', 0.4, 3500, 'piano', ['warm', 'soft', 'smooth'], ['deep_house', 'downtempo', 'ambient'],
         ['intro', 'breakdown'], 2, 'Upright piano with the top rolled off: close, woody and soft; chords and slow lines.')
    vcsl('vcsl-upright-piano', 'Upright Piano Dry', 0.1, 12000, 'piano', ['bright', 'tight', 'dry'], ['house', 'garage', 'disco'],
         ['drop'], 3, 'Dry upright piano with a very short release: choppy house chords and rolling piano riffs.')
    vcsl('vcsl-harpsichord', 'Harpsichord Baroque', 0.15, 18000, 'piano', ['bright', 'thin', 'tight'], ['idm', 'downtempo', 'ambient'],
         ['breakdown', 'intro'], 2, 'English harpsichord from CC0 recordings: plucked, bright and short; counter lines and odd-meter figures.')
    vcsl('vcsl-pipe-organ', 'Organ Eight Foot', 0.2, 18000, 'organ', ['warm', 'smooth', 'clean'], ['house', 'deep_house', 'garage'],
         ['drop', 'intro'], 3, 'Single 8-foot flue rank with a looped sustain: organ chords and stabs for house and garage.')
    vcsl('vcsl-pipe-organ', 'Organ Long Hall', 1.6, 2500, 'organ', ['soft', 'dark', 'warm'], ['ambient', 'downtempo'],
         ['intro', 'breakdown'], 1, 'The 8-foot rank with a long release and a closed top: a held organ bed for ambient work.')
    vcsl('vcsl-vibraphone', 'Vibraphone Soft Ring', 1.2, 18000, 'mallet', ['warm', 'soft', 'smooth'], ['downtempo', 'deep_house', 'ambient'],
         ['breakdown', 'intro'], 2, 'Vibraphone with soft mallets in two velocity layers and a long ring; chords and slow figures.')
    vcsl('vcsl-vibraphone', 'Vibraphone Short', 0.2, 18000, 'mallet', ['bright', 'tight', 'clean'], ['dnb', 'idm', 'downtempo'],
         ['drop', 'build'], 3, 'Vibraphone damped after a short release: tight mallet figures for liquid and broken beats.')


def T(x):
    return ('t', x)


_MANIFEST = {e['datei'][:-5]: e for e in json.load(open(os.path.join(HIER, 'demos', 'recipes', 'MANIFEST.json')))['patches']}


def quelle(graph, was):
    e = _MANIFEST.get(graph)
    if e:
        return f"Source rule: recipe card `{e['karte']}` ({e['zitat'].split(',')[0].rstrip('.')}); {was}"
    return f'Variation of the factory graph `{graph}`: {was}'


def P(graph, name, werte, art, unter, charakter, genre, einsatz, energie, text, was):
    preset(graph, name, werte, art, unter, charakter, genre, einsatz, energie, text, quelle(graph, was))


def bass():
    P('bass-rolling', 'Rolling Trance Offbeat', {1: T(.55), 2: T(.3), 3: T(.4), 4: T(.25), 5: T(.6)}, 'bass', 'rolling', ['tight', 'punchy', 'deep'], ['trance', 'progressive'],
      ['drop'], 4, 'Short rolling bass with a quick decay: the three-note offbeat figure under a trance groove.', 'short decay, more sub, medium cutoff')
    P('bass-sub', 'Sub Progressive Tight', {1: T(.5), 2: T(.3), 3: T(.5), 4: T(.3), 5: T(.2)}, 'bass', 'sub', ['deep', 'tight', 'clean'], ['progressive', 'trance', 'tech_house'],
      ['drop', 'intro'], 3, 'Clean sub with a short decay and a little upper octave: a quiet foundation for progressive tracks.', 'short decay and release, little upper octave')
    P('bass-sub', 'Sub Drone Soft', {1: T(.4), 2: T(.1), 3: T(.4), 4: T(.9), 5: T(.6)}, 'bass', 'sub', ['deep', 'soft', 'smooth'], ['ambient', 'downtempo'],
      ['intro', 'breakdown'], 1, 'Soft sub with the longest decay and almost no upper octave: a held low note under pads.', 'long decay and release, lowest upper octave')
    P('bass-analog', 'Analog Warm Slow', {1: T(.35), 2: T(.2), 3: T(.8), 4: T(.4)}, 'bass', 'analog', ['warm', 'soft', 'smooth'], ['downtempo', 'ambient', 'idm'],
      ['intro', 'breakdown'], 2, 'Warm analog bass with a closed filter and a slow release: slow notes for downtempo and ambient.', 'low cutoff, long release, some chorus')


def fx():
    g = 'fx-riser'
    P(g, 'Riser Short', {1: T(.6), 2: T(.25), 4: T(.3)}, 'fx', 'riser', ['bright', 'tight', 'aggressive'], ['techno', 'tech_house', 'house'],
      ['build', 'transition'], 3, 'Two second noise riser, bright band-pass sweep and a small tail; hold the key about two seconds for the lift into the next bar group.',
      'rise time moved to about 2 s, brighter start, less hall')
    P(g, 'Riser Long Climb', {1: T(.35), 2: T(.78), 3: T(.7), 4: T(.6)}, 'fx', 'riser', ['wide', 'evolving', 'wet'], ['trance', 'progressive'],
      ['build'], 4, 'Eight second noise riser that opens slowly from a dark start into a long hall: for the build before a trance drop.',
      'rise time about 9 s, darker start, more hall')
    P(g, 'Riser Snap', {1: T(.8), 2: T(.12), 3: T(.8), 4: T(.15)}, 'fx', 'riser', ['bright', 'dry', 'aggressive'], ['dnb', 'breaks', 'dubstep'],
      ['build', 'transition'], 4, 'Very short bright riser, about 1.5 s and almost dry; hold the key as long as the rise for the snap before a drum fill.',
      'rise time about 1.5 s, high start, almost no hall')
    P(g, 'Riser Wash', {1: T(.3), 2: T(.65), 3: T(.4), 4: T(.85)}, 'fx', 'riser', ['soft', 'airy', 'wet', 'evolving'], ['ambient', 'downtempo', 'idm'],
      ['intro', 'breakdown'], 2, 'Slow swell of filtered noise inside a deep hall, six seconds; a wash that lifts a scene without a hard edge.',
      'rise time about 6 s, low start, hall near its maximum')
    g = 'fx-downlifter'
    P(g, 'Downlifter Short', {1: T(.55), 2: T(.25), 4: T(.3), 5: T(.2)}, 'fx', 'downlifter', ['smooth', 'tight', 'bright'], ['house', 'garage', 'tech_house'],
      ['transition', 'breakdown'], 3, 'Two second falling noise sweep with a short tail; hold the key for the fall, then it sits on the last beats of a section.',
      'fall time about 2 s, little hall, a touch of delay')
    P(g, 'Downlifter Long Fall', {1: T(.4), 2: T(.78), 3: T(.6), 4: T(.6)}, 'fx', 'downlifter', ['wide', 'wet', 'evolving'], ['trance', 'progressive'],
      ['breakdown', 'transition'], 3, 'Long falling sweep, about eight seconds, into a wide hall: takes the energy out of a trance section.',
      'fall time about 9 s, more hall')
    P(g, 'Downlifter Echo', {1: T(.5), 2: T(.5), 4: T(.35), 5: T(.9)}, 'fx', 'downlifter', ['dark', 'wide', 'evolving'], ['techno', 'minimal', 'idm'],
      ['transition', 'breakdown'], 3, 'Falling noise sweep that throws its tail into the echo: the tail keeps repeating after the sweep is gone.',
      'delay at its maximum, fall time about 4 s')
    P(g, 'Downlifter Snap', {1: T(.85), 2: T(.12), 3: T(.8), 4: T(.1)}, 'fx', 'downlifter', ['bright', 'dry', 'punchy'], ['dnb', 'breaks', 'dubstep'],
      ['transition'], 4, 'Quick falling sweep under two seconds, nearly dry; hold the key for the fall to close a drum fill into a halftime drop.',
      'fall time under 2 s, bright and dry')
    g = 'fx-impact'
    P(g, 'Impact Sub Drop', {1: T(.2), 2: T(.8), 3: T(.8), 4: T(.1), 5: T(.3), 6: T(.5)}, 'fx', 'impact', ['deep', 'thick', 'punchy'], ['dubstep', 'dnb', 'breaks'],
      ['drop'], 5, 'Low impact with a long pitch fall and a long decay: a sub boom on the first beat of a drop.',
      'low tune, large pitch drop, long decay, little debris')
    P(g, 'Impact Short Hit', {1: T(.6), 2: T(.4), 3: T(.2), 4: T(.3), 5: T(.65), 6: T(.15)}, 'fx', 'impact', ['punchy', 'tight', 'dry'], ['techno', 'tech_house', 'house'],
      ['drop', 'transition'], 4, 'Short driven hit with a small pitch fall and almost no hall: accent for the downbeat after a break.',
      'short decay, more drive, hall nearly off')
    P(g, 'Impact Cinema', {1: T(.35), 2: T(.7), 3: T(.95), 4: T(.65), 5: T(.2), 6: T(.8)}, 'fx', 'impact', ['wide', 'wet', 'thick'], ['trance', 'progressive', 'ambient'],
      ['drop', 'breakdown'], 4, 'Large impact with debris and a three second decay into a big hall: marks a section change in slow music.',
      'longest decay, more debris, hall at 80 percent')
    g = 'fx-noise'
    P(g, 'Noise Sweep Slow', {1: T(.5), 3: T(.15), 4: T(.8), 5: T(.5)}, 'fx', 'noise', ['airy', 'smooth', 'wide'], ['house', 'deep_house', 'progressive'],
      ['intro', 'build'], 2, 'Slow swelling noise bed that fades in over more than a second; a sweep under a long build.',
      'slow swell rate, long attack, medium hall')
    P(g, 'Noise Wind Dark', {1: T(.25), 3: T(.3), 4: T(.6), 5: T(.7)}, 'fx', 'noise', ['dark', 'soft', 'wet', 'evolving'], ['ambient', 'downtempo', 'minimal'],
      ['intro', 'breakdown'], 1, 'Dark wind: low-passed noise with a slow swell in a deep hall; fills the gaps in sparse tracks.',
      'low cutoff, slow swell, deep hall')
    P(g, 'Noise Sweep Bright', {1: T(.85), 3: T(.7), 4: T(.45), 5: T(.3)}, 'fx', 'noise', ['bright', 'airy', 'aggressive'], ['techno', 'tech_house', 'dnb'],
      ['build', 'transition'], 3, 'Bright noise with a fast swell: the hat-like hiss that opens before a drop.',
      'high cutoff, fast swell rate, short attack')


def percussion():
    P('percussion-shaker', 'Shaker Trance Open', {1: T(.7), 2: T(.7), 3: T(.3)}, 'percussion', 'shaker', ['bright', 'airy', 'thin'], ['trance', 'progressive'],
      ['drop', 'build'], 3, 'Open shaker with a longer decay and a bright top: fills the offbeat gaps of a trance groove.',
      'longer decay, high cutoff')
    P('percussion-tom', 'Tom Trance Fill', {1: T(.6), 2: T(.5), 3: T(.35), 5: T(.2)}, 'percussion', 'tom', ['punchy', 'tight', 'dry'], ['trance', 'progressive'],
      ['build', 'transition'], 3, 'Tight mid tom with a short pitch fall: for fills at the end of eight-bar phrases.',
      'mid tune, short decay, little room')
    P('percussion-metallic', 'Metallic Offbeat Tick', {1: T(.75), 2: T(.3), 3: T(.2), 4: T(.4)}, 'percussion', 'metallic', ['metallic', 'bright', 'tight'], ['trance', 'progressive', 'tech_house'],
      ['drop'], 3, 'Short high metal tick for the offbeat: sits between kick and hat without covering either.',
      'tune up, short decay, little room')
    P('percussion-rim', 'Rim Progressive Click', {1: T(.55), 2: T(.5), 3: T(.2), 4: T(.3)}, 'percussion', 'rim', ['tight', 'dry', 'bright'], ['progressive', 'trance', 'minimal'],
      ['drop', 'intro'], 2, 'Dry rim click with a short decay: the quiet ticking pattern between the main drums.',
      'short decay, medium cutoff, little room')
    P('percussion-shaker', 'Shaker Break Fast', {1: T(.75), 2: T(.15), 3: T(.1)}, 'percussion', 'shaker', ['bright', 'tight', 'dry'], ['dnb', 'breaks'],
      ['drop', 'build'], 3, 'Very short bright shaker for sixteenth runs at 170 bpm and broken-beat hats.',
      'shortest decay, high cutoff, dry')
    P('percussion-conga', 'Conga Dry Break', {1: T(.55), 2: T(.6), 3: T(.25), 4: T(.1)}, 'percussion', 'conga', ['dry', 'warm', 'tight'], ['breaks', 'dnb', 'garage'],
      ['drop'], 3, 'Dry conga with a short decay: ghost-note percussion for broken beats and liquid dnb.',
      'short decay, closed cutoff, dry')
    P('percussion-rim', 'Rim Snap Break', {1: T(.8), 2: T(.7), 3: T(.15), 4: T(.1)}, 'percussion', 'rim', ['bright', 'punchy', 'dry'], ['dnb', 'breaks', 'dubstep'],
      ['drop'], 3, 'Bright, hard rim snap: a second snare accent for halftime and dubstep patterns.',
      'high cutoff, more env amount, short decay')
    P('percussion-conga', 'Conga Soft Room', {1: T(.4), 2: T(.35), 3: T(.7), 4: T(.8)}, 'percussion', 'conga', ['soft', 'warm', 'wet'], ['downtempo', 'ambient', 'idm'],
      ['intro', 'breakdown'], 2, 'Soft conga with a long decay in a roomy space: slow hand percussion for downtempo and ambient.',
      'longer decay, dark cutoff, room mix high')
    P('percussion-metallic', 'Metallic Bell Tick', {1: T(.3), 2: T(.85), 3: T(.7)}, 'percussion', 'metallic', ['metallic', 'soft', 'wet'], ['ambient', 'idm', 'downtempo'],
      ['breakdown', 'intro'], 2, 'Metal tick with a long, ringing decay in a room: sparse bell-like accents.',
      'tune down, long decay, room mix high')
    P('percussion-tom', 'Tom Soft Low', {1: T(.25), 2: T(.3), 3: T(.75), 5: T(.7)}, 'percussion', 'tom', ['deep', 'soft', 'warm'], ['downtempo', 'ambient'],
      ['intro', 'breakdown'], 2, 'Low tom with a slow decay and warm room: a heartbeat figure under pads.',
      'low tune, long decay, room mix high')
    P('percussion-tom', 'Tom Techno Low', {1: T(.3), 2: T(.45), 3: T(.4), 5: T(.2)}, 'percussion', 'tom', ['deep', 'tight', 'dry'], ['techno', 'minimal'],
      ['drop'], 3, 'Low, dry tom for rolling techno patterns: tuned near the kick so it supports it.',
      'low tune, short decay, dry')
    P('percussion-rim', 'Rim Click House', {1: T(.6), 2: T(.4), 3: T(.3), 4: T(.35)}, 'percussion', 'rim', ['tight', 'warm', 'dry'], ['house', 'garage', 'disco'],
      ['drop', 'intro'], 2, 'Warm rim click with a short room: the side stick on the offbeat in a house groove.',
      'medium cutoff and decay, small room')


def kits():
    g = 'drums-909'
    P(g, 'Trance Rolling Kit', {1: T(.5), 2: T(.45), 3: T(.7), 4: T(.4), 6: T(.35), 7: T(.25), 9: T(.4), 10: T(.7), 11: T(.35), 13: T(.55), 20: T(.7), 22: T(.3)},
      'drums', 'kit', ['punchy', 'bright', 'tight'], ['trance', 'progressive'], ['drop'], 4,
      'Round kick with a clear click, tight hats and a long clap: a straight four on the floor for 138 bpm.', 'kick, hat and clap settings for 138 bpm')
    P(g, 'Progressive Soft Kit', {1: T(.4), 2: T(.55), 3: T(.5), 4: T(.3), 6: T(.45), 7: T(.15), 9: T(.5), 10: T(.4), 11: T(.45), 13: T(.65), 20: T(.45), 22: T(.35)},
      'drums', 'kit', ['warm', 'soft', 'smooth'], ['progressive', 'trance', 'deep_house'], ['intro', 'drop'], 3,
      'Warm, softer kick with less click, long smooth clap and rounded hats: for progressive builds and long intros.', 'softer kick, lower drive, longer clap')
    P('drums-808', 'Garage Shuffle Kit', {1: T(.45), 2: T(.45), 3: T(.5), 4: T(.6), 6: T(.35), 7: T(.2), 11: T(.35), 13: T(.45), 21: T(.3)},
      'drums', 'kit', ['warm', 'punchy', 'dry'], ['garage', 'house', 'deep_house'], ['drop', 'intro'], 3,
      '808-style kit with a round kick, dry snare and short hats: shuffled house and garage patterns.', 'kick, snare and hat settings for shuffled patterns')


def keys():
    P('keys-electric-piano', 'EP Deep House Min7', {1: T(.55), 2: T(.5), 3: T(.5), 4: T(.3)}, 'keys', 'electric_piano', ['warm', 'smooth', 'soft'], ['deep_house', 'house'],
      ['drop', 'intro'], 3, 'Electric piano with a round attack and medium decay: minor seventh chords for deep house.', 'cutoff and decay moved to the middle, small room')
    P('keys-electric-piano', 'EP Bright Garage', {1: T(.8), 2: T(.7), 3: T(.3), 4: T(.15)}, 'keys', 'electric_piano', ['bright', 'tight', 'clean'], ['garage', 'house', 'disco'],
      ['drop'], 3, 'Bright, short electric piano: choppy offbeat chords for garage and disco house.', 'higher cutoff, shorter decay')
    P('keys-organ', 'Organ House Stab', {1: T(0), 2: T(.1), 3: T(.8), 4: T(.6), 5: T(.2)}, 'keys', 'organ', ['punchy', 'thick', 'bright'], ['house', 'garage', 'deep_house'],
      ['drop'], 4, 'Organ with the fastest attack and a short release, rotary on: the classic house chord stab.', 'fastest attack, short release, drive up')
    P('keys-organ', 'Organ Soft Bed', {1: T(.6), 2: T(.75), 3: T(.2), 4: T(.1), 5: T(.4)}, 'keys', 'organ', ['soft', 'warm', 'smooth'], ['deep_house', 'downtempo', 'ambient'],
      ['intro', 'breakdown'], 2, 'Slow organ with a long release and little drive: a held bed under melodic parts.', 'slow attack, long release, no drive')
    P('keys-chord', 'Chord Stab Short', {1: T(.5), 2: T(.3), 3: T(.05), 4: T(.4), 5: T(.2)}, 'keys', 'chord', ['punchy', 'tight', 'bright'], ['house', 'tech_house', 'garage'],
      ['drop'], 4, 'Stacked saw chord with the shortest release: short stabs on the offbeat.', 'shortest release, light detune, a little delay')
    P('keys-chord', 'Chord Warm Wide', {1: T(.7), 2: T(.6), 3: T(.5), 4: T(.3), 5: T(.5)}, 'keys', 'chord', ['warm', 'wide', 'smooth'], ['deep_house', 'house', 'progressive'],
      ['intro', 'breakdown'], 3, 'Detuned chord with a slow pulse width movement and some hall: a warm minor seventh bed.', 'more detune and pulse width movement, more hall')
    P('pluck-stab', 'Stab Minor Deep', {1: T(.35), 2: T(.5), 3: T(.4), 4: T(.6), 5: T(.5), 6: T(.5)}, 'pluck', 'stab', ['deep', 'warm', 'smooth'], ['deep_house', 'house', 'garage'],
      ['drop'], 3, 'Dark, round chord stab with a medium decay and an echo: deep house minor seventh chords.', 'lower cutoff, longer decay, room and delay at half')
    P('pluck-stab', 'Stab Tight Short', {1: T(.65), 2: T(.7), 3: T(.5), 4: T(.1), 5: T(.15), 6: T(.1)}, 'pluck', 'stab', ['punchy', 'tight', 'bright', 'dry'], ['house', 'tech_house', 'techno'],
      ['drop'], 4, 'Very short bright stab, nearly dry: percussive chord hits for tech house.', 'shortest decay, higher cutoff, little space')
    P('pluck-stab', 'Stab Break Echo', {1: T(.55), 2: T(.6), 3: T(.6), 4: T(.3), 5: T(.2), 6: T(.7)}, 'pluck', 'stab', ['punchy', 'thin', 'wide'], ['dnb', 'breaks'],
      ['drop', 'build'], 3, 'Short stab that repeats in the delay: a chord hit with an echo for dnb and broken beats.', 'short decay, delay mix high')
    P('pluck-synth', 'Pluck House Bright', {1: T(.7), 2: T(.3), 3: T(.5), 4: T(.35), 5: T(.2), 6: T(.3)}, 'pluck', 'synth', ['bright', 'tight', 'clean'], ['house', 'garage', 'tech_house'],
      ['drop'], 3, 'Bright short pluck with a little delay: melodic house riffs.', 'higher cutoff, lower resonance, short decay')
    P('pluck-synth', 'Pluck Liquid', {1: T(.55), 2: T(.4), 3: T(.5), 4: T(.45), 5: T(.4), 6: T(.3)}, 'pluck', 'synth', ['smooth', 'airy', 'clean'], ['dnb', 'breaks', 'downtempo'],
      ['drop', 'breakdown'], 3, 'Round pluck with a medium decay and some hall: arpeggio and chord figures for liquid dnb.', 'medium cutoff and decay, hall and delay')


def leads():
    P('lead-mono', 'Mono Lead Short', {1: T(.55), 2: T(.3), 3: T(.05), 4: T(.35), 5: T(.2)}, 'lead', 'mono', ['bright', 'tight', 'mono'], ['house', 'tech_house', 'garage'],
      ['drop'], 3, 'Mono lead with the shortest release: short melodic figures that leave room for the groove.', 'shortest release, lower drive')
    P('lead-poly', 'Poly Lead Pluck', {1: T(.4), 2: T(.35), 3: T(.5), 4: T(.3), 5: T(.2)}, 'lead', 'poly', ['warm', 'bright', 'tight'], ['house', 'deep_house', 'garage'],
      ['drop'], 3, 'Poly lead with a quick filter decay, plucked: short chord riffs and top lines for house.', 'lower filter, shorter filter envelope')
    P('lead-fm', 'FM Lead Bite', {1: T(.8), 2: T(.7), 3: T(.3), 4: T(.2), 5: T(.2)}, 'lead', 'fm', ['aggressive', 'bright', 'metallic', 'tight'], ['dnb', 'dubstep', 'breaks'],
      ['drop'], 4, 'Hard FM lead with a high index and a short decay: a cutting stab for neuro and dubstep drops.', 'high index and bite, short decay')
    P('lead-sync', 'Sync Lead Break', {1: T(.6), 2: T(.7), 3: T(.5), 4: T(.3), 5: T(.2)}, 'lead', 'sync', ['aggressive', 'bright', 'thin'], ['dnb', 'breaks', 'dubstep'],
      ['drop'], 4, 'Hard sync lead with the filter well open: a screaming line for dnb breaks.', 'sync pitch raised, filter open')


def pads():
    P('pad-drone', 'Pad Drone Dark Techno', {1: T(.45), 2: T(.5), 3: T(.5), 4: T(.6), 5: T(.5)}, 'pad', 'drone', ['dark', 'deep', 'evolving'], ['techno', 'minimal', 'tech_house'],
      ['intro', 'breakdown'], 2, 'Dark drone with a slow attack: a held fifth under a techno break.', 'cutoff and attack moved up, hall at half')
    P('pad-analog', 'Pad Analog Minimal', {1: T(.4), 2: T(.35), 3: T(.3), 4: T(.4), 5: T(.3)}, 'pad', 'analog', ['dark', 'smooth', 'thin'], ['minimal', 'techno', 'tech_house'],
      ['intro', 'breakdown'], 2, 'Quiet analog pad with a closed filter: a thin tone bed for minimal tracks.', 'low cutoff, short release, little hall')
    P('pad-atmosphere', 'Atmosphere Liquid', {1: T(.5), 2: T(.5), 3: T(.5), 4: T(.7), 5: T(.5)}, 'pad', 'atmosphere', ['airy', 'wide', 'soft', 'wet'], ['dnb', 'breaks', 'downtempo'],
      ['intro', 'breakdown'], 2, 'Airy atmosphere with a deep hall: the floating bed for liquid dnb intros and breakdowns.', 'hall high, medium attack')
    P('pad-strings', 'Strings Dub Pad', {1: T(.4), 2: T(.4), 3: T(.5), 4: T(.5), 5: T(.5)}, 'pad', 'strings', ['dark', 'wide', 'soft'], ['dubstep', 'dnb', 'breaks'],
      ['breakdown', 'intro'], 2, 'Slow strings with a darker filter and a deep hall: a sustained bed for halftime breakdowns.', 'lower cutoff, longer filter attack')
    P('pad-analog', 'Pad Analog Warm House', {1: T(.55), 2: T(.3), 3: T(.25), 4: T(.6), 5: T(.5)}, 'pad', 'analog', ['warm', 'smooth', 'wide'], ['house', 'deep_house', 'disco'],
      ['intro', 'breakdown'], 2, 'Warm analog pad with a gentle filter and a slow release: a chord cushion under house stabs.', 'medium cutoff, low resonance, long release')
    P('pad-strings', 'Strings Warm Disco', {1: T(.6), 2: T(.3), 3: T(.4), 4: T(.4), 5: T(.5)}, 'pad', 'strings', ['warm', 'soft', 'wide'], ['disco', 'house', 'garage'],
      ['intro', 'drop'], 2, 'String section pad with a soft attack: long disco house chords in the background.', 'medium cutoff, low resonance, medium hall')


MATRIX_FUELLUNG = [bass, fx, percussion, kits, keys, leads, pads]

if __name__ == '__main__':
    acoustic()
    for f in MATRIX_FUELLUNG:
        f()
    ziel = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HIER, 'patches', 'klang-patches.json')
    namen = [(e['graph'], e['name']) for e in EINTRAEGE]
    assert len(namen) == len(set(namen)), 'duplicate preset'
    open(ziel, 'w').write(json.dumps(EINTRAEGE, indent=1, ensure_ascii=False) + '\n')
    print(len(EINTRAEGE), 'presets in', ziel)
