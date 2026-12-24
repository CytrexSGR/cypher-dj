"""The break renderer: `main(keys, out)` writes <out>/<key>_170.wav (48 kHz float32 stereo, 4 bars). Called by make_sounds.py."""
import numpy as np
import soundfile as sf
from scipy.signal import resample
import instruments as I
import mischen as M
from breaks import BREAKS, VEL

SR = I.SR
BPM = 170
L = int(round(16 * 60 / BPM * SR))        # 4 bars
STEP = L / 64
LEAD_S = 0.0025                           # the whole kit sits 2.5 ms behind the grid, so no pushed hit is cut off by a slice
LEAD = LEAD_S * SR
TARGET_LUFS = -13.5
L170 = L

# place of each instrument: (distance to left and right overhead in m, pan -1..1 in the overheads, level in OH, level to room)
PLACE = dict(kick=((1.35, 1.35), 0.0, 0.36, 0.95), snare=((1.0, 1.15), -0.1, 0.6, 1.0), rim=((1.0, 1.15), -0.1, 0.6, 0.8),
             hat=((0.8, 1.35), -0.5, 0.9, 0.5), ride=((1.35, 0.75), 0.5, 0.95, 0.45), crash=((1.2, 0.8), 0.35, 0.9, 0.6),
             tom=((1.25, 0.8), 0.35, 0.65, 0.9))
REF = dict(kick=0.7, snare=1.0, rim=0.26, hat=0.13, ride=0.18, crash=0.34, tom=0.65)


def ref_level(kit, inst):
    rng = np.random.default_rng(1)
    k = kit['snare' if inst == 'rim' else inst]
    x = k.sidestick(1.0, rng) if inst == 'rim' else k.hit(1.0, rng)
    return REF[inst] / np.abs(x).max()


def set_speed(vs):
    """A break with varispeed > 1 is played that much slower and lower and then sped up like a sampled record."""
    global L, STEP, LEAD
    L = int(round(16 * 60 / BPM * SR * vs))
    STEP = L / 64
    LEAD = LEAD_S * SR * vs


def events(b):
    """Every stroke with its time in samples (not yet wrapped), velocity and symbol."""
    rng = np.random.default_rng(b['seed'])
    f = b['feel']
    ph = rng.uniform(0, 6.28, 3)
    ev = []
    for inst, lane in b['lanes'].items():
        limb = {'kick': 0, 'snare': 1, 'rim': 1, 'tom': 1, 'crash': 2, 'ride': 2, 'hat': 2}[inst]
        for i, c in enumerate(lane):
            if c == '.':
                continue
            step, bar = i % 16, i // 16
            v = VEL[c]
            # slow wander of one limb, closing over the loop
            drift = f['drift'] * np.sin(2 * np.pi * (limb + 1) * i / 64 + ph[limb])
            back = inst in ('snare', 'rim') and c in 'Xx' and step in (4, 8, 12)
            if back:
                ms = f['back'] + rng.normal(0, 0.4)
            elif inst == 'snare' or inst == 'rim':
                ms = f['ghost'] + 0.4 * drift + rng.normal(0, f['sigma'])
            elif inst == 'kick':
                ms = f['kick'] + 0.4 * drift + rng.normal(0, f['sigma'] * 0.6) + (0 if step else -f['kick'] * 0.7)
            elif inst in ('hat', 'ride', 'crash'):
                ms = f['hat' if inst == 'hat' else 'ride'][step % 4] + drift + rng.normal(0, f['sigma'])
                if c in 'xob' and step % 4 == 0:
                    v *= 1.05
                if inst == 'hat' and c == 'g' and step % 2 == 1:
                    v *= 0.85
            else:
                ms = 4 + drift + rng.normal(0, f['sigma'])
            ms = max(ms, -(LEAD_S * 1000 - 0.4)) * b['varispeed']
            t = i * STEP + LEAD + ms / 1000 * SR
            v = float(np.clip(v * np.exp(rng.normal(0, 0.035 if back else 0.09)), 0.07, 1.0))
            e = dict(inst=inst, i=i, bar=bar, step=step, t=t, v=v, c=c, ms=ms)
            if c == 'd':
                ev.append({**e, 't': t - 0.030 * SR * (1 + rng.normal(0, 0.1)), 'v': v * 0.38, 'c': 'g', 'grace': True})
                ev.append(e)
            elif c == 'r':
                ev.append(e)
                ev.append({**e, 't': t + STEP * 0.5, 'v': min(1, v * 1.2), 'grace': True})
            else:
                ev.append(e)
    if b['stagger']:
        stagger(b, ev, rng)
    return ev


