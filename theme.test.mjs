import test from "node:test";
import assert from "node:assert/strict";
import {
  applyTheme,
  currentTheme,
  linkProfile,
  linkStyle,
  themeChoices,
} from "./theme.mjs";

test("主题互斥，所有样式均保留介质、速率分档和断线标识", (t) => {
  const classes = new Set();
  globalThis.document = {
    body: {
      classList: {
        toggle(id, enabled) {
          if (enabled) classes.add(id);
          else classes.delete(id);
        },
      },
    },
  };
  t.after(() => {
    applyTheme("dark");
    delete globalThis.document;
  });
  const radii = new Set();
  for (const [id] of themeChoices) {
    applyTheme(id);
    assert.deepEqual([...classes], [id]);
    radii.add(linkProfile().radius);
    const widths = ["100M", "1G", "2.5G", "10G", "25G"].map(
      (rate) => linkStyle("网线", rate, false).width,
    );
    assert(widths.every((n, i) => n > 0 && (!i || n > widths[i - 1])));
    for (const [medium, kind] of Object.entries({
      光纤: "fiber",
      网线: "copper",
      无线: "wifi",
      VPN: "vpn",
      未知: "unknown",
    })) {
      const normal = linkStyle(medium, "1G", false);
      const down = linkStyle(medium, "1G", true);
      assert.equal(normal.className, "link " + kind);
      assert.equal(down.className, normal.className + " dim");
    }
  }
  assert.equal(radii.size, themeChoices.length);
  applyTheme("ubnt");
  assert.equal(currentTheme(), "cloud");
  assert.deepEqual([...classes], ["cloud"]);
  assert.equal(new Map(themeChoices).get("cloud"), "云白");
  applyTheme("constructor");
  assert.equal(currentTheme(), "dark");
  assert.equal(linkStyle("__proto__", "", false).className, "link unknown");
});
