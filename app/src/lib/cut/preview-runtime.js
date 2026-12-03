// Boring Video Studio's HyperFrames preview runtime.
//
// Plays a HyperFrames project inside the app without HyperFrames Studio. It
// runs in a sandboxed (opaque-origin) iframe whose HTML the server prepared:
// GSAP is local, `window.__timelines` exists before page scripts run, and every
// `data-composition-src` scene file is embedded as JSON so no fetch is needed.
//
// The runtime mounts each scene, then answers the parent's transport messages.
// Every frame is a pure function of the playhead: each `.clip` shows over
// [start, start + duration) on its composition's clock, and every registered
// timeline is seeked to its local time, matching the HyperFrames render
// contract. The pure helpers below are also used by the server's conformance
// check and by tests, so timing resolves the same way everywhere.

const REFERENCE = /^\s*([A-Za-z][\w-]*)\s*(?:([+-])\s*(\d+(?:\.\d+)?))?\s*$/;

/** A finite number from an attribute, or undefined. */
export function toNumber(value) {
  if (value === null || value === undefined || String(value).trim() === "") return undefined;
  const result = Number(value);
  return Number.isFinite(result) ? result : undefined;
}

/**
 * Resolve the start of every timed item. `start` may be a number of seconds,
 * an id ("when that element ends") or "id + n" / "id - n". Unknown ids and
 * cycles resolve to 0, as HyperFrames does, and are reported.
 *
 * @param {{ id?: string, element?: string, start?: string|null, duration?: string|null }[]} items
 * @returns {{ start: number, duration: number|undefined, unresolved?: string }[]}
 */
export function resolveStarts(items) {
  const byRef = new Map();
  for (const item of items) {
    for (const key of [item.element, item.id]) if (key && !byRef.has(key)) byRef.set(key, item);
  }
  const results = new Map();
  function startOf(item, seen) {
    const done = results.get(item);
    if (done) return done.start;
    const raw = item.start;
    let start = toNumber(raw);
    let unresolved;
    if (start === undefined && raw !== null && raw !== undefined && String(raw).trim() !== "") {
      const match = REFERENCE.exec(String(raw));
      const target = match ? byRef.get(match[1]) : undefined;
      if (!target || seen.has(target) || target === item) {
        unresolved = String(raw);
        start = 0;
      } else {
        const end = startOf(target, new Set([...seen, item])) + (toNumber(target.duration) ?? 0);
        const offset = Number(match[3] ?? 0);
        start = match[2] === "-" ? end - offset : end + offset;
      }
    }
    const result = { start: start ?? 0, duration: toNumber(item.duration), ...(unresolved ? { unresolved } : {}) };
    results.set(item, result);
    return result.start;
  }
  return items.map((item) => {
    startOf(item, new Set());
    return results.get(item);
  });
}

/** Whether a clip shows at local time `t`: [start, start + duration). */
export function isActive(t, start, duration) {
  if (duration === undefined) return t >= start;
  return t >= start && t < start + duration;
}

/** Clamp a value into [min, max]. */
export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

/** Format seconds as mm:ss:ff at `fps`. */
export function timecode(seconds, fps = 30) {
  const frames = Math.max(0, Math.round(seconds * fps));
  const perMinute = fps * 60;
  const m = Math.floor(frames / perMinute);
  const s = Math.floor((frames % perMinute) / fps);
  const f = frames % Math.round(fps);
  const pad = (n) => String(n).padStart(2, "0");
  return `${pad(m)}:${pad(s)}:${pad(f)}`;
}

// ---------------------------------------------------------------------------
// In-iframe runtime

const MESSAGE = "bvs-preview";
const MAX_DEPTH = 3;

function readVariables(element) {
  const raw = element?.getAttribute?.("data-composition-variables");
  if (!raw) return {};
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return {};
    return Object.fromEntries(list.filter((v) => v && typeof v.id === "string").map((v) => [v.id, v.default]));
  } catch {
    return {};
  }
}

