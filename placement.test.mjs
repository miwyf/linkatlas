import test from "node:test";
import assert from "node:assert/strict";
import { slot } from "./placement.mjs";
test("bounded fanout, preserves manually placed cards and guest frames", () => {
  let nodes = [{ id: 0, x: 1000, y: 169, parents: [] }],
    f = { x: 900, y: 329, w: 400, h: 200 };
  for (let i = 1; i <= 20; i++) {
    let d = { id: i, parents: [0], name: "ATE-" + i };
    let p = slot(d, nodes, [f]);
    assert.ok(Math.abs(p.x - 1000) <= 780);
    assert.ok(
      !nodes.some(
        (n) => Math.abs(n.x - p.x) < 230 && Math.abs(n.y - p.y) < 108,
      ),
    );
    assert.ok(p.x + 200 < f.x || p.x > 1300 || p.y > 529);
    nodes.push({ ...d, ...p });
  }
  assert.equal(nodes[0].x, 1000);
});