def stagger(b, ev, rng):
    """Fast snare figures played by two hands: the run grows towards its end, the weak hand strikes further out
    and duller, and the spacing is not exact."""
    soft = sorted((e for e in ev if e['inst'] == 'snare' and not (e['c'] in 'Xx' and e['step'] in (4, 8, 12))),
                  key=lambda e: e['t'])
    runs, cur = [], []
    for e in soft:
        if cur and e['t'] - cur[-1]['t'] > 1.3 * STEP:
            runs.append(cur)
            cur = []
        cur.append(e)
    runs.append(cur)
    for run in runs:
        if len(run) < 2:
            continue
        ramp = np.linspace(0.55, 1.12, len(run))
        for k, (e, g) in enumerate(zip(run, ramp)):
            weak = (len(run) - 1 - k) % 2 == 1
            e['v'] = float(np.clip(e['v'] * g * (0.72 if weak else 1.0), 0.07, 1.0))
            e['strike'] = float(np.clip(rng.normal(0.68 if weak else 0.34, 0.06), 0.1, 0.85))
            e['dull'] = float(rng.uniform(3200, 4500)) if weak else float(rng.uniform(6500, 9500))
            if k:
                e['t'] = max(e['t'] + rng.normal(0, 0.0028) * SR * b['varispeed'],
                             e['i'] * STEP + 0.0004 * SR * b['varispeed'])


def place(buf, x, t):
    n = len(buf)
    i = int(round(t)) % n
    while len(x):
        m = min(n - i, len(x))
        buf[i:i + m] += x[:m]
        x, i = x[m:], 0


def sources(b, ev):
    rng = np.random.default_rng(b['seed'] + 5000)
    src = {k: np.zeros(L) for k in PLACE}
    sends = {k: np.zeros(L) for k in ('echo',)}
    ref = {k: ref_level(b['kit'], k) for k in b['lanes']}
    hats = sorted((e for e in ev if e['inst'] == 'hat'), key=lambda e: e['t'])
    nxt = {id(e): (hats[(j + 1) % len(hats)]['t'] - e['t']) % L or L for j, e in enumerate(hats)}
    last_kick = -1e9
    for e in sorted(ev, key=lambda e: e['t']):
        inst, v, c = e['inst'], e['v'], e['c']
        kit = b['kit']
        if inst == 'snare':
            x = kit['snare'].hit(v, rng, rim=(c == 'X'), strike=e.get('strike'))
            dull = e.get('dull')
            if b['ghost'] and c in 'gqdr':
                dull = min(dull or 1e9, b['ghost']['lowpass'] * rng.uniform(0.8, 1.2))
                x = x * b['ghost']['gain']
            if dull:
                x = I.filt(x, 'lowpass', float(round(dull, -1)), 1)
        elif inst == 'rim':
            x = kit['snare'].sidestick(v, rng)
        elif inst == 'kick':
            double = e['t'] - last_kick < 2.5 * STEP
            x = kit['kick'].hit(v * (0.66 if double else 1.0), rng, damp=0.7 if double else 1.0)
            last_kick = e['t']
        elif inst == 'tom':
            x = kit['tom'].hit(v, rng)
        elif inst == 'hat':
            v = v ** 1.45                      # wider dynamics between accents and the strokes between
            if c in 'gq':
                v *= b['soft']
            if c == 'O':
                x = kit['hat'].hit(v, rng, decay=b['decay'].get('open', 1.0), edge=0.3)
            elif c == 'p':
                x = kit['hat'].hit(v * 0.85, rng, decay=0.12, edge=-0.6)
            else:
                x = kit['hat'].hit(v, rng, decay=float(np.clip(0.09 + 0.12 * v * v + rng.normal(0, 0.012), 0.065, 0.26)),
                                   edge=0.25 if c in 'Xx' else -0.2)
            # the hat closes (or is struck again) at the next hat stroke
            cut = int(nxt[id(e)])
            if cut < len(x):
                fall = np.exp(-np.arange(len(x) - cut) / (SR * 0.009))
                x = x.copy()
                x[cut:] *= fall
        elif inst == 'ride':
            v = v ** 1.25
            if c in 'gq':
                v *= b['soft']
            x = kit['ride'].hit(v, rng, bell=1.0 if c == 'b' else 0.0, decay=b['decay'].get('ride', 1.0))
            if c == 'b':
                x = x * 0.8
        else:
            x = kit['crash'].hit(v, rng)
        x = x * ref[inst] * b['level'].get(inst, 1.0)
        place(src[inst], x, e['t'])
        if (inst, e['bar'], e['step']) in b['throws'] and not e.get('grace'):
            place(sends['echo'], x, e['t'])
    return src, sends


