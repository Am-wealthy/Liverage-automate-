import asyncio
import base64
from concurrent.futures import ThreadPoolExecutor
import io
import json
import math
import os
import random
import re
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import edge_tts
from gtts import gTTS
import numpy as np
import requests
from google import genai
from google.genai import types
from PIL import Image, ImageDraw, ImageFont, ImageOps

from image_pipeline import (
    DEFAULT_SEED,
    ensure_lock_command,
    generate_image as run_redundant_img2img,
    generate_text_to_image as run_redundant_txt2img,
)
from video_animator import generate_video_with_xt

# Compatibility shim: moviepy==1.0.3 references deprecated PIL.Image.ANTIALIAS
if not hasattr(Image, "ANTIALIAS"):
    Image.ANTIALIAS = Image.Resampling.LANCZOS

from moviepy.editor import (
    AudioFileClip,
    CompositeVideoClip,
    ImageClip,
    VideoFileClip,
    concatenate_videoclips,
    vfx,
)

FRAME_WIDTH = 720
FRAME_HEIGHT = 1280
# Cloudflare Workers AI FLUX.2 works cleanly with multiples of 16/64
GEN_WIDTH = 576
GEN_HEIGHT = 1024
FPS = 24
OUTPUT_VIDEO = "final_video.mp4"
TTS_VOICE = "en-US-AndrewNeural"
GEMINI_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3-flash-preview",
    "gemini-2.5-flash",
]
GEMINI_MODEL = GEMINI_MODELS[0]
CLOUDFLARE_IMAGE_MODEL = "@cf/black-forest-labs/flux-2-klein-9b"

