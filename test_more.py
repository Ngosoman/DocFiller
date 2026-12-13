"""Additional tests: image signature, persistence, tables, multi-page, validation."""
import base64
import io
from pathlib import Path

import pymupdf

import app as app_module
from make_samples import make_pdf_form, SAMPLES

app_module.app.config.update(TESTING=True)
client = app_module.app.test_client()
checks = []


def check(name, condition, detail=""):
    checks.append((name, bool(condition), detail))
    print(("PASS" if condition else "FAIL"), name, detail)


def upload(path):
    with open(path, "rb") as handle:
        return client.post(
            "/api/upload",
            data={"file": (io.BytesIO(handle.read()), path.name)},
            content_type="multipart/form-data",
        )


make_pdf_form()

response = client.post("/api/signature", json={"type": "typed", "text": "Jane Doe"})
check("save typed signature", response.status_code == 200, response.get_data(as_text=True))
check("signature file written", app_module.SIGNATURE_FILE.exists())
check("signature loads", client.get("/api/signature").get_json().get("text") == "Jane Doe")

png = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)
data_url = "data:image/png;base64," + base64.b64encode(png).decode()
response = client.post("/api/signature", json={"type": "image", "data": data_url})
check("save image signature", response.status_code == 200)
check("image signature loads", client.get("/api/signature").get_json().get("type") == "image")

response = upload(SAMPLES / "sample_form.pdf")
data = response.get_json()
fields = []
for field in data["fields"]:
    filled = dict(field)
    if field["kind"] == "signature":
        filled["signature"] = {"type": "image", "data": data_url}
        filled["value"] = ""
    elif field["kind"] == "tick":
        filled["value"] = "tick"
    fields.append(filled)
response = client.post(f"/api/doc/{data['id']}/save", json={"fields": fields})
check("image-signature save", response.status_code == 200, response.get_data(as_text=True)[:200])
saved = response.get_json()
path = Path(app_module.SAVED_DIR) / saved["filename"]
doc = pymupdf.open(path)
page = doc[0]
check("signature image embedded", len(page.get_images(full=True)) >= 1)
check("tick drawn", len(page.get_drawings()) > 0)
doc.close()

check("delete signature", client.delete("/api/signature").status_code == 200)
check("signature gone", client.get("/api/signature").get_json() == {})
check("bad signature type", client.post("/api/signature", json={"type": "bogus"}).status_code == 400)
check("empty typed signature", client.post("/api/signature", json={"type": "typed", "text": ""}).status_code == 400)
check("bad image signature", client.post("/api/signature", json={"type": "drawn", "data": "nope"}).status_code == 400)

multi = pymupdf.open()
multi.new_page(width=300, height=400)
multi.new_page(width=300, height=400)
multi_path = SAMPLES / "multi.pdf"
multi.save(multi_path)
multi.close()
response = upload(multi_path)
data = response.get_json()
check("two pages reported", len(data["pages"]) == 2, str(data["pages"]))
for number in (0, 1):
    page_response = client.get(f"/api/doc/{data['id']}/page/{number}.png")
    check(f"page {number} renders", page_response.status_code == 200
          and page_response.data[:8] == b"\x89PNG\r\n\x1a\n")

check("bad save payload", client.post(
    f"/api/doc/{data['id']}/save", json={"fields": "nope"}
).status_code == 400)
check("close document", client.post(f"/api/doc/{data['id']}/close").status_code == 200)
check("missing doc after close", client.post(
    f"/api/doc/{data['id']}/save", json={"fields": []}
).status_code == 404)

big = io.BytesIO(b"%PDF-" + b"0" * (26 * 1024 * 1024))
response = client.post(
    "/api/upload",
    data={"file": (big, "big.pdf")},
    content_type="multipart/form-data",
)
check("oversize rejected", response.status_code == 413, str(response.status_code))
check("no file rejected", client.post(
    "/api/upload", data={}, content_type="multipart/form-data"
).status_code == 400)

# Word upload must fail clearly when no converter exists.
with open(SAMPLES / "sample_form.docx", "rb") as handle:
    response = client.post(
        "/api/upload",
        data={"file": (io.BytesIO(handle.read()), "sample_form.docx")},
        content_type="multipart/form-data",
    )
check("docx gives clear converter error", response.status_code == 400,
      response.get_json().get("error", "")[:90])

# Table detection on the sample table area.
doc = pymupdf.open(SAMPLES / "sample_form.pdf")
tables = doc[0].find_tables()
doc.close()
check("table detection finds table", len(tables.tables) >= 1, f"tables={len(tables.tables)}")

print("SUMMARY", sum(1 for _, ok, _ in checks if ok), "/", len(checks))
