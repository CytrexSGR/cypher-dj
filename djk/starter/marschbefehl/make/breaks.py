"""The eight breaks: who plays what (4 bars of 16 steps), how the limbs lean, which kit and which room.
X accent (snare: rimshot), x normal, o medium, g ghost, q barely, d drag (soft grace note before), r two 32nds,
O open hat, p pedal hat, b ride bell."""
import instruments as I

VEL = {'X': 1.0, 'x': 0.8, 'o': 0.55, 'g': 0.23, 'q': 0.13, 'd': 0.6, 'r': 0.42, 'O': 0.72, 'p': 0.5, 'b': 0.9}

# room defaults (seconds, metres)
ROOM = dict(rt60=0.34, dims=(4.6, 5.8, 2.9), damp=6500)


EQ = [('peak', 62, -3.5, 0.9), ('peak', 125, 2.0, 1.2), ('peak', 205, 1.5, 1.4), ('peak', 750, -3.5, 1.0),
      ('peak', 3200, 1.0, 0.8), ('high', 6500, -2.0, 0.7)]


def eq(**change):
    """EQ with single bands replaced (p750=-1.0) or added (add=[...])."""
    add = change.pop('add', [])
    return [(k, f, change.get('p%d' % f, g), q) for k, f, g, q in EQ] + add


def B(**k):
    base = dict(
        mix=dict(kick=0.9, snare=0.85, oh=1.0, room=0.75, crush=0.6, parallel=0.35),
        comp=dict(thresh=-19, ratio=3.0, attack=22, release=110),
        varispeed=1.0,
        tape=dict(drive=1.6, bias=0.09, head_hz=90, head_db=1.5, top_hz=13000, hiss_db=-66, emph_db=2.5),
        grit=None, hp=38, room=ROOM,
        feel=dict(kick=-1.5, back=0.0, ghost=7.0, hat=[0, 6, 1, 8], ride=[0, 5, 1, 7], sigma=2.0, drift=2.0),
        # xo: below this frequency overheads, room and spring are one signal (mono safety of the drum bodies)
        xo=1400, width=dict(mid_width=0.55, high_width=0.75), level={}, decay={}, room_send={}, soft=1.0,
        snare_eq=[], rattle=0.16, ghost=None, stagger=False,
        throws=[], echo=None, spring=None, eq=[('peak', 62, -3.5, 0.9), ('peak', 125, 2.0, 1.2), ('peak', 205, 1.5, 1.4), ('peak', 750, -3.5, 1.0), ('peak', 3200, 1.0, 0.8), ('high', 6500, -2.0, 0.7)])
    for key, v in k.items():
        base[key] = {**base[key], **v} if isinstance(base.get(key), dict) and isinstance(v, dict) else v
    return base


