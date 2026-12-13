/* DocFiller editor. Coordinates are PDF points; DOM uses percentages. */
"use strict";

const state = {
  docId: null,
  name: "",
  pages: [],
  fields: [],
  signature: {},
  placing: null,
  selected: null,
  signatureTarget: null,
  signatureTab: "draw",
  drawing: false,
  uploadedImageData: null,
};

const $ = (id) => document.getElementById(id);
const pagesEl = $("pages");
const messageEl = $("editor-message");

function setMessage(text, ok = false) {
  messageEl.textContent = text || "";
  messageEl.classList.toggle("ok", Boolean(ok));
}

function setUploadMessage(text, ok = false) {
  const el = $("upload-message");
  el.textContent = text || "";
  el.classList.toggle("ok", ok);
}

function show(view) {
  $("upload-view").hidden = view !== "upload";
  $("editor-view").hidden = view !== "editor";
  $("saved-view").hidden = view !== "saved";
}

async function api(path, options = {}) {
  const response = await fetch(path, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

/* ---------- Upload ---------- */

async function uploadFile(file) {
  if (!file) return;
  const extension = file.name.split(".").pop().toLowerCase();
  if (!["pdf", "docx", "doc"].includes(extension)) {
    setUploadMessage("Only PDF, DOCX and DOC files are supported.");
    return;
  }
  if (file.size > 25 * 1024 * 1024) {
    setUploadMessage("File is too large. The limit is 25 MB.");
    return;
  }
  setUploadMessage("Opening document...", true);
  const body = new FormData();
  body.append("file", file);
  try {
    const data = await api("/api/upload", { method: "POST", body });
    state.docId = data.id;
    state.name = data.name;
    state.pages = data.pages;
    state.fields = data.fields.map((field, index) => ({
      ...field,
      id: `f${index}`,
      value: field.kind === "date" ? today() : "",
      fontSize: 12,
    }));
    state.signature = data.signature || {};
    state.placing = null;
    state.selected = null;
    renderDocument();
    show("editor");
    setUploadMessage("");
    setMessage(`Detected ${state.fields.length} fillable area(s). Click a field to fill it.`, true);
  } catch (error) {
    setUploadMessage(error.message);
  }
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

/* ---------- Rendering ---------- */

function renderDocument() {
  pagesEl.textContent = "";
  $("document-name").textContent = state.name;
  $("field-count").textContent = `${state.fields.length} field(s)`;
  state.pages.forEach((page, index) => {
    const wrap = document.createElement("div");
    wrap.className = "page-wrap";
    wrap.dataset.page = index;
    wrap.style.aspectRatio = `${page.width} / ${page.height}`;
    wrap.style.width = `${Math.min(page.width, 900)}px`;

    const image = document.createElement("img");
    image.alt = `Page ${index + 1}`;
    image.draggable = false;
    image.src = `/api/doc/${state.docId}/page/${index}.png`;
    wrap.appendChild(image);

    wrap.addEventListener("click", (event) => onPageClick(event, wrap, index));
    pagesEl.appendChild(wrap);
  });
  renderFields();
}

function pageWrap(pageNumber) {
  return pagesEl.querySelector(`.page-wrap[data-page="${pageNumber}"]`);
}

function fieldElement(id) {
  return pagesEl.querySelector(`.field[data-id="${id}"]`);
}

function renderFields() {
  document.querySelectorAll(".field").forEach((el) => el.remove());
  for (const field of state.fields) {
    const wrap = pageWrap(field.page);
    if (wrap) wrap.appendChild(buildFieldElement(field));
  }
  $("field-count").textContent = `${state.fields.length} field(s)`;
}

function buildFieldElement(field) {
  const page = state.pages[field.page];
  const el = document.createElement("div");
  el.className = "field";
  el.dataset.id = field.id;
  el.dataset.kind = field.kind;
  el.style.left = `${(field.x / page.width) * 100}%`;
  el.style.top = `${(field.y / page.height) * 100}%`;
  el.style.width = `${(field.width / page.width) * 100}%`;
  el.style.height = `${(field.height / page.height) * 100}%`;
  if (state.selected === field.id) el.classList.add("selected");

  const value = document.createElement("span");
  value.className = "field-value";
  el.appendChild(value);
  renderFieldValue(field, value);

  const deleteButton = document.createElement("button");
  deleteButton.type = "button";
  deleteButton.className = "delete-field";
  deleteButton.textContent = "x";
  deleteButton.title = "Delete";
  deleteButton.addEventListener("click", (event) => {
    event.stopPropagation();
    removeField(field.id);
  });
  el.appendChild(deleteButton);

  const handle = document.createElement("span");
  handle.className = "resize-handle";
  handle.title = "Resize";
  startResize(handle, field);
  el.appendChild(handle);

  el.addEventListener("pointerdown", (event) => startDrag(event, field));
  el.addEventListener("click", (event) => {
    event.stopPropagation();
    selectField(field.id);
    if (field.kind === "tick") {
      field.value = field.value ? "" : "tick";
      renderFields();
    } else if (field.kind === "signature") {
      openSignature(field);
    } else {
      openEditor(field);
    }
  });
  return el;
}

function renderFieldValue(field, value) {
  value.textContent = "";
  value.className = "field-value";
  if (field.kind === "tick") {
    value.classList.add("tick");
    value.textContent = field.value ? "\u2714" : "";
    return;
  }
  if (field.kind === "signature") {
    value.classList.add("signature-text");
    const signature = field.signature || {};
    if (signature.type === "image" && signature.data) {
      const img = document.createElement("img");
      img.alt = "Signature";
      img.src = signature.data;
      value.appendChild(img);
    } else {
      value.textContent = field.value || "Sign";
    }
    return;
  }
  value.textContent = field.value || (field.kind === "date" ? "Date" : "Text");
}

function selectField(id) {
  state.selected = id;
  document.querySelectorAll(".field").forEach((el) => {
    el.classList.toggle("selected", el.dataset.id === id);
  });
}

function removeField(id) {
  state.fields = state.fields.filter((field) => field.id !== id);
  if (state.selected === id) state.selected = null;
  renderFields();
}

function updateFieldElement(field) {
  const el = fieldElement(field.id);
  if (!el) return;
  const page = state.pages[field.page];
  el.style.left = `${(field.x / page.width) * 100}%`;
  el.style.top = `${(field.y / page.height) * 100}%`;
  el.style.width = `${(field.width / page.width) * 100}%`;
  el.style.height = `${(field.height / page.height) * 100}%`;
  renderFieldValue(field, el.querySelector(".field-value"));
}

/* ---------- Drag and resize ---------- */

function pdfDelta(wrap, field, dxPixels, dyPixels) {
  const page = state.pages[field.page];
  return {
    dx: (dxPixels / wrap.clientWidth) * page.width,
    dy: (dyPixels / wrap.clientHeight) * page.height,
  };
}

function startDrag(event, field) {
  if (event.target.closest("button") || event.target.classList.contains("resize-handle")) return;
  if (event.button !== 0) return;
  const wrap = pageWrap(field.page);
  const startX = event.clientX;
  const startY = event.clientY;
  const origin = { x: field.x, y: field.y };
  let moved = false;

  const onMove = (moveEvent) => {
    const delta = pdfDelta(wrap, field, moveEvent.clientX - startX, moveEvent.clientY - startY);
    if (Math.abs(delta.dx) + Math.abs(delta.dy) > 1) moved = true;
    const page = state.pages[field.page];
    field.x = Math.min(Math.max(origin.x + delta.dx, 0), page.width - field.width);
    field.y = Math.min(Math.max(origin.y + delta.dy, 0), page.height - field.height);
    updateFieldElement(field);
  };
  const onUp = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    if (moved) setMessage("Field moved.", true);
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

function startResize(handle, field) {
  handle.addEventListener("pointerdown", (event) => {
    event.preventDefault();
    event.stopPropagation();
    const wrap = pageWrap(field.page);
    const startX = event.clientX;
    const startY = event.clientY;
    const origin = { width: field.width, height: field.height };
    const onMove = (moveEvent) => {
      const delta = pdfDelta(wrap, field, moveEvent.clientX - startX, moveEvent.clientY - startY);
      const page = state.pages[field.page];
      field.width = Math.min(Math.max(origin.width + delta.dx, 10), page.width - field.x);
      field.height = Math.min(Math.max(origin.height + delta.dy, 10), page.height - field.y);
      updateFieldElement(field);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
}
/* ---------- Add fields ---------- */

const DEFAULT_SIZES = {
  text: { width: 170, height: 22 },
  date: { width: 120, height: 22 },
  tick: { width: 18, height: 18 },
  signature: { width: 190, height: 46 },
};

function setPlacing(kind) {
  state.placing = state.placing === kind ? null : kind;
  document.querySelectorAll("[data-add]").forEach((button) => {
    button.classList.toggle("active", button.dataset.add === state.placing);
  });
  document.querySelectorAll(".page-wrap").forEach((wrap) => {
    wrap.classList.toggle("placing", Boolean(state.placing));
  });
  setMessage(
    state.placing ? `Click on the page to place a ${kind} field. Press Esc to cancel.` : "",
    true
  );
}

function onPageClick(event, wrap, pageNumber) {
  if (!state.placing) return;
  if (event.target.closest(".field")) return;
  const page = state.pages[pageNumber];
  const rect = wrap.getBoundingClientRect();
  const size = DEFAULT_SIZES[state.placing];
  const x = ((event.clientX - rect.left) / rect.width) * page.width;
  const y = ((event.clientY - rect.top) / rect.height) * page.height;
  const field = {
    id: `f${Date.now()}${Math.floor(Math.random() * 1000)}`,
    page: pageNumber,
    x: Math.min(Math.max(x, 0), page.width - size.width),
    y: Math.min(Math.max(y, 0), page.height - size.height),
    width: size.width,
    height: size.height,
    kind: state.placing,
    label: "",
    value: state.placing === "date" ? today() : state.placing === "tick" ? "tick" : "",
    fontSize: 12,
  };
  if (field.kind === "signature") field.signature = state.signature;
  state.fields.push(field);
  setPlacing(null);
  renderFields();
  selectField(field.id);
  if (field.kind === "signature") openSignature(field);
  else if (field.kind !== "tick") openEditor(field);
  else setMessage("Tick added.", true);
}

function openEditor(field) {
  document.querySelectorAll(".field-editor").forEach((el) => el.remove());
  const el = fieldElement(field.id);
  if (!el) return;
  const editor = document.createElement("div");
  editor.className = "field-editor";
  const input = document.createElement("input");
  input.type = field.kind === "date" ? "date" : "text";
  input.value = field.value || "";
  input.addEventListener("click", (event) => event.stopPropagation());
  input.addEventListener("input", () => {
    field.value = input.value;
    renderFieldValue(field, el.querySelector(".field-value"));
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === "Escape") editor.remove();
  });
  editor.appendChild(input);
  el.appendChild(editor);
  input.focus();
}

/* ---------- Signature ---------- */

const pad = $("signature-pad");
const padContext = pad.getContext("2d");

function clearPad() {
  padContext.clearRect(0, 0, pad.width, pad.height);
  padContext.lineWidth = 2.4;
  padContext.lineCap = "round";
  padContext.strokeStyle = "#101820";
}
clearPad();

function padPosition(event) {
  const rect = pad.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * pad.width,
    y: ((event.clientY - rect.top) / rect.height) * pad.height,
  };
}

pad.addEventListener("pointerdown", (event) => {
  state.drawing = true;
  pad.setPointerCapture(event.pointerId);
  const point = padPosition(event);
  padContext.beginPath();
  padContext.moveTo(point.x, point.y);
});
pad.addEventListener("pointermove", (event) => {
  if (!state.drawing) return;
  const point = padPosition(event);
  padContext.lineTo(point.x, point.y);
  padContext.stroke();
});
pad.addEventListener("pointerup", () => { state.drawing = false; });

function openSignature(field) {
  state.signatureTarget = field;
  $("signature-message").textContent = "";
  $("signature-modal").hidden = false;
  $("typed-signature").value = state.signature.text || "";
  const tab = state.signature.type === "typed"
    ? "type"
    : state.signature.type === "image"
      ? "upload"
      : "draw";
  setSignatureTab(tab);
}

function closeSignature() {
  $("signature-modal").hidden = true;
  state.signatureTarget = null;
}

function setSignatureTab(tab) {
  state.signatureTab = tab;
  document.querySelectorAll("[data-tab]").forEach((button) => {
    button.classList.toggle("active", button.dataset.tab === tab);
  });
  $("tab-draw").hidden = tab !== "draw";
  $("tab-type").hidden = tab !== "type";
  $("tab-upload").hidden = tab !== "upload";
}

function padHasInk() {
  const pixels = padContext.getImageData(0, 0, pad.width, pad.height).data;
  for (let index = 3; index < pixels.length; index += 4) {
    if (pixels[index] !== 0) return true;
  }
  return false;
}

function resizeImageDataUrl(dataUrl) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      const scale = Math.min(1, 700 / image.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL("image/png"));
    };
    image.onerror = () => reject(new Error("That image could not be read."));
    image.src = dataUrl;
  });
}

async function useSignature() {
  let record = null;
  if (state.signatureTab === "draw") {
    if (!padHasInk()) {
      $("signature-message").textContent = "Draw your signature first.";
      return;
    }
    record = { type: "drawn", data: pad.toDataURL("image/png") };
  } else if (state.signatureTab === "type") {
    const text = $("typed-signature").value.trim();
    if (!text) {
      $("signature-message").textContent = "Type your signature first.";
      return;
    }
    record = { type: "typed", text };
  } else {
    if (!state.uploadedImageData) {
      $("signature-message").textContent = "Choose an image first.";
      return;
    }
    record = { type: "image", data: state.uploadedImageData };
  }

  try {
    state.signature = await api("/api/signature", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(record),
    });
  } catch (error) {
    $("signature-message").textContent = error.message;
    return;
  }

  const field = state.signatureTarget;
  if (field) {
    field.signature = state.signature;
    field.value = state.signature.type === "typed" ? state.signature.text : "";
    renderFields();
  }
  closeSignature();
  setMessage("Signature saved for next time.", true);
}