BASE_ROOM_PROMPTS = [
    (
        "Architectural interior photography, vertical 9:16 eye-level wide shot of a clean, "
        "well-arranged minimalist bachelor apartment living room before decorating. "
        "Soft natural daylight from a large side window, warm oak hardwood floor, matte "
        "off-white walls, centered charcoal-grey sofa, slim walnut coffee table. Tidy "
        "yet completely bare: no rug, no wall art, no plants, no floor lamp, no curtains, "
        "no throw pillows. Straight vertical lines, photorealistic editorial photo."
    ),
    (
        "Architectural interior photography, vertical 9:16 eye-level wide shot of a calm, "
        "minimalist single-person studio bedroom before decorating. Smooth pale dove-grey "
        "back wall, white-framed side window with soft morning daylight, light ash wood "
        "floor, upholstered oatmeal linen platform bed with crisp white duvet, two plain "
        "oak nightstands. Very neat yet bare: no wall art, no rug, no lamps, no curtains, "
        "no throw blanket, no decorative pillows. Straight verticals, photorealistic."
    ),
    (
        "Architectural interior photography, vertical 9:16 eye-level wide shot of a tidy "
        "modern apartment lounge corner before styling. Matte warm-white plaster walls, "
        "honey oak floor, tall black-framed window on the left, a single sleek tan leather "
        "armchair and small round oak side table. Clean and minimal with empty walls, no "
        "rug, no plants, no lamp, no curtains, no decor accessories. Photorealistic."
    ),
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


def _extract_image_ref(obj: Any) -> str | None:
    if isinstance(obj, str) and obj.strip():
        return obj.strip()
    if isinstance(obj, dict):
        # Check direct keys first
        for key in ("b64_json", "image", "url"):
            val = obj.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        # Check list containers
        for key in ("images", "data"):
            val = obj.get(key)
            if isinstance(val, list) and val:
                found = _extract_image_ref(val[0])
                if found:
                    return found
        # Check nested result envelope
        if "result" in obj:
            return _extract_image_ref(obj["result"])
    return None


def _decode_cloudflare_image(response: requests.Response) -> Image.Image:
    content_type = response.headers.get("Content-Type", "").lower()

    if "application/json" not in content_type:
        return Image.open(io.BytesIO(response.content)).convert("RGB")

    payload = response.json()
    if isinstance(payload, dict) and payload.get("success") is False:
        raise RuntimeError(f"Cloudflare Workers AI error: {payload}")

    ref = _extract_image_ref(payload)
    if not ref:
        raise RuntimeError(
            f"Cloudflare JSON response did not include an image: {str(payload)[:400]}"
        )

    if ref.startswith("http://") or ref.startswith("https://"):
        img_resp = requests.get(ref, timeout=60)
        img_resp.raise_for_status()
        return Image.open(io.BytesIO(img_resp.content)).convert("RGB")

    if ref.startswith("data:") and "," in ref:
        ref = ref.split(",", 1)[1]

    img_bytes = base64.b64decode(ref)
    return Image.open(io.BytesIO(img_bytes)).convert("RGB")


def _encode_reference_jpeg(img: Image.Image, max_side: int) -> bytes:
    ref = img.convert("RGB").copy()
    ref.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    ref.save(buf, format="JPEG", quality=90)
    return buf.getvalue()


def cloudflare_generate_or_edit_image(
    prompt: str,
    account_id: str,
    api_token: str,
    width: int = GEN_WIDTH,
    height: int = GEN_HEIGHT,
    reference_image: Image.Image | None = None,
    seed: int | None = None,
) -> Image.Image:
    clean_account = account_id.strip()
    if "/" in clean_account or "http" in clean_account.lower():
        raise RuntimeError(
            "CLOUDFLARE_ACCOUNT_ID must be only your raw Account ID string (no URL or slashes)."
        )

    # Native Workers AI route using the free daily Neurons allocation
    url = (
        f"https://api.cloudflare.com/client/v4/accounts/{clean_account}"
        f"/ai/run/{CLOUDFLARE_IMAGE_MODEL}"
    )
    headers = {"Authorization": f"Bearer {api_token}"}

    final_prompt = (
        ensure_lock_command(prompt) if reference_image is not None else prompt[:2000]
    )

    # flux-2-klein-9b recommends <= 512px reference images; retry smaller if needed
    ref_sizes = [512, 384] if reference_image is not None else [0]
    last_err: Exception | None = None

    for ref_max in ref_sizes:
        data: dict[str, str] = {
            "prompt": final_prompt,
            "width": str(width),
            "height": str(height),
        }
        if seed is not None:
            data["seed"] = str(seed)

        try:
            # Always send multipart/form-data (do NOT set Content-Type manually so requests sets the boundary)
            if reference_image is not None:
                ref_bytes = _encode_reference_jpeg(reference_image, ref_max)
                response = requests.post(
                    url,
                    headers=headers,
                    data=data,
                    files={"input_image_0": ("room.jpg", ref_bytes, "image/jpeg")},
                    timeout=120,
                )
            else:
                multipart_fields = [(k, (None, v)) for k, v in data.items()]
                response = requests.post(
                    url,
                    headers=headers,
                    files=multipart_fields,
                    timeout=120,
                )
            if not response.ok:
                raise RuntimeError(
                    f"HTTP {response.status_code}: {response.text[:400]}"
                )
            return _decode_cloudflare_image(response)
        except Exception as exc:
            last_err = exc
            if reference_image is not None and ref_max != ref_sizes[-1]:
                print(f"    Retrying Cloudflare edit with smaller reference image after: {exc}")
                continue

    raise RuntimeError(f"Cloudflare Workers AI image request failed: {last_err}")


def generate_base_room(seed: int) -> Image.Image:
    prompt = random.choice(BASE_ROOM_PROMPTS)
    print(f"    Base room prompt seed={seed}")
    with tempfile.TemporaryDirectory() as tmp_dir:
        out_path = str(Path(tmp_dir) / "base_room.png")
        report = run_redundant_txt2img(
            prompt=prompt,
            output_path=out_path,
            width=GEN_WIDTH,
            height=GEN_HEIGHT,
            seed=seed,
        )
        if report["status"] != "success":
            raise RuntimeError(
                f"All base-room text-to-image routes failed: {'; '.join(report['errors'])}"
            )
        print(f"    Base room generated via route: {report['route_used']}")
        with Image.open(report["image_saved_to"]) as img:
            raw = img.convert("RGB").copy()
    return ImageOps.fit(
        raw,
        (FRAME_WIDTH, FRAME_HEIGHT),
        method=Image.Resampling.LANCZOS,
        centering=(0.5, 0.5),
    )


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
        "You are an expert interior designer creating a YouTube Shorts room makeover "
        "video for this exact vertical 9:16 photo (720x1280).\n\n"
        "Look closely at the room and pick EXACTLY 3 cohesive upgrades that layer on "
        "one after another so everything blends harmoniously (for example: Step 1 a "
        "textured area rug or throw pillows, Step 2 a warm floor lamp or tall indoor "
        "plant, Step 3 framed wall art or sheer linen curtains).\n\n"
        "Return ONLY valid JSON matching this exact structure:\n"
        "{\n"
        '  "intro": "Punchy 1-sentence hook (max 18 words) noting how clean yet unfinished the room looks.",\n'
        '  "steps": [\n'
        "    {\n"
        '      "item_name": "Short human-friendly name (2-4 words)",\n'
        '      "item_preview_prompt": "Clean studio product photo of [exact item description] centered on a plain dark charcoal studio surface, soft diffused lighting, minimalist luxury interior catalog photography, no text.",\n'
        '      "regenerate_prompt": "DELTA-ONLY edit instruction describing ONLY the single new item, material, color, and exact placement to add (do NOT re-describe the existing room, walls, window, furniture, or lighting). End with: Keep the subject\'s face, pose, clothing, lighting, and background completely identical to the reference image.",\n'
        '      "voiceover": "Natural 1-2 sentence narration (max 24 words) pointing at this spot, naming the item shown on screen, and explaining why it blends.",\n'
        '      "center_x_percent": 50,\n'
        '      "center_y_percent": 45\n'
        "    }\n"
        "  ],\n"
        '  "outro": "Satisfying 1-sentence wrap-up (max 16 words) inviting viewers to like and subscribe."\n'
        "}\n\n"
        "Coordinate rules:\n"
        "- center_x_percent must be between 18 and 82.\n"
        "- center_y_percent must be between 28 and 84 so the target stays clear of the top-left item preview card."
    )

    response = None
    last_err: Exception | None = None
    used_model = GEMINI_MODEL
    for model_name in GEMINI_MODELS:
        for attempt in range(1, 4):
            try:
                response = client.models.generate_content(
                    model=model_name,
                    contents=[
                        types.Part.from_bytes(data=room_bytes, mime_type="image/jpeg"),
                        prompt,
                    ],
                    config=types.GenerateContentConfig(
                        response_mime_type="application/json",
                        temperature=0.7,
                    ),
                )
                used_model = model_name
                break
            except Exception as exc:
                last_err = exc
                msg = str(exc).lower()
                if "404" in msg or "not_found" in msg or "no longer available" in msg:
                    print(f"    Gemini model '{model_name}' unavailable ({exc}); trying next...")
                    break
                is_transient = (
                    "503" in msg
                    or "unavailable" in msg
                    or "high demand" in msg
                    or "429" in msg
                    or "resource_exhausted" in msg
                    or "deadline_exceeded" in msg
                    or "timeout" in msg
                    or "500" in msg
                    or "502" in msg
                    or "504" in msg
                )
                if is_transient and attempt < 3:
                    wait_s = 3.0 * (2 ** (attempt - 1))
                    print(
                        f"    Gemini '{model_name}' temporary error (attempt {attempt}/3); "
                        f"retrying in {wait_s:.0f}s..."
                    )
                    time.sleep(wait_s)
                    continue
                print(f"    Gemini model '{model_name}' failed: {exc}; trying next...")
                break
        if response is not None:
            break

    if response is None:
        print(
            f"    All Gemini models hit errors ({last_err}); using curated fallback makeover plan."
        )
        return {
            "intro": "This clean room feels unfinished right now. Watch three layered pieces transform it.",
            "steps": [
                {
                    "item_name": "Textured Wool Area Rug",
                    "item_preview_prompt": "Clean studio product photo of a warm cream hand-woven textured wool area rug centered on a plain dark charcoal studio surface, soft diffused lighting, luxury interior catalog photography, no text.",
                    "regenerate_prompt": ensure_lock_command(
                        "Place a warm cream hand-woven textured wool area rug flat on the floor beneath the center seating area."
                    ),
                    "voiceover": "First, this warm textured wool rug anchors the floor and softens all the hard lines.",
                    "center_x_percent": 50.0,
                    "center_y_percent": 74.0,
                },
                {
                    "item_name": "Potted Olive Tree",
                    "item_preview_prompt": "Clean studio product photo of a tall potted indoor olive tree in a matte terracotta ceramic planter centered on a plain dark charcoal studio surface, soft diffused lighting, no text.",
                    "regenerate_prompt": ensure_lock_command(
                        "Add a tall potted indoor olive tree in a matte terracotta planter in the open back corner beside the window."
                    ),
                    "voiceover": "Next, a tall potted olive tree brings fresh natural height and organic movement into the corner.",
                    "center_x_percent": 74.0,
                    "center_y_percent": 56.0,
                },
                {
                    "item_name": "Framed Minimalist Art",
                    "item_preview_prompt": "Clean studio product photo of a large framed minimalist neutral abstract canvas art print with thin oak frame centered on a plain dark charcoal studio surface, soft diffused lighting, no text.",
                    "regenerate_prompt": ensure_lock_command(
                        "Hang a large framed minimalist warm-beige and charcoal abstract art print centered on the empty main wall."
                    ),
                    "voiceover": "Finally, large framed abstract art pulls the empty wall together for a calm finished look.",
                    "center_x_percent": 52.0,
                    "center_y_percent": 36.0,
                },
            ],
            "outro": "Three simple upgrades completely elevated this room. Subscribe for daily makeovers.",
        }

    print(f"    Room analysis completed via Gemini model: {used_model}")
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
        preview_prompt = (
            str(raw_step.get("item_preview_prompt", "")).strip()
            or f"Studio product photo of a modern minimalist {item_name} on a plain dark neutral background, soft lighting, no text."
        )
        regen_prompt = ensure_lock_command(
            str(raw_step.get("regenerate_prompt", "")).strip()
            or f"Add a {item_name} naturally into the open space."
        )
        voiceover = (
            str(raw_step.get("voiceover", f"Adding this {item_name} warms up the space and ties the palette together.")).strip()
        )
        normalized_steps.append(
            {
                "item_name": item_name,
                "item_preview_prompt": preview_prompt,
                "regenerate_prompt": regen_prompt,
                "voiceover": voiceover,
                "center_x_percent": clamp_float(raw_step.get("center_x_percent"), 18.0, 82.0, 50.0),
                "center_y_percent": clamp_float(raw_step.get("center_y_percent"), 28.0, 84.0, 54.0),
            }
        )

    return {
        "intro": str(parsed.get("intro", "This room is clean, yet it still feels cold and unfinished. Watch three layers transform it.")).strip(),
        "steps": normalized_steps,
        "outro": str(parsed.get("outro", "Three thoughtful additions completely transformed this room. Subscribe for daily makeovers.")).strip(),
    }


