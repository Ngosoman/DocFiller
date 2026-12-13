"""Minimal .docx -> PDF renderer used only when Word/LibreOffice is absent.

Handles paragraphs and simple tables. It is not a full Word layout engine.
"""
from __future__ import annotations

from pathlib import Path

import pymupdf

PAGE_WIDTH = 612
PAGE_HEIGHT = 792
MARGIN = 54
FONT_SIZE = 11
LINE_HEIGHT = 16
TABLE_ROW_HEIGHT = 24
MAX_CHARS_PER_LINE = 95


def _wrap(text):
    words = text.split()
    if not words:
        return [""]
    lines = [words[0]]
    for word in words[1:]:
        if len(lines[-1]) + 1 + len(word) <= MAX_CHARS_PER_LINE:
            lines[-1] += " " + word
        else:
            lines.append(word)
    return lines


def _new_page(document):
    return document.new_page(width=PAGE_WIDTH, height=PAGE_HEIGHT)


def _ensure_space(document, page, y, needed):
    if y + needed <= PAGE_HEIGHT - MARGIN:
        return page, y
    return _new_page(document), MARGIN + FONT_SIZE


def _draw_text(document, page, y, text, bold=False):
    fontname = "hebo" if bold else "helv"
    for line in _wrap(text):
        page, y = _ensure_space(document, page, y, LINE_HEIGHT)
        page.insert_text((MARGIN, y), line, fontname=fontname, fontsize=FONT_SIZE)
        y += LINE_HEIGHT
    return page, y


def _draw_table(document, page, y, table):
    rows = [[cell.text.strip() for cell in row.cells] for row in table.rows]
    if not rows:
        return page, y
    columns = max(len(row) for row in rows)
    width = (PAGE_WIDTH - 2 * MARGIN) / columns
    for row in rows:
        page, y = _ensure_space(document, page, y, TABLE_ROW_HEIGHT)
        for index in range(columns):
            x = MARGIN + index * width
            rect = pymupdf.Rect(x, y, x + width, y + TABLE_ROW_HEIGHT)
            page.draw_rect(rect, color=(0, 0, 0), width=0.6)
            text = row[index] if index < len(row) else ""
            if text:
                page.insert_textbox(
                    rect + (3, 2, -3, -2), text, fontname="helv",
                    fontsize=FONT_SIZE - 1, color=(0, 0, 0),
                )
        y += TABLE_ROW_HEIGHT
    return page, y + 6


def render_docx_to_pdf(source, target):
    from docx import Document
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    source = Path(source)
    target = Path(target)
    docx_document = Document(str(source))
    pdf = pymupdf.open()
    page = _new_page(pdf)
    y = MARGIN + FONT_SIZE

    for block in docx_document.element.body.iterchildren():
        if block.tag.endswith("}p"):
            paragraph = Paragraph(block, docx_document)
            text = paragraph.text
            if text.strip():
                page, y = _draw_text(pdf, page, y, text)
            else:
                y += LINE_HEIGHT / 2
        elif block.tag.endswith("}tbl"):
            page, y = _draw_table(pdf, page, y, Table(block, docx_document))
            y += 6

    target.parent.mkdir(parents=True, exist_ok=True)
    pdf.save(target)
    pdf.close()
