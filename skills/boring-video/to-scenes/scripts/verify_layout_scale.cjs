#!/usr/bin/env node
/* Fails when scene-pattern layouts use font sizes or spacing off the layout scale
   (references/layout-system.md). No dependencies: node scripts/verify_layout_scale.cjs */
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

const SPACING = /\b((?:row-|column-)?gap|padding(?:-(?:top|right|bottom|left))?|margin(?:-(?:top|right|bottom|left))?)\s*:\s*([^;"]*)/g;
const VAR = /var\((--bv-[a-z0-9-]+)(?:,[^)]*)?\)/g;

for (const file of fs.readdirSync(path.join(root, "layouts")).filter((f) => f.endsWith(".html")).sort()) {
  const html = fs.readFileSync(path.join(root, "layouts", file), "utf8");
  for (const tag of html.match(/<[a-z][^>]*>/g) || []) {
    const exempt = /data-scale-exempt="[^"]+"/.test(tag);
    for (const [, size] of tag.matchAll(/font-size\s*:\s*([^;"]*)/g)) {
      const px = /^(\d+(?:\.\d+)?)px$/.exec(size.trim());
      if (px && exempt && Number(px[1]) > scale.fs.mega) continue;
      if (!/^var\(--bv-fs-[a-z-]+\)$/.test(size.trim())) problems.push(`${file}: font-size ${size.trim()}`);
    }
    for (const [, prop, value] of tag.matchAll(SPACING)) {
      // A negative step is written calc(-1 * var(...)); "-var(...)" is invalid CSS and is rejected.
      const parts = value.trim().replace(/calc\(-1 \* (var\(--bv-[a-z0-9-]+\))\)/g, "$1").split(/\s+/);
      for (const part of parts) {
        if (/^(0|auto|var\(--bv-(space-\d+|margin-[a-z]+)\)|\{\{t\.kPad\}\}|\d+(\.\d+)?%)$/.test(part)) continue;
        problems.push(`${file}: ${prop} ${part}`);
      }
    }
    for (const [, name] of tag.matchAll(VAR)) if (!known.has(name)) problems.push(`${file}: unknown ${name}`);
  }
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
console.log("Layouts use only layout-scale font sizes and spacing");
