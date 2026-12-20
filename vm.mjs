export const isHost = (d) =>
  d?.hypervisor === "esxi" ||
  d?.driver === "esxi-host" ||
  (d?.type === "服务器" && /\besxi\b/i.test(d.name || ""));
export const powerText = {
  poweredOn: "运行中",
  poweredOff: "已关机",
  suspended: "已挂起",
};
export function guests(d, r = {}) {
  const configs = new Map((d.guests || []).map((x) => [x.key, x]));
  const result = [];
  function add(a, c = {}) {
    const nic = a.nics?.[0] || {},
      check = r.vmChecks?.[a.key] || {};
    const ip = c.ip || a.ip || "";
    const status =
      r.vmStale && a.vmid
        ? "数据过期"
        : a.powerState === "poweredOff" || a.powerState === "suspended"
          ? powerText[a.powerState]
          : c.monitor && ip
            ? check.ip === ip
              ? check.status
              : "待采集"
            : powerText[a.powerState] || "未监测";
    result.push({
      ...a,
      ...c,
      key: a.key,
      name: c.name || a.name,
      os: c.os || a.os || "",
      ip,
      ipSource: c.ip ? "手动" : a.ipSource,
      mac: c.mac || nic.mac || "",
      network: c.network || nic.network || "",
      vSwitch: c.vSwitch || nic.vSwitch || "",
      vlan: c.vlan || (nic.vlan ?? ""),
      status,
      check,
      actual: a,
      config: c,
    });
  }
  for (let a of r.vms || []) {
    if (!a.key && !a.vmid) continue;
    let key = a.key || "vm-" + a.vmid;
    add({ ...a, key }, configs.get(key));
    configs.delete(key);
  }
  for (let c of configs.values()) if (c.manual) add({ key: c.key }, c);
  return result.sort(
    (a, b) =>
      Number(!!b.pin) - Number(!!a.pin) ||
      a.name.localeCompare(b.name, "zh-CN", { numeric: true }),
  );
}
export function shownGuests(d, all, mode, expanded) {
  if (mode === "虚拟") return all;
  if (mode === "物理" || !["混合", "虚拟"].includes(mode)) return [];
  let list = all.filter((x) => !x.hidden);
  const limit = Number(d.vmLimit ?? 4);
  return expanded || limit === -1 ? list : list.slice(0, Math.max(0, limit));
}
export const networkName = (v) =>
  [
    v.vSwitch,
    v.network,
    v.vlan !== "" && v.vlan != null ? "VLAN " + v.vlan : null,
  ]
    .filter(Boolean)
    .join(" · ") || "未指定网络";
