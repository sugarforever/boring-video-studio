import { expect, test } from "vitest";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isActive, resolveStarts, scopedSource, timecode } from "../src/lib/cut/preview-runtime.js";
import {
  collectCompositions,
  outlineEntry,
  previewDocument,
  previewPolicy,
  scanElements,
} from "../src/lib/server/cut/html";

const fixture = join(import.meta.dirname, "fixtures", "cut-project");

test("starts resolve from seconds and from references to earlier elements, as HyperFrames does", () => {
  const resolved = resolveStarts([
    { id: "intro", start: "0", duration: "4" },
    { id: "body", start: "intro", duration: "6" },
    { id: "outro", start: "body + 0.5", duration: "2" },
    { id: "overlap", start: "outro - 1", duration: "1" },
    { id: "typo", start: "nope", duration: "1" },
    { id: "loop", start: "loop", duration: "1" },
  ]);
  expect(resolved.map((r) => r.start)).toEqual([0, 4, 10.5, 11.5, 0, 0]);
  expect(resolved[4].unresolved).toBe("nope");
  expect(resolved[5].unresolved).toBe("loop");
  // A host's element id also works as a reference.
  expect(resolveStarts([{ id: "a", element: "a-host", start: "0", duration: "2" }, { id: "b", start: "a-host + 1" }])[1].start).toBe(3);
});

test("clips show over [start, start + duration) and timecodes count frames", () => {
  expect(isActive(4, 0, 4)).toBe(false);
  expect(isActive(3.99, 0, 4)).toBe(true);
  expect(isActive(0, 0.2, 1)).toBe(false);
  expect(timecode(0)).toBe("00:00:00");
  expect(timecode(65.5, 30)).toBe("01:05:15");
  expect(timecode(1 / 30, 30)).toBe("00:00:01");
});

test("each inline scene script gets its own scope, so scenes can reuse top-level names", () => {
  const a = scopedSource(null, "const tl = 1; out.push(tl);");
  const b = scopedSource("text/javascript", "const tl = 2; out.push(tl);");
  const out: number[] = [];
  new Function("out", a + b)(out);
  expect(out).toEqual([1, 2]);
  expect(scopedSource("module", "export {}")).toBe("export {}");
  expect(scopedSource("application/json", "{}")).toBe("{}");
});

test("the entry outline finds the root and resolves scene hosts", async () => {
  const html = await readFile(join(fixture, "index.html"), "utf8");
  const outline = outlineEntry(html)!;
  expect(outline).toMatchObject({ rootId: "main", duration: 10, width: 1920, height: 1080 });
  expect(outline.hosts).toEqual([
    { id: "s01", src: "compositions/s01.html", start: 0, duration: 4 },
    { id: "s02", src: "compositions/s02.html", start: 4, duration: 6 },
  ]);
  // Comments and script bodies never count as markup.
  expect(scanElements(`<!-- <div data-composition-id="x"> --><script>"<div data-composition-id='y'>"</script><p a='1' b=2 c>`)).toEqual([
    { tag: "script", attributes: {} },
    { tag: "p", attributes: { a: "1", b: "2", c: "" } },
  ]);
});

test("the preview document loads local GSAP, the registry and embedded scenes before page scripts", async () => {
  const html = await readFile(join(fixture, "index.html"), "utf8");
  const { files, missing } = await collectCompositions(fixture, "index.html", html);
  expect(Object.keys(files).sort()).toEqual(["compositions/s01.html", "compositions/s02.html"]);
  expect(missing).toEqual([]);
  const document = previewDocument(html, { ...files, "x.html": "</script><script>alert(1)</script>" }, "http://127.0.0.1:5173/cut-runtime");
  expect(document).not.toContain("cdn.jsdelivr.net");
  const head = document.indexOf("<head>") + "<head>".length;
  expect(document.indexOf("window.__timelines=")).toBe(head + "<script>".length);
  expect(document.indexOf("http://127.0.0.1:5173/cut-runtime/gsap.min.js")).toBeLessThan(document.indexOf('window.__timelines["main"]'));
  expect(document).toMatch(/<script type="module" src="http:\/\/127\.0\.0\.1:5173\/cut-runtime\/preview-runtime\.js"><\/script><\/body>/);
  // Embedded file content can never close the JSON script element.
  const json = /<script type="application\/json" id="__bvs_compositions">([\s\S]*?)<\/script>/.exec(document)![1];
  expect(json).not.toContain("</script>");
  expect(JSON.parse(json)["x.html"]).toBe("</script><script>alert(1)</script>");
});

test("scene files outside the project are not embedded", async () => {
  const { files, missing } = await collectCompositions(fixture, "index.html", `<div data-composition-id="a" data-composition-src="../index.html"></div>`);
  expect(files).toEqual({});
  expect(missing).toEqual(["../index.html"]);
});

test("project HTML is sandboxed with no network fetches", () => {
  const policy = previewPolicy("http://127.0.0.1:4000");
  expect(policy).toContain("sandbox allow-scripts");
  expect(policy).not.toContain("allow-same-origin");
  expect(policy).toContain("connect-src 'none'");
  expect(policy).toContain("script-src http://127.0.0.1:4000 'unsafe-inline'");
});
