"""Narration clip: tts.py TEXT OUT.mp3 META.json VOICE RATE -> mp3, 48 kHz wav next to it, and word timings."""
import asyncio, json, os, subprocess, sys, wave
import edge_tts

FF = os.environ.get("FFMPEG", "ffmpeg")

async def main(text, mp3, meta, voice, rate):
    for attempt in range(4):
        try:
            words = []
            c = edge_tts.Communicate(text, voice, rate=rate, boundary="WordBoundary")
            with open(mp3, "wb") as f:
                async for ch in c.stream():
                    if ch["type"] == "audio":
                        f.write(ch["data"])
                    elif ch["type"] == "WordBoundary":
                        words.append([ch["offset"] / 1e7, ch["duration"] / 1e7, ch["text"]])
            break
        except Exception as e:  # network hiccups
            if attempt == 3:
                raise
            await asyncio.sleep(2)
    wav = mp3[:-4] + ".wav"
    subprocess.run([FF, "-hide_banner", "-loglevel", "error", "-y", "-i", mp3, "-ar", "48000", "-ac", "1", wav], check=True)
    with wave.open(wav) as w:
        dur = w.getnframes() / w.getframerate()
    json.dump({"dur": dur, "wav": wav, "words": words}, open(meta, "w"))

asyncio.run(main(*sys.argv[1:6]))