/* ---------- Save ---------- */

async function saveDocument() {
  $("save-button").disabled = true;
  setMessage("Saving...");
  try {
    const data = await api(`/api/doc/${state.docId}/save`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fields: state.fields }),
    });
    $("saved-message").textContent =
      `${data.filename} was saved in the saved folder. Earlier files were not overwritten.`;
    $("download-link").href = data.downloadUrl;
    $("download-link").setAttribute("download", data.filename);
    show("saved");
    setMessage("");
  } catch (error) {
    setMessage(error.message);
  } finally {
    $("save-button").disabled = false;
  }
}

async function closeDocument() {
  if (state.docId) {
    await api(`/api/doc/${state.docId}/close`, { method: "POST" }).catch(() => {});
  }
  state.docId = null;
  state.fields = [];
  state.pages = [];
  state.placing = null;
  state.selected = null;
  pagesEl.textContent = "";
  $("file-input").value = "";
  show("upload");
  setUploadMessage("Ready for the next document.", true);
}

/* ---------- Events ---------- */

$("choose-file").addEventListener("click", () => $("file-input").click());
$("file-input").addEventListener("change", (event) => uploadFile(event.target.files[0]));

const dropZone = $("drop-zone");
dropZone.addEventListener("click", (event) => {
  if (event.target.id !== "choose-file") $("file-input").click();
});
dropZone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") $("file-input").click();
});
["dragenter", "dragover"].forEach((name) => dropZone.addEventListener(name, (event) => {
  event.preventDefault();
  dropZone.classList.add("dragging");
}));
["dragleave", "drop"].forEach((name) => dropZone.addEventListener(name, (event) => {
  event.preventDefault();
  dropZone.classList.remove("dragging");
}));
dropZone.addEventListener("drop", (event) => uploadFile(event.dataTransfer.files[0]));

