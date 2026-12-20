import {
  motionChoice,
  motionStyles,
  motionSizes,
  flowMarkup,
  flowPaint,
  glowLevels,
} from "./flow.mjs";
import {
  isHost,
  guests,
  layoutVM,
  networkName,
  vmIcon,
  powerText,
} from "./vm.mjs";
import { portChanges, eventPort } from "./insights.mjs";
import { inventory, faults, mac } from "./insights.mjs";
import {
  themeChoices,
  linkStyle,
  linkProfile,
  currentTheme,
  initTheme,
  applyTheme,
  deviceGroups,
  deviceSVG,
  statusColor,
  speedColor,
} from "./theme.mjs";
import { frontPorts, linkActivity, laneTiming, flowLane } from "./ports.mjs";
import { inferSwitch } from "./passive.mjs";
import React, { useState as use, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { toPng, toSvg } from "html-to-image";

const $ = (id) => document.getElementById(id);
const hostTypes = ["PC", "小主机", "笔记本", "服务器", "NAS", "工控机", "其他"];
const find = (id) => data.find((d) => d.id === id),
  esc = (s) =>
    String(s)
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll('"', "&quot;");
import { slot } from "./placement.mjs";
function upstream(d, seen = new Set()) {
  for (let id of d.parents)
    if (!seen.has(id)) {
      seen.add(id);
      upstream(find(id), seen);
    }
  return [...seen];
}
const lights = {
  间接可用: "#42dcf5",
  非网管: "#71baff",
  上联断开: "#ff525f",
  链路待查: "#ffda46",
  在线: "#50e1ae",
  离线: "#ff525f",
  异常: "#f58a19",
  休眠: "#7795b6",
  未监测: "#98a4b6",
  上游中断: "#546175",
};

Object.assign(lights, {
  采集失败: "#f5a762",
  复核中: "#ffda46",
  待采集: "#94a8bd",
  数据过期: "#ae95e5",
});
let data = [],
  edges = [],
  editing = false,
  selected = null,
  viewMode = "混合",
  marked = new Set(),
  linkStart = null,
  connecting = false,
  gIndex = 0;
let model = { maps: [] },
  live = {},
  reports = {},
  profiles = [],
  account = {},
  revision = 0,
  admin = false,
  ws,
  screen = null,
  undo = [],
  redo = [],
  historyBase = "",
  timer,
  offline = false;
const key = "atlas";
const uid = () => crypto.randomUUID();
const currentMap = () => model.maps[gIndex];
const stats = (d) => live[d?.uid] || {};
const fmtRate = (v) =>
  v == null
    ? "—"
    : v >= 1e9
      ? (v / 1e9).toFixed(2) + " Gbps"
      : v >= 1e6
        ? (v / 1e6).toFixed(2) + " Mbps"
        : (v / 1000).toFixed(1) + " Kbps";
const clock = (t) =>
  t ? new Date(t * 1000).toLocaleString("zh-CN", { hour12: false }) : "—";
function portOf(e) {
  const a = stats(find(e.from)).ports?.[e.a],
    b = stats(find(e.to)).ports?.[e.b];
  if (a?.up === false) return a;
  if (b?.up === false) return b;
  if (a?.rx != null || a?.tx != null) return a;
  if (b?.rx != null || b?.tx != null) return b;
  return a?.counterPending ? a : b || a || {};
}
function speedOf(e) {
  let p = portOf(e),
    s = String(p.rate || "").replace(/bps$/i, "");
  return (
    {
      "1000M": "1G",
      "2500M": "2.5G",
      "10000M": "10G",
      "25000M": "25G",
      "40000M": "40G",
      "100000M": "100G",
    }[s] ||
    (Object.hasOwn(rateColors, s) && s) ||
    e.speed
  );
}
function stopped(d) {
  return ["离线", "休眠"].includes(stats(d).status);
}
function affected(d, memo = new Map()) {
  if (!d.parents.length) return false;
  if (!memo.has(d.id))
    memo.set(
      d.id,
      d.parents.every(
        (id) =>
          edges
            .filter((e) => !e.aux && e.from === id && e.to === d.id)
            .every((e) => portOf(e).up === false) ||
          stopped(find(id)) ||
          affected(find(id), memo),
      ),
    );
  return memo.get(d.id);
}
function indirect(d) {
  return inferSwitch(d.id, edges, (id) => {
    const node = find(id),
      r = stats(node);
    const monitored =
      node.ip && node.driver && !["off", "unmanaged"].includes(node.driver);
    const fresh =
      !!monitored &&
      !offline &&
      !!r.at &&
      Date.now() / 1000 - r.at <=
        Math.max(120, 3 * (+node.interval || model.interval || 30));
    return {
      node,
      fresh,
      ports: r.ports,
      status: !monitored
        ? "未监测"
        : !r.at
          ? "待采集"
          : !fresh
            ? "数据过期"
            : r.status,
    };
  });
}
function state(d) {
  if (d.driver === "unmanaged") return indirect(d).status;
  let r = stats(d);
  if (affected(d) && !["在线", "异常"].includes(r.status)) return "上游中断";
  if (!d.driver || d.driver === "off" || !d.ip) return "未监测";
  if (
    offline ||
    (r.at &&
      Date.now() / 1000 - r.at >
        Math.max(120, 3 * (+d.interval || model.interval)))
  )
    return "数据过期";
  return r.status || "待采集";
}
function bind() {
  data = currentMap().nodes;
  edges = currentMap().edges;
  for (let d of data) d.parents = [];
  for (let e of edges) {
    let d = find(e.to),
      p = find(e.from);
    if (!p || !d) throw Error("连线端点不存在");
    if (!e.aux) {
      if (upstream(p).includes(d.id) || d === p) e.aux = true;
      else if (!d.parents.includes(p.id)) d.parents.push(p.id);
    }
  }
}
function vacant(x, y, d) {
  return data.every(
    (p) => p === d || Math.abs(p.x - x) >= 230 || Math.abs(p.y - y) >= 100,
  );
}
let width = 1440;
function place(d) {
  Object.assign(d, slot(d, data, vmPlan?.frames || []));
}
function vertical() {
  let levels = new Map(),
    depth = (d) => {
      if (!levels.has(d))
        levels.set(
          d,
          d.parents.length
            ? 1 + Math.max(...d.parents.map((id) => depth(find(id))))
            : 0,
        );
      return levels.get(d);
    };
  let rows = [],
    kids = new Map(data.map((d) => [d, []])),
    sides = new Map();
  for (let d of data) {
    (rows[depth(d)] ??= []).push(d);
    for (let id of d.parents) kids.get(find(id)).push(d);
  }
  // A single branching hub can keep direct terminals on its flanks.
  for (let i = 0; i < rows.length - 1; i++) {
    if (rows[i].length !== 1) continue;
    let hub = rows[i][0],
      leaves = kids
        .get(hub)
        .filter((d) => kids.get(d).length === 0 && d.parents.length === 1);
    if (
      leaves.length &&
      leaves.length <= 2 &&
      kids.get(hub).length > leaves.length
    ) {
      sides.set(hub, leaves);
      rows[i + 1] = rows[i + 1].filter((d) => !leaves.includes(d));
    }
  }
  let rank = new Map();
  for (let row of rows) {
    let order = (d) =>
      d.parents.length
        ? d.parents.reduce((s, id) => s + (rank.get(id) ?? 0), 0) /
          d.parents.length
        : 0;
    row.sort((a, b) => order(a) - order(b));
    row.forEach((d, j) => rank.set(d.id, j));
  }
  for (let i = rows.length - 1; i >= 0; i--) {
    let row = rows[i],
      gap = row.length === 2 ? 320 : 250;
    let targets = row.map((d, j) => {
      let kidsBelow = kids
        .get(d)
        .filter((k) => !sides.get(d)?.includes(k) && depth(k) === i + 1);
      if (!kidsBelow.length)
        return Math.round(((j - (row.length - 1) / 2) * gap) / 10) * 10;
      let xs = kidsBelow.map((k) => k.x);
      return Math.round((Math.min(...xs) + Math.max(...xs)) / 20) * 10;
    });
    let pos = [];
    for (let j = 0; j < row.length; j++)
      pos.push(Math.max(targets[j], j ? pos[j - 1] + gap : -Infinity));
    let shift =
      Math.round(
        pos.reduce((s, v, j) => s + v - targets[j], 0) / row.length / 10,
      ) * 10;
    row.forEach((d, j) => {
      d.x = pos[j] - shift;
      d.y = 169 + i * 130;
      sides.get(d)?.forEach((p, k) => {
        p.x = d.x + (k ? 1 : -1) * 340;
        p.y = d.y;
      });
    });
  }
  let offset = 40 - Math.min(0, ...data.map((d) => d.x));
  for (let d of data) d.x += offset;
}
for (let d of data) {
  let sample = seed[d.id];
  if (
    !d.custom &&
    sample &&
    d.desc === sample[7] &&
    d.name === sample[0] &&
    d.parents.join() === sample[5].join() &&
    !d.speed
  )
    d.speed = sampleRates[d.id];
}
function tidy() {
  let fixed = data.filter((d) => d.lock).map((d) => [d, d.x, d.y]);
  vertical();
  for (let [d, x, y] of fixed) {
    d.x = x;
    d.y = y;
  }
  for (let d of data) if (!d.lock) while (!vacant(d.x, d.y, d)) d.y += 100;
  auto = true;
  persist();
}
let floorY = 740;
const blocked = (x, y) =>
  data.some(
    (t) => Math.abs(x - t.x - 100) < 110 && Math.abs(y - t.y - 41) < 50,
  );
function route(a, b) {
  let x = a.x + 100,
    y = a.y + 41,
    u = b.x + 100,
    v = b.y + 41,
    dx = Math.sign(u - x),
    dy = Math.sign(v - y);
  if (Math.abs(v - y) >= 120) {
    let mid = Math.round((y + v) / 20) * 10;
    let inputs = b.parents.map(find).sort((p, q) => p.x - q.x);
    let outputs = data
      .filter((p) => p.parents.includes(a.id) && Math.sign(p.y - a.y) === dy)
      .sort((p, q) => p.x - q.x);
    let port = (list, t) =>
      list.length <= 1
        ? 0
        : Math.round((list.indexOf(t) / (list.length - 1) - 0.5) * 10) * 10;
    let sx = x + port(outputs, b),
      ex = u + port(inputs, a);
    let turns = [
      [sx, y + dy * 50],
      [sx, mid],
      [ex, mid],
      [ex, v - dy * 50],
    ];
    if (
      turns.slice(1).every(([X, Y], i) => {
        let [j, k] = turns[i];
        while (j !== X || k !== Y) {
          if (blocked(j, k)) return false;
          j += Math.sign(X - j) * 10;
          k += Math.sign(Y - k) * 10;
        }
        return !blocked(X, Y);
      })
    )
      return [[sx, y + dy * 41], ...turns, [ex, v - dy * 41]];
  }
  let start = [x + dx * 110, y],
    end = [u - dx * 110, v],
    m = Math.round((x + u) / 20) * 10;
  let points = [start, [m, y], [m, v], end];
  if (
    Math.abs(u - x) >= 230 &&
    points.slice(1).every(([X, Y], i) => {
      let [j, k] = points[i];
      while (j !== X || k !== Y) {
        if (blocked(j, k)) return false;
        j += Math.sign(X - j) * 10;
        k += Math.sign(Y - k) * 10;
      }
      return !blocked(X, Y);
    })
  )
    return [[x + dx * 100, y], ...points, [u - dx * 100, v]];
  // Search free horizontal and vertical lanes. Extra cost for every turn.
  let ports = (x, y) => [
    [x + 110, y, 0, x + 100, y],
    [x - 110, y, 0, x - 100, y],
    [x, y + 50, 1, x, y + 41],
    [x, y - 50, 1, x, y - 41],
  ];
  let ends = ports(u, v),
    q = [],
    best = new Map(),
    dirs = [
      [10, 0],
      [-10, 0],
      [0, 10],
      [0, -10],
    ];
  function push(i, j, h, c, prev) {
    if (i < 10 || i > width - 10 || j < 130 || j > floorY || blocked(i, j))
      return;
    let k = j * width * 2 + i * 2 + h;
    if ((best.get(k) ?? Infinity) <= c) return;
    best.set(k, c);
    let f =
      c +
      Math.max(0, Math.abs(i - u) - 110) +
      Math.max(0, Math.abs(j - v) - 50);
    let lo = 0,
      hi = q.length;
    while (lo < hi) {
      let mid = (lo + hi) >> 1;
      if (q[mid].f < f) hi = mid;
      else lo = mid + 1;
    }
    q.splice(lo, 0, { i, j, h, c, k, prev, f });
  }
  for (let [i, j, h, I, J] of ports(x, y)) push(i, j, h, 0, { i: I, j: J });
  while (q.length) {
    let node = q.pop(),
      { i, j, h, c, k } = node;
    if (best.get(k) < c) continue;
    let end = ends.find((p) => p[0] === i && p[1] === j);
    if (end) {
      let out = [end.slice(3)];
      for (let n = node; n; n = n.prev) out.unshift([n.i, n.j]);
      return out;
    }
    for (let [a, b] of dirs)
      push(i + a, j + b, +!!b, c + 10 + (h !== +!!b ? 45 : 0), node);
  }
  return [];
}
function corners(points) {
  let pts = [];
  for (let p of points) {
    let a = pts.at(-2),
      b = pts.at(-1);
    if (b && p[0] === b[0] && p[1] === b[1]) continue;
    if (
      a &&
      ((a[0] === b[0] && b[0] === p[0]) || (a[1] === b[1] && b[1] === p[1]))
    )
      pts.pop();
    pts.push(p);
  }
  return pts;
}
function rounded(pts, radius = linkProfile().radius) {
  if (!pts.length) return "";
  let s = "M" + pts[0].join(" ");
  for (let i = 1; i < pts.length - 1; i++) {
    let [x, y] = pts[i],
      [a, b] = pts[i - 1],
      [u, v] = pts[i + 1],
      r = Math.min(
        radius,
        (Math.abs(a - x) + Math.abs(b - y)) / 2,
        (Math.abs(u - x) + Math.abs(v - y)) / 2,
      );
    s +=
      " L" +
      (x + Math.sign(a - x) * r) +
      " " +
      (y + Math.sign(b - y) * r) +
      " Q" +
      x +
      " " +
      y +
      " " +
      (x + Math.sign(u - x) * r) +
      " " +
      (y + Math.sign(v - y) * r);
  }
  return s + " L" + pts.at(-1).join(" ");
}
const rateColors = {
  "10M": "#f4b25c",
  "100M": "#bdcad9",
  "1G": "#95d2ff",
  "2.5G": "#c7acf9",
  "10G": "#ffce70",
  "25G": "#75e2cc",
  "40G": "#75e2cc",
  "100G": "#75e2cc",
};
function speedLabel(pts, d, dim, taken) {
  let rate = d.speed;
  if (!Object.hasOwn(rateColors, rate)) return "";
  let w = rate.length * 10 + 10,
    color = speedColor(rate, dim, dim ? "#8b99ae" : rateColors[rate]);
  let segments = pts
    .slice(1)
    .map(([x, y], i) => {
      let [a, b] = pts[i];
      return { x, y, a, b, len: Math.abs(x - a) + Math.abs(y - b) };
    })
    .sort((u, v) => v.len - u.len);
  for (let offset of [1, -1, 0])
    for (let { x, y, a, b } of segments)
      for (let f of [0.5, 0.33, 0.67, 0.2, 0.8]) {
        let cx = a + (x - a) * f + (x === a ? offset * (w / 2 + 8) : 0),
          cy = b + (y - b) * f - (y === b ? offset * 16 : 0);
        if (cx < w / 2 || cx > width - w / 2 || cy < 12 || cy > floorY - 12)
          continue;
        if (
          data.some(
            (p) =>
              Math.abs(cx - p.x - 100) < (compact ? 90 : 100) + w / 2 + 3 &&
              Math.abs(cy - p.y - 41) < (compact ? 31 : 41) + 13,
          )
        )
          continue;
        if (
          taken.some(
            (t) =>
              Math.abs(cx - t.cx) < (w + t.w) / 2 + 5 &&
              Math.abs(cy - t.cy) < 26,
          )
        )
          continue;
        taken.push({ cx, cy, w });
        box.l = Math.min(box.l, cx - w / 2);
        box.r = Math.max(box.r, cx + w / 2);
        box.t = Math.min(box.t, cy - 12);
        box.b = Math.max(box.b, cy + 12);
        return (
          '<g class="rate" data-to="' +
          d.id +
          '" transform="translate(' +
          cx +
          " " +
          cy +
          ')"><rect x="' +
          -w / 2 +
          '" y="-11" rx="6" width="' +
          w +
          '" height="22" fill="#0b1525" fill-opacity=".95"/><text font-family="Segoe UI, sans-serif" font-weight="650" font-size="16" fill="' +
          color +
          '" y="5.5" text-anchor="middle">' +
          rate +
          "</text></g>"
        );
      }
  return "";
}
function accessURL(d) {
  let host = String(d.ip || "").trim(),
    raw = (d.url || "").trim();
  if (!raw) {
    if (!host || /[\s\/\\@?#]/.test(host)) return "";
    if (host.split(":").length > 2 && !host.startsWith("["))
      host = "[" + host + "]";
    raw = "http://" + host;
  }
  try {
    let url = new URL(raw);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password)
      return url.href;
  } catch {}
  return "";
}
function shortcut(d, full = false) {
  if (d.driver === "unmanaged")
    return (
      '<small style="color:var(--c)" title="非网管 · 根据上联和下联判断">' +
      indirect(d).caption +
      "</small>"
    );
  let url = accessURL(d);
  if (!url) {
    if (d.type === "光猫") {
      let e = edges.find(
        (e) => e.from === d.id && e.b && portOf(e).up !== undefined,
      );
      if (e) {
        let port = portOf(e),
          router = find(e.to),
          wan = detailPorts(stats(router)).find(
            (p) => p.wan && p.parent === e.b,
          );
        return (
          '<small title="来自路由器接口，光猫管理面未监测">' +
          (state(router) === "数据过期"
            ? "出口数据过期"
            : wan
              ? "PPPoE " + (wan.up ? "已连接" : "断开")
              : "网口 " + (port.up ? "已连接" : "断开")) +
          "</small>"
        );
      }
    }
    return "<small>无管理地址</small>";
  }
  let title = "访问 " + d.name + " · " + url;
  let attrs =
    'href="' +
    esc(url) +
    '" target="_blank" rel="noopener noreferrer" title="' +
    esc(title) +
    '" aria-label="' +
    esc(title) +
    '"';
  let link =
    '<a class="address" ' +
    attrs +
    ">" +
    esc(d.ip || new URL(url).host) +
    "</a>";
  return link;
}
let vmPlan,
  vmExpanded = new Set(),
  vmCollapsed = new Set();
function vmLive(d) {
  const r = stats(d);
  return state(d) === "数据过期" ? { ...r, vmStale: true } : r;
}
function vmHeader(d) {
  let sum = vmPlan.summaries.get(d.id);
  if (!sum) return "";
  let { all, problems } = sum,
    open = sum.open || (sum.shown.length > 0 && !sum.remain),
    r = stats(d);
  let count = all.filter(
    (v) =>
      v.powerState === "poweredOn" || (!v.powerState && v.status === "在线"),
  ).length;
  let badge = all.length
    ? r.vmStale
      ? "过期"
      : all.some((v) => v.powerState)
        ? count + "/" + all.length
        : all.length + " VM"
    : "VM";
  let label = !all.length
    ? "管理虚拟机"
    : viewMode === "虚拟"
      ? "虚拟机清单"
      : open
        ? "收起"
        : "展开";
  let meters = ["cpu", "memory"]
    .map((k) =>
      r[k] != null
        ? '<span title="' +
          labels[k] +
          " " +
          Math.round(r[k]) +
          '%" style="--util:' +
          Math.max(0, Math.min(100, +r[k])) +
          '%"></span>'
        : "",
    )
    .join("");
  return (
    '<button class="vmToggle' +
    (problems ? " vmWarning" : "") +
    '" data-toggle="' +
    d.id +
    '" title="' +
    label +
    " · " +
    problems +
    ' 台异常" aria-label="' +
    label +
    '">' +
    badge +
    (all.length && viewMode !== "虚拟" ? (open ? " ▴" : " ▾") : "") +
    '</button><div class="vmMeters">' +
    meters +
    "</div>"
  );
}
function guestLayer(plan) {
  let lines = "",
    html =
      viewMode === "虚拟" && !plan.physical.length
        ? '<div class="vmEmpty">暂无 ESXi 宿主机。请在设备编辑中选择 ESXi。</div>'
        : "";
  const wire = (pts) =>
    '<path class="vmWire" d="' +
    rounded(corners(pts)) +
    '" fill="none" stroke="var(--vmline)" stroke-width="1.7" stroke-dasharray="5 4"/>';
  for (let f of plan.frames) {
    const { x, y, w, h, root, center, host } = f;
    const sx = root.x + 100,
      sy = root.y + 81;
    lines +=
      '<rect class="vmFrame" x="' +
      x +
      '" y="' +
      y +
      '" width="' +
      w +
      '" height="' +
      h +
      '" rx="14"/>';
    lines += wire([
      [sx, sy],
      [sx, sy + 17],
      [center, sy + 17],
      [center, y + h - 18],
    ]);
    if (f.empty || f.remain > 0)
      html +=
        '<button class="vmMore" data-toggle="' +
        host.id +
        '" style="left:' +
        (center - 68) +
        "px;top:" +
        (y + h - (f.empty ? 53 : 36)) +
        'px">' +
        (f.empty ? "管理虚拟机" : "＋ " + f.remain + " 台") +
        "</button>";
  }
  for (let row of plan.groups)
    html +=
      '<span class="vmNet" style="left:' +
      (row.x - 153) +
      "px;top:" +
      row.y +
      'px" title="' +
      esc(row.label) +
      '">' +
      esc(row.label) +
      "</span>";
  for (let [i, item] of plan.cards.entries()) {
    let { v, x, y, center, side, moved, root } = item;
    if (moved) {
      let sx = root.x + 100,
        sy = root.y + 81,
        mid = sy + 19;
      lines += wire([
        [sx, sy],
        [sx, mid],
        [x + 79, mid],
        [x + 79, y + (y < sy ? 56 : 0)],
      ]);
    } else if (center !== x + 79)
      lines += wire([
        [center, y + 28],
        [x + (side ? 0 : 158), y + 28],
      ]);
    let desc = [v.name, v.status, v.os, networkName(v)]
      .filter(Boolean)
      .join(" · ");
    let url = accessURL(v);
    let address = esc(v.ip || v.os || v.status);
    let color =
      lights[v.status] ||
      { 运行中: "#22b78a", 已关机: "#90a0b5", 已挂起: "#b89665" }[v.status] ||
      "#8794ad";
    html +=
      '<section class="vmCard" data-guest="' +
      i +
      '" title="' +
      esc(desc) +
      '" style="left:' +
      x +
      "px;top:" +
      y +
      "px;--lamp:" +
      color +
      '">' +
      vmIcon(v) +
      "<div><b>" +
      esc(v.name) +
      "</b>" +
      (url
        ? '<a href="' +
          esc(url) +
          '" target="_blank" rel="noopener noreferrer">' +
          address +
          "</a>"
        : "<small>" + address + "</small>") +
      "</div></section>";
  }
  return { lines, html };
}
function toggleVM(id) {
  let d = find(+id),
    s = vmPlan.summaries.get(+id);
  if (!s || !d) return;
  if (!s.all.length || viewMode === "虚拟") return openPage("设备详情", d);
  if (viewMode !== "混合") viewMode = "混合";
  if (s.open || (s.shown.length && !s.remain)) {
    vmExpanded.delete(d.uid);
    if (
      !s.open ||
      (d.vmLimit ?? 4) === -1 ||
      (d.vmLimit ?? 4) >= s.shown.length
    )
      vmCollapsed.add(d.uid);
  } else {
    vmCollapsed.delete(d.uid);
    vmExpanded.add(d.uid);
  }
  auto = true;
  draw();
}
function guestPointer(e, el) {
  const item = vmPlan.cards[+el.dataset.guest];
  if (!item) return;
  let { host, v, x, y } = item,
    moved = false,
    positions = host.vmPositions || {};
  window.onpointermove = (a) => {
    if (!editing || !admin || viewMode !== "混合") return;
    let dx = (a.clientX - e.clientX) / scale,
      dy = (a.clientY - e.clientY) / scale;
    if (Math.abs(dx) + Math.abs(dy) < 6) return;
    let pos = {
      x: Math.max(10, Math.round((x + dx) / 10) * 10),
      y: Math.max(130, Math.round((y + dy) / 10) * 10),
    };
    if (
      data.some(
        (p) =>
          pos.x < p.x + 202 &&
          pos.x + 160 > p.x &&
          pos.y < p.y + 84 &&
          pos.y + 58 > p.y,
      ) ||
      vmPlan.cards.some(
        (c) =>
          (c.host !== host || c.v.key !== v.key) &&
          Math.abs(pos.x - c.x) < 160 &&
          Math.abs(pos.y - c.y) < 58,
      )
    )
      return;
    moved = dragging = true;
    host.vmPositions = { ...positions, [v.key]: pos };
    draw();
  };
  window.onpointerup = window.onpointercancel = (a) => {
    window.onpointermove = window.onpointerup = window.onpointercancel = null;
    dragging = false;
    if (a.type === "pointercancel") {
      if (moved) {
        host.vmPositions = positions;
        draw();
      }
      return;
    }
    if (moved) persist();
    else openPage("虚拟机详情", { d: host, v });
  };
}

function activityOf(e, port) {
  const a = find(e.from),
    b = find(e.to);
  const online = ["在线", "异常", "间接可用", "链路待查"];
  const ok =
    !offline &&
    online.includes(state(a)) &&
    online.includes(state(b)) &&
    !affected(a) &&
    !affected(b);
  const sample =
    !e.aux && b.parents.length === 1 ? reports[b.uid]?.sample : null;
  const { source, rx, tx } = linkActivity(
    port,
    sample,
    ok,
    Date.now() / 1000,
    port === stats(a).ports?.[e.a],
  );
  const numbers = "↓ " + fmtRate(rx) + " / ↑ " + fmtRate(tx);
  const label =
    source === "在线"
      ? "在线 · 暂无流量数据"
      : !source
        ? "暂无有效采样"
        : source === "上次端口采样"
          ? "等待计数更新，动效沿用上次采样"
          : source +
            " · " +
            b.name +
            " 接收 " +
            fmtRate(rx) +
            " / 发送 " +
            fmtRate(tx);
  return { source, rx, tx, label, numbers };
}
const flowPhases = new WeakMap();
function draw() {
  vmPlan = layoutVM(data, vmLive, viewMode, vmExpanded, vmCollapsed);
  const virtual = viewMode === "虚拟",
    visible = vmPlan.physical,
    extra = guestLayer(vmPlan);
  const canvasItems = [
    ...visible.map((d) => ({ ...d, w: 200, h: 82 })),
    ...vmPlan.frames,
    ...vmPlan.cards.map((c) => ({ ...c, w: 158, h: 56 })),
  ];

  width = Math.max(1440, ...canvasItems.map((p) => p.x + p.w + 40));
  $("canvas").setAttribute("width", width);
  floorY = Math.max(750, ...canvasItems.map((p) => p.y + p.h + 30));
  $("canvas").setAttribute("height", floorY + 10);
  applySettings();
  box = canvasItems.length
    ? {
        l: Math.min(...canvasItems.map((d) => d.x)),
        r: Math.max(...canvasItems.map((d) => d.x + d.w)),
        t: Math.min(...canvasItems.map((d) => d.y)),
        b: Math.max(...canvasItems.map((d) => d.y + d.h)),
      }
    : { l: 0, r: 1440, t: 0, b: 810 };
  let svg = "",
    labels = "",
    taken = [];
  const elapsed = performance.now() / 1000;
  const fanout = new Map();
  for (const e of edges) fanout.set(e.from, (fanout.get(e.from) || 0) + 1);
  for (let e of virtual ? [] : edges) {
    let id = e.from,
      p = find(id),
      target = find(e.to),
      port = portOf(e),
      d = { ...target, medium: e.medium, speed: speedOf(e) },
      fail = port.up === false;
    const { source, rx, tx, label, numbers } = activityOf(e, port);
    let tip =
      p.name +
      " " +
      (e.a || "") +
      " ↔ " +
      d.name +
      " " +
      (e.b || "") +
      " · " +
      (port.rate || e.speed || "未知") +
      " · " +
      label;
    let dim = fail || affected(d) || affected(p) || stopped(d) || stopped(p);
    const line = linkStyle(d.medium, d.speed, dim);
    let pts = route(p, target);
    if (e.bend && pts.length) {
      let [x, y] = pts[0],
        [u, v] = pts.at(-1),
        m = +e.bend;
      pts =
        e.axis === "x"
          ? [
              [x, y],
              [m, y],
              [m, v],
              [u, v],
            ]
          : [
              [x, y],
              [x, m],
              [u, m],
              [u, v],
            ];
    }
    if (!pts.length) continue;
    if (compact)
      for (let [i, t] of [
        [0, p],
        [pts.length - 1, d],
      ]) {
        let [x, y] = pts[i];
        pts[i] =
          Math.abs(y - t.y - 41) === 41
            ? [x, y - 10 * Math.sign(y - t.y - 41)]
            : [x - 10 * Math.sign(x - t.x - 100), y];
      }
    for (let [x, y] of pts) {
      box.l = Math.min(box.l, x);
      box.r = Math.max(box.r, x);
      box.t = Math.min(box.t, y);
      box.b = Math.max(box.b, y);
    }
    let turns = corners(pts),
      path = rounded(turns);
    const length = turns.reduce(
      (sum, [x, y], i) =>
        i
          ? sum + Math.abs(x - turns[i - 1][0]) + Math.abs(y - turns[i - 1][1])
          : sum,
      0,
    );
    const prev = flowPhases.get(e);
    const busy = fanout.get(id) >= 5;
    const timing = {
      rx: laneTiming(
        dim ? 0 : rx,
        elapsed,
        prev?.rx,
        length,
        busy,
        (e.to * 0.618) % 1,
      ),
      tx: laneTiming(
        dim ? 0 : tx,
        elapsed,
        prev?.tx,
        length,
        busy,
        (e.to * 0.618 + 0.25) % 1,
      ),
    };
    flowPhases.set(e, timing);
    if (model.labels !== false && ["物理", "混合"].includes(viewMode))
      labels += speedLabel(turns, d, dim, taken);
    let mid = turns[Math.floor(turns.length / 2)],
      mp = turns[Math.floor(turns.length / 2) - 1];
    let info =
      viewMode === "流量"
        ? source === "主机合计"
          ? "主机 " + numbers
          : source === "端口"
            ? numbers
            : port.counterPending
              ? "等待计数"
              : "—"
        : viewMode === "VLAN"
          ? "VLAN " + (e.vlan || "—") + " " + (e.mode || "")
          : viewMode === "端口"
            ? (e.a || "?") + " ↔ " + (e.b || "?")
            : "";
    if (info && mp)
      labels +=
        '<text class="traffic" x="' +
        (mid[0] + mp[0]) / 2 +
        '" y="' +
        ((mid[1] + mp[1]) / 2 + 17) +
        '" text-anchor="middle">' +
        esc(info) +
        "</text>";
    let [X, Y] = pts.at(-1);
    // Keep link editing on the original, wide transparent hit target.
    svg += `<g class="${line.className}" data-to="${d.id}" style="--weight:${line.width}px">
      <path class="wire" d="${path}" stroke="transparent" fill="none" stroke-width="16" data-edge="${esc(e.uid)}"><title>${esc(tip)}</title></path>
      <path class="rail" d="${path}"/>
      <path class="trace" d="${path}"/>`;
    if (!dim && source && !timing.rx && !timing.tx && viewMode !== "流量") {
      // A slow hollow marker denotes reachability, even on short links.
      svg +=
        '<path class="flow heartbeat" fill="none" stroke="var(--pulse)" d="' +
        path +
        '"/>' +
        '<path class="flow heartbeat core" fill="none" stroke="var(--surface)" d="' +
        path +
        '"/>';
    }
    for (const key of ["rx", "tx"]) {
      if (!timing[key]) continue;
      const gap =
        (motionPrefs.style === "stream" ? 7 : 9) *
        motionSizes[motionPrefs.size][1];
      const lane = rounded(
        flowLane(key === "rx" ? turns : [...turns].reverse(), gap),
      );
      svg += flowMarkup(
        motionPrefs.style,
        key,
        lane,
        timing[key],
        timing[key].count,
      );
    }
    for (let [x, y] of [pts[0], pts.at(-1)])
      svg += `<circle class="terminal" cx="${x}" cy="${y}" r="3.5"/>`;
    if (fail)
      svg +=
        '<text x="' +
        (X - 19) +
        '" y="' +
        (Y - 6) +
        '" fill="#ff806e">×</text>';
    svg += "</g>";
  }

  // Keep the animation phase across WebSocket-driven SVG replacements.
  $("canvas").style.setProperty("--pulse-delay", -(elapsed % 6.4) + "s");
  $("canvas").innerHTML = flowPaint("atlas") + svg + extra.lines + labels;
  if (auto && !dragging) fitView();
  $("nodes").innerHTML =
    extra.html +
    visible
      .map((d) => {
        let s = state(d);
        const hints = edges
          .filter((e) => e.to === d.id && !e.aux)
          .map((e) => stats(find(e.from)).ports?.[e.a]?.diagnosis)
          .filter(Boolean);
        return (
          '<article title="' +
          esc(d.name) +
          " · " +
          s +
          " · " +
          esc([d.zone, ...hints].filter(Boolean).join(" · ")) +
          '" data-state="' +
          s +
          '" data-type="' +
          esc(d.type) +
          '" data-id="' +
          d.id +
          '" class="' +
          (marked.has(d.id) || selected === d.id ? "sel" : "") +
          '" style="left:' +
          d.x +
          "px;top:" +
          d.y +
          "px;--c:" +
          statusColor(s, lights[s]) +
          '"><i></i>' +
          (hints.length
            ? '<span style="position:absolute;right:8px;bottom:6px;color:#d97706;font-size:16px">⚠</span>'
            : "") +
          deviceSVG(d) +
          "<div><b>" +
          esc(d.name) +
          "</b>" +
          (viewMode === "分区"
            ? "<small>" + esc(d.zone || "未分区") + "</small>"
            : shortcut(d)) +
          "</div>" +
          (isHost(d) ? vmHeader(d) : miniPorts(d)) +
          "</article>"
        );
      })
      .join("");
  let counts = {};
  for (let d of data) {
    let s = state(d);
    counts[s] = (counts[s] || 0) + 1;
  }
  $("stats").innerHTML =
    "<span><b>" +
    data.length +
    "</b> 台设备</span>" +
    Object.keys(lights)
      .filter((k) => counts[k])
      .map(
        (k) =>
          '<span style="color:' +
          statusColor(k, k === "上游中断" ? "#a5b1c3" : lights[k]) +
          '">' +
          counts[k] +
          " " +
          k +
          "</span>",
      )
      .join("");
  $("empty").hidden = !!data.length;
  $("addFirst").hidden = !admin;
  renderTools();
}
let scale = 1,
  auto = true,
  tx = 0,
  ty = 0,
  dragging = false,
  box;
const view = $("view"),
  stage = $("stage");
let motionPrefs = motionChoice(),
  compact = true,
  motion = !matchMedia("(prefers-reduced-motion: reduce)").matches;
try {
  compact = localStorage.getItem(key + ".compact") !== "false";
  motion = JSON.parse(localStorage.getItem(key + ".motion")) ?? motion;
  motionPrefs = motionChoice(JSON.parse(localStorage.getItem(key + ".flow")));
} catch {}
function paint() {
  // Counteract fit-to-screen shrinking without enlarging the wires or labels.
  stage.style.setProperty(
    "--marker-scale",
    Math.min(1.9, Math.max(1, 1 / scale)),
  );
  stage.style.transform =
    "translate(" + tx + "px," + ty + "px) scale(" + scale + ")";
  $("percent").textContent = Math.max(1, Math.round(scale * 100)) + "%";
  $("fit").classList.toggle("active", auto);
}
function fitView() {
  auto = true;
  let w = view.clientWidth,
    h = view.clientHeight - 38;
  scale = Math.max(
    0.001,
    Math.min(1.25, (w - 34) / (box.r - box.l), (h - 26) / (box.b - box.t)),
  );
  tx = (w - (box.r + box.l) * scale) / 2;
  ty = 38 + (h - (box.b + box.t) * scale) / 2;
  paint();
}
function zoom(f, x = view.clientWidth / 2, y = view.clientHeight / 2) {
  let next = Math.max(0.001, Math.min(2.5, scale * f));
  auto = false;
  tx = x - ((x - tx) * next) / scale;
  ty = y - ((y - ty) * next) / scale;
  scale = next;
  paint();
}
$("plus").onclick = () => zoom(1.15);
$("minus").onclick = () => zoom(1 / 1.15);
$("fit").onclick = fitView;
$("size").onclick = () => {
  compact = !compact;
  draw();
  try {
    localStorage.setItem(key + ".compact", compact);
  } catch {}
};
function toggleMotion() {
  motion = !motion;
  applySettings();
  try {
    localStorage.setItem(key + ".motion", motion);
  } catch {}
  if (screen) render();
}
$("motion").onclick = toggleMotion;
function applySettings() {
  stage.classList.toggle("compact", compact);
  stage.classList.toggle("still", !motion);
  view.classList.toggle("paused", !motion);
  stage.dataset.glow = motionPrefs.glow;
  stage.style.setProperty("--flow-size", motionSizes[motionPrefs.size][1]);
  $("size").textContent = compact ? "紧凑卡片" : "标准卡片";
  $("size").classList.toggle("active", compact);
  $("motion").title =
    "以下级设备为准，蓝色接收、紫色发送，按各自实测速率移动。空心圆仅表示在线。";
  $("motion").textContent = motion ? "Ⅱ 暂停动效" : "▷ 开启动效";
}
view.onwheel = (e) => {
  if (e.ctrlKey || e.metaKey || dragging) return;
  e.preventDefault();
  let r = view.getBoundingClientRect();
  zoom(
    Math.exp(-Math.sign(e.deltaY) * 0.105),
    e.clientX - r.left,
    e.clientY - r.top,
  );
};
function pan(e) {
  if (e.target.closest("article,button") || !data.length) return;
  let x = e.clientX,
    y = e.clientY,
    X = tx,
    Y = ty;
  view.setPointerCapture(e.pointerId);
  view.onpointermove = (a) => {
    auto = false;
    tx = X + a.clientX - x;
    ty = Y + a.clientY - y;
    paint();
  };
  view.onpointerup = view.onpointercancel = () => {
    view.onpointermove = null;
  };
}
view.ondblclick = (e) => {
  if (!e.target.closest("article,button")) $("fit").click();
};
window.onresize = () => {
  if (account.name) fitView();
};

const root = createRoot($("root")),
  tools = createRoot($("tools")),
  nav = createRoot($("nav")),
  preferences = createRoot($("preferences"));
function toast(s) {
  $("toast").textContent = s;
  $("toast").hidden = false;
  clearTimeout(timer);
  timer = setTimeout(() => ($("toast").hidden = true), 4200);
}
async function api(op, x = {}) {
  const r = await fetch("/api/" + op, {
    method: "POST",
    headers: { "X-Atlas": 1, "Content-Type": "application/json" },
    body: JSON.stringify(x),
  });
  if (!r.ok) {
    if (r.status === 401 && account.name) location.reload();
    throw Error(await r.text());
  }
  return op === "backup" || (op === "pair" && !x.remove) ? r.blob() : r.json();
}
window.addEventListener("unhandledrejection", (e) => toast(e.reason.message));
let queue = Promise.resolve(),
  pending = 0,
  failed = false;
function persist(record = true) {
  if (!admin) return;
  bind();
  if (record) {
    undo.push(historyBase);
    if (undo.length > 50) undo.shift();
    redo = [];
  }
  historyBase = JSON.stringify(model);
  let body = JSON.parse(historyBase);
  pending++;
  $("status").textContent = "保存中…";
  draw();
  queue = queue.then(async () => {
    if (failed) return;
    try {
      revision = await api("save", { ...body, rev: revision });
      $("status").textContent = "已保存";
    } catch (e) {
      failed = true;
      $("status").textContent = "未保存";
      toast(e.message + " · 请导出拓扑后刷新");
    } finally {
      pending--;
    }
  });
}
window.onbeforeunload = (e) => {
  if (pending || failed) {
    e.preventDefault();
    e.returnValue = true;
  }
};
function restore(from, to) {
  if (!from.length) return;
  to.push(historyBase);
  model = JSON.parse(from.pop());
  gIndex = Math.min(gIndex, model.maps.length - 1);
  marked.clear();
  persist(false);
}
function openPage(type, arg) {
  screen = type ? { type, arg, key: uid() } : null;
  render();
}
function close() {
  openPage(null);
}
function render() {
  root.render(screen ? <Panel key={screen.key} {...screen} /> : null);
  const item = (page, label = page) => (
    <button
      key={page}
      aria-label={page}
      aria-pressed={screen?.type === page}
      onClick={() => openPage(page)}
    >
      {label}
    </button>
  );
  nav.render(
    <>
      {item(
        "设备管理",
        <>
          设备<span>管理</span>
        </>,
      )}
      {item(
        "历史监控",
        <>
          历史<span>监控</span>
        </>,
      )}
      {item(
        "告警中心",
        <>
          告警<span>中心</span>
        </>,
      )}
      {item("出口监测", "多 WAN")}
    </>,
  );
  preferences.render(
    <>
      {item("外观")}
      {admin &&
        item(
          "系统设置",
          <>
            <span>系统</span>设置
          </>,
        )}
      {item(
        "我的账号",
        <>
          <span>我的</span>账号
        </>,
      )}
    </>,
  );
}
function switchMap(i) {
  gIndex = i;
  bind();
  marked.clear();
  auto = true;
  linkStart = null;
  selected = null;
  draw();
  close();
}
function align(horizontal, even) {
  let ds = data
    .filter((d) => marked.has(d.id) && !d.lock)
    .sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
  if (ds.length < 2) return toast("先框选至少两台未锁定设备");
  let axis = horizontal ? "x" : "y",
    other = horizontal ? "y" : "x",
    gap = Math.max(
      horizontal ? 230 : 100,
      Math.round((ds.at(-1)[axis] - ds[0][axis]) / (ds.length - 1) / 10) * 10,
    );
  ds.forEach((d, i) => {
    d[other] = ds[0][other];
    if (even) d[axis] = ds[0][axis] + gap * i;
  });
  if (ds.some((d) => !vacant(d.x, d.y, d))) {
    model = JSON.parse(historyBase);
    bind();
    return toast("空间不足，已保留原布局");
  }
  persist();
}
function renderTools() {
  tools.render(
    <>
      <select
        aria-label="拓扑"
        value={gIndex}
        onChange={(e) => switchMap(+e.target.value)}
      >
        {model.maps.map((m, i) => (
          <option key={i} value={i}>
            {m.name}
          </option>
        ))}
      </select>
      <select
        aria-label="视图"
        value={viewMode}
        onChange={(e) => {
          viewMode = e.target.value;
          auto = true;
          vmExpanded.clear();
          vmCollapsed.clear();
          if (viewMode === "虚拟") {
            editing = false;
            connecting = false;
            marked.clear();
          }
          draw();
        }}
      >
        {["混合", "物理", "虚拟", "流量", "端口", "VLAN", "分区"].map((x) => (
          <option key={x}>{x}</option>
        ))}
      </select>
      <button onClick={() => openPage("拓扑管理")}>拓扑管理</button>
      {admin && (
        <button
          id="edit"
          disabled={viewMode === "虚拟"}
          aria-pressed={editing}
          onClick={toggleEditing}
        >
          {editing ? "完成编辑" : "编辑布局"}
        </button>
      )}
      {editing && (
        <>
          <button onClick={tidy}>纵向排列</button>
          <button
            className={connecting ? "active" : ""}
            onClick={() => {
              connecting = !connecting;
              linkStart = null;
              draw();
            }}
          >
            {connecting ? (linkStart === null ? "选起点" : "选终点") : "连线"}
          </button>
          <button disabled={!undo.length} onClick={() => restore(undo, redo)}>
            撤销
          </button>
          <button disabled={!redo.length} onClick={() => restore(redo, undo)}>
            重做
          </button>
          {marked.size > 1 && (
            <>
              <button onClick={() => align(true, true)}>横向均分</button>
              <button onClick={() => align(false, true)}>纵向均分</button>
            </>
          )}
        </>
      )}
    </>,
  );
}
function toggleEditing() {
  editing = !editing;
  connecting = false;
  linkStart = null;
  marked.clear();
  draw();
}
$("addFirst").onclick = () => openPage("添加设备", {});
$("nodes").onpointerover = (e) => {
  if (editing) return;
  let el = e.target.closest("article");
  if (!el) return;
  let d = find(+el.dataset.id),
    ids = [d.id, ...upstream(d)];
  for (let g of document.querySelectorAll("#canvas > g[data-to]"))
    g.style.opacity = ids.includes(+g.dataset.to) ? 1 : 0.26;
};
$("nodes").onpointerout = () => {
  for (let g of document.querySelectorAll("#canvas > g[data-to]"))
    g.style.opacity = 1;
};
function connect(a, b) {
  connecting = false;
  linkStart = null;
  if (a !== b)
    openPage("线路", {
      from: a,
      to: b,
      medium: "网线",
      aux: upstream(find(a)).includes(b),
    });
  draw();
}
$("nodes").onclick = (e) => {
  let t = e.target.closest("[data-toggle]");
  if (t) toggleVM(t.dataset.toggle);
};
$("nodes").onpointerdown = (e) => {
  if (e.target.closest("a,button") || e.button !== 0) return;
  const guest = e.target.closest(".vmCard");
  if (guest) return guestPointer(e, guest);
  let el = e.target.closest("article");
  if (!el) return;
  let d = find(+el.dataset.id);
  if (viewMode === "虚拟") return openPage("设备详情", d);
  if (connecting) {
    if (linkStart == null) {
      linkStart = d.id;
      selected = d.id;
      draw();
    } else connect(linkStart, d.id);
    return;
  }
  if (editing && (e.shiftKey || e.ctrlKey)) {
    if (marked.has(d.id)) marked.delete(d.id);
    else marked.add(d.id);
    draw();
    return;
  }
  let linking = editing && (e.altKey || e.target.closest("svg"));
  if (!marked.has(d.id)) marked = new Set([d.id]);
  let origin = data
      .filter((p) => marked.has(p.id) && !p.lock)
      .map((p) => [p, p.x, p.y]),
    moved = false;
  window.onpointermove = (a) => {
    if (!editing) return;
    let dx = (a.clientX - e.clientX) / scale,
      dy = (a.clientY - e.clientY) / scale;
    if (Math.abs(dx) + Math.abs(dy) < 6) return;
    moved = dragging = true;
    if (linking) {
      $("status").textContent = "松开以连接目标设备";
      return;
    }
    let before = origin.map(([p]) => [p, p.x, p.y]);
    for (let [p, x, y] of origin) {
      p.x = Math.max(20, x + Math.round(dx / 10) * 10);
      p.y = Math.max(149, y + Math.round(dy / 10) * 10);
    }
    if (origin.some(([p]) => !vacant(p.x, p.y, p)))
      for (let [p, x, y] of before) {
        p.x = x;
        p.y = y;
      }
    draw();
  };
  window.onpointercancel = window.onpointerup = (a) => {
    window.onpointermove = window.onpointerup = window.onpointercancel = null;
    dragging = false;
    if (moved && linking) {
      let t = document
        .elementFromPoint(a.clientX, a.clientY)
        ?.closest("article");
      $("status").textContent = "";
      if (t) connect(d.id, +t.dataset.id);
      return;
    }
    if (moved) {
      persist();
      return;
    }
    if (a.type === "pointerup") {
      selected = d.id;
      openPage(editing ? "编辑设备" : "设备详情", d);
      draw();
    }
  };
};
view.onpointerdown = (e) => {
  if (e.target.closest("#tools,article,button,.wire,.vmCard")) return;
  if (!editing || e.button !== 0 || e.altKey) {
    pan(e);
    return;
  }
  let box = $("rubber");
  let x = e.clientX,
    y = e.clientY;
  window.onpointermove = (a) => {
    box.hidden = false;
    box.style.cssText =
      "left:" +
      Math.min(x, a.clientX) +
      "px;top:" +
      Math.min(y, a.clientY) +
      "px;width:" +
      Math.abs(x - a.clientX) +
      "px;height:" +
      Math.abs(y - a.clientY) +
      "px";
  };
  window.onpointerup = () => {
    if (!box.hidden) {
      let b = box.getBoundingClientRect();
      marked.clear();
      for (let el of document.querySelectorAll("article")) {
        let r = el.getBoundingClientRect();
        if (
          r.right > b.left &&
          r.left < b.right &&
          r.bottom > b.top &&
          r.top < b.bottom
        )
          marked.add(+el.dataset.id);
      }
    } else marked.clear();
    box.hidden = true;
    window.onpointermove = window.onpointerup = null;
    draw();
  };
};
$("canvas").onclick = (e) => {
  if (e.target.dataset.edge)
    openPage(
      "线路",
      edges.find((x) => x.uid === e.target.dataset.edge),
    );
};
document.onkeydown = (e) => {
  if (e.key === "Escape") {
    close();
    connecting = false;
    linkStart = null;
    if (account.name) draw();
  }
  if (!screen && editing && e.ctrlKey) {
    if (e.key === "z") restore(undo, redo);
    if (e.key === "y") restore(redo, undo);
  }
};
let lastFrame = "";
function socket() {
  ws = new WebSocket("wss://" + location.host + "/ws");
  ws.onmessage = (e) => {
    let message = JSON.parse(e.data);
    live = message.live;
    reports = message.reports || {};
    if (message.rev > revision && !editing && !pending && !screen)
      api("init").then((v) => {
        if (editing || pending || screen) return;
        model = v.graph;
        revision = model.rev;
        historyBase = JSON.stringify(model);
        undo = [];
        redo = [];
        switchMap(Math.min(gIndex, model.maps.length - 1));
      });
    offline = false;
    let frame = Object.values(live)
      .map((x) => x.at)
      .concat(
        data.map((d) => state(d)),
        data.map((d) => reports[d.uid]?.sample?.at),
      )
      .join(",");
    if (frame !== lastFrame && !dragging && !editing) {
      draw();
      lastFrame = frame;
    }
    render();
  };
  ws.onclose = () => {
    offline = true;
    render();
    lastFrame = "";
    if (!editing) draw();
    setTimeout(async () => {
      try {
        await api("init");
        socket();
      } catch {
        if (account.name) setTimeout(socket, 10000);
      }
    }, 3500);
  };
}
async function start() {
  let init;
  try {
    init = await api("init");
  } catch {
    root.render(<Login />);
    return;
  }
  account = init.session;
  admin = account.role === "admin";
  live = init.runtime.live;
  reports = init.runtime.reports || {};
  profiles = init.profiles;
  model = init.graph;
  revision = model.rev;
  $("wrap").hidden = false;

  bind();
  if (data.some((d) => d.x == null)) vertical();
  historyBase = JSON.stringify(model);
  draw();
  render();
  socket();
}
function Login() {
  return (
    <div className="login">
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          await api("login", Object.fromEntries(new FormData(e.currentTarget)));
          await start();
        }}
      >
        <em>◈ LINKATLAS</em>
        <h2>网络管理</h2>
        <label>
          用户名
          <input
            required
            autoComplete="username"
            name="name"
            defaultValue="admin"
          />
        </label>
        <label>
          密码
          <input
            required
            type="password"
            autoComplete="current-password"
            name="password"
          />
        </label>
        <button className="primary">登录</button>
      </form>
    </div>
  );
}
function Field({
  name,
  label,
  v,
  list,
  kind = "text",
  hint,
  required = false,
  onChange,
}) {
  let props = { name, defaultValue: v ?? "", required, onChange };
  return (
    <label>
      {label}
      {list ? (
        <select {...props}>
          {list.map((k) => (
            <option
              key={Array.isArray(k) ? k[0] : k}
              value={Array.isArray(k) ? k[0] : k}
            >
              {Array.isArray(k) ? k[1] : k}
            </option>
          ))}
        </select>
      ) : kind === "area" ? (
        <textarea {...props} placeholder={hint} />
      ) : (
        <input {...props} type={kind} placeholder={hint} />
      )}
    </label>
  );
}
function check(name, label, v) {
  return (
    <label className="check">
      <input type="checkbox" name={name} defaultChecked={!!v} />
      {label}
    </label>
  );
}
const isRouterOS = (d) => ["ros", "ros-api", "ros-api-ssl"].includes(d.driver);
const modes = [
  ["off", "不监测"],
  ["unmanaged", "非网管交换机 · 间接判断"],
  ["ping", "ICMP · Ping"],
  ["tcp", "TCP"],
  ["http", "HTTP / HTTPS"],
  ["ros", "RouterOS REST"],
  ["ros-api-ssl", "RouterOS API-SSL · 8729"],
  ["ros-api", "RouterOS API · 8728（明文）"],
  ["snmp", "SNMP · 交换机 / AP / AC / NAS"],
  ["openwrt", "OpenWrt ubus"],
  ["ikuai", "爱快 · 原生 API / JSON"],
  ["synology", "Synology DSM"],
  ["qnap", "QNAP"],
  ["esxi-host", "ESXi 主机 · SOAP"],
  ["esxi", "vCenter REST"],
  ["ssh", "Linux SSH"],
  ["winrm", "Windows WinRM"],
  ["agent", "系统 Agent"],
  ["haos", "Home Assistant · 传感器"],
  ["rtsp", "RTSP"],
  ["onvif", "ONVIF"],
  ["custom", "通用 JSON API"],
];
function fields(e) {
  return Object.fromEntries(new FormData(e.currentTarget));
}
function readJSON(x, def) {
  if (!x) return def;
  try {
    return JSON.parse(x);
  } catch {
    toast("高级设置 JSON 格式有误");
    throw Error("高级设置 JSON 格式有误");
  }
}
function Entry({ d }) {
  let fresh = d.id == null;
  let [kind, setKind] = use(d.driver || "ping"),
    [result, setResult] = use("");
  function values(form) {
    let m = Object.fromEntries(new FormData(form));
    m.ip = m.ip.trim();
    m.name = m.name.trim();
    m.profile = m.profile || "";
    m.probeFrom = m.probeFrom || "";
    for (let k of ["oids", "fields", "wan", "links"])
      m[k] = readJSON(m[k], k === "wan" || k === "links" ? [] : {});
    for (let k of ["lock", "sleep", "selfSigned", "track"]) m[k] = !!m[k];
    if (m.driver === "unmanaged") {
      m.track = false;
      m.sleep = false;
    } else if (!m.ip) m.driver = "off";
    if (m.driver !== "ping") m.probeFrom = "";
    if (m.hypervisor === "esxi" || m.driver === "esxi-host") m.type = "服务器";
    return m;
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        let m = values(e.currentTarget);
        if (m.driver === "unmanaged" && (m.ip || m.url || m.type !== "交换机"))
          return toast("非网管模式请选择交换机并留空管理 IP 和网址");
        if (reports[d.uid] && !hostTypes.includes(m.type))
          return toast(
            "该设备已配对主机上报。切换为非主机类型前，请先在主机上报中解除配对。",
          );
        if (!m.name.trim()) return toast("填写设备名称");
        if (m.url && !accessURL(m)) return toast("管理网址须为 HTTP 或 HTTPS");
        if (m.ip && !privateIP(m.ip)) return toast("请填写内网 IPv4 地址");
        if (
          !Array.isArray(m.links) ||
          !Array.isArray(m.wan) ||
          m.links.some(
            (l) => !l?.name || !l?.url || !accessURL({ ip: "", url: l.url }),
          )
        )
          return toast("服务与出口须为数组");
        if (fresh) {
          let id = Math.max(-1, ...data.map((p) => p.id)) + 1;
          let node = {
            ...m,
            id,
            uid: uid(),
            parents: m.parent !== "" ? [+m.parent] : [],
          };
          place(node);
          data.push(node);
          if (node.parents.length)
            edges.push({
              uid: uid(),
              from: +m.parent,
              to: id,
              medium: m.medium,
              speed: m.speed,
              a: d.a,
              b: d.b,
            });
        } else Object.assign(d, m);
        auto = true;
        persist();
        close();
      }}
    >
      <Field name="name" label="设备名称" required v={d.name} />
      {(fresh || d.type === "服务器" || isHost(d)) && (
        <Field
          name="hypervisor"
          label="虚拟化平台"
          list={[
            ["", "无"],
            ["esxi", "ESXi"],
          ]}
          v={isHost(d) ? "esxi" : ""}
        />
      )}
      <div className="two">
        <Field name="ip" label="管理 IP" v={d.ip} hint="可留空" />
        <label>
          设备类型
          <select name="type" defaultValue={d.type || "其他"}>
            {Object.entries(deviceGroups).map(([group, types]) => (
              <optgroup key={group} label={group}>
                {types.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      {fresh && (
        <>
          <Field
            name="parent"
            label="连接到"
            v={d.parent ?? ""}
            list={[["", "独立设备"], ...data.map((p) => [p.id, p.name])]}
          />
          <div className="two">
            <Field
              name="medium"
              label="连接介质"
              v={d.medium}
              list={["网线", "光纤", "无线", "VPN", "未知"]}
            />
            <Field
              name="speed"
              label="速率"
              v={d.speed}
              list={["未知", ...Object.keys(rateColors)]}
            />
          </div>
        </>
      )}
      <Field
        name="driver"
        label="采集方式"
        list={modes}
        v={kind}
        onChange={(e) => setKind(e.target.value)}
      />
      {kind === "unmanaged" && (
        <p>无需管理 IP。根据上级端口和直连下级设备判断，不采集本机。</p>
      )}
      {kind === "ping" && (
        <Field
          name="probeFrom"
          label="Ping 探测来源"
          v={d.probeFrom || ""}
          list={[
            ["", "LinkAtlas 主机"],
            ...data
              .filter((p) => isRouterOS(p) && p.uid !== d.uid)
              .map((p) => [p.uid, p.name + " · ROS"]),
          ]}
        />
      )}
      {!["off", "unmanaged", "ping", "tcp", "rtsp"].includes(kind) && (
        <Field
          key={kind}
          name="profile"
          label="凭据模板"
          v={d.profile}
          list={[
            ["", "无凭据"],
            ...profiles.filter((p) => p.driver === kind).map((p) => p.id),
          ]}
        />
      )}
      <details>
        <summary>访问、端口与分区</summary>
        <Field
          name="url"
          label="管理网址"
          v={d.url}
          hint="默认 http://设备IP"
        />
        <Field name="zone" label="分区" v={d.zone} />
        <Field name="mac" label="MAC 地址" v={d.mac} />
        <Field
          name="links"
          label="附加服务 JSON"
          kind="area"
          hint='[{"name":"DSM","url":"https://nas:5001"}]'
          v={d.links && JSON.stringify(d.links)}
        />
        <Field name="note" label="备注" v={d.note} />
      </details>
      <details open={["tcp", "http", "custom", "ikuai"].includes(kind)}>
        <summary>监测参数</summary>
        <div className="two">
          {[
            ["port", "端口"],
            ["interval", "间隔 / 秒"],
            ["failures", "连续确认次数"],
            ["latency", "延迟上限 ms"],
            ["cpuLimit", "CPU 上限 %"],
            ["memoryLimit", "内存上限 %"],
            ["tempLimit", "温度上限 ℃"],
          ].map(([k, l]) => (
            <Field key={k} name={k} label={l} kind="number" v={d[k]} />
          ))}
        </div>
        {kind === "snmp" && (
          <Field
            name="vendor"
            label="MIB 扩展"
            list={["自动识别", "Huawei"]}
            v={d.vendor}
          />
        )}
        <Field
          name="scheme"
          label="服务协议"
          list={["https", "http"]}
          v={d.scheme}
        />
        <Field name="path" label="服务路径" v={d.path} />
        {kind === "ikuai" && (
          <small>路径留空使用原生登录和系统概览，指定路径则读取 JSON。</small>
        )}
        {kind === "snmp" && (
          <Field
            name="powerUnit"
            label="光模块原值单位"
            list={[["", "自动核对"], "百分之一 dBm", "微瓦", "dBm"]}
            v={d.powerUnit}
          />
        )}
        {d.type === "光猫" && (
          <p>
            通过 SNMP OID 或 JSON 映射 rxDbm、txDbm 和 lineState。功率字段使用
            dBm。
          </p>
        )}
        {[
          [
            "wan",
            "多 WAN 接口与目标",
            '[{"name":"pppoe-out1","target":"223.5.5.5","domain":"example.org","httpsCheck":false}]',
          ],
          ["oids", "厂商 OID 表", '{"wifi.signal":"1.3.6..."}'],
          ["fields", "JSON 指标映射", '{"cpu":"data.cpu"}'],
        ].map(([k, l, h]) => (
          <Field
            key={k}
            name={k}
            label={l}
            kind="area"
            hint={h}
            v={d[k] && JSON.stringify(d[k])}
          />
        ))}
        {check("sleep", "允许正常休眠", d.sleep)}
        {check("track", "跟随 MAC 更新 DHCP 地址及唯一 LLDP 上联", d.track)}
        <small>
          开启后仅自动更新无凭据、无网址的 Ping
          或未监测设备地址。多上联保留人工设置。
        </small>
      </details>
      {check("lock", "锁定位置", d.lock)}
      {result && <p>{result}</p>}
      <div className="actions">
        <button className="primary">保存</button>
        <button
          hidden={kind === "unmanaged"}
          type="button"
          onClick={async (e) => {
            let m = values(e.target.form);
            setResult("检测中…");
            let t = await api("test", m);
            setResult(
              [
                t.status,
                t.model,
                t.error,
                t.ms != null ? Math.round(t.ms) + "ms" : "",
              ].join(" "),
            );
          }}
        >
          测试
        </button>
        {!fresh && (
          <>
            <button
              type="button"
              onClick={() =>
                openPage("添加设备", {
                  ...d,
                  id: null,
                  name: d.name + " 副本",
                  ip: "",
                  mac: "",
                  url: "",
                  links: [],
                  profile: "",
                  parent: "",
                })
              }
            >
              复制
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm("移除此设备及其连线？")) {
                  currentMap().nodes = data.filter((x) => x !== d);
                  currentMap().edges = edges.filter(
                    (e) => e.from !== d.id && e.to !== d.id,
                  );
                  persist();
                  close();
                }
              }}
            >
              移除
            </button>
          </>
        )}
      </div>
    </form>
  );
}
function privateIP(ip) {
  return (
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip) &&
    ip.split(".").length === 4 &&
    ip.split(".").every((s) => /^\d{1,3}$/.test(s) && +s < 256)
  );
}
function Edge({ e }) {
  let p = portOf(e),
    a = find(e.from),
    b = find(e.to);
  return (
    <>
      <h3>
        {a.name} → {b.name}
      </h3>
      <p>
        {p.rate || e.speed || "速率未知"} · {activityOf(e, p).label}
      </p>
      <form
        onSubmit={(ev) => {
          ev.preventDefault();
          let v = fields(ev);
          if (!e.uid) {
            e.uid = uid();
            edges.push(e);
          }
          if (e.suggested) {
            let existing = edges.find((x) => x.uid === e.uid);
            if (!existing) return toast("线路已变化");
            delete existing.suggested;
            e = existing;
          }
          Object.assign(e, v, { aux: !!v.aux, poe: !!v.poe, lock: !!v.lock });
          persist();
          close();
        }}
      >
        <fieldset disabled={!admin}>
          <div className="two">
            {[
              [a, "a"],
              [b, "b"],
            ].map(([d, k]) => (
              <label key={k}>
                {d.name} 端口
                <input name={k} list={"ports" + k} defaultValue={e[k]} />
                <datalist id={"ports" + k}>
                  {Object.keys(stats(d).ports || {}).map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </datalist>
              </label>
            ))}
            <Field
              name="medium"
              label="介质"
              v={e.medium}
              list={["未知", "光纤", "网线", "无线", "VPN"]}
            />
            <Field
              name="speed"
              label="标称速率"
              v={e.speed}
              list={["未知", ...Object.keys(rateColors)]}
            />
            <Field
              name="mode"
              label="端口模式"
              v={e.mode}
              list={["", "Access", "Trunk", "Hybrid"]}
            />
            <Field name="vlan" label="VLAN" v={e.vlan} />
            <Field name="lag" label="聚合组 / LACP" v={e.lag} />
            <Field name="note" label="备注" v={e.note} />
            <Field name="axis" label="拐点轴" list={["x", "y"]} v={e.axis} />
            <Field
              name="bend"
              label="拐点坐标（空为自动）"
              kind="number"
              v={e.bend}
            />
          </div>
          {check("poe", "PoE 供电", e.poe)}
          {check("lock", "锁定上联，不随 LLDP 更新", e.lock)}
          {check("aux", "冗余、环路或堆叠连接，不用作上联依赖", e.aux)}
          <div className="actions">
            <button className="primary">保存</button>
            {e.uid && !e.suggested && (
              <button
                type="button"
                onClick={() => {
                  if (confirm("删除这条连线？")) {
                    currentMap().edges = edges.filter((t) => t !== e);
                    persist();
                    close();
                  }
                }}
              >
                删除线路
              </button>
            )}
          </div>
        </fieldset>
      </form>
    </>
  );
}
const labels = {
  peakMbps: "历史最高速率 Mbps",
  diagnosis: "诊断提示",
  windowStart: "通断统计起点",
  flips: "通断次数",
  newErrors: "新增错误",
  counterPending: "等待计数更新",
  recentRx: "上次接收速率 (bps)",
  recentTx: "上次发送速率 (bps)",
  rateSeconds: "采样间隔（秒）",
  mbps: "协商速率 Mbps",
  alias: "别名",
  in: "累计接收字节",
  out: "累计发送字节",
  bytesin: "本次接收字节",
  bytesout: "本次发送字节",
  probeSource: "探测来源",
  uptimeSeconds: "运行秒数",
  name: "名称",
  interface: "接口",
  type: "类型",
  address: "地址",
  up: "连接",
  status: "状态",
  rate: "速率",
  rx: "接收",
  tx: "发送",
  cpu: "CPU",
  memory: "内存",
  temp: "温度",
  model: "型号",
  version: "版本",
  uptime: "运行时间",
  last: "最后在线",
  at: "采集时间",
  ms: "延迟 ms",
  loss: "丢包 %",
  jitter: "相邻延迟变化 ms",
  availability: "探测可用率 %",
  pending: "待确认状态",
  samples: "连续样本",
  network: "端口组",
  mac: "MAC",
  ip: "IP",
  uplink: "上联",
  vendor: "厂商",
  part: "部件编码",
  reach: "传输距离",
  ddm: "DDM",
  wavelength: "波长 nm",
  moduleTemp: "模块温度 ℃",
  voltageMV: "电压 mV",
  biasMA: "偏置电流 mA",
  powerUnit: "原值单位",
  verified: "双表核对",
  rxReference: "接收参考原值",
  txReference: "发送参考原值",
  ddmCode: "DDM 原值",
  rxDbm: "接收 dBm",
  txDbm: "发送 dBm",
  lineState: "线路状态",
  clients: "终端数",
  protocol: "协议",
  code: "响应码",
  errorsIn: "接收错误",
  errorsOut: "发送错误",
  drops: "丢弃",
  target: "探测目标",
  parent: "物理接口",
  provider: "运营商",
  error: "原因",
  identity: "设备名",
  day: "日期",
  latency: "平均延迟",
  msg: "事件",
  t: "时间",
  role: "角色",
  index: "索引",
};
function display(k, v) {
  if (v == null || v === "") return "—";
  if (["last", "at", "t", "windowStart"].includes(k)) return clock(v);
  if (["rx", "tx"].includes(k)) return fmtRate(v);
  if (typeof v === "boolean") return v ? "是" : "否";
  if (typeof v === "number") return Number(v.toFixed(2));
  return typeof v === "object" ? JSON.stringify(v) : String(v);
}
function Table({ rows = [], cols, click }) {
  let [filter, set] = use("");
  if (!Array.isArray(rows)) rows = Object.values(rows);
  if (!rows.length) return <p>暂无采集记录</p>;
  let keys = cols || [
    ...new Set(rows.slice(0, 50).flatMap((o) => Object.keys(o))),
  ];
  return (
    <>
      {rows.length > 12 && (
        <input
          placeholder={"筛选 " + rows.length + " 条记录"}
          value={filter}
          onChange={(e) => set(e.target.value)}
        />
      )}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              {keys.map((k) => (
                <th key={k}>{labels[k] || k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows
              .filter(
                (r) =>
                  !filter ||
                  JSON.stringify(r)
                    .toLowerCase()
                    .includes(filter.toLowerCase()),
              )
              .map((r, i) => (
                <tr
                  key={i}
                  className={click ? "press" : ""}
                  onClick={() => click?.(r)}
                >
                  {keys.map((k) => (
                    <td key={k}>{display(k, r[k])}</td>
                  ))}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
function Summary({ o }) {
  return (
    <dl>
      {Object.entries(o)
        .filter(
          ([k, v]) =>
            v != null &&
            typeof v !== "object" &&
            !["previous", "fails"].includes(k),
        )
        .map(([k, v]) => (
          <React.Fragment key={k}>
            <dt>{labels[k] || k}</dt>
            <dd>{display(k, v)}</dd>
          </React.Fragment>
        ))}
    </dl>
  );
}
const categories = {
  subnets: "IPv4 子网",
  vlanif: "VLAN 接口",
  aps: "AC 管理的 AP",
  hw: "华为实体资源",
  neighbors: "LLDP / 邻居",
  leases: "DHCP",
  arp: "ARP",
  fdb: "MAC 地址表",
  wifi: "无线客户端",
  vlans: "VLAN",
  routes: "路由表",
  rules: "策略路由",
  dns: "DNS",
  sensors: "硬件传感器",
  poe: "PoE",
  drives: "磁盘",
  volumes: "存储空间",
  network: "网络接口",
  vms: "虚拟机",
  vSwitches: "虚拟交换机",
  portGroups: "端口组与 VLAN",
  optics: "光模块",
  fans: "风扇",
  power: "电源",
};
function detailPorts(r) {
  return Object.entries(r.ports || {}).map(([name, p]) => ({ ...p, name }));
}
function PassiveDetail({ d }) {
  const { uplinks, children, summary } = indirect(d);
  return (
    <div className="card">
      <b>非网管交换机 · 间接判断</b>
      {uplinks.length ? (
        uplinks.map(({ source, port, up }, i) => (
          <p key={i}>
            上联 · {source.node.name} {port} ·{" "}
            {up === true
              ? "已连接"
              : up === false
                ? "断开"
                : !port
                  ? "未绑定端口"
                  : "暂无端口数据"}
          </p>
        ))
      ) : (
        <p>未设置上联</p>
      )}
      <b>{summary}</b>
      <div className="actions">
        {children.map(({ node, status }) => (
          <button key={node.uid} onClick={() => openPage("设备详情", node)}>
            {node.name}{" "}
            <span style={{ color: statusColor(status, lights[status]) }}>
              {status}
            </span>
          </button>
        ))}
      </div>
      <p>
        仅参考上级端口和下联设备的最新结果。下联可能经其他路径可达，无法确认本机状态、各端口速率或
        PoE 实时功耗。
      </p>
    </div>
  );
}
function groupsFor(d) {
  const r = stats(d);
  return frontPorts(r, !!r.at && ["在线", "异常"].includes(state(d)));
}
function lamp(p) {
  return p.up === true
    ? p.optical
      ? "fiber"
      : "on"
    : p.up === false
      ? "off"
      : "unknown";
}
function miniPorts(d) {
  const groups = groupsFor(d),
    all = groups.flatMap((g) => g.items);
  if (!all.length || all.length > 48) return "";
  return (
    '<span class="miniPorts" title="物理端口 · ' +
    (all.every((p) => p.up == null)
      ? "状态未知"
      : all.filter((p) => p.up).length + " / " + all.length + " 已连接") +
    '">' +
    groups
      .map(
        (g) =>
          "<span>" +
          g.items.map((p) => '<em class="' + lamp(p) + '"></em>').join("") +
          "</span>",
      )
      .join("") +
    "</span>"
  );
}
function peerFor(d, name) {
  return edges
    .filter(
      (e) =>
        !e.aux &&
        ((e.from === d.id && e.a === name) || (e.to === d.id && e.b === name)),
    )
    .map((e) => find(e.from === d.id ? e.to : e.from)?.name)
    .filter(Boolean)
    .join("、");
}
function portLabel(p) {
  return p.up === true
    ? "已连接" + (p.rate ? " · " + p.rate : "")
    : p.up === false
      ? "未连接"
      : "状态未知";
}
function Faceplate({ d, groups, sel, set }) {
  const all = groups.flatMap((g) => g.items);
  const chosen = all.find((p) => p.name === sel);
  const total = all.filter((p) => p.up).length;
  const unknown = all.filter((p) => p.up == null).length;
  const peer = chosen && peerFor(d, chosen.name);
  return (
    <div className="faceplate">
      <div className="jackHead">
        <strong>物理端口</strong>
        <span>
          {total} / {all.length} 已连接
          {unknown > 0 ? " · " + unknown + " 未知" : ""}
        </span>
        <div className="jackLegend">
          <span className="on">已连接</span>
          {groups.some((g) => g.optical) && (
            <span className="fiber">光口连接</span>
          )}
          <span className="off">未连接</span>
        </div>
      </div>
      <div className="jackFrame">
        {groups.map((g) => (
          <div
            key={g.bank}
            className="jackBank"
            style={{
              flexGrow: Math.ceil(g.items.length / g.rows),
              "--cols": Math.ceil(g.items.length / g.rows),
            }}
          >
            <div className="bankTitle">
              {g.title || g.label}{" "}
              <span>
                {g.items.filter((p) => p.up).length}/{g.items.length}
              </span>
            </div>
            <div
              className="jackGrid"
              style={{ gridTemplateRows: "repeat(" + g.rows + ",auto)" }}
            >
              {g.items.map((p, i) => {
                let peer = peerFor(d, p.name),
                  title = [
                    p.name,
                    portLabel(p),
                    peer,
                    p.up ? "收 " + fmtRate(p.rx) + "  发 " + fmtRate(p.tx) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ");
                return (
                  <button
                    key={p.name}
                    type="button"
                    title={title}
                    aria-label={title}
                    aria-pressed={sel === p.name}
                    onClick={() => set(sel === p.name ? "" : p.name)}
                    className={
                      "jack " +
                      lamp(p) +
                      (g.rows === 2 && i % 2 ? " lower" : "") +
                      (p.optical ? " optic" : "")
                    }
                  >
                    <span>{p.num}</span>
                    <svg viewBox="0 0 40 31" aria-hidden="true">
                      <rect
                        x="1"
                        y="1"
                        width="38"
                        height="29"
                        rx="3"
                        fill="var(--shell)"
                        stroke="var(--rim)"
                        strokeWidth="1.4"
                      />
                      <path
                        d={
                          p.optical
                            ? "M5 7H35V24H5Z"
                            : "M5 6H35V22H28V25H25V27H15V25H12V22H5Z"
                        }
                        fill="#050c15"
                        stroke="#0009"
                      />
                      {p.optical ? (
                        <path
                          d="M9 10H31V20H9ZM12 22H28"
                          fill="none"
                          stroke="var(--lamp)"
                          strokeWidth="1.4"
                        />
                      ) : (
                        <path
                          d="M9 7v5m3-5v5m3-5v5m3-5v5m3-5v5m3-5v5m3-5v5m3-5v5"
                          stroke="var(--pins)"
                          strokeWidth="1.6"
                        />
                      )}
                      <rect
                        x="4"
                        y="25"
                        width="6"
                        height="2.8"
                        rx="1"
                        fill="var(--lamp)"
                      />
                      <rect
                        x="30"
                        y="25"
                        width="6"
                        height="2.8"
                        rx="1"
                        fill="var(--lamp)"
                        className={
                          motion &&
                          p.up &&
                          (p.rx > 0 ||
                            p.tx > 0 ||
                            (p.counterPending &&
                              (p.recentRx > 0 || p.recentTx > 0)))
                            ? "busy"
                            : ""
                        }
                      />
                    </svg>
                    {p.up == null && <strong>?</strong>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {chosen ? (
        <div className="jackInfo">
          <div>
            <b>{chosen.name}</b>
            <span>
              {portLabel(chosen)}
              {peer ? " · " + peer : ""}
            </span>
          </div>
          {chosen.up && (
            <div>
              {chosen.counterPending ? (
                <span>计数器未变化 · 等待采样</span>
              ) : (
                <>
                  <span>接收 {fmtRate(chosen.rx)}</span>
                  <span>发送 {fmtRate(chosen.tx)}</span>
                  {chosen.rateSeconds && (
                    <small>近 {chosen.rateSeconds} 秒平均</small>
                  )}
                </>
              )}
            </div>
          )}
          <button
            onClick={() => openPage("历史监控", d.uid + "/" + chosen.name)}
          >
            接口历史
          </button>
        </div>
      ) : (
        <div className="jackHint">
          {unknown === all.length
            ? "暂无有效端口状态"
            : "点击端口查看连接设备、速率与流量"}
        </div>
      )}
    </div>
  );
}
function Branch({ d }) {
  const { locations } = inventory(data, edges, (x) =>
    state(x) === "数据过期" ? {} : stats(x),
  );
  const link = locations.get(d.uid);
  if (!link) return null;
  if (link.ambiguous)
    return (
      <div className="card">
        <b>地址归属待核实</b>
        <p>
          该地址重复或与 MAC 记录不一致，已暂停自动关联。
          {link.paths.length
            ? "当前地址记录经 " +
              link.paths.map((x) => x.source.name + " · " + x.port).join(" / ")
            : ""}
        </p>
      </div>
    );
  return link.paths.map(({ source, port, count, types }) => {
    const p =
      groupsFor(source)
        .flatMap((g) => g.items)
        .find((x) => x.name === port) || stats(source).ports[port];
    return (
      <div key={source.uid + port} className="card branchInfo">
        <div className="blockTitle">
          <h3>上联端口</h3>
          <button onClick={() => openPage("历史监控", source.uid + "/" + port)}>
            端口历史
          </button>
        </div>
        <p>
          <b>
            {source.name} · {port}
          </b>
          <br />
          {link.mac}　·　{[...types].join(" / ")}　·　{count} 个 MAC
        </p>
        <div className="actions">
          <strong>{portLabel(p)}</strong>
          {p.counterPending ? (
            <span>计数器未变化 · 等待采样</span>
          ) : (
            <>
              <span>接收 {fmtRate(p.rx)}</span>
              <span>发送 {fmtRate(p.tx)}</span>
              {p.rateSeconds && <small>近 {p.rateSeconds} 秒平均</small>}
            </>
          )}
        </div>
        <small>
          上联端口合计，
          {count > 1 ? "多台设备共享此路径" : "可能经过其他交换机"}。
        </small>
      </div>
    );
  });
}
const integrationOptions = {
  打印机: ["snmp"],
  UPS: ["snmp"],
  无线控制器: ["snmp"],
  防火墙: ["snmp"],
  工控机: ["agent", "snmp", "ssh"],
  录像机: ["snmp", "rtsp"],
  "IoT 设备": ["custom"],
  智能网关: ["custom", "snmp"],
  传感器: ["custom"],
  电表: ["custom"],
  智能插座: ["custom"],
  开发板: ["custom"],
  服务器: ["esxi-host", "agent", "snmp", "haos", "ssh"],
  其他: ["agent", "ssh", "snmp", "haos"],
  AP: ["snmp"],
  交换机: ["snmp"],
  NAS: ["snmp", "synology", "qnap", "agent"],
  PC: ["agent", "snmp"],
  小主机: ["agent", "snmp"],
  笔记本: ["agent", "snmp"],
  光猫: ["snmp", "custom"],
  摄像头: ["onvif", "rtsp"],
  路由: ["ros-api-ssl", "snmp", "ikuai", "openwrt"],
};
function Coverage({ d, r }) {
  if (d.driver === "unmanaged") return null;
  const p = reports[d.uid]?.sample,
    fresh = p && !offline && Date.now() / 1000 - p.at < 100;
  const tips = {
    AP: "接入 AP 或 AC 的 SNMP 后，可查看设备实际提供的 SSID、信号和客户端。",
    交换机: "接入 SNMP 只读凭据可获取端口状态和 MAC 学习表。",
    NAS: "可接入 DSM、SNMP 或主机上报，磁盘阵列需设备提供数据。",
  };
  const method =
    {
      ping: "Ping",
      snmp: "SNMP",
      "ros-api-ssl": "RouterOS API-SSL",
      "esxi-host": "ESXi SOAP",
      off: "未监测",
    }[d.driver] ||
    d.driver ||
    "未监测";
  const metrics = [
    ["类型", d.type],
    ["采集方式", method + (fresh ? " + 主机上报" : "")],
    ["延迟", r.ms != null ? display("ms", r.ms) + " ms" : null],
    ["丢包", r.loss != null ? display("loss", r.loss) + "%" : null],
    ["采集时间", r.at ? clock(r.at) : null],
  ].filter(([, v]) => v != null);
  return (
    <div className="overview">
      <div className="deviceMetrics">
        {metrics.map(([k, v]) => (
          <div key={k} className={k === "采集时间" ? "sampleTime" : undefined}>
            <span>{k}</span>
            <b>{v}</b>
          </div>
        ))}
      </div>
      {d.driver === "ping" && !fresh && tips[d.type] && <p>{tips[d.type]}</p>}
    </div>
  );
}
function Integrate({ d, selected }) {
  const [driver, choose] = use(
    selected?.driver || integrationOptions[d.type][0],
  );
  const [profile, pick] = use(selected?.id || "");
  const [result, set] = use(null),
    [busy, wait] = use(false);
  let options = (profiles || []).filter(
    (p) => p.driver === driver && (!p.host || p.host === d.ip),
  );
  const [ha, setHa] = use(d.driver === "haos" ? d.fields || {} : {});
  let noAuth = driver === "rtsp";
  let candidate = {
    ...d,
    driver,
    profile,
    ...(driver === "haos" ? { fields: ha } : {}),
    probeFrom: "",
    port: driver === "esxi-host" ? "" : d.port || "",
  };
  let good = result && ["在线", "异常"].includes(result.status);
  return (
    <>
      <h3>
        {d.name} · {d.ip}
      </h3>
      <Field
        name="driver"
        label="采集方式"
        v={driver}
        list={modes.filter(([v]) => integrationOptions[d.type].includes(v))}
        onChange={(e) => {
          choose(e.target.value);
          pick("");
          set(null);
        }}
      />
      {driver === "haos" && (
        <>
          <p>
            使用 HTTPS 和 API
            Token，仅查询填写的实体。请填写以百分比为单位的资源传感器。
          </p>
          {["cpu", "memory", "disk"].map((k) => (
            <label key={k}>
              {{ cpu: "CPU", memory: "内存", disk: "磁盘" }[k]}
              <input
                value={ha[k] || ""}
                placeholder="sensor.…"
                onChange={(e) => {
                  setHa({ ...ha, [k]: e.target.value.trim() });
                  set(null);
                }}
              />
            </label>
          ))}
        </>
      )}
      {driver === "esxi-host" && (
        <p>
          使用宿主机只读账号，HTTPS 默认端口
          443。登录后读取虚拟机清单和网络信息，不操作虚拟机电源。
        </p>
      )}
      {driver === "snmp" && (
        <p>
          使用此设备的只读 SNMP 账号。
          {d.type === "AP" && "由 AC 管理的无线终端需要在 AC 上采集。"}
        </p>
      )}
      {driver === "agent" && (
        <p>需要运行系统 Agent，默认使用 HTTPS 9123 和 API Token。</p>
      )}
      {driver === "custom" && (
        <p>设备需提供 JSON 接口。请先在编辑设备中设置服务路径和指标映射。</p>
      )}
      {!noAuth && (
        <>
          <label>
            凭据模板
            <select
              value={profile}
              onChange={(e) => {
                pick(e.target.value);
                set(null);
              }}
            >
              <option value="">请选择</option>
              {options.map((x) => (
                <option key={x.id}>{x.id}</option>
              ))}
            </select>
          </label>
          <button
            disabled={busy}
            onClick={() =>
              openPage("凭据模板", { host: d.ip, driver, target: d })
            }
          >
            ＋ 为此设备添加凭据
          </button>
        </>
      )}
      <p>先测试，再启用。测试期间保留现有 Ping 监测。</p>
      <div className="actions">
        <button
          className="primary"
          disabled={busy || (!noAuth && !profile)}
          onClick={async () => {
            wait(true);
            set(null);
            try {
              let r = await api("test", candidate);
              set({ ...r, testDriver: driver, testProfile: profile });
            } catch (e) {
              toast(e.message);
            } finally {
              wait(false);
            }
          }}
        >
          {busy ? "正在检测…" : "测试采集"}
        </button>
        {good &&
          result.testDriver === driver &&
          result.testProfile === profile && (
            <button
              className="primary"
              onClick={() => {
                if (find(d.id) !== d || d.driver !== "ping")
                  return toast("配置已变化，请重新打开");
                Object.assign(d, candidate);
                persist();
                close();
              }}
            >
              启用采集
            </button>
          )}
        <button onClick={() => openPage("设备详情", d)}>返回</button>
      </div>
      {result &&
        result.testDriver === driver &&
        result.testProfile === profile && (
          <div className="card">
            <Summary
              o={{
                status: result.status,
                error: result.error,
                model: result.model,
                cpu: result.cpu,
                memory: result.memory,
                虚拟机: result.vms?.length,
                接口数: result.ports && Object.keys(result.ports).length,
                存储卷: result.volumes && Object.keys(result.volumes).length,
                无线终端: result.wifi && Object.keys(result.wifi).length,
              }}
            />
          </div>
        )}
    </>
  );
}
function AgentCommand({ d, paired }) {
  const [issued, save] = use(null),
    [pending, busy] = use(false),
    [message, setMessage] = use("");
  useEffect(() => {
    if (!issued) return;
    const timer = setTimeout(
      () => {
        save(null);
        setMessage("安装码已过期，请重新生成。");
      },
      Math.max(0, issued.expires * 1000 - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [issued]);
  async function issue(platform) {
    if (
      platform &&
      paired &&
      !confirm(
        "该设备已配对。生成命令不会中断采集。新客户端首次成功上报后，原客户端将失去上报权限。继续生成？",
      )
    )
      return;
    busy(true);
    try {
      const a = await api("install", {
        id: d.uid,
        ip: d.ip,
        platform,
        cancel: !platform,
      });
      save(platform ? { ...a, platform } : null);
      setMessage(platform ? "" : "已撤销未完成的安装码。");
    } catch (e) {
      setMessage(e.message);
    } finally {
      busy(false);
    }
  }
  return (
    <div className="card agentCommand">
      <b>一键安装 · {d.ip}</b>
      <p>选择系统生成命令，在目标主机上运行。请确保可访问 {location.host}。</p>
      <div className="actions">
        <button
          className="primary"
          disabled={pending}
          onClick={() => issue("windows")}
        >
          Windows · PowerShell
        </button>
        <button disabled={pending} onClick={() => issue("linux")}>
          Linux · Bash
        </button>
      </div>
      {issued && (
        <>
          <p>
            {issued.platform === "windows"
              ? "在 Windows PowerShell 中运行，需 curl.exe 及本地脚本执行权限。当前用户登录时启动，无需 Python。"
              : "需要 Python 3、curl、systemd 247+ 和 root 或 sudo 权限。安装为开机自启服务。"}
          </p>
          <p>复制整条命令即可下载脚本并配对。</p>
          <textarea
            aria-label="专属安装命令"
            readOnly
            rows={5}
            spellCheck={false}
            value={issued.command}
            onFocus={(e) => e.target.select()}
          />
          <div className="actions">
            <button
              className="primary"
              disabled={pending}
              onClick={async (e) => {
                let area = e.currentTarget
                  .closest(".agentCommand")
                  .querySelector("textarea");
                try {
                  await navigator.clipboard.writeText(issued.command);
                  setMessage("已复制，请到目标主机执行。");
                } catch {
                  area.focus();
                  area.select();
                  setMessage("请按 Ctrl+C 复制已选中的命令。");
                }
              }}
            >
              复制安装命令
            </button>
            <button
              disabled={pending}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(issued.ticket);
                  setMessage("安装码已复制，仅在通用命令提示时粘贴。");
                } catch {
                  window.prompt("请手动复制一次性安装码", issued.ticket);
                }
              }}
            >
              仅复制安装码
            </button>
            <button disabled={pending} onClick={() => issue("")}>
              撤销安装码
            </button>
          </div>
          <small>
            仅供 {d.ip} 使用，{clock(issued.expires)}{" "}
            到期。重新生成会替换上一个安装码。命令含一次性凭据，请勿分享或截图。
          </small>
        </>
      )}
      {message && <p role="status">{message}</p>}
    </div>
  );
}
function AgentRemoval({ d }) {
  const [cmd, setCmd] = use(""),
    [message, setMessage] = use(""),
    [busy, setBusy] = use(false);
  async function choose(platform) {
    setBusy(true);
    setMessage("");
    setCmd("");
    try {
      const result = await api("uninstall", { id: d.uid, ip: d.ip, platform });
      setCmd(result.command);
    } catch (e) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="card agentCommand">
      <b>卸载采集客户端 · {d.ip}</b>
      <p>
        在目标机器上手动执行。停止采集，移除对应启动项、程序和本地凭据。保留设备及历史记录。
      </p>
      <div className="actions">
        <button disabled={busy} onClick={() => choose("windows")}>
          Windows · PowerShell
        </button>
        <button disabled={busy} onClick={() => choose("linux")}>
          Linux · Bash
        </button>
      </div>
      {cmd && (
        <>
          <textarea
            aria-label="专属卸载命令"
            readOnly
            rows={4}
            value={cmd}
            spellCheck={false}
            onFocus={(e) => e.target.select()}
          />
          <div className="actions">
            <button
              className="primary"
              onClick={async (e) => {
                const area = e.currentTarget
                  .closest(".agentCommand")
                  .querySelector("textarea");
                try {
                  await navigator.clipboard.writeText(cmd);
                  setMessage("卸载命令已复制。");
                } catch {
                  area.focus();
                  area.select();
                  setMessage("请按 Ctrl+C 复制已选中的卸载命令。");
                }
              }}
            >
              复制卸载命令
            </button>
          </div>
        </>
      )}
      <small>
        Windows 请用安装时的用户运行，Linux 需要 root 或
        sudo。卸载完成后可在下方解除配对，撤销上报权限。
      </small>
      {message && <p role="status">{message}</p>}
    </div>
  );
}
function HostReport({ d }) {
  const [removeMode, setRemoveMode] = use(false);
  const report = reports[d.uid],
    s = report?.sample;
  const fresh = s && !offline && Date.now() / 1000 - s.at < 100;
  const [busy, set] = use(false);
  async function unpair() {
    if (!confirm("解除配对后原客户端将无法上报。继续？")) return;
    set(true);
    try {
      await api("pair", { id: d.uid, ip: d.ip, remove: true });
      reports = (await api("init")).runtime.reports || {};
      render();
    } finally {
      set(false);
    }
  }
  if (!report && !admin) return null;
  return (
    <>
      {admin && (
        <details className="agentSetup">
          <summary>主机主动上报 · 一键安装 / 卸载</summary>
          <div className="actions agentTabs">
            <button
              aria-pressed={!removeMode}
              className={!removeMode ? "primary" : ""}
              onClick={() => setRemoveMode(false)}
            >
              安装客户端
            </button>
            <button
              aria-pressed={removeMode}
              className={removeMode ? "primary" : ""}
              onClick={() => setRemoveMode(true)}
            >
              卸载客户端
            </button>
          </div>
          {removeMode ? (
            <AgentRemoval d={d} />
          ) : (
            <AgentCommand
              d={d}
              key={d.uid + d.ip + Boolean(report)}
              paired={!!report}
            />
          )}
          {report && (
            <button disabled={busy} onClick={unpair}>
              解除配对
            </button>
          )}
        </details>
      )}
      {report && (
        <div className="card hostBlock">
          <div className="blockTitle">
            <h3>主机上报</h3>
            <span>{fresh ? "正常" : s ? "数据过期" : "等待首次上报"}</span>
            {s && (
              <button
                onClick={() =>
                  openPage("历史监控", { id: d.uid + "/@host", metric: "cpu" })
                }
              >
                主机历史
              </button>
            )}
          </div>
          {s && (
            <>
              <p>
                {s.model} {s.version}　·　{clock(s.at)}
              </p>
              {fresh && (
                <>
                  <div className="deviceMetrics">
                    <div>
                      <span>CPU 使用率</span>
                      <b>{display("cpu", s.cpu)}%</b>
                    </div>
                    <div>
                      <span>内存使用率</span>
                      <b>{display("memory", s.memory)}%</b>
                    </div>
                    <div>
                      <span>接收</span>
                      <b>{fmtRate(s.rx)}</b>
                    </div>
                    <div>
                      <span>发送</span>
                      <b>{fmtRate(s.tx)}</b>
                    </div>
                  </div>
                  {s.drives?.length > 0 && <h4>磁盘使用率</h4>}
                  {s.raid?.map((a) => (
                    <p key={a.name}>
                      {a.name} · {a.level} ·{" "}
                      {a.degraded
                        ? "降级，缺少 " + a.degraded + " 块盘"
                        : "无缺失盘"}
                    </p>
                  ))}
                  {s.drives?.map((x) => (
                    <div className="lightLevel" key={x.name}>
                      <b>{x.name}</b>
                      <meter min="0" max="100" value={x.percent} />
                      <span>{x.percent.toFixed(1)}%</span>
                    </div>
                  ))}
                </>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
function PortReview({ d, name }) {
  let [summary, set] = use(null);
  useEffect(() => {
    let active = true;
    api("history", { id: d.uid + "/" + name, days: 1 }).then((h) => {
      if (active) set(portChanges(h.series || []));
    });
    return () => {
      active = false;
    };
  }, [d.uid, name, Math.floor(Date.now() / 60000)]);
  if (!summary) return null;
  const { changes, totals } = summary;
  if (!changes.length && !Object.keys(totals).length) return null;
  return (
    <details
      open={changes.length > 0 || Object.values(totals).some((v) => v > 0)}
    >
      <summary>端口变化 · {changes.length} 次</summary>
      <small>过去 24 小时内最近 720 次采样，计数器归零不计为新增。</small>
      <Summary
        o={{
          新增接收错误: totals.errorsIn,
          新增发送错误: totals.errorsOut,
          新增接收丢弃: totals.drops,
        }}
      />
      {!!changes.length && <Table rows={changes} />}
    </details>
  );
}
function eventTarget(r) {
  let d = data.find((x) => x.uid === r.id || r.id?.startsWith(x.uid + "/"));
  if (!d) return null;
  let name = eventPort(r, d, stats(d).ports);
  return { d, name };
}
function EventLink({ row }) {
  let target = eventTarget(row);
  if (!target) return null;
  let { d, name } = target;
  return (
    <button
      onClick={() =>
        name ? openPage("端口诊断", { d, name }) : openPage("设备详情", d)
      }
    >
      {name ? "查看端口" : "查看设备"}
    </button>
  );
}
function updateGuest(d, key, changes) {
  if (!admin || find(d.id) !== d) return;
  let records = d.guests || [];
  const existing = records.find((g) => g.key === key);
  d.guests = records.filter((g) => g.key !== key);
  if (changes)
    d.guests.push({
      ...existing,
      ...changes,
      key,
      vmid: stats(d).vms?.find((a) => a.key === key)?.vmid || existing?.vmid,
    });
  else if (d.vmPositions) delete d.vmPositions[key];
  auto = true;
  persist();
}
function VmDashboard({ d }) {
  const [q, setQ] = use(""),
    [sort, pick] = use("默认");
  const r = vmLive(d),
    list = guests(d, r);
  const shown = vmPlan.summaries.get(d.id)?.shown || [];
  const visible = new Set(shown.map((x) => x.key));
  let rows = list.filter((v) =>
    [v.name, v.ip, v.os, v.mac, networkName(v)]
      .join(" ")
      .toLowerCase()
      .includes(q.toLowerCase()),
  );
  if (sort === "名称")
    rows.sort((a, b) =>
      a.name.localeCompare(b.name, "zh-CN", { numeric: true }),
    );
  if (sort === "状态") rows.sort((a, b) => a.status.localeCompare(b.status));
  if (sort === "CPU" || sort === "内存") {
    let key = sort === "CPU" ? "overallCpuUsage" : "hostMemoryUsage";
    rows.sort((a, b) => +(b[key] || 0) - +(a[key] || 0));
  }
  const running = list.filter((x) => x.powerState === "poweredOn").length;
  return (
    <div className="card vmDashboard">
      <div className="actions">
        <h3>虚拟机 · {list.length}</h3>
        {d.driver === "esxi-host" && (
          <small>{r.vmStale ? "清单已过期" : running + " 台运行中"}</small>
        )}
        {admin && (
          <button
            className="primary"
            onClick={() => openPage("添加虚拟机", { d })}
          >
            ＋ 添加虚拟机
          </button>
        )}
        {admin && d.driver === "ping" && (
          <button
            onClick={() =>
              openPage("接入监测", { d, selected: { driver: "esxi-host" } })
            }
          >
            连接 ESXi
          </button>
        )}
      </div>
      {d.driver === "esxi-host" && (
        <>
          <Summary
            o={{
              version: r.version,
              "CPU %": r.cpu,
              "内存 %": r.memory,
              error: r.error,
            }}
          />
          {r.vmStale && <p>采集失败，显示上次清单。</p>}
        </>
      )}
      {!list.length && (
        <p>
          {d.driver === "esxi-host"
            ? "尚未取得虚拟机清单，请核对只读权限和采集状态。"
            : "可直接手动添加，或连接宿主机自动同步。手动添加无需账号。"}
        </p>
      )}
      {admin && (
        <div className="actions vmOptions">
          <label>
            首页展示
            <select
              value={d.vmLimit ?? 4}
              onChange={(e) => {
                d.vmLimit = +e.target.value;
                vmExpanded.delete(d.uid);
                vmCollapsed.delete(d.uid);
                auto = true;
                persist();
              }}
            >
              {[0, 1, 2, 4, 6, -1].map((n) => (
                <option key={n} value={n}>
                  {n === -1 ? "全部" : n + " 台"}
                </option>
              ))}
            </select>
          </label>
          {list.length > 0 && (
            <small>置顶优先，隐藏的虚拟机仍可在虚拟视图中查看。</small>
          )}
        </div>
      )}
      {!!list.length && (
        <>
          <div className="actions">
            <input
              placeholder="搜索名称、地址、端口组"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <select
              aria-label="虚拟机排序"
              value={sort}
              onChange={(e) => pick(e.target.value)}
            >
              {["默认", "名称", "状态", "CPU", "内存"].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </div>
          <div className="scroll">
            <table className="vmList">
              <thead>
                <tr>
                  {[
                    "虚拟机",
                    "状态",
                    "IP",
                    "CPU MHz",
                    "内存 MB",
                    "端口组",
                    ...(admin ? ["首页"] : []),
                  ].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((v) => (
                  <tr key={v.key}>
                    <td>
                      <button
                        className="vmName"
                        onClick={() => openPage("虚拟机详情", { d, v })}
                      >
                        {v.name}
                      </button>
                    </td>
                    <td>{v.status}</td>
                    <td>
                      {accessURL(v) ? (
                        <a href={accessURL(v)} target="_blank" rel="noreferrer">
                          {v.ip || "访问"}
                        </a>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td>{v.overallCpuUsage ?? "—"}</td>
                    <td>{v.hostMemoryUsage ?? "—"}</td>
                    <td title={networkName(v)}>{v.network || "—"}</td>
                    {admin && (
                      <td>
                        <select
                          aria-label={v.name + " 首页"}
                          value={v.hidden ? "hidden" : v.pin ? "pin" : "normal"}
                          onChange={(e) =>
                            updateGuest(d, v.key, {
                              pin: e.target.value === "pin",
                              hidden: e.target.value === "hidden",
                            })
                          }
                        >
                          <option value="normal">默认</option>
                          <option value="pin">置顶</option>
                          <option value="hidden">隐藏</option>
                        </select>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {viewMode === "混合" && <small>当前画布展示 {visible.size} 台</small>}
        </>
      )}
    </div>
  );
}
function DetailHeader({ title, name, status, tone, children }) {
  return (
    <>
      <div className="head">
        <div className="deviceHeading">
          <span>{title}</span>
          <h2>{name}</h2>
        </div>
        <b className="deviceState" style={{ color: tone }}>
          {status}
        </b>
        <button onClick={close}>关闭 ×</button>
      </div>
      <div className="actions deviceTools">{children}</div>
    </>
  );
}
function VmDetail({ d, v }) {
  const current = guests(d, vmLive(d)).find((x) => x.key === v.key) || v;
  let url = accessURL(current);
  return (
    <>
      <DetailHeader
        title="虚拟机详情"
        name={current.name}
        status={current.status}
      >
        <button onClick={() => openPage("设备详情", d)}>{d.name}</button>
        {url && (
          <a href={url} target="_blank" rel="noreferrer">
            {current.ip || "访问"}
          </a>
        )}
        {admin && (
          <button onClick={() => openPage("编辑虚拟机", { d, v: current })}>
            编辑
          </button>
        )}
        {current.monitor && (
          <button
            onClick={() =>
              openPage("历史监控", { id: d.uid + "/vm/" + v.key, metric: "ms" })
            }
          >
            Ping 历史
          </button>
        )}
        {admin && d.vmPositions?.[v.key] && (
          <button
            onClick={() => {
              delete d.vmPositions[v.key];
              auto = true;
              persist();
              close();
            }}
          >
            恢复自动位置
          </button>
        )}
      </DetailHeader>
      <div className="card">
        <h3>虚拟机信息</h3>
        <Summary
          o={{
            来源: current.vmid ? "ESXi" : "手动",
            电源: powerText[current.powerState],
            系统: current.os,
            IP: current.ip,
            地址来源: current.ipSource,
            MAC: current.mac,
            虚拟网络: networkName(current),
            Tools: current.toolsRunningStatus,
            vCPU: current.numCPU,
            "CPU MHz": current.overallCpuUsage,
            "内存 MB": current.hostMemoryUsage,
            "分配内存 MB": current.memoryMB,
            "已用存储 GiB":
              current.committed != null ? +current.committed / (1 << 30) : null,
            ms: current.check.ms,
            loss: current.check.loss,
            标识: current.vmid,
          }}
        />
      </div>
      {current.nics?.length > 0 && (
        <div className="card">
          <h3>虚拟网卡</h3>
          <Table rows={current.nics} />
        </div>
      )}
      {admin && current.config.manual && (
        <button
          onClick={() => {
            if (confirm("移除这条手工记录？宿主机上的虚拟机不受影响。")) {
              updateGuest(d, current.key, null);
              openPage("设备详情", d);
            }
          }}
        >
          移除手工记录
        </button>
      )}
    </>
  );
}
function VmForm({ d, v }) {
  let c = v?.config || {},
    manual = !v || c.manual;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        let m = fields(e);
        for (let k in m) m[k] = m[k].trim();
        if (manual && !m.name) return toast("请填写名称");
        if (m.ip && !privateIP(m.ip)) return toast("填写内网 IPv4 地址");
        if (m.url && !accessURL(m))
          return toast("请使用 HTTP 或 HTTPS 管理地址");
        if (m.mac && !mac(m.mac)) return toast("MAC 地址无效");
        if (m.mac) m.mac = mac(m.mac);
        const others = guests(d, vmLive(d)).filter((x) => x.key !== v?.key);
        if (
          others.some(
            (x) =>
              (m.mac &&
                (mac(x.mac) === m.mac ||
                  x.nics?.some((n) => mac(n.mac) === m.mac))) ||
              (m.ip && x.ip === m.ip),
          )
        )
          return toast("此地址已在该宿主机中，请编辑已有虚拟机");
        let cfg = {
          ...m,
          manual: !!manual,
          monitor: !!m.monitor,
          pin: m.visibility === "pin",
          hidden: m.visibility === "hidden",
        };
        delete cfg.visibility;
        updateGuest(d, v?.key || uid(), cfg);
        openPage("设备详情", d);
      }}
    >
      <p>宿主机 · {d.name}</p>
      <Field
        name="name"
        label={manual ? "虚拟机名称" : "显示名称（留空跟随 ESXi）"}
        required={manual}
        v={c.name}
        hint={v?.name}
      />
      <div className="two">
        <Field name="ip" label="IP 地址" v={c.ip} hint={v?.ip || "可留空"} />
        <Field
          name="os"
          label="系统 / 服务"
          v={c.os}
          hint={v?.os || "Debian、Docker、HA…"}
        />
      </div>
      <Field
        name="url"
        label="管理网址"
        v={c.url}
        hint="留空时点击 IP 使用 HTTP"
      />
      <Field
        name="visibility"
        label="首页显示"
        v={c.pin ? "pin" : c.hidden ? "hidden" : "normal"}
        list={[
          ["normal", "默认"],
          ["pin", "置顶"],
          ["hidden", "隐藏"],
        ]}
      />
      {check("monitor", "独立 Ping 监测", v ? c.monitor : true)}
      <details open={!!c.mac || !!c.network}>
        <summary>网络与自动匹配</summary>
        {manual && (
          <Field
            name="mac"
            label="MAC 地址"
            v={c.mac}
            hint="用于匹配自动发现的虚拟机"
          />
        )}
        <Field
          name="vSwitch"
          label="虚拟交换机"
          v={c.vSwitch}
          hint={v?.vSwitch}
        />
        <div className="two">
          <Field
            name="network"
            label="端口组"
            v={c.network}
            hint={v?.network}
          />
          <Field name="vlan" label="VLAN" v={c.vlan} hint={v?.vlan} />
        </div>
      </details>
      <div className="actions">
        <button className="primary">保存</button>
        <button type="button" onClick={() => openPage("设备详情", d)}>
          取消
        </button>
      </div>
    </form>
  );
}
function Detail({ d, initialPort = "" }) {
  const groups = groupsFor(d);
  const passive = d.driver === "unmanaged";
  let r = stats(d),
    ports = detailPorts(r);
  let [sel, set] = use(initialPort);
  let dest = accessURL(d);
  const connected = edges.filter((e) => e.to === d.id || e.from === d.id);
  return (
    <>
      <DetailHeader
        title={initialPort ? "端口诊断" : "设备详情"}
        name={d.name}
        status={state(d)}
        tone={statusColor(state(d), lights[state(d)])}
      >
        {dest && (
          <a href={dest} target="_blank" rel="noreferrer">
            {d.ip || "管理页"}
          </a>
        )}
        {!passive && (
          <button onClick={() => openPage("历史监控", d.uid)}>历史</button>
        )}
        {admin && (
          <>
            <button onClick={() => openPage("编辑设备", d)}>编辑</button>
            {!isHost(d) &&
              d.driver === "ping" &&
              d.ip &&
              integrationOptions[d.type] && (
                <button onClick={() => openPage("接入监测", { d })}>
                  接入监测
                </button>
              )}
            <button onClick={() => openPage("添加设备", { parent: d.id })}>
              ＋ 下级
            </button>
          </>
        )}
      </DetailHeader>
      <Coverage d={d} r={r} />
      {!isHost(d) && d.ip && hostTypes.includes(d.type) && <HostReport d={d} />}
      {isHost(d) && <VmDashboard d={d} />}
      {!passive && groups.length > 0 && (
        <Faceplate d={d} groups={groups} sel={sel} set={set} />
      )}
      {!passive && <Branch d={d} />}
      <LightLevels d={d} r={r} sel={sel} />
      <LinkHealth device={d} />
      {sel && r.ports?.[sel]?.peakMbps > 0 && (
        <p>历史最高协商速率 · {r.ports[sel].peakMbps} Mbps</p>
      )}
      {sel && <PortReview key={sel} d={d} name={sel} />}
      {sel && <PortClients d={d} name={sel} />}
      {passive ? (
        <>
          <p>
            {d.zone} {d.note}
          </p>
          <PassiveDetail d={d} />
        </>
      ) : (
        <details>
          <summary>设备信息</summary>
          {(d.zone || d.note) && (
            <p>
              {d.zone} {d.note}
            </p>
          )}
          <Summary o={r} />
        </details>
      )}
      {admin && !passive && !d.ip && (
        <button className="primary" onClick={() => openPage("发现设备", d)}>
          从发现列表绑定设备
        </button>
      )}
      {d.type === "光猫" &&
        edges
          .filter((e) => e.from === d.id && e.b)
          .map((e) => (
            <div className="card" key={e.uid}>
              <b>
                {find(e.to).name} · {e.b}
              </b>
              <Summary
                o={{
                  链路:
                    portOf(e).up == null
                      ? "未知"
                      : portOf(e).up
                        ? "已连接"
                        : "断开",
                  rate: portOf(e).rate,
                  rx: portOf(e).rx,
                  tx: portOf(e).tx,
                }}
              />
              <p>路由器侧接口数据。光猫线路指标取决于本机采集方式。</p>
              <button onClick={() => openPage("出口监测")}>查看出口</button>
            </div>
          ))}
      {!passive && ports.length > 0 && (
        <>
          {sel && r.ports[sel] && (
            <details key={sel}>
              <summary>接口详情 · {sel}</summary>
              <Summary o={r.ports[sel]} />
              <button onClick={() => openPage("历史监控", d.uid + "/" + sel)}>
                接口历史
              </button>
            </details>
          )}
          <details open={!groups.length}>
            <summary>全部接口 · {ports.length}</summary>
            <Table
              rows={ports.sort((a, b) =>
                a.name.localeCompare(b.name, "en", { numeric: true }),
              )}
              cols={["name", "up", "rate", "rx", "tx", "errorsIn", "errorsOut"]}
              click={(p) => set(p.name)}
            />
          </details>
        </>
      )}
      {connected.length > 0 && (
        <div className="card linkRows">
          <div className="blockTitle">
            <h3>相连线路</h3>
            <span>{connected.length} 条</span>
          </div>
          {connected.map((e) => {
            const upstream = e.to === d.id,
              peer = find(upstream ? e.from : e.to);
            return (
              <button
                className="linkRow"
                key={e.uid}
                onClick={() => openPage("线路", e)}
              >
                <span>{e.aux ? "冗余" : upstream ? "上联" : "下联"}</span>
                <b>{peer.name}</b>
                <span>{upstream ? e.b || e.a : e.a || e.b}</span>
                <b>{speedOf(e) || "未知"}</b>
                <span aria-hidden="true">›</span>
              </button>
            );
          })}
        </div>
      )}
      {Object.entries(categories).map(([k, l]) =>
        !(k === "vms" && isHost(d)) && r[k] && Object.keys(r[k]).length ? (
          <details key={k}>
            <summary>
              {l} · {Object.keys(r[k]).length}
            </summary>
            <Table rows={r[k]} />
          </details>
        ) : null,
      )}
      <details>
        <summary>快捷工具与附加服务</summary>
        <div className="actions">
          {d.ip && (
            <>
              <a href={"ssh://" + d.ip}>SSH</a>
              <a href={"winbox://" + d.ip}>WinBox</a>
              <a href={"smb://" + d.ip}>SMB</a>
              <button
                onClick={() =>
                  download("device.rdp", "full address:s:" + d.ip + "\r\n")
                }
              >
                RDP
              </button>
            </>
          )}
          {admin && d.mac && (
            <button
              onClick={async () =>
                toast(
                  (await api("wol", { mac: d.mac }))
                    ? "已发送唤醒报文"
                    : "发送失败",
                )
              }
            >
              唤醒
            </button>
          )}
          {(d.links || []).map((l, i) =>
            accessURL({ ip: "", url: l.url }) ? (
              <a key={i} target="_blank" rel="noreferrer" href={l.url}>
                {l.name}
              </a>
            ) : null,
          )}
        </div>
      </details>
    </>
  );
}
const trafficSize = (v) =>
  v == null
    ? "—"
    : v >= 1e9
      ? (v / 1e9).toFixed(2) + " GB"
      : (v / 1e6).toFixed(2) + " MB";
function Wans() {
  let list = data.flatMap((d) =>
    detailPorts(stats(d))
      .filter((p) => p.wan)
      .map((p) => ({ ...p, device: d })),
  );
  return (
    <>
      {!list.length && <p>尚未读取出口，请在路由设备中配置多 WAN。</p>}
      <div className="wan">
        {list.map((p) => (
          <div key={p.device.uid + p.name} className="card">
            <h3>
              {p.provider || p.name} · {p.up ? "已连接" : "未连接"}
            </h3>
            <WanHealth p={p} />
            {admin && isRouterOS(p.device) && <SiteForm p={p} />}
            <strong>{fmtRate(p.rx)} ↓</strong>　{fmtRate(p.tx)} ↑
            <Summary
              o={{
                name: p.name,
                parent: p.parent,
                address: p.address,
                target: p.target,
                ms: p.ms,
                loss: p.loss,
                jitter: p.jitter,
                rate: stats(p.device).ports?.[p.parent]?.rate,
                "今日 ↓ / ↑":
                  trafficSize(p.dayIn) + " / " + trafficSize(p.dayOut),
                "本月 ↓ / ↑":
                  trafficSize(p.monthIn) + " / " + trafficSize(p.monthOut),
                域名: p.domain,
                DNS: p.dnsTest,
                站点探测: p.siteICMP,
                HTTPS: p.httpsResult,
                提示: p.probeError,
              }}
            />
            <button
              onClick={() => openPage("历史监控", p.device.uid + "/" + p.name)}
            >
              质量与流量历史
            </button>
          </div>
        ))}
      </div>
      <p>
        抖动按相邻采样平均延迟之差的绝对值计算。可用率排除无探测结果的样本。ICMP
        绑定出口，域名解析使用路由器 DNS。HTTPS
        绑定源地址，实际路径由策略路由决定。
      </p>
    </>
  );
}
function Discovery({ target }) {
  let [q, set] = use(""),
    [filter, choose] = use("近期记录"),
    [feedback, feedbackSet] = use({});
  let map = new Map();
  let names = {
    neighbors: "LLDP 邻居",
    leases: "DHCP 租约",
    arp: "ARP",
    aps: "无线 AP",
    wifi: "无线终端",
  };
  for (let d of data) {
    let r = stats(d);
    for (let k of ["arp", "leases", "wifi", "aps", "neighbors"])
      for (let p of Object.values(r[k] || {})) {
        let ip = p["active-address"] || p.address4 || p.address || p.ip;
        if (!ip || !privateIP(ip)) continue;
        let mac = p["mac-address"] || p.mac || "",
          item = map.get(ip) || {};
        let matches = data
          .filter((t) => t.type === "交换机")
          .flatMap((t) =>
            (stats(t).fdb || [])
              .filter(
                (v) =>
                  mac && v["mac-address"]?.toLowerCase() === mac.toLowerCase(),
              )
              .map((v) => [t.id, v["on-interface"]]),
          );
        let [parent, port] =
          k === "neighbors"
            ? [d.id, p.interface?.split(",")[0]]
            : matches.length === 1
              ? matches[0]
              : ["", null];
        map.set(ip, {
          ...item,
          ip,
          mac: mac || item.mac,
          macs: [
            ...new Set(
              [...(item.macs || []), mac.toLowerCase()].filter(Boolean),
            ),
          ],
          sources: [...new Set([...(item.sources || []), k])],
          arp: k === "arp" ? p.status : item.arp,
          lastSeen: k === "leases" ? p["last-seen"] : item.lastSeen,
          via: k === "arp" ? p.interface : item.via,
          lease: k === "leases" ? p.status : item.lease,
          router: isRouterOS(d) ? d.uid : item.router,
          name: p.identity || p["host-name"] || p.name || item.name || ip,
          source: k,
          parent,
          port,
          peer: p["interface-name"],
          model: p["system-description"] || "",
          known: data.find((t) => t.ip === ip),
          type:
            k === "aps"
              ? "AP"
              : p["system-description"]?.includes("Switch")
                ? "交换机"
                : "其他",
        });
      }
  }
  const recent = (c) =>
    c.lease === "bound" ||
    ["reachable", "delay", "probe"].includes(c.arp) ||
    c.sources.some((k) => ["wifi", "neighbors", "aps"].includes(k));
  let rows = [...map.values()]
    .sort(
      (a, b) =>
        Number(recent(b)) - Number(recent(a)) ||
        a.ip.localeCompare(b.ip, "en", { numeric: true }),
    )
    .filter(
      (c) =>
        (filter === "全部" ||
          (filter === "近期记录" && recent(c)) ||
          (filter === "历史租约" && c.lease && !recent(c)) ||
          (filter === "待确认" && !c.known) ||
          (filter === "多 MAC" && c.macs.length > 1) ||
          c.sources.includes(filter)) &&
        [c.name, c.ip, ...c.macs, c.via, c.port]
          .join()
          .toLowerCase()
          .includes(q.toLowerCase()),
    );
  return (
    <>
      <div className="two">
        <input
          value={q}
          onChange={(e) => set(e.target.value)}
          placeholder="搜索名称、IP 或 MAC"
        />
        <select value={filter} onChange={(e) => choose(e.target.value)}>
          {[
            "近期记录",
            "全部",
            "待确认",
            "历史租约",
            "多 MAC",
            ...Object.keys(names),
          ].map((v) => (
            <option key={v} value={v}>
              {names[v] || v}
            </option>
          ))}
        </select>
      </div>
      {target && <h3>绑定至 {target.name} · 保留原有连线和位置</h3>}
      <p>
        {rows.length} / {map.size} 个地址 · 近期记录包含已绑定租约、活动 ARP
        和设备邻居。实际在线状态以探测为准。
      </p>
      {rows.map((c) => (
        <div className="row" key={c.ip}>
          <div>
            <b>{c.name}</b>
            <p>
              {c.ip}　{c.macs.join(" / ")}
              {"　"}
              {c.sources.map((k) => names[k]).join(" · ")}{" "}
              {c.macs.length > 1 && (
                <b className="reviewWarning">多 MAC 待核对</b>
              )}
            </p>
            <small>
              {find(c.parent)?.name || "上联待确认"} {c.port} {c.peer}　
              {c.lease} {c.arp} {c.via}{" "}
              {c.lastSeen && " · DHCP 上次出现 " + c.lastSeen + " 前"}
            </small>
          </div>
          <div className="actions">
            {admin && !c.known && (
              <button
                disabled={feedback[c.ip] === "探测中"}
                onClick={async () => {
                  feedbackSet((t) => ({ ...t, [c.ip]: "探测中" }));
                  try {
                    let v = await api("test", {
                      ip: c.ip,
                      driver: "ping",
                      probeFrom: c.router || "",
                    });
                    feedbackSet((t) => ({
                      ...t,
                      [c.ip]:
                        v.status === "在线" || v.status === "异常"
                          ? v.status + " " + v.ms.toFixed(1) + "ms"
                          : v.status,
                    }));
                  } catch {
                    feedbackSet((t) => ({ ...t, [c.ip]: "探测失败" }));
                  }
                }}
              >
                {feedback[c.ip] || (c.router ? "ROS Ping" : "Ping")}
              </button>
            )}
            {target && !c.known && admin ? (
              <button
                disabled={c.macs.length > 1}
                onClick={() => {
                  if (
                    !confirm(
                      "将 " +
                        c.ip +
                        " 绑定到 " +
                        target.name +
                        " 并启用 Ping？",
                    )
                  )
                    return;
                  Object.assign(target, {
                    ip: c.ip,
                    mac: c.mac || "",
                    driver: "ping",
                    profile: "",
                    probeFrom: c.router || "",
                    note:
                      (target.note ? target.note + " · " : "") +
                      "来自 " +
                      c.sources.map((k) => names[k]).join(" / ") +
                      "，端口待核对",
                  });
                  persist();
                  openPage("设备详情", target);
                }}
              >
                绑定
              </button>
            ) : c.known ? (
              <button onClick={() => openPage("设备详情", c.known)}>
                查看
              </button>
            ) : (
              admin && (
                <button
                  onClick={() =>
                    openPage("添加设备", {
                      name: c.name,
                      probeFrom: c.router,
                      ip: c.ip,
                      mac: c.mac,
                      type: c.type,
                      parent: c.parent,
                      a: c.port,
                      b: c.peer,
                      note: c.model,
                    })
                  }
                >
                  确认添加
                </button>
              )
            )}
          </div>
        </div>
      ))}
    </>
  );
}
function ClientView() {
  let { issues, clients, suggestions } = inventory(data, edges, (d) =>
    state(d) === "数据过期" ? {} : stats(d),
  );
  return (
    <>
      {issues.length > 0 && (
        <div className="card">
          <b>地址待核对 · {issues.length}</b>
          <Table rows={issues} />
          <small>配置重复和多 MAC 记录均需核实，不会自动改地址。</small>
        </div>
      )}
      {suggestions.length > 0 && (
        <div className="card">
          <b>接线建议 · {suggestions.length}</b>
          {suggestions.map(({ d, p, edge, previous }) => (
            <div className="row" key={d.uid}>
              <div>
                {d.name} ← {p.d.name} · {previous ? previous + " → " : ""}
                {p.port}
                <p>
                  {p.type} · {p.c?.MAC || p.ip}{" "}
                  {p.type === "FDB" ? " · 可能经过非网管设备" : ""}
                </p>
              </div>
              {admin && (
                <button
                  onClick={() =>
                    openPage("线路", {
                      ...(edge || { from: p.d.id, to: d.id, medium: "网线" }),
                      a: p.port,
                      b: edge?.b || p.remote || "",
                      suggested: true,
                    })
                  }
                >
                  核对接线
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <details>
        <summary>终端与接入位置 · {clients.length}</summary>
        <p>
          汇总 ARP、有效租约、邻居、无线和 MAC
          表。学习端口代表路径，不能保证直连或当前在线。
        </p>
        <Table
          rows={clients}
          cols={[
            "终端",
            "IP",
            "MAC",
            "接入",
            "位置",
            "AP",
            "SSID",
            "信号",
            "信道",
          ]}
        />
      </details>
    </>
  );
}
function PortClients({ d, name }) {
  let list = inventory(data, edges, stats).onPort(d, name);
  return list.length ? (
    <div className="card">
      <b>
        {name} · {list.length} 条学习记录
      </b>
      <Table rows={list} />
      <small>包含经此端口转发的设备。速率和流量为整个端口的值。</small>
    </div>
  ) : (
    <p>此端口暂未取得终端记录</p>
  );
}
function LightLevels({ d, r, sel }) {
  let rows = Object.values(r.optics || {}).filter((x) =>
    sel ? x.name === sel : x.rxDbm != null || x.txDbm != null,
  );
  let pair = (label, value) =>
    Number.isFinite(value) ? (
      <div className="lightLevel">
        <b>{label}</b>
        <meter min="-40" max="10" value={value} />
        <span>{value.toFixed(2)} dBm</span>
      </div>
    ) : null;
  if (!rows.length && r.rxDbm == null && r.txDbm == null && !r.lineState)
    return null;
  return (
    <div className="card">
      <b>
        {rows.length ? "模块诊断" : "光功率"} {r.lineState}
      </b>
      {pair("接收", Number(r.rxDbm ?? NaN))}
      {pair("发送", Number(r.txDbm ?? NaN))}
      {rows.map((x) => (
        <div key={x.index}>
          <p>
            {[
              x.name || x.index,
              x.vendor,
              x.part,
              x.wavelength ? x.wavelength + " nm" : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {x.ddm === false && (
            <p>
              {/copper/i.test(x.reach || "") ? "Copper Pigtail · " : ""}不支持
              DDM，无光功率数据
            </p>
          )}
          {x.ddm !== false && (
            <div className="actions">
              {x.moduleTemp != null && <span>{x.moduleTemp} ℃</span>}
              {x.voltageMV != null && (
                <span>{(x.voltageMV / 1000).toFixed(3)} V</span>
              )}
              {x.biasMA != null && <span>{x.biasMA} mA</span>}
              {x.powerUnit && (
                <small>
                  {x.powerUnit}换算{x.verified ? " · 已核对参考值" : ""}
                </small>
              )}
            </div>
          )}
          {pair("接收", x.rxDbm)}
          {pair("发送", x.txDbm)}
          {r.ports?.[x.name] && (x.rxDbm != null || x.txDbm != null) && (
            <button
              onClick={() =>
                openPage("历史监控", {
                  id: d.uid + "/" + x.name,
                  metric: x.rxDbm == null ? "txDbm" : "rxDbm",
                })
              }
            >
              光功率历史
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
function LinkHealth({ device }) {
  const entries = data.flatMap((d) =>
    Object.entries(stats(d).ports || {}).flatMap(([name, p]) => {
      const peer = peerFor(d, name);
      if (
        !p.diagnosis ||
        (device &&
          device !== d &&
          !edges.some(
            (e) => e.from === d.id && e.a === name && e.to === device.id,
          ))
      )
        return [];
      return [
        <div className="card" key={d.uid + name}>
          <b style={{ color: "#d97706" }}>
            ⚠ {peer || d.name} · {name}
          </b>
          <p>{p.diagnosis}</p>
          <button onClick={() => openPage("端口诊断", { d, name })}>
            查看端口
          </button>
        </div>,
      ];
    }),
  );
  return <>{entries}</>;
}
function Diagnostics() {
  let rows = faults(data, edges, stats);
  return rows.length ? (
    <div className="card">
      <b>当前故障定位</b>
      <Table rows={rows} />
    </div>
  ) : null;
}
function SiteForm({ p }) {
  return (
    <details>
      <summary>站点探测设置</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          let x = fields(e),
            d = p.device,
            domain = x.domain.trim();
          if (
            domain &&
            !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,}$/i.test(domain)
          )
            return toast("仅填写域名");
          if (x.httpsCheck && !domain) return toast("请先填写域名");
          let list = d.wan || [],
            item = list.find((w) => w.name === p.name);
          d.wan = [
            ...list.filter((w) => w.name !== p.name),
            { ...item, name: p.name, domain, httpsCheck: !!x.httpsCheck },
          ];
          persist();
          close();
        }}
      >
        <Field
          name="domain"
          label="域名（留空关闭）"
          v={p.domain}
          hint="www.example.org"
        />
        {check("httpsCheck", "校验证书并请求 HTTPS", p.httpsCheck)}
        <button>保存</button>
      </form>
    </details>
  );
}
function WanHealth({ p }) {
  let [values, update] = use(null);
  useEffect(() => {
    let active = true;
    api("wanHealth", { id: p.device.uid + "/" + p.name }).then((h) => {
      if (active) update(h.trend || []);
    });
    return () => {
      active = false;
    };
  }, [p.device.uid, p.name, Math.floor(Date.now() / 60000)]);
  if (!values?.length) return null;
  let samples = values.reduce((a, v) => a + v.samples, 0),
    passed = values.reduce((a, v) => a + v.passed, 0);
  let points = values.filter((v) => v.ms != null),
    peak = Math.max(1, ...points.map((v) => v.ms));
  return (
    <div>
      <p>
        近 24 小时 · 探测可用率{" "}
        {!samples ? "—" : ((100 * passed) / samples).toFixed(2) + "%"}
      </p>
      {points.length > 1 && (
        <svg viewBox="0 0 300 54" style={{ width: "100%", maxHeight: 78 }}>
          <title>延迟趋势 · 峰值 {peak.toFixed(1)} ms</title>
          <polyline
            points={points
              .map((v, i) =>
                [
                  (i * 298) / (points.length - 1) + 1,
                  51 - (v.ms / peak) * 48,
                ].join(","),
              )
              .join(" ")}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="2"
          />
        </svg>
      )}
    </div>
  );
}
function Devices() {
  let [q, set] = use("");
  return (
    <>
      <div className="actions">
        {admin && (
          <button className="primary" onClick={() => openPage("添加设备", {})}>
            ＋ 添加设备
          </button>
        )}
        <button onClick={() => openPage("发现设备")}>自动发现 / IP</button>
        <button onClick={() => openPage("出口监测")}>多 WAN</button>
        <button onClick={() => openPage("网络视图")}>VLAN 与无线</button>
        {admin && (
          <button
            onClick={async () => {
              await api("refresh");
              toast("已触发采集");
            }}
          >
            刷新
          </button>
        )}
      </div>
      <ClientView />
      <input
        placeholder="按设备、IP、分区、型号筛选"
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      {data
        .filter((d) =>
          [d.name, d.ip, d.zone, d.type, stats(d).model]
            .join(" ")
            .toLowerCase()
            .includes(q.toLowerCase()),
        )
        .map((d) => (
          <div
            key={d.id}
            className="row press"
            onClick={() => openPage("设备详情", d)}
          >
            <div>
              <b>{d.name}</b>
              <p>
                {accessURL(d) ? (
                  <a
                    target="_blank"
                    rel="noreferrer"
                    href={accessURL(d)}
                    onClick={(e) => e.stopPropagation()}
                  >
                    {d.ip || "管理页"}
                  </a>
                ) : d.driver === "unmanaged" ? (
                  indirect(d).caption
                ) : (
                  "无管理地址"
                )}{" "}
                · {d.type} ·{" "}
                {d.zone ||
                  (d.driver === "unmanaged" ? "非网管" : d.driver) ||
                  "未监测"}
              </p>
            </div>
            <span style={{ color: statusColor(state(d), lights[state(d)]) }}>
              {state(d)}
            </span>
          </div>
        ))}
    </>
  );
}
function Segments() {
  let [chosen, choose] = use("");
  let list = data.flatMap((d) =>
    (stats(d).subnets || []).map((s) => {
      const r = stats(d),
        v = (r.vlanif || []).find((x) => x.name === s.interface);
      let arp = (r.arp || []).filter(
        (a) => a.interface === s.interface && inside(a.address, s.cidr),
      );
      return {
        ...s,
        name: d.name,
        key: d.uid + "/" + s.cidr + "/" + s.interface,
        vlan: v?.["vlan-id"],
        arp,
      };
    }),
  );
  function inside(addr, cidr) {
    if (!addr) return false;
    let [net, len] = cidr.split("/"),
      ip = (x) => x.split(".").reduce((s, k) => (s << 8) | Number(k), 0);
    return Number(len) === 0 || (ip(addr) ^ ip(net)) >>> (32 - len) === 0;
  }
  let x = list.find((v) => v.key === chosen);
  if (!list.length) return null;
  return (
    <>
      <h3>子网与 VLAN</h3>
      <div className="wan">
        {list.map((s) => (
          <button
            className={"subnet " + (s.key === chosen ? "active" : "")}
            key={s.key}
            onClick={() => choose(s.key === chosen ? "" : s.key)}
          >
            <b>{s.cidr}</b>
            <small>
              {s.name} · {s.vlan ? "VLAN " + s.vlan : s.interface}
            </small>
            <small>
              网关 {s.gateway}　{new Set(s.arp.map((r) => r.address)).size} 条
              ARP
            </small>
          </button>
        ))}
      </div>
      {x && (
        <>
          <h3>{x.interface} · 地址记录</h3>
          <Table
            rows={x.arp.map((a) => ({
              address: a.address,
              MAC: a["mac-address"],
              status: a.status,
              设备: data.find((d) => d.ip === a.address)?.name || "未绑定",
            }))}
          />
        </>
      )}
      <p>点击子网查看对应接口的地址。ARP 数量不等同在线设备数。</p>
    </>
  );
}
function Networks() {
  return (
    <>
      <Segments />
      {[
        "vlanif",
        "vlans",
        "aps",
        "wifi",
        "neighbors",
        "arp",
        "routes",
        "rules",
        "dns",
        "fdb",
      ].map((k) => (
        <details key={k} open={k === "vlans"}>
          <summary>{categories[k]}</summary>
          <Table
            rows={data.flatMap((d) =>
              Object.values(stats(d)[k] || {}).map((p) => ({
                设备: d.name,
                ...p,
              })),
            )}
          />
        </details>
      ))}
    </>
  );
}
function History({ initial }) {
  let [id, pick] = use(
      initial?.id ||
        initial ||
        data.find((d) => d.driver && !["off", "unmanaged"].includes(d.driver))
          ?.uid ||
        "",
    ),
    [days, set] = use(7),
    [h, update] = use(null),
    [metric, select] = use(
      initial?.metric ||
        (data.some(
          (d) => d.uid === id && ["ping", "http", "tcp"].includes(d.driver),
        )
          ? "ms"
          : "rx"),
    );
  useEffect(() => {
    let active = true;
    let get = () =>
      api("history", { id, days }).then((a) => {
        if (active) update(a);
      });
    get();
    let timer = setInterval(get, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, days]);
  let trend = (h?.trend || []).filter((row) => row[metric] != null),
    vals = trend.map((r) => r[metric] ?? 0),
    min = Math.min(0, ...vals),
    max = Math.max(min + 1, ...vals);
  let gb = (v) => (v == null ? "—" : (v / 1e9).toFixed(3) + " GB");
  return (
    <>
      <select
        value={id}
        onChange={(e) => {
          pick(e.target.value);
          update(null);
          select(
            e.target.value.includes("/vm/") ||
              data.some(
                (d) =>
                  d.uid === e.target.value &&
                  ["ping", "http", "tcp"].includes(d.driver),
              )
              ? "ms"
              : "rx",
          );
        }}
      >
        {data
          .filter((d) => d.driver !== "unmanaged")
          .flatMap((d) => [
            <option key={d.uid} value={d.uid}>
              {d.name}
            </option>,
            ...(isHost(d)
              ? guests(d, stats(d))
                  .filter((v) => v.monitor)
                  .map((v) => (
                    <option
                      key={d.uid + "/vm/" + v.key}
                      value={d.uid + "/vm/" + v.key}
                    >
                      {d.name} / {v.name}
                    </option>
                  ))
              : []),
            ...(reports[d.uid]
              ? [
                  <option key={d.uid + "/@host"} value={d.uid + "/@host"}>
                    {d.name} / 主机上报
                  </option>,
                ]
              : []),
            ...detailPorts(stats(d)).map((p) => (
              <option key={d.uid + p.name} value={d.uid + "/" + p.name}>
                {d.name} / {p.name}
              </option>
            )),
          ])}
      </select>
      <div className="two">
        <select value={days} onChange={(e) => set(+e.target.value)}>
          {[1, 7, 30, 90, 365].map((i) => (
            <option key={i} value={i}>
              最近 {i} 天
            </option>
          ))}
        </select>
        <select value={metric} onChange={(e) => select(e.target.value)}>
          {[
            "rx",
            "tx",
            "ms",
            "loss",
            "jitter",
            "availability",
            "rxDbm",
            "txDbm",
            "cpu",
            "memory",
            "temp",
          ].map((k) => (
            <option key={k} value={k}>
              {labels[k]}
            </option>
          ))}
        </select>
      </div>
      {h && !trend.length && <p>所选时间内无此指标的有效采样</p>}
      {trend.length > 0 && (
        <>
          <small>
            最低 {display(metric, Math.min(...vals))} · 最高{" "}
            {display(metric, Math.max(...vals))}
          </small>
          <svg className="chart" viewBox="0 0 600 150">
            <path
              stroke="#2d4661"
              fill="none"
              d="M0 45H600M0 95H600M0 145H600"
            />
            <polyline
              fill="none"
              stroke="#64e4c8"
              strokeWidth="2"
              points={vals
                .map((v, i) =>
                  [
                    (i * 591) / Math.max(vals.length - 1, 1) + 4,
                    145 - ((v - min) / (max - min)) * 137,
                  ].join(","),
                )
                .join(" ")}
            />
            {vals.map((v, i) => (
              <circle
                key={i}
                r="2"
                fill="#64e4c8"
                cx={(i * 591) / Math.max(vals.length - 1, 1) + 4}
                cy={145 - ((v - min) / (max - min)) * 137}
              >
                <title>{clock(trend[i].t) + " · " + display(metric, v)}</title>
              </circle>
            ))}
          </svg>
          <small>
            {clock(trend[0].t)} — {clock(trend.at(-1).t)}
          </small>
        </>
      )}
      <h3>每日统计</h3>
      <Table
        rows={(h?.days || []).map((d) => ({
          day: d.day,
          接收: gb(d.rx),
          发送: gb(d.tx),
          "在线率 %": d.uptime,
          latency: d.latency,
        }))}
      />
      <h3>采样明细</h3>
      <Table
        rows={h?.series || []}
        cols={[
          "t",
          "status",
          "ms",
          "loss",
          "rx",
          "tx",
          "cpu",
          "temp",
          "details",
        ]}
      />
    </>
  );
}
function Daily() {
  const [days, selectDay] = use(0),
    [report, setReport] = use(null),
    [error, setError] = use(false);
  const index = gIndex;
  useEffect(() => {
    let active = true;
    setReport(null);
    setError(false);
    const load = () =>
      api("daily", { index, days })
        .then((r) => {
          if (active) {
            setReport(r);
            setError(false);
          }
        })
        .catch(() => {
          if (active) setError(true);
        });
    load();
    const timer = setInterval(load, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [days, index]);
  return (
    <div className="card">
      <div className="actions">
        <b>网络运行日报</b>
        <select
          aria-label="日报日期"
          value={days}
          onChange={(e) => selectDay(+e.target.value)}
        >
          {Array.from(
            { length: Math.min(90, model.retention || 90) },
            (_, i) => (
              <option key={i} value={i}>
                {i === 0 ? "今天" : i === 1 ? "昨天" : i + " 天前"}
              </option>
            ),
          )}
        </select>
      </div>
      {error ? (
        <p>日报读取失败</p>
      ) : report ? (
        <>
          <p>
            {report.date} · 正常采样占比 <strong>{report.score}</strong> ·{" "}
            {report.events} 条事件
          </p>
          <small>
            按北京时间，统计当前拓扑有效设备样本。异常、离线、采集失败均计入分母，未采样和复核中不计入。
          </small>
          <details>
            <summary>设备明细 · {report.samples} 次采样</summary>
            <Table
              rows={report.rows.map((r) => ({
                设备: r.name,
                样本: r.samples,
                正常率: r.samples
                  ? ((100 * r.ok) / r.samples).toFixed(1) + "%"
                  : "—",
                离线: r.offline ?? 0,
                异常: r.issues ?? 0,
                失败: r.failed ?? 0,
                "平均 ms": r.latency ?? "—",
                事件: r.events,
              }))}
            />
          </details>
        </>
      ) : (
        <p>正在汇总…</p>
      )}
    </div>
  );
}
function Alerts() {
  let [rows, set] = use([]),
    [filter, choose] = use("");
  useEffect(() => {
    let get = () => api("events").then(set);
    get();
    let t = setInterval(get, 15000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <Daily />
      <LinkHealth />
      <Diagnostics />
      <div className="actions">
        {[
          "",
          "端口",
          "终端变化",
          "恢复",
          "上游中断",
          "无线漫游",
          "IP 冲突",
          "新增 DHCP",
        ].map((k) => (
          <button
            key={k}
            className={filter === k ? "primary" : ""}
            onClick={() => choose(k)}
          >
            {k || "全部事件"}
          </button>
        ))}
      </div>
      {filter === "终端变化" && (
        <p>
          接入位置根据同一设备连续两次 MAC
          表判断。至少连续三次且超过三分钟未学习才提示消失，不能据此断定设备离线。
        </p>
      )}
      {rows
        .filter((r) =>
          filter === "端口"
            ? !!eventTarget(r)?.name
            : !filter || r.msg.includes(filter),
        )
        .map((r) => (
          <div className="row" key={r.num}>
            <div>
              <b>{r.msg}</b>
              <p>{clock(r.t)}</p>
              <EventLink row={r} />
            </div>
            {!r.ack && admin ? (
              <button
                onClick={async () => {
                  await api("ack", r);
                  set(await api("events"));
                }}
              >
                确认
              </button>
            ) : (
              <small>{r.ack ? "已确认" : "待处理"}</small>
            )}
          </div>
        ))}
    </>
  );
}
function download(name, b) {
  let a = document.createElement("a");
  a.href =
    typeof b === "string" && b.startsWith("data:")
      ? b
      : URL.createObjectURL(b instanceof Blob ? b : new Blob([b]));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function picture(kind) {
  let f = kind === "png" ? toPng : toSvg;
  let src = await f(stage, {
    width: width,
    height: floorY + 20,
    backgroundColor: getComputedStyle(document.body)
      .getPropertyValue("--bg")
      .trim(),
    style: {
      transform: "none",
      left: "0",
      top: "0",
      position: "relative",
      overflow: "visible",
    },
    filter: (node) => !node.classList?.contains("flow"),
  });
  download("topology." + kind, src);
}
function ThemePicker() {
  return (
    <div className="themePicker" role="group" aria-label="界面主题">
      {themeChoices.map(([id, label]) => (
        <button
          key={id}
          className={"sample-" + id}
          aria-pressed={id === currentTheme()}
          onClick={() => {
            applyTheme(id, true);
            draw();
            render();
          }}
        >
          <svg className="themeSample" aria-hidden="true" viewBox="0 0 96 60">
            <rect width="96" height="60" rx="5" fill="var(--sample)" />
            {id === "radar" && (
              <g stroke="var(--wire)" opacity=".5" fill="none">
                <circle cx="48" cy="33" r="18" />
                <circle cx="48" cy="33" r="24" />
                <path d="M48 33L69 16" />
              </g>
            )}
            {id === "aurora" && (
              <path
                d="M0 47 Q38 -10 96 20"
                fill="none"
                stroke="#66fbed"
                strokeWidth="15"
                opacity=".24"
              />
            )}
            {id === "gold" && (
              <path d="M0 58L60 0H80L20 60Z" fill="#eeb85c" opacity=".12" />
            )}
            <path d="M0 9H96" stroke="var(--border)" opacity=".55" />
            <path
              d="M6 5h14m54 0h5m3 0h7"
              stroke="var(--wire)"
              strokeWidth="2"
            />
            <path
              d={rounded(
                [
                  [26, 34],
                  [48, 34],
                  [48, 21],
                  [72, 21],
                ],
                linkProfile(id).radius,
              )}
              fill="none"
              stroke="var(--wire)"
              strokeWidth="2"
            />
            <path
              d={rounded(
                [
                  [48, 34],
                  [48, 47],
                  [72, 47],
                ],
                linkProfile(id).radius,
              )}
              fill="none"
              stroke="var(--wire)"
              strokeWidth="1.5"
              strokeDasharray="3 2"
            />
            {[
              [7, 26],
              [66, 14],
              [66, 40],
            ].map(([x, y]) => (
              <rect
                key={y}
                x={x}
                y={y}
                width="23"
                height="14"
                rx={
                  id === "light" || id === "radar" ? 1 : id === "aurora" ? 7 : 4
                }
                fill="var(--tile)"
                stroke="var(--border)"
              />
            ))}
          </svg>
          {label}
        </button>
      ))}
    </div>
  );
}
function toolsPage() {
  return (
    <>
      <h3>画布显示</h3>
      <div className="actions">
        <button
          onClick={() => {
            close();
            if (document.fullscreenElement) document.exitFullscreen();
            else document.documentElement.requestFullscreen();
          }}
        >
          {document.fullscreenElement ? "退出全屏" : "全屏"}
        </button>
        {admin && (
          <button
            onClick={() => {
              model.labels = model.labels === false;
              persist();
              render();
            }}
          >
            {model.labels === false ? "显示速率" : "隐藏速率"}
          </button>
        )}
      </div>
      {admin && (
        <>
          <h3>当前拓扑 · {currentMap().name}</h3>
          <div className="actions">
            <button
              onClick={() => {
                let name = prompt("新拓扑名称");
                if (name) {
                  model.maps.push({ name, nodes: [], edges: [] });
                  switchMap(model.maps.length - 1);
                  persist();
                }
              }}
            >
              新建
            </button>
            <button
              onClick={() => {
                let s = prompt("拓扑名称", currentMap().name);
                if (s) {
                  currentMap().name = s;
                  persist();
                }
              }}
            >
              重命名
            </button>
            {model.maps.length > 1 && (
              <button
                onClick={() => {
                  if (confirm("移除当前拓扑？")) {
                    model.maps.splice(gIndex, 1);
                    switchMap(0);
                    persist();
                  }
                }}
              >
                删除
              </button>
            )}
          </div>
        </>
      )}
      <h3>{admin ? "导入与导出" : "导出拓扑"}</h3>
      <div className="actions">
        <button
          onClick={() =>
            download("linkatlas.json", JSON.stringify(model, null, 2))
          }
        >
          全部拓扑 JSON
        </button>
        <button onClick={() => picture("png")}>PNG</button>
        <button onClick={() => picture("svg")}>SVG</button>
      </div>
      {admin && (
        <label>
          导入拓扑备份
          <input
            type="file"
            accept=".json"
            onChange={async (e) => {
              let f = e.target.files[0];
              if (!f) return;
              let m = JSON.parse(await f.text());
              if (
                !Array.isArray(m.maps) ||
                !m.maps.length ||
                m.maps.some(
                  (t) =>
                    !Array.isArray(t.nodes) ||
                    !Array.isArray(t.edges) ||
                    t.nodes.some(
                      (d) =>
                        !Number.isInteger(d.id) ||
                        typeof d.name !== "string" ||
                        !Number.isFinite(d.x) ||
                        d.x % 10 !== 0 ||
                        d.y % 10 !== 9 ||
                        d.x < 20 ||
                        d.y < 149 ||
                        d.x > 50000 ||
                        d.y > 50000 ||
                        (d.ip && !privateIP(d.ip)),
                    ) ||
                    t.edges.some(
                      (l) =>
                        !t.nodes.some((p) => p.id === l.from) ||
                        !t.nodes.some((p) => p.id === l.to),
                    ),
                )
              )
                return toast("无效的 LinkAtlas 备份");
              if (confirm("用导入数据替换全部画布？凭据模板不会被替换。")) {
                model = m;
                switchMap(0);
                persist();
              }
            }}
          />
        </label>
      )}
      {admin && (
        <p>
          编辑模式下拖动图标可连线，拖动卡片移动。空白处框选，按住 Alt
          平移。单击线路设置端口或拐点。滚轮缩放，双击空白处适应屏幕。
        </p>
      )}
    </>
  );
}
function Profile({ p = {} }) {
  const edit = !!p.id;
  const hint = edit ? "留空保留原值" : "";
  let [driver, set] = use(p.driver || "snmp");
  const native = driver === "ros-api" || driver === "ros-api-ssl";
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        let m = fields(e);
        if (m.driver !== "notify" && m.host && !privateIP(m.host))
          return toast("仅允许内网 IP");
        if (!edit && profiles.some((q) => q.id === m.id))
          return toast("同名模板已存在，请使用编辑");
        if (m.port && (!/^\d+$/.test(m.port) || +m.port < 1 || +m.port > 65535))
          return toast("端口范围为 1–65535");
        if (p.target && (m.host !== p.target.ip || m.driver !== p.driver))
          return toast("请保留绑定设备和协议");
        await api("profile", { ...m, edit, selfSigned: !!m.selfSigned });
        profiles = (await api("init")).profiles;
        if (p.target)
          return openPage("接入监测", {
            d: p.target,
            selected: { driver, id: m.id },
          });
        openPage("系统设置", "凭据与通知");
      }}
    >
      {edit ? (
        <>
          <b>
            {p.id} · {driver}
          </b>
          <p>只需填写要修改的密码、令牌或通知地址，留空保留原值。</p>
          <input type="hidden" name="id" value={p.id} />
          <input type="hidden" name="driver" value={driver} />
        </>
      ) : (
        <>
          <Field
            name="id"
            label="模板名"
            v={p.target ? p.target.name + " · " + p.driver : ""}
            required
          />
          <Field
            name="driver"
            label="类型"
            list={
              p.target
                ? modes.filter(([v]) => v === p.driver)
                : [
                    ...modes.filter(
                      ([v]) =>
                        !["off", "unmanaged", "ping", "tcp", "rtsp"].includes(
                          v,
                        ),
                    ),
                    ["notify", "告警通知"],
                  ]
            }
            v={driver}
            onChange={(e) => set(e.target.value)}
          />
        </>
      )}{" "}
      {driver === "notify" ? (
        <>
          <Field
            name="kind"
            v={p.kind}
            label="通道"
            list={[
              "Webhook",
              "Telegram",
              "企业微信",
              "Home Assistant",
              "Email",
            ]}
          />
          <Field
            name="url"
            kind="password"
            hint={hint}
            label="Webhook / 服务地址"
          />
          <Field name="chat" v={p.chat} label="聊天 ID / 收件人" />
          <Field name="host" v={p.host} label="SMTP 主机（STARTTLS）" />
        </>
      ) : (
        <Field
          name="host"
          v={p.host}
          label="绑定设备 IP"
          required={driver !== "snmp"}
          hint={driver === "snmp" ? "留空作为共享模板" : ""}
        />
      )}
      {driver === "snmp" && (
        <>
          <Field
            name="version"
            v={p.version || (edit ? "2c" : "3")}
            label="SNMP 版本"
            list={["3", "2c", "1"]}
          />
          <Field
            name="auth"
            v={p.auth || (edit ? "SHA" : "SHA256")}
            label="认证"
            list={["SHA256", "SHA"]}
          />
          <Field
            name="privacyProtocol"
            v={p.privacyProtocol || "AES128"}
            label="加密协议（SNMPv3）"
            list={["AES128", "AES256", ["AES256C", "AES256C（兼容模式）"]]}
          />
          <Field
            name="privacy"
            hint={hint}
            kind="password"
            label="AES 隐私密码"
          />
        </>
      )}
      <div className="two">
        <Field name="user" v={p.user} label="用户" />
        <Field
          name="password"
          hint={hint}
          label={driver === "snmp" ? "认证密码 / Community" : "密码"}
          kind="password"
        />
        {!native && (
          <Field
            name="scheme"
            v={p.scheme}
            label="协议"
            list={["https", "http"]}
          />
        )}
        <Field
          name="port"
          hint={
            native
              ? driver === "ros-api-ssl"
                ? "默认 8729"
                : "默认 8728"
              : driver === "agent"
                ? "默认 9123"
                : driver === "snmp"
                  ? "默认 161"
                  : ""
          }
          v={p.port}
          label="端口"
          kind="number"
        />
      </div>
      {driver === "ssh" && (
        <Field
          name="fingerprint"
          v={p.fingerprint}
          label="SSH 主机指纹 SHA256:…"
          required
        />
      )}
      {driver === "ros-api-ssl" && (
        <>
          <Field
            name="fingerprint"
            label="服务器证书 SHA-256 指纹"
            hint="留空使用系统信任链"
            v={p.fingerprint}
          />
          <small>
            证书须包含管理 IP。使用自签证书时填写路由器显示的证书指纹。
          </small>
        </>
      )}{" "}
      {!native && (
        <Field name="token" hint={hint} label="API Token" kind="password" />
      )}
      {!native &&
        check("selfSigned", "允许该内网设备使用未受信任的证书", p.selfSigned)}
      <div className="actions">
        <button className="primary">{edit ? "保存修改" : "加密保存"}</button>
        <button
          type="button"
          onClick={() =>
            p.target
              ? openPage("接入监测", { d: p.target, selected: { driver } })
              : openPage("系统设置", "凭据与通知")
          }
        >
          取消
        </button>
      </div>
    </form>
  );
}
function FlowPicker() {
  const update = (change) => {
    motionPrefs = motionChoice({ ...motionPrefs, ...change });
    try {
      localStorage.setItem(key + ".flow", JSON.stringify(motionPrefs));
    } catch {}
    draw();
    render();
  };
  return (
    <div
      className={"flowPicker" + (motion ? "" : " paused")}
      role="group"
      aria-label="拓扑流量动效"
      data-glow={motionPrefs.glow}
      style={{ "--flow-size": motionSizes[motionPrefs.size][1] }}
    >
      <div className="flowPickerHead">
        <h3>流量动效</h3>
        {!motion && <small>已暂停，可在画布底部开启动效</small>}
      </div>
      <div className="effectGrid" role="group" aria-label="动效样式">
        {Object.entries(motionStyles).map(([id, label]) => (
          <button
            type="button"
            key={id}
            aria-pressed={motionPrefs.style === id}
            onClick={() => update({ style: id })}
          >
            <svg aria-hidden="true" viewBox="0 0 160 42">
              <path d="M2 12H158M2 30H158" stroke="var(--line)" fill="none" />
              <g
                dangerouslySetInnerHTML={{
                  __html:
                    flowPaint("preview-" + id) +
                    flowMarkup(
                      id,
                      "rx",
                      "M0 12H160",
                      {
                        duration: 2.4,
                        spacing: 160,
                        delay: -0.8,
                      },
                      1,
                      "preview-" + id,
                    ) +
                    flowMarkup(
                      id,
                      "tx",
                      "M160 30H0",
                      {
                        duration: 3.1,
                        spacing: 160,
                        delay: -1.15,
                      },
                      1,
                      "preview-" + id,
                    ),
                }}
              />
            </svg>
            {label}
          </button>
        ))}
      </div>
      <div className="flowSize" role="group" aria-label="标记大小">
        <span>标记大小</span>
        {Object.entries(motionSizes).map(([id, [label]]) => (
          <button
            type="button"
            key={id}
            aria-pressed={motionPrefs.size === id}
            onClick={() => update({ size: id })}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="flowSize" role="group" aria-label="光晕强度">
        <span>光晕强度</span>
        {Object.entries(glowLevels).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={motionPrefs.glow === id}
            onClick={() => update({ glow: id })}
          >
            {label}
          </button>
        ))}
      </div>
      <small>蓝色接收，紫色发送。动效设置仅保存在当前浏览器。</small>
    </div>
  );
}
function Account() {
  return (
    <>
      <div className="row">
        <b>
          {account.name} · {account.role === "admin" ? "管理员" : "只读用户"}
        </b>
        <button
          onClick={async () => {
            await api("logout");
            location.reload();
          }}
        >
          退出登录
        </button>
      </div>
      <p>LinkAtlas 1.6.21　·　{offline ? "实时连接中断" : "实时连接正常"}</p>
    </>
  );
}
function Users() {
  const [users, set] = use([]);
  useEffect(() => {
    api("users").then(set);
  }, []);
  return (
    <>
      <h3>用户与权限</h3>
      {users.map((u) => (
        <div className="row" key={u.name}>
          {u.name} · {u.role === "admin" ? "管理员" : "只读用户"}
          {u.name !== "admin" && u.name !== account.name && (
            <button
              onClick={async () => {
                if (confirm("移除账户？")) {
                  await api("user", { id: u.name, remove: true });
                  set(await api("users"));
                }
              }}
            >
              移除
            </button>
          )}
        </div>
      ))}
      <h3 className="userFormTitle">创建账号或重设密码</h3>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          let m = fields(e);
          if (
            users.some((u) => u.name === m.id) &&
            !confirm("重设该用户密码和角色？")
          )
            return;
          await api("user", m);
          set(await api("users"));
          toast("已更新");
        }}
      >
        <Field name="id" label="用户名" required />
        <Field
          name="password"
          kind="password"
          label="密码（至少 12 字节）"
          required
        />
        <Field
          name="role"
          label="角色"
          list={[
            ["viewer", "只读用户"],
            ["admin", "管理员"],
          ]}
        />
        <button>创建 / 重设</button>
      </form>
    </>
  );
}
function SettingForm({ name, label }) {
  return (
    <form
      className="settingForm"
      onSubmit={(e) => {
        e.preventDefault();
        Object.assign(model, fields(e));
        persist();
      }}
    >
      <Field name={name} kind="number" label={label} v={model[name]} />
      <button className="primary">保存设置</button>
    </form>
  );
}
const permissions = {
  read: "基础读取",
  network: "网络明细",
  refresh: "刷新采集",
  ack: "确认告警",
  edit: "编辑拓扑",
  delete: "删除拓扑对象",
  settings: "修改采集与保留设置",
  notify: "发送测试通知",
  wake: "唤醒已有设备",
};
function ApiKeys() {
  const [keys, setKeys] = use(null),
    [issued, setIssued] = use(null),
    [pendingKey, setPendingKey] = use(false),
    [creating, setCreating] = use(false);
  const base = location.origin + "/api/v1/";
  const reload = () => api("keys").then(setKeys);
  useEffect(() => {
    reload();
  }, []);
  async function copy(value) {
    try {
      await navigator.clipboard.writeText(value);
      toast("已复制");
    } catch {
      toast("无法自动复制，请选中文本复制");
    }
  }
  async function submit(e) {
    e.preventDefault();
    if (pendingKey) return;
    const form = new FormData(e.currentTarget);
    setPendingKey(true);
    try {
      const data = await api("createKey", {
        name: form.get("name"),
        scopes: form.getAll("scope"),
      });
      setIssued(data);
      setCreating(false);
      await reload();
    } finally {
      setPendingKey(false);
    }
  }
  async function revoke(item) {
    if (
      !confirm(
        "撤销「" + item.name + "」的密钥？使用它的客户端将立即失去访问权限。",
      )
    )
      return;
    await api("revokeKey", { id: item.id });
    if (issued?.id === item.id) setIssued(null);
    await reload();
  }
  return (
    <div className="apiKeys">
      <div className="actions">
        <h3>API Key</h3>
        {!creating && !issued && (
          <button className="primary" onClick={() => setCreating(true)}>
            ＋ 创建密钥
          </button>
        )}
      </div>
      <p>每个应用使用独立密钥。密钥持续可用，直到你手动撤销。</p>
      {creating && (
        <form className="keyForm" onSubmit={submit}>
          <label>
            应用名称
            <input
              autoFocus
              required
              name="name"
              maxLength={64}
              placeholder="例如 Codex 或 Home Assistant"
            />
          </label>
          <b>授权范围</b>
          <p>默认只读，可查看所有拓扑、监控和历史。按需勾选额外权限。</p>
          <div className="keyScopes">
            {Object.entries(permissions).map(([id, text]) => (
              <label className="check" key={id}>
                <input
                  type="checkbox"
                  disabled={id === "read"}
                  defaultChecked={id === "read"}
                  name="scope"
                  value={id}
                />
                {text}
              </label>
            ))}
          </div>
          <p>
            网络明细包含
            IP、MAC、邻居、模板元数据和事件原文。删除权限允许移除设备、线路和空拓扑。缩短保留天数会清理历史。
          </p>
          <div className="actions">
            <button className="primary" disabled={pendingKey}>
              生成密钥
            </button>
            <button
              type="button"
              disabled={pendingKey}
              onClick={() => setCreating(false)}
            >
              取消
            </button>
          </div>
        </form>
      )}
      {issued && (
        <div className="keyForm" role="status">
          <b>请立即保存，完整密钥仅显示这一次</b>
          <textarea
            aria-label="新密钥"
            rows={2}
            readOnly
            value={issued.key}
            onFocus={(e) => e.target.select()}
          />
          <div className="actions">
            <button className="primary" onClick={() => copy(issued.key)}>
              复制密钥
            </button>
            <button onClick={() => setIssued(null)}>已保存，隐藏</button>
          </div>
        </div>
      )}
      {keys === null ? (
        <small>正在读取…</small>
      ) : keys.length === 0 && !creating ? (
        <p>尚未创建密钥。</p>
      ) : (
        keys.map((item) => (
          <div key={item.id} className="keyItem">
            <button onClick={() => revoke(item)}>撤销</button>
            <b>{item.name}</b> <code>{item.prefix}…</code>
            <div>
              {item.scopes
                .split(",")
                .map((k) => permissions[k])
                .join(" · ")}
            </div>
            <small>
              创建时间 {clock(item.created)}
              <br />
              最近使用 {item.last_used ? clock(item.last_used) : "尚未使用"}
            </small>
          </div>
        ))
      )}
      <h3>接入 AI 与第三方应用</h3>
      <p>
        在 Codex、Claude Code 等客户端导入技能，或将下方 OpenAPI
        地址交给支持接口导入的工具。密钥单独配置，下载文件不含密钥。
      </p>
      <div className="actions">
        <a href="/api/v1/linkatlas-skill.zip" download>
          下载技能包
        </a>
        <a href="/api/v1/SKILL.md" download>
          SKILL.md
        </a>
        <a href="/api/v1/openapi.json" download="linkatlas-openapi.json">
          OpenAPI JSON
        </a>
      </div>
      <label>
        OpenAPI 地址
        <input
          readOnly
          value={base + "openapi.json"}
          onFocus={(e) => e.target.select()}
        />
      </label>
      <button onClick={() => copy(base + "openapi.json")}>复制导入地址</button>
      <details>
        <summary>安装与调用示例</summary>
        <p>
          解压后在解压目录运行以下命令。只装一个客户端可将 both 换成 codex 或
          claude，安装器会跳过已有目录。
        </p>
        <pre>python linkatlas/scripts/install.py both</pre>
        <p>
          在客户端运行环境设置以下变量。自签名证书请另设
          LINKATLAS_CA，指向已核对的证书文件。
        </p>
        <pre>
          LINKATLAS_URL={location.origin}
          {"\n"}LINKATLAS_API_KEY=你的密钥
        </pre>
        <p>使用 HTTPS，请求头使用 Bearer 认证。先查询授权范围。</p>
        <pre>
          GET {base}capabilities{"\n"}Authorization: Bearer &lt;API_KEY&gt;
        </pre>
      </details>
    </div>
  );
}
function databaseBytes(bytes) {
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return bytes.toFixed(i ? 2 : 0) + " " + units[i];
}

function DatabaseSize() {
  const [size, setSize] = use(null);
  useEffect(() => {
    let closed = false, timer;
    async function refresh() {
      const result = await api("databaseSize").catch(() => false);
      if (closed) return;
      setSize(result);
      timer = setTimeout(refresh, 30000);
    }
    refresh();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, []);
  return (
    <div role="group" aria-label="数据库大小">
      <h3>数据库大小　{size ? databaseBytes(size.total) : size === null ? "读取中…" : "读取失败"}</h3>
      {size && (
        <p style={{ display: "flex", flexWrap: "wrap", gap: "2px 16px" }}>
          <span>主库 {databaseBytes(size["atlas.db"])}</span>
          <span>写入日志 {databaseBytes(size["atlas.db-wal"])}</span>
          <span>共享内存 {databaseBytes(size["atlas.db-shm"])}</span>
        </p>
      )}
    </div>
  );
}

function Settings({ initial = "采集策略" }) {
  const [tab, select] = use(initial);
  return (
    <>
      <div className="settingTabs" role="group" aria-label="设置分类">
        {["采集策略", "凭据与通知", "用户权限", "数据库", "开放 API"].map(
          (t) => (
            <button key={t} aria-pressed={tab === t} onClick={() => select(t)}>
              {t}
            </button>
          ),
        )}
      </div>
      {tab === "采集策略" && (
        <>
          <h3>默认采集周期</h3>
          <SettingForm name="interval" label="采集间隔（秒，最小 10）" />
        </>
      )}
      {tab === "凭据与通知" && (
        <>
          <h3>凭据与通知模板</h3>
          {profiles.map((p) => (
            <div key={p.id} className="row">
              <span>
                {p.id} · {p.driver}
                {p.port
                  ? " · " + p.port
                  : p.driver === "snmp"
                    ? " · 默认 161"
                    : ""}
              </span>
              <button onClick={() => openPage("凭据模板", p)}>编辑</button>
              <button
                onClick={async () => {
                  if (confirm("删除该模板将影响相关采集，继续？")) {
                    await api("profile", { id: p.id, remove: true });
                    profiles = profiles.filter((t) => t.id !== p.id);
                    render();
                  }
                }}
              >
                移除
              </button>
            </div>
          ))}
          <button onClick={() => openPage("凭据模板")}>
            ＋ 凭据或通知模板
          </button>
          <button
            onClick={async () =>
              toast(
                (await api("notify"))
                  ? "已发送测试通知"
                  : "没有可用通道或投递失败",
              )
            }
          >
            测试通知
          </button>
        </>
      )}
      {tab === "用户权限" && <Users />}
      {tab === "开放 API" && <ApiKeys />}
      {tab === "数据库" && (
        <>
          <DatabaseSize />
          <h3>历史数据</h3>
          <SettingForm name="retention" label="历史保留天数" />
          <h3>数据库备份</h3>
          <button
            onClick={async () => download("linkatlas.db", await api("backup"))}
          >
            备份 SQLite
          </button>
          <p>
            备份包含加密凭据。恢复时需要原数据卷中的独立密钥。拓扑单独导入导出请使用画布上的「拓扑管理」。
          </p>
        </>
      )}
    </>
  );
}
function Panel({ type, arg }) {
  const detail = ["设备详情", "端口诊断", "虚拟机详情"].includes(type);
  let large = [
    "历史监控",
    "网络视图",
    "发现设备",
    "出口监测",
    "设备详情",
    "端口诊断",
  ].includes(type);
  return (
    <div
      className="shade"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <aside className={detail ? "wide devicePanel" : large ? "wide" : ""}>
        {!detail && (
          <div className="head">
            <strong>{type}</strong>
            <button onClick={close}>关闭 ×</button>
          </div>
        )}
        {{
          拓扑管理: toolsPage,
          外观: () => (
            <>
              <h3>界面主题</h3>
              <ThemePicker />
              <FlowPicker />
            </>
          ),
          我的账号: () => <Account />,
          添加设备: () => <Entry d={arg} />,
          编辑设备: () => <Entry d={arg} />,
          线路: () => <Edge e={arg} />,
          接入监测: () => <Integrate {...arg} />,
          设备详情: () => <Detail d={arg} />,
          虚拟机详情: () => <VmDetail {...arg} />,
          添加虚拟机: () => <VmForm {...arg} />,
          编辑虚拟机: () => <VmForm {...arg} />,
          端口诊断: () => <Detail d={arg.d} initialPort={arg.name} />,
          发现设备: () => <Discovery target={arg} />,
          网络视图: () => <Networks />,
          出口监测: () => <Wans />,
          设备管理: () => <Devices />,
          历史监控: () => <History initial={arg} />,
          系统设置: () => admin && <Settings initial={arg} />,
          凭据模板: () => <Profile p={arg} />,
          告警中心: () => <Alerts />,
        }[type]()}
      </aside>
    </div>
  );
}
initTheme();
start();
