export function inferSwitch(id, edges, read) {
  const primary = edges.filter((e) => !e.aux);
  const uplinks = primary
    .filter((e) => e.to === id)
    .map((e) => {
      const source = read(e.from);
      return {
        source,
        port: e.a,
        up: e.a && source.fresh ? source.ports?.[e.a]?.up : undefined,
      };
    });
  const children = [
    ...new Set(primary.filter((e) => e.from === id).map((e) => e.to)),
  ].map(read);
  const online = children.filter((c) => c.fresh && c.status === "在线").length;
  const failed = children.some(
    (c) => c.fresh && ["离线", "异常"].includes(c.status),
  );
  const up = uplinks.some((e) => e.up === true);
  const down = uplinks.length > 0 && uplinks.every((e) => e.up === false);
  const summary =
    !online && !failed && children.length
      ? "下联暂无可达性数据"
      : children.length
        ? "下联 " + online + "/" + children.length + " 可达"
        : "暂无下联";
  const status = down
    ? "上联断开"
    : failed || uplinks.some((e) => e.up === false)
      ? "链路待查"
      : up || online
        ? "间接可用"
        : "非网管";
  const caption = down
    ? "上联断开"
    : online || failed
      ? summary
      : up
        ? "上联已连接"
        : "非网管 · 待核验";
  return { status, caption, summary, uplinks, children };
}
