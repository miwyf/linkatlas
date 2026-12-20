import test from "node:test";
import assert from "node:assert/strict";
import { inferSwitch } from "./passive.mjs";
function sample(statuses, ports = [], fresh = true) {
  const edges = ports.map((up, i) => ({ from: i + 20, to: 0, a: "fiber" }));
  statuses.forEach((_, i) => edges.push({ from: 0, to: i + 1 }));
  edges.push({ from: 0, to: 100, aux: true });
  if (statuses.length) edges.push({ from: 0, to: 1 });
  return inferSwitch(0, edges, (i) =>
    i >= 20
      ? { fresh, ports: { fiber: { up: ports[i - 20] } } }
      : { fresh, status: statuses[i - 1] },
  );
}
test("下联去重，忽略辅助线路", () => {
  const s = sample(["在线", "在线", "在线"]);
  assert.equal(s.status, "间接可用");
  assert.equal(s.caption, "下联 3/3 可达");
});
test("下联离线仅提示排查", () => {
  assert.equal(sample(["在线", "离线"]).status, "链路待查");
  assert.equal(sample(["离线"]).status, "链路待查");
});
test("过期与未监测不能当做断开", () => {
  assert.equal(sample(["在线"], [false], false).status, "非网管");
  assert.equal(sample(["未监测"]).summary, "下联暂无可达性数据");
});
test("多上联仅在全部实测断开时标红", () => {
  assert.equal(sample([], [true]).status, "间接可用");
  assert.equal(sample([], [false, true]).status, "链路待查");
  assert.equal(sample([], [false, undefined]).status, "链路待查");
  assert.equal(sample(["在线"], [false, false]).status, "上联断开");
});
