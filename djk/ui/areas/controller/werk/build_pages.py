#!/usr/bin/env python3
"""Builds the factory controller presets of the Baukasten synths from their panel files: a list of PROGRAMS per synth for the Launch Control 3.

A program is what the 16 encoders and 8 buttons drive at one time; Page up/down on the device steps through the programs and the device window
shows the panel page (MAIN, MOD, FX ...) the program belongs to. Rule, so that a program can be read off the panel: the boxes (sections) of a page
are taken in reading order (rows of the layout top to bottom, sections left to right) and whole boxes fill a program until the next box would not
fit (more than 16 knobs or more than 8 selectors); then the next program starts. A box never straddles the two rows of eight encoders: one
that would cross from encoder 8 to 9 starts at 9 and the encoders before it stay free. Inside a program the knobs and faders go to encoders 1..16 and the
selectors and switches to buttons 1..8, both in reading order; a button steps its selector (`stufen` = number of options). A box that alone has
more than 16 knobs is cut into runs of 16.
synth-mono comes out as Andreas asked on 2026-11-18: 1 = Oscillators 1..3, Mixer 4..7, Filter 9..13, Tune 14..15; 2 = Filter env, Amp env, LFO, Voice, Amp; 3 = the MOD
page; 4 = the FX page. The LPD8 gets the choice fields on its pads: pad n does what button n does (a note entry with `stufen`), the same programs and pages; its knobs stay free,
and a synth without choice fields gets a file without entries, so its place does not fall back to the default bank.
`eintraege` is program 1; `seiten` holds the first program of every page for a place that knows a page but no program.

Usage: build_pages.py [graph ...] | --alle | --fehlende | --pruefe | --bericht   (default: every graph in GRAPHEN; --alle: every instrument panel in paneele/, 2026-11-18;
--fehlende: only the instrument panels that have no werk/lc3 file yet; --pruefe: compares every instrument panel with its file, writes nothing, exit 1 on a
difference (the JSON-only effect panels, which have no file in the factory set, are generated in memory and must come out without a finding); --launchkey [graph ...]: the Launchkey Mini MK4 preset of the graphs (default: the three pattern voices), see below). Writes werk/lc3/<graph>.json next to this file, and werk/lpd8/<graph>.json (pads only) for the graphs in GRAPHEN only: any other instrument keeps
the LPD8's default bank (its first knobs on the eight knobs).
Encoder or button is decided by the element description of the panel (ADR 046): a control with `display: select` (a selector, or a stepped knob the housing draws
as a select) and a switch go to a button with `stufen` = `steps`; a knob or fader (`display: knob`, with or without `steps`) goes to an encoder. A panel without the
fields reads with the fallback rule: a selector, switch or lever is a button (`stufen` = number of options), a knob or fader an encoder.
The eight knobs of the Launchkey Mini MK4 (`werk/launchkey-mini-mk4/<graph>.json`) are derived the same way: the controls with `role: play` that a hand drives on an
encoder (no select, no switch, no knob in `hand_gesperrt`), by `prio` (equal prio: reading order, no prio: last), the first eight; Knob n is the n-th of them. The program
name is `PLAY KNOBS` unless `launchkey_programmname` of the exception table gives one. A panel without a play encoder gets no file. For RAWLINE, LOWLINE and TAKT the result is
byte for byte the accepted preset (test_launchkey_knoepfe.py pins the sha256).
The exceptions are ONE table, `ausnahmen.json` next to this file (every entry with a reason and a date). `hand_gesperrt`: knobs a panel shows but a hand does not drive
(they follow something else); they get no encoder. `hand_gepflegt`: presets whose program order is a decision made by hand; no run overwrites them (a missing file is
generated once), --pruefe checks only that entries and pages match their programs and leaves the comparison with the panel to the test
(controller_factory_vollstaendig.test.mjs, which reads the panels and the files). --bericht prints where such a file differs from what the description would give (a
stepped select element on an encoder, a button whose `stufen` is not the panel `steps`); it changes nothing and always exits 0.
"""
import json, os, sys