function readValues(element) {
  const raw = element?.getAttribute?.("data-variable-values");
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

function applyVariables(scope, values) {
  for (const [id, value] of Object.entries(values)) {
    if (value === undefined || value === null) continue;
    if (typeof value === "string" || typeof value === "number") scope.style?.setProperty?.(`--${id}`, String(value));
  }
  for (const element of scope.querySelectorAll("[data-var-text]")) {
    const value = values[element.getAttribute("data-var-text")];
    if (value !== undefined && value !== null) element.textContent = String(value);
  }
  for (const element of scope.querySelectorAll("[data-var-src]")) {
    const value = values[element.getAttribute("data-var-src")];
    if (typeof value === "string" && value) element.setAttribute("src", value);
  }
}

const CLASSIC_SCRIPT = /^(|text\/javascript|application\/javascript)$/i;

/**
 * Run a script element's code: inline scripts execute when re-created. Every
 * scene shares this window, and scene scripts commonly declare the same
 * top-level names (`const tl = …`), so each inline classic script runs in its
 * own block scope, as HyperFrames scopes sub-composition scripts.
 */
export function scopedSource(type, source) {
  return CLASSIC_SCRIPT.test((type ?? "").trim()) ? `{\n${source}\n}` : source;
}

function runScript(doc, original, host, warn) {
  return new Promise((resolve) => {
    const script = doc.createElement("script");
    for (const { name, value } of original.attributes) script.setAttribute(name, value);
    try {
      if (original.src) {
        script.onload = () => resolve();
        script.onerror = () => {
          warn(`script ${original.getAttribute("src")} did not load`);
          resolve();
        };
        host.appendChild(script);
      } else {
        script.textContent = scopedSource(original.getAttribute("type"), original.textContent);
        host.appendChild(script);
        resolve();
      }
    } catch (error) {
      warn(`a scene script failed: ${error?.message ?? error}`);
      resolve();
    }
  });
}

export function install(win) {
  const doc = win.document;
  const warnings = [];
  win.__timelines = win.__timelines || {};
  const style = doc.createElement("style");
  // Scene hosts are laid out full-frame, as the HyperFrames runtime does.
  style.textContent =
    "[data-bvs-hidden]{visibility:hidden!important}" +
    "[data-composition-src]{position:absolute;left:0;top:0;width:100%;height:100%}";
  doc.head ? doc.head.appendChild(style) : doc.documentElement.appendChild(style);

  let compositions = {};
  try {
    compositions = JSON.parse(doc.getElementById("__bvs_compositions")?.textContent || "{}");
  } catch {
    warnings.push("Embedded scene files could not be read");
  }

  /** @type {{ id: string, element: Element, clips: { element: Element, start: number, duration: number|undefined }[], hosts: any[] }} */
  const compositionsById = new Map();

  // The mount an element belongs to. A host belongs to the composition that
  // declares it, even after it becomes a mount itself.
  const ownerOf = (element) =>
    (element.hasAttribute("data-bvs-mount") ? element.parentElement : element)?.closest("[data-bvs-mount]");

  function collect(rootElement, id) {
    // Clips and hosts that belong to this composition, not to nested mounts.
    const mountElement = rootElement.closest("[data-bvs-mount]");
    const own = [...rootElement.querySelectorAll("[data-start], [data-composition-src]")].filter(
      (element) => ownerOf(element) === mountElement,
    );
    const timed = own.filter((element) => element !== rootElement);
    const resolved = resolveStarts(
      timed.map((element) => ({
        id: element.getAttribute("data-composition-id") || element.id,
        element: element.id,
        start: element.getAttribute("data-start"),
        duration: element.getAttribute("data-duration"),
      })),
    );
    const clips = [];
    const hosts = [];
    timed.forEach((element, index) => {
      const { start, duration, unresolved } = resolved[index];
      if (unresolved) warnings.push(`${element.id || "an element"} starts at "${unresolved}", which names no earlier element`);
      if (element.hasAttribute("data-composition-src")) hosts.push({ element, start, duration, id: element.getAttribute("data-composition-id") || element.id });
      else if (element.classList.contains("clip") || element.matches("video, audio")) clips.push({ element, start, duration });
    });
    compositionsById.set(id, { id, element: rootElement, clips, hosts });
    return hosts;
  }

  async function mount(host, depth) {
    const src = host.getAttribute("data-composition-src");
    const id = host.getAttribute("data-composition-id") || host.id;
    const source = compositions[src];
    if (typeof source !== "string") {
      warnings.push(`Scene ${id}: ${src} is missing`);
      return [];
    }
    const parsed = new win.DOMParser().parseFromString(source, "text/html");
    const template = parsed.querySelector("template");
    if (!template) {
      warnings.push(`Scene ${id}: ${src} has no <template>`);
      return [];
    }
    host.setAttribute("data-bvs-mount", id);
    const fragment = doc.importNode(template.content, true);
    const scripts = [...fragment.querySelectorAll("script")];
    for (const script of scripts) script.remove();
    // Scene files style their root as #root, which the page root also uses.
    // Give each scene root its own id and point its styles at it, so neither
    // file's #root rules reach the other.
    const sceneRoot = [...fragment.children].find((element) => element.hasAttribute("data-composition-id"));
    if (sceneRoot?.id === "root") {
      const scoped = `${id}__bvs_root`;
      sceneRoot.id = scoped;
      for (const sheet of fragment.querySelectorAll("style")) {
        sheet.textContent = sheet.textContent.replace(/#root(?![\w-])/g, `#${CSS.escape(scoped)}`);
      }
    }
    host.appendChild(fragment);
    applyVariables(host, { ...readVariables(sceneRoot ?? host), ...readValues(host) });
    for (const script of scripts) await runScript(doc, script, host, (message) => warnings.push(`Scene ${id}: ${message}`));
    if (!win.__timelines[id]) warnings.push(`Scene ${id} registered no timeline as window.__timelines["${id}"]`);
    const hosts = collect(sceneRoot ?? host, id);
    if (depth < MAX_DEPTH) for (const nested of hosts) await mount(nested.element, depth + 1);
    return hosts;
  }

  const root = doc.querySelector("[data-composition-id]");
  const info = {
    width: toNumber(root?.getAttribute("data-width")) ?? 1920,
    height: toNumber(root?.getAttribute("data-height")) ?? 1080,
    duration: toNumber(root?.getAttribute("data-duration")) ?? 0,
    rootId: root?.getAttribute("data-composition-id") ?? "",
  };
  let live = false;
  let muted = false;
  let ready = false;
  let lastTime = 0;

  function seekComposition(id, t, visible) {
    const composition = compositionsById.get(id);
    if (!composition) return;
    const timeline = win.__timelines[id];
    if (timeline && typeof timeline.totalTime === "function") {
      const length = typeof timeline.totalDuration === "function" ? timeline.totalDuration() : Infinity;
      timeline.totalTime(clamp(t, 0, length), false);
    }
    for (const clip of composition.clips) {
      const active = visible && isActive(t, clip.start, clip.duration);
      clip.element.toggleAttribute("data-bvs-hidden", !active);
      if (clip.element instanceof win.HTMLMediaElement) syncMedia(clip.element, t - clip.start, active);
    }
    for (const host of composition.hosts) {
      const active = visible && isActive(t, host.start, host.duration);
      host.element.toggleAttribute("data-bvs-hidden", !active);
      seekComposition(host.id, clamp(t - host.start, 0, host.duration ?? Infinity), active);
    }
  }

  function syncMedia(media, local, active) {
    const rate = toNumber(media.getAttribute("data-playback-rate")) ?? 1;
    const offset = toNumber(media.getAttribute("data-media-start")) ?? 0;
    const target = Math.max(0, offset + local * rate);
    const audible = media.tagName === "AUDIO" || media.getAttribute("data-has-audio") === "true";
    media.muted = muted || !audible;
    media.volume = clamp(toNumber(media.getAttribute("data-volume")) ?? 1, 0, 1);
    media.playbackRate = rate;
    if (!active) {
      if (!media.paused) media.pause();
      return;
    }
    const drift = Math.abs((media.currentTime || 0) - target);
    if (live) {
      if (drift > 0.25) media.currentTime = target;
      if (media.paused) media.play().catch(() => {});
    } else {
      if (!media.paused) media.pause();
      if (drift > 0.02) media.currentTime = target;
    }
  }

  function seek(t) {
    lastTime = clamp(t, 0, info.duration || t);
    if (ready) seekComposition(info.rootId, lastTime, true);
  }

  function post(message) {
    win.parent?.postMessage({ source: MESSAGE, ...message }, "*");
  }

  win.addEventListener("message", (event) => {
    if (event.source !== win.parent) return;
    const data = event.data;
    if (!data || data.source !== MESSAGE) return;
    if (data.type === "seek") seek(Number(data.t) || 0);
    else if (data.type === "play") {
      live = true;
      seek(Number(data.t) || 0);
    } else if (data.type === "pause") {
      live = false;
      seek(Number(data.t ?? lastTime) || 0);
    } else if (data.type === "mute") {
      muted = !!data.muted;
      seek(lastTime);
    }
  });

  async function start() {
    try {
      if (!root) throw new Error("This file has no element with data-composition-id");
      if (typeof win.gsap === "undefined") warnings.push("GSAP is not loaded; animations will not play");
      root.setAttribute("data-bvs-mount", info.rootId);
      applyVariables(root, readVariables(doc.documentElement));
      const hosts = collect(root, info.rootId);
      for (const host of hosts) await mount(host.element, 1);
      if (win.__hf?.buildReady) await Promise.allSettled(Object.values(win.__hf.buildReady));
      if (doc.fonts?.ready) await doc.fonts.ready.catch(() => {});
      if (!win.__timelines[info.rootId]) warnings.push(`The root registered no timeline as window.__timelines["${info.rootId}"]`);
      ready = true;
      seek(lastTime);
      const scenes = (compositionsById.get(info.rootId)?.hosts ?? []).map((host) => ({
        id: host.id,
        start: host.start,
        duration: host.duration ?? Math.max(0, info.duration - host.start),
      }));
      post({ type: "ready", ...info, scenes, timelines: Object.keys(win.__timelines), warnings: [...new Set(warnings)] });
    } catch (error) {
      post({ type: "error", message: error instanceof Error ? error.message : String(error) });
    }
  }

  win.addEventListener("error", (event) => {
    warnings.push(`Script error: ${event.message}`);
    if (ready) post({ type: "warning", message: `Script error: ${event.message}` });
  });
  if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", () => void start(), { once: true });
  else void start();
  return { seek, info };
}

if (typeof window !== "undefined" && window.__bvsAutostart) install(window);