export function layoutVM(nodes, read, mode, expanded, collapsed = new Set()) {
  let hosts = nodes.filter(isHost).sort((a, b) => a.x - b.x || a.id - b.id);
  let virtual = mode === "虚拟";
  let physical = virtual
    ? hosts.map((d, i) => ({ ...d, x: 120 + i * 420, y: 169 }))
    : nodes;
  let cards = [],
    frames = [],
    groups = [],
    summaries = new Map();
  let occupied = physical.map((d) => [d.x, d.y, 200, 82]);
  const clear = (x, y, w, h) =>
    !occupied.some(
      ([a, b, c, e]) =>
        x < a + c + 10 && a < x + w + 10 && y < b + e + 10 && b < y + h + 10,
    );
  for (let host of hosts) {
    let root = physical.find((x) => x.id === host.id),
      r = read(host),
      all = guests(host, r),
      open = expanded.has(host.uid);
    let shown =
      mode === "混合" && collapsed.has(host.uid)
        ? []
        : shownGuests(host, all, mode, open);
    let remain = virtual
      ? 0
      : all.filter((x) => !x.hidden).length - shown.length;
    summaries.set(host.id, {
      all,
      shown,
      remain,
      open,
      problems: all.filter((x) => ["离线", "异常"].includes(x.status)).length,
    });
    if (!shown.length && !virtual) continue;
    let lanes = new Map();
    for (let v of shown) {
      let name = virtual ? networkName(v) : "";
      if (!lanes.has(name)) lanes.set(name, []);
      lanes.get(name).push(v);
    }
    let w = !virtual && host.vmLimit === 1 && shown.length === 1 ? 178 : 356,
      h =
        Array.from(lanes.values()).reduce(
          (n, list) => n + Math.ceil(list.length / 2) * 68 + (virtual ? 38 : 0),
          0,
        ) +
        20 +
        (remain > 0 ? 30 : 0);
    let x = Math.max(12, root.x + 100 - w / 2),
      y = root.y + 119;
    if (!virtual) {
      const candidates = [
        x,
        ...occupied.flatMap(([a, b, c]) => [a + c + 18, a - w - 18]),
      ]
        .filter((a) => a >= 10)
        .sort((a, b) => Math.abs(a - x) - Math.abs(b - x));
      x = candidates.find((a) => clear(a, y, w, h)) ?? x;
    }
    let top = y + 10,
      center = x + w / 2;
    for (let [name, list] of lanes) {
      if (virtual) {
        groups.push({ x: center, y: top, label: name });
        top += 38;
      }
      for (let [i, v] of list.entries()) {
        const pos = !virtual && host.vmPositions?.[v.key];
        const moved = Number.isFinite(pos?.x) && Number.isFinite(pos?.y);
        let left = x + 10 + (i % 2) * 178,
          cy = top + Math.floor(i / 2) * 68;
        if (moved) {
          left = pos.x;
          cy = pos.y;
          occupied.push([left, cy, 158, 56]);
        }
        cards.push({
          host,
          v,
          x: left,
          y: cy,
          center,
          root,
          moved,
          side: i % 2,
        });
      }
      top += Math.ceil(list.length / 2) * 68;
    }
    if (virtual && !shown.length) h = 76;
    frames.push({
      host,
      root,
      x,
      y,
      w,
      h,
      center,
      remain,
      empty: !shown.length,
    });
    occupied.push([x, y, w, h]);
  }
  return { physical, cards, frames, groups, summaries };
}

const marks = {
  windows: [
    "#2584ec",
    "M3 5L11 4V12H3ZM13 3.7L22 2V12H13ZM3 14H11V21L3 20ZM13 14H22V23L13 21.4Z",
  ],
  ubuntu: [
    "#e76223",
    "M12 2A10 10 0 1 0 22 12H18A6 6 0 1 1 12 6ZM14 2L16 9L22 10A10 10 0 0 0 14 2",
  ],
  debian: [
    "#e03d75",
    "M17 23C5 21 1 13 5 6S23 1 21 11S8 19 9 11Q10 7 15 9Q10 10 13 13Q18 15 18 9C17 3 7 4 7 12Q7 19 17 23",
  ],
  docker: [
    "#168bee",
    "M1 12H19Q21 7 24 10C22 19 16 22 8 21Q2 20 1 12M3 8H6V11H3ZM7 8H10V11H7ZM11 8H14V11H11ZM15 8H18V11H15ZM7 4H10V7H7ZM11 4H14V7H11Z",
  ],
  home: [
    "#0fafdd",
    "M1 12L12 1L23 12V22H14V16L19 11L17 9L13 13V7H11V15L7 11L5 13L10 18V22H1Z",
  ],
  router: ["#3db6a3", "M1 7L7 2V5H16V9H7V12ZM23 17L17 12V15H8V19H17V22Z"],
  linux: [
    "#dca12a",
    "M5 18Q8 14 8 7A4 4 0 0 1 16 7Q16 14 20 18L23 22H1ZM9 17H15L12 10Z",
  ],
  generic: ["#8980e3", "M2 3H22V17H2ZM5 6V14H19V6ZM9 18H15V20H19V22H5V20H9Z"],
};
export function vmIcon(v) {
  let name = (v.os + " " + v.name).toLowerCase();
  let k = /windows|\bwin\d+/.test(name)
    ? "windows"
    : /ubuntu/.test(name)
      ? "ubuntu"
      : /debian/.test(name)
        ? "debian"
        : /docker/.test(name)
          ? "docker"
          : /home assistant|homeassistant|\bha(os)?\b/.test(name)
            ? "home"
            : /openwrt|routeros|软路由/.test(name)
              ? "router"
              : /linux|centos|fedora/.test(name)
                ? "linux"
                : "generic";
  let [color, path] = marks[k];
  return (
    '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24"><path fill="' +
    color +
    '" fill-rule="evenodd" d="' +
    path +
    '"/></svg>'
  );
}
