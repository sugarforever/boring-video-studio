import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, sep } from "node:path";
import { Readable } from "node:stream";
import { ApiError } from "../errors";

// Serving files from a feature's folder (a cut project, a Production, source
// footage): path containment (no traversal, no symlink escape), content types
// and byte ranges so <video> can seek.

/** A relative `/`-separated path that cannot climb out of the folder it names a file in. */
export function isSafeRelative(relative: unknown): relative is string {
  return (
    typeof relative === "string" &&
    !!relative &&
    !isAbsolute(relative) &&
    !relative.includes("\\") &&
    !relative.includes("\0") &&
    !relative.split("/").some((part) => part === ".." || part === "." || part === "")
  );
}

/** Resolve `relative` to a real file inside `root`, or throw FILE_NOT_FOUND. */
export async function resolveInside(root: string, relative: string): Promise<string> {
  const refuse = () => new ApiError(404, "FILE_NOT_FOUND", "File not found");
  if (!isSafeRelative(relative)) throw refuse();
  let realRoot: string;
  let real: string;
  try {
    realRoot = await realpath(root);
    real = await realpath(join(realRoot, relative));
  } catch {
    throw refuse();
  }
  if (real !== realRoot && !real.startsWith(realRoot + sep)) throw refuse();
  const info = await stat(real).catch(() => undefined);
  if (!info?.isFile()) throw refuse();
  return real;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".srt": "text/plain; charset=utf-8",
  ".vtt": "text/vtt; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".mkv": "video/x-matroska",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".aac": "audio/aac",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".flac": "audio/flac",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
};

export function contentType(path: string) {
  return TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

const MEDIA = /^(video|audio|image)\//;
export const isMediaPath = (path: string) => MEDIA.test(contentType(path));

/** A file response that honours a single `Range: bytes=` request. */
export async function serveFile(request: Request, path: string, headers: Record<string, string> = {}) {
  const info = await stat(path).catch(() => undefined);
  if (!info?.isFile()) throw new ApiError(404, "FILE_NOT_FOUND", "File not found");
  const size = info.size;
  const base: Record<string, string> = {
    "content-type": contentType(path),
    "accept-ranges": "bytes",
    "cache-control": "no-cache",
    "x-content-type-options": "nosniff",
    ...headers,
  };
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range")?.trim() ?? "");
  if (range && (range[1] || range[2])) {
    let start: number;
    let end: number;
    if (range[1]) {
      start = Number(range[1]);
      end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    } else {
      start = Math.max(0, size - Number(range[2]));
      end = size - 1;
    }
    if (start > end || start >= size)
      return new Response(null, { status: 416, headers: { ...base, "content-range": `bytes */${size}` } });
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
      status: 206,
      headers: { ...base, "content-length": String(end - start + 1), "content-range": `bytes ${start}-${end}/${size}` },
    });
  }
  if (request.method === "HEAD") return new Response(null, { headers: { ...base, "content-length": String(size) } });
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, {
    headers: { ...base, "content-length": String(size) },
  });
}
