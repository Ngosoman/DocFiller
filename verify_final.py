"""Final verification: detection, fill positions, signature/tick placement, no overwrite."""
import base64
import io
from pathlib import Path

import pymupdf

import app as app_module
from make_samples import make_pdf_form, SAMPLES

app_module.app.config.update(TESTING=True)
client = app_module.app.test_client()
make_pdf_form()
checks = []


def check(name, condition, detail=""):
    checks.append((name, bool(condition), detail))
    print(("PASS" if condition else "FAIL"), name, detail)


def intersects(a, b):
    ax0, ay0, ax1, ay1 = a
    bx0, by0, bx1, by1 = b
    return not (ax1 < bx0 or bx1 < ax0 or ay1 < by0 or by1 < ay0)


with open(SAMPLES / "sample_form.pdf", "rb") as handle:
    response = client.post(
        "/api/upload",
        data={"file": (io.BytesIO(handle.read()), "sample_form.pdf")},
        content_type="multipart/form-data",
    )
data = response.get_json()
kinds = {f["kind"] for f in data["fields"]}
check("detects text/date/signature/tick", {"text", "date", "signature", "tick"} <= kinds, str(kinds))

for old in Path(app_module.SAVED_DIR).glob("sample_form_filled*.pdf"):
    old.unlink()

fields = []
for field in data["fields"]:
    filled = dict(field)
    if field["kind"] == "signature":
        filled["signature"] = {"type": "typed", "text": "Jane Doe"}
        filled["value"] = "Jane Doe"
    elif field["kind"] == "tick":
        filled["value"] = "tick"
    elif field["kind"] == "date":
        filled["value"] = "2026-12-13"
    else:
        filled["value"] = "Alice Example"
    fields.append(filled)

first = client.post(f"/api/doc/{data['id']}/save", json={"fields": fields}).get_json()
second = client.post(f"/api/doc/{data['id']}/save", json={"fields": fields}).get_json()
check("first filename", first["filename"] == "sample_form_filled.pdf", first["filename"])
check("no overwrite", second["filename"] == "sample_form_filled_2.pdf", second["filename"])

out = pymupdf.open(Path(app_module.SAVED_DIR) / first["filename"])
page = out[0]
text = page.get_text()
check("text value present", "Alice Example" in text)
check("date value present", "2026-12-13" in text)
check("typed signature present", "Jane Doe" in text)

words = page.get_text("words")
for field in fields:
    if field["kind"] != "text":
        continue
    rect = (field["x"] - 3, field["y"] - 3, field["x"] + field["width"] + 3, field["y"] + field["height"] + 3)
    found = [w for w in words if w[4] == "Alice" and intersects(rect, w[:4])]
    check("text positioned in field", bool(found), str(field["label"]))

tick_field = next(f for f in fields if f["kind"] == "tick")
tick_rect = pymupdf.Rect(
    tick_field["x"], tick_field["y"],
    tick_field["x"] + tick_field["width"], tick_field["y"] + tick_field["height"],
)
drawings_near = [d for d in page.get_drawings() if intersects(tick_rect, d["rect"])]
check("tick drawn in box", len(drawings_near) > 0, f"{len(drawings_near)} drawings")
out.close()

png = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)
data_url = "data:image/png;base64," + base64.b64encode(png).decode()
image_fields = []
for field in data["fields"]:
    filled = dict(field)
    if field["kind"] == "signature":
        filled["signature"] = {"type": "image", "data": data_url}
        filled["value"] = ""
    image_fields.append(filled)
saved = client.post(f"/api/doc/{data['id']}/save", json={"fields": image_fields}).get_json()
out = pymupdf.open(Path(app_module.SAVED_DIR) / saved["filename"])
page = out[0]
sig = next(f for f in image_fields if f["kind"] == "signature")
sig_rect = pymupdf.Rect(sig["x"], sig["y"], sig["x"] + sig["width"], sig["y"] + sig["height"])
image_rects = [pymupdf.Rect(info["bbox"]) for info in page.get_image_info()]
check("image signature embedded", any(intersects(sig_rect, r) for r in image_rects), str(image_rects))
out.close()

print("SUMMARY", sum(1 for _, ok, _ in checks if ok), "/", len(checks))