BREAKS = [
    B(key='01_nachtfahrt', title='Nachtfahrt', character='rolling jungle, ride, ghost carpet', seed=101,
      kit=dict(kick=I.Kick(11, f0=58, punch=2.7, decay=0.15, click=1.1),
               snare=I.Snare(12, f0=212, ring=0.095, wire_tau=0.13, crack=1.15),
               hat=I.hat(13, 1.0), ride=I.ride(14, 1.0, bell=0.10, length=0.8), crash=I.crash(15), tom=I.Tom(16, 128)),
      lanes=dict(
          kick='x.x.......xx.... x.x.......x..x.. x.x.......x..... ..xx......x..x..',
          snare='....X..g.g..X..g ....X..g.g.qX..g ....X..g.g..q.X. .x..X..g.g.dX.gx',
          ride='x.o.x.o.x.o.x.o. x.o.x.o.x.o.x.o. x.o.x.o.x.b.x.o. x.o.x.o.x.o.x...',
          hat='....p.......p... ....p.......p... ....p.......p... ....p.......p.O.',
          crash='................ ................ ..........o..... ................'),
      mix=dict(oh=0.9, room=0.6, crush=0.4, parallel=0.28), rattle=0.09,
      level=dict(ride=0.72, crash=0.7, hat=0.85), decay=dict(ride=0.6, open=0.7), soft=0.85,
      eq=eq(add=[('peak', 6800, -3.0, 0.9)]),
      grit=dict(rate=32000, bits=12, mix=0.7),
      comp=dict(thresh=-20, ratio=3.5, attack=18, release=95), varispeed=1.25,
      feel=dict(kick=-2, ghost=8, ride=[0, 5, 1, 9], sigma=2.0, drift=2.5)),

    B(key='02_sturzflug', title='Sturzflug', character='rolling jungle, 16th hats, tumbling snare', seed=202,
      kit=dict(kick=I.Kick(21, f0=62, punch=2.9, ptau=0.018, decay=0.12, click=1.3),
               snare=I.Snare(22, f0=232, ring=0.085, wire_tau=0.11, wire_lo=1700, wire_hi=9800, crack=1.0),
               hat=I.hat(23, 1.12, noise=0.9), ride=I.ride(24, 1.1, length=0.7), crash=I.crash(25, 1.1), tom=I.Tom(26, 145)),
      lanes=dict(
          kick='x......x..x..... x.x......xx..... x......x..x..... x.x.......x..x..',
          snare='....X..g.o..X.g. .g..X..g.g..X..g ....X..g.o..X.g. ....X.go.x.oX.rr',
          hat='xgogxgogxgOgxgog xgogxgogxgOgxgog xgogxgogxgOgxgxg xgogxgogo.O.x.O.'),
      mix=dict(oh=0.95, room=0.7, crush=0.55),
      stagger=True, snare_eq=[(3300, -2.5, 0.8)], eq=eq(p3200=0.0),
      grit=dict(rate=30000, bits=12, mix=0.8),
      comp=dict(thresh=-20, ratio=3.5, attack=16, release=85), varispeed=1.25,
      tape=dict(drive=1.8),
      feel=dict(kick=-2.5, ghost=6, hat=[0, 7, 1, 9], sigma=2.2, drift=2.0)),

    B(key='03_stahlwerk', title='Stahlwerk', character='hard techstep two-step, rimshot, saturated', seed=303,
      kit=dict(kick=I.Kick(31, f0=50, punch=3.3, ptau=0.026, decay=0.2, click=1.4, drive=2.2),
               snare=I.Snare(32, f0=188, ring=0.12, wire_tau=0.14, body=1.2, crack=1.3, wire=1.1),
               hat=I.hat(33, 0.85, noise=0.6), ride=I.ride(34, 0.85, bell=0.2), crash=I.crash(35, 0.85), tom=I.Tom(36, 98)),
      lanes=dict(
          kick='x.........x..... x.........xx.... x.........x..... x.x.......x..x..',
          snare='....X..q.g..X.g. ....X..q.g..X..g ....X..q.g..X.g. ....X..g..r.X.dX',
          hat='x.o.x.o.x.o.x.o. x.o.x.o.x.o.x.oo x.o.x.o.x.o.x.o. x.o.x.o.x.o.x.O.'),
      mix=dict(kick=0.82, snare=1.0, oh=0.85, room=0.7, crush=0.6, parallel=0.28),
      eq=eq(add=[('peak', 88, -2.5, 1.1)]),
      room=dict(rt60=0.3, dims=(3.6, 4.2, 2.6), damp=5200),
      comp=dict(thresh=-20, ratio=3.2, attack=24, release=105), varispeed=1.12,
      tape=dict(drive=2.2, bias=0.13, head_hz=80, head_db=1.0, top_hz=12000),
      feel=dict(kick=-1.5, ghost=4, hat=[0, 3, 0, 4], sigma=1.3, drift=1.2)),

    B(key='04_abriss', title='Abriss', character='hard techstep march, ride bell, tom fill', seed=404,
      kit=dict(kick=I.Kick(41, f0=53, punch=3.0, ptau=0.024, decay=0.17, click=1.6, drive=2.4),
               snare=I.Snare(42, f0=182, ring=0.14, wire_tau=0.13, body=1.75, crack=1.15, shell=0.4),
               hat=I.hat(43, 0.92), ride=I.ride(44, 1.1, bell=0.2, length=0.55), crash=I.crash(45, 0.9), tom=I.Tom(46, 92)),
      lanes=dict(
          kick='x..x......x..... x..x......x..x.. x..x......x..... x..x......x.....',
          snare='....X.......X..g ....X....g..X... ....X.......X..g ....X..g....XgXX',
          ride='b...b...b...b... b...b...b...b... b...b...b...b... b...b...........',
          hat='..o...o...o...o. ..o...o...o...o. ..o...o...o...O. ..o...o.........',
          tom='................ ................ ................ ........xx.o....'),
      mix=dict(kick=0.95, snare=1.05, oh=0.8, room=0.75, crush=0.65), level=dict(ride=0.85),
      snare_eq=[(235, 0.5, 1.0), (520, 4.5, 0.8), (1050, -0.5, 1.6)], eq=eq(p750=1.0, p3200=3.0, p6500=2.0),
      room=dict(rt60=0.38, dims=(5.0, 4.4, 2.5), damp=5000),
      comp=dict(thresh=-21, ratio=4, attack=20, release=120), varispeed=1.12,
      tape=dict(drive=2.3, bias=0.15, head_hz=85, head_db=2.0, top_hz=11500),
      feel=dict(kick=-1.5, ghost=5, hat=[0, 2, 2, 3], ride=[0, 0, 0, 0], sigma=1.2, drift=1.0)),

    B(key='05_kellerfunk', title='Kellerfunk', character='dry funk: two-step with a hole in the hats, few dark ghosts', seed=1505,
      kit=dict(kick=I.Kick(151, f0=58, punch=2.1, decay=0.14, click=0.7, knock=1.1, drive=2.0),
               snare=I.Snare(152, f0=204, ring=0.06, wire_tau=0.12, wire_hi=9000, body=0.85, wire=1.1, crack=0.85, shell=0.35),
               hat=I.hat(153, 0.95, noise=0.5), ride=I.ride(154), crash=I.crash(155), tom=I.Tom(156, 128)),
      lanes=dict(
          kick='x.x.......xx.... x.x......x...... x.x.......x..x.. ..xx......x.....',
          snare='....X..g....X..g ....X..g.g..X... ....X.......X.g. ....X..g.x..X.go',
          hat='x.o.x.ogx.o.x.O. x.o.x.o.x.ogx.o. x.o.x.ogx.o.x.O. x.ogx.o.x...o.O.'),
      mix=dict(kick=0.9, snare=1.0, oh=0.8, room=0.55, crush=0.45, parallel=0.3), rattle=0.1,
      room=dict(rt60=0.24, dims=(3.0, 3.6, 2.5), damp=4500),
      eq=eq(p3200=-3.0, p6500=-4.0),
      ghost=dict(lowpass=4200, gain=0.72), stagger=True, soft=0.85, decay=dict(open=0.7),
      comp=dict(thresh=-21, ratio=3, attack=9, release=90), varispeed=1.2,
      tape=dict(drive=2.1, head_hz=90, head_db=1.0, top_hz=12500),
      grit=dict(rate=40000, bits=12, mix=0.5),
      feel=dict(kick=-1, ghost=8, hat=[0, 9, 1, 11], sigma=2.2, drift=2.5)),

    B(key='06_talsohle', title='Talsohle', character='half tempo, snare on three, room to breathe', seed=606,
      kit=dict(kick=I.Kick(61, f0=47, punch=2.6, ptau=0.028, decay=0.16, click=1.3, drive=1.6),
               snare=I.Snare(62, f0=166, ring=0.17, wire_tau=0.2, body=1.25, crack=1.0),
               hat=I.hat(63, 0.88), ride=I.ride(64, 0.9, length=0.6), crash=I.crash(65, 0.85), tom=I.Tom(66, 86)),
      lanes=dict(
          kick='x.........x..... x......x..x..... x.........x..... x.x....x........',
          snare='..q....g X..q..g. ..q....g X....qg. ..q....g X..q..g. ..q....g X..g.gdg',
          ride='x...o...x...o... x...o...x...o... x...o...x...o... x...o...x...o...',
          hat='..g...g...g...g. ..g...g...g...g. ..g...g...g...g. ..g...g...g...O.',
          tom='................ ................ ................ .............o..'),
      mix=dict(kick=0.95, snare=1.0, oh=0.85, room=0.85, crush=0.4, parallel=0.3),
      room_send=dict(kick=1.8), eq=eq(p750=-1.5),
      room=dict(rt60=0.46, dims=(6.4, 7.8, 3.6), damp=4800),
      comp=dict(thresh=-22, ratio=4, attack=14, release=170), varispeed=1.0,
      tape=dict(drive=2.0, head_hz=60, head_db=2.5, top_hz=13000),
      feel=dict(kick=-1, back=1.0, ghost=7, ride=[0, 6, 3, 9], hat=[0, 6, 4, 9], sigma=2.4, drift=3.0)),

    B(key='07_silberdraht', title='Silberdraht', character='ride-led jungle break, light snare, open top', seed=1707,
      kit=dict(kick=I.Kick(171, f0=57, punch=2.6, decay=0.14, click=1.0),
               snare=I.Snare(172, f0=224, ring=0.08, wire_tau=0.11, wire_hi=9500, body=1.15, crack=1.05),
               hat=I.hat(173, 1.0, noise=0.5), ride=I.ride(174, 1.05, bell=0.18, length=0.6), crash=I.crash(175), tom=I.Tom(176, 130)),
      lanes=dict(
          kick='x.x.......x..... ..x.......xx.... x.x.......x..... x.x....x..x.....',
          snare='....X..g.g..X..g .g..X..g....X.g. ....X..g.g..X..g ....X..g.x.gX.x.',
          ride='x.g.o.g.x.g.o.gg x.g.o.g.x.g.b.g. x.g.o.g.x.g.o.gg x.g.b.o.b.g.o...',
          hat='..p...p...p...p. ..p...p...p...p. ..p...p...p...p. ..p...p...p.O.O.'),
      mix=dict(kick=0.9, snare=0.9, oh=0.9, room=0.55, crush=0.4, parallel=0.3), rattle=0.09,
      level=dict(ride=1.0, hat=0.95), decay=dict(ride=0.65, open=0.7), soft=0.8, stagger=True,
      ghost=dict(lowpass=5500, gain=0.85),
      room=dict(rt60=0.28), eq=eq(add=[('peak', 7500, -1.5, 1.0)]),
      comp=dict(thresh=-20, ratio=3, attack=16, release=90), varispeed=1.2,
      grit=dict(rate=34000, bits=12, mix=0.6),
      feel=dict(kick=-1.5, ghost=6, hat=[0, 3, 0, 4], ride=[0, 6, 1, 8], sigma=2.0, drift=2.0)),

    B(key='07b_silberdraht_aufsatz', title='Silberdraht Aufsatz', character='hats and ride only, to lay on top', seed=707,
      kit=dict(kick=I.Kick(71), snare=I.Snare(72), hat=I.hat(73, 1.08), ride=I.ride(74, 1.15, bell=0.22, length=0.75),
               crash=I.crash(75, 1.2), tom=I.Tom(76)),
      lanes=dict(
          ride='x.ogx.o.x.ogx.o. x.ogx.o.x.ogb.o. x.ogx.o.x.ogx.o. x.ogb.o.b.ogb...',
          hat='.g..pg.g.g..pg.g .g..pg.g.g..pgqg .g..pg.g.g..pg.g .g..pg.g.gogOgOp'),
      mix=dict(kick=0, snare=0, oh=1.0, room=0.4, crush=0.3, parallel=0.15),
      width=dict(mid_width=0.4, high_width=0.4), soft=0.6, decay=dict(ride=0.6, open=0.7),
      eq=eq(add=[('peak', 7800, -6.0, 0.9), ('peak', 3000, 2.0, 0.8), ('high', 9500, -3.0, 0.7)]),
      room=dict(rt60=0.3),
      comp=dict(thresh=-17, ratio=2.5, attack=20, release=90), varispeed=1.1,
      tape=dict(drive=1.5, head_db=0.0, top_hz=12000, emph_db=2.0),
      hp=320, feel=dict(ghost=6, hat=[0, 8, 1, 10], ride=[0, 6, 0, 8], sigma=2.0, drift=2.0)),

    B(key='08_hallraum', title='Hallraum', character='dub break, sidestick, spring and played echoes', seed=808,
      kit=dict(kick=I.Kick(81, f0=48, punch=2.4, ptau=0.028, decay=0.19, click=1.1),
               snare=I.Snare(82, f0=184, ring=0.13, wire_tau=0.15, crack=0.9),
               hat=I.hat(83, 0.82, noise=0.6), ride=I.ride(84, 0.9), crash=I.crash(85, 0.8), tom=I.Tom(86, 105)),
      lanes=dict(
          kick='x.........x..... x.........x..x.. x.........x..... x......x..x.....',
          rim='....x........... ....x.......x... ....x........... ....x.....o..o..',
          snare='............X... ..............g. ............X..g ............X.X.',
          hat='x.o.x.o.x.o.x.o. x.o.x.o.x.o.x.g. x.o.x.o.x.o.x.o. x.o.x.o.x.......',
          tom='................ ................ ................ ........o.......'),
      throws=[('snare', 0, 12), ('rim', 1, 4), ('snare', 2, 12), ('rim', 3, 13), ('snare', 3, 14), ('tom', 3, 8)],
      echo=dict(steps=3, feedback=0.5, level=0.42), spring=dict(level=0.25, seconds=1.5),
      mix=dict(kick=0.95, snare=0.9, oh=0.9, room=0.6, crush=0.45), level=dict(rim=0.75),
      room=dict(rt60=0.4, damp=4800),
      comp=dict(thresh=-21, ratio=3, attack=20, release=160), varispeed=1.0,
      tape=dict(drive=2.0, bias=0.12, head_hz=60, head_db=2.5, top_hz=11500, hiss_db=-64, wow=2.0),
      eq=[('peak', 62, -3.5, 0.9), ('peak', 125, 3.0, 1.2), ('peak', 1100, -4.0, 1.0), ('high', 6500, -1.0, 0.7)],
      feel=dict(kick=-1, back=1.0, ghost=7, hat=[0, 9, 4, 12], sigma=2.2, drift=3.0)),
]

for _b in BREAKS:
    _b['lanes'] = {k: v.replace(' ', '') for k, v in _b['lanes'].items()}
