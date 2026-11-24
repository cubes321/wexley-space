#!/usr/bin/env python
"""Render a voice-line set (public/voice/**/lines.json) to MP3 clips with Kokoro TTS.

    python scripts/render-voice.py public/voice/training/lines.json            # missing clips only
    python scripts/render-voice.py public/voice/training/lines.json --force    # every clip
    python scripts/render-voice.py public/voice/training/lines.json cut-now    # just these keys

lines.json holds {"voice": "kokoro:<voice>", "speed": <float>, "lines": {key: text}}; each clip is
written as <key>.mp3 beside it: leading and trailing silence trimmed, mono 24 kHz, 24 kbps, and
levelled with a fixed gain so speech averages about -26 dB, like the announcer's clips (the game
boosts and compresses voice lines on the assumption that they are recorded that quietly).

Needs FFmpeg on the PATH and a Python with the `kokoro` package; point TTS_PY at it if it is not
the one running this script (Kokoro runs on the CPU).
"""

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile

TTS_PY = os.environ.get("TTS_PY", r"C:/pinokio/api/Ultimate-TTS-Studio-SUP3R-Edition-Pinokio.git/app/tts_env/python.exe")
TARGET_MEAN_DB = -26.0

KOKORO = r"""
import sys, numpy as np, soundfile as sf
from kokoro import KPipeline
lines, voice, speed, out = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4]
p = KPipeline(lang_code=voice[0], device="cpu")
for line in open(lines, encoding="utf-8"):
    if "|" not in line:
        continue
    k, text = line.rstrip("\n").split("|", 1)
    audio = np.concatenate([np.asarray(x) for _, _, x in p(text, voice=voice, speed=speed)])
    sf.write(f"{out}/{k}.wav", audio, 24000)
    print(f"{k}\t{len(audio) / 24000:.2f} s", flush=True)
"""

TRIM = "silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.05,areverse,silenceremove=start_periods=1:start_threshold=-50dB:start_silence=0.08,areverse"


def mean_volume(path):
    r = subprocess.run(["ffmpeg", "-hide_banner", "-i", path, "-af", "volumedetect", "-f", "null", "-"], capture_output=True, text=True)
    m = re.search(r"mean_volume: (-?[\d.]+) dB", r.stderr)
    return float(m.group(1)) if m else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("lines")
    ap.add_argument("keys", nargs="*")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()
    out = os.path.dirname(os.path.abspath(a.lines))
    with open(a.lines, encoding="utf-8") as f:
        spec = json.load(f)
    voice = spec["voice"].split(":", 1)[1]
    speed = float(spec.get("speed", 1.0))
    lines = spec["lines"]
    keys = a.keys or [k for k in lines if a.force or not os.path.isfile(os.path.join(out, k + ".mp3"))]
    unknown = [k for k in keys if k not in lines]
    if unknown:
        sys.exit(f"no such line: {', '.join(unknown)}")
    if not keys:
        print("all clips present")
        return
    with tempfile.TemporaryDirectory() as tmp:
        script = os.path.join(tmp, "kokoro_render.py")
        with open(script, "w", encoding="utf-8") as f:
            f.write(KOKORO)
        todo = os.path.join(tmp, "lines.txt")
        with open(todo, "w", encoding="utf-8") as f:
            for k in keys:
                f.write(f"{k}|{lines[k]}\n")
        print(f"Kokoro {voice} x {len(keys)} lines")
        subprocess.run([TTS_PY, script, todo, voice, str(speed), tmp], check=True)
        for k in keys:
            wav = os.path.join(tmp, k + ".wav")
            trimmed = os.path.join(tmp, k + ".trim.wav")
            subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", wav, "-af", TRIM, trimmed], check=True)
            gain = TARGET_MEAN_DB - (mean_volume(trimmed) or TARGET_MEAN_DB)
            mp3 = os.path.join(out, k + ".mp3")
            subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", "-i", trimmed, "-af", f"volume={gain:.2f}dB", "-ac", "1", "-ar", "24000", "-b:a", "24k", mp3], check=True)
            print(f"  {k}.mp3  gain {gain:+.1f} dB  mean {mean_volume(mp3):.1f} dB")


if __name__ == "__main__":
    main()
