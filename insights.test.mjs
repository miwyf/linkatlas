import test from "node:test";
import assert from "node:assert/strict";
import { inventory, faults } from "./insights.mjs";
const addr = "02:00:00:00:11:22",
  ip = "10.0.0.7";
function fixture() {
  let nodes = ["router", "switch", "device"].map((name, id) => ({
    id,
    uid: name,
    name,
  }));
  nodes[2].ip = ip;
  let edges = [
    { from: 0, to: 1, a: "SFP" },
    { from: 1, to: 2 },
  ];
  let fdb = (port) => [{ "on-interface": port, "mac-address": addr }];
  let live = [
    {
      ports: { SFP: { up: true } },
      arp: [{ address: ip, "mac-address": addr }],
      fdb: fdb("SFP"),
    },
    { ports: { GE5: { up: true } }, fdb: fdb("GE5") },
    {},
  ];
  let stats = (d) => live[d.id];
  return {
    nodes,
    edges,
    live,
    run: () => inventory(nodes, edges, stats),
    check: () => faults(nodes, edges, stats),
  };
}
test("matches nearest switch, retaining aggregate path", () => {
  let f = fixture(),
    r = f.run();
  assert.equal(r.suggestions.length, 1);
  assert.equal(r.suggestions[0].p.port, "GE5");
  assert.equal(r.onPort(f.nodes[0], "SFP")[0].IP, ip);
  assert.equal(r.clients[0].位置, "switch · GE5");
  f.edges[1].lock = true;
  assert.equal(f.run().suggestions.length, 0);
});
test("duplicate or ambiguous addresses never get wired", () => {
  let f = fixture();
  f.nodes[0].ip = ip;
  assert.equal(f.run().issues[0].类型, "重复配置");
  assert.equal(f.run().suggestions.length, 0);
  delete f.nodes[0].ip;
  f.live[0].arp.push({ address: ip, "mac-address": "02:11:22:33:44:55" });
  assert.equal(f.run().issues.length, 1);
  assert.equal(f.run().suggestions.length, 0);
});
test("ignore shared segments, WiFi and occupied uplinks", () => {
  let f = fixture();
  f.live[1].wifi = { a: { "mac-address": addr, AP: "hall", RSSI: -57 } };
  assert.equal(f.run().clients[0].信号, -57);
  assert.equal(f.run().suggestions.length, 0);
  delete f.live[1].wifi;
  f.live[1].fdb.push({
    "on-interface": "GE5",
    "mac-address": "02:11:22:33:44:55",
  });
  assert.equal(f.run().suggestions.length, 0);
});
test("alternate primary path prevents false parent failure", () => {
  let f = fixture();
  f.live[1].status = "离线";
  f.live[2].status = "离线";
  assert.match(f.check()[1].排查, /switch/);
  f.edges.push({ from: 0, to: 2 });
  assert.doesNotMatch(f.check()[1].排查, /switch/);
});

test("shows the nearest shared branch without assigning individual traffic", () => {
  let f = fixture();
  f.live[1].fdb.push({
    "on-interface": "GE5",
    "mac-address": "02:11:22:33:44:55",
  });
  let r = f.run(),
    entry = r.locations.get("device");
  assert.equal(entry.paths.length, 1);
  assert.equal(entry.paths[0].count, 2);
  assert.equal(entry.paths[0].source.name, "switch");
  assert.equal(r.suggestions.length, 0);
  f.nodes[0].ip = ip;
  assert.equal(f.run().locations.get("device").ambiguous, true);
  assert.ok(!f.run().clients.find((c) => c.IP === ip).终端);
});

import { portChanges, eventPort } from "./insights.mjs";
test("port transitions exclude counter resets and retain hierarchical names", () => {
  const rows = [
    [true, "1G", 25],
    [true, "10M", 29],
    [false, "0M", 0],
    [true, "1G", 0],
  ]
    .map(([up, rate, errorsIn], t) => ({
      t,
      details: JSON.stringify({ up, rate, errorsIn }),
    }))
    .reverse();
  let r = portChanges(rows);
  assert.equal(r.totals.errorsIn, 4);
  assert.deepEqual(
    r.changes.map((x) => x.变化),
    ["连接恢复", "端口断开", "协商速率"],
  );
  let d = { uid: "x", name: "switch" };
  assert.equal(eventPort({ id: "x/GE0/0/7" }, d, {}), "GE0/0/7");
  assert.equal(
    eventPort({ id: "x", msg: "switch · GE0/0/7 rate 10M → 1G" }, d, {
      "GE0/0/7": {},
    }),
    "GE0/0/7",
  );
});

test("suggest a moved port without rewriting a confirmed cable", () => {
  let f = fixture();
  f.edges[1].a = "GE4";
  let suggestion = f.run().suggestions[0];
  assert.equal(suggestion.previous, "GE4");
  assert.equal(suggestion.p.port, "GE5");
  assert.equal(f.edges[1].a, "GE4");
  f.edges[1].a = "GE5";
  assert.equal(f.run().suggestions.length, 0);
});