HIER = os.path.dirname(os.path.abspath(__file__))
PANEELE = os.path.join(HIER, '..', '..', '..', '..', 'instruments', 'modular_dsp', 'paneele')
GRAPHEN = ['synth-mono', 'synth-poly', 'synth-neuro', 'wavetable-reese', 'wavetable-supersaw', 'wavetable-chor']
DREH_MAX, TASTEN_MAX, REIHE = 16, 8, 8   # encoders, buttons, encoders per row
PAD_GERAETE = ['lpd8']   # devices with pads and no buttons: pad n takes the choice field of button n, the knobs stay free (for the graphs in GRAPHEN)
GRAPH_ORDNER = os.path.expanduser('~/cypherdj/werke/geraete')   # installed graphs: an effect graph has a node with art 'eingang'
DEMOS = os.path.join(PANEELE, '..', 'demos')   # the shipped graphs (also recipes/): the same test where the installed folder does not exist
AUSNAHMEN = json.load(open(os.path.join(HIER, 'ausnahmen.json')))   # the ONE exception table (ADR 046): graph -> reason and date
HAND_GESPERRT = {g: set(e['knoepfe']) for g, e in AUSNAHMEN['hand_gesperrt'].items()}   # knobs a hand does not drive: they get no encoder or button
LAUNCHKEY = 'launchkey-mini-mk4'
LAUNCHKEY_KNOEPFE = 8   # the eight knobs of the Launchkey Mini MK4
LAUNCHKEY_VORGABE_NAME = 'PLAY KNOBS'
LAUNCHKEY_GRAPHEN = ['rawline-stimme', 'lowline-stimme', 'takt-stimme']   # the graphs `--launchkey` writes without an argument
LAUNCHKEY_NAMEN = {g: e['name'] for g, e in AUSNAHMEN.get('launchkey_programmname', {}).items()}   # program names that differ from the default (an exception with a reason)
HAND_GEPFLEGT = set(AUSNAHMEN['hand_gepflegt'])   # presets whose program order is a decision made by hand: no run overwrites them


def nr(c):
    p = (c.get('bind') or {}).get('param') if isinstance(c.get('bind'), dict) else None
    return int(p[1:]) if isinstance(p, str) and p[:1] == 'k' and p[1:].isdigit() else None


def art_von(c):
    """How a hand drives the control `c`: ('dreh', None) = an encoder, ('wahl', positions) = a button that steps through `positions` (2..16), None = not a hand control.
    By the element description (ADR 046): `display: select` and a switch are buttons with `steps` positions, a knob or fader an encoder. Without the fields
    (the fallback rule): a selector, switch or lever is a button with one position per option, a knob or fader an encoder."""
    t = c['type']
    if t in ('knob', 'fader'):
        if c.get('display') == 'select':
            return 'wahl', max(2, min(16, c.get('steps') or len((c.get('scale') or {}).get('labels') or []) or 2))
        return 'dreh', None
    if t in ('selector', 'switch', 'lever'):
        steps = None if t == 'lever' else c.get('steps')   # the panel validator allows `steps` on a selector and a switch, not on a lever
        return 'wahl', max(2, min(16, steps or len(c.get('options') or []) or 2))
    return None


def boxen_von(panel, sperr=()):
    """[(page id, box title, [knob numbers], [(selector knob number, positions)])] in reading order; boxes without controls are left out."""
    seiten = [s['id'] for s in panel.get('pages', [])] or ['main']
    reihen = (panel.get('layout') or {}).get('rows')
    sek = {s['id']: s for s in panel['sections']}
    folge = [sid for r in reihen for sid in r] if reihen else []
    folge += [s['id'] for s in panel['sections'] if s['id'] not in folge]
    aus, gesehen = [], set()
    for seite in seiten:
        for sid in folge:
            s = sek.get(sid)
            if not s or s.get('page', seiten[0]) != seite:
                continue
            dreh, wahl = [], []
            for c in s['controls']:
                if c['type'] == 'xy':   # a pad: its two axes are two knobs
                    for achse in ('x', 'y'):
                        k = nr({'bind': (c.get('bind') or {}).get(achse)})
                        if k is not None and k not in gesehen and k not in sperr:
                            gesehen.add(k); dreh.append(k)
                    continue
                k = nr(c)
                if k is None or k in gesehen or k in sperr:
                    continue
                art = art_von(c)
                if art and art[0] == 'dreh':
                    gesehen.add(k); dreh.append(k)
                elif art:
                    gesehen.add(k); wahl.append((k, art[1]))
            if dreh or wahl:
                aus.append((seite, s.get('title') or sid, dreh, wahl))
    return aus