def generate_item_preview(preview_prompt: str, seed: int) -> Image.Image:
    with tempfile.TemporaryDirectory() as tmp_dir:
        out_path = str(Path(tmp_dir) / "item_preview.png")
        report = run_redundant_txt2img(
            prompt=preview_prompt,
            output_path=out_path,
            width=512,
            height=512,
            seed=seed,
        )
        if report["status"] != "success":
            raise RuntimeError(
                f"All item-preview text-to-image routes failed: {'; '.join(report['errors'])}"
            )
        print(f"    Item preview generated via route: {report['route_used']}")
        with Image.open(report["image_saved_to"]) as img:
            raw = img.convert("RGB").copy()
    return ImageOps.fit(raw, (512, 512), method=Image.Resampling.LANCZOS)


def regenerate_room_with_item(
    current_room: Image.Image,
    regenerate_prompt: str,
    account_id: str,
    api_token: str,
    seed: int,
) -> Image.Image:
    # Delegate sequential img2img edits to the redundant pipeline:
    # gradio_hf (free) -> cloudflare (free-tier) -> stability_ai (paid fallback)
    with tempfile.TemporaryDirectory() as edit_tmp:
        in_path = str(Path(edit_tmp) / "reference.png")
        out_path = str(Path(edit_tmp) / "edited.png")
        current_room.convert("RGB").save(in_path, format="PNG")

        report = run_redundant_img2img(
            input_img_path=in_path,
            prompt=regenerate_prompt,
            output_path=out_path,
            enforce_lock_phrase=True,
        )
        if report["status"] != "success":
            raise RuntimeError(
                f"All image-to-image routes failed: {'; '.join(report['errors'])}"
            )
        print(f"    Edited room generated via route: {report['route_used']}")
        with Image.open(report["image_saved_to"]) as edited:
            raw = edited.convert("RGB").copy()

    return ImageOps.fit(
        raw,
        (FRAME_WIDTH, FRAME_HEIGHT),
        method=Image.Resampling.LANCZOS,
        centering=(0.5, 0.5),
    )


