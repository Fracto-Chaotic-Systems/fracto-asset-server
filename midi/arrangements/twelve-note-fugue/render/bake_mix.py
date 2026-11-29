"""Write the v8 mix into the arranged MIDI, so a MIDI player reproduces what mix.py does.

usage: bake_mix.py IN.mid OUT.mid [--report]

The melodic notes, percussion strokes and timing are unchanged; only these change:

- Velocities (a note's own loudness):
  piano  + 14 + 5*dB(section) + 5 on the dotted-quarter pulse   (render_stems.py human())
  bass   +  4*dB(section)     + 6 on the dotted-quarter pulse
  organ  x 0.45 where it doubles a piano note at the same moment (-6.9 dB)
  hi-hat x 10^(-5/20): the hat bus sits 4-6 dB below the hand drums in the mix
  (Fracto's players scale loudness linearly with velocity, as mix.py's gains do.)
- Expression (CC11) per channel, every sixteenth when it changes:
  piano  0.5*dB(section) + dialogue swell
  organ  1.5*dB(section) (swell pedal + half on the whole mix) + dialogue swell
         - 2 dB while the piano sounds (mix.py's side-chain duck, up to ~4 dB there)
  bass, percussion  0.5*dB(section)
  The loudest point of each channel is expression 127; the channel volume (CC7)
  events, which are the composer's, are raised together to make up for it, as far
  as 127 allows (their ratios are kept).
- Pan (CC10): piano 51 (balance -0.2 in mix.py), organ 80 (+0.25); bass and drums centre.

Not representable in MIDI and left to the player: EQ, compression, the organ's drive and
rotary speaker, reverb rooms and mastering. The random humanising jitter in human() is
left out so the file stays deterministic.
"""
import math, os, struct, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from dyn import sec_db
from score import bar_tick, BAR, FAST_START, EIGHTH

PIANO, ORGAN, BASS, DRUMS = 0, 1, 2, 9
HATS = (42, 46)
STEP = 256          # sixteenth-note resolution for expression changes
DUCK_DB = -2.0
GP = {'piano': 2.5, 'organ': -2.5}
GO = {'piano': -1.5, 'organ': 3.5}


# ------------------------------------------------------------------ MIDI in/out (status explicit)
def read(path):
    d = open(path, 'rb').read()
    assert d[:4] == b'MThd'
    hlen = struct.unpack('>I', d[4:8])[0]
    fmt, ntr, div = struct.unpack('>HHH', d[8:14])
    pos = 8 + hlen
    tracks = []
    for _ in range(ntr):
        assert d[pos:pos + 4] == b'MTrk'
        ln = struct.unpack('>I', d[pos + 4:pos + 8])[0]
        t = d[pos + 8:pos + 8 + ln]
        pos += 8 + ln
        i = tick = 0
        rs = None
        ev = []

        def vlq():
            nonlocal i
            v = 0
            while True:
                b = t[i]; i += 1; v = (v << 7) | (b & 0x7f)
                if not b & 0x80:
                    return v
        while i < len(t):
            tick += vlq()
            b = t[i]
            if b == 0xff:
                start = i; i += 2; l = vlq(); i += l
                ev.append([tick, bytes(t[start:i])])
            elif b in (0xf0, 0xf7):
                start = i; i += 1; l = vlq(); i += l
                ev.append([tick, bytes(t[start:i])])
            else:
                if b & 0x80:
                    rs = b; i += 1
                n = 1 if rs & 0xf0 in (0xc0, 0xd0) else 2
                ev.append([tick, bytes([rs]) + bytes(t[i:i + n])]); i += n
        tracks.append(ev)
    return fmt, div, tracks


def write(path, fmt, div, tracks):
    def vlq(v):
        out = [v & 0x7f]
        v >>= 7
        while v:
            out.insert(0, (v & 0x7f) | 0x80); v >>= 7
        return bytes(out)
    chunks = []
    for ev in tracks:
        body = bytearray(); last = 0
        for tick, raw in ev:
            body += vlq(tick - last) + raw; last = tick
        chunks.append(b'MTrk' + struct.pack('>I', len(body)) + bytes(body))
    open(path, 'wb').write(b'MThd' + struct.pack('>IHHH', 6, fmt, len(tracks), div) + b''.join(chunks))


