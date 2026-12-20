import test from "node:test";
import assert from "node:assert/strict";
import { deviceGroups, deviceSVG } from "./theme.mjs";
test("设备分类不重复，每种类型都有独立图标", () => {
  const types = Object.values(deviceGroups).flat();
  assert.equal(new Set(types).size, types.length);
  const art = types.map((type) => deviceSVG({ type, name: "test" }));
  assert.equal(new Set(art).size, types.length);
  for (const type of ["小主机", "打印机", "IoT 设备", "电表", "智能网关"])
    assert.ok(types.includes(type));
  assert.equal(
    deviceSVG({ type: "其他", name: "打印机" }),
    deviceSVG({ type: "打印机" }),
  );
  assert.equal(deviceSVG({ type: "未知" }), deviceSVG({ type: "其他" }));
});
