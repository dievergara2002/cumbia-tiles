"""Pruebas de las reglas de fichas (no necesitan Demucs ni Basic Pitch):  python -m pytest tests"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import cumbia_pipeline as cp  # noqa: E402

BEATS = [round(0.5 + 0.6 * i, 4) for i in range(200)]  # 100 BPM


def melody(seed=3, n=300):
    rng = np.random.default_rng(seed)
    ev, t, p = [], 0.5, 64
    for _ in range(n):
        step = rng.choice([0.15, 0.3, 0.3, 0.6, 1.2])
        p = int(np.clip(p + rng.integers(-5, 6), 52, 84))
        ev.append(dict(t=t + rng.normal(0, 0.01), end=t + step * rng.uniform(0.6, 1.0), p=float(p), a=float(rng.uniform(0.2, 1))))
        if rng.random() < 0.2:  # acorde
            ev.append(dict(t=t, end=t + step, p=float(p - 7), a=float(rng.uniform(0.2, 1))))
        t += step
    return ev


def check(notes, cfg):
    assert notes, "sin fichas"
    per_b, busy, last_single = {}, [-1.0] * 4, None
    bs = sorted({n["b"] for n in notes})
    for a, b in zip(bs, bs[1:]):
        assert b - a >= cfg["gap"] - 1e-6, f"fichas muy juntas {a}->{b}"
    for n in sorted(notes, key=lambda n: (n["b"], n["l"])):
        assert 0 <= n["l"] < 4
        assert abs(n["b"] / cfg["grid"] - round(n["b"] / cfg["grid"])) < 1e-6, "fuera de grilla"
        per_b[n["b"]] = per_b.get(n["b"], 0) + 1
        assert per_b[n["b"]] <= cfg["chord"], "acorde demasiado grande"
        assert n["b"] >= busy[n["l"]] - 1e-6, f"encimada en carril {n['l']} pulso {n['b']}"
        busy[n["l"]] = n["b"] + max(n["d"], 0.001)
        assert n["d"] == 0 or n["d"] >= cfg["hold"]


def test_reglas_por_dificultad():
    ev = melody()
    counts = []
    for cfg in cp.DIFFS:
        notes = cp.reduce_to_chart(ev, BEATS, cfg)
        check(notes, cfg)
        counts.append(len(notes))
    assert counts[0] < counts[1] < counts[2], counts


def test_no_repite_carril_en_notas_rapidas():
    notes = cp.reduce_to_chart(melody(7), BEATS, cp.DIFFS[2])
    singles = {}
    for n in notes:
        singles.setdefault(n["b"], []).append(n)
    seq = [v[0] for b, v in sorted(singles.items()) if len(v) == 1]
    fast_same = sum(1 for a, b in zip(seq, seq[1:]) if b["b"] - a["b"] < 1 and a["l"] == b["l"])
    assert fast_same / max(1, len(seq)) < 0.05


def test_to_beat_extrapola():
    assert abs(cp.to_beat(0.5, BEATS) - 0) < 1e-9
    assert abs(cp.to_beat(0.2, BEATS) + 0.5) < 1e-9
    assert abs(cp.to_beat(0.8, BEATS) - 0.5) < 1e-9


def test_pulsos_y_percusion_en_audio_sintetico(tmp_path):
    import soundfile as sf
    sr = 44100
    secs = 30
    y = np.zeros(sr * secs, dtype="float32")
    rng = np.random.default_rng(0)
    for k in range(int((secs - 1) / 0.3)):
        i0 = int((1 + k * 0.3) * sr)
        i = np.arange(int(0.08 * sr))
        env = np.exp(-i / (0.02 * sr))
        if k % 2 == 0:
            y[i0:i0 + len(i)] += 0.8 * env * np.sin(2 * np.pi * 60 * i / sr)
        else:
            y[i0:i0 + len(i)] += 0.2 * env * rng.uniform(-1, 1, len(i))
    w = tmp_path / "mix.wav"
    sf.write(str(w), np.stack([y, y], 1), sr)
    beats, bpm, dur = cp.tempo_map(w)
    assert abs(bpm - 100) < 3 or abs(bpm - 200) < 6, bpm
    ev = cp.onset_events(w, [(30, 150, 36.0), (180, 2500, 60.0)])
    assert len(ev) > 40
    chart = dict(format=1, kind="percusion", difficulty=1, tempo=dict(bpm=bpm, beats=beats),
                 notes=cp.reduce_to_chart(ev, beats, cp.DIFFS[1]))
    check(chart["notes"], cp.DIFFS[1])
    json.dumps(chart)


def test_nunca_mas_de_dos_dedos():
    n = lambda b, l, d=0.0: dict(b=float(b), l=l, d=float(d))
    out = cp.two_fingers([n(0, 0, 4), n(2, 2), n(2, 3), n(4, 1), n(4, 2), n(6, 1), n(6, 2)])
    assert [(x["b"], x["l"]) for x in out] == [(0, 0), (2, 2), (4, 1), (6, 1), (6, 2)]
