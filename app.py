"""Local Document Filler web app.

Run with:  python app.py
Serves on http://127.0.0.1:5000 only. No external services are used.
"""
from __future__ import annotations

import json
import secrets
import sys
import threading
from pathlib import Path

import pymupdf
from flask import Flask, jsonify, render_template, request, send_file

import convert
import detect
import save as saver

def _frozen() -> bool:
    return bool(getattr(sys, "frozen", False))


if _frozen():
    import tempfile

    import embedded_assets

    _ASSET_ROOT = Path(tempfile.mkdtemp(prefix="docfiller_assets_"))
    (_ASSET_ROOT / "templates").mkdir(parents=True, exist_ok=True)
    (_ASSET_ROOT / "static").mkdir(parents=True, exist_ok=True)
    (_ASSET_ROOT / "templates" / "index.html").write_text(
        embedded_assets.ASSETS["index.html"], encoding="utf-8"
    )
    (_ASSET_ROOT / "static" / "app.js").write_text(
        embedded_assets.ASSETS["app.js"], encoding="utf-8"
    )
    (_ASSET_ROOT / "static" / "style.css").write_text(
        embedded_assets.ASSETS["style.css"], encoding="utf-8"
    )
    app = Flask(
        __name__,
        template_folder=str(_ASSET_ROOT / "templates"),
        static_folder=str(_ASSET_ROOT / "static"),
    )
else:
    app = Flask(__name__)

BASE_DIR = Path(__file__).resolve().parent
UPLOAD_DIR = BASE_DIR / "uploads"
SAVED_DIR = BASE_DIR / "saved"
DATA_DIR = BASE_DIR / "data"
SIGNATURE_FILE = DATA_DIR / "signature.json"
ALLOWED_EXTENSIONS = {".pdf", ".docx", ".doc"}
MAX_UPLOAD_BYTES = 25 * 1024 * 1024
RENDER_ZOOM = 2.0

app.config["MAX_CONTENT_LENGTH"] = MAX_UPLOAD_BYTES
app.config["JSON_SORT_KEYS"] = False

_documents: dict[str, dict] = {}
_documents_lock = threading.Lock()


def _ensure_dirs() -> None:
    for folder in (UPLOAD_DIR, SAVED_DIR, DATA_DIR):
        folder.mkdir(parents=True, exist_ok=True)


def _safe_existing_path(folder: Path, filename: str) -> Path | None:
    """Resolve a file inside folder, rejecting traversal and subfolders."""
    if not filename or Path(filename).name != filename:
        return None
    candidate = (folder / filename).resolve()
    try:
        candidate.relative_to(folder.resolve())
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def _valid_signature(path: Path, suffix: str) -> bool:
    header = path.read_bytes()[:8]
    if suffix == ".pdf":
        return header.startswith(b"%PDF-")
    if suffix == ".docx":
        return header.startswith(b"PK\x03\x04")
    if suffix == ".doc":
        return header.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
    return False


def _document_for(doc_id: str) -> dict | None:
    with _documents_lock:
        return _documents.get(doc_id)


def _load_signature() -> dict:
    if not SIGNATURE_FILE.is_file():
        return {}
    try:
        return json.loads(SIGNATURE_FILE.read_text(encoding="utf-8"))
    except (json.JSONDecodeError, OSError):
        return {}


@app.get("/")
def index():
    return render_template("index.html")


@app.get("/api/status")
def status():
    return jsonify({
        "converter": convert.converter_available(),
        "maxUploadBytes": MAX_UPLOAD_BYTES,
        "savedFolder": str(SAVED_DIR),
    })


@app.post("/api/upload")
def upload():
    uploaded = request.files.get("file")
    if uploaded is None or not uploaded.filename:
        return jsonify({"error": "Choose a PDF, DOCX or DOC file to upload."}), 400

    original_name = Path(uploaded.filename).name
    suffix = Path(original_name).suffix.lower()
    if suffix not in ALLOWED_EXTENSIONS:
        return jsonify({"error": "Only PDF, DOCX and DOC files are supported."}), 400

    _ensure_dirs()
    doc_id = secrets.token_hex(16)
    stored_path = UPLOAD_DIR / f"{doc_id}{suffix}"
    uploaded.save(stored_path)

    if stored_path.stat().st_size == 0:
        stored_path.unlink(missing_ok=True)
        return jsonify({"error": "The uploaded file is empty."}), 400
    if not _valid_signature(stored_path, suffix):
        stored_path.unlink(missing_ok=True)
        return jsonify({"error": "The file contents do not match its extension."}), 400

    pdf_path = stored_path
    if suffix in convert.WORD_EXTENSIONS:
        pdf_path = UPLOAD_DIR / f"{doc_id}.pdf"
        try:
            convert.convert_to_pdf(stored_path, pdf_path)
        except convert.ConversionError as exc:
            stored_path.unlink(missing_ok=True)
            pdf_path.unlink(missing_ok=True)
            return jsonify({"error": str(exc)}), 400
        except Exception:
            stored_path.unlink(missing_ok=True)
            pdf_path.unlink(missing_ok=True)
            return jsonify({"error": "Word conversion failed unexpectedly."}), 500

    try:
        detected = detect.detect_document(str(pdf_path))
    except Exception:
        stored_path.unlink(missing_ok=True)
        if pdf_path != stored_path:
            pdf_path.unlink(missing_ok=True)
        return jsonify({"error": "This PDF could not be opened. It may be damaged or encrypted."}), 400

    with _documents_lock:
        _documents[doc_id] = {
            "pdf_path": pdf_path,
            "original_name": original_name,
            "page_count": len(detected["pages"]),
        }

    return jsonify({
        "id": doc_id,
        "name": original_name,
        "pages": detected["pages"],
        "fields": detected["fields"],
        "signature": _load_signature(),
    })


