import test from "node:test";
import assert from "node:assert/strict";
import {
  motionChoice,
  motionStyles,
  motionSizes,
  flowMarkup,
  flowPaint,
  glowLevels,
} from "./flow.mjs";
test("流量样式和大小独立持久化，旧设置和无效值回退到中号流光", () => {
  const defaults = { style: "stream", size: "medium", glow: "soft" };
  for (const value of [
    undefined,
    null,
    {},
    { style: "__proto__", size: "toString" },
    { style: ["fish"], size: ["small"] },
  ])
    assert.deepEqual(motionChoice(value), defaults);
  for (const style of Object.keys(motionStyles))
    for (const size of Object.keys(motionSizes))
      for (const glow of Object.keys(glowLevels))
        assert.deepEqual(motionChoice({ style, size, glow }), {
          style,
          size,
          glow,
        });
  assert.equal(motionChoice({ style: "fish", size: "large" }).glow, "soft");
  assert.equal(motionChoice({ glow: "bogus" }).glow, "soft");
});
test("反向图形沿各自轨道移动，间隔和周期匹配采样", () => {
  for (const style of Object.keys(motionStyles)) {
    const svg = flowMarkup(
      style,
      "tx",
      "M400 0H0",
      { spacing: 200, duration: 2, delay: -0.3 },
      2,
    );
    assert.equal(svg.match(/swimmer tx/g).length, 2);
    assert.ok(svg.includes("M400 0H0") && svg.includes("var(--flow-tx)"));
    assert.ok(
      svg.includes("animation-duration:4s") &&
        svg.includes("animation-delay:-2.3s"),
    );
  }
});

test("收发渐变与光晕在预览和画布中使用独立标识", () => {
  for (const scope of ["atlas", "preview-stream", "preview-particle"]) {
    const defs = flowPaint(scope);
    for (const dir of ["rx", "tx"]) {
      const markup = flowMarkup(
        scope === "preview-particle" ? "particle" : "stream",
        dir,
        "M0 0H80",
        { duration: 1, delay: 0 },
        1,
        scope,
      );
      for (const suffix of ["halo", "tail"]) {
        const id = scope + "-" + dir + "-" + suffix;
        assert.ok(
          defs.includes('id="' + id + '"') &&
            markup.includes("url(#" + id + ")"),
        );
      }
    }
  }
});
