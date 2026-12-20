import { test } from "node:test";
import assert from "node:assert/strict";
import {
  laneTiming,
  frontPorts,
  linkActivity,
  flowTiming,
  flowLane,
} from "./ports.mjs";
test("华为双排物理口，光口编号独立，排除逻辑接口", () => {
  const ports = {
    Vlanif1: { up: true },
    "Console9/0/0": { up: true },
    NULL0: { up: true },
    InLoopBack0: { up: true },
  };
  for (let i = 24; i; i--)
    ports["GigabitEthernet0/0/" + i] = { up: i === 2, rate: "1000M" };
  for (let i = 4; i; i--)
    ports["XGigabitEthernet0/0/" + i] = { up: true, rate: "10000M" };
  const r = { model: "S1720-28GWR-4X-E", ports };
  const g = frontPorts(r);
  assert.deepEqual(
    g.map((x) => [x.label, x.rows, x.items.length]),
    [
      ["网口", 2, 24],
      ["光口", 2, 4],
    ],
  );
  assert.equal(g[0].items[0].rate, "");
  assert.equal(g[0].items[1].num, 2);
  assert.equal(g[1].items[0].rate, "10G");
  assert.equal(frontPorts(r, false)[1].items[0].up, undefined);
});
test("ROS 支持自定义名，桥和 PPPoE 排除", () => {
  const ports = {
    bridge: { type: "bridge" },
    "pppoe-out1": { type: "pppoe-out" },
    CT: { type: "ether", "default-name": "ether7", up: true, rate: "1Gbps" },
    "sfp-sfpplus1": { type: "ether", up: true },
  };
  const g = frontPorts({ model: "RB5009UPr+S+", ports });
  assert.deepEqual(
    g.flatMap((x) => x.items.map((y) => [y.name, y.num, y.rate])),
    [
      ["sfp-sfpplus1", 1, ""],
      ["CT", 7, "1G"],
    ],
  );
});
test("缺少端口状态时显示未知，不虚构物理口", () => {
  assert.deepEqual(frontPorts({}), []);
  assert.equal(
    frontPorts({ ports: { GE1: { up: false, state: 4 } } })[0].items[0].up,
    undefined,
  );
});

test("连线区分端口、暂存动效、主机上报和在线提示", () => {
  const host = { at: 990, rx: 200, tx: 400 };
  const pending = { at: 980, counterPending: true, recentRx: 80, recentTx: 10 };
  const read = (p, upstream = false) =>
    linkActivity(p, host, true, 1000, upstream);
  assert.deepEqual(read({ rx: 0, tx: 0 }), { source: "端口", rx: 0, tx: 0 });
  assert.equal(read({ up: false }).source, "");
  assert.equal(read(pending).rx, 80);
  assert.equal(read(pending, true).rx, 10);
  assert.deepEqual(read({ rx: 2, tx: 50 }, true), {
    source: "端口",
    rx: 50,
    tx: 2,
  });
  assert.deepEqual(read({}, true), { source: "主机合计", rx: 200, tx: 400 });
  assert.equal(linkActivity({}, host, false, 1000).source, "");
  assert.equal(linkActivity(pending, host, true, 1100).source, "在线");
});
test("收发分轨，拐角保持间距且方向相反", () => {
  const pts = [
    [0, 0],
    [0, 30],
    [50, 30],
    [50, 80],
  ];
  assert.deepEqual(flowLane(pts), [
    [-4, 0],
    [-4, 34],
    [46, 34],
    [46, 80],
  ]);
  assert.deepEqual(flowLane(pts.reverse()), [
    [54, 80],
    [54, 26],
    [4, 26],
    [4, 0],
  ]);
});
test("按当前实测速率独立调速，零流量停止，调速时位置连续", () => {
  const rates = linkActivity(
    { rate: "1G", rx: 1000000, tx: 0 },
    null,
    true,
    1000,
  );
  assert.equal(flowTiming(rates.tx, 0), null);
  assert.ok(flowTiming(rates.rx, 0).speed < flowTiming(50000000, 0).speed);
  const samples = [1e3, 1e4, 1e5, 2e5, 1e6, 1e7, 1e8, 1e9, 1e10].map((v) =>
    flowTiming(v, 0),
  );
  for (let i = 1; i < samples.length; i++)
    assert.ok(samples[i].duration < samples[i - 1].duration);
  const next = flowTiming(5e7, 0.5, samples[0]);
  assert.ok(Math.abs(-next.delay * next.speed - samples[0].speed * 0.5) < 1e-8);
});

test("加大长线间距，短线每方向一个标记，同速率下移动速度一致", () => {
  const short = flowTiming(1e6, 0, null, 78),
    long = flowTiming(1e6, 0);
  assert.equal(short.spacing, 78);
  assert.equal(long.spacing, 200);
  const busy = flowTiming(1e6, 0, null, 420, 0.25);
  assert.equal(busy.offset, 105);
  assert.equal(busy.speed, long.speed);
  assert.ok(
    Math.abs(short.spacing / short.duration - long.spacing / long.duration) <
      1e-8,
  );
});

test("收发动画仅在较高流量时加速，保持传入的间距", () => {
  for (const [bps, factor] of [
    [1e4, 1],
    [1e6, 1],
    [1e7, 1.1],
    [1e8, 1.2],
    [1e9, 1.2],
  ]) {
    const base = 22 + 16 * Math.log10(1 + bps / 1000) ** 1.2;
    const timing = flowTiming(bps, 0, null, 420);
    assert.ok(Math.abs(timing.speed / base - factor) < 1e-9);
    assert.equal(timing.spacing, 420);
  }
});

test("收发各自加密，数量变化不影响走完整条线的时间", () => {
  const lane = (bps, length = 208, busy = false) =>
    laneTiming(bps, 0, null, length, busy, 0);
  assert.equal(lane(0), null);
  assert.deepEqual(
    [1e6, 50e6, 338e6, 1e9].map((bps) => lane(bps).count),
    [1, 2, 3, 4],
  );
  assert.equal(lane(1e9, 40).count, 1);
  assert.ok(lane(1e9, 1000, true).count < lane(1e9, 1000).count);
  assert.equal(lane(1e9, 50000).count, 24);
  for (const bps of [1e6, 50e6, 338e6, 1e9]) {
    const t = lane(bps);
    assert.ok(Math.abs(t.duration * t.count - 208 / t.speed) < 1e-9);
  }
});