def programme_von(panel, sperr=()):
    """[{name, seite, dreh: [knob], wahl: [(knob, positions)]}]: whole boxes per program, a new program at every page."""
    aus, lauf = [], None
    def schluss():
        nonlocal lauf
        if lauf and (lauf['dreh'] or lauf['wahl']):
            aus.append({'name': ' · '.join(lauf['titel'])[:60], 'seite': lauf['seite'], 'dreh': lauf['dreh'], 'wahl': lauf['wahl'][:TASTEN_MAX]})
        lauf = None
    for seite, titel, dreh, wahl in boxen_von(panel, sperr):
        stuecke = [dreh[i:i + DREH_MAX] for i in range(0, len(dreh), DREH_MAX)] or [[]]
        for n, stueck in enumerate(stuecke):
            w = wahl if n == 0 else []
            # a box does not straddle the two rows of eight encoders: one that would cross from encoder 8 to 9 starts at 9 (None = a free encoder)
            def start_von(belegt):
                return REIHE if belegt < REIHE and belegt + len(stueck) > REIHE and len(stueck) <= REIHE else belegt
            if lauf and (lauf['seite'] != seite or start_von(len(lauf['dreh'])) + len(stueck) > DREH_MAX or len(lauf['wahl']) + len(w) > TASTEN_MAX):
                schluss()
            if lauf is None:
                lauf = {'seite': seite, 'titel': [], 'dreh': [], 'wahl': []}
            if titel not in lauf['titel']:
                lauf['titel'].append(titel)
            lauf['dreh'] += [None] * (start_von(len(lauf['dreh'])) - len(lauf['dreh'])) + stueck
            lauf['wahl'] += w
    schluss()
    return aus


def anfang_knoepfe(graph):
    """The knob numbers of the graph's `anfang` map (Velocity): knobs that came to a graph after its pages were learned."""
    for ordner in (DEMOS, os.path.join(DEMOS, 'recipes')):
        pfad = os.path.join(ordner, f'{graph}.json')
        if os.path.exists(pfad):
            g = json.load(open(pfad))
            return sorted(int(k) for k, name in (g.get('regler_namen') or {}).items() if name in (g.get('anfang') or {}))
    return []


def mit_spaeten(programme, panel, spaet):
    """`programme` with the late knobs behind the last knob of the last program of their page (a new program when that one is full), so that no knob
    that was there before changes its encoder or its program."""
    sektionen = {nr(c): s for s in panel['sections'] for c in s['controls']}
    for k in spaet:
        s = sektionen.get(k)
        if s is None:
            continue
        seite = s.get('page', ([p['id'] for p in panel.get('pages', [])] or ['main'])[0])
        passend = [p for p in programme if p['seite'] == seite] or programme
        if passend and len(passend[-1]['dreh']) < DREH_MAX:
            passend[-1]['dreh'].append(k)
        else:
            programme.insert(programme.index(passend[-1]) + 1 if passend else 0, {'name': s.get('title') or s['id'], 'seite': seite, 'dreh': [k], 'wahl': []})
    return programme


def launchkey_knoepfe(panel, sperr=()):
    """The knob numbers of the Launchkey Mini MK4, Knob 1 first: the controls with `role: play` that a hand drives on an encoder (not a select, a switch or a lever,
    not a knob of `sperr`), by `prio` (equal prio: reading order; no prio: after all others), the first eight. [] when the panel has none."""
    kand, gesehen = [], set()
    for lauf, c in enumerate(c for s in panel['sections'] for c in s['controls']):
        k = nr(c)
        art = art_von(c)
        if k is None or k in gesehen or k in sperr or c.get('role') != 'play' or not art or art[0] != 'dreh':
            continue
        gesehen.add(k)
        prio = c.get('prio')
        kand.append((prio if isinstance(prio, (int, float)) and not isinstance(prio, bool) else float('inf'), lauf, k))
    return [k for _p, _l, k in sorted(kand)][:LAUNCHKEY_KNOEPFE]


def launchkey_preset(graph, panel, sperr=()):
    """The Launchkey Mini MK4 preset of a graph (one program, Knob 1..n), or None when the panel has no play encoder."""
    knoepfe = launchkey_knoepfe(panel, sperr)
    if not knoepfe:
        return None
    eintraege = [{'regler': f'Knob {i + 1}', 'knopf': k} for i, k in enumerate(knoepfe)]
    return {'schema': 1, 'name': graph, 'modell': LAUNCHKEY, 'art': 'instrument', 'graph': graph, 'eintraege': eintraege,
            'programme': [{'name': LAUNCHKEY_NAMEN.get(graph, LAUNCHKEY_VORGABE_NAME), 'eintraege': [dict(e) for e in eintraege]}]}


