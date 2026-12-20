const themes = {
  dark: "深色",
  light: "浅色",
  cloud: "云白",
  neon: "霓虹",
  gold: "曜金",
  aurora: "极光",
  radar: "星舰",
};
// Keep existing bookmarks and browser preferences valid after the rename.
const canonicalTheme = (name) => (name === "ubnt" ? "cloud" : name);
let theme = "dark";
export function currentTheme() {
  return theme;
}
export function applyTheme(name, persist = false) {
  name = canonicalTheme(name);
  theme = Object.hasOwn(themes, name) ? name : "dark";
  for (const id of Object.keys(themes))
    document.body.classList.toggle(id, theme === id);
  if (persist)
    try {
      localStorage.theme = theme;
    } catch {}
}
export function initTheme() {
  const url = new URL(location.href);
  const chosen = canonicalTheme(url.searchParams.get("theme"));
  if (Object.hasOwn(themes, chosen)) {
    applyTheme(chosen, true);
    url.searchParams.delete("theme");
    try {
      history.replaceState(history.state, "", url.href);
    } catch {}
  } else {
    try {
      const saved = localStorage.theme;
      applyTheme(saved, saved !== canonicalTheme(saved));
    } catch {
      applyTheme("dark");
    }
  }
}
export const themeChoices = Object.entries(themes);
// The wire, both traffic lanes and virtual links use the same corner radius.
const profiles = {
  dark: { radius: 14, scale: 1 },
  light: { radius: 3, scale: 0.95 },
  cloud: { radius: 28, scale: 0.81 },
  neon: { radius: 18, scale: 0.88 },
  gold: { radius: 8, scale: 0.92 },
  aurora: { radius: 40, scale: 1.12 },
  radar: { radius: 1, scale: 0.84 },
};
export function linkProfile(id = theme) {
  return profiles[id];
}
const media = { 光纤: "fiber", 网线: "copper", 无线: "wifi", VPN: "vpn" };
export function linkStyle(medium, speed, dim) {
  const type = Object.hasOwn(media, medium) ? media[medium] : "unknown";
  const weight = ["25G", "40G", "100G"].includes(speed)
    ? 4
    : speed === "10G"
      ? 3.6
      : speed === "2.5G"
        ? 2.8
        : speed === "100M"
          ? 1.5
          : 2;
  return {
    className: "link " + type + (dim ? " dim" : ""),
    width: Math.max(1.35, weight * linkProfile().scale),
  };
}
const lightStatus = {
  在线: "#098657",
  间接可用: "#087da2",
  非网管: "#436991",
  离线: "#ce3242",
  上联断开: "#ce3242",
  异常: "#f58a19",
  链路待查: "#ac6200",
  复核中: "#ac6200",
  采集失败: "#b24609",
  数据过期: "#7743ae",
};
export function statusColor(key, base) {
  return theme === "cloud" || theme === "light"
    ? lightStatus[key] || "#65768b"
    : base;
}
export function speedColor(rate, dim, base) {
  if (!dim && rate === "1G") {
    const ink = {
      neon: "#69f1ff",
      gold: "#ffe3a6",
      aurora: "#96ffe4",
      radar: "#7efbcb",
    };
    if (ink[theme]) return ink[theme];
  }
  if (theme !== "cloud" && theme !== "light") return base;
  return dim
    ? "#738399"
    : {
        "1G": "#1861bb",
        "2.5G": "#7448c2",
        "10G": "#ad5605",
        "100M": "#56667c",
      }[rate] || "#087c78";
}
// Original device illustrations. Only fixed paths are included in the SVG markup.
const slots = (count, y, step = 5) =>
  Array.from(
    { length: count },
    (_, i) =>
      '<rect x="' +
      (16 + i * step) +
      '" y="' +
      y +
      '" width="' +
      (step - 1) +
      '" height="4" rx=".6" fill="#455b72"/>',
  ).join("");
const display =
  '<rect x="5" y="5" width="38" height="26" rx="2.7" fill="#425673"/><rect x="7" y="7" width="34" height="22" rx="1" fill="#c6e2ff"/><path d="M7 25Q19 12 41 14V29H7Z" fill="#6fb3ff"/><path d="M15 29Q27 16 41 19V29Z" fill="#277ceb"/>';
