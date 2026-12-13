"""End-to-end tests for DocFiller using Flask's test client."""
import base64
import io
from pathlib import Path

import pymupdf

import app as app_module
from make_samples import make_pdf_form, make_docx_form, SAMPLES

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
make_docx_form()

response = client.get("/")
check("index loads", response.status_code == 200 and b"DocFiller" in response.data)
status = client.get("/api/status").get_json()
check("status reports converter", "converter" in status, str(status))

response = upload(SAMPLES / "sample_form.pdf")
check("pdf upload accepted", response.status_code == 200, response.get_data(as_text=True)[:200])
data = response.get_json()
kinds = [f["kind"] for f in data["fields"]]
print("detected:", [(f["kind"], f["label"], round(f["x"], 1), round(f["y"], 1)) for f in data["fields"]])
check("detects blank text lines", kinds.count("text") >= 1)
check("detects date field", "date" in kinds)
check("detects signature line", "signature" in kinds)
check("detects tick box", "tick" in kinds)
check("page size reported", data["pages"][0]["width"] == 612, str(data["pages"]))

response = client.post(
    "/api/upload",
    data={"file": (io.BytesIO(b"hello"), "evil.txt")},
    content_type="multipart/form-data",
)
check("rejects .txt", response.status_code == 400)
response = client.post(
    "/api/upload",
    data={"file": (io.BytesIO(b"not a pdf"), "fake.pdf")},
    content_type="multipart/form-data",
)
check("rejects fake pdf signature", response.status_code == 400)
check("traversal download blocked", client.get("/api/download/..%2Fapp.py").status_code == 404)
check("traversal download blocked 2", client.get("/api/download/%2E%2E%2Fapp.py").status_code == 404)

fields = []
for field in data["fields"]:
    filled = dict(field)
    filled["value"] = "tick" if field["kind"] == "tick" else (
        "2026-12-13" if field["kind"] == "date" else "Test value"
    )
    if field["kind"] == "signature":
        filled["value"] = "Test Signature"
        filled["signature"] = {"type": "typed", "text": "Test Signature"}
    fields.append(filled)
fields.append({
    "page": 0, "x": 300, "y": 500, "width": 180, "height": 24,
    "kind": "text", "value": "Manual note", "fontSize": 12,
})

response = client.post(f"/api/doc/{data['id']}/save", json={"fields": fields})
check("save succeeds", response.status_code == 200, response.get_data(as_text=True)[:200])
saved = response.get_json()
check("save filename", saved["filename"].endswith("_filled.pdf"), saved["filename"])
first_path = Path(app_module.SAVED_DIR) / saved["filename"]
check("saved file exists", first_path.exists())

response2 = client.post(f"/api/doc/{data['id']}/save", json={"fields": fields})
saved2 = response2.get_json()
check("second save does not overwrite", saved2["filename"] != saved["filename"], saved2["filename"])
check("second file exists", (Path(app_module.SAVED_DIR) / saved2["filename"]).exists())

out = pymupdf.open(first_path)
page = out[0]
text = page.get_text()
print("saved text:", repr(text))
check("manual note in output", "Manual note" in text)
check("typed signature in output", "Test Signature" in text)
words = page.get_text("words")
manual = [w for w in words if w[4] == "Manual"]
check("manual note position", bool(manual) and abs(manual[0][0] - 300) < 6 and abs(manual[0][1] - 500) < 12,
      str(manual[:1]))
check("page count preserved", len(out) == 1)
out.close()
