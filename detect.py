"""Detect fillable regions in a PDF page.

All coordinates returned are in PDF points (origin top-left) so the browser
can scale them to the rendered page size.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, asdict

import pymupdf

BLANK_UNDERSCORE_RE = re.compile(r"_{4,}")
BLANK_DOT_RE = re.compile(r"\.{5,}")
SIGNATURE_RE = re.compile(r"signature|signed|sign here|autograph", re.IGNORECASE)
DATE_RE = re.compile(r"\bdate\b", re.IGNORECASE)
TICK_CHARS = {"\u2610", "\u2611", "\u2612", "\u25a1", "\u25a0", "\u25fb", "\u25fc"}
MIN_UNDERSCORE_WIDTH = 18.0
MIN_CELL_HEIGHT = 18.0


@dataclass
class DetectedField:
    page: int
    x: float
    y: float
    width: float
    height: float
    kind: str  # text | date | tick | signature
    label: str = ""

    def to_dict(self) -> dict:
        return {
            "page": self.page,
            "x": round(self.x, 2),
            "y": round(self.y, 2),
            "width": round(self.width, 2),
            "height": round(self.height, 2),
            "kind": self.kind,
            "label": self.label,
        }


def _line_blocks(page: pymupdf.Page) -> list[dict]:
    return [b for b in page.get_text("dict")["blocks"] if b.get("type") == 0]


def _span_for_match(line, start, end):
    """Map character offsets within a line to a bounding box."""
    cursor = 0
    boxes = []
    for span in line["spans"]:
        text = span["text"]
        span_start, span_end = cursor, cursor + len(text)
        cursor = span_end
        if span_end <= start or span_start >= end:
            continue
        local_start = max(start, span_start) - span_start
        local_end = min(end, span_end) - span_start
        if local_end <= local_start:
            continue
        width = span["bbox"][2] - span["bbox"][0]
        ratio = width / max(len(text), 1)
        boxes.append((
            span["bbox"][0] + ratio * local_start,
            span["bbox"][1],
            span["bbox"][0] + ratio * local_end,
            span["bbox"][3],
        ))
    if not boxes:
        return None
    return (
        min(b[0] for b in boxes),
        min(b[1] for b in boxes),
        max(b[2] for b in boxes),
        max(b[3] for b in boxes),
    )


def detect_form_widgets(page, page_number):
    fields = []
    for widget in page.widgets() or []:
        rect = widget.rect
        if rect.is_empty or rect.width < 2 or rect.height < 2:
            continue
        kind = "text"
        if widget.field_type == pymupdf.PDF_WIDGET_TYPE_CHECKBOX:
            kind = "tick"
        elif widget.field_type == pymupdf.PDF_WIDGET_TYPE_SIGNATURE:
            kind = "signature"
        fields.append(DetectedField(
            page=page_number, x=rect.x0, y=rect.y0,
            width=rect.width, height=rect.height,
            kind=kind, label=widget.field_name or "",
        ))
    return fields


def _context_left_of(words, x0, y0, y1):
    """Text on the same line immediately left of x0 (labels are often split
    into a separate block from the blank they describe)."""
    same_line = [
        w for w in words
        if w[4].strip()
        and abs(w[1] - y0) < 6
        and w[2] <= x0 + 2
    ]
    same_line.sort(key=lambda w: w[0])
    return " ".join(w[4] for w in same_line).strip()


def detect_blank_lines(page, page_number):
    fields = []
    words = page.get_text("words")
    for block in _line_blocks(page):
        for line in block["lines"]:
            line_text = "".join(span["text"] for span in line["spans"])
            matches = list(BLANK_UNDERSCORE_RE.finditer(line_text))
            matches += list(BLANK_DOT_RE.finditer(line_text))
            for match in matches:
                box = _span_for_match(line, match.start(), match.end())
                if box is None:
                    continue
                x0, y0, x1, y1 = box
                if x1 - x0 < MIN_UNDERSCORE_WIDTH:
                    continue
                context = line_text[: match.start()].strip()
                if not context:
                    context = _context_left_of(words, x0, y0, y1)
                kind = "text"
                if SIGNATURE_RE.search(context):
                    kind = "signature"
                elif DATE_RE.search(context):
                    kind = "date"
                fields.append(DetectedField(
                    page=page_number, x=x0, y=y0,
                    width=x1 - x0, height=max(y1 - y0, MIN_CELL_HEIGHT),
                    kind=kind, label=context[-60:],
                ))
    return fields


def detect_tick_boxes(page, page_number):
    fields = []
    for block in _line_blocks(page):
        for line in block["lines"]:
            for span in line["spans"]:
                for char in span["text"]:
                    if char in TICK_CHARS:
                        x0, y0, x1, y1 = span["bbox"]
                        size = max(x1 - x0, y1 - y0, 14.0)
                        fields.append(DetectedField(
                            page=page_number, x=x0, y=y0,
                            width=size, height=size, kind="tick",
                        ))
    for drawing in page.get_drawings():
        if drawing.get("type") != "s":
            continue
        rect = drawing["rect"]
        if (6 <= rect.width <= 28 and 6 <= rect.height <= 28
                and abs(rect.width - rect.height) <= 3):
            fields.append(DetectedField(
                page=page_number, x=rect.x0, y=rect.y0,
                width=rect.width, height=rect.height, kind="tick",
            ))
    return fields


def detect_table_cells(page, page_number):
    fields = []
    try:
        tables = page.find_tables()
    except Exception:
        return fields
    for table in tables.tables:
        for row in table.rows:
            for cell in row.cells:
                if cell is None:
                    continue
                rect = pymupdf.Rect(cell)
                if rect.is_empty or rect.width < 12 or rect.height < 8:
                    continue
                if page.get_textbox(rect).strip():
                    continue
                fields.append(DetectedField(
                    page=page_number, x=rect.x0 + 1, y=rect.y0 + 1,
                    width=rect.width - 2, height=rect.height - 2, kind="text",
                ))
    return fields


def detect_signature_lines(page, page_number):
    """Find horizontal rules next to signature-like labels."""
    fields = []
    words = page.get_text("words")
    for drawing in page.get_drawings():
        if drawing.get("type") not in ("s", "fs"):
            continue
        rect = drawing["rect"]
        if rect.width < 60 or rect.height > 6:
            continue
        for word in words:
            if not SIGNATURE_RE.search(word[4]):
                continue
            same_row = abs((word[1] + word[3]) / 2 - (rect.y0 + rect.y1) / 2) < 12
            near = rect.x0 >= word[0] - 10 or rect.x1 <= word[2] + 120
            if same_row and near:
                fields.append(DetectedField(
                    page=page_number, x=rect.x0, y=rect.y0 - 26,
                    width=rect.width, height=26,
                    kind="signature", label=word[4],
                ))
                break
    return fields


def _overlap(a, b):
    ax0, ay0, ax1, ay1 = a.x, a.y, a.x + a.width, a.y + a.height
    bx0, by0, bx1, by1 = b.x, b.y, b.x + b.width, b.y + b.height
    ix = max(0.0, min(ax1, bx1) - max(ax0, bx0))
    iy = max(0.0, min(ay1, by1) - max(ay0, by0))
    inter = ix * iy
    if inter <= 0:
        return 0.0
    smaller = min(a.width * a.height, b.width * b.height)
    return inter / smaller if smaller else 0.0


def detect_document(pdf_path):
    """Detect fillable regions on every page. Returns page sizes and fields."""
    document = pymupdf.open(pdf_path)
    pages = []
    fields = []
    try:
        for index, page in enumerate(document):
            pages.append({"width": page.rect.width, "height": page.rect.height})
            page_fields = (
                detect_form_widgets(page, index)
                + detect_blank_lines(page, index)
                + detect_table_cells(page, index)
                + detect_tick_boxes(page, index)
                + detect_signature_lines(page, index)
            )
            kept = []
            for field in page_fields:
                if any(_overlap(field, other) > 0.6 for other in kept):
                    continue
                kept.append(field)
            fields.extend(f.to_dict() for f in kept)
    finally:
        document.close()
    return {"pages": pages, "fields": fields}
