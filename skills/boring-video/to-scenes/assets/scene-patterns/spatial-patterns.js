/* Original layout studies. Pure time input; no network, randomness or timers. */
(() => {
  // The spatial world renders at WORLD_SCALE inside the frame. Authored SVG font sizes snap so the
  // size on screen lands on SceneScale.fs: ties round up through 30px (legibility), down above (fit).
  const WORLD_SCALE = 0.88;
  const snapFontSize = (n) => {
    const onScreen = n * WORLD_SCALE;
    const sizes = Object.values(window.SceneScale.fs).sort((a, b) => a - b);
    let best = sizes[0];
    for (const size of sizes) {
      const d = Math.abs(size - onScreen),
        bd = Math.abs(best - onScreen);
      if (d < bd || (d === bd && onScreen <= 30)) best = size;
    }
    return +(best / WORLD_SCALE).toFixed(3);
  };
  // World x where 12-column grid column k starts, and the world width of an n-column span
  // (screen x = WORLD_X + world x * WORLD_SCALE; see references/layout-system.md).
  const WORLD_X = 115;
  const COL = (k) => +((128 + 142 * (k - 1) - WORLD_X) / WORLD_SCALE).toFixed(2);
  const SPAN = (n) => +((142 * n - 40) / WORLD_SCALE).toFixed(2);
  const RIGHT = COL(12) + SPAN(1);
  function engine(theme) {
    const ink = theme.ink,
      muted = theme.mu,
      surface = theme.s2,
      accent = theme.ac2;
    // Neutral black/white keeps text legible even in monochrome theme accents.
    const channels = (accent || "#000000")
      .slice(1)
      .match(/../g)
      .map((hex) => {
        const value = parseInt(hex, 16) / 255;
        return value <= 0.04045
          ? value / 12.92
          : ((value + 0.055) / 1.055) ** 2.4;
      });
    const luminance =
      channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    const onAccent = luminance > 0.179 ? "#000000" : "#ffffff";
    const E = (s) =>
      String(s ?? "").replace(
        /[&<>"']/g,
        (c) =>
          ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&apos;",
          })[c],
      );
    const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
    const prog = (t, a, b) => clamp((t - a) / (b - a));
    const ease = (x) => x * x * (3 - 2 * x);
    const text = (x, y, s, n = 34, weight = 500, color = ink) =>
      `<text x="${x}" y="${y}" fill="${color}" font-size="${snapFontSize(n)}" font-weight="${weight}">${E(s)}</text>`;
    const rect = (x, y, w, h, fill = "none", r = 0, stroke = ink) =>
      `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`;
    const line = (x1, y1, x2, y2, color = ink, dash = "") =>
      `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="${color}" stroke-width="4" fill="none" ${dash ? 'stroke-dasharray="' + dash + '"' : ""}/>`;
    const ico = (name, x, y, size = 100, color = ink) =>
      `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round">${window.SceneSpatialIcons[name] || window.SceneSpatialIcons["file-text"]}</svg>`;
    const G = (s, at = 1, transform = "") =>
      `<g opacity="${clamp(at)}" transform="${transform}">${s}</g>`;
    function doc(
      x,
      y,
      w,
      label,
      fill = theme.sf,
      lines = [],
      labelColor = ink,
    ) {
      const h = w * 1.25;
      return (
        `<path d="M${x} ${y}h${w - 36}l36 36v${h - 36}h-${w}z" fill="${fill}" stroke="${ink}" stroke-width="4"/><path d="M${x + w - 36} ${y}v36h36" fill="none" stroke="${ink}" stroke-width="3"/>` +
        (Array.isArray(label) ? label : [label])
          .map((s, i) => text(x + 22, y + 70 + i * 44, s, 28, 700, labelColor))
          .join("") +
        lines
          .map((s, i) => text(x + 22, y + 130 + i * 50, s, 28, 500, labelColor))
          .join("")
      );
    }
    const arrow = (x1, y1, x2, y2, color = ink) => {
      const d = Math.sign(x2 - x1) || 1;
      return (
        line(x1, y1, x2, y2, color) +
        `<path d="M${x2 - d * 15} ${y2 - 9}L${x2} ${y2}L${x2 - d * 15} ${y2 + 9}" fill="none" stroke="${color}" stroke-width="4"/>`
      );
    };
    const stages = {
      "object-field": (p, t) => {
        let o = "";
        const positions = [
          [COL(2), 165, -16],
          [COL(5), 120, 12],
          [COL(8), 200, -8],
          [COL(3), 540, 9],
          [COL(7), 560, -14],
        ];
        p.items.forEach((s, i) => {
          const [x, y, r] = positions[i];
          o += G(
            // Seven graphemes fit even wide Latin capitals at this type size.
            // The 24-column contract needs at most four lines on a paper.
            doc(
              x,
              y,
              240,
              Array.from(
                new Intl.Segmenter("en", { granularity: "grapheme" }).segment(
                  s,
                ),
                ({ segment }) => segment,
              ).reduce((rows, glyph, j) => {
                if (j % 7 === 0) rows.push("");
                rows[rows.length - 1] += glyph;
                return rows;
              }, []),
              i === 2 ? surface : theme.sf,
            ),
            prog(t, i * 0.45, i * 0.45 + 0.6),
            `rotate(${r} ${x + 120} ${y + 150})`,
          );
        });
        return o + G(text(COL(9), 885, p.caption, 40, 700), prog(t, 3, 4));
      },
      "hub-spoke": (p, t) => {
        const cx = (COL(1) + RIGHT) / 2,
          cy = 510,
          ps = [
            [COL(3), 260],
            [COL(10) + SPAN(1) - 95, 230],
            [COL(3), 700],
            [COL(10) + SPAN(1) - 95, 730],
          ];
        let o = "";
        p.items.forEach((s, i) => {
          const [x, y] = ps[i];
          const px = x + 47.5,
            py = y + 47.5,
            distance = Math.hypot(cx - px, cy - py);
          o += line(
            cx,
            cy,
            px + ((cx - px) / distance) * 82,
            py + ((cy - py) / distance) * 82,
            muted,
          );
          o +=
            ico(p.item_icons[i], x, y, 95) + text(x, y + 145, s, 30, 600);
        });
        o +=
          `<circle cx="${cx}" cy="${cy}" r="145" fill="${surface}"/>` +
          ico(p.center_icon, cx - 95, cy - 100, 190) +
          text(cx - 110, cy + 215, p.subject, 40, 700);
        return (
          G(o, prog(t, 0, 0.7)) +
          G(
            `<circle cx="${ps[Math.min(3, Math.floor(t / 2))][0] + 45}" cy="${ps[Math.min(3, Math.floor(t / 2))][1] + 40}" r="74" fill="none" stroke="${accent}" stroke-width="10"/>`,
            prog(t, 1, 1.4),
          )
        );
      },
      "rail-stage": (p, t) => {
        let k = Math.min(p.items.length - 1, Math.floor(t / 2)),
          o = "";
        p.items.forEach((s, i) => {
          o += text(
            COL(1) + 30,
            260 + i * 150,
            `${String(i + 1).padStart(2, "0")}  ${s}`,
            36,
            i === k ? 800 : 500,
            i === k ? ink : muted,
          );
          if (i === k) o += rect(COL(1), 212 + i * 150, 8, 60, accent, 0, "none");
        });
        o += line(COL(5), 180, COL(5), 880, theme.hair);
        const symbol = p.icons[k];
        o +=
          ico(symbol, COL(7), 280, 250) + text(COL(7), 660, p.outcomes[k], 48, 700);
        return o;
      },
      "evidence-pair": (p, t) =>
        G(
          p.primary_src
            ? `<image href="${E(p.primary_src)}" x="${COL(1)}" y="170" width="${SPAN(4)}" height="790" preserveAspectRatio="xMidYMid meet"/>`
            : doc(COL(1), 170, SPAN(4), p.document, theme.sf, p.lines),
          prog(t, 0, 0.6),
        ) +
        G(
          text(COL(6), 300, "“", 150, 800, accent) +
            p.quote
              .map((s, i) => text(COL(6), 420 + i * 85, s, 54, 700))
              .join("") +
            text(COL(6), 780, p.attribution, 28, 500, muted),
          prog(t, 1, 1.8),
        ),
      "inventory-detail": (p, t) => {
        const k = Math.min(p.items.length - 1, Math.floor(t / 2)),
          x = COL(6);
        let o = ico("folder-open", COL(1), 160, 100);
        p.items.forEach((s, i) => {
          o +=
            rect(
              COL(1),
              300 + i * 115,
              SPAN(4),
              90,
              i === k ? surface : "none",
              8,
              i === k ? ink : theme.hair,
            ) + text(COL(1) + 30, 357 + i * 115, s, 34, i === k ? 800 : 500);
        });
        const anchorY = 345 + k * 115;
        o += arrow(COL(1) + SPAN(4), anchorY, x, anchorY);
        o += doc(x, 140, SPAN(4), p.items[k], theme.sf, p.details[k]);
        return o;
      },
      "before-after-handoff": (p, t) => {
        let o =
          text(COL(1), 175, p.before, 36, 700) +
          text(COL(1), 630, p.after, 36, 700) +
          line(COL(1), 500, RIGHT, 500, theme.hair);
        for (let y of [230, 685])
          o +=
            ico(p.left_icon, COL(2), y, 100) +
            text(COL(2), y + 150, p.left_label, 29) +
            ico(p.right_icon, COL(10), y, 120) +
            text(COL(10), y + 160, p.right_label, 29) +
            (y === 230
              ? line(COL(3), y + 50, COL(5) - 20, y + 50) +
                arrow(COL(5) + SPAN(3) + 20, y + 50, COL(10) - 30, y + 50)
              : arrow(COL(10) - 30, y + 50, COL(3), y + 50));
        o += G(
          rect(COL(5), 215, SPAN(3), 140, accent, 12) +
            text(COL(5) + 45, 300, p.waiting_label, 40, 700, onAccent),
          1,
        );
        let a = ease(prog(t, 2, 4));
        o +=
          doc(COL(9) - a * (COL(9) - COL(5)), 660, 200, p.artifact_label, surface) +
          G(text(COL(5), 955, p.result_label, 34), prog(t, 4, 5));
        return o;
      },
      "route-comparison": (p, t) => {
        let o =
          text(COL(1), 185, p.routes[0], 38, 700) +
          text(COL(1), 625, p.routes[1], 38, 700) +
          line(COL(1), 510, RIGHT, 510, theme.hair);
        o +=
          doc(COL(1), 250, 170, p.input_label, accent, [], onAccent) +
          arrow(COL(1) + 240, 350, COL(6) - 60, 350) +
          rect(COL(6), 260, SPAN(6), 190, theme.sf, 12) +
          text(COL(6) + 50, 325, p.destination_label, 33, 700) +
          rect(COL(6) + 50, 370, SPAN(6) - 100, 28, accent, 0, "none");
        o +=
          doc(COL(1), 705, 170, p.input_label, surface) +
          arrow(COL(1) + 240, 805, COL(6) - 60, 805) +
          ico(p.via_icon, COL(6), 680, 210) +
          arrow(COL(6) + 260, 805, COL(10) - 90, 805) +
          ico(p.destination_icon, COL(10), 715, 140) +
          text(COL(10), 920, p.destination_label, 28);
        o += G(
          `<circle cx="${COL(1) + 260 + ease(prog(t, 2, 5)) * (COL(6) - COL(1) - 340)}" cy="805" r="17" fill="${accent}"/>`,
          prog(t, 1, 1.5),
        );
        return o;
      },
      "evidence-takeover": (p, t) => {
        const z = 1 + ease(prog(t, 2, 4)) * 0.32,
          tx = -100 * (z - 1),
          ty = -280 * (z - 1);
        let o =
          `<defs><clipPath id="evclip"><rect x="${COL(1)}" y="130" width="${SPAN(10)}" height="790" rx="15"/></clipPath></defs><g clip-path="url(#evclip)"><g transform="translate(${tx} ${ty}) scale(${z})">` +
          rect(COL(1), 130, SPAN(10), 790, theme.tm, 15) +
          text(COL(1) + 45, 190, p.filename, 29, 600, theme.tmMu) +
          p.lines
            .map((s, i) =>
              text(
                COL(1) + 45,
                290 + i * 78,
                s,
                35,
                500,
                i === p.focus ? theme.tmOk : theme.tmInk,
              ),
            )
            .join("") +
          rect(COL(1) + 25, 247 + p.focus * 78, SPAN(10) - 50, 62, "none", 3, accent) +
          "</g></g>";
        o +=
          rect(COL(1), 130, SPAN(10), 85, theme.tm, 0, "none") +
          text(COL(1) + 45, 190, p.filename, 29, 600, theme.tmMu);
        o +=
          ico("user-round", COL(11), 730, 110) +
          text(COL(11), 900, p.presenter_label, 29);
        return o;
      },
      "quantity-field": (p, t) => {
        let o = "";
        for (let i = 0; i < p.total; i++) {
          const pitch = (SPAN(6) - 78) / 7;
          let x = COL(1) + (i % 8) * pitch,
            y = 230 + Math.floor(i / 8) * pitch;
          o += rect(
            x,
            y,
            78,
            78,
            i < p.active ? accent : theme.track,
            9,
            "none",
          );
        }
        o +=
          text(COL(8), 435, `${p.active} / ${p.total}`, 120, 800) +
          text(COL(8), 545, p.metric, 37, 700) +
          text(COL(8), 690, p.explanation, 30, 500, muted);
        return G(o, prog(t, 0, 0.8));
      },
      "capability-matrix": (p, t) => {
        let o = "";
        const k = Math.min(p.columns.length - 1, Math.floor(t / 2.7));
        const vx = (j) => COL(4 + 3 * j),
          mid = (j) => vx(j) + SPAN(3) / 2;
        o += rect(vx(k), 145, SPAN(3), 720, theme.s2, 22, "none");
        p.columns.forEach(
          (s, j) => (o += text(vx(j) + 30, 230, s, 35, 700)),
        );
        p.items.forEach((s, i) => {
          o +=
            text(COL(1), 365 + i * 145, s, 33, 600) +
            line(COL(1), 420 + i * 145, RIGHT, 420 + i * 145, theme.hair);
          p.values[i].forEach(
            (v, j) =>
              (o += v
                ? ico("check", mid(j) - 32.5, 315 + i * 145, 65)
                : text(mid(j) - 20, 365 + i * 145, "—", 40, 500, muted)),
          );
        });
        return o + text(COL(1), 960, p.legend, 29, 500, muted);
      },
    };
    const required = {
      "object-field": ["items", "caption"],
      "hub-spoke": ["subject", "items", "center_icon", "item_icons"],
      "rail-stage": ["items", "outcomes", "icons"],
      "evidence-pair": ["document", "lines", "quote", "attribution"],
      "inventory-detail": ["items", "details"],
      "before-after-handoff": [
        "before",
        "after",
        "left_label",
        "right_label",
        "left_icon",
        "right_icon",
        "waiting_label",
        "artifact_label",
        "result_label",
      ],
      "route-comparison": [
        "routes",
        "input_label",
        "destination_label",
        "via_icon",
        "destination_icon",
      ],
      "evidence-takeover": ["filename", "lines", "focus", "presenter_label"],
      "quantity-field": ["active", "metric", "explanation", "total"],
      "capability-matrix": ["columns", "items", "values", "legend"],
    };
    function validate(id, p) {
      if (p?.primary_src !== undefined && typeof p.primary_src !== "string")
        throw Error("primary_src must be text");
      if (!stages[id]) throw Error("Unknown layout " + id);
      if (!p || typeof p !== "object" || Array.isArray(p))
        throw Error("Props must be an object");
      for (const k of required[id]) if (!(k in p)) throw Error("Missing " + k);
      const numeric = new Set(["active", "total", "focus"]);
      for (const key of required[id])
        if (
          !numeric.has(key) &&
          ![
            "items",
            "outcomes",
            "icons",
            "item_icons",
            "lines",
            "quote",
            "details",
            "columns",
            "routes",
            "values",
          ].includes(key)
        ) {
          if (typeof p[key] !== "string" || !p[key].trim())
            throw Error(key + " must be nonempty text");
        }
      for (const [key, value] of Object.entries(p))
        if (key.endsWith("_icon") || key === "icons" || key === "item_icons") {
          const names = Array.isArray(value) ? value : [value];
          if (
            names.some((name) => !Object.hasOwn(window.SceneSpatialIcons, name))
          )
            throw Error(key + " needs known icon names");
        }
      for (const key of [
        "items",
        "outcomes",
        "lines",
        "quote",
        "columns",
        "routes",
      ])
        if (
          Array.isArray(p[key]) &&
          p[key].some((x) => typeof x !== "string" || !x.trim())
        )
          throw Error(key + " needs nonempty text entries");
      if (
        id === "inventory-detail" &&
        Array.isArray(p.details) &&
        p.details.some(
          (row) => Array.isArray(row) && row.some((x) => typeof x !== "string"),
        )
      )
        throw Error("details needs text lines");
      for (const k of [
        "items",
        "outcomes",
        "lines",
        "quote",
        "details",
        "columns",
        "routes",
        "values",
      ])
        if (k in p && !Array.isArray(p[k]))
          throw Error(k + " must be an array");
      if (p.items && (p.items.length < 1 || p.items.length > 5))
        throw Error("items needs 1–5 entries");
      if (id === "hub-spoke" && p.items.length !== 4)
        throw Error("hub-spoke needs 4 satellites");
      if (
        id === "rail-stage" &&
        (p.items.length > 4 || p.items.length !== p.outcomes.length)
      )
        throw Error("rail/outcomes counts must match, at most 4");
      if (
        id === "hub-spoke" &&
        (!Array.isArray(p.item_icons) || p.item_icons.length !== 4)
      )
        throw Error("Four item icons required");
      if (
        id === "rail-stage" &&
        (!Array.isArray(p.icons) || p.icons.length !== p.items.length)
      )
        throw Error("One icon per rail item required");
      if (
        id === "inventory-detail" &&
        (p.items.length !== p.details.length ||
          p.details.some((x) => !Array.isArray(x) || x.length > 5))
      )
        throw Error("Each item needs at most 5 detail lines");
      if (id === "route-comparison" && p.routes.length !== 2)
        throw Error("Exactly two comparable routes required");
      if (id === "evidence-pair" && (p.lines.length > 5 || p.quote.length > 3))
        throw Error("Evidence needs at most 5 lines and 3 quote lines");
      if (
        id === "evidence-takeover" &&
        (p.lines.length < 1 ||
          p.lines.length > 6 ||
          !Number.isInteger(p.focus) ||
          p.focus < 0 ||
          p.focus >= p.lines.length)
      )
        throw Error("Source needs at most 6 lines and valid focus");
      if (
        id === "quantity-field" &&
        (!Number.isInteger(p.active) ||
          p.active < 0 ||
          p.active > p.total ||
          !Number.isInteger(p.total) ||
          p.total < 1 ||
          p.total > 40)
      )
        throw Error("Require integers 0 ≤ active ≤ total ≤ 40");
      if (
        id === "capability-matrix" &&
        (p.columns.length !== 3 ||
          p.items.length !== 4 ||
          p.values.length !== 4 ||
          p.values.some(
            (r) =>
              !Array.isArray(r) ||
              r.length !== 3 ||
              r.some((v) => ![0, 1].includes(v)),
          ))
      )
        throw Error("Matrix requires 3 columns, 4 rows, binary values");
      return true;
    }
    return {
      validate,
      frame: (id, p, t) => stages[id](p, t),
      ids: Object.keys(stages),
    };
  }
  const defaults = engine({});
  function render(host, id, props, options, record) {
    const theme = options.theme || "blockframe",
      mode = options.mode || "light";
    const tokens = SceneThemes.resolve(SceneThemes.keys[theme], mode),
      implementation = engine(tokens);
    const p = {
      ...record.example,
      ...props,
      data: { ...record.example.data, ...props.data },
    };
    host.className = "scene theme-" + theme;
    host.dataset.pattern = id;
    host.dataset.mode = mode;
    Object.assign(host.style, {
      backgroundColor: tokens.bg,
      color: tokens.ink,
      fontFamily: tokens.fb,
    });
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 1920 1080");
    svg.setAttribute("width", "1920");
    svg.setAttribute("height", "1080");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", record.question);
    svg.dataset.scene = "";
    host.replaceChildren(svg);
    const setTime = (time) => {
      if (typeof time !== "number" || !Number.isFinite(time))
        throw Error("Time must be finite");
      // Reserve the existing library's bottom subtitle band without shrinking type alone.
      svg.innerHTML =
        `<g transform="translate(${WORLD_X} 25) scale(${WORLD_SCALE})">` +
        implementation.frame(id, p.data, Math.max(0, Math.min(8, time))) +
        "</g>";
    };
    setTime(options.time ?? 4);
    return { setTime, getCopySlots: () => ({}), record, props: p, theme, mode };
  }
  window.SceneSpatialPatterns = {
    render,
    validate: defaults.validate,
    ids: defaults.ids,
  };
})();
