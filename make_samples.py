"""Create sample PDF and Word forms for testing DocFiller."""
from pathlib import Path
import zipfile

import pymupdf

SAMPLES = Path(__file__).resolve().parent / "samples"
SAMPLES.mkdir(exist_ok=True)

PDF_PATH = SAMPLES / "sample_form.pdf"
DOCX_PATH = SAMPLES / "sample_form.docx"


def make_pdf_form():
    doc = pymupdf.open()
    page = doc.new_page(width=612, height=792)
    page.insert_text((72, 72), "DocFiller Sample Form", fontsize=20, fontname="helv")
    page.insert_text((72, 108), "Full name:", fontsize=12)
    page.insert_text((160, 108), "______________________________", fontsize=12)
    page.insert_text((72, 140), "Date:", fontsize=12)
    page.insert_text((160, 140), "..............", fontsize=12)
    page.insert_text((72, 172), "Signature:", fontsize=12)
    page.insert_text((160, 172), "______________________________", fontsize=12)
    page.insert_text((72, 204), "I agree to the terms", fontsize=12)
    page.draw_rect(pymupdf.Rect(210, 192, 224, 206), color=(0, 0, 0), width=1)
    page.insert_text((72, 250), "Comments:", fontsize=12)
    page.draw_rect(pymupdf.Rect(72, 262, 400, 330), color=(0, 0, 0), width=1)
    page.draw_line((72, 296), (400, 296), color=(0, 0, 0), width=1)
    page.draw_line((236, 262), (236, 330), color=(0, 0, 0), width=1)
    doc.save(PDF_PATH)
    doc.close()


def make_docx_form():
    document_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:r><w:t>DocFiller Sample Word Form</w:t></w:r></w:p>
<w:p><w:r><w:t>Full name: ______________________________</w:t></w:r></w:p>
<w:p><w:r><w:t>Date: ..............</w:t></w:r></w:p>
<w:p><w:r><w:t>Signature: ______________________________</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>Item</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>Quantity</w:t></w:r></w:p></w:tc><w:tc><w:p/></w:tc></w:tr>
</w:tbl>
</w:body>
</w:document>
"""
    content_types = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>
"""
    rels = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>
"""
    with zipfile.ZipFile(DOCX_PATH, "w", zipfile.ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", content_types)
        archive.writestr("_rels/.rels", rels)
        archive.writestr("word/document.xml", document_xml)


if __name__ == "__main__":
    make_pdf_form()
    make_docx_form()
    print(PDF_PATH)
    print(DOCX_PATH)
