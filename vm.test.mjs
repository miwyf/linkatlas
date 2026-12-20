import test from "node:test";
import assert from "node:assert/strict";
import { guests, layoutVM, shownGuests, networkName } from "./vm.mjs";
const nodes = [1, 2].map((id) => ({
  id,
  uid: "h" + id,
  name: "ESXi 0" + id,
  type: "服务器",
  x: id * 300 - 260,
  y: 819,
  guests: [
    { key: "vm-6", pin: true },
    { key: "vm-1", hidden: true },
  ],
}));
const read = () => ({
  vms: Array.from({ length: 8 }, (_, i) => ({
    name: "vm" + i,
    vmid: i + "a",
    key: "vm-" + i,
    nics: [{ network: "net", vlan: i % 2 }],
  })),
});
test("visibility and grouping", () => {
  const [host] = nodes,
    all = guests(host, read());
  assert.equal(all[0].key, "vm-6");
  assert.equal(networkName(all[0]), "net · VLAN 0");
  for (const limit of [0, 1, 2, 4, 6, -1]) {
    const list = shownGuests({ ...host, vmLimit: limit }, all, "混合", false);
    assert.equal(list.length, limit < 0 ? 7 : limit);
    assert.ok(!list.some((v) => v.hidden));
  }
  const plan = layoutVM(nodes, read, "虚拟", new Set());
  assert.equal(plan.groups.length, 4);
  assert.equal(plan.cards.length, 16);
  assert.equal(nodes[0].x, 40);
  assert.equal(layoutVM(nodes, read, "物理", new Set()).cards.length, 0);
});
test("首页展示一台时居中显示置顶项，展开后仍可查看其余虚拟机", () => {
  const host = { ...nodes[0], vmLimit: 1 };
  const plan = layoutVM([host], read, "混合", new Set());
  assert.equal(plan.cards.length, 1);
  assert.equal(plan.cards[0].v.key, "vm-6");
  assert.equal(plan.cards[0].x + 79, host.x + 100);
  assert.equal(plan.frames[0].remain, 6);
  assert.equal(layoutVM([host], read, "混合", new Set([host.uid])).cards.length, 7);
});
test("no overlap and manual placement", () => {
  const plan = layoutVM(nodes, read, "混合", new Set());
  assert.equal(plan.cards.length, 8);
  assert.ok(plan.frames[0].x + 356 < plan.frames[1].x);
  const pinned = { ...nodes[0], vmPositions: { "vm-6": { x: 900, y: 1000 } } };
  const next = layoutVM(
    [pinned, nodes[1]],
    read,
    "混合",
    new Set(["h1"]),
    new Set(["h2"]),
  );
  assert.equal(next.cards.length, 7);
  assert.equal(next.cards[0].x, 900);
  assert.equal(next.cards[0].host.uid, "h1");
});
test("manual override and stale data", () => {
  const host = {
    guests: [
      {
        key: "a",
        manual: true,
        name: "Manual",
        monitor: true,
        ip: "192.168.0.2",
      },
    ],
  };
  const r = {
    vms: [{ key: "a", vmid: "id", name: "Guest", powerState: "poweredOff" }],
    vmChecks: { a: { ip: "192.168.0.2", status: "离线" } },
  };
  assert.equal(guests(host, r).length, 1);
  assert.equal(guests(host, r)[0].status, "已关机");
  assert.equal(guests(host, { ...r, vmStale: true })[0].status, "数据过期");
  assert.equal(guests(host)[0].name, "Manual");
});
