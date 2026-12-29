import asyncio
import io
import json
import math
import os
import random
import re
import sys
import tempfile
from pathlib import Path
from typing import Any

import edge_tts
from gtts import gTTS
import numpy as np
import requests
from google import genai
from google.genai import types
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageOps
from rembg import new_session, remove

# Compatibility shim: moviepy==1.0.3 references deprecated PIL.Image.ANTIALIAS
if not hasattr(Image, "ANTIALIAS"):
    Image.ANTIALIAS = Image.Resampling.LANCZOS

from moviepy.editor import (
    AudioFileClip,
    CompositeVideoClip,
    ImageClip,
    concatenate_videoclips,
)

FRAME_WIDTH = 720
FRAME_HEIGHT = 1280
FPS = 24
OUTPUT_VIDEO = "final_video.mp4"
TTS_VOICE = "en-US-AndrewNeural"
UNSPLASH_SEARCH_URL = "https://api.unsplash.com/search/photos"
GEMINI_MODEL = "gemini-3.5-flash-lite"

ROOM_QUERIES = [
    "minimalist empty room interior",
    "plain modern living room sofa",
    "minimalist neutral bedroom interior",
    "simple apartment room bare wall",
    "clean scandinavian living room",
]

FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
    "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
    "/usr/share/fonts/truetype/freefont/FreeSansBold.ttf",
]


def require_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"Missing required environment variable: {name}")
    return value


def load_font(size: int) -> ImageFont.ImageFont:
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def clamp_float(value: Any, low: float, high: float, default: float) -> float:
    try:
        num = float(value)
    except (TypeError, ValueError):
        return default
    if math.isnan(num) or math.isinf(num):
        return default
    return max(low, min(high, num))


def fetch_unsplash_photos(
    query: str,
    access_key: str,
    orientation: str | None = None,
    per_page: int = 15,
) -> list[dict[str, Any]]:
    headers = {
        "Authorization": f"Client-ID {access_key}",
        "Accept-Version": "v1",
    }
    params: dict[str, Any] = {
        "query": query,
        "per_page": per_page,
        "page": 1,
        "content_filter": "high",
    }
    if orientation:
        params["orientation"] = orientation

    response = requests.get(
        UNSPLASH_SEARCH_URL,
        headers=headers,
        params=params,
        timeout=30,
    )
    response.raise_for_status()
    data = response.json()
    return data.get("results", [])


def track_unsplash_download(photo: dict[str, Any], access_key: str) -> None:
    download_location = photo.get("links", {}).get("download_location")
    if not download_location:
        return
    try:
        requests.get(
            download_location,
            headers={
                "Authorization": f"Client-ID {access_key}",
                "Accept-Version": "v1",
            },
            timeout=10,
        )
    except requests.RequestException:
        pass


def download_bytes(url: str) -> bytes:
    response = requests.get(url, timeout=30)
    response.raise_for_status()
    return response.content


def fetch_vertical_room_image(unsplash_access_key: str) -> Image.Image:
    queries = ROOM_QUERIES[:]
    random.shuffle(queries)

    photos: list[dict[str, Any]] = []
    for query in queries:
        results = fetch_unsplash_photos(
            query=query,
            access_key=unsplash_access_key,
            orientation="portrait",
            per_page=15,
        )
        if results:
            photos.extend(results)
            if len(photos) >= 12:
                break

    if not photos:
        raise RuntimeError("No minimalist room photos returned by the Unsplash API.")

    random.shuffle(photos)
    last_err: Exception | None = None
    for photo in photos[:6]:
        urls = photo.get("urls", {})
        img_url = urls.get("regular") or urls.get("full") or urls.get("small")
        if not img_url:
            continue
        try:
            raw = download_bytes(img_url)
            track_unsplash_download(photo, unsplash_access_key)
            img = Image.open(io.BytesIO(raw)).convert("RGB")
            fitted = ImageOps.fit(
                img,
                (FRAME_WIDTH, FRAME_HEIGHT),
                method=Image.Resampling.LANCZOS,
                centering=(0.5, 0.5),
            )
            return fitted
        except Exception as exc:
            last_err = exc
            continue

    raise RuntimeError(f"Failed to download a valid room photo from Unsplash: {last_err}")


