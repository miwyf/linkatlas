package main

import (
	"math"
	"net/http"
	"regexp"
	"strconv"
	"strings"
)

var sensorName = regexp.MustCompile("^sensor[.][a-z0-9_]+$")

func haMetrics(c *http.Client, base string, p, d, out M) bool {
	if !strings.HasPrefix(base, "https://") || str(p["token"]) == "" {
		out["error"] = "需要 HTTPS 和 API Token"
		return false
	}
	fields := obj(d["fields"])
	count := 0
	for _, k := range []string{"cpu", "memory", "disk"} {
		id := str(fields[k])
		if id == "" {
			continue
		}
		if len(id) > 160 || !sensorName.MatchString(id) {
			out["error"] = "请核对传感器实体名"
			return false
		}
		b, code := call(c, base+"/api/states/"+id, "GET", "", "", p)
		m := decode(string(b))
		v, e := strconv.ParseFloat(str(m["state"]), 64)
		if code != 200 || m["entity_id"] != id || obj(m["attributes"])["unit_of_measurement"] != "%" || e != nil || math.IsNaN(v) || v < 0 || v > 100 {
			out["error"] = "无法读取百分比传感器 " + id
			return false
		}
		if k == "disk" {
			out["volumes"] = A{M{"name": id, "使用率 %": v}}
		} else {
			out[k] = v
		}
		count++
	}
	if count == 0 {
		out["error"] = "请填写至少一个资源传感器"
		return false
	}
	out["model"] = "Home Assistant"
	return true
}