def mics(b, src, sends):
    m = b['mix']
    lp = lambda x, f: M.pf(x, 'low', f, 2)
    hp = lambda x, f: M.pf(x, 'high', f, 2)
    # the snare wires answer the other drums: a faint rattle that follows the low drums
    drum = np.abs(src['kick']) + np.abs(src['tom']) + 0.4 * np.abs(src['snare'])
    env = np.maximum(M.pf(drum, 'low', 14, 1), 0)
    nz = np.random.default_rng(b['seed'] + 7).standard_normal(L)
    rattle = M.pf(M.pf(nz, 'high', 1800, 2), 'low', 7500, 2) * env * (b['rattle'] if m['snare'] else 0)
    src = dict(src, snare_rattle=rattle)
    for f, g, q in b['snare_eq']:
        src['snare'] = M.biquad_peak(src['snare'], f, g, q)
    xo = b['xo']
    close_k = (src['kick'] + 0.06 * lp(src['snare'], 900) + 0.05 * lp(src['tom'], 500)) * m['kick']
    close_s = (src['snare'] + src['rim'] + src['snare_rattle'] + 0.3 * src['tom'] + 0.10 * hp(src['hat'], 1500) + 0.07 * lp(src['kick'], 1400)) * m['snare']
    oh = np.zeros((2, L))
    room_send = np.zeros(L)
    for inst, (dist, pan, lvl, room) in PLACE.items():
        x = src[inst]
        if not np.any(x):
            continue
        ang = (pan + 1) * np.pi / 4
        low, high = M.split(x, xo)
        gains = [g * lvl * 1.25 / d for g, d in zip((np.cos(ang), np.sin(ang)), dist)]
        both = np.sqrt((gains[0] ** 2 + gains[1] ** 2) / 2)          # the body: one signal, no time difference
        low = np.roll(low, int(round(np.mean(dist) / 343 * SR))) * both
        for c in range(2):
            oh[c] += low + np.roll(high, int(round(dist[c] / 343 * SR))) * gains[c]
        room_send += x * room * b['room_send'].get(inst, 1.0)
    room_send += src['snare_rattle']
    low, high = M.split(src['snare_rattle'], xo)
    oh += np.stack([low + high, low + np.roll(high, 40)]) * 0.5
    oh = M.pf(oh, 'high', 140, 2) * m['oh']
    ir = M.room_ir(b['seed'] + 3, **b['room'])
    room = M.coherent(np.stack([M.cconv(room_send, ir[c]) for c in range(2)]), xo)
    crushed, gr_room = M.compressor(room, -28, 10, 2.5, 85, sc_hp=60)
    crushed *= np.sqrt((room ** 2).mean() / ((crushed ** 2).mean() + 1e-20))
    room = (room * (1 - m['crush']) + crushed * m['crush']) * m['room'] * 0.85
    bus = np.stack([close_k, close_k]) * 0.95 + np.stack([close_s * 0.93, close_s * 0.83]) * 0.85 + oh + room
    if b['echo']:
        d = b['echo']['steps'] * STEP / SR
        ec = M.echo(sends['echo'], d, b['echo']['feedback'])
        bus = bus + ec * b['echo']['level']
    if b['spring']:
        sp = M.spring_ir(b['seed'] + 4, b['spring']['seconds'])
        feed = sends['echo'] + src['rim'] * 0.6
        bus = bus + M.coherent(np.stack([M.cconv(feed, sp[c]) for c in range(2)]), xo) * b['spring']['level']
    if m.get('parallel'):
        flat, _ = M.compressor(bus, -26, 8, 4, 120, sc_hp=90)
        bus = bus + flat * m['parallel'] * np.sqrt((bus ** 2).mean() / ((flat ** 2).mean() + 1e-20))
    return bus


def master(b, bus, target):
    rng = np.random.default_rng(b['seed'] + 9000)
    x = M.pf(bus, 'high', b['hp'], 2 if b['hp'] < 100 else 4)
    for kind, f, g, q in b['eq']:
        x = M.biquad_peak(x, f, g, q) if kind == 'peak' else M.shelf(x, f, g, high=(kind == 'high'))
    c = b['comp']
    y, gr = M.compressor(x, c['thresh'], c['ratio'], c['attack'], c['release'], sc_hp=45)
    y *= np.abs(x).max() / (np.abs(y).max() + 1e-12)
    y = M.tape(y, rng, **b['tape'])
    if b['grit']:
        y = M.sampler_grit(y, **b['grit'])
    if b['hp'] > 100:
        y = M.pf(y, 'high', b['hp'], 4)
    if y.shape[1] != L170:
        y = resample(y, L170, axis=1)          # Fourier resampling is circular, so the loop stays closed
    y, drive = M.finish(y, target, width=b['width'])
    return y, gr, drive


def main(keys, out):
    for b in BREAKS:
        if keys and not any(b['key'].startswith(k) for k in keys):
            continue
        set_speed(b['varispeed'])
        ev = events(b)
        src, sends = sources(b, ev)
        y, _, _ = master(b, mics(b, src, sends), TARGET_LUFS)
        sf.write(f"{out}/{b['key']}_170.wav", y.T.astype('float32'), SR, subtype='FLOAT')
        print(b['key'], flush=True)