def strip_json_fences(raw_text: str) -> str:
    cleaned = raw_text.strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    return cleaned.strip()


def analyze_room_with_gemini(room_img: Image.Image, gemini_api_key: str) -> dict[str, Any]:
    client = genai.Client(api_key=gemini_api_key)

    buf = io.BytesIO()
    room_img.save(buf, format="JPEG", quality=92)
    room_bytes = buf.getvalue()

    prompt = (
        "You are an expert interior designer writing a fast-paced YouTube Shorts "
        "room makeover script for this exact vertical 9:16 photo (720x1280).\n\n"
        "Analyze the visible empty spots in the room (bare wall, empty corner, bare floor "
        "edge, empty table/nightstand, etc.) and select EXACTLY 3 REAL physical decor "
        "items that can be photographed standalone and cleanly cut out—such as a potted "
        "indoor plant, framed wall art, sculptural floor lamp, ceramic table lamp, vase "
        "with branches, or wall mirror. DO NOT choose flat floor rugs, curtains, built-in "
        "renovation items, or paint.\n\n"
        "Return ONLY valid JSON matching this exact structure:\n"
        "{\n"
        '  "intro": "Punchy 1-sentence hook (max 18 words) pointing out how plain the room feels.",\n'
        '  "steps": [\n'
        "    {\n"
        '      "item_name": "Short human-friendly name (2-4 words)",\n'
        '      "unsplash_search": "Clean stock-photo query for a standalone object on a simple background (e.g. \'potted fiddle leaf fig plant white background\' or \'framed minimalist wall art isolated\')",\n'
        '      "voiceover": "Natural 1-2 sentence narration (max 24 words) explaining what is missing here and how this item elevates the room.",\n'
        '      "center_x_percent": 50,\n'
        '      "center_y_percent": 40,\n'
        '      "item_width_percent": 28,\n'
        '      "has_floor_shadow": true\n'
        "    }\n"
        "  ],\n"
        '  "outro": "Satisfying 1-sentence wrap-up (max 16 words) inviting viewers to like and subscribe."\n'
        "}\n\n"
        "Coordinate rules:\n"
        "- Place center_x_percent between 18 and 82 so items stay cleanly inside the frame.\n"
        "- Place center_y_percent between 28 and 84 so items avoid the top-left preview corner.\n"
        "- Keep item_width_percent realistic for perspective (18 to 40).\n"
        "- Set has_floor_shadow to true for floor-standing items (plants, floor lamps) and false for wall-mounted items (framed art, wall mirrors)."
    )

    response = client.models.generate_content(
        model=GEMINI_MODEL,
        contents=[
            types.Part.from_bytes(data=room_bytes, mime_type="image/jpeg"),
            prompt,
        ],
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            temperature=0.7,
        ),
    )

    raw_text = (response.text or "").strip()
    if not raw_text:
        raise RuntimeError("Gemini returned an empty response.")

    parsed = json.loads(strip_json_fences(raw_text))
    steps = parsed.get("steps")
    if not isinstance(steps, list) or len(steps) < 3:
        raise RuntimeError(f"Gemini returned invalid steps payload: {parsed}")

    normalized_steps: list[dict[str, Any]] = []
    for raw_step in steps[:3]:
        item_name = str(raw_step.get("item_name", "Decor Accent")).strip() or "Decor Accent"
        unsplash_search = str(raw_step.get("unsplash_search", item_name)).strip() or item_name
        voiceover = (
            str(raw_step.get("voiceover", f"Adding a {item_name} brings balance to this spot.")).strip()
        )
        normalized_steps.append(
            {
                "item_name": item_name,
                "unsplash_search": unsplash_search,
                "voiceover": voiceover,
                "center_x_percent": clamp_float(raw_step.get("center_x_percent"), 18.0, 82.0, 50.0),
                "center_y_percent": clamp_float(raw_step.get("center_y_percent"), 28.0, 84.0, 52.0),
                "item_width_percent": clamp_float(raw_step.get("item_width_percent"), 18.0, 42.0, 28.0),
                "has_floor_shadow": bool(raw_step.get("has_floor_shadow", True)),
            }
        )

    return {
        "intro": str(parsed.get("intro", "This room is clean, yet it feels unfinished. Watch three simple upgrades transform it.")).strip(),
        "steps": normalized_steps,
        "outro": str(parsed.get("outro", "Three intentional pieces completely changed the room. Subscribe for more makeovers.")).strip(),
    }


