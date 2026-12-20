// Prefer factory names for RouterOS ports renamed by the operator.
export function frontPorts(r, fresh = true) {
  const groups = new Map();
  for (const [name, p] of Object.entries(r.ports || {})) {
    const id = p["default-name"] || name;
    const ros = p.type === "ether";
    const m = id.match(
      /^(vmnic|ether|sfp-sfpplus|sfp|qsfpplus|qsfp|GigabitEthernet|XGigabitEthernet|TenGigabitEthernet|FastEthernet|Ethernet|MultiGE|[0-9]*X?GE|Gi|Te|Eth|Fa|swp|LAN|port)\s*((?:\d+\/)*)(\d+)(?:[-_ ].*)?$/i,
    );
    if (!m && !ros) continue;
    const family = m?.[1].toLowerCase() || "";
    const optical =
      /sfp/.test(family) ||
      (family === "xgigabitethernet" &&
        /S1720-28GWR-4X-E/i.test(r.model || ""));
    const label = optical
      ? "光口"
      : ros || /S1720-28GWR-4X-E/i.test(r.model || "")
        ? "网口"
        : m[1];
    const bank = family + ":" + (m?.[2] || "");
    if (!groups.has(bank))
      groups.set(bank, { bank, label, optical, items: [] });
    const group = groups.get(bank);
    const num = m ? Number(m[3]) : group.items.length + 1;
    const up =
      fresh && (p.state == null || [1, 2, 7].includes(+p.state))
        ? p.up
        : undefined;
    const rate =
      up === true
        ? String(p.rate || "")
            .replace(/bps$/i, "")
            .replace(/^(\d+)M$/, (_, n) =>
              +n >= 1000 ? +n / 1000 + "G" : n + "M",
            )
        : "";
    group.items.push({
      ...p,
      name,
      num,
      up,
      rate: rate === "0M" ? "" : rate,
      optical,
    });
  }
  const list = [...groups.values()];
  const rb = /RB5009/i.test(r.model || "");
  for (const g of list) {
    g.items.sort((a, b) => a.num - b.num);
    if (list.filter((x) => x.label === g.label).length > 1)
      g.title = g.label + " " + g.bank.split(":")[1].replace(/\/$/, "");
    g.rows =
      g.items.length >= 12 || (g.optical && g.items.length === 4 && !rb)
        ? 2
        : 1;
  }
  return list.sort(
    (a, b) =>
      (rb ? -1 : 1) * (Number(a.optical) - Number(b.optical)) ||
      a.bank.localeCompare(b.bank, "en", { numeric: true }),
  );
}

// Rates are always presented from the downstream device's perspective.
export function linkActivity(port, sample, online, now, upstreamPort = false) {
  if (!online || port.up === false) return { source: "" };
  const portRates = (source, rx, tx) =>
    upstreamPort ? { source, rx: tx, tx: rx } : { source, rx, tx };
  if (port.rx != null || port.tx != null)
    return portRates("端口", port.rx, port.tx);
  if (
    port.counterPending &&
    now - port.at < 120 &&
    (port.recentRx != null || port.recentTx != null)
  )
    return portRates("上次端口采样", port.recentRx, port.recentTx);
  if (
    sample &&
    now - sample.at < 100 &&
    (sample.rx != null || sample.tx != null)
  )
    return { source: "主机合计", rx: sample.rx, tx: sample.tx };
  return { source: "在线" };
}

// Offset each orthogonal segment to the right of its travel direction.
export function flowLane(points, distance = 4) {
  return points.map(([x, y], i) => {
    const [a, b] = points[i - 1] || points[i],
      [c, d] = points[i + 1] || points[i];
    return [x - Math.sign(d - b) * distance, y + Math.sign(c - a) * distance];
  });
}

// Each direction uses the same rate scale. Leave more room on shared routes.
export function laneTiming(bps, at, previous, length, busy, phase) {
  if (!Number.isFinite(bps) || bps <= 0) return null;
  const decades = Math.min(3, Math.max(0, Math.log10(bps / 1e6)));
  const density = 1 + (busy ? 0.12 : 0.36) * decades ** 2;
  const interval = (busy ? 420 : 200) / density;
  const count = Math.max(1, Math.min(24, Math.floor(length / interval)));
  return { ...flowTiming(bps, at, previous, length / count, phase), count };
}

export function flowTiming(bps, at, previous, period = 200, phase = 0) {
  if (!Number.isFinite(bps) || bps <= 0) return null;
  const spacing = Math.max(24, period);
  const base = Math.min(220, 22 + 16 * Math.log10(1 + bps / 1000) ** 1.2);
  // Same curve for both directions: unchanged up to 1 Mbps, +20% from 100 Mbps.
  const boost = Math.min(0.2, Math.max(0, Math.log10(bps / 1e6) * 0.1));
  const speed = base * (1 + boost);
  // Advance at the old speed up to this sample, then start at the same position.
  const offset = previous
    ? (previous.offset + (at - previous.at) * previous.speed) % spacing
    : phase * spacing;
  return {
    at,
    offset,
    speed,
    spacing,
    duration: spacing / speed,
    delay: -offset / speed,
  };
}
