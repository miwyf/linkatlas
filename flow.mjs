export const motionStyles = {
  stream: "流光",
  arrow: "箭头",
  tadpole: "小蝌蚪",
  fish: "小鱼",
  particle: "粒子",
};
export const motionSizes = {
  small: ["小", 0.78],
  medium: ["中", 1],
  large: ["大", 1.3],
};

export const glowLevels = { off: "关闭", soft: "柔和", bright: "明亮" };
export function motionChoice(value) {
  return {
    glow:
      typeof value?.glow === "string" && Object.hasOwn(glowLevels, value.glow)
        ? value.glow
        : "soft",
    style:
      typeof value?.style === "string" &&
      Object.hasOwn(motionStyles, value.style)
        ? value.style
        : "stream",
    size:
      typeof value?.size === "string" && Object.hasOwn(motionSizes, value.size)
        ? value.size
        : "medium",
  };
}

const figures = {
  arrow:
    '<path d="M-8 -5.7 7.5 0 -8 5.7 -4 0Z" stroke="var(--surface)" stroke-width=".75" stroke-linejoin="round"/>',
  tadpole:
    '<path class="fin" d="M1 0 Q-3 -4 -6 0 T-13 0 Q-10 5 -6 2 T1 2Z"/><ellipse cx="3" rx="5.6" ry="4.6"/><circle cx="5" cy="-1.4" r="1.2" fill="white"/>',
  fish: '<path class="fin" d="M-4 0 -11 -5 Q-10 0 -11 5Z"/><path d="M-7 0Q1 -10 10 0Q1 10 -7 0Z"/><path d="M0 -4Q-2 0 0 4" fill="none" stroke="white" stroke-width="1.3" opacity=".75"/><circle cx="5" cy="-.8" r="1.3" fill="white"/>',
};

// One paint set per SVG, shared by all moving markers on that surface.
export function flowPaint(scope) {
  return (
    "<defs>" +
    ["rx", "tx"]
      .map((dir) => {
        const id = scope + "-" + dir;
        const color = "var(--flow-" + dir + ")";
        return `<radialGradient id="${id}-halo" stop-color="${color}">
      <stop stop-color="${color}" stop-opacity=".94"/>
      <stop offset=".34" stop-color="${color}" stop-opacity=".56"/>
      <stop offset=".68" stop-color="${color}" stop-opacity=".16"/>
      <stop offset="1" stop-color="${color}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${id}-tail">
      <stop stop-color="${color}" stop-opacity="0"/>
      <stop offset=".43" stop-color="${color}" stop-opacity=".31"/>
      <stop offset=".84" stop-color="${color}" stop-opacity=".96"/>
      <stop offset="1" stop-color="${color}"/>
    </linearGradient>`;
      })
      .join("") +
    "</defs>"
  );
}

function marker(style, paint) {
  const halo = `<ellipse class="aura" rx="13" ry="11" fill="url(#${paint}-halo)"/>`;
  if (style === "particle")
    return `<circle class="aura" r="13" fill="url(#${paint}-halo)"/>
      <path d="M-14 0L0 -2.4V2.4Z" fill="url(#${paint}-tail)"/>
      <circle r="4.2"/><circle r="1.9" fill="white"/>`;
  if (style !== "stream") return halo + figures[style];
  return `${halo}
    <ellipse class="aura" cx="-7" rx="17" ry="5.8" fill="url(#${paint}-halo)"/>
    <path d="M-24 0Q-10 -1.2 -2 -3.7L0 -4V4L-2 3.7Q-10 1.2 -24 0Z" fill="url(#${paint}-tail)"/>
    <circle r="4.1"/>
    <path d="M-12 0L0 -1.6V1.6Z" fill="white" opacity=".6"/>
    <circle r="2.3" fill="white"/>`;
}

export function flowMarkup(
  style,
  direction,
  lane,
  timing,
  count = 1,
  scope = "atlas",
) {
  const { duration, delay } = timing;
  const color = direction === "rx" ? "var(--flow-rx)" : "var(--flow-tx)";
  const art = marker(style, scope + "-" + direction);
  return Array.from(
    { length: count },
    (_, i) =>
      `<g class="flow swimmer ${direction} ${style}" fill="${color}" style="offset-path:path('${lane}');animation-duration:${duration * count}s;animation-delay:${delay - i * duration}s"><g class="figure">${art}</g></g>`,
  ).join("");
}
