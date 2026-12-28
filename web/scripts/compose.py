"""Builds the demo video from the recordings of scripts/film.ts.

python3 scripts/compose.py <film dir> <out.mp4>

Each scene: the phone recording on the right, what happens on the left, on a
1920x1080 frame. Title cards open and close the video. Long waits for the
network are played faster so no scene drags. A synthetic voice (Kokoro, an
open text-to-speech model) explains each step; the last card says so.
"""
import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

W, H = 1920, 1080
BLUE = (11, 79, 168)
NAVY = (8, 33, 74)
WHITE = (255, 255, 255)
SOFT = (196, 214, 240)
YELLOW = (255, 214, 64)
PHONE_H = 960  # the phone's screen height on the frame
PHONE_W = round(PHONE_H * 390 / 844)
PHONE_X = W - 200 - PHONE_W
PHONE_Y = (H - PHONE_H) // 2
LONGEST = 13.0  # seconds a scene may last on screen
CARD = 5.5
RATE = 48000

# What a person would say over each part, in order: two cards, the scenes of
# film.ts, then the last card.
OPENING = [
    "This is ChanjoSure. Know the vaccine is there before you travel, or get your transport back.",
    "In South Kivu, in the Democratic Republic of Congo, mothers often travel to a health centre, "
    "only to hear that the vaccine is out of stock. In a survey of four hundred and twenty-three children "
    "in the Nyantende health zone, a vaccine stockout was the most cited reason for missing vaccination.",
]
SCENES = [
    "ChanjoSure lets a clinic say which vaccines it has today. If that promise turns out wrong, "
    "the family's transport is paid back.",
    "First, a donor opens a program. Here it's an organisation, so it can show its public website. "
    "Nothing personal is ever published.",
    "The refund money is locked in a Soroban smart contract on Stellar. The donor approves clinics "
    "and mobile money agents. For this demo, one tap creates trial members, so we can play every role.",
    "Each morning, the clinic clerk announces the vaccines of the day. If there is no news for "
    "twenty-four hours, the promise lapses on its own.",
    "A caregiver doesn't need an account. She picks her clinic, says how many children need a vaccine, "
    "and takes one free slip for the whole family. No name, no phone number.",
    "At the clinic, BCG turns out to be missing. The clerk types the code from her slip, "
    "marks the missing vaccine, and the refund opens.",
    "Her phone shows it right away: she has seven days to collect her transport money.",
    "She goes to an approved mobile money agent. The agent types her code and pays her fare, "
    "and the contract pays the agent back, once per trip.",
    "The donor sees every promise that was kept or broken, and every payment.",
    "And each step is a public transaction on the Stellar test network, so anyone can check it.",
]
CLOSING = (
    "Try it yourself: open a trial program and play every role in five minutes. "
    "ChanjoSure is open source, and runs on the Stellar testnet with test money."
)
_voice = None


def speak(text: str, path: Path) -> float:
    """Writes the narration for one part and returns its length in seconds."""
    global _voice
    if os.environ.get("FAKE_VOICE"):  # local runs, without the model
        seconds = len(text) / 15
        run("-f", "lavfi", "-t", f"{seconds:.2f}", "-i", f"sine=frequency=220:sample_rate={RATE}", "-ac", "2", str(path))
        return seconds
    import numpy as np
    import soundfile as sf
    from kokoro import KPipeline

    _voice = _voice or KPipeline(lang_code="a")
    audio = np.concatenate([chunk for _, _, chunk in _voice(text, voice="af_heart", speed=1.0)])
    raw = path.with_suffix(".raw.wav")
    sf.write(raw, audio, 24000)
    run("-i", str(raw), "-ar", str(RATE), "-ac", "2", str(path))
    return len(audio) / 24000


def font(weight: str, size: int) -> ImageFont.FreeTypeFont:
    path = subprocess.run(["fc-match", "-f", "%{file}", f"Inter:{weight}"], capture_output=True, text=True).stdout
    return ImageFont.truetype(path or "DejaVuSans.ttf", size)


def lines(draw, text, f, width, x, y, fill, gap=1.25):
    for line in textwrap.wrap(text, width):
        draw.text((x, y), line, font=f, fill=fill)
        y += round(f.size * gap)
    return y


def frame(step: str, caption: str, path: Path):
    img = Image.new("RGB", (W, H), BLUE)
    d = ImageDraw.Draw(img)
    d.text((140, 150), "ChanjoSure", font=font("bold", 40), fill=WHITE)
    d.text((140, 205), step, font=font("medium", 30), fill=SOFT)
    lines(d, caption, font("bold", 58), 30, 140, 330, WHITE)
    d.text((140, H - 140), "Recorded on the live site · Stellar testnet · test money", font=font("regular", 26), fill=SOFT)
    # The phone: a dark body a little larger than the screen.
    d.rounded_rectangle((PHONE_X - 18, PHONE_Y - 18, PHONE_X + PHONE_W + 18, PHONE_Y + PHONE_H + 18), radius=46, fill=NAVY)
    img.save(path)