def launchkey_text(graph):
    """The text of the file werk/launchkey-mini-mk4/<graph>.json the generator writes (one line, like the hand-made files before it). Raises ValueError without a play encoder."""
    p = launchkey_preset(graph, panel_von(graph), HAND_GESPERRT.get(graph, ()))
    if p is None:
        raise ValueError(f'{graph}: the panel has no control with role play on an encoder')
    return json.dumps(p, separators=(',', ':')) + '\n'


def baue_launchkey(graph):
    try:
        text = launchkey_text(graph)
    except ValueError as x:
        print(graph, 'no Launchkey preset:', x)
        return
    ziel = ziel_von(LAUNCHKEY, graph)
    os.makedirs(os.path.dirname(ziel), exist_ok=True)
    with open(ziel, 'w') as f:
        f.write(text)
    print(graph, LAUNCHKEY, [e['knopf'] for e in json.loads(text)['eintraege']])


def pruefe_launchkey(graphen):
    """Compares the Launchkey files that exist with what the generator would write (parsed; a graph without a file is not checked). Returns the number of differences."""
    abweichungen = 0
    for graph in graphen:
        if not os.path.exists(ziel_von(LAUNCHKEY, graph)):
            continue
        try:
            soll = json.loads(launchkey_text(graph))
        except ValueError:
            soll = None
        if json.load(open(ziel_von(LAUNCHKEY, graph))) != soll:
            abweichungen += 1
            print(f'Abweichung: {LAUNCHKEY}/{graph}.json', 'weicht vom Panel ab')
    return abweichungen


def pads_von(lc3, kopf):
    """The preset of a pad device from the Launch Control 3 preset: the same programs and pages, each choice field (`Btn n`) on `Pad n` as a note entry
    with `stufen`; the encoders are left out. The note of a pad comes from the device catalogue (catalog.ts), not from the file.
    A pad device has no Page up/down, so what it shows without a program is the first program WITH choice fields: `eintraege` is that one, and a page
    takes the first program of the page that has pads (an empty program only where the page has none), so a choice field in a later program stays reachable."""
    pads = lambda liste: [{**e, 'regler': 'Pad ' + e['regler'][4:]} for e in liste if e['regler'].startswith('Btn ')]
    programme = [{**p, 'eintraege': pads(p['eintraege'])} for p in lc3['programme']]
    erste = next((p['eintraege'] for p in programme if p['eintraege']), [])
    seiten = {}
    for p in programme:
        if p['seite'] not in seiten or (p['eintraege'] and not seiten[p['seite']]):
            seiten[p['seite']] = p['eintraege']
    return {**kopf, 'eintraege': erste, 'seiten': seiten, 'programme': programme}


def panel_von(graph):
    """The panel of a graph as the generator reads it. A panel whose sections name box schemas (ADR 047, generic path) is read as the resolver describes it:
    the element fields (steps, display, role, prio, short, note) come from the schema library, so a panel written with JSON only gets the same preset a
    hand-built one gets. The three voices carry their fields in the file (their builders write them) and are read as they are; a described panel with a
    finding stops the run, because a preset from a contradicting description would be wrong."""
    panel = json.load(open(os.path.join(PANEELE, f'{graph}.json')))
    if graph in LAUNCHKEY_GRAPHEN or not any('schema' in sek for sek in panel.get('sections', [])):
        return panel
    sys.path.insert(0, os.path.join(PANEELE, '..'))
    import element_fields as element_felder
    beschrieben, probleme = element_felder.beschreibe_generisch(panel, graph)
    if probleme:
        raise SystemExit(f'{graph}: the description from the box schemas has findings, run djk/tools/element_audit.py: ' + '; '.join(f'{c} {t}' for c, _s, _i, t in probleme[:3]))
    return beschrieben


