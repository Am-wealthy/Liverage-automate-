"""Image-to-Video animation via Stability AI SVD XT 1.1 Hugging Face Space.

Uses gradio_client with automatic API schema discovery, HF_TOKEN anonymous
fallback, and backup public SVD Spaces. Returns the saved MP4 path on success
or None if remote video Spaces are unavailable so callers can fall back cleanly.

Install dependencies:
  pip install gradio_client requests
"""

from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path
from typing import Any, Callable

import requests

from image_pipeline import _make_gradio_client, _run_with_timeout

DEFAULT_VIDEO_SPACES = [
    "stabilityai/stable-video-diffusion-img2vid-xt-1-1",
    "mediasynthesismuseum/stable-video-diffusion",
    "multimodalart/stable-video-diffusion",
]


def _extract_video_ref(obj: Any) -> str | None:
    if isinstance(obj, str) and obj.strip():
        return obj.strip()
    if hasattr(obj, "name") and isinstance(getattr(obj, "name"), str):
        val = obj.name.strip()
        if val:
            return val
    if isinstance(obj, dict):
        for key in ("video", "path", "url", "name"):
            val = obj.get(key)
            if isinstance(val, str) and val.strip():
                return val.strip()
            if isinstance(val, dict):
                nested = _extract_video_ref(val)
                if nested:
                    return nested
        if "value" in obj:
            return _extract_video_ref(obj["value"])
    if isinstance(obj, (list, tuple)):
        for item in obj:
            found = _extract_video_ref(item)
            if found:
                return found
    return None


def _save_video_ref(ref: str, output_path: str) -> str:
    dest = Path(output_path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if ref.startswith("http://") or ref.startswith("https://"):
        resp = requests.get(ref, timeout=120)
        resp.raise_for_status()
        dest.write_bytes(resp.content)
        return str(dest)
    if not os.path.exists(ref):
        raise RuntimeError(f"Gradio returned missing video file: {ref}")
    if os.path.abspath(ref) != os.path.abspath(dest):
        shutil.copyfile(ref, dest)
    return str(dest)


def _discover_video_kwargs(
    client: Any,
    img_handle: Any,
    prompt: str,
    motion_bucket_id: int,
    fps: int,
    num_frames: int,
    seed: int,
    enable_preview: bool,
) -> list[tuple[str, dict[str, Any]]]:
    """Inspect a Space's Gradio API schema to match SVD img2vid parameters dynamically."""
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
        for p in params:
            pname = str(p.get("parameter_name") or "").strip()
            plower = pname.lower()
            label = str(p.get("label") or "").lower()
            ptype = str(p.get("type") or "").lower()
            if not pname:
                continue
            if not has_image and (
                "file" in ptype or "image" in plower or "img" in plower or "image" in label
            ):
                kwargs[pname] = img_handle
                has_image = True
            elif "prompt" in plower or "prompt" in label:
                kwargs[pname] = prompt
            elif "motion" in plower:
                kwargs[pname] = motion_bucket_id
            elif plower in ("fps", "fps_id") or "frames per second" in label:
                kwargs[pname] = fps
            elif "num_frames" in plower or "frames" in plower:
                kwargs[pname] = num_frames
            elif plower == "seed":
                kwargs[pname] = seed
            elif "random" in plower and "seed" in plower:
                kwargs[pname] = seed < 0
            elif "preview" in plower:
                kwargs[pname] = enable_preview
        if has_image:
            candidates.append((api_name, kwargs))

    candidates.sort(
        key=lambda item: (
            0
            if any(k in item[0].lower() for k in ("video", "predict", "generate", "infer"))
            else 1
        )
    )
    return candidates


def generate_video_with_xt(
    input_image_path: str,
    prompt: str = "",
    output_path: str = "generated_video.mp4",
    motion_bucket_id: int = 127,
    fps: int = 6,
    num_frames: int = 12,
    seed: int = -1,
    enable_preview: bool = True,
    space_ids: list[str] | None = None,
    timeout_sec: float = 50.0,
) -> str | None:
    """Generate an animated MP4 clip from a still image using SVD XT 1.1 on Hugging Face."""
    if not os.path.exists(input_image_path):
        print(f"[video] Input image not found: {input_image_path}")
        return None

    from gradio_client import handle_file

    spaces = space_ids if space_ids is not None else DEFAULT_VIDEO_SPACES
    img_handle = handle_file(input_image_path)

    for space_id in spaces:
        print(f"[video] Connecting to {space_id} (timeout {timeout_sec:.0f}s)...")

        def _run_space(sid: str = space_id) -> str | None:
            client = _make_gradio_client(sid)
            attempts: list[Callable[[], Any]] = []
            for api_name, kwargs in _discover_video_kwargs(
                client,
                img_handle,
                prompt,
                motion_bucket_id,
                fps,
                num_frames,
                seed,
                enable_preview,
            ):
                attempts.append(lambda name=api_name, kw=kwargs: client.predict(**kw, api_name=name))
            attempts.extend(
                [
                    lambda: client.predict(
                        img_handle,
                        prompt,
                        motion_bucket_id,
                        fps,
                        num_frames,
                        seed,
                        enable_preview,
                        api_name="/predict",
                    ),
                    lambda: client.predict(
                        input_image=img_handle,
                        motion_bucket_id=motion_bucket_id,
                        fps=fps,
                        num_frames=num_frames,
                        api_name="/predict",
                    ),
                    lambda: client.predict(
                        image=img_handle,
                        motion_bucket_id=motion_bucket_id,
                        fps_id=fps,
                        seed=seed,
                        api_name="/video",
                    ),
                ]
            )
            for attempt in attempts:
                try:
                    result = attempt()
                    ref = _extract_video_ref(result)
                    if not ref:
                        continue
                    return _save_video_ref(ref, output_path)
                except Exception as exc:
                    err_lower = str(exc).lower()
                    if (
                        "429" in err_lower
                        or "quota" in err_lower
                        or "zerogpu" in err_lower
                        or "invalid username or password" in err_lower
                        or "unauthorized" in err_lower
                    ):
                        raise
                    continue
            return None

        try:
            saved = _run_with_timeout(_run_space, timeout_sec, label=f"video:{space_id}")
            if saved:
                print(f"[video] Success! Animated video saved to {saved} via {space_id}")
                return saved
            print(f"[video] Space {space_id} returned no video file.")
        except Exception as exc:
            print(f"[video] Skipping {space_id}: {exc}")

    print("[video] All remote SVD Spaces unavailable; returning None for fallback.")
    return None


if __name__ == "__main__":
    if len(sys.argv) >= 2:
        in_path = sys.argv[1]
        in_prompt = sys.argv[2] if len(sys.argv) >= 3 else "Cinematic shot, slow motion"
        out_path = sys.argv[3] if len(sys.argv) >= 4 else "generated_video.mp4"
        res = generate_video_with_xt(in_path, in_prompt, output_path=out_path)
        sys.exit(0 if res else 1)
    if os.path.exists("input.jpg"):
        res = generate_video_with_xt("input.jpg", "Cinematic shot, slow motion")
        sys.exit(0 if res else 1)
    print("Please place an 'input.jpg' file in the directory or pass <image_path> [prompt] [output_path].")
    sys.exit(2)
