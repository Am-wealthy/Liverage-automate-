"""Redundant Image-to-Image generation pipeline with automatic fallback routes.

Priority order:
  1. gradio_hf    — Free Hugging Face Space via gradio_client (no API key required)
  2. cloudflare   — Cloudflare Workers AI free-tier native models (multipart img2img + SDXL fallback)
  3. stability_ai — Stability AI REST API v2beta (paid/reliable fallback)

Install dependencies:
  pip install gradio_client requests Pillow
"""

from __future__ import annotations

import base64
import io
import json
import os
import queue
import shutil
import sys
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

import requests
from PIL import Image

LOCK_COMMAND = (
    "Keep the subject's face, pose, clothing, lighting, and background "
    "completely identical to the reference image."
)

DEFAULT_DENOISING_STRENGTH = 0.35
DEFAULT_SEED = 42
DEFAULT_MAX_RETRIES = 1
DEFAULT_TIMEOUT_SEC = 45


def _run_with_timeout(fn: Callable[[], Any], timeout_sec: float, label: str = "call") -> Any:
    """Run a blocking call on a daemon thread so hung Gradio sockets never stall the job."""
    result_q: queue.Queue[tuple[bool, Any]] = queue.Queue(maxsize=1)

    def _worker() -> None:
        try:
            result_q.put((True, fn()))
        except Exception as exc:
            result_q.put((False, exc))

    t = threading.Thread(target=_worker, daemon=True)
    t.start()
    try:
        ok, payload = result_q.get(timeout=timeout_sec)
    except queue.Empty as exc:
        raise TimeoutError(f"{label} timed out after {timeout_sec:.0f}s") from exc
    if not ok:
        raise payload
    return payload


class RateLimitError(RuntimeError):
    """Raised when a route returns HTTP 429 or explicit rate limiting."""

    def __init__(self, message: str, retry_after: float | None = None):
        super().__init__(message)
        self.retry_after = retry_after


class QuotaExhaustedError(RuntimeError):
    """Raised when a route's daily/billing quota is exhausted (non-retryable)."""


def ensure_lock_command(delta_prompt: str, max_length: int = 2000) -> str:
    """Guarantee every edit prompt ends with the exact visual lock anchor phrase."""
    cleaned = delta_prompt.strip()
    if cleaned.endswith(LOCK_COMMAND) and len(cleaned) <= max_length:
        return cleaned

    lower_cleaned = cleaned.lower()
    lower_lock = LOCK_COMMAND.lower()
    if lower_lock in lower_cleaned:
        idx = lower_cleaned.rfind(lower_lock)
        before = cleaned[:idx].strip(" .")
        after = cleaned[idx + len(LOCK_COMMAND) :].strip(" .")
        cleaned = f"{before}. {after}".strip(" .") if (before and after) else (before or after)

    cleaned = cleaned.rstrip(".")
    max_delta = max(1, max_length - len(LOCK_COMMAND) - 2)
    if len(cleaned) > max_delta:
        cleaned = cleaned[:max_delta].rstrip(" .")
    return f"{cleaned}. {LOCK_COMMAND}" if cleaned else LOCK_COMMAND


def _encode_reference_jpeg(input_img_path: str, max_side: int = 512) -> bytes:
    with Image.open(input_img_path) as img:
        ref = img.convert("RGB").copy()
    ref.thumbnail((max_side, max_side), Image.Resampling.LANCZOS)
    buf = io.BytesIO()
    ref.save(buf, format="JPEG", quality=92)
    return buf.getvalue()


def _save_image_bytes(raw_bytes: bytes, output_path: str) -> str:
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb = img.convert("RGB")
        ext = dest.suffix.lower()
        fmt = "JPEG" if ext in (".jpg", ".jpeg") else "PNG"
        rgb.save(dest, format=fmt)
    return str(dest)


def _extract_image_ref(obj: Any) -> str | None:
    if isinstance(obj, str) and obj.strip():
        return obj.strip()
    if isinstance(obj, dict):
        for key in ("b64_json", "image", "url", "path"):
            val = obj.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
        for key in ("images", "data"):
            val = obj.get(key)
            if isinstance(val, list) and val:
                found = _extract_image_ref(val[0])
                if found:
                    return found
        if "result" in obj:
            return _extract_image_ref(obj["result"])
    if isinstance(obj, (list, tuple)) and obj:
        return _extract_image_ref(obj[0])
    return None


