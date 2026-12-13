"""Write filled values into a PDF and save a new file without overwriting."""
from __future__ import annotations

import base64
import re
from pathlib import Path

import pymupdf

SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")
TICK_FONT = "ZapfDingbats"
TICK_CHAR = "\u2714"
MIN_FONT_SIZE = 6.0


class SaveError(RuntimeError):
    """Raised when a filled document cannot be saved."""


def _safe_stem(name):
    stem = SAFE_NAME_RE.sub("_", Path(name).stem).strip("._")
    return stem[:80] or "document"


def unique_output_path(saved_dir, original_name):
    """Return a path in saved_dir that never overwrites an existing file."""
    saved_dir.mkdir(parents=True, exist_ok=True)
    stem = _safe_stem(original_name)
    candidate = saved_dir / f"{stem}_filled.pdf"
    counter = 2
    while candidate.exists():
        candidate = saved_dir / f"{stem}_filled_{counter}.pdf"
        counter += 1
    return candidate


def _decode_image(data_url):
    if not isinstance(data_url, str) or not data_url.startswith("data:image/"):
        raise SaveError("Signature image must be a data URL.")
    header, _, payload = data_url.partition(",")
    if ";base64" not in header:
        raise SaveError("Signature image must be base64 encoded.")
    try:
        return base64.b64decode(payload, validate=True)
    except Exception as exc:
        raise SaveError("Signature image is not valid base64.") from exc


def _rect_for(field):
    return pymupdf.Rect(
        float(field["x"]),
        float(field["y"]),
        float(field["x"]) + float(field["width"]),
        float(field["y"]) + float(field["height"]),
    )


def _fit_font_size(text, width, height, requested):
    size = min(max(float(requested), MIN_FONT_SIZE), max(height * 0.85, MIN_FONT_SIZE))
    while size > MIN_FONT_SIZE:
        if pymupdf.get_text_length(text, fontname="helv", fontsize=size) <= width - 4:
            break
        size -= 0.5
    return max(size, MIN_FONT_SIZE)


def _insert_text(page, field, fontname="helv", color=(0, 0, 0)):
    rect = _rect_for(field)
    text = str(field.get("value", ""))
    if rect.is_empty or not text:
        return
    size = _fit_font_size(text, rect.width, rect.height, field.get("fontSize", 12))
    while size >= MIN_FONT_SIZE:
        result = page.insert_textbox(
            rect, text, fontname=fontname, fontsize=size,
            color=color, align=pymupdf.TEXT_ALIGN_LEFT,
        )
        if result >= 0:
            return
        size -= 1
    page.insert_text(
        (rect.x0 + 2, rect.y1 - 3), text,
        fontname=fontname, fontsize=MIN_FONT_SIZE, color=color,
    )


def _insert_tick(page, field):
    if not field.get("value"):
        return
    rect = _rect_for(field)
    if rect.is_empty:
        return
    font_size = max(min(rect.width, rect.height) * 0.9, MIN_FONT_SIZE)
    page.insert_textbox(
        rect, TICK_CHAR, fontname=TICK_FONT, fontsize=font_size,
        color=(0, 0, 0), align=pymupdf.TEXT_ALIGN_CENTER,
    )


def _insert_signature(page, field):
    rect = _rect_for(field)
    if rect.is_empty:
        return
    signature = field.get("signature") or {}
    if signature.get("type") == "image" and signature.get("data"):
        page.insert_image(
            rect, stream=_decode_image(signature["data"]), keep_proportion=True,
        )
        return
    _insert_text(page, field, fontname="tiit", color=(0, 0, 0.4))


def save_filled_pdf(source_pdf, saved_dir, original_name, fields):
    """Apply field values to a copy of the PDF and save it as a new file."""
    output_path = unique_output_path(Path(saved_dir), original_name)
    document = pymupdf.open(source_pdf)
    try:
        for field in fields:
            try:
                page_number = int(field.get("page", 0))
            except (TypeError, ValueError):
                continue
            if not 0 <= page_number < len(document):
                continue
            page = document[page_number]
            kind = field.get("kind", "text")
            if kind == "signature":
                _insert_signature(page, field)
            elif kind == "tick":
                _insert_tick(page, field)
            else:
                _insert_text(page, field)
        document.save(output_path, garbage=4, deflate=True)
    finally:
        document.close()
    if not output_path.exists() or output_path.stat().st_size == 0:
        raise SaveError("Saving the PDF failed.")
    return output_path
