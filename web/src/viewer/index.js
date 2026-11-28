import "./viewer.css";

const STUDIES_URL = "/studies/";
const ZOOM_DURATION = 300;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function loadImage(path) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`Could not load ${path}`));
    image.src = STUDIES_URL + path;
  });
}

function presetLabel(name) {
  const label = name.replaceAll("_", " ");
  return label[0].toUpperCase() + label.slice(1);
}

export function createViewer(containerEl, manifest) {
  const root = element("section", "p4-viewer");
  const list = element("div", "p4-studies");
  const panel = element("div", "p4-panel");
  const canvas = element("canvas", "p4-image");
  const context = canvas.getContext("2d");
  const hud = ["patient", "study", "view", "window"].map(name =>
    element("div", `p4-hud p4-${name}`));
  const position = element("input", "p4-position");
  position.type = "range";
  position.min = 1;
  position.step = 1;
  position.setAttribute("aria-orientation", "vertical");
  position.addEventListener("change", () => {
    const index = position.valueAsNumber - 1;
    position.value = state.viewer.sliceIndex + 1;
    if (index !== state.viewer.sliceIndex) command("imaging.slice", { index });
  });
  position.setAttribute("aria-label", "Slice position");
  const toolbar = element("div", "p4-toolbar");
  const status = element("div", "p4-status");
  status.setAttribute("role", "status");
  const viewport = element("div", "p4-viewport");
  viewport.append(canvas, ...hud, position);
  panel.append(viewport, toolbar);
  const resize = element("div", "p4-resize");
  resize.tabIndex = 0;
  resize.setAttribute("role", "separator");
  resize.setAttribute("aria-orientation", "horizontal");
  resize.setAttribute("aria-label", "Viewer height");
  resize.title = "Drag to resize, or use the up and down arrows";
  const minimumHeight = 280;
  function setHeight(value) {
    const maximum = Math.max(minimumHeight, window.innerHeight);
    const height = Math.round(Math.min(maximum, Math.max(minimumHeight, value)));
    root.style.height = height + "px";
  }
  function reportHeight() {
    const height = Math.round(root.getBoundingClientRect().height);
    resize.setAttribute("aria-valuemin", minimumHeight);
    resize.setAttribute("aria-valuemax", Math.max(height, minimumHeight, window.innerHeight));
    resize.setAttribute("aria-valuenow", height);
    resize.setAttribute("aria-valuetext", height + " pixels");
  }
  let dragOffset = 0;
  resize.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    dragOffset = root.getBoundingClientRect().height - event.clientY;
    resize.setPointerCapture(event.pointerId);
  });
  resize.addEventListener("pointermove", event => {
    if (resize.hasPointerCapture(event.pointerId)) setHeight(event.clientY + dragOffset);
  });
  resize.addEventListener("keydown", event => {
    if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const current = root.getBoundingClientRect().height;
    const heights = { ArrowUp: current - 32, ArrowDown: current + 32,
      Home: minimumHeight, End: window.innerHeight };
    setHeight(heights[event.key]);
  });
  const expand = element("button", "", "Full screen");
  expand.type = "button";
  expand.hidden = !document.fullscreenEnabled;
  expand.addEventListener("click", async () => {
    try {
      if (document.fullscreenElement === root) await document.exitFullscreen();
      else await root.requestFullscreen();
    } catch {
      status.textContent = "Full screen unavailable.";
    }
  });
  root.addEventListener("fullscreenchange", () => {
    expand.textContent = document.fullscreenElement === root ? "Exit full screen" : "Full screen";
  });
  const regions = element("div", "p4-regions");
  regions.setAttribute("role", "group");
  regions.setAttribute("aria-label", "Body regions");
  regions.hidden = true;
  root.append(list, panel, status, regions, resize);
  new ResizeObserver(reportHeight).observe(root);
  containerEl.append(root);

  const cache = new Map();
  const windowedSlices = new WeakMap();
  let state;
  let studyId;
  let patientId;
  let images;
  let requestPending = false;
  let frame;
  let displayed = { zoom: 1, x: 0, y: 0 };
  let animation;
  panel.hidden = true;

  async function command(type, args = {}) {
    try {
      const response = await fetch("/api/command", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type, args, source: "manual" }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error(result.message || "Command failed");
      }
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function button(label, type, args) {
    const control = element("button", "", label);
    control.type = "button";
    control.addEventListener("click", () => command(type, args));
    return control;
  }

  function windowSlice(image, preset, bounds) {
    if (!bounds || (bounds[0] === 0 && bounds[1] === 255)) return image;
    if (!windowedSlices.has(image)) windowedSlices.set(image, new Map());
    const presets = windowedSlices.get(image);
    if (presets.has(preset)) return presets.get(preset);
    const buffer = document.createElement("canvas");
    buffer.width = image.naturalWidth;
    buffer.height = image.naturalHeight;
    const pixels = buffer.getContext("2d", { willReadFrequently: true });
    pixels.drawImage(image, 0, 0);
    const frame = pixels.getImageData(0, 0, buffer.width, buffer.height);
    const [low, high] = bounds;
    for (let index = 0; index < frame.data.length; index += 4) {
      const intensity = (frame.data[index] - low) * 255 / (high - low);
      frame.data[index] = intensity;
      frame.data[index + 1] = intensity;
      frame.data[index + 2] = intensity;
    }
    pixels.putImageData(frame, 0, 0);
    presets.set(preset, buffer);
    return buffer;
  }

  function paint() {
    if (panel.hidden) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = window.devicePixelRatio || 1;
    const backingWidth = Math.round(width * ratio);
    const backingHeight = Math.round(height * ratio);
    if (canvas.width !== backingWidth) canvas.width = backingWidth;
    if (canvas.height !== backingHeight) canvas.height = backingHeight;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const image = images?.[state.viewer.sliceIndex];
    if (!image) return;
    const study = manifest.studies.find(entry => entry.id === studyId);
    const preset = state.viewer.window;
    const source = windowSlice(image, preset, study.windows[preset]);
    const scale = Math.min(width / image.width, height / image.height) * displayed.zoom;
    context.setTransform(scale * ratio, 0, 0, scale * ratio,
      (width / 2 - displayed.x * image.width * scale) * ratio,
      (height / 2 - displayed.y * image.height * scale) * ratio);
    context.drawImage(source, -image.width / 2, -image.height / 2);
  }

  function animate(now) {
    frame = undefined;
    const fraction = Math.min(1, (now - animation.start) / ZOOM_DURATION);
    const eased = 1 - (1 - fraction) ** 3;
    for (const key of ["zoom", "x", "y"]) {
      displayed[key] = animation.from[key] + (animation.to[key] - animation.from[key]) * eased;
    }
    paint();
    if (fraction < 1) frame = requestAnimationFrame(animate);
  }

  function showList() {
    list.replaceChildren(element("h2", "", "Imaging studies"));
    const cards = element("div", "p4-cards");
    list.append(cards);
    const studies = manifest.studies.filter(study => !patientId || study.patientId === patientId);
    if (!studies.length) cards.append(element("p", "", "No studies for this case."));
    for (const study of studies) {
      const card = element("article", "p4-card");
      const thumbnail = element("img", "p4-thumbnail");
      thumbnail.alt = "";
      thumbnail.loading = "lazy";
      if (study.slices.length) {
        thumbnail.src = STUDIES_URL + study.slices[Math.floor(study.slices.length / 2)];
      }
      const details = element("div", "p4-card-details");
      const frameCount = study.slices.length;
      details.append(
        element("span", "p4-card-meta", `${study.modality} · ${study.bodyPart}`),
        element("strong", "", study.description),
        element("span", "p4-card-meta", `${frameCount} ${frameCount === 1 ? "image" : "slices"} · ${study.date}`),
      );
      const open = button("Open", "imaging.open_study", { studyId: study.id });
      open.setAttribute("aria-label", `Open ${study.description}`);
      card.append(thumbnail, details, open);
      cards.append(card);
    }
  }

  function showStudy(study) {
    status.textContent = "Loading study…";
    status.classList.add("p4-loading");
    const zoomOut = button("−", "imaging.zoom", { action: "out" });
    const zoomIn = button("+", "imaging.zoom", { action: "in" });
    zoomOut.setAttribute("aria-label", "Zoom out");
    zoomIn.setAttribute("aria-label", "Zoom in");
    const zoomControls = element("div", "p4-tools p4-zoom-tools");
    zoomControls.append(zoomOut, zoomIn);
    const presets = element("div", "p4-tools p4-presets");
    presets.setAttribute("role", "group");
    presets.setAttribute("aria-label", "Window presets");
    for (const preset of Object.keys(study.windows)) {
      const control = button(presetLabel(preset), "imaging.window", { preset });
      control.dataset.preset = preset;
      presets.append(control);
    }
    const actions = element("div", "p4-tools p4-actions");
    actions.append(button("Reset", "imaging.reset_view"), expand, button("Close", "imaging.close"));
    toolbar.replaceChildren(zoomControls, presets, actions);
    if (!cache.has(study.id)) {
      const pending = Promise.all(study.slices.map(loadImage)).catch(error => {
        cache.delete(study.id);
        throw error;
      });
      cache.set(study.id, pending);
    }
    cache.get(study.id).then(loaded => {
      if (studyId !== study.id) return;
      images = loaded;
      status.textContent = "";
      status.classList.remove("p4-loading");
      paint();
    }, error => {
      if (studyId !== study.id) return;
      status.textContent = error.message;
      status.classList.remove("p4-loading");
    });
  }

  panel.addEventListener("wheel", async event => {
    if (!images || images.length < 2 || !event.deltaY) return;
    event.preventDefault();
    const delta = Math.sign(event.deltaY);
    const nextIndex = state.viewer.sliceIndex + delta;
    if (requestPending || nextIndex < 0 || nextIndex >= images.length) return;
    requestPending = true;
    try {
      await command("imaging.slice", { delta });
    } finally {
      requestPending = false;
    }
  }, { passive: false });

  new ResizeObserver(paint).observe(viewport);

  function update(nextState) {
    const previous = state?.viewer;
    const study = manifest.studies.find(entry => entry.id === nextState.viewer.studyId);
    const studyChanged = studyId !== nextState.viewer.studyId;
    const patientChanged = patientId !== nextState.patient?.id;
    state = nextState;
    studyId = state.viewer.studyId;
    patientId = state.patient?.id;
    list.hidden = Boolean(study);
    panel.hidden = !study;

    if (studyChanged) {
      regions.replaceChildren();
      if (study?.regionGroup) {
        for (const region of manifest.studies) {
          if (region.regionGroup !== study.regionGroup || region.patientId !== study.patientId) continue;
          const control = button(region.bodyPart, "imaging.open_study", { studyId: region.id });
          control.setAttribute("aria-pressed", String(region.id === study.id));
          control.disabled = region.id === study.id;
          regions.append(control);
        }
      }
      regions.hidden = !regions.childElementCount;
      root.classList.toggle("p4-has-regions", !regions.hidden);
      cancelAnimationFrame(frame);
      frame = undefined;
      images = undefined;
      status.classList.remove("p4-loading");
      status.textContent = studyId && !study ? "Study unavailable." : "";
    }
    if (!study) {
      if (studyChanged || patientChanged || !list.childElementCount) showList();
      return;
    }

    const { zoom, pan, sliceIndex, window: preset } = state.viewer;
    const target = { zoom, x: pan.x, y: pan.y };
    if (studyChanged) {
      displayed = target;
      showStudy(study);
    } else if (previous.zoom !== zoom || previous.pan.x !== pan.x || previous.pan.y !== pan.y) {
      animation = { from: { ...displayed }, to: target, start: performance.now() };
      if (frame === undefined) frame = requestAnimationFrame(animate);
    }

    const patient = state.patient;
    const labels = [
      patient ? `${patient.name}\nAge ${patient.age} · ID ${patient.id}` : "",
      `${study.description}\n${study.date} · ${study.modality}`,
      `Slice ${sliceIndex + 1} / ${study.slices.length}\nZoom ${zoom.toFixed(1)}×`,
      `W/L: ${presetLabel(preset)}`,
    ];
    hud.forEach((node, index) => {
      if (node.textContent === labels[index]) return;
      node.textContent = labels[index];
      if (!studyChanged && index >= 2) {
        node.getAnimations().forEach(effect => effect.cancel());
        node.animate([{ color: "#7edaca" }, { color: "#e6eef5" }], 450);
      }
    });
    for (const control of toolbar.querySelectorAll("[data-preset]")) {
      control.setAttribute("aria-pressed", String(control.dataset.preset === preset));
    }
    position.hidden = study.slices.length < 2;
    position.max = study.slices.length;
    position.value = sliceIndex + 1;
    position.setAttribute("aria-valuetext", labels[2].split("\n")[0]);
    paint();
  }

  return { update };
}