def _decode_and_save_response(response: requests.Response, output_path: str) -> str:
    content_type = response.headers.get("Content-Type", "").lower()
    if "application/json" not in content_type:
        if not response.content:
            raise RuntimeError("Empty binary image response.")
        return _save_image_bytes(response.content, output_path)

    payload = response.json()
    if isinstance(payload, dict) and payload.get("success") is False:
        raise RuntimeError(f"API error payload: {payload}")

    ref = _extract_image_ref(payload)
    if not ref:
        raise RuntimeError(f"JSON response did not contain an image: {str(payload)[:300]}")

    if ref.startswith("http://") or ref.startswith("https://"):
        img_resp = requests.get(ref, timeout=60)
        img_resp.raise_for_status()
        return _save_image_bytes(img_resp.content, output_path)

    if ref.startswith("data:") and "," in ref:
        ref = ref.split(",", 1)[1]

    raw_bytes = base64.b64decode(ref)
    return _save_image_bytes(raw_bytes, output_path)


def _check_http_error(response: requests.Response, route_name: str) -> None:
    if response.ok:
        return
    body = response.text[:400]
    lower_body = body.lower()
    if (
        '"code":4006' in lower_body
        or "daily free allocation" in lower_body
        or "insufficient unified billing" in lower_body
        or "used up your daily" in lower_body
    ):
        raise QuotaExhaustedError(f"{route_name} quota exhausted (HTTP {response.status_code}): {body}")
    if response.status_code == 429:
        retry_header = response.headers.get("Retry-After")
        retry_after = None
        if retry_header:
            try:
                retry_after = float(retry_header)
            except ValueError:
                retry_after = None
        raise RateLimitError(
            f"{route_name} rate limited (HTTP 429): {body}",
            retry_after=retry_after,
        )
    raise RuntimeError(f"{route_name} HTTP {response.status_code}: {body}")


def _parse_gradio_output_path(result: Any) -> str:
    ref = _extract_image_ref(result)
    if not ref:
        raise RuntimeError(f"Unexpected Gradio output: {str(result)[:300]}")
    if ref.startswith("http://") or ref.startswith("https://"):
        return ref
    if os.path.exists(ref):
        return ref
    raise RuntimeError(f"Gradio returned missing path: {ref}")


def _is_non_retryable_error(exc: Exception) -> bool:
    msg = str(exc).lower()
    return (
        ("missing " in msg and "environment variable" in msg)
        or "invalid username or password" in msg
        or "401 client error" in msg
        or "unauthorized" in msg
        or "no route for that uri" in msg
    )


def _horde_safe_dims(width: int, height: int) -> tuple[int, int]:
    """Clamp dimensions to multiples of 64 within AI Horde's free anonymous pixel cap."""
    if height > width:
        return (384, 640)  # 9:16-friendly portrait (245,760 px)
    if width > height:
        return (640, 384)  # 16:9-friendly landscape (245,760 px)
    return (512, 512)      # square (262,144 px)


def _run_ai_horde_job(payload: dict[str, Any], output_path: str, timeout_sec: int = 180) -> str:
    api_key = os.environ.get("AI_HORDE_API_KEY", "").strip() or "0000000000"
    headers = {
        "Content-Type": "application/json",
        "apikey": api_key,
        "Client-Agent": "RoomMakeoverPipeline:1.0:anonymous",
    }
    submit = requests.post(
        "https://aihorde.net/api/v2/generate/async",
        headers=headers,
        json=payload,
        timeout=30,
    )
    _check_http_error(submit, "ai_horde")
    job_id = submit.json().get("id")
    if not job_id:
        raise RuntimeError(f"AI Horde did not return a job id: {submit.text[:300]}")

    status_url = f"https://aihorde.net/api/v2/generate/status/{job_id}"
    deadline = time.time() + timeout_sec
    while time.time() < deadline:
        time.sleep(3)
        poll = requests.get(status_url, headers={"Client-Agent": headers["Client-Agent"]}, timeout=20)
        if not poll.ok:
            continue
        data = poll.json()
        if data.get("faulted"):
            raise RuntimeError(f"AI Horde job faulted: {str(data)[:300]}")
        if data.get("done") or data.get("finished"):
            generations = data.get("generations") or []
            if not generations:
                raise RuntimeError("AI Horde finished without returning any image.")
            img_ref = str(generations[0].get("img", "")).strip()
            if not img_ref:
                raise RuntimeError("AI Horde generation missing image data.")
            if img_ref.startswith("http://") or img_ref.startswith("https://"):
                img_resp = requests.get(img_ref, timeout=30)
                img_resp.raise_for_status()
                return _save_image_bytes(img_resp.content, output_path)
            if img_ref.startswith("data:") and "," in img_ref:
                img_ref = img_ref.split(",", 1)[1]
            return _save_image_bytes(base64.b64decode(img_ref), output_path)

    raise TimeoutError(f"AI Horde job {job_id} timed out after {timeout_sec}s.")