def crop_transparent_edges(rgba_img: Image.Image) -> Image.Image:
    arr = np.array(rgba_img)
    alpha = arr[:, :, 3]
    # Suppress faint background noise halos before computing bounding box
    cleaned_alpha = np.where(alpha > 18, alpha, 0).astype(np.uint8)
    arr[:, :, 3] = cleaned_alpha
    cleaned = Image.fromarray(arr, mode="RGBA")
    bbox = cleaned.getbbox()
    if not bbox:
        raise ValueError("Cutout image is fully transparent.")
    return cleaned.crop(bbox)


def fetch_clean_item_cutout(
    search_query: str,
    fallback_query: str,
    unsplash_access_key: str,
    rembg_session: Any,
) -> Image.Image:
    candidate_queries = [search_query, f"{fallback_query} isolated", fallback_query]
    seen_urls: set[str] = set()
    last_err: Exception | None = None

    for query in candidate_queries:
        photos = fetch_unsplash_photos(
            query=query,
            access_key=unsplash_access_key,
            per_page=10,
        )
        for photo in photos:
            urls = photo.get("urls", {})
            img_url = urls.get("regular") or urls.get("small") or urls.get("full")
            if not img_url or img_url in seen_urls:
                continue
            seen_urls.add(img_url)
            try:
                raw_bytes = download_bytes(img_url)
                # Normalize image size before rembg for fast CPU execution
                src_img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
                src_img.thumbnail((960, 960), Image.Resampling.LANCZOS)
                buf = io.BytesIO()
                src_img.save(buf, format="PNG")

                cutout_bytes = remove(buf.getvalue(), session=rembg_session)
                cutout_rgba = Image.open(io.BytesIO(cutout_bytes)).convert("RGBA")
                cropped = crop_transparent_edges(cutout_rgba)

                w, h = cropped.size
                if w < 60 or h < 60:
                    continue
                alpha_np = np.array(cropped.getchannel("A"))
                opaque_ratio = float(np.mean(alpha_np > 30))
                if opaque_ratio < 0.08:
                    continue

                track_unsplash_download(photo, unsplash_access_key)
                return cropped
            except Exception as exc:
                last_err = exc
                continue

    raise RuntimeError(f"Could not produce a clean transparent cutout for '{search_query}': {last_err}")


