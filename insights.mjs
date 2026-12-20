export function mac(s) {
  let v = String(s || "")
    .replace(/[.:-]/g, "")
    .toUpperCase();
  return /^[0-9A-F]{12}$/.test(v) &&
    !/^0+$/.test(v) &&
    !(parseInt(v.slice(0, 2), 16) & 1)
    ? v.match(/../g).join(":")
    : "";
}
export function inventory(nodes, edges, stats) {
  let devices = new Map(),
    ips = new Map(),
    paths = [],
    issues = [],
    suggestions = [],
    locations = new Map(),
    configured = new Map();
  function row(addr) {
    let key = mac(addr);
    if (!key) return;
    if (!devices.has(key))
      devices.set(key, {
        MAC: key,
        ips: new Set(),
        paths: [],
        names: new Set(),
        wifi: [],
      });
    return devices.get(key);
  }
  function address(c, ip) {
    if (!ip || ip === "0.0.0.0" || !c) return;
    c.ips.add(ip);
    if (!ips.has(ip)) ips.set(ip, new Set());
    ips.get(ip).add(c);
  }
  let primary = edges.filter((e) => !e.aux);
  function above(a, b, seen = new Set()) {
    if (a === b) return true;
    if (seen.has(b)) return false;
    seen.add(b);
    return primary.some((e) => e.to === b && above(a, e.from, seen));
  }
  for (let d of nodes) {
    if (d.ip) configured.set(d.ip, [...(configured.get(d.ip) || []), d]);
    let r = stats(d);
    for (let a of r.arp || [])
      if (!["false", "0"].includes(String(a.complete)))
        address(row(a["mac-address"]), a.address);
    for (let a of r.leases || [])
      if (a.status === "bound") {
        let c = row(a["mac-address"]);
        address(c, a["active-address"] || a.address);
        if (c) c.host = a["host-name"];
      }
    for (let a of Object.values(r.wifi || {})) {
      let c = row(a["mac-address"] || a.mac);
      address(c, a.address);
      if (c)
        c.wifi.push({
          AP: a.AP || a.interface || d.name,
          SSID: a.SSID || a.ssid,
          信号: a.RSSI ?? a.signal,
          信道: a.channel,
        });
    }
    for (let [list, type] of [
      [r.fdb, "FDB"],
      [r.neighbors, "邻居"],
    ])
      for (let a of list || []) {
        let port = a["on-interface"] || a.interface;
        if (type === "邻居" && port?.includes(",")) {
          const names = port
            .split(",")
            .map((s) => s.trim())
            .filter((n) => r.ports?.[n] && r.ports[n].type !== "bridge");
          if (names.length === 1) port = names[0];
        }
        if (!port) continue;
        let c = row(a["mac-address"] || a.chassis);
        if (type === "邻居" && c) {
          c.host ||= a.identity;
          address(c, a.address4 || a.address);
        }
        let path = {
          d,
          port,
          type,
          vid: a.vid,
          remote: a["interface-name"],
          ip: a.address4 || a.address,
          c,
        };
        paths.push(path);
        if (c) c.paths.push(path);
      }
  }
  for (let [ip, ds] of configured)
    if (ds.length > 1)
      issues.push({
        IP: ip,
        类型: "重复配置",
        关联: ds.map((d) => d.name).join("、"),
      });
  for (let [ip, set] of ips)
    if (set.size > 1)
      issues.push({
        IP: ip,
        类型: "多 MAC 待核实",
        关联: [...set].map((c) => c.MAC).join(" / "),
      });
  for (let d of nodes) {
    let set = ips.get(d.ip),
      c = row(d.mac) || (!d.mac && set?.size === 1 ? [...set][0] : null);
    let ambiguous =
      configured.get(d.ip)?.length > 1 ||
      set?.size > 1 ||
      !!(d.mac && set && !set.has(c));
    if (c && !ambiguous) c.names.add(d.name);
    if (ambiguous || c) {
      let learned = (c?.paths || []).filter(
        (p) =>
          p.d !== d &&
          stats(p.d).ports?.[p.port]?.up === true &&
          !primary.some((e) => e.to === p.d.id && e.b === p.port) &&
          !above(d.id, p.d.id),
      );
      learned = learned.filter(
        (p) => !learned.some((q) => q.d !== p.d && above(p.d.id, q.d.id)),
      );
      let byPort = new Map();
      for (let p of learned) {
        let key = p.d.uid + "/" + p.port;
        if (!byPort.has(key))
          byPort.set(key, {
            source: p.d,
            port: p.port,
            count: new Set(
              paths
                .filter((q) => q.d === p.d && q.port === p.port && q.c)
                .map((q) => q.c.MAC),
            ).size,
            types: new Set(),
          });
        byPort.get(key).types.add(p.type);
      }
      locations.set(d.uid, {
        ambiguous,
        mac: c?.MAC,
        paths: [...byPort.values()],
      });
    }
    if (
      d.lock ||
      configured.get(d.ip)?.length > 1 ||
      set?.size > 1 ||
      (d.mac && set && !set.has(c))
    )
      continue;
    let candidates = paths.filter(
      (p) =>
        p.d !== d &&
        ((c && p.c === c) || (!p.c && p.ip && p.ip === d.ip)) &&
        !above(d.id, p.d.id) &&
        stats(p.d).ports?.[p.port]?.up === true &&
        !primary.some((e) => e.to === p.d.id && e.b === p.port),
    );
    if (candidates.some((p) => p.type === "邻居"))
      candidates = candidates.filter((p) => p.type === "邻居");
    let nearest = candidates.filter(
      (p) => !candidates.some((q) => p.d !== q.d && above(p.d.id, q.d.id)),
    );
    if (new Set(nearest.map((p) => p.d.uid + "/" + p.port)).size !== 1)
      continue;
    let p = nearest[0],
      incoming = primary.filter((e) => e.to === d.id);
    if (
      incoming.length > 1 ||
      incoming[0]?.lock ||
      incoming[0]?.a === p.port ||
      (incoming.length && incoming[0].from !== p.d.id)
    )
      continue;
    if (
      edges.some(
        (e) =>
          (e.from === p.d.id && e.a === p.port) ||
          (e.to === p.d.id && e.b === p.port),
      )
    )
      continue;
    if (
      p.type === "FDB" &&
      (c.wifi.length ||
        paths.some((q) => q.d === p.d && q.port === p.port && q.c !== c))
    )
      continue;
    suggestions.push({ d, p, edge: incoming[0], previous: incoming[0]?.a });
  }
  function info(c) {
    return {
      终端: [...c.names].join(" / ") || c.host,
      IP: [...c.ips].join(", "),
      MAC: c.MAC,
    };
  }
  let clients = [...devices.values()]
    .map((c) => {
      let route = c.paths.filter(
        (p) => !primary.some((e) => e.to === p.d.id && e.b === p.port),
      );
      route = route.filter(
        (p) => !route.some((q) => q.d !== p.d && above(p.d.id, q.d.id)),
      );
      return {
        ...info(c),
        接入: c.wifi.length ? "无线" : c.paths.length ? "端口学习" : "地址记录",
        位置: [...new Set(route.map((p) => p.d.name + " · " + p.port))].join(
          " / ",
        ),
        ...c.wifi[0],
      };
    })
    .sort((a, b) => Number(!!b.终端) - Number(!!a.终端));
  return {
    clients,
    locations,
    issues,
    suggestions,
    onPort: (d, name) =>
      paths
        .filter((p) => p.d === d && p.port === name && p.c)
        .map((p) => ({
          ...info(p.c),
          来源: p.type,
          VLAN: p.vid,
          ...p.c.wifi[0],
        })),
  };
}
export function faults(nodes, edges, stats) {
  let byId = new Map(nodes.map((d) => [d.id, d])),
    parents = (d) => edges.filter((e) => !e.aux && e.to === d.id);
  function trace(d, seen) {
    if (!d || seen.has(d.id)) return [];
    let next = new Set(seen).add(d.id);
    let branches = parents(d).map((e) => {
      let up = byId.get(e.from);
      if (!up) return [];
      let roots = trace(up, next);
      if (roots.length) return roots;
      if (stats(up).status === "离线") return [up.name];
      if (stats(up).ports?.[e.a]?.up === false) return [up.name + " · " + e.a];
      return [];
    });
    return branches.length && branches.every((x) => x.length)
      ? branches.flat()
      : [];
  }
  return nodes.flatMap((d) => {
    let r = stats(d);
    if (!["离线", "异常", "采集失败", "复核中"].includes(r.status)) return [];
    let roots = trace(d, new Set());
    return [
      {
        设备: d.name,
        状态: r.status,
        排查: roots.length
          ? "先检查上游 " + [...new Set(roots)].join("、")
          : r.error ||
            [
              r.loss > 0 && "丢包 " + r.loss + "%",
              r.ms != null && "耗时 " + Math.round(r.ms) + " ms",
              r.cpu != null && "CPU " + r.cpu + "%",
              r.memory != null && "内存 " + r.memory + "%",
              r.temp != null && r.temp + " ℃",
            ]
              .filter(Boolean)
              .join(" · ") ||
            "检查设备与本地线路",
      },
    ];
  });
}

