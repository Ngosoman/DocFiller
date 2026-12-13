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

function renderFields() {
  document.querySelectorAll(".field").forEach((el) => el.remove());
  for (const field of state.fields) {
    const wrap = pageWrap(field.page);
    if (wrap) wrap.appendChild(buildFieldElement(field));
  }
  updateFieldCount();
}

function updateFieldCount() {
  $("field-count").textContent = `${state.fields.length} field(s)`;
}

function fieldElement(field) {\n  return pagesEl.querySelector(`.field[data-id="${field.id}"]`);\n}\n\nfunction buildFieldElement(field) {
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
  renderFieldValue(field, value, el);
  el.appendChild(value);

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
  startResize(handle, field);\n  el.appendChild(handle);\n\n  el.addEventListener(\"pointerdown\", (event) => startDrag(event, field));\n  el.addEventListener(\"click\", (event) => {\n    event.stopPropagation();\n    selectField(field.id);\n    if (field.kind === \"tick\") {\n      field.value = field.value ? \"\" : \"tick\";\n      renderFields();\n    } else if (field.kind === \"signature\") {\n      openSignature(field);\n    } else {\n      openEditor(field);\n    }\n  });\n  return el;\n}\n\nfunction renderFieldValue(field, value, el) {
  value.textContent = \"\";\n  value.className = \"field-value\";\n  if (field.kind === \"tick\") {\n    value.classList.add(\"tick\");\n    value.textContent = field.value ? \"\\u2714\" : \"\";\n    return;\n  }\n  if (field.kind === \"signature\") {\n    value.classList.add(\"signature-text\");\n    const signature = field.signature || {};\n    if (signature.type === \"image\" && signature.data) {\n      const img = document.createElement(\"img\");\n      img.alt = \"Signature\";\n      img.src = signature.data;\n      value.appendChild(img);\n    } else {\n      value.textContent = field.value || \"Sign\";\n    }\n    return;\n  }\n  value.textContent = field.value || (field.kind === \"date\" ? \"Date\" : \"Text\");\n}\n\nfunction selectField(id) {\n  state.selected = id;\n  document.querySelectorAll(\".field\").forEach((el) => {\n    el.classList.toggle(\"selected\", el.dataset.id === id);\n  });\n}\n\nfunction removeField(id) {\n  state.fields = state.fields.filter((field) => field.id !== id);\n  if (state.selected === id) state.selected = null;\n  renderFields();\n}\n\nfunction updateFieldElement(field) {\n  const el = fieldElement(field);\n  if (!el) return;\n  const page = state.pages[field.page];\n  el.style.left = `${(field.x / page.width) * 100}%`;\n  el.style.top = `${(field.y / page.height) * 100}%`;\n  el.style.width = `${(field.width / page.width) * 100}%`;\n  el.style.height = `${(field.height / page.height) * 100}%`;\n  renderFieldValue(field, el.querySelector(\".field-value\"), el);\n}\n\n/* ---------- Drag and resize ---------- */\n\nfunction pdfDelta(wrap, field, dxPixels, dyPixels) {\n  const page = state.pages[field.page];\n  return {\n    dx: (dxPixels / wrap.clientWidth) * page.width,\n    dy: (dyPixels / wrap.clientHeight) * page.height,\n  };\n}\n\nfunction startDrag(event, field) {\n  if (event.target.closest(\"button\") || event.target.classList.contains(\"resize-handle\")) return;\n  if (event.button !== 0) return;\n  const wrap = pageWrap(field.page);\n  const startX = event.clientX;\n  const startY = event.clientY;\n  const origin = { x: field.x, y: field.y };\n  let moved = false;\n\n  const onMove = (moveEvent) => {\n    const { dx, dy } = pdfDelta(wrap, field, moveEvent.clientX - startX, moveEvent.clientY - startY);\n    if (Math.abs(dx) + Math.abs(dy) > 1) moved = true;\n    const page = state.pages[field.page];\n    field.x = Math.min(Math.max(origin.x + dx, 0), page.width - field.width);\n    field.y = Math.min(Math.max(origin.y + dy, 0), page.height - field.height);\n    updateFieldElement(field);\n  };\n  const onUp = () => {\n    window.removeEventListener(\"pointermove\", onMove);\n    window.removeEventListener(\"pointerup\", onUp);\n    if (moved) setMessage(\"Field moved.\", true);\n  };\n  window.addEventListener(\"pointermove\", onMove);\n  window.addEventListener(\"pointerup\", onUp);\n}\n\nfunction startResize(handle, field) {\n  handle.addEventListener(\"pointerdown\", (event) => {\n    event.preventDefault();\n    event.stopPropagation();\n    const wrap = pageWrap(field.page);\n    const startX = event.clientX;\n    const startY = event.clientY;\n    const origin = { width: field.width, height: field.height };\n    const onMove = (moveEvent) => {\n      const { dx, dy } = pdfDelta(wrap, field, moveEvent.clientX - startX, moveEvent.clientY - startY);\n      const page = state.pages[field.page];\n      field.width = Math.min(Math.max(origin.width + dx, 10), page.width - field.x);\n      field.height = Math.min(Math.max(origin.height + dy, 10), page.height - field.y);\n      updateFieldElement(field);\n    };\n    const onUp = () => {\n      window.removeEventListener(\"pointermove\", onMove);\n      window.removeEventListener(\"pointerup\", onUp);\n    };\n    window.addEventListener(\"pointermove\", onMove);\n    window.addEventListener(\"pointerup\", onUp);\n  });\n}\n\n/* ---------- Add fields ---------- */\n\nconst DEFAULT_SIZES = {\n  text: { width: 170, height: 22 },\n  date: { width: 120, height: 22 },\n  tick: { width: 18, height: 18 },\n  signature: { width: 190, height: 46 },\n};\n\nfunction setPlacing(kind) {\n  state.placing = state.placing === kind ? null : kind;\n  document.querySelectorAll(\"[data-add]\").forEach((button) => {\n    button.classList.toggle(\"active\", button.dataset.add === state.placing);\n  });\n  document.querySelectorAll(\".page-wrap\").forEach((wrap) => {\n    wrap.classList.toggle(\"placing\", Boolean(state.placing));\n  });\n  setMessage(state.placing ? `Click on the page to place a ${kind} field. Press Esc to cancel.` : \"\", true);\n}\n\nfunction onPageClick(event, wrap, pageNumber) {\n  if (!state.placing) return;\n  if (event.target.closest(\".field\")) return;\n  const page = state.pages[pageNumber];\n  const rect = wrap.getBoundingClientRect();\n  const size = DEFAULT_SIZES[state.placing];\n  const x = ((event.clientX - rect.left) / rect.width) * page.width;\n  const y = ((event.clientY - rect.top) / rect.height) * page.height;\n  const field = {\n    id: `f${Date.now()}${Math.floor(Math.random() * 1000)}`,\n    page: pageNumber,\n    x: Math.min(x, page.width - size.width),\n    y: Math.min(y, page.height - size.height),\n    width: size.width,\n    height: size.height,\n    kind: state.placing === \"date\" ? \"date\" : state.placing,\n    label: \"\",\n    value: state.placing === \"date\" ? today() : state.placing === \"tick\" ? \"tick\" : \"\",\n    fontSize: 12,\n  };\n  if (field.kind === \"signature\") field.signature = state.signature;\n  state.fields.push(field);\n  setPlacing(null);\n  renderFields();\n  selectField(field.id);\n  if (field.kind === \"signature\") openSignature(field);\n  else if (field.kind !== \"tick\") openEditor(field);\n  else setMessage(\"Tick added.\", true);\n}\n\nfunction openEditor(field) {\n  document.querySelectorAll(\".field-editor\").forEach((el) => el.remove());\n  const el = fieldElement(field);\n  if (!el) return;\n  const editor = document.createElement(\"div\");\n  editor.className = \"field-editor\";\n  const input = document.createElement(\"input\");\n  input.type = field.kind === \"date\" ? \"date\" : \"text\";\n  input.value = field.value || \"\";\n  input.addEventListener(\"click\", (event) => event.stopPropagation());\n  input.addEventListener(\"input\", () => {\n    field.value = input.value;\n    renderFieldValue(field, el.querySelector(\".field-value\"), el);\n  });\n  input.addEventListener(\"keydown\", (event) => {\n    if (event.key === \"Enter\" || event.key === \"Escape\") editor.remove();\n  });\n  editor.appendChild(input);\n  el.appendChild(editor);\n  input.focus();\n}\n\n/* ---------- Signature ---------- */\n\nconst pad = $(\"signature-pad\");\nconst padContext = pad.getContext(\"2d\");\n\nfunction clearPad() {\n  padContext.clearRect(0, 0, pad.width, pad.height);\n  padContext.lineWidth = 2.4;\n  padContext.lineCap = \"round\";\n  padContext.strokeStyle = \"#101820\";\n}\nclearPad();\n\nfunction padPosition(event) {\n  const rect = pad.getBoundingClientRect();\n  return {\n    x: ((event.clientX - rect.left) / rect.width) * pad.width,\n    y: ((event.clientY - rect.top) / rect.height) * pad.height,\n  };\n}\n\npad.addEventListener(\"pointerdown\", (event) => {\n  state.drawing = true;\n  pad.setPointerCapture(event.pointerId);\n  const point = padPosition(event);\n  padContext.beginPath();\n  padContext.moveTo(point.x, point.y);\n});\npad.addEventListener(\"pointermove\", (event) => {\n  if (!state.drawing) return;\n  const point = padPosition(event);\n  padContext.lineTo(point.x, point.y);\n  padContext.stroke();\n});\npad.addEventListener(\"pointerup\", () => { state.drawing = false; });\n\nfunction openSignature(field) {\n  state.signatureTarget = field;\n  $(\"signature-message\").textContent = \"\";\n  $(\"signature-modal\").hidden = false;\n  if (state.signature.type === \"typed\") {\n    $(\"typed-signature\").value = state.signature.text || \"\";\n  }\n  setSignatureTab(state.signature.type === \"typed\" ? \"type\" : state.signature.type === \"image\" ? \"upload\" : \"draw\");\n}\n\nfunction closeSignature() {\n  $(\"signature-modal\").hidden = true;\n  state.signatureTarget = null;\n}\n\nfunction setSignatureTab(tab) {\n  state.signatureTab = tab;\n  document.querySelectorAll(\"[data-tab]\").forEach((button) => {\n    button.classList.toggle(\"active\", button.dataset.tab === tab);\n  });\n  $(\"tab-draw\").hidden = tab !== \"draw\";\n  $(\"tab-type\").hidden = tab !== \"type\";\n  $(\"tab-upload\").hidden = tab !== \"upload\";\n}\n\nfunction padHasInk() {\n  const pixels = padContext.getImageData(0, 0, pad.width, pad.height).data;\n  for (let index = 3; index < pixels.length; index += 4) {\n    if (pixels[index] !== 0) return true;\n  }\n  return false;\n}\n\nfunction resizeImageDataUrl(dataUrl) {\n  return new Promise((resolve, reject) => {\n    const image = new Image();\n    image.onload = () => {\n      const scale = Math.min(1, 700 / image.width);\n      const canvas = document.createElement(\"canvas\");\n      canvas.width = Math.max(1, Math.round(image.width * scale));\n      canvas.height = Math.max(1, Math.round(image.height * scale));\n      canvas.getContext(\"2d\").drawImage(image, 0, 0, canvas.width, canvas.height);\n      resolve(canvas.toDataURL(\"image/png\"));\n    };\n    image.onerror = () => reject(new Error(\"That image could not be read.\"));\n    image.src = dataUrl;\n  });\n}\n\nasync function useSignature() {\n  let record = null;\n  if (state.signatureTab === \"draw\") {\n    if (!padHasInk()) {\n      $(\"signature-message\").textContent = \"Draw your signature first.\";\n      return;\n    }\n    record = { type: \"drawn\", data: pad.toDataURL(\"image/png\") };\n  } else if (state.signatureTab === \"type\") {\n    const text = $(\"typed-signature\").value.trim();\n    if (!text) {\n      $(\"signature-message\").textContent = \"Type your signature first.\";\n      return;\n    }\n    record = { type: \"typed\", text };\n  } else {\n    if (!state.uploadedImageData) {\n      $(\"signature-message\").textContent = \"Choose an image first.\";\n      return;\n    }\n    record = { type: \"image\", data: state.uploadedImageData };\n  }\n\n  try {\n    state.signature = await api(\"/api/signature\", {\n      method: \"POST\",\n      headers: { \"Content-Type\": \"application/json\" },\n      body: JSON.stringify(record),\n    });\n  } catch (error) {\n    $(\"signature-message\").textContent = error.message;\n    return;\n  }\n\n  const field = state.signatureTarget;\n  if (field) {\n    field.signature = state.signature;\n    field.value = state.signature.type === \"typed\" ? state.signature.text : \"\";\n    renderFields();\n  }\n  closeSignature();\n  setMessage(\"Signature saved for next time.\", true);\n}\n\n/* ---------- Save ---------- */\n\nasync function saveDocument() {\n  $(\"save-button\").disabled = true;\n  setMessage(\"Saving...\");\n  try {\n    const data = await api(`/api/doc/${state.docId}/save`, {\n      method: \"POST\",\n      headers: { \"Content-Type\": \"application/json\" },\n      body: JSON.stringify({ fields: state.fields }),\n    });\n    $(\"saved-message\").textContent = `${data.filename} was saved in the saved folder. Earlier files were not overwritten.`;\n    $(\"download-link\").href = data.downloadUrl;\n    $(\"download-link\").setAttribute(\"download\", data.filename);\n    show(\"saved\");\n    setMessage(\"\");\n  } catch (error) {\n    setMessage(error.message);\n  } finally {\n    $(\"save-button\").disabled = false;\n  }\n}\n\nasync function closeDocument() {\n  if (state.docId) {\n    await api(`/api/doc/${state.docId}/close`, { method: \"POST\" }).catch(() => {});\n  }\n  state.docId = null;\n  state.fields = [];\n  state.pages = [];\n  state.placing = null;\n  state.selected = null;\n  pagesEl.textContent = \"\";\n  $(\"file-input\").value = \"\";\n  show(\"upload\");\n  setUploadMessage(\"Ready for the next document.\", true);\n}\n\n/* ---------- Events ---------- */\n\n$(\"choose-file\").addEventListener(\"click\", () => $(\"file-input\").click());\n$(\"file-input\").addEventListener(\"change\", (event) => uploadFile(event.target.files[0]));\n\nconst dropZone = $(\"drop-zone\");\ndropZone.addEventListener(\"click\", (event) => {\n  if (event.target.id !== \"choose-file\") $(\"file-input\").click();\n});\ndropZone.addEventListener(\"keydown\", (event) => {\n  if (event.key === \"Enter\" || event.key === \" \") $(\"file-input\").click();\n});\n[\"dragenter\", \"dragover\"].forEach((name) => dropZone.addEventListener(name, (event) => {\n  event.preventDefault();\n  dropZone.classList.add(\"dragging\");\n}));\n[\"dragleave\", \"drop\"].forEach((name) => dropZone.addEventListener(name, (event) => {\n  event.preventDefault();\n  dropZone.classList.remove(\"dragging\");\n}));\ndropZone.addEventListener(\"drop\", (event) => uploadFile(event.dataTransfer.files[0]));\n\ndocument.querySelectorAll(\"[data-add]\").forEach((button) => {\n  button.addEventListener(\"click\", () => setPlacing(button.dataset.add));\n});\ndocument.addEventListener(\"keydown\", (event) => {\n  if (event.key === \"Escape\") {\n    setPlacing(null);\n    document.querySelectorAll(\".field-editor\").forEach((el) => el.remove());\n  }\n});\n\n$(\"clear-pad\").addEventListener(\"click\", clearPad);\ndocument.querySelectorAll(\"[data-tab]\").forEach((button) => {\n  button.addEventListener(\"click\", () => setSignatureTab(button.dataset.tab));\n});\n$(\"cancel-signature\").addEventListener(\"click\", closeSignature);\n$(\"use-signature\").addEventListener(\"click\", useSignature);\n$(\"delete-signature\").addEventListener(\"click\", async () => {\n  await api(\"/api/signature\", { method: \"DELETE\" }).catch(() => {});\n  state.signature = {};\n  state.uploadedImageData = null;\n  clearPad();\n  $(\"typed-signature\").value = \"\";\n  $(\"signature-message\").textContent = \"Saved signature forgotten.\";\n});\n$(\"signature-image\").addEventListener(\"change\", async (event) => {\n  const file = event.target.files[0];\n  if (!file) return;\n  if (![\"image/png\", \"image/jpeg\"].includes(file.type)) {\n    $(\"signature-message\").textContent = \"Use a PNG or JPEG image.\";\n    return;\n  }\n  const reader = new FileReader();\n  reader.onload = async () => {\n    try {\n      state.uploadedImageData = await resizeImageDataUrl(reader.result);\n      $(\"signature-message\").textContent = \"Image ready.\";\n    } catch (error) {\n      $(\"signature-message\").textContent = error.message;\n    }\n  };\n  reader.readAsDataURL(file);\n});\n\n$(\"save-button\").addEventListener(\"click\", saveDocument);\n$(\"close-button\").addEventListener(\"click\", closeDocument);\n$(\"next-button\").addEventListener(\"click\", closeDocument);\n\napi(\"/api/status\").then((status) => {\n  const label = status.converter === \"word\"\n    ? \"Word conversion ready\"\n    : status.converter === \"libreoffice\"\n      ? \"LibreOffice conversion ready\"\n      : \"PDF only: install Word or LibreOffice for DOC/DOCX\";\n  $(\"converter-status\").textContent = label;\n}).catch(() => {\n  $(\"converter-status\").textContent = \"Status unavailable\";\n});\n