def dateien_von(graph):
    """{model: preset dict} the generator makes for one graph."""
    panel = panel_von(graph)
    spaet = anfang_knoepfe(graph)
    programme = []
    for p in mit_spaeten(programme_von(panel, HAND_GESPERRT.get(graph, set()) | set(spaet)), panel, spaet):
        eintraege = [{'regler': f'Enc {i + 1}', 'knopf': k} for i, k in enumerate(p['dreh']) if k is not None]
        eintraege += [{'regler': f'Btn {i + 1}', 'knopf': k, 'stufen': n} for i, (k, n) in enumerate(p['wahl'])]
        programme.append({'name': p['name'], 'seite': p['seite'], 'eintraege': eintraege})
    seiten = {}
    for p in programme:
        seiten.setdefault(p['seite'], p['eintraege'])
    kopf = lambda modell: {'schema': 1, 'name': graph, 'modell': modell, 'art': 'instrument', 'graph': graph}
    dateien = {'lc3': {**kopf('lc3'), 'eintraege': programme[0]['eintraege'] if programme else [], 'seiten': seiten, 'programme': programme}}
    for modell in (PAD_GERAETE if graph in GRAPHEN else []):
        dateien[modell] = pads_von(dateien['lc3'], kopf(modell))
    return dateien


def ziel_von(modell, graph):
    return os.path.join(HIER, modell, f'{graph}.json')


def baue(graph):
    if graph in HAND_GEPFLEGT and os.path.exists(ziel_von('lc3', graph)):
        print(graph, 'hand-kept, not written')
        return
    dateien = dateien_von(graph)
    programme = dateien['lc3']['programme']
    for modell, preset in dateien.items():
        ziel = ziel_von(modell, graph)
        os.makedirs(os.path.dirname(ziel), exist_ok=True)
        text = json.dumps(preset, separators=(',', ':'))
        for feld in ('"eintraege":[{"regler":"Enc 1"', '"eintraege":[{"regler":"Pad 1"', '"seiten":', '"programme":', '{"name":'):
            text = text.replace(feld, '\n' + feld)
        with open(ziel, 'w') as f:
            f.write(text + '\n')
    print(graph, [(p['name'], p['seite'], sum(1 for e in p['eintraege'] if e['regler'].startswith('Enc')), sum(1 for e in p['eintraege'] if e['regler'].startswith('Btn'))) for p in programme])


def pruefe(graphen):
    """Compares the files with what the generator would write (parsed, so the line breaks do not count). A missing file is a difference too. Returns the number of differences."""
    abweichungen = 0
    for graph in graphen:
        if graph in HAND_GEPFLEGT:
            # the program order is a decision made by hand: only the file's own consistency is checked here (the test compares it with the panel)
            try:
                da = json.load(open(ziel_von('lc3', graph)))
                ok = da['eintraege'] == da['programme'][0]['eintraege'] and all(
                    l == next(p['eintraege'] for p in da['programme'] if p['seite'] == sk) for sk, l in da['seiten'].items())
            except (OSError, ValueError, KeyError, IndexError, StopIteration):
                da, ok = None, False
            if not ok:
                abweichungen += 1
                print(f'Abweichung: lc3/{graph}.json', 'fehlt' if da is None else 'eintraege/seiten passen nicht zu den Programmen')
            continue
        for modell, preset in dateien_von(graph).items():
            ziel = ziel_von(modell, graph)
            try:
                da = json.load(open(ziel))
            except (OSError, ValueError):
                da = None
            if da != preset:
                abweichungen += 1
                print(f'Abweichung: {modell}/{graph}.json', 'fehlt' if da is None else 'weicht vom Panel ab')
    return abweichungen


def bericht(graphen):
    """What the description would change in the files that are kept by hand (warning level, nothing is written): for every control the panel describes as
    a select (`display: select` or a switch) the button of the file must carry `stufen` = `steps` and the knob must not sit on an encoder; for every knob it
    describes as a knob (with or without `steps`) the knob must not sit on a button. Returns the lines."""
    zeilen = []
    for graph in graphen:
        if graph not in HAND_GEPFLEGT or not os.path.exists(ziel_von('lc3', graph)):
            continue
        panel = json.load(open(os.path.join(PANEELE, f'{graph}.json')))
        da = json.load(open(ziel_von('lc3', graph)))
        sperr = HAND_GESPERRT.get(graph, ())
        soll = {}
        for s in panel['sections']:
            for c in s['controls']:
                k, art = nr(c), art_von(c)
                if k is not None and art and k not in sperr:
                    soll[k] = art
        for p in da['programme']:
            for e in p['eintraege']:
                art = soll.get(e['knopf'])
                if not art:
                    continue
                taste = e['regler'].startswith('Btn')
                if art[0] == 'wahl' and not taste:
                    zeilen.append(f"{graph}: k{e['knopf']} is a select element ({art[1]} stages) on {e['regler']} of '{p['name']}'")
                elif art[0] == 'wahl' and e.get('stufen') != art[1]:
                    zeilen.append(f"{graph}: k{e['knopf']} on {e['regler']} of '{p['name']}' has stufen {e.get('stufen')}, the panel says {art[1]}")
                elif art[0] == 'dreh' and taste:
                    zeilen.append(f"{graph}: k{e['knopf']} is a knob on {e['regler']} of '{p['name']}'")
    return zeilen


