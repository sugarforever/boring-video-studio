import { readFile } from "node:fs/promises";
import { posix } from "node:path";
import { resolveStarts, toNumber } from "$lib/cut/preview-runtime.js";
import { resolveInside } from "$lib/server/shared/files";

// Server-side reading of HyperFrames HTML, without a DOM: a start-tag scanner
// for conformance checks and digests, and the transform that prepares an entry
// file for the app's sandboxed preview runtime.

export type ScannedElement = { tag: string; attributes: Record<string, string> };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };
function decode(value: string) {
  return value.replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, name: string) => ENTITIES[name]);
}

/** Every start tag with its attributes, ignoring comments, scripts and styles. */
export function scanElements(html: string): ScannedElement[] {
  const text = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "<$1>");
  const elements: ScannedElement[] = [];
  const tag = /<([a-zA-Z][\w-]*)((?:\s+[^\s=/>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
  const attribute = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const match of text.matchAll(tag)) {
    const attributes: Record<string, string> = {};
    for (const a of match[2].matchAll(attribute)) {
      const name = a[1].toLowerCase();
      if (!(name in attributes)) attributes[name] = decode(a[2] ?? a[3] ?? a[4] ?? "");
    }
    elements.push({ tag: match[1].toLowerCase(), attributes });
  }
  return elements;
}

export type EntryHost = { id: string; src: string; start: number; duration?: number; unresolved?: string };
export type EntryOutline = { rootId: string; duration?: number; width?: number; height?: number; hosts: EntryHost[] };

/** The root composition and its scene hosts, with starts resolved. */
export function outlineEntry(html: string): EntryOutline | undefined {
  const declared = scanElements(html).filter((e) => "data-composition-id" in e.attributes);
  const root = declared[0];
  if (!root) return undefined;
  const hosts = declared.slice(1).filter((e) => e.attributes["data-composition-src"]);
  const timed = resolveStarts(
    hosts.map((e) => ({
      id: e.attributes["data-composition-id"],
      element: e.attributes.id,
      start: e.attributes["data-start"],
      duration: e.attributes["data-duration"],
    })),
  );
  return {
    rootId: root.attributes["data-composition-id"],
    duration: toNumber(root.attributes["data-duration"]),
    width: toNumber(root.attributes["data-width"]),
    height: toNumber(root.attributes["data-height"]),
    hosts: hosts.map((e, i) => ({
      id: e.attributes["data-composition-id"] || e.attributes.id || "",
      src: e.attributes["data-composition-src"],
      start: timed[i].start,
      duration: timed[i].duration,
      ...(timed[i].unresolved ? { unresolved: timed[i].unresolved } : {}),
    })),
  };
}

const MAX_COMPOSITIONS = 64;
const MAX_COMPOSITION_BYTES = 8 * 1024 * 1024;

/**
 * Read every scene file the entry mounts, recursively. Scene paths resolve
 * against the entry's folder (the HyperFrames project root) and must stay
 * inside the project.
 */
export async function collectCompositions(projectRoot: string, entry: string, html: string) {
  const base = posix.dirname(entry) === "." ? "" : posix.dirname(entry);
  const files: Record<string, string> = {};
  const missing: string[] = [];
  let bytes = 0;
  const queue = [html];
  while (queue.length) {
    const next = queue.shift()!;
    for (const element of scanElements(next)) {
      const src = element.attributes["data-composition-src"];
      if (!src || src in files || missing.includes(src)) continue;
      if (Object.keys(files).length >= MAX_COMPOSITIONS) {
        missing.push(src);
        continue;
      }
      try {
        const path = await resolveInside(projectRoot, base ? posix.join(base, src) : src);
        const text = await readFile(path, "utf8");
        bytes += Buffer.byteLength(text);
        if (bytes > MAX_COMPOSITION_BYTES) throw Error("too large");
        files[src] = text;
        queue.push(text);
      } catch {
        missing.push(src);
      }
    }
  }
  return { files, missing };
}

// GSAP loaded from a CDN in a HyperFrames entry; the preview serves it locally.
const REMOTE_GSAP = /<script\b[^>]*\bsrc\s*=\s*["']https?:\/\/[^"']*\bgsap[^"']*["'][^>]*>\s*<\/script\s*>/gi;

/** JSON that is safe inside a <script> element. */
function scriptJson(value: unknown) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

/**
 * Prepare an entry file for the preview runtime: local GSAP, the timeline
 * registry before any page script, the scene files embedded, and the runtime
 * module last. `runtimeBase` is the absolute URL of the /cut-runtime route.
 */
export function previewDocument(html: string, compositions: Record<string, string>, runtimeBase: string) {
  const head =
    `<script>window.__timelines=window.__timelines||{};window.__hf=window.__hf||{buildReady:{}};window.__bvsAutostart=true;</script>` +
    `<script src="${runtimeBase}/gsap.min.js"></script>` +
    `<script type="application/json" id="__bvs_compositions">${scriptJson(compositions)}</script>`;
  const tail = `<script type="module" src="${runtimeBase}/preview-runtime.js"></script>`;
  let document = html.replace(REMOTE_GSAP, "");
  if (/<head\b[^>]*>/i.test(document)) document = document.replace(/<head\b[^>]*>/i, (tag) => tag + head);
  else if (/<html\b[^>]*>/i.test(document)) document = document.replace(/<html\b[^>]*>/i, (tag) => `${tag}<head>${head}</head>`);
  else document = head + document;
  if (/<\/body\s*>/i.test(document)) document = document.replace(/<\/body\s*>(?![\s\S]*<\/body\s*>)/i, `${tail}</body>`);
  else document += tail;
  return document;
}

/**
 * Content-Security-Policy for project HTML. `sandbox` gives the document an
 * opaque origin even when opened directly, so agent-written HTML can never act
 * as the app; network access is limited to this server and fetches are blocked.
 */
export function previewPolicy(origin: string) {
  return [
    "sandbox allow-scripts",
    `default-src ${origin} data: blob:`,
    `script-src ${origin} 'unsafe-inline' blob:`,
    `style-src ${origin} 'unsafe-inline'`,
    `img-src ${origin} data: blob:`,
    `media-src ${origin} data: blob:`,
    `font-src ${origin} data:`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${origin}`,
  ].join("; ");
}
