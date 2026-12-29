"""Joins the recorded scenes, places the narration clips at their frames and writes the final video.

    python assemble.py            -> tutorial/out/Annota_Tutorial.mp4 + Annota_Tutorial.srt
    python assemble.py seg "Annota_Instance_Segmentation" "Annota - Instance segmentation"
"""
import glob, json, os, subprocess, sys, wave
import numpy as np

FF = os.environ.get("FFMPEG", "ffmpeg")
HERE = os.path.dirname(os.path.abspath(__file__))
NAME = sys.argv[1] if len(sys.argv) > 1 else ""
FINAL = sys.argv[2] if len(sys.argv) > 2 else "Annota_Tutorial"
TITLE = sys.argv[3] if len(sys.argv) > 3 else "Annota - Getting started"
OUT = os.path.join(HERE, "..", "out", NAME) if NAME else os.path.join(HERE, "..", "out")
SCN = os.path.join(OUT, "scenes")
FPS = 30
SR = 48000
TAIL_TRIM = 1.2  # the last card fades back to the app; cut that and fade to black instead
FADE = 1.0


def run(args):
    r = subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-y", *args], capture_output=True, text=True)
    if r.returncode:
        sys.exit(r.stderr)


def ts(t):
    ms = int(round(t * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


scenes = sorted(glob.glob(os.path.join(SCN, "s*.json")))
if not scenes:
    sys.exit("no scenes")
meta = [json.load(open(p)) for p in scenes]
work = os.path.join(OUT, "work")
os.makedirs(work, exist_ok=True)

# last scene: trim and fade to black
last = meta[-1]
last_frames = last["frames"] - int(TAIL_TRIM * FPS)
src_last = os.path.join(SCN, last["scene"] + ".mp4")
fixed_last = os.path.join(work, last["scene"] + "_end.mp4")
run(["-i", src_last, "-frames:v", str(last_frames), "-vf", f"fade=t=out:st={last_frames / FPS - FADE:.3f}:d={FADE}",
     "-c:v", "h264_amf", "-quality", "quality", "-rc", "cqp", "-qp_i", "16", "-qp_p", "18", "-qp_b", "20", "-pix_fmt", "yuv420p", fixed_last])
last["frames"] = last_frames

offsets, t = [], 0.0
for m in meta:
    offsets.append(t)
    t += m["frames"] / FPS
total = t

# video: concat without re-encoding
lst = os.path.join(work, "concat.txt")
with open(lst, "w") as f:
    for m in meta[:-1]:
        f.write(f"file '{os.path.join(SCN, m['scene'] + '.mp4').replace(os.sep, '/')}'\n")
    f.write(f"file '{fixed_last.replace(os.sep, '/')}'\n")
video = os.path.join(work, "video.mp4")
run(["-f", "concat", "-safe", "0", "-i", lst, "-c", "copy", video])

# narration track
audio = np.zeros(int((total + 1) * SR), dtype=np.float32)
for m, off in zip(meta, offsets):
    for c in m["clips"]:
        wav = c["file"][:-4] + ".wav"
        with wave.open(wav) as w:
            x = np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16).astype(np.float32) / 32768
        i = int(round((off + c["start"]) * SR))
        j = min(len(audio), i + len(x))
        audio[i:j] += x[: j - i]
audio = audio[: int(total * SR)]
fade = int(FADE * SR)
audio[-fade:] *= np.linspace(1, 0, fade)
raw = os.path.join(work, "voice.wav")
with wave.open(raw, "w") as w:
    w.setnchannels(1)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes((np.clip(audio, -1, 1) * 32767).astype(np.int16).tobytes())

# subtitles
srt = os.path.join(OUT, FINAL + ".srt")
n = 0
with open(srt, "w", encoding="utf-8") as f:
    for m, off in zip(meta, offsets):
        for c in m["captions"]:
            s, e = off + c["start"], min(off + c["end"], total)
            if e - s < 0.2:
                continue
            n += 1
            f.write(f"{n}\n{ts(s)} --> {ts(e)}\n{c['text']}\n\n")

# mux: voice gently compressed and loudness-normalised, stereo AAC; soft subtitle track as well
final = os.path.join(OUT, FINAL + ".mp4")
run(["-i", video, "-i", raw, "-i", srt,
     "-filter_complex", "[1:a]highpass=f=70,acompressor=threshold=-20dB:ratio=2.5:attack=8:release=120,loudnorm=I=-16:TP=-1.5:LRA=9,aresample=48000,pan=stereo|c0=c0|c1=c0[a]",
     "-map", "0:v", "-map", "[a]", "-map", "2:s", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-c:s", "mov_text",
     "-metadata:s:s:0", "language=eng", "-disposition:s:0", "0", "-metadata", f"title={TITLE}", "-movflags", "+faststart", "-shortest", final])
print(f"{final}  {total / 60:.1f} min, {n} subtitles")