def card(title: str, body: list[str], path: Path, note: str = ""):
    img = Image.new("RGB", (W, H), BLUE)
    d = ImageDraw.Draw(img)
    y = lines(d, title, font("bold", 84), 34, 160, 220, WHITE, 1.15) + 40
    for para in body:
        y = lines(d, para, font("medium", 44), 60, 160, y, WHITE) + 28
    if note:
        lines(d, note, font("regular", 30), 90, 160, H - 170, YELLOW)
    img.save(path)


def run(*args):
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", *args], check=True)


ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30",
          "-c:a", "aac", "-b:a", "160k", "-ar", str(RATE), "-ac", "2"]
LEAD = 0.5  # silence before the voice starts in each part
TAIL = 0.8  # and after it ends


def still(png: Path, text: str, out: Path):
    voice = out.with_suffix(".wav")
    seconds = LEAD + speak(text, voice) + TAIL
    run("-loop", "1", "-t", f"{seconds:.2f}", "-i", str(png), "-i", str(voice),
        "-filter_complex", f"[0:v]fade=in:0:12,fade=out:st={seconds - 0.4:.2f}:d=0.4[v];"
        f"[1:a]adelay={int(LEAD * 1000)}|{int(LEAD * 1000)},apad[a]",
        "-map", "[v]", "-map", "[a]", "-t", f"{seconds:.2f}", *ENCODE, str(out))


def clip(bg: Path, video: str, start: float, end: float, text: str, out: Path):
    voice = out.with_suffix(".wav")
    said = LEAD + speak(text, voice) + TAIL
    length = end - start
    speed = max(1.0, length / LONGEST)
    shown = max(length / speed, said)
    # When the voice needs longer than the action, the last frame stays on screen.
    graph = (
        f"[1:v]trim=start={start:.2f}:end={end:.2f},setpts=(PTS-STARTPTS)/{speed:.3f},"
        f"scale={PHONE_W}:{PHONE_H},fps=30,tpad=stop_mode=clone:stop_duration={shown:.2f}[phone];"
        f"[0:v][phone]overlay={PHONE_X}:{PHONE_Y}:shortest=1,"
        f"fade=in:0:9,fade=out:st={max(shown - 0.3, 0):.2f}:d=0.3[v];"
        f"[2:a]adelay={int(LEAD * 1000)}|{int(LEAD * 1000)},apad[a]"
    )
    run("-loop", "1", "-t", f"{shown:.2f}", "-i", str(bg), "-i", video, "-i", str(voice),
        "-filter_complex", graph, "-map", "[v]", "-map", "[a]", "-t", f"{shown:.2f}", *ENCODE, str(out))


def main(film: str, out: str):
    root = Path(film)
    work = root / "parts"
    work.mkdir(exist_ok=True)
    scenes = json.loads((root / "scenes.json").read_text())
    parts = []

    card("ChanjoSure", ["Know the vaccine is there before you travel,", "or get your transport back."], work / "c0.png",
         "Stellar Hacks: Full Orbit · built on Stellar testnet with Soroban")
    card("The problem", [
        "In South Kivu (DR Congo), mothers travel to a health centre, only to hear: no vaccine today.",
        "In a survey of 423 children in the Nyantende health zone, a vaccine stockout was the most cited reason for missing vaccination.",
    ], work / "c1.png", "Mahuno Masheka Victor, Université Officielle de Bukavu, 2026")
    assert len(scenes) == len(SCENES), f"{len(scenes)} scenes filmed, {len(SCENES)} narrated"
    for i, png in enumerate(["c0.png", "c1.png"]):
        still(work / png, OPENING[i], work / f"p{i}.mp4")
        parts.append(work / f"p{i}.mp4")

    for n, s in enumerate(scenes, 1):
        bg = work / f"s{n}.png"
        frame(f"Step {n} of {len(scenes)}", s["caption"], bg)
        part = work / f"s{n}.mp4"
        clip(bg, s["video"], s["from"], s["to"], SCENES[n - 1], part)
        parts.append(part)

    card("Try it yourself in five minutes", [
        "Open a trial program and play every role: donor, clinic, clerk, caregiver, agent.",
        "edouardkne.github.io/chanjosure",
        "github.com/edouardkne/chanjosure",
    ], work / "end.png", "Open source (Apache-2.0) · Stellar testnet, test money only · Synthetic voice (Kokoro TTS)")
    still(work / "end.png", CLOSING, work / "end.mp4")
    parts.append(work / "end.mp4")

    listing = work / "list.txt"
    listing.write_text("".join(f"file '{p.resolve()}'\n" for p in parts))
    # The voice at the loudness of online video, about -16 LUFS.
    run("-f", "concat", "-safe", "0", "-i", str(listing), "-c:v", "copy",
        "-af", "loudnorm=I=-16:TP=-1.5:LRA=11", "-c:a", "aac", "-b:a", "160k", "-ar", str(RATE),
        "-movflags", "+faststart", out)
    seconds = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out],
                                   capture_output=True, text=True).stdout)
    print(f"{out}: {seconds:.0f} s, {len(parts)} parts")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