def graph_von(name):
    """The graph of an instrument as a dict: the installed folder first, then the shipped demos and recipes; None where none is found."""
    for ordner, rel in ((GRAPH_ORDNER, name), (DEMOS, name), (DEMOS, 'recipes/' + name)):
        try:
            return json.load(open(os.path.join(ordner, rel + '.json')))
        except (OSError, ValueError):
            continue
    return None


def alle_instrumente():
    """Every panel in paneele/ of a Baukasten instrument graph (not an effect: its graph has a node 'eingang'), sorted. A panel whose graph is nowhere
    (the sample instruments) counts as an instrument."""
    aus = []
    for f in sorted(os.listdir(PANEELE)):
        if not f.endswith('.json'):
            continue
        g = f[:-5]
        try:
            panel = json.load(open(os.path.join(PANEELE, f)))
        except (OSError, ValueError):
            continue
        graph = graph_von(g)
        if (panel.get('geraet') or {}).get('art') != 'bk' or any(k.get('art') == 'eingang' for k in (graph or {}).get('knoten', [])):
            continue
        aus.append(g)
    return aus


def generische_effekte():
    """The effect panels in paneele/ that are described with JSON only (a section names a box schema, ADR 047). Their presets are NOT written to werk/ (an effect
    has no controller preset in the factory set, and a file there would be picked up by the live page); `--pruefe` generates them in memory so that a change of
    a schema or a panel that breaks the description is found, and the test pins the generated presets (tools/tests/daten/baue_seiten_fx-echo.json)."""
    aus = []
    instrumente = set(alle_instrumente())
    for f in sorted(os.listdir(PANEELE)):
        g = f[:-5]
        if not f.endswith('.json') or g in instrumente or g in LAUNCHKEY_GRAPHEN:
            continue
        try:
            panel = json.load(open(os.path.join(PANEELE, f)))
        except (OSError, ValueError):
            continue
        if (panel.get('geraet') or {}).get('art') == 'bk' and any('schema' in sek for sek in panel.get('sections', [])):
            aus.append(g)
    return aus


def pruefe_generische(graphen):
    """Generates the presets of the JSON-only effect panels in memory (nothing is written or compared with a file): a description with findings, a panel whose rules
    cannot be applied, is a difference. Returns the number of differences."""
    abweichungen = 0
    for graph in graphen:
        try:
            dateien_von(graph)
            launchkey_preset(graph, panel_von(graph), HAND_GESPERRT.get(graph, ()))
        except (SystemExit, ValueError, KeyError) as x:
            abweichungen += 1
            print(f'Abweichung: {graph} (generated in memory)', x)
    return abweichungen


if __name__ == '__main__':
    arg = sys.argv[1:]
    if arg[:1] == ['--launchkey']:
        for g in arg[1:] or LAUNCHKEY_GRAPHEN:
            baue_launchkey(g)
        sys.exit(0)
    if arg == ['--pruefe']:
        n = pruefe(alle_instrumente()) + pruefe_launchkey(sorted(set(alle_instrumente()) | set(LAUNCHKEY_GRAPHEN))) + pruefe_generische(generische_effekte())
        print('ohne Abweichung' if n == 0 else f'{n} Abweichung(en)')
        sys.exit(1 if n else 0)
    if arg == ['--bericht']:
        z = bericht(alle_instrumente())
        print('\n'.join(z) if z else 'hand-kept files agree with the element description')
        sys.exit(0)
    if arg == ['--fehlende']:
        todo = [g for g in alle_instrumente() if not os.path.exists(ziel_von('lc3', g))]
    elif arg == ['--alle']:
        todo = alle_instrumente()
    else:
        todo = arg or GRAPHEN
    for g in todo:
        baue(g)