def draw_pointer_and_preview(
    base_room: Image.Image,
    item_cutout: Image.Image,
    item_name: str,
    center_x_pct: float,
    center_y_pct: float,
    step_number: int,
) -> Image.Image:
    canvas = base_room.convert("RGBA").copy()
    draw = ImageDraw.Draw(canvas, "RGBA")

    cx = int(FRAME_WIDTH * (center_x_pct / 100.0))
    cy = int(FRAME_HEIGHT * (center_y_pct / 100.0))

    gold = (224, 174, 62, 255)
    gold_soft = (224, 174, 62, 95)
    dark_outline = (16, 16, 20, 220)

    # Top-left floating preview card displaying the real transparent PNG item first
    card_x, card_y = 28, 54
    card_w, card_h = 264, 304
    draw.rounded_rectangle(
        [card_x, card_y, card_x + card_w, card_y + card_h],
        radius=18,
        fill=(14, 14, 18, 222),
        outline=gold,
        width=3,
    )

    kicker_font = load_font(18)
    title_font = load_font(22)
    draw.text((card_x + 18, card_y + 16), f"STEP {step_number}  ·  ADDING", fill=gold, font=kicker_font)

    preview_item = item_cutout.copy()
    preview_item.thumbnail((card_w - 40, card_h - 102), Image.Resampling.LANCZOS)
    px = card_x + (card_w - preview_item.width) // 2
    py = card_y + 46 + ((card_h - 100) - preview_item.height) // 2
    canvas.alpha_composite(preview_item, (px, py))

    short_label = item_name if len(item_name) <= 22 else f"{item_name[:20].rstrip()}…"
    bbox = draw.textbbox((0, 0), short_label, font=title_font)
    text_w = bbox[2] - bbox[0]
    draw.text(
        (card_x + (card_w - text_w) // 2, card_y + card_h - 42),
        short_label,
        fill=(245, 245, 242, 255),
        font=title_font,
    )

    # Gold target circle at (cx, cy)
    outer_r = 42
    inner_r = 10
    draw.ellipse([cx - outer_r - 10, cy - outer_r - 10, cx + outer_r + 10, cy + outer_r + 10], fill=gold_soft)
    draw.ellipse([cx - outer_r - 2, cy - outer_r - 2, cx + outer_r + 2, cy + outer_r + 2], outline=dark_outline, width=8)
    draw.ellipse([cx - outer_r, cy - outer_r, cx + outer_r, cy + outer_r], outline=gold, width=5)
    draw.ellipse([cx - inner_r, cy - inner_r, cx + inner_r, cy + inner_r], fill=gold, outline=dark_outline, width=2)

    # Pointer arrow from bottom-right edge of the preview card to the target circle
    start_x = card_x + card_w - 22
    start_y = card_y + card_h - 14
    dx = cx - start_x
    dy = cy - start_y
    dist = max(1.0, math.hypot(dx, dy))
    ux, uy = dx / dist, dy / dist

    if dist > outer_r + 48:
        line_start_x = int(start_x + ux * 16)
        line_start_y = int(start_y + uy * 16)
        tip_x = int(cx - ux * (outer_r + 12))
        tip_y = int(cy - uy * (outer_r + 12))
        shaft_end_x = int(tip_x - ux * 20)
        shaft_end_y = int(tip_y - uy * 20)

        draw.line([(line_start_x, line_start_y), (shaft_end_x, shaft_end_y)], fill=dark_outline, width=12)
        draw.line([(line_start_x, line_start_y), (shaft_end_x, shaft_end_y)], fill=gold, width=6)

        perp_x, perp_y = -uy, ux
        head_half_w = 15
        p1 = (tip_x, tip_y)
        p2 = (int(shaft_end_x + perp_x * head_half_w), int(shaft_end_y + perp_y * head_half_w))
        p3 = (int(shaft_end_x - perp_x * head_half_w), int(shaft_end_y - perp_y * head_half_w))
        draw.polygon([p1, p2, p3], fill=gold, outline=dark_outline)

    return canvas.convert("RGB")


def composite_item_with_shadow(
    base_room: Image.Image,
    item_cutout: Image.Image,
    center_x_pct: float,
    center_y_pct: float,
    item_width_pct: float,
    has_floor_shadow: bool,
) -> Image.Image:
    # Work on a copy so every untouched background pixel stays 100% identical
    room_rgba = base_room.convert("RGBA").copy()

    target_w = max(80, min(int(FRAME_WIDTH * (item_width_pct / 100.0)), int(FRAME_WIDTH * 0.72)))
    aspect = item_cutout.height / max(1, item_cutout.width)
    target_h = int(target_w * aspect)

    max_h = int(FRAME_HEIGHT * 0.56)
    if target_h > max_h:
        scale = max_h / target_h
        target_h = max_h
        target_w = max(60, int(target_w * scale))

    resized = item_cutout.resize((target_w, target_h), Image.Resampling.LANCZOS)

    cx = int(FRAME_WIDTH * (center_x_pct / 100.0))
    cy = int(FRAME_HEIGHT * (center_y_pct / 100.0))
    paste_x = max(12, min(FRAME_WIDTH - target_w - 12, cx - target_w // 2))
    paste_y = max(12, min(FRAME_HEIGHT - target_h - 12, cy - target_h // 2))

    shadow_layer = Image.new("RGBA", room_rgba.size, (0, 0, 0, 0))

    if has_floor_shadow:
        # Soft elliptical contact shadow beneath floor-standing items
        s_draw = ImageDraw.Draw(shadow_layer, "RGBA")
        foot_cx = paste_x + target_w // 2
        foot_cy = min(FRAME_HEIGHT - 8, paste_y + target_h - int(target_h * 0.03))
        rx = max(24, int(target_w * 0.44))
        ry = max(10, int(target_w * 0.11))
        s_draw.ellipse(
            [foot_cx - rx, foot_cy - ry, foot_cx + rx, foot_cy + ry],
            fill=(0, 0, 0, 125),
        )
        rx_inner = int(rx * 0.62)
        ry_inner = max(6, int(ry * 0.58))
        s_draw.ellipse(
            [foot_cx - rx_inner, foot_cy - ry_inner, foot_cx + rx_inner, foot_cy + ry_inner],
            fill=(0, 0, 0, 145),
        )
        shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=16))
    else:
        # Subtle directional wall drop shadow for framed art, mirrors, and wall decor
        alpha_mask = resized.getchannel("A")
        solid_dark = Image.new("RGBA", resized.size, (0, 0, 0, 115))
        shadow_x = min(FRAME_WIDTH - target_w, paste_x + 9)
        shadow_y = min(FRAME_HEIGHT - target_h, paste_y + 13)
        shadow_layer.paste(solid_dark, (shadow_x, shadow_y), mask=alpha_mask)
        shadow_layer = shadow_layer.filter(ImageFilter.GaussianBlur(radius=13))

    room_rgba = Image.alpha_composite(room_rgba, shadow_layer)
    room_rgba.alpha_composite(resized, (paste_x, paste_y))
    return room_rgba.convert("RGB")


async def _synthesize_edge_tts(text: str, output_path: str) -> None:
    communicate = edge_tts.Communicate(text, TTS_VOICE)
    await communicate.save(output_path)


def generate_voiceover(text: str, output_path: str, retries: int = 2) -> None:
    last_err: Exception | None = None
    for attempt in range(1, retries + 1):
        try:
            asyncio.run(_synthesize_edge_tts(text, output_path))
            if os.path.exists(output_path) and os.path.getsize(output_path) > 0:
                return
        except Exception as exc:
            last_err = exc
            print(f"    edge-tts attempt {attempt}/{retries} failed: {exc}")

    print(f"    Falling back to gTTS because edge-tts was rejected ({last_err}).")
    tts = gTTS(text=text, lang="en", tld="com", slow=False)
    tts.save(output_path)
    if not os.path.exists(output_path) or os.path.getsize(output_path) == 0:
        raise RuntimeError(f"Both edge-tts and gTTS failed to generate audio for: {text[:60]}")


def pil_to_clip(img: Image.Image, duration: float) -> ImageClip:
    return ImageClip(np.array(img.convert("RGB"))).set_duration(duration)


def build_video(
    unsplash_access_key: str,
    gemini_api_key: str,
    output_path: str,
) -> None:
    print("1/6 Fetching vertical minimalist room photo from Unsplash...")
    base_room = fetch_vertical_room_image(unsplash_access_key)

    print(f"2/6 Analyzing room with {GEMINI_MODEL}...")
    plan = analyze_room_with_gemini(base_room, gemini_api_key)
    print(f"    Intro: {plan['intro']}")
    print(f"    Planned items: {[s['item_name'] for s in plan['steps']]}")

    print("3/6 Initializing rembg background-removal session (u2net CPU)...")
    rembg_session = new_session("u2net")

    opened_audio: list[AudioFileClip] = []
    clips: list[Any] = []
    final_video = None

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp = Path(tmp_dir)
        try:
            # Intro clip
            print("4/6 Generating intro voiceover...")
            intro_audio_path = str(tmp / "intro.mp3")
            generate_voiceover(plan["intro"], intro_audio_path)
            intro_audio = AudioFileClip(intro_audio_path)
            opened_audio.append(intro_audio)
            intro_dur = max(2.0, intro_audio.duration + 0.15)
            intro_clip = pil_to_clip(base_room, intro_dur).set_audio(intro_audio)
            clips.append(intro_clip)

            current_room = base_room.copy()

            # Step clips
            for idx, step in enumerate(plan["steps"], start=1):
                print(
                    f"5/6 Processing step {idx}/3: {step['item_name']} "
                    f"({step['unsplash_search']})..."
                )
                item_cutout = fetch_clean_item_cutout(
                    search_query=step["unsplash_search"],
                    fallback_query=step["item_name"],
                    unsplash_access_key=unsplash_access_key,
                    rembg_session=rembg_session,
                )

                pointer_frame = draw_pointer_and_preview(
                    base_room=current_room,
                    item_cutout=item_cutout,
                    item_name=step["item_name"],
                    center_x_pct=step["center_x_percent"],
                    center_y_pct=step["center_y_percent"],
                    step_number=idx,
                )

                updated_room = composite_item_with_shadow(
                    base_room=current_room,
                    item_cutout=item_cutout,
                    center_x_pct=step["center_x_percent"],
                    center_y_pct=step["center_y_percent"],
                    item_width_pct=step["item_width_percent"],
                    has_floor_shadow=step["has_floor_shadow"],
                )

                step_audio_path = str(tmp / f"step_{idx}.mp3")
                generate_voiceover(step["voiceover"], step_audio_path)
                step_audio = AudioFileClip(step_audio_path)
                opened_audio.append(step_audio)

                step_total_dur = max(2.6, step_audio.duration + 0.25)
                part1_dur = step_total_dur * 0.65
                part2_dur = step_total_dur - part1_dur
                fade_dur = min(0.45, part2_dur * 0.55)

                part1_clip = pil_to_clip(pointer_frame, step_total_dur)
                part2_clip = (
                    pil_to_clip(updated_room, part2_dur)
                    .set_start(part1_dur)
                    .crossfadein(fade_dur)
                )

                step_clip = (
                    CompositeVideoClip([part1_clip, part2_clip], size=(FRAME_WIDTH, FRAME_HEIGHT))
                    .set_duration(step_total_dur)
                    .set_audio(step_audio)
                )
                clips.append(step_clip)

                # Carry forward the updated room with the real PNG placed inside
                current_room = updated_room

            # Outro clip
            print("6/6 Generating outro voiceover and stitching final_video.mp4...")
            outro_audio_path = str(tmp / "outro.mp3")
            generate_voiceover(plan["outro"], outro_audio_path)
            outro_audio = AudioFileClip(outro_audio_path)
            opened_audio.append(outro_audio)
            outro_dur = max(2.4, outro_audio.duration + 0.5)
            outro_clip = (
                pil_to_clip(current_room, outro_dur)
                .set_audio(outro_audio)
                .fadeout(0.5)
            )
            clips.append(outro_clip)

            final_video = concatenate_videoclips(clips, method="compose")
            final_video.write_videofile(
                output_path,
                fps=FPS,
                codec="libx264",
                audio_codec="aac",
                preset="medium",
                threads=2,
                ffmpeg_params=["-pix_fmt", "yuv420p", "-movflags", "+faststart"],
                logger=None,
            )
            print(f"Success: saved {output_path}")
        finally:
            if final_video is not None:
                final_video.close()
            for clip in clips:
                try:
                    clip.close()
                except Exception:
                    pass
            for audio in opened_audio:
                try:
                    audio.close()
                except Exception:
                    pass


def main() -> int:
    unsplash_access_key = require_env("UNSPLASH_ACCESS_KEY")
    gemini_api_key = require_env("GEMINI_API_KEY")
    build_video(
        unsplash_access_key=unsplash_access_key,
        gemini_api_key=gemini_api_key,
        output_path=OUTPUT_VIDEO,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