export const deviceGroups = {
  网络设备: ["光猫", "路由", "交换机", "AP", "无线控制器", "防火墙"],
  主机与存储: ["服务器", "NAS", "PC", "小主机", "笔记本", "工控机"],
  办公与安防: ["打印机", "摄像头", "录像机", "门禁", "UPS"],
  物联网: ["IoT 设备", "智能网关", "传感器", "电表", "智能插座", "开发板"],
  移动与影音: ["手机", "平板", "电视", "机顶盒", "智能音箱"],
  其他: ["其他"],
};
const shell = (x, y, w, h, ink) =>
  '<rect x="' +
  x +
  '" y="' +
  y +
  '" width="' +
  w +
  '" height="' +
  h +
  '" rx="4" fill="#f5f9ff" stroke="#8098b2" stroke-width="1.5"/>' +
  ink;
const strokes = (path, color = "#1677dc", size = 2.6) =>
  '<path d="' +
  path +
  '" fill="none" stroke="' +
  color +
  '" stroke-width="' +
  size +
  '" stroke-linecap="round" stroke-linejoin="round"/>';
const radio = strokes("M14 14Q24 4 34 14M18 18Q24 12 30 18M23 22h2");
const mobile = (w) =>
  shell(
    24 - w / 2,
    2,
    w,
    36,
    '<rect x="' +
      (27 - w / 2) +
      '" y="5" width="' +
      (w - 6) +
      '" height="26" rx="2" fill="#449df1"/>' +
      strokes("M22 34h4", "#506580", 2),
  );
const rackUnit = (y) =>
  '<g transform="translate(0 ' +
  y +
  ')">' +
  '<rect x="5" width="38" height="10" rx="2" fill="#263b54" stroke="#8197b1" stroke-width="1.2"/>' +
  '<path d="M9 3h17v4H9z" fill="#617e9b"/><path d="M14 3v4m6-4v4" stroke="#293e57" stroke-width="1.6"/>' +
  '<circle cx="32" cy="5" r="1.5" fill="#75bdff"/><circle cx="38" cy="5" r="1.8" fill="#56edbd"/></g>';
