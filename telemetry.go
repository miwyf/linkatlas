package main

import (
	"crypto/md5"
	"encoding/base64"
	"fmt"
	"math"
	"net"
	"net/http"
	"net/http/cookiejar"
	"strconv"
	"strings"
)

// The iKuai management protocol requires both encodings at login.
func ikuai(c *http.Client, base string, p, out M) bool {
	if str(p["user"]) == "" || str(p["password"]) == "" {
		out["error"] = "需要爱快只读账号"
		return false
	}
	jar, e := cookiejar.New(nil)
	if e != nil {
		return false
	}
	c.Jar = jar
	post := func(path string, body M) M {
		b, status := call(c, base+"/Action/"+path, "POST", encode(body), "application/json", M{})
		if status != 200 {
			return nil
		}
		return decode(string(b))
	}
	pass := []byte(str(p["password"]))
	r := post("login", M{"username": p["user"], "passwd": fmt.Sprintf("%x", md5.Sum(pass)), "pass": base64.StdEncoding.EncodeToString(pass), "remember_password": ""})
	if n(r["Result"]) != 10000 {
		out["error"] = "爱快登录未成功，请核对账号及固件接口"
		return false
	}
	defer post("logout", M{})
	result := post("call", M{"func_name": "homepage", "action": "show", "param": M{"TYPE": "sysstat"}})
	s := obj(obj(result["Data"])["sysstat"])
	if len(s) == 0 {
		return false
	}
	out["identity"] = s["hostname"]
	out["uptime"] = s["uptime"]
	if cpu := arr(s["cpu"]); len(cpu) > 0 {
		out["cpu"] = n(strings.TrimSuffix(str(cpu[0]), "%"))
	}
	if temp := arr(s["cputemp"]); len(temp) > 0 {
		out["temp"] = temp[0]
	}
	if used := obj(s["memory"])["used"]; used != nil {
		out["memory"] = n(strings.TrimSuffix(str(used), "%"))
	}
	out["clients"] = obj(s["online_user"])["count"]
	return true
}

func stationMAC(i string) string {
	parts := strings.Split(i, ".")
	if len(parts) == 7 && parts[0] == "6" {
		parts = parts[1:]
	}
	if len(parts) != 6 {
		return ""
	}
	a := make(net.HardwareAddr, 6)
	for k, z := range parts {
		v, e := strconv.ParseUint(z, 10, 8)
		if e != nil {
			return ""
		}
		a[k] = byte(v)
	}
	return a.String()
}

func stations(r M) map[string]string {
	list := arr(r["wifi"])
	for _, a := range obj(r["wifi"]) {
		list = append(list, a)
	}
	res := map[string]string{}
	for _, v := range list {
		x := obj(v)
		mac := strings.ToLower(str(x["mac-address"]))
		ap := first(x["AP"], x["interface"])
		if mac != "" && ap != "" {
			res[mac] = ap
		}
	}
	return res
}
func observeRoaming(id string, r, old M) {
	before := stations(old)
	for mac, ap := range stations(r) {
		if prev := before[mac]; prev != "" && prev != ap {
			event(id, "无线漫游 · "+mac+" · "+prev+" → "+ap)
		}
	}
}

func storageRows(table M) A {
	rows := A{}
	for i, v := range table {
		x := obj(v)
		if n(x["units"]) <= 0 || n(x["size"]) <= 0 || x["used"] == nil {
			continue
		}
		rows = append(rows, M{"index": i, "name": x["name"], "总量 GiB": n(x["units"]) * n(x["size"]) / (1 << 30), "已用 GiB": n(x["units"]) * n(x["used"]) / (1 << 30), "使用率 %": 100 * n(x["used"]) / n(x["size"])})
	}
	return rows
}

func opticalSamples(d, r M) {
	for _, v := range obj(r["optics"]) {
		x := obj(v)
		name := str(x["name"])
		port := obj(obj(r["ports"])[name])
		delete(x, "verified")
		mode := str(d["powerUnit"])
		if mode == "" || mode == "自动" {
			mode = "百分之一 dBm"
			// Some VRP versions expose microwatts in columns 8/9. Require
			// corroborating log-power readings before selecting that scale.
			matches := 0
			for _, pair := range [][2]string{{"RX raw", "rxReference"}, {"TX raw", "txReference"}} {
				raw := n(x[pair[0]])
				ref, err := strconv.ParseFloat(str(x[pair[1]]), 64)
				if raw <= 0 || err != nil || math.IsNaN(ref) || ref == 0 || ref == -1 {
					continue
				}
				if math.Abs(10*math.Log10(raw/1000)-ref/100) > 0.15 {
					matches = 0
					break
				}
				matches++
			}
			if matches > 0 {
				mode = "微瓦"
				x["verified"] = true
			}
		}
		for raw, key := range map[string]string{"RX raw": "rxDbm", "TX raw": "txDbm"} {
			value, err := strconv.ParseFloat(str(x[raw]), 64)
			if err != nil || value == -1 || math.Abs(value) >= 100000 || math.IsNaN(value) {
				continue
			}
			switch mode {
			case "微瓦":
				if value <= 0 {
					continue
				}
				value = 10 * math.Log10(value/1000)
			case "dBm":
			default:
				value /= 100
			}
			x[key] = value
			x["powerUnit"] = mode
			port[key] = value
			port[raw] = x[raw]
			port["powerUnit"] = mode
		}
	}
}

// A cached SNMP table can repeat across polls. Only defer rates when the
// entire active set repeats. A single idle port still records zero.
func counterWindow(r, old M) float64 {
	at := n(r["at"])
	last := n(old["at"])
	window := at - last
	r["counterAt"] = at
	if last <= 0 || window <= 0 || window > 120 {
		return window
	}
	baseline := n(old["counterAt"])
	if baseline <= 0 || baseline > last {
		baseline = last
	}
	active := 0
	moved := false
	a, b := obj(r["ports"]), obj(old["ports"])
	if len(a) != len(b) {
		return window
	}
	for name, v := range a {
		p, o := obj(v), obj(b[name])
		if p["up"] != o["up"] {
			return window
		}
		if p["up"] != true || p["in"] == nil || p["out"] == nil {
			continue
		}
		if o["in"] == nil || o["out"] == nil {
			return window
		}
		active++
		if str(p["in"]) != str(o["in"]) || str(p["out"]) != str(o["out"]) {
			moved = true
		}
	}
	if active < 2 {
		return window
	}
	if !moved && at-baseline < 120 {
		// Keep animation continuity only. Never count a repeated table as new traffic.
		for name, raw := range a {
			p, prev := obj(raw), obj(b[name])
			if p["up"] == true && p["in"] != nil && p["out"] != nil {
				for _, pair := range [][2]string{{"rx","recentRx"},{"tx","recentTx"}} {
					if v := prev[pair[0]]; v != nil {
						p[pair[1]] = v
					} else if v := prev[pair[1]]; v != nil {
						p[pair[1]] = v
					}
				}
			}
		}
		r["counterAt"] = baseline
		return 0
	}
	return at - baseline
}