# ------------------------------------------------------------------ score positions
def bar_slot_exact(tick):
    if tick < BAR:
        return 1, tick / EIGHTH
    if tick < FAST_START:
        return 2, (tick - BAR) / EIGHTH
    return 3 + (tick - FAST_START) // BAR, ((tick - FAST_START) % BAR) / EIGHTH


def section_db(tick):
    b, s = bar_slot_exact(tick)
    return float(sec_db(b + s / 12.0)[0])


def note_slot(tick):
    """the eighth slot a note belongs to (onsets sit 0..~60 ticks late), as score.py"""
    b, s = bar_slot_exact(tick)
    return int(b), max(int(round((s * EIGHTH - 40) / EIGHTH)), 0)


def notes_of(ev, channel):
    """(on_tick, off_tick, key, index of the note-on event) for one channel"""
    on, out = {}, []
    for k, (tick, raw) in enumerate(ev):
        st = raw[0]
        if st & 0x0f != channel or st >= 0xf0:
            continue
        if st & 0xf0 == 0x90 and raw[2] > 0:
            on.setdefault(raw[1], []).append((tick, k))
        elif st & 0xf0 in (0x80, 0x90) and on.get(raw[1]):
            t0, k0 = on[raw[1]].pop(0)
            out.append((t0, tick, raw[1], k0))
    return out


def roles(piano, organ):
    """mix.py roles(): a bar's leader plays on 9+ of 12 eighths while the other plays on 1-7"""
    slots = {}
    for name, notes in (('piano', piano), ('organ', organ)):
        for t0, _, _, _ in notes:
            slots.setdefault((name, note_slot(t0)[0]), set()).add(note_slot(t0)[1])
    out = {}
    for b in range(3, 81):
        a = len(slots.get(('piano', b), ())); o = len(slots.get(('organ', b), ()))
        if a >= 9 and 0 < o <= 7:
            out[b] = 'piano'
        elif o >= 9 and 0 < a <= 7:
            out[b] = 'organ'
    return out


def dialogue_points(R):
    alt = {b for b in R if R.get(b - 1) not in (None, R[b]) or R.get(b + 1) not in (None, R[b])}
    ticks, p, o = [0.0], [0.0], [0.0]
    for b in range(3, 82):
        prev, cur = R.get(b - 1), R.get(b)
        # the hand-over happens on the pick-up notes into the bar
        for slot, r, bb in ((8.4, prev, b - 1), (9.6, cur, b)):
            k = 1.0 if bb in alt else 0.5
            ticks.append(bar_tick(b - 1) + slot * EIGHTH)
            p.append(k * GP.get(r, 0.0)); o.append(k * GO.get(r, 0.0))
    return np.array(ticks), np.array(p), np.array(o), alt