document.querySelectorAll("[data-add]").forEach((button) => {
  button.addEventListener("click", () => setPlacing(button.dataset.add));
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    setPlacing(null);
    document.querySelectorAll(".field-editor").forEach((el) => el.remove());
  }
});

$("clear-pad").addEventListener("click", clearPad);
document.querySelectorAll("[data-tab]").forEach((button) => {
  button.addEventListener("click", () => setSignatureTab(button.dataset.tab));
});
$("cancel-signature").addEventListener("click", closeSignature);
$("use-signature").addEventListener("click", useSignature);
$("delete-signature").addEventListener("click", async () => {
  await api("/api/signature", { method: "DELETE" }).catch(() => {});
  state.signature = {};
  state.uploadedImageData = null;
  clearPad();
  $("typed-signature").value = "";
  $("signature-message").textContent = "Saved signature forgotten.";
});
$("signature-image").addEventListener("change", (event) => {
  const file = event.target.files[0];
  if (!file) return;
  if (!["image/png", "image/jpeg"].includes(file.type)) {
    $("signature-message").textContent = "Use a PNG or JPEG image.";
    return;
  }
  const reader = new FileReader();
  reader.onload = async () => {
    try {
      state.uploadedImageData = await resizeImageDataUrl(reader.result);
      $("signature-message").textContent = "Image ready.";
    } catch (error) {
      $("signature-message").textContent = error.message;
    }
  };
  reader.readAsDataURL(file);
});

$("save-button").addEventListener("click", saveDocument);
$("close-button").addEventListener("click", closeDocument);
$("next-button").addEventListener("click", closeDocument);

api("/api/status").then((status) => {
  const label = status.converter === "word"
    ? "Word conversion ready"
    : status.converter === "libreoffice"
      ? "LibreOffice conversion ready"
      : "PDF only: install Word or LibreOffice for DOC/DOCX";
  $("converter-status").textContent = label;
}).catch(() => {
  $("converter-status").textContent = "Status unavailable";
});
