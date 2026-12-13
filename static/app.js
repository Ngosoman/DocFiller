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