const glyphs = {
  无线控制器:
    shell(3, 22, 42, 13, slots(5, 27) + strokes("M8 28h2", "#18a17c")) + radio,
  防火墙:
    '<rect x="4" y="6" width="40" height="28" rx="3" fill="#e57842"/>' +
    strokes("M5 15H43M5 25H43M17 7v7m14-7v7M24 16v8M17 26v7m14-7v7", "#fff", 2),
  工控机:
    '<path d="M2 35h44M7 30v5m34-5v5" fill="none" stroke="#8295a9" stroke-width="3"/>' +
    '<rect x="5" y="10" width="38" height="23" rx="2" fill="#344658" stroke="#8295a9"/>' +
    '<path d="M8 15V6m5 9V4m5 11V4m5 11V4m5 11V4m5 11V4m5 11V6" stroke="#60778d" stroke-width="3.4"/>' +
    '<path d="M5 15h38v4H5zM5 19h4v13H5zm34 0h4v13h-4z" fill="#f99c33"/>' +
    '<path d="M12 22h14l-2 7H14Z" fill="#419cff" stroke="#bdd9ff" stroke-width="1.4"/>' +
    strokes("M16 25h6", "#123865", 1.5) +
    '<rect x="29" y="22" width="8" height="7" rx="1" fill="#37c59e"/><path d="M33 22v7" stroke="#1d5e58"/>',
  录像机: shell(
    3,
    9,
    42,
    23,
    strokes("M9 16h19M9 22h19", "#405979", 3) +
      '<circle cx="37" cy="20" r="4" fill="#ec5763"/>',
  ),
  门禁: shell(
    12,
    2,
    24,
    36,
    '<rect x="16" y="6" width="16" height="10" rx="2" fill="#415974"/>' +
      strokes("M18 21h1m4 0h1m4 0h1M18 26h1m4 0h1m4 0h1M22 32h4"),
  ),
  UPS: '<rect x="10" y="2" width="28" height="36" rx="4" fill="#394f67"/><rect x="15" y="6" width="18" height="7" rx="1" fill="#69dbbc"/><path fill="#ffca4f" d="M27 15 17 26h6l-2 9 10-12h-6Z"/>',
  "IoT 设备": shell(9, 5, 30, 30, radio + strokes("M17 29h14", "#12a182")),
  智能网关:
    shell(5, 20, 38, 15, strokes("M11 27h2m5 0h2m5 0h2", "#11a080")) +
    strokes("M8 19V5M40 19V5", "#617991") +
    radio,
  传感器:
    '<circle cx="24" cy="20" r="16" fill="#f3f7ff" stroke="#8197ae" stroke-width="2"/><circle cx="24" cy="20" r="6" fill="#15ac96"/>' +
    strokes("M13 15q-3 5 0 10M35 15q3 5 0 10"),
  电表: shell(
    8,
    3,
    32,
    34,
    '<rect x="12" y="8" width="24" height="12" rx="2" fill="#204565"/>' +
      strokes("M16 15h4l2-4 4 6 2-4h4", "#66f0c7", 2) +
      strokes("M14 30h2m7 0h2m7 0h2", "#556c81", 4),
  ),
  智能插座: shell(
    7,
    3,
    34,
    34,
    '<circle cx="24" cy="19" r="12" fill="#dae6f3"/>' +
      strokes("M19 16v5m10-5v5", "#44596f", 3) +
      strokes("M23 33h2", "#14a383", 2),
  ),
  开发板:
    '<rect x="4" y="5" width="40" height="30" rx="4" fill="#138576"/><rect x="15" y="12" width="16" height="16" rx="2" fill="#21364c"/><rect x="37" y="15" width="9" height="10" fill="#b7cadd"/>' +
    strokes(
      "M10 10h1m5 0h1m5 0h1m5 0h1m5 0h1M10 30h1m5 0h1m5 0h1m5 0h1m5 0h1",
      "#ffd775",
      2,
    ),
  手机: mobile(20),
  平板: mobile(31),
  电视:
    display +
    strokes("M14 31l-5 5m25-5 5 5", "#617993", 3) +
    '<path d="M20 12v12l10-6Z" fill="white"/>',
  机顶盒:
    '<path d="M3 20 10 9H38L45 20V30H3Z" fill="#647e98"/><rect x="3" y="20" width="42" height="12" rx="4" fill="#344962"/>' +
    strokes("M10 26h8", "#2fd3a0"),
  智能音箱:
    '<rect x="11" y="5" width="26" height="32" rx="9" fill="#526882"/><ellipse cx="24" cy="9" rx="12" ry="5" stroke="#51cce8" stroke-width="2" fill="#213b5a"/>' +
    strokes("M17 24h1m3-4v8m5-10v12m5-7v2", "#d7edff", 2),
  打印机:
    '<path d="M12 4H36V16H12Z" fill="white" stroke="#a1b6cd"/><rect x="4" y="13" width="40" height="19" rx="4" fill="#617891"/><path d="M10 23h28v6H10Z" fill="#203852"/><path d="M12 26H36V38H12Z" fill="white" stroke="#a1b6cd"/><path d="M16 30H32M16 34H29" stroke="#91accc"/><circle cx="36" cy="18" r="2" fill="#65efcd"/>',
  服务器: rackUnit(3) + rackUnit(15) + rackUnit(27),
  其他: '<rect x="6" y="4" width="36" height="32" rx="6" fill="#eff6ff" stroke="#9aafc6"/><path d="M13 15h22m-22 6h22" stroke="#8ba5c1" stroke-width="2"/><circle cx="32" cy="29" r="2" fill="#1376e8"/>',
  路由:
    '<path d="M3 15v10a21 11 0 0 0 42 0V15" fill="#1456ac" stroke="#4284d7"/>' +
    '<ellipse cx="24" cy="15" rx="21" ry="11.5" fill="#2685eb" stroke="#8ecaff"/>' +
    strokes(
      "M19 12l-7-4m0 0 1 5m-1-5h7M29 18l7 4m0 0-1-5m1 5h-7M12 21l7-4m0 0h-6m6 0-1 4M36 9l-7 4m0 0h6m-6 0 1-4",
      "#fff",
      2.2,
    ) +
    strokes("M18 30h2m3 0h2m3 0h2", "#82e6ff", 1.8),
  交换机:
    '<path d="M1 15 7 8H41L47 15Z" fill="#c4d5e8" stroke="#839dbb" stroke-linejoin="round"/>' +
    '<rect x="1" y="14" width="46" height="17" rx="2.5" fill="#f5faff" stroke="#819ab7" stroke-width="1.2"/>' +
    '<path d="M5 18h28v4H5zm0 6h28v4H5Z" fill="#243e5b"/>' +
    '<path d="M10 17v12m6-12v12m6-12v12m6-12v12" stroke="#f5faff" stroke-width="1.5"/>' +
    '<rect x="36" y="17" width="8" height="11" rx="1.4" fill="#1276da"/>' +
    strokes("M38 22.5h4", "#9eeaff", 1.6) +
    '<path d="M5 15.5h3m3 0h3m9 0h3m3 0h3" stroke="#00af85" stroke-width="1.8"/>',
  光猫:
    strokes("M15 30v2q0 5 6 5h13q9 0 9-9", "#efa61a", 3.4) +
    '<path d="M3 18 8 6Q9 4 12 4H36Q39 4 40 6L45 18V25H3Z" fill="#f8fbff" stroke="#839bb6" stroke-width="1.5"/>' +
    strokes("M14 9h7m-8 4h7", "#bed0e1", 1.6) +
    '<rect x="3" y="17" width="42" height="10" rx="3" fill="#364f6c"/>' +
    '<rect x="10" y="20" width="10" height="9" rx="1" fill="#0d976e" stroke="#62e3b3"/><path d="M12 27h6v5h-6z" fill="#18b383"/>' +
    strokes("M26 22h1m4 0h1m4 0h1", "#6cf9c8", 2.5),
  AP: '<circle cx="24" cy="20" r="18" fill="#e1e9f2" stroke="#acbccd"/><circle cx="24" cy="19" r="17" fill="#fff"/><circle cx="24" cy="19" r="10" fill="#edf5ff" stroke="#3d9bff" stroke-width="2"/><circle cx="24" cy="19" r="7.5" fill="#fff"/>',
  NAS: '<rect x="8" y="3" width="32" height="34" rx="3" fill="#36495e"/><path d="M13 7v25m7-25v25m7-25v25" stroke="#8196ad" stroke-width="5"/><path d="M13 9v18m7-18v18m7-18v18" stroke="#24394d" stroke-width="2"/><circle cx="35" cy="10" r="2" fill="#47b5ff"/><circle cx="35" cy="17" r="1.4" fill="#56e8bd"/>',
  小主机:
    '<rect x="10" y="30" width="28" height="5" rx="2" fill="#51667e"/>' +
    '<path d="M5 21 10 9Q11 6 15 6H33Q37 6 38 9L43 21Z" fill="#cfdae6" stroke="#8196ae" stroke-width="1.4"/>' +
    strokes("M18 11h12m-13 4h14", "#92a8c0", 1.6) +
    '<rect x="5" y="18" width="38" height="15" rx="5" fill="#293b52" stroke="#8398ae" stroke-width="1.4"/>' +
    '<rect x="10" y="23" width="7" height="4" rx="1" fill="#59baff"/><rect x="19" y="23" width="7" height="4" rx="1" fill="#59baff"/>' +
    '<circle cx="35" cy="25.5" r="3.5" fill="#152537" stroke="#61e6c7" stroke-width="2"/>',
  PC: display + '<path d="M21 31h6v5h6v2H15v-2h6Z" fill="#8a9fb6"/>',
  笔记本:
    display +
    '<path d="M5 31H43L48 35H0Z" fill="#c6d2dd"/><path d="M1 36h46" stroke="#637a97"/>',
  摄像头:
    '<rect x="7" y="6" width="34" height="13" rx="4" fill="white" stroke="#9baec1"/><path d="M10 19a14 14 0 0 0 28 0" fill="#45566b"/><circle cx="24" cy="23" r="7" fill="#152b40" stroke="#7796ae"/><circle cx="24" cy="23" r="3" fill="#438def"/>',
};
export function deviceSVG(d) {
  const type =
    d.type === "其他" && /打印机|printer/i.test(d.name) ? "打印机" : d.type;
  const art = Object.hasOwn(glyphs, type) ? glyphs[type] : glyphs["其他"];
  return (
    '<svg class="appliance" aria-hidden="true" viewBox="0 0 48 40">' +
    art +
    "</svg>"
  );
}
