"""Record the hands-free check-in's Nepali phrases with Piper (speaker 6).

Run this after changing any Nepali text in frontend/js/voice-phrases.js:

    python3 -m venv .venv-tts
    .venv-tts/bin/pip install "piper-tts>=1.3"
    .venv-tts/bin/python -m piper.download_voices ne_NP-google-medium --download-dir tools/piper_voices
    .venv-tts/bin/python tools/generate_voice_prompts.py

Needs ffmpeg for the small MP3 files (brew install ffmpeg / apt install ffmpeg).
Piper runs locally: no API key, nothing is sent anywhere. Piper itself is GPL-3.0; it is only a
tool here, and only the audio it produces ships with the app. The voice was trained on Google's
Nepali speech data (OpenSLR 43, CC BY-SA 4.0), so the recordings are shared under CC BY-SA 4.0.
"""
import hashlib, json, re, shutil, subprocess, sys, tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PHRASES = ROOT / "frontend" / "js" / "voice-phrases.js"
OUT = ROOT / "frontend" / "audio" / "ne"
MODEL = ROOT / "tools" / "piper_voices" / "ne_NP-google-medium.onnx"
SPEAKER = 6          # chosen by the team from the 18 speakers
LENGTH_SCALE = 1.1   # a little slower than normal, easier for tired or low-vision listeners


def load_phrases():
    text = PHRASES.read_text(encoding="utf-8")
    body = text[text.index("window.VOICE_PHRASES =") + len("window.VOICE_PHRASES ="):text.rindex("};") + 1]
    return json.loads(body)


def fingerprint(s):
    return hashlib.sha1(s.encode("utf-8")).hexdigest()[:12]


def main():
    if not MODEL.exists():
        sys.exit(f"Voice model not found at {MODEL}. Download it first (see the top of this file).")
    if not shutil.which("ffmpeg"):
        sys.exit("ffmpeg is needed to make the MP3 files.")
    phrases = load_phrases()
    OUT.mkdir(parents=True, exist_ok=True)
    manifest_path = OUT / "manifest.json"
    old = json.loads(manifest_path.read_text()) if manifest_path.exists() else {}
    manifest = {"voice": "ne_NP-google-medium", "speaker": SPEAKER, "lengthScale": LENGTH_SCALE, "phrases": {}}
    made = 0
    for key, p in phrases.items():
        fp = fingerprint(p["ne"])
        mp3 = OUT / f"{key}.mp3"
        manifest["phrases"][key] = fp
        if mp3.exists() and old.get("phrases", {}).get(key) == fp and old.get("speaker") == SPEAKER:
            continue  # unchanged
        with tempfile.TemporaryDirectory() as tmp:
            wav = Path(tmp) / "p.wav"
            subprocess.run([sys.executable, "-m", "piper", "-m", str(MODEL), "-s", str(SPEAKER),
                            "--length-scale", str(LENGTH_SCALE), "-f", str(wav)],
                           input=p["ne"].encode("utf-8"), check=True, capture_output=True)
            subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-codec:a", "libmp3lame",
                            "-b:a", "48k", "-ac", "1", str(mp3)], check=True)
        made += 1
    for stale in OUT.glob("*.mp3"):
        if stale.stem not in phrases:
            stale.unlink()
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{len(phrases)} phrases, {made} recorded, the rest unchanged. Files in {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