def bake(src, dst):
    fmt, div, tracks = read(src)
    by_channel = {}
    for ti, ev in enumerate(tracks):
        for tick, raw in ev:
            if 0x80 <= raw[0] < 0xf0:
                by_channel.setdefault(raw[0] & 0x0f, ti)
    tp, to, tb, td = (by_channel[c] for c in (PIANO, ORGAN, BASS, DRUMS))
    piano, organ = notes_of(tracks[tp], PIANO), notes_of(tracks[to], ORGAN)
    end = max(t for ev in tracks for t, _ in ev)
    report = {}

    # -- velocities
    def set_vel(ev, k, v):
        raw = ev[k][1]
        ev[k][1] = bytes([raw[0], raw[1], int(min(124 if v > raw[2] else 127, max(1, round(v))))])
    for t0, _, _, k in piano:
        b, s = note_slot(t0)
        v = tracks[tp][k][1][2] + 14 + 5 * section_db(t0) + (5 if s % 3 == 0 else 0)
        set_vel(tracks[tp], k, min(124, max(20, v)))
    for t0, _, _, k in notes_of(tracks[tb], BASS):
        b, s = note_slot(t0)
        v = tracks[tb][k][1][2] + 4 * section_db(t0) + (6 if s % 3 == 0 else 0)
        set_vel(tracks[tb], k, min(124, max(20, v)))
    piano_at = {}
    for t0, _, key, _ in piano:
        piano_at.setdefault(note_slot(t0), set()).add(key % 12)
    doubled = 0
    for t0, _, key, k in organ:
        if key % 12 in piano_at.get(note_slot(t0), ()):
            set_vel(tracks[to], k, tracks[to][k][1][2] * 0.45); doubled += 1
    report['organ notes doubling the piano (x0.45)'] = '%d of %d' % (doubled, len(organ))
    hats = 0
    for t0, _, key, k in notes_of(tracks[td], DRUMS):
        if key in HATS:
            set_vel(tracks[td], k, tracks[td][k][1][2] * 10 ** (-5 / 20)); hats += 1
    report['hi-hat strokes (-5 dB)'] = hats

    # -- expression curves (dB) sampled every sixteenth
    grid = np.arange(0, end + STEP, STEP, dtype=float)
    sec = np.array([section_db(int(t)) for t in grid])
    R = roles(piano, organ)
    pt, pp, po, alt = dialogue_points(R)
    dia_p, dia_o = np.interp(grid, pt, pp), np.interp(grid, pt, po)
    sounding = np.zeros(len(grid), bool)
    for t0, t1, _, _ in piano:
        sounding[(grid >= t0) & (grid < t1)] = True
    curves = {
        PIANO: 0.5 * sec + dia_p,
        ORGAN: 1.5 * sec + dia_o + np.where(sounding, DUCK_DB, 0.0),
        BASS: 0.5 * sec,
        DRUMS: 0.5 * sec,
    }
    report['piano leads bars'] = sorted(b for b, r in R.items() if r == 'piano')
    report['organ leads bars'] = sorted(b for b, r in R.items() if r == 'organ')

    for ch, curve in curves.items():
        ti = by_channel[ch]
        ev = tracks[ti]
        peak = float(curve.max())
        cc7 = [k for k, (_, raw) in enumerate(ev) if raw[0] == 0xb0 | ch and raw[1] == 7]
        top = max(ev[k][1][2] for k in cc7)
        # make up the expression's headroom on the composer's volume events, keeping their ratios
        scale = min(10 ** (peak / 40), 127 / top)
        for k in cc7:
            raw = ev[k][1]
            ev[k][1] = bytes([raw[0], 7, min(127, round(raw[2] * scale))])
        report['channel %d volume x%.3f (%+.1f dB; %+.1f dB short of the peak)' % (ch + 1, scale, 40 * math.log10(scale), 40 * math.log10(scale) - peak)] = ''
        values = np.clip(np.round(127 * 10 ** ((curve - peak) / 40)), 1, 127).astype(int)
        track_end = max(t for t, raw in ev if raw[:2] == b'\xff\x2f')
        inserted, last = [], None
        for t, v in zip(grid, values):
            if t >= track_end:
                break
            if v != last:
                inserted.append([int(t), bytes([0xb0 | ch, 11, int(v)])]); last = v
        report['channel %d expression changes' % (ch + 1)] = '%d (range %d-%d)' % (len(inserted), values.min(), values.max())
        # an expression change at a tick precedes notes starting there
        merged = sorted([(t, 0, i, raw) for i, (t, raw) in enumerate(inserted)] + [(t, 1, i, raw) for i, (t, raw) in enumerate(ev)],
                        key=lambda x: (x[0], x[1] if x[3][0] != 0xff or x[3][1] != 0x2f else 2, x[2]))
        tracks[ti] = [[t, raw] for t, _, _, raw in merged]

    # -- pan
    for ch, value in ((PIANO, 51), (ORGAN, 80)):
        for e in tracks[by_channel[ch]]:
            if e[1][0] == 0xb0 | ch and e[1][1] == 10:
                e[1] = bytes([e[1][0], 10, value])
    write(dst, fmt, div, tracks)
    return report


if __name__ == '__main__':
    r = bake(sys.argv[1], sys.argv[2])
    if '--report' in sys.argv:
        for k, v in r.items():
            print(k, v)
