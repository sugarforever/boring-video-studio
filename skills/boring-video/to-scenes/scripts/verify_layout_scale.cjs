#!/usr/bin/env node
/* Fails when scene-pattern layouts or preset samples use font sizes or spacing off the layout
   scale (references/layout-system.md). No dependencies: node scripts/verify_layout_scale.cjs */
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const root = path.resolve(__dirname, "../assets/scene-patterns");
const window = {};
vm.runInNewContext(fs.readFileSync(path.join(root, "themes.js"), "utf8"), { window });
const scale = window.SceneScale;
const known = new Set(Object.keys(scale.vars()));
const spaces = new Set(Object.values(scale.space));
const problems = [];

const SPACING = /(?<![-\w])((?:row-|column-)?gap|padding(?:-(?:top|right|bottom|left))?|margin(?:-(?:top|right|bottom|left))?)\s*:\s*([^;"]*)/g;
const VAR = /var\((--bv-[a-z0-9-]+)(?:,[^)]*)?\)/g;

function check(file, source, exempt = false) {
  for (const [, size] of source.matchAll(/font-size\s*:\s*([^;"}]*)/g)) {
    const px = /^(\d+(?:\.\d+)?)px$/.exec(size.trim());
    if (px && exempt && Number(px[1]) > scale.fs.mega) continue;
    if (!/^var\(--bv-fs-[a-z-]+\)$/.test(size.trim())) problems.push(`${file}: font-size ${size.trim()}`);
  }
  for (const [, prop, value] of source.matchAll(SPACING)) {
    // A negative step is written calc(-1 * var(...)); "-var(...)" is invalid CSS and is rejected.
    const parts = value.trim().replace(/calc\(-1 \* (var\(--bv-[a-z0-9-]+\))\)/g, "$1").split(/\s+/);
    for (const part of parts) {
      if (/^(0|auto|var\(--bv-(space-\d+|margin-[a-z]+|gutter)\)|\{\{t\.kPad\}\}|\d+(\.\d+)?%)$/.test(part)) continue;
      problems.push(`${file}: ${prop} ${part}`);
    }
  }
  for (const [, name] of source.matchAll(VAR)) if (!known.has(name)) problems.push(`${file}: unknown ${name}`);
}

for (const file of fs.readdirSync(path.join(root, "layouts")).filter((f) => f.endsWith(".html")).sort()) {
  const html = fs.readFileSync(path.join(root, "layouts", file), "utf8");
  for (const tag of html.match(/<[a-z][^>]*>/g) || []) check(file, tag, /data-scale-exempt="[^"]+"/.test(tag));
}

// Samples are standalone compositions: they declare the --bv-* variables themselves, and their
// SVG drawn at 1 unit = 1 screen px uses font-size attributes, which must be scale values.
const samples = path.resolve(__dirname, "../samples");
const sizes = new Set(Object.values(scale.fs).map(String));
for (const dir of fs.readdirSync(samples).sort()) {
  const file = `samples/${dir}/index.html`;
  const html = fs.readFileSync(path.join(samples, dir, "index.html"), "utf8");
  const declared = new Map([...html.matchAll(/(--bv-[a-z0-9-]+)\s*:\s*([^;]*);/g)].map((m) => [m[1], m[2].trim()]));
  for (const [name, value] of Object.entries(scale.vars()))
    if (declared.get(name) !== value) problems.push(`${file}: ${name} must be ${value}`);
  check(file, html.replace(/--bv-[a-z0-9-]+\s*:[^;]*;/g, ""));
  for (const [, n] of html.matchAll(/font-size="([^"]*)"/g)) if (!sizes.has(n)) problems.push(`${file}: font-size="${n}"`);
}

const themes = fs.readFileSync(path.join(root, "themes.js"), "utf8");
for (const [, pad] of themes.matchAll(/kPad:'([^']*)'/g))
  for (const part of pad.split(/\s+/)) {
    const v = parseFloat(part);
    if (v !== 0 && !spaces.has(v)) problems.push(`themes.js: kPad ${pad}`);
  }

if (problems.length) {
  console.error(`${problems.length} value(s) off the layout scale:\n  ` + problems.join("\n  "));
  process.exit(1);
}
console.log("Layouts and samples use only layout-scale font sizes and spacing");