AI_HORDE_PHOTOREAL_MODELS = [
    "Juggernaut XL",
    "AlbedoBase XL (SDXL)",
    "AlbedoBase XL 3.1",
    "Realistic Vision",
]


def _run_ai_horde_with_model_fallback(
    payload: dict[str, Any],
    output_path: str,
    timeout_sec: int = 70,
) -> str:
    filtered_payload = {**payload, "models": AI_HORDE_PHOTOREAL_MODELS}
    started = time.time()
    try:
        return _run_ai_horde_job(filtered_payload, output_path, timeout_sec=timeout_sec)
    except TimeoutError:
        raise
    except Exception as exc:
        elapsed = time.time() - started
        if elapsed > 20:
            raise
        print(f"[ai_horde] Preferred photorealistic models failed ({exc}); retrying without model filter...")
        return _run_ai_horde_job(payload, output_path, timeout_sec=timeout_sec)


def call_ai_horde_img2img(
    input_img_path: str,
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    width, height = _horde_safe_dims(int(config.get("width", 576)), int(config.get("height", 1024)))
    strength = float(config.get("denoising_strength", DEFAULT_DENOISING_STRENGTH))
    seed = str(int(config.get("seed", DEFAULT_SEED)))
    steps = int(config.get("steps", 16))

    ref_bytes = _encode_reference_jpeg(input_img_path, max_side=max(width, height))
    b64_img = base64.b64encode(ref_bytes).decode("ascii")

    payload = {
        "prompt": f"{prompt} ### blurry, distorted, low quality, cartoon, anime, changed background",
        "params": {
            "denoising_strength": strength,
            "sampler_name": "k_dpmpp_2m",
            "steps": steps,
            "cfg_scale": 7.0,
            "width": width,
            "height": height,
            "seed": seed,
        },
        "source_image": b64_img,
        "source_processing": "img2img",
        "nsfw": False,
        "r2": True,
    }
    return _run_ai_horde_with_model_fallback(
        payload,
        output_path,
        timeout_sec=int(config.get("timeout_sec", 70)),
    )


def call_ai_horde_txt2img(
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    width, height = _horde_safe_dims(int(config.get("width", 576)), int(config.get("height", 1024)))
    seed = str(int(config.get("seed", DEFAULT_SEED)))
    steps = int(config.get("steps", 16))

    payload = {
        "prompt": f"{prompt} ### blurry, distorted, text, watermark, cartoon, anime, low quality",
        "params": {
            "sampler_name": "k_dpmpp_2m",
            "steps": steps,
            "cfg_scale": 7.0,
            "width": width,
            "height": height,
            "seed": seed,
        },
        "nsfw": False,
        "r2": True,
    }
    return _run_ai_horde_with_model_fallback(
        payload,
        output_path,
        timeout_sec=int(config.get("timeout_sec", 70)),
    )


def _discover_img2img_kwargs(
    client: Any,
    img_handle: Any,
    prompt: str,
    strength: float,
    seed: int,
) -> list[tuple[str, dict[str, Any]]]:
    """Inspect a Gradio Space API schema and build matching img2img call kwargs."""
    candidates: list[tuple[str, dict[str, Any]]] = []
    try:
        try:
            api_info = client.view_api(return_format="dict", print_info=False)
        except TypeError:
            api_info = client.view_api(return_format="dict")
    except Exception:
        return candidates

    named = api_info.get("named_endpoints") or {}
    for api_name, spec in named.items():
        params = spec.get("parameters") or []
        if not params:
            continue
        kwargs: dict[str, Any] = {}
        has_image = False
        has_prompt = False
        for p in params:
            pname = str(p.get("parameter_name") or "").strip()
            plower = pname.lower()
            label = str(p.get("label") or "").lower()
            ptype = str(p.get("type") or "").lower()
            if not pname:
                continue
            if not has_image and (
                "file" in ptype
                or "image" in plower
                or "img" in plower
                or "image" in label
            ):
                kwargs[pname] = img_handle
                has_image = True
            elif not has_prompt and (
                ("prompt" in plower and "neg" not in plower)
                or "instruction" in plower
                or ("prompt" in label and "negative" not in label)
            ):
                kwargs[pname] = prompt
                has_prompt = True
            elif "neg" in plower and "prompt" in plower:
                kwargs[pname] = "blurry, distorted, low quality, changed background"
            elif "strength" in plower or "denoise" in plower:
                kwargs[pname] = strength
            elif plower == "seed":
                kwargs[pname] = seed
            elif "random" in plower and "seed" in plower:
                kwargs[pname] = False
        if has_image and has_prompt:
            candidates.append((api_name, kwargs))
    candidates.sort(
        key=lambda item: (
            0
            if any(k in item[0].lower() for k in ("edit", "infer", "predict", "generate"))
            else 1
        )
    )
    return candidates


# ---------------------------------------------------------------------------
# Route 1: Hugging Face Spaces via gradio_client (free, no API key required)
# ---------------------------------------------------------------------------
def call_gradio_hf(
    input_img_path: str,
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    from gradio_client import handle_file

    space_ids: list[str] = list(
        config.get("space_ids")
        or [config.get("space_id", "multimodalart/stable-diffusion-xl")]
    )
    strength = float(config.get("denoising_strength", DEFAULT_DENOISING_STRENGTH))
    seed = int(config.get("seed", DEFAULT_SEED))
    img_handle = handle_file(input_img_path)

    space_timeout = float(config.get("space_timeout_sec", 45))
    last_err: Exception | None = None
    result: Any = None
    for space_id in space_ids:
        def _run_space(sid: str = space_id) -> Any:
            client = _make_gradio_client(sid)
            attempts: list[Callable[[], Any]] = []
            for api_name, kwargs in _discover_img2img_kwargs(client, img_handle, prompt, strength, seed):
                attempts.append(lambda name=api_name, kw=kwargs: client.predict(**kw, api_name=name))
            attempts.extend(
                [
                    lambda: client.predict(
                        image=img_handle,
                        prompt=prompt,
                        negative_prompt="blurry, distorted, low quality, changed background",
                        strength=strength,
                        seed=seed,
                        api_name="/predict",
                    ),
                    lambda: client.predict(
                        input_image=img_handle,
                        prompt=prompt,
                        seed=seed,
                        randomize_seed=False,
                        api_name="/infer",
                    ),
                    lambda: client.predict(
                        img_handle,
                        prompt,
                        "",
                        strength,
                        7.5,
                        seed,
                        api_name="/predict",
                    ),
                ]
            )
            inner_err: Exception | None = None
            for attempt in attempts:
                try:
                    return attempt()
                except Exception as exc:
                    inner_err = exc
                    if "429" in str(exc) or "rate limit" in str(exc).lower() or "zerogpu" in str(exc).lower():
                        break
                    continue
            raise RuntimeError(f"Gradio space '{sid}' failed: {inner_err}")

        try:
            print(f"[gradio_hf] Trying space '{space_id}' (timeout {space_timeout:.0f}s)...")
            result = _run_with_timeout(_run_space, space_timeout, label=f"gradio:{space_id}")
            if result is not None:
                break
        except Exception as exc:
            last_err = exc
            print(f"[gradio_hf] Skipping '{space_id}': {exc}")
            continue

    if result is None:
        if last_err and ("429" in str(last_err) or "rate limit" in str(last_err).lower()):
            raise RateLimitError(f"gradio_hf rate limit across {space_ids}: {last_err}") from last_err
        raise RuntimeError(f"Gradio spaces {space_ids} prediction failed: {last_err}")

    out_ref = _parse_gradio_output_path(result)
    if out_ref.startswith("http://") or out_ref.startswith("https://"):
        resp = requests.get(out_ref, timeout=60)
        resp.raise_for_status()
        return _save_image_bytes(resp.content, output_path)

    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    # Re-encode through Pillow so format always matches output_path extension
    with Image.open(out_ref) as img:
        rgb = img.convert("RGB")
        ext = dest.suffix.lower()
        fmt = "JPEG" if ext in (".jpg", ".jpeg") else "PNG"
        rgb.save(dest, format=fmt)
    if not dest.exists() or dest.stat().st_size == 0:
        shutil.copyfile(out_ref, dest)
    return str(dest)


# ---------------------------------------------------------------------------
# Route 2: Cloudflare Workers AI (free-tier native Neurons)
# ---------------------------------------------------------------------------
def call_cloudflare(
    input_img_path: str,
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
    api_token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
    if not account_id or not api_token:
        raise RuntimeError(
            "Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN environment variable."
        )
    if "/" in account_id or "http" in account_id.lower():
        raise RuntimeError("CLOUDFLARE_ACCOUNT_ID must be the raw Account ID without URL or slashes.")

    models = config.get(
        "models",
        [
            "@cf/stabilityai/stable-diffusion-xl-base-1.0",
            "@cf/black-forest-labs/flux-2-klein-9b",
        ],
    )
    strength = float(config.get("denoising_strength", DEFAULT_DENOISING_STRENGTH))
    seed = int(config.get("seed", DEFAULT_SEED))
    width = int(config.get("width", 576))
    height = int(config.get("height", 1024))
    headers = {"Authorization": f"Bearer {api_token}"}

    last_err: Exception | None = None
    for model in models:
        url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}"
        try:
            ref_bytes = _encode_reference_jpeg(input_img_path, max_side=512)
            if "flux-2" in model:
                # FLUX.2 native Cloudflare models require multipart/form-data with input_image_0
                data = {
                    "prompt": prompt,
                    "width": str(width),
                    "height": str(height),
                    "seed": str(seed),
                }
                response = requests.post(
                    url,
                    headers=headers,
                    data=data,
                    files={"input_image_0": ("reference.jpg", ref_bytes, "image/jpeg")},
                    timeout=DEFAULT_TIMEOUT_SEC,
                )
            else:
                # SDXL base 1.0 img2img JSON payload
                b64_img = base64.b64encode(ref_bytes).decode("ascii")
                payload = {
                    "prompt": prompt,
                    "image_b64": b64_img,
                    "strength": strength,
                    "num_steps": 20,
                    "guidance": 7.5,
                    "width": width,
                    "height": height,
                }
                response = requests.post(
                    url,
                    headers={**headers, "Content-Type": "application/json"},
                    json=payload,
                    timeout=DEFAULT_TIMEOUT_SEC,
                )

            _check_http_error(response, f"cloudflare:{model}")
            return _decode_and_save_response(response, output_path)
        except (RateLimitError, QuotaExhaustedError):
            raise
        except Exception as exc:
            last_err = exc
            continue

    raise RuntimeError(f"All Cloudflare models failed: {last_err}")


# ---------------------------------------------------------------------------
# Route 3: Stability AI REST API v2beta (paid / high-reliability fallback)
# ---------------------------------------------------------------------------
def call_stability_ai(
    input_img_path: str,
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    api_key = os.environ.get("STABILITY_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Missing STABILITY_API_KEY environment variable.")

    endpoint = config.get(
        "endpoint",
        "https://api.stability.ai/v2beta/stable-image/generate/sd3",
    )
    model = config.get("model", "sd3")
    strength = float(config.get("denoising_strength", DEFAULT_DENOISING_STRENGTH))
    seed = int(config.get("seed", DEFAULT_SEED))
    output_format = "jpeg" if Path(output_path).suffix.lower() in (".jpg", ".jpeg") else "png"

    ref_bytes = _encode_reference_jpeg(input_img_path, max_side=1024)
    response = requests.post(
        endpoint,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
        },
        files={"image": ("reference.jpg", ref_bytes, "image/jpeg")},
        data={
            "mode": "image-to-image",
            "model": model,
            "prompt": prompt,
            "strength": str(strength),
            "seed": str(seed),
            "output_format": output_format,
        },
        timeout=DEFAULT_TIMEOUT_SEC,
    )
    _check_http_error(response, "stability_ai")
    return _decode_and_save_response(response, output_path)


# ---------------------------------------------------------------------------
# Configurable Priority Route List (swap or add new routes here easily)
# ---------------------------------------------------------------------------
@dataclass
class ImageRoute:
    name: str
    handler: Callable[[str, str, str, dict[str, Any]], str]
    max_retries: int = DEFAULT_MAX_RETRIES
    config: dict[str, Any] = field(default_factory=dict)


DEFAULT_ROUTES: list[ImageRoute] = [
    ImageRoute(
        name="gradio_hf",
        handler=call_gradio_hf,
        max_retries=0,
        config={
            "space_ids": [
                "black-forest-labs/FLUX.1-Kontext-Dev",
                "Qwen/Qwen-Image-Edit",
                "multimodalart/stable-diffusion-xl",
            ],
            "denoising_strength": DEFAULT_DENOISING_STRENGTH,
            "seed": DEFAULT_SEED,
            "space_timeout_sec": 45,
        },
    ),
    ImageRoute(
        name="ai_horde",
        handler=call_ai_horde_img2img,
        max_retries=0,
        config={
            "denoising_strength": DEFAULT_DENOISING_STRENGTH,
            "seed": DEFAULT_SEED,
            "width": 576,
            "height": 1024,
            "steps": 16,
            "timeout_sec": 70,
        },
    ),
    ImageRoute(
        name="cloudflare",
        handler=call_cloudflare,
        max_retries=0,
        config={
            "models": [
                "@cf/stabilityai/stable-diffusion-xl-base-1.0",
                "@cf/black-forest-labs/flux-2-klein-9b",
            ],
            "denoising_strength": DEFAULT_DENOISING_STRENGTH,
            "seed": DEFAULT_SEED,
            "width": 576,
            "height": 1024,
        },
    ),
    ImageRoute(
        name="stability_ai",
        handler=call_stability_ai,
        max_retries=0,
        config={
            "endpoint": "https://api.stability.ai/v2beta/stable-image/generate/sd3",
            "model": "sd3",
            "denoising_strength": DEFAULT_DENOISING_STRENGTH,
            "seed": DEFAULT_SEED,
        },
    ),
]


def generate_image(
    input_img_path: str,
    prompt: str,
    output_path: str,
    routes: list[ImageRoute] | None = None,
    enforce_lock_phrase: bool = True,
) -> dict[str, Any]:
    """Run redundant Image-to-Image generation across configured routes in priority order."""
    if not os.path.exists(input_img_path):
        report = {
            "status": "failed",
            "route_used": None,
            "image_saved_to": "",
            "errors": [f"Input image not found: {input_img_path}"],
        }
        print(json.dumps(report, indent=2))
        return report

    final_prompt = ensure_lock_command(prompt) if enforce_lock_phrase else prompt.strip()
    active_routes = routes if routes is not None else DEFAULT_ROUTES
    errors: list[str] = []

    for route in active_routes:
        total_attempts = 1 + max(0, route.max_retries)
        for attempt in range(1, total_attempts + 1):
            try:
                print(
                    f"[pipeline] Trying route '{route.name}' "
                    f"(attempt {attempt}/{total_attempts})..."
                )
                saved_path = route.handler(
                    input_img_path,
                    final_prompt,
                    output_path,
                    route.config,
                )
                report = {
                    "status": "success",
                    "route_used": route.name,
                    "image_saved_to": saved_path,
                    "errors": errors,
                }
                print(json.dumps(report, indent=2))
                return report
            except QuotaExhaustedError as exc:
                err_msg = f"{route.name} (attempt {attempt}): {exc}"
                errors.append(err_msg)
                print(f"[pipeline] Quota exhausted (skipping retries): {err_msg}")
                break
            except RateLimitError as exc:
                err_msg = f"{route.name} (attempt {attempt}): {exc}"
                errors.append(err_msg)
                print(f"[pipeline] Rate limited: {err_msg}")
                if attempt < total_attempts:
                    wait_s = exc.retry_after if exc.retry_after is not None else float(2 ** attempt)
                    wait_s = max(1.0, min(wait_s, 30.0))
                    print(f"[pipeline] Waiting {wait_s:.1f}s before retrying '{route.name}'...")
                    time.sleep(wait_s)
            except Exception as exc:
                err_msg = f"{route.name} (attempt {attempt}): {exc}"
                errors.append(err_msg)
                print(f"[pipeline] Failed: {err_msg}")
                if _is_non_retryable_error(exc):
                    break
                if attempt < total_attempts:
                    backoff = float(2 ** attempt)
                    print(f"[pipeline] Backing off {backoff:.1f}s before retrying '{route.name}'...")
                    time.sleep(backoff)

    report = {
        "status": "failed",
        "route_used": None,
        "image_saved_to": "",
        "errors": errors,
    }
    print(json.dumps(report, indent=2))
    return report


# ---------------------------------------------------------------------------
# Redundant Text-to-Image Routes (used for base room & item previews)
# Priority:
#   1. gradio_flux_schnell — Free HF Space (black-forest-labs/FLUX.1-schnell)
#   2. pollinations        — Free no-key endpoint (image.pollinations.ai)
#   3. cloudflare          — Cloudflare Workers AI free-tier daily Neurons
#   4. stability_ai        — Stability AI SD3 REST API (optional paid fallback)
# ---------------------------------------------------------------------------
def _make_gradio_client(space_id: str) -> Any:
    from gradio_client import Client

    hf_token = os.environ.get("HF_TOKEN", "").strip() or None
    if hf_token:
        try:
            return Client(space_id, token=hf_token)
        except TypeError:
            try:
                return Client(space_id, hf_token=hf_token)
            except Exception as exc:
                if _is_non_retryable_error(exc):
                    print(f"[gradio] HF_TOKEN rejected on '{space_id}', retrying anonymously...")
                    return Client(space_id)
                raise
        except Exception as exc:
            if _is_non_retryable_error(exc):
                print(f"[gradio] HF_TOKEN rejected on '{space_id}', retrying anonymously...")
                return Client(space_id)
            raise
    return Client(space_id)


def _save_gradio_result(result: Any, output_path: str) -> str:
    out_ref = _parse_gradio_output_path(result)
    if out_ref.startswith("http://") or out_ref.startswith("https://"):
        resp = requests.get(out_ref, timeout=60)
        resp.raise_for_status()
        return _save_image_bytes(resp.content, output_path)

    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(out_ref) as img:
        rgb = img.convert("RGB")
        ext = dest.suffix.lower()
        fmt = "JPEG" if ext in (".jpg", ".jpeg") else "PNG"
        rgb.save(dest, format=fmt)
    if not dest.exists() or dest.stat().st_size == 0:
        shutil.copyfile(out_ref, dest)
    return str(dest)


def call_gradio_flux_schnell_txt2img(
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    space_id = config.get("space_id", "black-forest-labs/FLUX.1-schnell")
    width = int(config.get("width", 576))
    height = int(config.get("height", 1024))
    seed = int(config.get("seed", DEFAULT_SEED))
    steps = int(config.get("num_inference_steps", 4))

    timeout_sec = float(config.get("space_timeout_sec", 35))

    def _run_flux() -> Any:
        client = _make_gradio_client(space_id)
        return client.predict(
            prompt=prompt,
            seed=seed,
            randomize_seed=False,
            width=width,
            height=height,
            num_inference_steps=steps,
            api_name="/infer",
        )

    try:
        result = _run_with_timeout(_run_flux, timeout_sec, label=f"gradio:{space_id}")
    except Exception as exc:
        msg = str(exc).lower()
        if "429" in msg or "rate limit" in msg or "quota" in msg or "zerogpu" in msg:
            raise RateLimitError(f"gradio_flux_schnell limit: {exc}") from exc
        raise RuntimeError(f"Gradio space '{space_id}' failed: {exc}") from exc
    return _save_gradio_result(result, output_path)


def call_pollinations_txt2img(
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    width = int(config.get("width", 576))
    height = int(config.get("height", 1024))
    seed = int(config.get("seed", DEFAULT_SEED))
    preferred = str(config.get("model", "flux")).strip()

    models_to_try: list[str | None] = []
    for candidate in (preferred, "sana", None):
        if candidate not in models_to_try:
            models_to_try.append(candidate)

    encoded_prompt = quote(prompt[:1000], safe="")
    url = f"https://image.pollinations.ai/prompt/{encoded_prompt}"
    headers = {"User-Agent": "Mozilla/5.0 (compatible; RoomMakeoverPipeline/1.0)"}

    last_err: Exception | None = None
    for model in models_to_try:
        params: dict[str, Any] = {
            "width": width,
            "height": height,
            "seed": seed,
            "nologo": "true",
        }
        if model:
            params["model"] = model
        try:
            response = requests.get(
                url,
                params=params,
                headers=headers,
                timeout=25,
            )
            _check_http_error(response, f"pollinations:{model or 'default'}")
            content_type = response.headers.get("Content-Type", "").lower()
            if not response.content or ("image/" not in content_type and len(response.content) < 2048):
                raise RuntimeError(
                    f"Pollinations did not return an image (Content-Type={content_type or 'unknown'})."
                )
            return _save_image_bytes(response.content, output_path)
        except Exception as exc:
            last_err = exc
            continue

    raise RuntimeError(f"Pollinations failed across models: {last_err}")


def call_cloudflare_txt2img(
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    account_id = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "").strip()
    api_token = os.environ.get("CLOUDFLARE_API_TOKEN", "").strip()
    if not account_id or not api_token:
        raise RuntimeError(
            "Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN environment variable."
        )
    if "/" in account_id or "http" in account_id.lower():
        raise RuntimeError("CLOUDFLARE_ACCOUNT_ID must be the raw Account ID without URL or slashes.")

    model = config.get("model", "@cf/black-forest-labs/flux-2-klein-9b")
    width = int(config.get("width", 576))
    height = int(config.get("height", 1024))
    seed = int(config.get("seed", DEFAULT_SEED))
    url = f"https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/run/{model}"

    multipart_fields = [
        ("prompt", (None, prompt[:2000])),
        ("width", (None, str(width))),
        ("height", (None, str(height))),
        ("seed", (None, str(seed))),
    ]
    response = requests.post(
        url,
        headers={"Authorization": f"Bearer {api_token}"},
        files=multipart_fields,
        timeout=DEFAULT_TIMEOUT_SEC,
    )
    _check_http_error(response, f"cloudflare:{model}")
    return _decode_and_save_response(response, output_path)


def call_stability_ai_txt2img(
    prompt: str,
    output_path: str,
    config: dict[str, Any],
) -> str:
    api_key = os.environ.get("STABILITY_API_KEY", "").strip()
    if not api_key:
        raise RuntimeError("Missing STABILITY_API_KEY environment variable.")

    endpoint = config.get(
        "endpoint",
        "https://api.stability.ai/v2beta/stable-image/generate/sd3",
    )
    model = config.get("model", "sd3")
    width = int(config.get("width", 576))
    height = int(config.get("height", 1024))
    seed = int(config.get("seed", DEFAULT_SEED))
    aspect_ratio = "9:16" if height > width else ("16:9" if width > height else "1:1")
    output_format = "jpeg" if Path(output_path).suffix.lower() in (".jpg", ".jpeg") else "png"

    response = requests.post(
        endpoint,
        headers={
            "Authorization": f"Bearer {api_key}",
            "Accept": "application/json",
        },
        files={"none": ("", b"")},
        data={
            "mode": "text-to-image",
            "model": model,
            "prompt": prompt,
            "aspect_ratio": aspect_ratio,
            "seed": str(seed),
            "output_format": output_format,
        },
        timeout=DEFAULT_TIMEOUT_SEC,
    )
    _check_http_error(response, "stability_ai")
    return _decode_and_save_response(response, output_path)


@dataclass
class TextToImageRoute:
    name: str
    handler: Callable[[str, str, dict[str, Any]], str]
    max_retries: int = DEFAULT_MAX_RETRIES
    config: dict[str, Any] = field(default_factory=dict)


DEFAULT_TXT2IMG_ROUTES: list[TextToImageRoute] = [
    TextToImageRoute(
        name="pollinations",
        handler=call_pollinations_txt2img,
        max_retries=0,
        config={"model": "flux"},
    ),
    TextToImageRoute(
        name="gradio_flux_schnell",
        handler=call_gradio_flux_schnell_txt2img,
        max_retries=0,
        config={
            "space_id": "black-forest-labs/FLUX.1-schnell",
            "num_inference_steps": 4,
            "space_timeout_sec": 35,
        },
    ),
    TextToImageRoute(
        name="ai_horde",
        handler=call_ai_horde_txt2img,
        max_retries=0,
        config={"steps": 16, "timeout_sec": 70},
    ),
    TextToImageRoute(
        name="cloudflare",
        handler=call_cloudflare_txt2img,
        max_retries=0,
        config={"model": "@cf/black-forest-labs/flux-2-klein-9b"},
    ),
    TextToImageRoute(
        name="stability_ai",
        handler=call_stability_ai_txt2img,
        max_retries=0,
        config={
            "endpoint": "https://api.stability.ai/v2beta/stable-image/generate/sd3",
            "model": "sd3",
        },
    ),
]


def generate_text_to_image(
    prompt: str,
    output_path: str,
    width: int = 576,
    height: int = 1024,
    seed: int = DEFAULT_SEED,
    routes: list[TextToImageRoute] | None = None,
) -> dict[str, Any]:
    """Run redundant text-to-image generation across free-first routes."""
    active_routes = routes if routes is not None else DEFAULT_TXT2IMG_ROUTES
    errors: list[str] = []

    for route in active_routes:
        total_attempts = 1 + max(0, route.max_retries)
        cfg = {**route.config, "width": width, "height": height, "seed": seed}
        for attempt in range(1, total_attempts + 1):
            try:
                print(
                    f"[txt2img] Trying route '{route.name}' "
                    f"(attempt {attempt}/{total_attempts})..."
                )
                saved_path = route.handler(prompt, output_path, cfg)
                report = {
                    "status": "success",
                    "route_used": route.name,
                    "image_saved_to": saved_path,
                    "errors": errors,
                }
                print(json.dumps(report, indent=2))
                return report
            except QuotaExhaustedError as exc:
                err_msg = f"{route.name} (attempt {attempt}): {exc}"
                errors.append(err_msg)
                print(f"[txt2img] Quota exhausted (skipping retries): {err_msg}")
                break
            except RateLimitError as exc:
                err_msg = f"{route.name} (attempt {attempt}): {exc}"
                errors.append(err_msg)
                print(f"[txt2img] Rate limited: {err_msg}")
                if attempt < total_attempts:
                    wait_s = exc.retry_after if exc.retry_after is not None else float(2 ** attempt)
                    wait_s = max(1.0, min(wait_s, 30.0))
                    print(f"[txt2img] Waiting {wait_s:.1f}s before retrying '{route.name}'...")
                    time.sleep(wait_s)
            except Exception as exc:
                err_msg = f"{route.name} (attempt {attempt}): {exc}"
                errors.append(err_msg)
                print(f"[txt2img] Failed: {err_msg}")
                if _is_non_retryable_error(exc):
                    break
                if attempt < total_attempts:
                    backoff = float(2 ** attempt)
                    print(f"[txt2img] Backing off {backoff:.1f}s before retrying '{route.name}'...")
                    time.sleep(backoff)

    report = {
        "status": "failed",
        "route_used": None,
        "image_saved_to": "",
        "errors": errors,
    }
    print(json.dumps(report, indent=2))
    return report


def _cli() -> int:
    if len(sys.argv) < 4:
        print(
            "Usage: python image_pipeline.py <input_img_path> <prompt> <output_path>",
            file=sys.stderr,
        )
        return 2

    result = generate_image(
        input_img_path=sys.argv[1],
        prompt=sys.argv[2],
        output_path=sys.argv[3],
    )
    return 0 if result["status"] == "success" else 1


if __name__ == "__main__":
    sys.exit(_cli())