export function portChanges(rows) {
  let previous,
    changes = [],
    totals = {};
  for (const row of [...rows].reverse()) {
    let p;
    try {
      p = JSON.parse(row.details);
    } catch {
      continue;
    }
    if (!p) continue;
    if (previous) {
      if (p.up != null && previous.up != null && p.up !== previous.up)
        changes.push({
          t: row.t,
          变化: p.up ? "连接恢复" : "端口断开",
          速率: p.up ? p.rate : "—",
        });
      else if (
        p.up &&
        previous.up &&
        p.rate &&
        previous.rate &&
        p.rate !== previous.rate
      )
        changes.push({
          t: row.t,
          变化: "协商速率",
          速率: previous.rate + " → " + p.rate,
        });
      for (let k of ["errorsIn", "errorsOut", "drops"]) {
        if (p[k] != null && previous[k] != null)
          totals[k] = (totals[k] || 0) + Math.max(0, p[k] - previous[k]);
      }
    }
    previous = p;
  }
  return { changes: changes.reverse(), totals };
}
export function eventPort(event, d, ports) {
  if (event.id?.startsWith(d.uid + "/"))
    return event.id.slice(d.uid.length + 1);
  if (event.id !== d.uid) return "";
  return (
    Object.keys(ports || {}).find(
      (name) =>
        event.msg.startsWith(d.name + " · " + name + " ") &&
        / (up|rate|address|status) /.test(event.msg),
    ) || ""
  );
}