def _rounded_image(img: Image.Image, size: tuple[int, int], radius: int) -> Image.Image:
    fitted = ImageOps.fit(img.convert("RGBA"), size, method=Image.Resampling.LANCZOS)
    mask = Image.new("L", size, 0)
    mask_draw = ImageDraw.Draw(mask)
    mask_draw.rounded_rectangle([0, 0, size[0], size[1]], radius=radius, fill=255)
    fitted.putalpha(mask)
    return fitted


def draw_pointer_and_preview(
    base_room: Image.Image,
    item_preview: Image.Image,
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
    dark_outline = (16, 16, 20, 225)

    # Top-left floating preview card displaying the AI-generated item FIRST on screen
    card_x, card_y = 28, 52
    card_w, card_h = 268, 336
    draw.rounded_rectangle(
        [card_x, card_y, card_x + card_w, card_y + card_h],
        radius=18,
        fill=(14, 14, 18, 232),
        outline=gold,
        width=3,
    )

    kicker_font = load_font(17)
    title_font = load_font(21)
    draw.text((card_x + 18, card_y + 15), f"STEP {step_number}  ·  ADDING", fill=gold, font=kicker_font)

    thumb_size = (card_w - 32, card_w - 32)
    thumb = _rounded_image(item_preview, thumb_size, radius=12)
    canvas.alpha_composite(thumb, (card_x + 16, card_y + 44))

    short_label = item_name if len(item_name) <= 22 else f"{item_name[:20].rstrip()}…"
    bbox = draw.textbbox((0, 0), short_label, font=title_font)
    text_w = bbox[2] - bbox[0]
    draw.text(
        (card_x + (card_w - text_w) // 2, card_y + card_h - 38),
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

    # Pointer arrow from bottom-right of preview card to target circle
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


def _cover_resize_video_clip(clip: Any, target_w: int, target_h: int) -> Any:
    """Scale and center-crop a VideoFileClip to fill target_w x target_h without distortion."""
    scale = max(target_w / max(1, clip.w), target_h / max(1, clip.h))
    resized = clip.resize(scale)
    x_center = resized.w / 2.0
    y_center = resized.h / 2.0
    return resized.crop(
        x_center=x_center,
        y_center=y_center,
        width=target_w,
        height=target_h,
    )


def _ken_burns_clip(img: Image.Image, duration: float, zoom_amount: float = 0.06) -> Any:
    """Smooth subtle push-in fallback when remote SVD video Spaces are unavailable."""
    base_rgb = img.convert("RGB")
    arr = np.array(base_rgb)

    def make_frame(t: float) -> np.ndarray:
        progress = min(1.0, max(0.0, t / max(0.01, duration)))
        scale = 1.0 + zoom_amount * progress
        crop_w = max(1, int(round(FRAME_WIDTH / scale)))
        crop_h = max(1, int(round(FRAME_HEIGHT / scale)))
        left = (FRAME_WIDTH - crop_w) // 2
        top = (FRAME_HEIGHT - crop_h) // 2
        cropped = Image.fromarray(arr[top : top + crop_h, left : left + crop_w])
        return np.array(cropped.resize((FRAME_WIDTH, FRAME_HEIGHT), Image.Resampling.LANCZOS))

    from moviepy.editor import VideoClip

    return VideoClip(make_frame, duration=duration)


def _build_animated_clip(
    img: Image.Image,
    duration: float,
    tmp_dir: Path,
    tag: str,
    prompt: str,
    opened_videos: list[Any],
) -> Any:
    src_path = str(tmp_dir / f"{tag}_src.png")
    out_mp4 = str(tmp_dir / f"{tag}_svd.mp4")
    img.convert("RGB").save(src_path, format="PNG")

    video_path = generate_video_with_xt(
        input_image_path=src_path,
        prompt=prompt,
        output_path=out_mp4,
        motion_bucket_id=127,
        fps=6,
        num_frames=12,
        seed=-1,
        enable_preview=True,
        timeout_sec=50.0,
    )
    if video_path and os.path.exists(video_path) and os.path.getsize(video_path) > 0:
        try:
            raw_vid = VideoFileClip(video_path, audio=False)
            opened_videos.append(raw_vid)
            fitted = _cover_resize_video_clip(raw_vid, FRAME_WIDTH, FRAME_HEIGHT)
            if fitted.duration < duration:
                fitted = fitted.fx(vfx.loop, duration=duration)
            else:
                fitted = fitted.subclip(0, duration)
            print(f"    Animated '{tag}' clip using SVD XT 1.1 ({duration:.2f}s).")
            return fitted.set_duration(duration)
        except Exception as exc:
            print(f"    Could not load SVD clip for '{tag}' ({exc}); using smooth zoom fallback.")

    print(f"    Using smooth cinematic push-in fallback for '{tag}'.")
    return _ken_burns_clip(img, duration)


def build_video(
    cloudflare_account_id: str,
    cloudflare_api_token: str,
    gemini_api_key: str,
    output_path: str,
) -> None:
    base_seed = DEFAULT_SEED

    print("1/6 Generating vertical base room via redundant text-to-image pipeline...")
    base_room = generate_base_room(seed=base_seed)

    print(f"2/6 Analyzing room and planning 3 makeover layers with {GEMINI_MODEL}...")
    plan = analyze_room_with_gemini(base_room, gemini_api_key)
    print(f"    Intro: {plan['intro']}")
    print(f"    Planned steps: {[s['item_name'] for s in plan['steps']]}")

    opened_audio: list[AudioFileClip] = []
    opened_videos: list[Any] = []
    clips: list[Any] = []
    final_video = None

    with tempfile.TemporaryDirectory() as tmp_dir:
        tmp = Path(tmp_dir)
        try:
            # Intro clip: fast smooth cinematic push-in (reserves SVD XT 1.1 for the grand outro reveal)
            print("3/6 Generating intro voiceover and item previews in parallel...")
            intro_audio_path = str(tmp / "intro.mp3")
            generate_voiceover(plan["intro"], intro_audio_path)
            intro_audio = AudioFileClip(intro_audio_path)
            opened_audio.append(intro_audio)
            intro_dur = max(2.0, intro_audio.duration + 0.15)
            intro_clip = _ken_burns_clip(base_room, intro_dur).set_audio(intro_audio)
            clips.append(intro_clip)

            # Generate all 3 item previews concurrently to cut Step 4 wait time ~3x
            print("4/6 Generating all 3 item previews in parallel...")
            with ThreadPoolExecutor(max_workers=3) as pool:
                preview_futures = [
                    pool.submit(
                        generate_item_preview,
                        preview_prompt=step["item_preview_prompt"],
                        seed=base_seed + idx * 17,
                    )
                    for idx, step in enumerate(plan["steps"], start=1)
                ]
                item_previews = [fut.result() for fut in preview_futures]

            current_room = base_room.copy()

            # Progressive step clips: item preview FIRST + pointer -> full regenerated room
            for idx, (step, item_preview) in enumerate(zip(plan["steps"], item_previews), start=1):

                pointer_frame = draw_pointer_and_preview(
                    base_room=current_room,
                    item_preview=item_preview,
                    item_name=step["item_name"],
                    center_x_pct=step["center_x_percent"],
                    center_y_pct=step["center_y_percent"],
                    step_number=idx,
                )

                print(f"5/6 Step {idx}/3 — regenerating whole room via redundant img2img pipeline...")
                updated_room = regenerate_room_with_item(
                    current_room=current_room,
                    regenerate_prompt=step["regenerate_prompt"],
                    account_id=cloudflare_account_id,
                    api_token=cloudflare_api_token,
                    seed=base_seed + idx,
                )

                step_audio_path = str(tmp / f"step_{idx}.mp3")
                generate_voiceover(step["voiceover"], step_audio_path)
                step_audio = AudioFileClip(step_audio_path)
                opened_audio.append(step_audio)

                step_total_dur = max(2.8, step_audio.duration + 0.25)
                part1_dur = step_total_dur * 0.65
                part2_dur = step_total_dur - part1_dur
                fade_dur = min(0.5, part2_dur * 0.55)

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

                current_room = updated_room

            # Outro clip (animated grand reveal via SVD XT 1.1 with smooth zoom fallback)
            print("6/6 Animating final reveal, generating outro voiceover, and stitching final_video.mp4...")
            outro_audio_path = str(tmp / "outro.mp3")
            generate_voiceover(plan["outro"], outro_audio_path)
            outro_audio = AudioFileClip(outro_audio_path)
            opened_audio.append(outro_audio)
            outro_dur = max(2.4, outro_audio.duration + 0.5)
            outro_clip = (
                _build_animated_clip(
                    current_room,
                    outro_dur,
                    tmp,
                    tag="outro",
                    prompt="Cinematic shot, slow motion reveal of the finished cozy room",
                    opened_videos=opened_videos,
                )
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
                preset="veryfast",
                threads=4,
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
            for vid in opened_videos:
                try:
                    vid.close()
                except Exception:
                    pass
            for audio in opened_audio:
                try:
                    audio.close()
                except Exception:
                    pass


def main() -> int:
    cloudflare_account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
    cloudflare_api_token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
    gemini_api_key = require_env("GEMINI_API_KEY")
    build_video(
        cloudflare_account_id=cloudflare_account_id,
        cloudflare_api_token=cloudflare_api_token,
        gemini_api_key=gemini_api_key,
        output_path=OUTPUT_VIDEO,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
