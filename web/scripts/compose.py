"""Builds the demo video from the recordings of scripts/film.ts.

python3 scripts/compose.py <film dir> <out.mp4>

Each scene: the phone recording on the right, what happens on the left, on a
1920x1080 frame. Title cards open and close the video. Long waits for the
network are played faster so no scene drags.
"""
import json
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


ENCODE = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30"]


def still(png: Path, seconds: float, out: Path):
    run("-loop", "1", "-t", str(seconds), "-i", str(png),
        "-vf", f"fade=in:0:12,fade=out:st={seconds - 0.4}:d=0.4", *ENCODE, str(out))


def clip(bg: Path, video: str, start: float, end: float, out: Path):
    length = end - start
    speed = max(1.0, length / LONGEST)
    shown = length / speed
    graph = (
        f"[1:v]trim=start={start:.2f}:end={end:.2f},setpts=(PTS-STARTPTS)/{speed:.3f},"
        f"scale={PHONE_W}:{PHONE_H},fps=30[phone];"
        f"[0:v][phone]overlay={PHONE_X}:{PHONE_Y}:shortest=1,"
        f"fade=in:0:9,fade=out:st={max(shown - 0.3, 0):.2f}:d=0.3[v]"
    )
    run("-loop", "1", "-t", f"{shown:.2f}", "-i", str(bg), "-i", video,
        "-filter_complex", graph, "-map", "[v]", "-t", f"{shown:.2f}", *ENCODE, str(out))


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
    for i, png in enumerate(["c0.png", "c1.png"]):
        still(work / png, CARD + (2 if i else 0), work / f"p{i}.mp4")
        parts.append(work / f"p{i}.mp4")

    for n, s in enumerate(scenes, 1):
        bg = work / f"s{n}.png"
        frame(f"Step {n} of {len(scenes)}", s["caption"], bg)
        part = work / f"s{n}.mp4"
        clip(bg, s["video"], s["from"], s["to"], part)
        parts.append(part)

    card("Try it yourself in five minutes", [
        "Open a trial program and play every role: donor, clinic, clerk, caregiver, agent.",
        "edouardkne.github.io/chanjosure",
        "github.com/edouardkne/chanjosure",
    ], work / "end.png", "Open source (Apache-2.0) · Stellar testnet, test money only")
    still(work / "end.png", CARD + 1.5, work / "end.mp4")
    parts.append(work / "end.mp4")

    listing = work / "list.txt"
    listing.write_text("".join(f"file '{p.resolve()}'\n" for p in parts))
    run("-f", "concat", "-safe", "0", "-i", str(listing), "-c", "copy", "-movflags", "+faststart", out)
    seconds = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", out],
                                   capture_output=True, text=True).stdout)
    print(f"{out}: {seconds:.0f} s, {len(parts)} parts")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
