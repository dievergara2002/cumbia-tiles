"""
Cumbia Tiles: programa del PC para preparar temas.

Separa cada tema por instrumento, detecta los pulsos, transcribe las notas
y arma las fichas de las 3 dificultades para cada instrumento.

Uso (en la terminal, dentro de la carpeta tools, con el entorno activado):

    python cumbia_pipeline.py procesar "C:\\Musica\\Mi tema.mp3" --titulo "Mi tema" --artista "Grupo"
    python cumbia_pipeline.py fichas out\\mi-tema        (rehace solo las fichas, sin volver a separar)

Resultado en out\\<nombre-del-tema>\\:
    mix.mp3                     el tema completo
    stems\\teclado.mp3           teclado (piano + otros)
    stems\\percusion.mp3         bombo, timbales, caja (graves y medios de la batería)
    stems\\guiro.mp3             güiro (agudos de la batería)
    stems\\bajo.mp3
    stems\\resto.mp3             voz y guitarras: siempre suena
    charts\\<instrumento>_<0|1|2>.json   fichas: solo, teclado, percusion, bajo, guiro
    song.json                   datos del tema
Después, en la app: Administrar > Temas > Subir carpeta del PC > elige out\\<nombre-del-tema>.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
import unicodedata
from pathlib import Path

import numpy as np

LANES = 4
INSTRUMENTS = ["teclado", "percusion", "bajo", "guiro"]
KINDS = ["solo"] + INSTRUMENTS

# Reglas por dificultad (todo en pulsos: negra = 1)
#   grid: grilla a la que se ajustan las notas      gap: separación mínima entre fichas
#   chord: notas juntas máximo                       chord_on_beat: acordes solo en el pulso
#   hold: duración mínima para ficha larga           keep: se descarta el % más suave de las notas
DIFFS = [
    dict(name="Tranqui", grid=1.0, gap=1.0, chord=1, chord_on_beat=True, hold=2.0, keep=0.35),
    dict(name="Movida", grid=0.5, gap=0.5, chord=2, chord_on_beat=True, hold=1.0, keep=0.15),
    dict(name="Ultra villera", grid=0.25, gap=0.25, chord=2, chord_on_beat=False, hold=1.0, keep=0.0),
]


# ---------------------------------------------------------------- utilidades
def slugify(text: str) -> str:
    t = unicodedata.normalize("NFD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", t.lower()).strip("-")[:60] or "tema"


def need_ffmpeg() -> str:
    exe = shutil.which("ffmpeg")
    if not exe:
        sys.exit("Falta ffmpeg. Instálalo con:  winget install Gyan.FFmpeg   y abre una terminal nueva.")
    return exe


def to_mp3(src: Path, dst: Path, kbps: int = 128) -> None:
    dst.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([need_ffmpeg(), "-y", "-loglevel", "error", "-i", str(src), "-vn",
                    "-codec:a", "libmp3lame", "-b:a", f"{kbps}k", str(dst)], check=True)


def read_wav(path: Path):
    import soundfile as sf
    y, sr = sf.read(str(path), always_2d=True, dtype="float32")
    return y, sr


def write_wav(path: Path, y: np.ndarray, sr: int) -> None:
    import soundfile as sf
    path.parent.mkdir(parents=True, exist_ok=True)
    peak = float(np.max(np.abs(y))) if y.size else 0.0
    if peak > 0.99:
        y = y * (0.99 / peak)
    sf.write(str(path), y, sr)


# ---------------------------------------------------------------- 1. separar
def separate(song: Path, work: Path) -> dict[str, Path]:
    """Separa en 6 pistas con Demucs (htdemucs_6s): drums, bass, other, vocals, guitar, piano."""
    import demucs.separate
    print("1/4 Separando instrumentos con Demucs (tarda unos minutos la primera vez)…")
    demucs.separate.main(["-n", "htdemucs_6s", "-o", str(work), str(song)])
    folder = work / "htdemucs_6s" / song.stem
    stems = {p.stem: p for p in folder.glob("*.wav")}
    if len(stems) < 6:
        sys.exit(f"Demucs no generó las 6 pistas en {folder}")
    return stems


def build_stems(six: dict[str, Path], out: Path) -> dict[str, Path]:
    """Arma las pistas del juego a partir de las 6 de Demucs."""
    from scipy.signal import butter, sosfiltfilt
    print("2/4 Armando pistas del juego (teclado, percusión, güiro, bajo, resto)…")
    data = {k: read_wav(p) for k, p in six.items()}
    sr = data["drums"][1]
    n = max(len(y) for y, _ in data.values())
    pad = lambda y: np.pad(y, ((0, n - len(y)), (0, 0)))  # noqa: E731
    y = {k: pad(v[0]) for k, v in data.items()}
    lp = butter(4, 4500, "lowpass", fs=sr, output="sos")
    hp = butter(4, 5000, "highpass", fs=sr, output="sos")
    tracks = {
        "teclado": y["piano"] + y["other"],
        "percusion": sosfiltfilt(lp, y["drums"], axis=0),
        "guiro": sosfiltfilt(hp, y["drums"], axis=0),
        "bajo": y["bass"],
        "resto": y["vocals"] + y["guitar"],
    }
    wavs = {}
    for name, sig in tracks.items():
        w = out / "_wav" / f"{name}.wav"
        write_wav(w, sig.astype("float32"), sr)
        to_mp3(w, out / "stems" / f"{name}.mp3")
        wavs[name] = w
    return wavs


# ---------------------------------------------------------------- 2. pulsos
def tempo_map(mix_wav: Path) -> tuple[list[float], float, float]:
    """Devuelve (segundos de cada pulso, bpm, duración). Cubre el tema completo."""
    import librosa
    print("3/4 Detectando pulsos…")
    y, sr = librosa.load(str(mix_wav), sr=22050, mono=True)
    dur = len(y) / sr
    _, beats = librosa.beat.beat_track(y=y, sr=sr, units="time", tightness=100, trim=False)
    beats = [float(b) for b in np.atleast_1d(beats)]
    if len(beats) < 4:
        sys.exit("No se encontraron pulsos claros en el tema.")
    per = float(np.median(np.diff(beats)))
    while beats[0] - per > 0:
        beats.insert(0, beats[0] - per)
    while beats[-1] + per < dur + per:
        beats.append(beats[-1] + per)
    return [round(b, 4) for b in beats], round(60.0 / per, 2), dur


def to_beat(t, beats: list[float]):
    """Segundos → pulso, interpolando en la lista de pulsos (y extrapolando en los bordes)."""
    bt = np.asarray(beats)
    idx = np.arange(len(bt), dtype=float)
    t = np.asarray(t, dtype=float)
    b = np.interp(t, bt, idx)
    first, last = bt[1] - bt[0], bt[-1] - bt[-2]
    b = np.where(t < bt[0], (t - bt[0]) / first, b)
    b = np.where(t > bt[-1], len(bt) - 1 + (t - bt[-1]) / last, b)
    return b


# ---------------------------------------------------------------- 3. notas
def melodic_events(wav: Path, fmin: float | None = None, fmax: float | None = None) -> list[dict]:
    """Notas con Basic Pitch (Spotify): inicio, fin, altura MIDI y fuerza."""
    from basic_pitch.inference import predict
    _, _, notes = predict(str(wav), onset_threshold=0.5, frame_threshold=0.3,
                          minimum_note_length=90, minimum_frequency=fmin, maximum_frequency=fmax)
    return [dict(t=float(s), end=float(e), p=float(p), a=float(a)) for s, e, p, a, *_ in notes]


def onset_events(wav: Path, bands: list[tuple[float, float, float]]) -> list[dict]:
    """Golpes de percusión por bandas de frecuencia. bands = [(desde Hz, hasta Hz, altura ficticia)]."""
    import librosa
    from scipy.signal import butter, sosfiltfilt
    y, sr = librosa.load(str(wav), sr=22050, mono=True)
    out = []
    for lo, hi, pitch in bands:
        sos = butter(4, [max(lo, 20), min(hi, sr / 2 - 100)], "bandpass", fs=sr, output="sos")
        yb = sosfiltfilt(sos, y)
        env = librosa.onset.onset_strength(y=yb, sr=sr)
        frames = librosa.onset.onset_detect(onset_envelope=env, sr=sr, units="frames", backtrack=False)
        if not len(frames):
            continue
        ref = float(np.percentile(env[frames], 90)) or 1.0
        for f in frames:
            out.append(dict(t=float(librosa.frames_to_time(f, sr=sr)), end=None, p=pitch, a=float(env[f]) / ref))
    return sorted(out, key=lambda e: e["t"])


def instrument_events(kind: str, wav: Path) -> list[dict]:
    if kind == "teclado":
        return melodic_events(wav, fmin=150)
    if kind == "bajo":
        return melodic_events(wav, fmin=30, fmax=400)
    if kind == "percusion":
        # bombo a la izquierda, timbales y caja a la derecha
        return onset_events(wav, [(30, 150, 36.0), (180, 2500, 60.0)])
    if kind == "guiro":
        return onset_events(wav, [(5000, 10000, 72.0)])
    raise ValueError(kind)


# ---------------------------------------------------------------- 4. fichas
def reduce_to_chart(events: list[dict], beats: list[float], cfg: dict) -> list[dict]:
    """Convierte notas (en segundos) en fichas jugables de 4 carriles según la dificultad."""
    if not events:
        return []
    ev = [dict(e) for e in events]
    bs = to_beat([e["t"] for e in ev], beats)
    for e, b in zip(ev, bs):
        e["b"] = float(b)
        e["eb"] = float(to_beat(e["end"], beats)) if e.get("end") else e["b"]
    # 1. descartar las más suaves
    amps = np.array([e["a"] for e in ev])
    if cfg["keep"] > 0:
        cut = float(np.quantile(amps, cfg["keep"]))
        ev = [e for e in ev if e["a"] >= cut]
    # 2. ajustar a la grilla y agrupar por posición
    g = cfg["grid"]
    groups: dict[float, list[dict]] = {}
    for e in ev:
        qb = round(round(e["b"] / g) * g, 4)
        if qb < 0:
            continue
        groups.setdefault(qb, []).append(e)
    cols = []
    for qb in sorted(groups):
        es = sorted(groups[qb], key=lambda e: -e["a"])
        on_beat = abs(qb - round(qb)) < 1e-6
        allow = cfg["chord"] if (on_beat or not cfg["chord_on_beat"]) else 1
        pick = [es[0]]
        for e in es[1:]:
            if len(pick) >= allow:
                break
            if all(abs(e["p"] - q["p"]) >= 3 for q in pick):
                pick.append(e)
        cols.append(dict(b=qb, ev=pick, a=sum(e["a"] for e in pick)))
    # 3. separación mínima: si dos quedan muy juntas, gana la más fuerte
    kept: list[dict] = []
    for c in cols:
        if kept and c["b"] - kept[-1]["b"] < cfg["gap"] - 1e-6:
            if c["a"] > kept[-1]["a"] and (len(kept) < 2 or c["b"] - kept[-2]["b"] >= cfg["gap"] - 1e-6):
                kept[-1] = c
            continue
        kept.append(c)
    # 4. carriles: siguen la melodía (más agudo = más a la derecha) dentro de una ventana móvil
    notes: list[dict] = []
    busy = [-1.0] * LANES          # hasta qué pulso está ocupado cada carril (fichas largas)
    prev_lane, prev_b, prev_p = None, -9.0, None
    for i, c in enumerate(kept):
        win = [e["p"] for k in kept[max(0, i - 8): i + 1] for e in k["ev"]]
        lo, hi = min(win), max(win)
        nxt = kept[i + 1]["b"] if i + 1 < len(kept) else c["b"] + 8
        free = [l for l in range(LANES) if busy[l] <= c["b"] + 1e-6]
        if not free:
            continue
        evs = sorted(c["ev"], key=lambda e: e["p"])
        want = [int(round((e["p"] - lo) / (hi - lo) * (LANES - 1))) if hi > lo else 1 + (i % 2) for e in evs]
        lanes = []
        for w, e in zip(want, evs):
            options = [l for l in free if l not in lanes]
            if not options:
                break
            close = c["b"] - prev_b < 1.0 - 1e-6
            if close and prev_lane is not None and len(evs) == 1 and len(options) > 1:
                # nunca la misma ficha dos veces seguidas en el mismo carril si van rápido
                options = [l for l in options if l != prev_lane] or options
                if prev_p is not None and e["p"] != prev_p:
                    up = e["p"] > prev_p
                    side = [l for l in options if (l > prev_lane) == up]
                    options = side or options
            lane = min(options, key=lambda l: (abs(l - w), l))
            lanes.append(lane)
        for lane, e in zip(lanes, evs):
            d = 0.0
            if e.get("end"):
                d = round((e["eb"] - c["b"]) * 2) / 2
                limit = nxt - c["b"] - g if cfg["name"] == "Tranqui" else 8.0
                d = min(d, limit, 8.0)
                if d < cfg["hold"]:
                    d = 0.0
            notes.append(dict(b=c["b"], l=lane, d=d))
            busy[lane] = c["b"] + max(d, 0.001)
        if lanes:
            prev_lane, prev_b, prev_p = lanes[-1], c["b"], evs[-1]["p"]
    # return notes  (antes, sin límite de dedos)
    # return two_fingers(notes)  (antes, podía obligar a cruzar los dedos)
    return no_cross(two_fingers(notes))


def two_fingers(notes: list[dict]) -> list[dict]:
    """Nunca más de 2 dedos a la vez: una ficha larga ocupa un dedo hasta que termina."""
    out, busy = [], []
    for n in sorted(notes, key=lambda n: (n["b"], n["l"])):
        busy = [end for end in busy if end >= n["b"] - 1e-6]
        if len(busy) >= 2:
            continue
        busy.append(n["b"] + n["d"] if n["d"] > 0 else n["b"])
        out.append(n)
    return out


def no_cross(notes: list[dict]) -> list[dict]:
    """Nunca cruzar los dedos: con una larga en el carril 3 (l=2) no viene nada en el 4 mientras se mantiene ni
    hasta medio pulso después de soltarla (y lo mismo con el 2 y el 1). La ficha se corre a la otra mitad."""
    out: list[dict] = []
    for n in sorted(notes, key=lambda n: (n["b"], n["l"])):
        near = [h for h in out if h["d"] > 0 and h["b"] <= n["b"] + 1e-6 and n["b"] < h["b"] + h["d"] + 0.5]
        bad = lambda l: any((h["l"] == 1 and l == 0) or (h["l"] == 2 and l == 3) for h in near)
        if bad(n["l"]):
            busy = {h["l"] for h in out if n["b"] < h["b"] + max(h["d"], 0.001) - 1e-6}
            free = [l for l in range(LANES) if l not in busy and not bad(l)]
            if not free:
                continue
            last = out[-1]["l"]
            n = dict(n, l=min(free, key=lambda l: (l == last, abs(l - n["l"]))))
        out.append(n)
    return sorted(out, key=lambda n: (n["b"], n["l"]))


def solo_events(by_kind: dict[str, list[dict]], beats: list[float]) -> list[dict]:
    """Tema completo: la melodía del teclado manda; la percusión rellena donde el teclado calla."""
    mel = by_kind.get("teclado", [])
    perc = by_kind.get("percusion", [])
    mel_b = to_beat([e["t"] for e in mel], beats) if mel else np.array([])
    out = list(mel)
    for e in perc:
        b = float(to_beat(e["t"], beats))
        if not len(mel_b) or np.min(np.abs(mel_b - b)) > 1.0:
            out.append(dict(e, a=e["a"] * 0.8))
    return sorted(out, key=lambda e: e["t"])


def write_charts(out: Path, wavs: dict[str, Path], beats: list[float], bpm: float) -> None:
    print("4/4 Transcribiendo notas y armando fichas…")
    charts = out / "charts"
    charts.mkdir(parents=True, exist_ok=True)
    by_kind: dict[str, list[dict]] = {}
    for kind in INSTRUMENTS:
        if kind in wavs:
            print(f"    {kind}…")
            by_kind[kind] = instrument_events(kind, wavs[kind])
    by_kind["solo"] = solo_events(by_kind, beats)
    tempo = dict(bpm=bpm, beats=beats)
    for kind, events in by_kind.items():
        for d, cfg in enumerate(DIFFS):
            notes = reduce_to_chart(events, beats, cfg)
            chart = dict(format=1, kind=kind, difficulty=d, tempo=tempo, notes=notes)
            (charts / f"{kind}_{d}.json").write_text(json.dumps(chart, separators=(",", ":")), encoding="utf-8")
            print(f"    {kind} · {cfg['name']}: {len(notes)} fichas")


# ---------------------------------------------------------------- comandos
def cmd_procesar(a) -> None:
    src = Path(a.audio)
    if not src.exists():
        sys.exit(f"No existe {src}")
    title = a.titulo or src.stem
    out = Path(a.salida) / slugify(title)
    out.mkdir(parents=True, exist_ok=True)
    to_mp3(src, out / "mix.mp3", 192)
    mix_wav = out / "_wav" / "mix.wav"
    mix_wav.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run([need_ffmpeg(), "-y", "-loglevel", "error", "-i", str(src), "-ac", "2", "-ar", "44100", str(mix_wav)], check=True)
    six = separate(mix_wav, out / "_demucs")
    wavs = build_stems(six, out)
    beats, bpm, dur = tempo_map(mix_wav)
    (out / "song.json").write_text(json.dumps(dict(slug=out.name, title=title, artist=a.artista or "", bpm=bpm,
                                                   duration=round(dur, 2)), ensure_ascii=False, indent=2), encoding="utf-8")
    write_charts(out, wavs, beats, bpm)
    if not a.guardar_wav:
        shutil.rmtree(out / "_demucs", ignore_errors=True)
    print(f"\nListo: {out}\nSúbelo desde la app: Administrar > Temas > Subir carpeta del PC.")


def cmd_fichas(a) -> None:
    out = Path(a.carpeta)
    wav = out / "_wav"
    if not (wav / "mix.wav").exists():
        sys.exit("Esta carpeta no tiene las pistas en _wav. Vuelve a procesar el tema.")
    beats, bpm, _ = tempo_map(wav / "mix.wav")
    wavs = {k: wav / f"{k}.wav" for k in INSTRUMENTS if (wav / f"{k}.wav").exists()}
    write_charts(out, wavs, beats, bpm)


def main() -> None:
    ap = argparse.ArgumentParser(description="Prepara temas para Cumbia Tiles")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("procesar", help="separa, transcribe y arma fichas de un tema")
    p.add_argument("audio")
    p.add_argument("--titulo")
    p.add_argument("--artista")
    p.add_argument("--salida", default="out")
    p.add_argument("--guardar-wav", action="store_true", help="no borra las pistas intermedias de Demucs")
    p.set_defaults(fn=cmd_procesar)
    f = sub.add_parser("fichas", help="rehace solo las fichas de un tema ya procesado")
    f.add_argument("carpeta")
    f.set_defaults(fn=cmd_fichas)
    a = ap.parse_args()
    a.fn(a)


if __name__ == "__main__":
    main()