@app.get("/api/doc/<doc_id>/page/<int:page_number>.png")
def page_image(doc_id, page_number):
    document_info = _document_for(doc_id)
    if document_info is None:
        return jsonify({"error": "Document not found. Upload it again."}), 404
    if not 0 <= page_number < document_info["page_count"]:
        return jsonify({"error": "Page not found."}), 404
    document = pymupdf.open(document_info["pdf_path"])
    try:
        page = document[page_number]
        pixmap = page.get_pixmap(
            matrix=pymupdf.Matrix(RENDER_ZOOM, RENDER_ZOOM), alpha=False
        )
        image_bytes = pixmap.tobytes("png")
    finally:
        document.close()
    return app.response_class(image_bytes, mimetype="image/png")


@app.post("/api/doc/<doc_id>/save")
def save_document(doc_id):
    document_info = _document_for(doc_id)
    if document_info is None:
        return jsonify({"error": "Document not found. Upload it again."}), 404
    payload = request.get_json(silent=True) or {}
    fields = payload.get("fields", [])
    if not isinstance(fields, list) or len(fields) > 2000:
        return jsonify({"error": "Invalid field data."}), 400

    try:
        output_path = saver.save_filled_pdf(
            document_info["pdf_path"], SAVED_DIR,
            document_info["original_name"], fields,
        )
    except saver.SaveError as exc:
        return jsonify({"error": str(exc)}), 400
    except Exception:
        return jsonify({"error": "Saving the PDF failed."}), 500

    return jsonify({
        "filename": output_path.name,
        "downloadUrl": f"/api/download/{output_path.name}",
    })


@app.get("/api/download/<path:filename>")
def download(filename):
    path = _safe_existing_path(SAVED_DIR, filename)
    if path is None:
        return jsonify({"error": "File not found."}), 404
    return send_file(path, as_attachment=True, download_name=path.name)


@app.get("/api/signature")
def get_signature():
    return jsonify(_load_signature())


@app.post("/api/signature")
def set_signature():
    payload = request.get_json(silent=True) or {}
    signature_type = payload.get("type")
    if signature_type not in ("drawn", "typed", "image"):
        return jsonify({"error": "Unknown signature type."}), 400
    record = {"type": signature_type}
    if signature_type == "typed":
        text = str(payload.get("text", "")).strip()
        if not text or len(text) > 200:
            return jsonify({"error": "Type a signature first."}), 400
        record["text"] = text
    else:
        data = payload.get("data", "")
        if not isinstance(data, str) or not data.startswith("data:image/"):
            return jsonify({"error": "Signature image data is invalid."}), 400
        if len(data) > 3_000_000:
            return jsonify({"error": "Signature image is too large."}), 400
        record["data"] = data
    _ensure_dirs()
    SIGNATURE_FILE.write_text(json.dumps(record), encoding="utf-8")
    return jsonify(record)


@app.delete("/api/signature")
def delete_signature():
    SIGNATURE_FILE.unlink(missing_ok=True)
    return jsonify({"ok": True})


@app.post("/api/doc/<doc_id>/close")
def close_document(doc_id):
    with _documents_lock:
        document_info = _documents.pop(doc_id, None)
    if document_info is not None:
        document_info["pdf_path"].unlink(missing_ok=True)
        for path in UPLOAD_DIR.glob(f"{doc_id}.*"):
            path.unlink(missing_ok=True)
    return jsonify({"ok": True})


@app.errorhandler(413)
def too_large(_error):
    return jsonify({"error": "File is too large. The limit is 25 MB."}), 413


def main():
    _ensure_dirs()
    app.run(host="127.0.0.1", port=5000, debug=False)


if __name__ == "__main__":
    main()
