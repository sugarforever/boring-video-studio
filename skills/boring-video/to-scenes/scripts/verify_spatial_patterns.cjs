#!/usr/bin/env node
/* Checks behavior specific to object-led layouts; the gallery audit covers all themes. */
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const { chromium } = require(process.argv[2] || "playwright");
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 1920, height: 1080 },
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const url = pathToFileURL(
      path.resolve(__dirname, "../assets/scene-patterns/gallery.html"),
    ).href;
    await page.goto(url + "?preflight=1");
    const result = await page.evaluate(async () => {
      const host = document.querySelector("#stage");
      const records = SCENE_CATALOG.filter(
        (record) => record.renderer === "spatial",
      );
      const states = [];
      for (const record of records) {
        const scene = ScenePatterns.render(host, record.id, {}, { time: 0 });
        await document.fonts.ready;
        for (const time of [0, 1, 2, 3.9, 4, 6, 8]) {
          scene.setTime(time);
          const bounds = host.getBoundingClientRect();
          const outside = [...host.querySelectorAll("text")]
            .filter((node) => {
              const box = node.getBoundingClientRect();
              return (
                box.left < bounds.left ||
                box.right > bounds.right ||
                box.top < bounds.top ||
                box.bottom > bounds.top + 920
              );
            })
            .map((node) => node.textContent);
          states.push({ id: record.id, time, outside });
        }
        scene.setTime(3);
        const direct = host.innerHTML;
        scene.setTime(8);
        scene.setTime(3);
        if (direct !== host.innerHTML)
          throw Error("Backward seek changed " + record.id);
      }
      // Accepted maximum-width labels must stay inside their own paper, not
      // merely inside the scene. Include wide Latin glyphs and CJK content.
      for (const theme of SceneThemes.ids)
        for (const mode of ["light", "dark"])
          for (const label of ["一二三四五六七八九十甲乙", "W".repeat(24)]) {
            ScenePatterns.render(
              host,
              "object-field",
              {
                data: { items: Array(5).fill(label) },
              },
              { theme, mode, time: 8 },
            );
            await document.fonts.ready;
            for (const paper of host.querySelector("svg > g").children) {
              if (!paper.querySelector("path")) continue;
              const outline = paper.querySelector("path").getBBox();
              for (const node of paper.querySelectorAll("text")) {
                const box = node.getBBox();
                if (
                  box.x < outline.x ||
                  box.x + box.width > outline.x + outline.width ||
                  box.y < outline.y ||
                  box.y + box.height > outline.y + outline.height
                )
                  throw Error("Label escaped paper: " + theme + "/" + mode);
              }
              if (
                [...paper.querySelectorAll("text")]
                  .map((n) => n.textContent)
                  .join("") !== label
              )
                throw Error("Wrapped paper label lost content");
            }
          }
      let budgetCases = 0;
      for (const theme of SceneThemes.ids)
        for (const mode of ["light", "dark"])
          for (const record of records) {
            const data = structuredClone(record.example.data);
            const fill = (value, parts, text) => {
              const [key, ...rest] = parts;
              if (key === "*")
                value.forEach((_, i) => {
                  if (rest.length) fill(value[i], rest, text);
                  else value[i] = text;
                });
              else if (rest.length) fill(value[key], rest, text);
              else value[key] = text;
            };
            for (const rule of record.validation.fields)
              if (rule.maxColumns)
                fill(
                  data,
                  rule.path.split(".").slice(1),
                  "宽".repeat(Math.floor(rule.maxColumns / 2)),
                );
            ScenePatterns.render(
              host,
              record.id,
              { data },
              { theme, mode, time: 8 },
            );
            await document.fonts.ready;
            const bounds = host.querySelector("svg").getBoundingClientRect();
            for (const node of host.querySelectorAll("text")) {
              const box = node.getBoundingClientRect();
              if (
                box.left < bounds.left ||
                box.right > bounds.right ||
                box.top < bounds.top ||
                box.bottom > bounds.top + (bounds.height * 920) / 1080
              )
                throw Error("Budget escaped scene: " + record.id + "/" + theme);
            }
            const saved = host.innerHTML;
            for (const rule of record.validation.fields)
              if (rule.maxColumns)
                fill(
                  data,
                  rule.path.split(".").slice(1),
                  "W".repeat(rule.maxColumns),
                );
            const report = ScenePatterns.validate(
              record.id,
              { data },
              { theme, mode },
            );
            if (
              report.ok ||
              !report.issues.some((issue) => issue.rule === "glyph-width")
            )
              throw Error("Wide glyph budget accepted: " + record.id);
            let rejected = false;
            try {
              ScenePatterns.render(host, record.id, { data }, { theme, mode });
            } catch (error) {
              rejected = error.name === "SceneValidationError";
            }
            if (!rejected || host.innerHTML !== saved)
              throw Error("Wide glyph rejection changed preview");
            budgetCases++;
          }
      const luma = (color) => {
        const rgb = color
          .slice(1)
          .match(/../g)
          .map((hex) => parseInt(hex, 16) / 255);
        return rgb
          .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
          .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      };
      for (const theme of SceneThemes.ids)
        for (const mode of ["light", "dark"]) {
          const palette = SceneThemes.resolve(SceneThemes.keys[theme], mode);
          for (const [id, field] of [
            ["before-after-handoff", "waiting_label"],
            ["route-comparison", "input_label"],
          ]) {
            const scene = ScenePatterns.render(
              host,
              id,
              {},
              { theme, mode, time: 4 },
            );
            const label = [...host.querySelectorAll("text")].find(
              (n) => n.textContent === scene.props.data[field],
            );
            const a = luma(label.getAttribute("fill")),
              b = luma(palette.ac2);
            if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5)
              throw Error(
                "Accent label contrast: " + id + "/" + theme + "/" + mode,
              );
          }
        }
      const selected = ScenePatterns.render(
        host,
        "inventory-detail",
        {},
        { time: 0 },
      );
      for (const time of [0, 2, 4]) {
        selected.setTime(time);
        const active = [...host.querySelectorAll("rect")].find(
          (n) => n.getAttribute("fill") !== "none",
        );
        // The connector starts at the active row's right edge.
        const rowEnd = +active.getAttribute("x") + +active.getAttribute("width");
        const arrow = [...host.querySelectorAll("path")].find(
          (n) => +n.getAttribute("d").match(/^M([\d.]+) /)?.[1] === rowEnd,
        );
        const anchor = +arrow.getAttribute("d").match(/^M[\d.]+ ([\d.]+)/)[1];
        if (
          anchor !==
          +active.getAttribute("y") + +active.getAttribute("height") / 2
        )
          throw Error("Selection connector detached from active row");
      }
      const before = ScenePatterns.render(
        host,
        "quantity-field",
        {},
        { time: 4 },
      );
      const saved = host.innerHTML;
      const invalid = [
        ["hub-spoke", { data: { items: ["A", "B", "C"] } }],
        ["hub-spoke", { data: { center_icon: "unknown-icon" } }],
        ["rail-stage", { data: { icons: ["check"] } }],
        ["inventory-detail", { data: { details: [["only one"]] } }],
        ["inventory-detail", { data: { details: [[null], ["A"], ["B"]] } }],
        ["quantity-field", { data: { active: 5, total: 4 } }],
        ["quantity-field", { data: { active: 2, total: 2.5 } }],
        ["evidence-takeover", { data: { lines: [] } }],
        ["evidence-takeover", { data: { focus: 90 } }],
        ["route-comparison", { data: { routes: ["A"] } }],
        ["capability-matrix", { data: { values: [[1, 0, 2]] } }],
        ["object-field", { data: { caption: "长".repeat(30) } }],
        ["object-field", { title: "Unimplemented heading" }],
        ["evidence-pair", { media: { primary: { src: "ignored.png" } } }],
      ].map(([id, props]) => {
        const original = JSON.stringify(props);
        const report = ScenePatterns.validate(id, props);
        let rejected = false;
        try {
          ScenePatterns.render(host, id, props);
        } catch (error) {
          rejected = error.name === "SceneValidationError";
        }
        return (
          !report.ok &&
          rejected &&
          host.innerHTML === saved &&
          JSON.stringify(props) === original
        );
      });
      const totalScene = ScenePatterns.render(
        host,
        "quantity-field",
        { data: { active: 3, total: 12 } },
        { time: 4 },
      );
      const denominator =
        host.textContent.includes("3 / 12") &&
        host.querySelectorAll("rect").length === 12;
      const literal = "<script>literal</script>";
      ScenePatterns.render(
        host,
        "evidence-pair",
        { data: { document: literal } },
        { time: 4 },
      );
      const escaped =
        host.textContent.includes(literal) && !host.querySelector("script");
      const primary =
        "data:image/svg+xml," +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>',
        );
      ScenePatterns.render(host, "evidence-pair", {
        data: { primary_src: primary, attribution: "Image source" },
      });
      if (
        host.querySelector("image")?.getAttribute("href") !== primary ||
        !host.textContent.includes("Image source")
      )
        throw Error("Optional image lost its source or attribution");
      ScenePatterns.render(host, "evidence-pair", {
        data: { primary_src: "" },
      });
      if (host.querySelector("image") || !host.querySelector("path"))
        throw Error("Removing the optional image did not restore the document");
      const stageA = document.createElement("div"),
        stageB = document.createElement("div");
      const light = ScenePatterns.render(
        stageA,
        "hub-spoke",
        {},
        { theme: "claude-warm", mode: "light", time: 3 },
      );
      const original = stageA.innerHTML;
      ScenePatterns.render(
        stageB,
        "hub-spoke",
        {},
        { theme: "raycast-dark", mode: "dark", time: 3 },
      );
      light.setTime(3);
      const independent =
        original === stageA.innerHTML &&
        stageA.style.backgroundColor !== stageB.style.backgroundColor;
      const left = ScenePatterns.render(host, "rail-stage", {}, { time: 1 });
      const first = host.textContent;
      left.setTime(3);
      const selectionChanges = first !== host.textContent;
      return {
        count: records.length,
        budgetCases,
        states,
        invalid,
        denominator,
        escaped,
        independent,
        selectionChanges,
      };
    });
    assert.equal(result.count, 10);
    assert.equal(result.budgetCases, 80);
    for (const state of result.states)
      assert.deepEqual(state.outside, [], `${state.id} at ${state.time}s`);
    assert.ok(
      result.invalid.every(Boolean),
      "Invalid props must preserve preview and inputs",
    );
    for (const key of [
      "denominator",
      "escaped",
      "independent",
      "selectionChanges",
    ])
      assert.ok(result[key], key);
    await page.goto(url + "?pattern=hub-spoke");
    await page.locator("summary").click();
    await page.locator("#props").fill(
      JSON.stringify({
        data: {
          subject: "社区中心",
          items: ["阅读", "运动", "音乐", "绘画"],
        },
      }),
    );
    await page.locator("#apply").click();
    assert.equal(await page.locator("#error").textContent(), "");
    assert.ok(
      (await page.locator("#stage").textContent()).includes("社区中心"),
    );
    assert.deepEqual(errors, []);
    // Optional evidence output lives outside the installable skill.
    if (process.env.SCENE_PROOF_DIR) {
      const dir = path.resolve(process.env.SCENE_PROOF_DIR);
      fs.mkdirSync(dir, { recursive: true });
      await page.addStyleTag({
        content:
          "nav,aside,#info,details,#work>p{display:none}#layout{display:block}#work{padding:0}#viewport{width:1920px;height:1080px}#stage{transform:none!important}",
      });
      const appearances = await page.evaluate(() => ({
        themes: SceneThemes.ids,
        ids: SCENE_CATALOG.filter((r) => r.renderer === "spatial").map(
          (r) => r.id,
        ),
      }));
      for (const theme of appearances.themes)
        for (const mode of ["light", "dark"])
          for (const id of appearances.ids) {
            await page.evaluate(
              async ({ id, theme, mode }) => {
                ScenePatterns.render(
                  document.querySelector("#stage"),
                  id,
                  {},
                  { theme, mode, time: 4 },
                );
                await document.fonts.ready;
              },
              { id, theme, mode },
            );
            await page.locator("#stage").screenshot({
              path: path.join(dir, `${id}-${theme}-${mode}.png`),
            });
          }
    }
    console.log(
      "10 spatial layouts: 70 inspected states, 14 rejected-input cases, seeking, data updates, literal text, independent themes, accent contrast, selection connectors, 80 edited budget cases, paper label containment and gallery editing passed",
    );
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
