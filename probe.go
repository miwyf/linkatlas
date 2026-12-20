package main

import (
	"encoding/json"
	"math"
	"net"
	"strconv"
	"time"
)

func probe(d, g, keys M) M {
	if d["driver"] != "ping" || str(d["probeFrom"]) == "" {
		return collect(d, obj(keys[str(d["profile"])]))
	}
	out := M{"at": now(), "status": "采集失败", "error": "探测路由器不可用，未判定设备离线"}
	if !local(str(d["ip"])) {
		return out
	}
	for _, v := range arr(g["maps"]) {
		for _, x := range arr(obj(v)["nodes"]) {
			src := obj(x)
			if src["uid"] != d["probeFrom"] || (src["driver"] != "ros" && !nativeROS(src["driver"])) {
				continue
			}
			p := obj(keys[str(src["profile"])])
			if p["driver"] != src["driver"] || p["host"] != src["ip"] || !local(str(src["ip"])) {
				return out
			}
			if nativeROS(src["driver"]) {
				out["probeSource"] = src["name"]
				rows, err := nativeRead(p, true, "ping", M{"address": d["ip"], "count": "3", "interval": "350ms"})
				if err == nil {
					parseProbe([]byte(encode(rows)), d, out)
				} else {
					out["error"] = err.Error()
				}
				return out
			}
			scheme := first(p["scheme"], "https")
			if scheme != "http" && scheme != "https" {
				return out
			}
			host := str(src["ip"])
			if port := str(p["port"]); port != "" {
				v, e := strconv.Atoi(port)
				if e != nil || v < 1 || v > 65535 {
					return out
				}
				host = net.JoinHostPort(host, port)
			}
			out["probeSource"] = src["name"]
			b, status := call(client(p), scheme+"://"+host+"/rest/ping", "POST", encode(M{"address": d["ip"], "count": "3", "interval": "350ms"}), "application/json", p)
			if status == 200 {
				parseProbe(b, d, out)
			}
			return out
		}
	}
	return out
}
func parseProbe(b []byte, d, out M) {
	var results []M
	if json.Unmarshal(b, &results) != nil || len(results) == 0 {
		return
	}
	last := results[len(results)-1]
	sent := n(last["sent"])
	got := n(last["received"])
	if sent != 3 || last["received"] == nil || got < 0 || got > sent {
		return
	}
	if got > 0 && (last["host"] != nil && last["host"] != d["ip"]) {
		return
	}
	out["loss"] = math.Round(1000*(sent-got)/sent) / 10
	if got == 0 {
		out["status"] = "离线"
	} else {
		t, e := time.ParseDuration(str(last["avg-rtt"]))
		if e != nil {
			return
		}
		out["ms"] = float64(t.Microseconds()) / 1000
		out["status"] = "在线"
		if got < sent || n(out["ms"]) > threshold(d, "latency", 200) {
			out["status"] = "异常"
		}
	}
	delete(out, "error")
}
