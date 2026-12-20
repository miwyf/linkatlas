// Score available slots without moving any existing card.
export function slot(d, nodes, frames = []) {
  const parents = nodes.filter((p) => d.parents.includes(p.id)),
    x0 = parents.length
      ? Math.round(parents.reduce((a, b) => a + b.x, 0) / parents.length / 10) *
        10
      : 40,
    y0 = parents.length ? Math.max(...parents.map((p) => p.y)) + 160 : 169;
  const family = (p) => (/^ATE[-_]|^M050/i.test(p.name) ? "实验" : p.type);
  const siblings = nodes.filter(
    (p) =>
      p.parents.some((i) => d.parents.includes(i)) && family(p) === family(d),
  );
  let best,
    score = Infinity;
  for (let row = 0; row < nodes.length + frames.length + 10; row++) {
    for (let col = -3; col <= 3; col++) {
      let x = x0 + col * 260,
        y = y0 + row * 160;
      if (
        x < 20 ||
        nodes.some((p) => Math.abs(p.x - x) < 230 && Math.abs(p.y - y) < 108) ||
        frames.some(
          (p) =>
            x < p.x + p.w + 18 &&
            x + 218 > p.x &&
            y < p.y + p.h + 18 &&
            y + 100 > p.y,
        )
      )
        continue;
      let cost =
        row * 370 +
        Math.abs(col) * 105 +
        Math.min(
          450,
          ...siblings.map((p) => Math.abs(p.x - x) + 2 * Math.abs(p.y - y)),
        );
      for (let p of nodes)
        if (p.y > y0 - 100 && p.y < y && Math.abs(p.x - x) < 115) cost += 480;
      if (cost < score) {
        score = cost;
        best = { x, y };
      }
    }
    if (score < (row + 1) * 370) break;
  }
  return (
    best || {
      x: x0,
      y: Math.max(
        y0,
        ...frames.map((f) => f.y + f.h + 40),
        ...nodes.map((p) => p.y + 160),
      ),
    }
  );
}
